// Shared code of the phase scripts (PLAN-simplify, card shared-blocks).
//
// A phase script cannot import anything, so what several of them need used to be copied between them and held
// equal by tests. It lives here once. A phase script names the parts it uses with a line `// @shared <name>`,
// and experts.js `assemblePhase` replaces that line with the section below, both when it stages the script for
// the Workflow tool and when a test loads it, so tests run exactly what users run. This file is read from the
// plugin only, never from the project. It is not a module: its sections are pasted into a script body and use
// that body's globals (`args`, `agent`, `phase`, `log`). An error line number points into the assembled copy.

// @@section agent-names
// --- agent names (one section, used by every workflow) ---
// An installed plugin registers its agents as "<plugin>:<agent>", so a bare "uw-explorer"
// is "agent type not found". Every agentType goes through agentName(). A local run against
// agents copied to .claude/agents/ passes args.agentNamespace: "".
const AGENT_NAMESPACE = args && typeof args.agentNamespace === 'string' ? args.agentNamespace : 'ultimate-workflow:'
const agentName = (name) => (String(name).includes(':') ? name : AGENT_NAMESPACE + name)
// --- end agent names ---
// @@end agent-names

// @@section reader-model
// --- reader model (one section, used by plan and harvest) ---
// 4.2.0: the agents that only search and read run on a smaller model, chosen in code. `experts.js
// script` passes ULTIMATE_WORKFLOW_READER_MODEL as args.readerModel ("inherit" turns it off). A
// reader that returns nothing with the override is asked once more on the session model, so an
// install without that model loses nothing.
const READER_MODEL = args && typeof args.readerModel === 'string' && args.readerModel.trim() ? (args.readerModel.trim() === 'inherit' ? '' : args.readerModel.trim()) : 'haiku'
const asReader = async (prompt, opts) => {
  if (!READER_MODEL) return agent(prompt, opts)
  let first = null
  try {
    first = await agent(prompt, { ...opts, model: READER_MODEL, effort: 'low' })
  } catch {
    first = null
  }
  if (first) return first
  log(`${opts.label}: no answer on ${READER_MODEL}; retried on the session model`)
  return agent(prompt, opts)
}
// --- end reader model ---
// @@end reader-model

// @@section lane-helpers
// --- expert lane helpers (one section, used by plan.js, tests.js and review.js) ---
// The expert list is discovered by experts/experts.js from the agents folder and passed in
// as args.available, because a workflow script cannot read the folder itself.
const asList = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map((e) => String(e).trim()).filter(Boolean)
const wellFormedAvailable = (a) =>
  Array.isArray(a) && a.every((e) => e && typeof e.name === 'string' && typeof e.agent === 'string' && Array.isArray(e.stages))
const describeExperts = (a) => a.map((e) => `- ${e.name}: ${e.description}`).join('\n')
// A model answer is merged into the current set by code: it can add a name from the list and
// nothing else. A name that is not on the list is returned, never applied, and nothing is removed.
const addOnly = (current, answered, available) => {
  const known = available.map((e) => e.name)
  const names = [...new Set((answered || []).map((x) => String((x && x.name) || '').trim()).filter(Boolean))]
  const merged = [...new Set([...current, ...names.filter((n) => known.includes(n))])]
  return { experts: merged, added: merged.filter((n) => !current.includes(n)), rejected: names.filter((n) => !known.includes(n)) }
}
const takingPart = (available, selected, stage) =>
  selected.map((n) => available.find((e) => e.name === n)).filter((e) => e && e.stages.includes(stage))
// --- end expert lane helpers ---
// @@end lane-helpers

// @@section build-model
// --- build model (PLAN-run-records.md, W1) ---
// The agents that write the tests and the code run on Sonnet unless told otherwise, and the
// diagnosis on the session model. `experts.js script` passes ULTIMATE_WORKFLOW_BUILD_MODEL as
// args.implementerModel; a build.args.json value wins. "inherit" means the session model. Before
// this, every card needed a hand patch of the agent() options to set the model.
const MODEL_OK = /^(inherit|sonnet|opus|haiku|claude-[a-z0-9.-]+)$/
const modelArg = (v, fallback) => (v === undefined || v === null || v === '' ? fallback : v)
const IMPLEMENTER_MODEL = modelArg(args && args.implementerModel, 'sonnet')
const DIAGNOSER_MODEL = modelArg(args && args.diagnoserModel, 'inherit')
const modelOpt = (m) => (m === 'inherit' ? {} : { model: m })
for (const [key, value] of [['implementerModel', IMPLEMENTER_MODEL], ['diagnoserModel', DIAGNOSER_MODEL]]) {
  if (typeof value !== 'string' || !MODEL_OK.test(value)) {
    return { ok: false, error: `args.${key} is ${JSON.stringify(value)}: expected inherit, sonnet, opus, haiku or a claude-* model id. Nothing was started.` }
  }
}
// --- end build model ---
// @@end build-model

// @@section build-loop
// --- build loop (one section, used by build.js and run.js) ---
// The tests, proven red, then up to ROUND_CAP implementation rounds with a fresh diagnosis after
// each failed one. One function so the build phase and every card of the autopilot run share it:
// a hand copy would drift. It returns what the build phase returns. `o.locate` says what to read,
// `o.brief` is the standing brief text, `o.label` and `o.phases` name the agents and their phase,
// `o.setPhase` says whether to call phase(), and `o.commitRule` says who commits. `o.fullAtEnd` (5.2.0, a card of the
// unattended run): the rounds run the related tests only and green needs no full run, because the run makes the
// full run one time after all the cards. `o.loop` (5.3.0, `{ cli, feature, card, kind, steps }`): the outcome of every round is
// the answer of `experts.js loop-step`, so code decides when to go on and when to stop, and a verify card has one more round
// than a task card. Without it the loop keeps its own cap and its own same-failure check. `o.ask` runs an agent (the run
// counts tokens there). `o.pinned`: the tests that may pass before the code, in a plan that changes behaviour.
const ROUND_CAP = 3
const VERIFY_ROUND_CAP = 4

const WROTE = {
  type: 'object',
  required: ['filesWritten', 'testsFailAsExpected', 'summary'],
  properties: {
    filesWritten: { type: 'array', items: { type: 'string' } },
    testsFailAsExpected: {
      type: 'boolean',
      description: 'True if the new tests were run and FAILED. False is a finding, not a success',
    },
    unexpectedlyPassing: {
      type: 'array',
      items: { type: 'string' },
      description: 'Tests that passed before the implementation existed',
    },
    testCommand: { type: 'string' },
    targetedCommand: { type: 'string', description: 'One command line that runs only the tests you wrote or changed, with the project runner' },
    notWritten: {
      type: 'array',
      description: 'Tests the section names that you did not write, each with the reason; empty when you wrote them all',
      items: { type: 'object', required: ['test', 'why'], properties: { test: { type: 'string' }, why: { type: 'string' } } },
    },
    summary: { type: 'string' },
  },
}

// A setup fault is the user's to fix: the third real run (2026-11-25) linked a worktree to the live folders to get green.
// A plan with no command for related tests: `verify` alone would run the whole suite, so the agent names the tests.
const targetedRule = (verify) => `The plan names no command for related tests, so \`${verify}\` alone would run the whole suite: never run it that way or with --full, and never run the whole suite by hand. The run makes the one full run at the end. Write one command line that runs only the tests of this change and the tests that cover the code you changed into the file \`.ultimate-workflow/run/targeted.txt\`, then run \`${verify} --targeted-file .ultimate-workflow/run/targeted.txt\`. Report green when that passed after your last change.`

const ENVIRONMENT_RULE = 'When the tests cannot run because of this machine or checkout (a dependency, a tool or a file that git ignores is not there, a service is down, a permission is refused), do not fix that: install nothing, download nothing, and create no link or copy of anything outside this working folder. Report green false and say exactly what is missing.'

const TESTS_NOT_YOURS = 'The tests are not yours. Never edit, add or delete a test file, not even to correct a test that is wrong: a test that the code round changes proves nothing about the code. Never make a test pass by special-casing its input. If a test does not agree with the plan, leave it failing, report green false, and say in your summary which test and which line of the plan: the tests then go back to the tester, and you get them again, corrected.'
// The unattended run (5.3.0): the agent resolves a wrong test itself, and the run checks the plan line it cites.
const TESTS_IN_LOOP = 'A test that does not agree with the plan is yours to correct, in any test file, including a test file that is not part of this card. Do it when a plan line contradicts the test, and only then: list the file in testEdits with that plan line copied word for word. The run refuses an edit with no plan line that is in the plan, and one that removes assertions with no replacement. Never correct a test because the code fails it and the plan is silent. Never add a skip or an expected-failure mark. Never make a test pass by special-casing its input. If the plan does not settle which of the test and the code is right, leave the test, report green false and say so: that is a decision for the user.'

// What of a build's own choices is never major because of where a file is, and the one deletion that is.
const NOT_MAJOR_FILES = "A file outside the paths of the card is not major, and neither is a deletion or a rename that the work needs. The one exception, which is major: deleting or renaming a schema or migration, a security or permission configuration or a dependency manifest with no plan line that says to remove, rename, drop, delete or replace that file."

const BUILT = {
  type: 'object',
  required: ['green', 'filesChanged', 'summary'],
  properties: {
    green: { type: 'boolean' },
    filesChanged: { type: 'array', items: { type: 'string' } },
    notDone: { type: 'array', items: { type: 'string' }, description: 'Work of the plan that you deliberately left undone, and why. Not what the rules told you not to do (staging, committing, a full run), and not a tool the project does not have' },
    noticed: { type: 'array', items: { type: 'string' }, description: 'Worth a later change; not done now' },
    decisions: {
      type: 'array',
      description: 'Every choice you made that the plan does not state; empty when there was none',
      items: { type: 'object', required: ['what', 'major'], properties: { what: { type: 'string' }, why: { type: 'string' }, major: { type: 'boolean', description: `True for a dependency, a schema or migration, an external service or environment variable, a changed public interface, or security or permission configuration. ${NOT_MAJOR_FILES}` } } },
    },
    failureOutput: { type: 'string', description: 'Verbatim, when not green' },
    fullSuiteGreen: { type: 'boolean', description: 'True only if the full run (verify --full) was run after the last change and passed' },
    testEdits: {
      type: 'array',
      description: 'Every test file you changed, because the test did not agree with the plan. Empty when you changed none',
      items: { type: 'object', required: ['file', 'planLine', 'why'], properties: { file: { type: 'string' }, planLine: { type: 'string', description: 'A line of the plan, copied word for word, that the old test contradicted' }, why: { type: 'string' } } },
    },
    summary: { type: 'string' },
  },
}

const DIAGNOSIS = {
  type: 'object',
  required: ['cause', 'signature', 'suggestedFix', 'confidence'],
  properties: {
    cause: { type: 'string', description: 'What is actually wrong, from the evidence' },
    signature: { type: 'string', description: 'Short stable identifier for this failure, to detect no progress' },
    suggestedFix: { type: 'string' },
    testMayBeWrong: { type: 'boolean', description: 'True if the test, not the code, looks incorrect' },
    wrongTests: {
      type: 'array',
      description: 'When the test looks incorrect: EVERY test of this change that does not agree with the plan, not only the one that failed',
      items: {
        type: 'object',
        required: ['test', 'why'],
        properties: {
          test: { type: 'string', description: 'file::name' },
          why: { type: 'string', description: 'What it asserts, and what the plan says' },
          planReference: { type: 'string', description: 'The plan file and line, with the words of the plan, that the test does not agree with. Empty when the plan does not settle it' },
        },
      },
    },
    confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
    kind: { type: 'string', enum: ['fix', 'wiring', 'test-correction', 'env'], description: 'fix: the code is wrong. wiring: each piece works and nothing connects them, so the connection is to be written. test-correction: the test is wrong. env: the environment is wrong, not the code' },
  },
}

// 5.2.0: what the tester reports when the run sends it the tests a diagnosis called wrong: a verdict for each one
// named, and every test it changed, named or not.
const CORRECTED = {
  type: 'object',
  required: ['changed', 'tests', 'summary'],
  properties: {
    changed: { type: 'boolean', description: 'True only if you edited a test' },
    tests: {
      type: 'array',
      description: 'One entry for each test you were sent, and one for each other test you changed or removed',
      items: {
        type: 'object',
        required: ['test', 'verdict'],
        properties: {
          test: { type: 'string', description: 'file::name' },
          verdict: { type: 'string', enum: ['corrected', 'removed', 'agrees with the plan'], description: 'corrected: you changed it. removed: the change does not need it, and you deleted it. agrees with the plan: it was right, and you left it' },
          was: { type: 'string', description: 'What it asserted' },
          now: { type: 'string', description: 'What it asserts now' },
          planReference: { type: 'string', description: 'The plan file and line that settles it' },
          why: { type: 'string' },
        },
      },
    },
    summary: { type: 'string', description: 'What changed in the tests, for the agent that writes the code next' },
  },
}

// Domain experts do not write code. What they required at planning time sits in the plan's
// "Expert input" section, so the implementer is pointed at it and told it is binding.
const EXPERT_NOTE =
  'If the plan has an "Expert input" section, its constraints are requirements, not suggestions: meet each one, or stop and say which one you cannot meet and why. Do not drop one silently.'

// 5.2.0: in two days of runs, ten failed full runs were each followed by the whole suite again (four minutes a time).
const FAILED_FIRST =
  "After a full run that fails, do not run the full suite again at once: correct the cause, run only the tests that failed (with the project's runner, by file or by name) until they pass, and then make the full run one more time."

const TESTS_COMMIT_RULE ='Never stage or commit: the user commits the whole change after the experts check.'
const IMPLEMENT_COMMIT_RULE = 'Never stage or commit, not even part of the work: the user commits the whole change after the experts check, and a partial commit is refused by the gates.'

// 5.3.0: the commands of a card's loop. Code decides the outcome (experts.js loop-step); an answer that cannot be used ends
// as `decision`, with the step that failed named, and is never read as `continue` or `resolved`.
const STEPS = {
  type: 'object',
  required: ['outputs'],
  properties: {
    outputs: {
      type: 'array',
      items: {
        type: 'object',
        required: ['command', 'output'],
        properties: { command: { type: 'string' }, output: { type: 'string', description: 'The last line of its output, verbatim' } },
      },
    },
  },
}

/** The last line of an output that parses as a JSON object, or null. */
function lastJson(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).reverse()
  for (const l of lines) {
    if (!l.startsWith('{')) continue
    try {
      const v = JSON.parse(l)
      if (v && typeof v === 'object') return v
    } catch {}
  }
  return null
}

const LOOP_OUTCOMES = ['continue', 'resolved', 'resolved-note', 'decision']
// Text an agent wrote goes on a command line only after this: no quote, no substitution, no line break.
const plainArg = (s) => String(s || '').replace(/[^A-Za-z0-9 .,:;_()\/'-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 400)
const safeFile = (f) => /^[A-Za-z0-9._\/:@+-]+$/.test(String(f))
// One argument of a command line. A name from git or the plan can hold `$(...)`, backticks or quotes: such a text goes in
// single quotes, where the shell reads nothing.
const shellArg = (s) => {
  const text = String(s).replace(/\s*[\r\n]+\s*/g, ' ')
  return /[$`"\\]/.test(text) ? `'${text.replace(/'/g, `'\\''`)}'` : `"${text}"`
}

/**
 * One `loop-step` command for round `round` of `card`. `lp` is `{ cli, feature, steps }`: `steps(label, commands, files)` runs
 * commands and returns the JSON line of each. A red round sends its failure through a file.
 */
async function loopStepOf(lp, label, { card, round, kind, status, failure = '', files = [], noted = false }) {
  const failureFile = `.ultimate-workflow/run/${lp.feature}/cards/${card}/failure-${round}.txt`
  // A list with a name that does not go on a command line goes through a file, whole.
  const listFile = `.ultimate-workflow/run/${lp.feature}/cards/${card}/files-${round}.json`
  const asFile = status === 'red' && !files.every(safeFile)
  const filesArg = asFile ? ` --files-file "${listFile}"` : files.length ? ` --files "${files.join(',')}"` : ''
  // The first line of the failure stands for the failing test: the same files with a different failure are not the same failure.
  const test = plainArg(String(failure).trim().split('\n')[0])
  const command = `${lp.cli} loop-step --feature ${lp.feature} --card ${card} --round ${round} --kind ${kind} --status ${status}${status === 'red' ? ` --failure-file "${failureFile}"${filesArg}${test ? ` --test "${test}"` : ''}` : ''}${noted ? ' --noted' : ''}`
  const written = status === 'red' ? [{ path: failureFile, text: String(failure).trim() || '(the round reported no failure output)' }, ...(asFile ? [{ path: listFile, text: JSON.stringify(files.map(String)) }] : [])] : []
  const [got] = await lp.steps(label, [command], written)
  if (!got || got.ok !== true || !LOOP_OUTCOMES.includes(got.outcome)) return { outcome: 'decision', failedStep: 'loop-step', reason: `loop-step gave no usable answer${got && got.reason ? `: ${got.reason}` : ''}` }
  return got
}

/** One `loop-note` command: a choice the agent made alone, written to the log of the run. True when the command said ok. */
async function loopNoteOf(lp, label, { card, round, kind, text, plan = '', planLine = '', file = '' }) {
  const extra = kind === 'test-correction' ? ` --plan ${shellArg(plan)} --plan-line "${plainArg(planLine)}"${safeFile(file) ? ` --file "${file}"` : ''}` : ''
  const [got] = await lp.steps(label, [`${lp.cli} loop-note --feature ${lp.feature} --card ${card} --round ${round} --kind ${kind} --text "${plainArg(text) || 'no reason given'}"${extra}`])
  return got && got.ok === true ? { ok: true } : { ok: false, reason: (got && got.reason) || 'loop-note gave no usable answer' }
}

async function buildLoop(o) {
  const ask = o.ask || agent
  const label = o.label || ((s) => s)
  const ph = o.phases || { tests: 'Tests', implement: 'Implement', verify: 'Verify' }
  const resumed = o.resume ? { resumedAt: 'implement', resumeReason: o.resume.reason } : {}
  const testsWhere = o.testsWhere || 'its confirmed Tests section'
  const tests = o.resume ? { filesWritten: o.resume.testFiles, testsFailAsExpected: true, testCommand: o.command } : await ask(
    `${o.locate} ${EXPERT_NOTE}${o.brief}

Write the tests from ${testsWhere}: the tests it names, and no others. Only the tests. Do not write the implementation yet. ${o.testsCommitRule || TESTS_COMMIT_RULE}

${ENVIRONMENT_RULE}

Then RUN them and confirm they FAIL.

A new test that passes before the implementation exists is testing nothing, and it is invisible afterwards -- a green suite looks the same whether its tests constrain the behaviour or merely coexist with it. If any new test passes now, list it in unexpectedlyPassing and say so plainly. That is a finding, not a convenience.

If the section names a test you cannot write as it is (it contradicts the plan, or another test of the section), do not write it and do not write a changed form of it: list it in notWritten with the reason. The user confirmed that section, so a test left out without a word is a fault.

Report the project's real verification command as testCommand, and as targetedCommand one command line that runs only the tests you wrote.${o.targetedOnly ? ' Run only those: do not run the whole suite.' : ''}`,
    { agentType: agentName('uw-implementer'), label: label('write-tests'), phase: ph.tests, schema: WROTE, ...modelOpt(o.implementerModel) }
  )

  if (!tests) {
    return { ok: false, error: 'The test-writing step failed. Nothing was implemented.' }
  }

  const testCommand = o.command || tests.testCommand
  log(`${tests.filesWritten.length} test files written; verify command: ${testCommand}`)
  const cap = o.loop && o.loop.kind === 'verify' ? VERIFY_ROUND_CAP : ROUND_CAP
  const slash = (p) => String(p).replace(/\\/g, '/')
  const pinnedFile = (f) => (o.pinned || []).some((p) => slash(p) === slash(f) || slash(f).endsWith(`/${slash(p)}`))
  const passing = tests.unexpectedlyPassing || []
  // A plan that changes behaviour pins the tests that pass before the code (they hold the old behaviour): each one is on record.
  const allPinned = !tests.testsFailAsExpected && passing.length > 0 && passing.every(pinnedFile)

  // A verify card comes after the tasks of its need, so its test can pass the first time it runs: the tasks already did the work.
  // That is not a stop. The tests are committed, and the result says that nothing proved they can fail.
  const isVerify = Boolean(o.loop && o.loop.kind === 'verify')
  // The tests of a verify card that passed before its code, pinned ones apart: all of them, or some beside tests that failed.
  const passedNow = isVerify && (tests.filesWritten || []).length > 0 ? passing.filter((t) => !pinnedFile(String(t).split('::')[0])) : []
  // A resumed card does not write its tests again: what the first build saw comes back with the resume.
  const unproven = o.resume ? o.resume.verifyPassedFirst || [] : passedNow
  const verifyPassedFirst = unproven.length > 0
  // Said at once, so that a card this build cannot finish keeps it with its parked work.
  // An empty list is said too: it clears the record of an earlier build of this card.
  if (isVerify && o.onVerifyPassedFirst) o.onVerifyPassedFirst(unproven)
  if (verifyPassedFirst) log(`The verify tests passed on their first run, so nothing proved that they can fail: ${unproven.join(', ')}`)

  if (!tests.testsFailAsExpected && !allPinned && !verifyPassedFirst) {
    // Stop here deliberately. Implementing against tests that already pass means
    // the loop below would go green on the first run and prove nothing at all.
    return {
      ok: false,
      stoppedAt: 'Tests',
      error: 'The new tests did not fail before implementation, so they cannot demonstrate the change works.',
      unexpectedlyPassing: tests.unexpectedlyPassing || [],
      filesWritten: tests.filesWritten,
      hint: 'Either the behaviour already exists, or those tests have no real oracle. Both are worth knowing before writing code.',
    }
  }

  // Every test of the card passed before any code: there is no code to write. One command, made by the run, confirms it
  // and leaves the record the commit asks for; when it does not, the code round goes on as always.
  if (verifyPassedFirst && !tests.testsFailAsExpected && !o.resume && o.confirmPassed && tests.targetedCommand && (await o.confirmPassed(tests.targetedCommand))) {
    log('The tests pass and nothing is left to write: no code round')
    return {
      ok: true,
      green: true,
      rounds: 0,
      ...(o.loop ? { loop: { outcome: 'resolved', rounds: 0 } } : {}),
      testFiles: tests.filesWritten,
      verifyPassedFirst: unproven,
      briefsLoaded: o.briefsLoaded || [],
      skillsLoaded: o.skillsLoaded || [],
      filesChanged: tests.filesWritten,
      notDone: [],
      noticed: [],
      decisions: [],
      testsNotWritten: tests.notWritten || [],
      history: [],
      summary: tests.summary,
    }
  }

  if (o.setPhase !== false) phase(ph.implement)

  let round = 0
  let last = null
  let diagnosis = null
  const history = []
  if (allPinned) log(`The tests that pass before the code are pinned: ${passing.join(', ')}`)
  // The round in which a note for wiring was written: that round's green answer is asked with --noted.
  let notedRound = 0
  /** What the loop ended with, for the result. */
  const loopOf = (outcome, step = {}) => (o.loop ? { loop: { outcome, rounds: round, ...(step.failedStep ? { failedStep: step.failedStep } : {}) } } : {})
  const loopStop = (step) => ({
    ok: false,
    green: false,
    stoppedAt: `round ${round}`,
    ...resumed,
    reason: `Verification failed ${round} times. The loop ended with a decision: ${step.reason || 'no reason given'}`,
    ...(correction ? { testCorrection: correction } : {}),
    diagnosis,
    history,
    testFiles: tests.filesWritten,
    lastFailure: last && last.failureOutput,
    escalation: step.failedStep === 'test-edit' ? step.reason : escalationText(round, diagnosis, history),
    ...loopOf('decision', step),
  })
  // 5.2.0, the unattended run only (`o.correctTests`): one pass of the tester for each build.
  let correction = null
  const testFiles = tests.filesWritten || []
  // The test files as they are before the first code round: code sees it when a code round changes one.
  const guarded = Boolean(o.correctTests && testFiles.length > 0 && (await o.correctTests.snapshot(testFiles)))
  const TESTER_RULES = `Verify every one of these tests against the plan, all in this one pass. The plan is what the user confirmed, so it decides. A test that does not agree with the plan: correct it so that it asserts what the plan says. A test the change does not need (the plan does not ask for what it checks, or it repeats another test): remove it. A test that agrees with the plan: leave it, and say so. While you are in these files, verify their other tests in the same way, so that the code is written one time against tests that are right. The aim is that these files hold the tests this change needs, and only those.

${ENVIRONMENT_RULE}

The plan decides, never the code: do not change or remove a test because the code fails it. Do not add a skip or an expected-failure mark: a test is right, corrected or removed. Do not touch any file that is not a test file: the implementation is not yours. ${o.testsCommitRule || TESTS_COMMIT_RULE}

Report one entry for each test you were sent, with its verdict, and one for each other test you changed or removed. For each of those give what it asserted, what it asserts now (nothing, when removed), the line of the plan and why. The agent that writes the code next, and the user, read your report and nothing else about this, so make it complete.`
  const testerOpts = { agentType: agentName('uw-implementer'), label: label('correct-tests'), phase: ph.verify, schema: CORRECTED, ...modelOpt(o.implementerModel) }
  /** After a pass of the tester: what code counted against the tests before it, and the new baseline. */
  const afterTester = async () => {
    const c = await o.correctTests.check()
    await o.correctTests.snapshot(testFiles)
    return c && Array.isArray(c.problems) ? c.problems : []
  }

  while (round < cap) {
    round += 1

    const attempt = await ask(
      `${o.locate} ${EXPERT_NOTE}${o.brief}

Write the minimal implementation that makes the tests pass. ${
  o.verify
    ? o.targetedOnly
      ? targetedRule(o.verify)
      : o.fullAtEnd
      ? `After each change run \`${o.verify}\`: it runs the tests related to what you changed, or the full suite when the change needs it, and says which. Never add --full and never run the full suite by hand: the run makes one full run after all the cards, and a full run here is time spent twice. Report green when that command passed after your last change; run it one more time if you changed anything after it passed.`
      : `After each change run \`${o.verify}\`: it runs the tests related to what you changed, or the full suite when the change needs it, and says which. Do not run the full suite by hand while iterating. When it passes, run \`${o.verify} --full\` once. Report green only if that full run passed after your last change, and set fullSuiteGreen to say so. ${FAILED_FIRST}`
    : `Run \`${testCommand}\` and report whether it is green.`
}
${
  diagnosis
    ? `\nThis is attempt ${round}. A previous attempt failed and a fresh reader diagnosed it:\n${JSON.stringify(diagnosis, null, 2)}\n\nUse that diagnosis. Do not re-derive it, and do not repeat the fix that already failed.`
    : ''
}

${o.implementCommitRule || IMPLEMENT_COMMIT_RULE}

${ENVIRONMENT_RULE}

Smallest change that works. Nothing beyond the plan. Do not improve adjacent code, reformat untouched lines, or rename anything not in scope -- every changed line must trace to a plan item. The plugin's own folder (the one that holds experts/, phases/ and hooks/) is read-only: never create or edit a file in it.

List in decisions every choice you made that the plan does not state, each with major true or false. Major: a new or changed dependency, a schema or migration, an external service or environment variable, a removed or renamed exported name, security or permission configuration. ${NOT_MAJOR_FILES} Minor: everything else (a helper's name, an error message, an internal structure). A major one is not committed without the user, so prefer the plan's way when there is one.

${o.loop ? TESTS_IN_LOOP : TESTS_NOT_YOURS}

Some tests may have been failing before this change and been accepted by the user as known (the plan lists them under "Known failures"). They are not yours: do not edit, skip or work around them. The full run already allows exactly those, and it says "N known failures ... and 0 new" when only they fail; any other failing test is yours.

When not green, include the failure output verbatim.`,
      { agentType: agentName('uw-implementer'), label: label(`attempt-${round}`), phase: round === 1 ? ph.implement : ph.verify, schema: BUILT, ...modelOpt(o.implementerModel) }
    )

    if (!attempt) {
      history.push({ round, note: 'the implementer returned nothing' })
      break
    }

    last = attempt
    // With verify.js, green means the full suite passed at the end, not only the related tests.
    const green = attempt.green === true && (!o.verify || o.fullAtEnd === true || attempt.fullSuiteGreen === true)
    history.push({ round, green, summary: attempt.summary, ...(attempt.green && !green ? { note: 'reported green without a passing full run' } : {}) })

    // The third real run (2026-11-19): two tests did not agree with the plan, the code round changed them itself, the
    // round was green and nothing went back to the tester. The tests are the tester's: when code sees that a code round
    // changed a test file, the tester verifies those tests against the plan before the round counts.
    let codeRoundVerified = false
    // 5.3.0, the unattended run: the code round resolves a wrong test itself. Each edit names a plan line, and `loop-note` checks
    // that the line is in the plan and that no assertion went away; a changed test file with no such edit is a decision.
    if (green && o.loop) {
      const edits = (Array.isArray(attempt.testEdits) ? attempt.testEdits : []).filter((e) => e && e.file)
      const seen = guarded ? await o.correctTests.check() : null
      const unnamed = (seen && Array.isArray(seen.changed) ? seen.changed : []).filter((f) => !edits.some((e) => e.file === f))
      if (unnamed.length > 0) {
        return loopStop({ failedStep: 'test-edit', reason: `The code round changed test files (${unnamed.join(', ')}) and named no plan line for them. That needs a decision, not another attempt.` })
      }
      for (const [i, e] of edits.entries()) {
        if (!safeFile(e.file)) return loopStop({ failedStep: 'test-edit', reason: `The test edit of ${e.file} was refused: the file name has a character the run does not pass to a command. Rename the file or decide.` })
        const noted = await loopNoteOf(o.loop, label(`test-edit-${round}-${i + 1}`), { card: o.loop.card, round, kind: 'test-correction', text: e.why || 'a test corrected to agree with the plan', plan: o.plan || '', planLine: e.planLine, file: e.file })
        if (!noted.ok) return loopStop({ failedStep: 'test-edit', reason: `The test edit of ${e.file} was refused: ${noted.reason}` })
      }
      if (edits.length > 0) {
        const entries = edits.map((e) => ({ test: e.file, verdict: 'corrected', planReference: e.planLine, why: e.why }))
        correction = { round, byCodeRound: true, citedPlan: true, named: entries, tests: entries, corrected: entries, counted: [], outcome: 'corrected' }
        history.push({ round, note: `the code round corrected ${edits.length} test file(s), each with a plan line: ${edits.map((e) => e.file).join(', ')}` })
        if (guarded) await o.correctTests.snapshot(testFiles)
      }
    }
    if (green && guarded && !o.loop) {
      const seen = await o.correctTests.check()
      const edited = seen && Array.isArray(seen.changed) ? seen.changed : []
      if (edited.length > 0) {
        if (correction) {
          return {
            ok: false,
            green: false,
            stoppedAt: `round ${round}`,
            reason: `The code round changed test files (${edited.join(', ')}) after the tester had its one pass. That needs a decision, not another attempt.`,
            testCorrection: correction,
            history,
            testFiles,
            escalation: `The code round changed test files (${edited.join(', ')}) after the tester had its one pass for this card. Read the tests and the plan, and decide which is right.`,
          }
        }
        correction = { round, byCodeRound: true, named: edited.map((f) => ({ test: f, why: 'changed by the code round' })), tests: [] }
        const fixed = await ask(
          `${o.locate}

You are the tester of this change: its tests are yours. A code round changed test files, which is not its work, and then reported green. Nothing it changed in a test counts until you have verified it.

The test files it changed, each with the path of the file as it was before the change:
${JSON.stringify(seen.before || {}, null, 2)}

What the code round said: ${JSON.stringify({ summary: attempt.summary, decisions: attempt.decisions || [] })}

The test files of this change: ${JSON.stringify(testFiles)}

Compare each changed test with its earlier form and with the plan. A change that the plan supports stands: verdict "agrees with the plan". A change that the plan does not support: put the test right yourself (the earlier form, or what the plan says), verdict "corrected". ${TESTER_RULES}`,
          testerOpts
        )
        correction.tests = (fixed && Array.isArray(fixed.tests) ? fixed.tests : []).filter((x) => x && x.test)
        correction.corrected = correction.tests
        correction.counted = fixed ? await afterTester() : []
        correction.outcome = !fixed ? 'the tester returned nothing' : fixed.changed === true ? 'corrected' : 'verified'
        if (!fixed) {
          return {
            ok: false,
            green: false,
            stoppedAt: `round ${round}`,
            reason: `The code round changed test files (${edited.join(', ')}), and the tester that had to verify them returned nothing. That needs a decision, not another attempt.`,
            testCorrection: correction,
            history,
            testFiles,
            escalation: `The code round changed test files (${edited.join(', ')}) and the tester did not verify them. Read the tests and the plan, and decide which is right.`,
          }
        }
        history.push({ round, note: `the code round changed test files (${edited.join(', ')}); the tester verified them: ${correction.outcome}` })
        if (correction.outcome === 'corrected' && round < cap) {
          // The round is played: loop-step records it, so the next round finds its state. Its answer does not end the card, the tests changed.
          if (o.loop) await loopStepOf(o.loop, label(`loop-${round}`), { card: o.loop.card, round, kind: o.loop.kind, status: 'green' })
          // The tester changed tests after the code was written: the code round runs again, with the full account.
          diagnosis = {
            cause: 'The last code round changed test files. The tests are the tester\'s, so the tester verified them against the plan and changed some.',
            signature: 'code-round-changed-tests',
            testsWereWrong: true,
            testsChangedByTheTester: correction.tests,
            testerSummary: fixed.summary,
            suggestedFix: 'The tests changed since your last round: the tester verified them against the plan, and corrected or removed the ones listed. Read each changed test before you touch the code. Run the tests again, and change the code only where they still fail. Do not change the tests.',
          }
          continue
        }
        if (correction.outcome === 'corrected') {
          return {
            ok: false,
            green: false,
            stoppedAt: `round ${round}`,
            reason: 'The tester changed tests after the last code round, and no round is left to run the code against them.',
            testCorrection: correction,
            history,
            testFiles,
            escalation: 'The tester changed tests after the last code round, and no round is left to run the code against them. Resume the card: it starts at the code, with the tests as the tester left them.',
          }
        }
        codeRoundVerified = true
      }
    }

    if (green) {
      let step = null
      if (o.loop) {
        step = await loopStepOf(o.loop, label(`loop-${round}`), { card: o.loop.card, round, kind: o.loop.kind, status: 'green', noted: notedRound === round })
        if (step.outcome !== 'resolved' && step.outcome !== 'resolved-note') return loopStop(step)
      }
      log(`Green on round ${round}${codeRoundVerified ? '; the tester verified the tests the code round changed' : ''}`)
      return {
        ok: true,
        green: true,
        rounds: round,
        ...(step ? loopOf(step.outcome) : {}),
        testFiles: tests.filesWritten,
        ...(verifyPassedFirst ? { verifyPassedFirst: unproven } : {}),
        ...resumed,
        briefsLoaded: o.briefsLoaded || [],
        skillsLoaded: o.skillsLoaded || [],
        filesChanged: attempt.filesChanged,
        notDone: attempt.notDone || [],
        noticed: attempt.noticed || [],
        decisions: attempt.decisions || [],
        testsNotWritten: tests.notWritten || [],
        history,
        summary: attempt.summary,
        ...(correction ? { testCorrection: correction } : {}),
      }
    }

    let redStep = null
    if (o.loop) {
      redStep = await loopStepOf(o.loop, label(`loop-${round}`), { card: o.loop.card, round, kind: o.loop.kind, status: 'red', failure: attempt.failureOutput || '', files: attempt.filesChanged || [] })
      if (redStep.outcome !== 'continue') return loopStop(redStep)
    }

    if (round >= cap) break

    // Diagnose in a fresh context. The agent that just failed is holding its own
    // wrong theories; a reader who has only the failure and the diff is better
    // placed to see what it actually says. This is also what keeps the raw stack
    // trace from ever reaching the conversation.
    const next = await ask(
      `An implementation attempt failed. Diagnose it from the evidence, nothing else.

FAILURE OUTPUT
${(redStep && redStep.failure) || attempt.failureOutput || (attempt.green ? 'The round reported green but no passing full run (verify --full) after its last change.' : '(none captured)')}${redStep && redStep.cut ? `\n(The failure text above is cut: ${redStep.dropped} characters were dropped from its end.)` : ''}

WHAT WAS CHANGED
${JSON.stringify(attempt.filesChanged, null, 2)}

THE TESTS OF THIS CHANGE
${JSON.stringify(tests.filesWritten || [], null, 2)}

THE PLAN
${o.plan || 'the active PLAN-*.md of this project, the most recently modified one'}

Read the relevant code and tests. Say what is actually wrong -- not what might be. Give the failure a short stable signature so a repeat can be recognised as no progress.

If the TEST looks wrong rather than the code, say so: that is a legitimate outcome. Then do not stop at the test that failed: read every test in the test files of this change against the plan, and name in wrongTests every one that does not agree with it, each with what it asserts, what the plan says, and planReference (the plan file and line, with the words of the plan). One wrong test often has others like it, and they all go back to the tester in one pass. Leave planReference empty for a test where the plan does not settle which of the two is right.${o.loop ? '\n\nGive the diagnosis a kind. wiring: every piece works alone and nothing connects them, so the connection is to be written; that is a choice the run records. fix: the code is wrong. test-correction: the test is wrong. env: the failure comes from the machine or the checkout (something missing, down or refused), and no change of the code or the tests would be the right fix. Use env only for that; say in cause what is missing and in suggestedFix how the user provides it. The run stops on env.' : ''}`,
      { agentType: agentName('uw-reviewer'), label: label(`diagnose-${round}`), phase: ph.verify, schema: DIAGNOSIS, ...modelOpt(o.diagnoserModel) }
    )

    // The environment is not the agent's to repair: another round would fail the same way, or "fix" it with something
    // the user never agreed to. The card stops here and names what is missing, and the run stops with it.
    if (o.loop && next && next.kind === 'env') {
      const why = `the environment is not ready: ${next.cause} Fix: ${next.suggestedFix}`
      return {
        ...(correction ? { testCorrection: correction } : {}),
        ok: false,
        green: false,
        stoppedAt: `round ${round}`,
        reason: why,
        environment: why,
        diagnosis: next,
        history,
        testFiles: tests.filesWritten,
        escalation: why,
      }
    }

    const priorSignature = diagnosis && diagnosis.signature
    diagnosis = next

    // 5.2.0: in three runs, one hold in four was "the test is wrong, the code is right", and each time the user
    // resumed and the tests were changed to agree with the plan. The run now does that itself, one time for a build:
    // the diagnosis names every wrong test of the change, all of them go back to the tester in one pass, the tester
    // verifies each against the plan and corrects or removes what needs it, so that the files hold only the tests the
    // change needs, and the next code round gets the full account of what changed. Code counts the tests and the
    // assertions before and after (lib/test-guard.js) for the user to see; the counts stop nothing.
    const named = next && next.testMayBeWrong ? (Array.isArray(next.wrongTests) ? next.wrongTests : []).filter((w) => w && w.test) : []
    const settled = named.filter((w) => String(w.planReference || '').trim())
    if (settled.length > 0 && guarded && !correction) {
      correction = { round, named, tests: [] }
      const snapped = guarded
      const fixed = snapped
        ? await ask(
            `${o.locate}

You are the tester of this change: its tests are yours. A build round failed, and a fresh reader says that tests are wrong, not the code. These are all the tests it named, with what the plan says for each:
${JSON.stringify({ cause: next.cause, wrongTests: named }, null, 2)}

The test files of this change: ${JSON.stringify(testFiles)}

${TESTER_RULES}`,
            testerOpts
          )
        : null
      const checked = fixed && fixed.changed === true ? { problems: await afterTester() } : null
      correction.tests = (fixed && Array.isArray(fixed.tests) ? fixed.tests : []).filter((x) => x && x.test)
      correction.corrected = correction.tests.filter((x) => x.verdict === 'corrected' || x.verdict === 'removed')
      // What code counted before and after: fewer tests, fewer assertions, a new skip mark, a file gone. It is shown
      // to the user and stops nothing: a tester that keeps only the tests the change needs removes some.
      correction.counted = checked && Array.isArray(checked.problems) ? checked.problems : []
      correction.outcome = !snapped
        ? 'the tests could not be recorded before the pass, so none was made'
        : !fixed
          ? 'the tester returned nothing'
          : fixed.changed !== true
            ? `the tester changed nothing: ${fixed.summary}`
            : 'corrected'
      if (correction.outcome === 'corrected') {
        history.push({ round, note: `the tester corrected or removed ${correction.corrected.length || 'some'} test(s) to agree with the plan` })
        // The full account for the code round: the diagnosis, every test the tester was sent with its verdict, and
        // every change with what it asserted, what it asserts now and the line of the plan.
        diagnosis = {
          cause: next.cause,
          signature: next.signature,
          confidence: next.confidence,
          testsWereWrong: true,
          testsChangedByTheTester: correction.tests,
          testerSummary: fixed.summary,
          suggestedFix: 'The tests changed since your last round: the tester verified them against the plan, and corrected or removed the ones listed. Read each changed test before you touch the code. Run the tests again, and change the code only where they still fail. Do not change the tests back.',
        }
        continue
      }
    }

    if (next && next.testMayBeWrong) {
      return {
        ...(correction ? { testCorrection: correction } : {}),
        ok: false,
        green: false,
        stoppedAt: `round ${round}`,
        reason: correction ? `The diagnosis says tests may be wrong, not the code, and the one pass of the tester did not hold (${correction.outcome}). That needs a decision, not another attempt.` : 'The diagnosis says the test may be wrong, not the code. That needs a decision, not another attempt.',
        diagnosis: next,
        history,
        testFiles: tests.filesWritten,
        escalation: `${correction ? `The run sent the tests back to the tester one time, and that did not hold: ${correction.outcome}.\n\n` : ''}${escalationText(round, next, history)}`,
      }
    }

    if (next && priorSignature && next.signature === priorSignature) {
      return {
        ok: false,
        green: false,
        stoppedAt: `round ${round}`,
        reason: 'The same failure signature twice running -- no progress. Stopping before the cap rather than spending another round on it.',
        diagnosis: next,
        history,
        testFiles: tests.filesWritten,
        escalation: escalationText(round, next, history),
      }
    }

    // A connection that nothing made: the agent writes it in the next round, and the run writes down that it did.
    if (o.loop && next && next.kind === 'wiring' && round < cap) {
      const written = await loopNoteOf(o.loop, label(`note-${round}`), { card: o.loop.card, round: round + 1, kind: 'wiring', text: next.cause })
      if (!written.ok) return loopStop({ failedStep: 'loop-note', reason: 'loop-note did not write the note for the wiring' })
      notedRound = round + 1
    }
  }

  return {
    ok: false,
    green: false,
    stoppedAt: `round ${round}`,
    ...resumed,
    reason: `Verification failed ${round} times. Round cap reached.`,
    ...(correction ? { testCorrection: correction } : {}),
    diagnosis,
    history,
    testFiles: tests.filesWritten,
    lastFailure: last && last.failureOutput,
    escalation: escalationText(round, diagnosis, history),
  }
}

// The escalation is the blocker protocol the workflow already specifies:
// state the problem, say what changed between attempts, give the signature,
// and present options rather than picking one.
function escalationText(rounds, dx, hist) {
  return [
    `Verification failed ${rounds} times. Stopping.`,
    '',
    `What is wrong: ${dx ? dx.cause : 'not diagnosed'}`,
    `Failure signature: ${dx ? dx.signature : 'unknown'}`,
    '',
    'What changed between attempts:',
    ...hist.map((h) => `  round ${h.round}: ${h.summary || h.note || 'no summary'}`),
    '',
    'Options worth weighing:',
    `  1. Apply the suggested fix directly: ${dx ? dx.suggestedFix : 'none offered'}`,
    '  2. Revisit the test -- it may be asserting the wrong thing.',
    '  3. Revisit the plan -- the approach may be wrong, not the code.',
    '',
    'Pick one. Do not start a fourth attempt without a decision.',
  ].join('\n')
}
// --- end build loop ---
// @@end build-loop

// @@section read-first
// How an expert is told where its stage reference is: the protocol is pasted in when the command passed it
// (`protocolText`, declared by the script before this line), else named as a file to read first.
const readFirst = (dir, name, stage) =>
  protocolText
  ? `Read ${dir}/${name}/references/${stage}.md.\n\nTHE PROTOCOL every expert follows:\n${protocolText}`
  : `Read ${dir}/protocol.md first (the rules every expert follows), then ${dir}/${name}/references/${stage}.md.`
// @@end read-first

// @@section recheck
// The check of a diff for experts nobody selected (review, and every card of the run). The experts are chosen once,
// at plan; this does not ask that question again. It asks which experts' areas the diff touches, and code adds
// them (addOnly), so an answer can add and never remove.
const recheckPrompt = (diffFile, available, selected) =>
  `Report which domain experts' areas this change touches. The diff is saved at ${diffFile}; read it, and read the surrounding code where a hunk is not clear on its own.

Available experts (the only names you may answer with):
${available.map((e) => `- ${e.name}: ${e.description}`).join(String.fromCharCode(10))}

Already selected: ${selected.length ? selected.join(', ') : 'none'}.

List every available expert that is not already selected and whose area this diff touches, each with one sentence tying it to something in the diff. You are reporting what the diff touches; you are not choosing who reviews, and you cannot remove anyone. If none, return an empty list.`
// @@end recheck

// @@section core-lenses
// The four lenses every review runs, by hand and at the end of a run.
const CORE_LENSES = ['correctness', 'simplicity', 'surgical-scope', 'test-coverage']
// @@end core-lenses


// @@section review-core
// The schemas and rules every expert review uses, by hand and in each card of the run: what a finding must say, what a
// verdict says, the no-quota line and the basis rule.
const FINDINGS = {
  type: 'object',
  required: ['findings', 'lensVerdict'],
  properties: {
    lensVerdict: {
      type: 'string',
      description: 'One sentence on the change through this lens, INCLUDING when nothing was found',
    },
    concerns: {
      type: 'array',
      description: 'Domain experts: a worry that is not a finding (rated below 8, or no failure path you can show). At most three. Each says why it is not a finding.',
      items: {
        type: 'object',
        required: ['text', 'reason'],
        properties: {
          text: { type: 'string', description: 'The worry, in one sentence' },
          reason: { type: 'string', description: 'Why it is not a finding: its confidence, or what you could not show' },
          file: { type: 'string' },
          line: { type: 'integer' },
        },
      },
    },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        required: ['file', 'line', 'what', 'howItFails', 'confidence'],
        properties: {
          file: { type: 'string' },
          line: { type: 'integer' },
          what: { type: 'string', description: 'One sentence naming the defect' },
          howItFails: { type: 'string', description: 'Concrete inputs or state leading to a wrong result' },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
          wouldSettleIt: { type: 'string', description: 'What check would confirm or kill this' },
          evidence: { type: 'array', items: { type: 'string' }, description: 'Domain experts: one step per item, each with file and line (or the plan line, or a cited URL), ending at the failure' },
          category: { type: 'string', description: 'Domain experts: the category from your reference, or the owning expert when it is outside your domain' },
          severity: { type: 'string', enum: ['high', 'medium', 'low'], description: 'Domain experts: by the protocol and your reference' },
          fix: { type: 'string', description: 'Domain experts: the fix in one sentence, smaller than the problem' },
          basis: { type: 'string', description: 'Domain experts: where this finding came from: "skill:<name>" for a skill pasted into your prompt, "reference:<category>" for your stage reference, or "general" for your own knowledge' },
          basisQuote: { type: 'string', description: 'Domain experts, with a skill basis: the words of the skill row that made you see it, copied exactly' },
        },
      },
    },
  },
}

const VERDICTS = {
  type: 'object',
  required: ['verdicts'],
  properties: {
    verdicts: {
      type: 'array',
      items: {
        type: 'object',
        required: ['index', 'verdict', 'reason'],
        properties: {
          index: { type: 'integer', description: 'Index of the finding in the list you were given' },
          verdict: { type: 'string', enum: ['confirmed', 'refuted'] },
          reason: { type: 'string', description: 'For refuted: what you could not establish, or the guard the reviewer missed' },
        },
      },
    },
  },
}

const NO_QUOTA =
  'You have no quota. Zero findings is a correct and common answer, and saying so plainly is more useful than padding. A reviewer who always finds something teaches the reader to skim past the one that mattered.'

const BASIS_RULE =
  ' For each finding set basis: "skill:<name>" when a row of a skill below is what made you see it, and copy that row\'s words into basisQuote; "reference:<category>" when it comes from your stage reference; "general" when it comes from your own knowledge. Say "general" rather than name a skill that did not lead you to it: the quote is checked against the skill.'
// `mine` is the skills chosen for this expert: [{ name, text }].
const skillBlock = (mine) => {
  return mine.length === 0
    ? `\n\nNo skill applies to this change by its files and lines. Do not open skill files.${BASIS_RULE}`
    : `\n\nSKILLS for this change (${mine.map((x) => x.name).join(', ')}), chosen by the workflow from the diff. Read them before you look for findings. Do not open other skill files.${BASIS_RULE}\n\n${mine.map((x) => x.text.trim()).join('\n\n')}`
}
// @@end review-core


// @@section selection
// The shape of an answer to "which experts": a name and one sentence each. Used by the plan question and by the
// recheck of a diff.
const SELECTION = {
  type: 'object',
  required: ['experts'],
  properties: {
    experts: {
      type: 'array',
      items: {
        type: 'object',
        required: ['name', 'why'],
        properties: { name: { type: 'string' }, why: { type: 'string', description: 'One sentence tying this expert to something in the material' } },
      },
    },
  },
}
// @@end selection

// @@section experts-check
// The steps of an experts check that the by-hand review and the run's one review take the same way (reviewRange calls them):
// the recheck that can only add, an expert's finding as the lane records it, and the concerns an expert raised. Uses addOnly
// from lane-helpers.
const CONCERN_CAP = 3

// Ask which more experts apply: `ask(label)` returns the answer or null. With `retry`, a null is asked once more
// under the same label with a retry mark. Code adds a name from the list and nothing else, so an answer can add and never remove.
// Two nulls (or one without a retry) come back as `failed`, never as "no areas touched".
async function recheckAdd(ask, label, selected, available, retry) {
  let answer = await ask(label)
  if (!answer && retry) answer = await ask(`${label}:retry`)
  if (!answer) return { failed: true, selected, added: [], rejected: [] }
  const merged = addOnly(selected, answer.experts, available)
  return { failed: false, selected: merged.experts, added: merged.added, rejected: merged.rejected }
}

// One finding of an expert, in the form the lane records and the commit check reads.
const laneFinding = (f, expert, status) => ({ expert, file: f.file, line: f.line, what: f.what, confidence: f.confidence, ...(f.severity ? { severity: f.severity } : {}), ...(typeof f.basis === 'string' ? { basis: f.basis } : {}), ...(typeof f.basisQuote === 'string' ? { basisQuote: f.basisQuote } : {}), status })

// What experts worried about without being able to call it a finding. `pairs` is [[expert name, result or null]].
// An item without text and reason is dropped and counted, an expert keeps CONCERN_CAP, a failed expert has none.
function collectConcerns(pairs) {
  let dropped = 0
  const list = []
  for (const [expert, r] of pairs) {
    if (!r) continue
    const valid = []
    for (const c of Array.isArray(r.concerns) ? r.concerns : []) {
      const text = c && typeof c.text === 'string' ? c.text.trim() : ''
      const reason = c && typeof c.reason === 'string' ? c.reason.trim() : ''
      if (!text || !reason) {
        dropped += 1
        continue
      }
      valid.push({ expert, text, reason, ...(typeof c.file === 'string' && c.file ? { file: c.file } : {}), ...(Number.isInteger(c.line) ? { line: c.line } : {}) })
    }
    list.push(...valid.slice(0, CONCERN_CAP))
    dropped += Math.max(0, valid.length - CONCERN_CAP)
  }
  return { list, dropped }
}
// @@end experts-check




// @@section review-range
// One review of a range, the same code for the by-hand review (phases/review.js) and the unattended run (phases/run.js):
// the recheck that can only add, the four core lenses and the experts in parallel, and one verify pass. The caller
// passes what differs: the range, the experts and their skills, the labels and phase names, whether an agent that
// returns nothing is asked once more (`retry`), and, for a changed-only review, `delta`. It returns the result the
// by-hand review always returned. Uses review-core, selection, lane-helpers, experts-check, recheck, core-lenses and
// read-first, and the caller's agentName.
async function reviewRange(o) {
  const { range, rigor = 'normal', available = [], planned = [], noExperts = false, expertsOnly = false, retry = false } = o
  const label = (s) => `${o.labelPrefix || ''}${s}`
  const ph = o.phases || {}
  const announce = (p) => {
    if (p) phase(p)
  }
  const agentOpts = o.agentOpts || {}
  // An agent that returns nothing is asked once more, under the same label with a retry mark, when the caller asks for it.
  const ask = async (prompt, opts) => {
    const first = await agent(prompt, { ...opts, ...agentOpts })
    if (first || !retry) return first
    return agent(prompt, { ...opts, label: `${opts.label}:retry`, ...agentOpts })
  }
  const CORE = CORE_LENSES
  const extraLenses = o.extraLenses || []

  // The experts of the last check stay selected while the changes are the same work in progress (`keep`, and the
  // experts a changed-only review narrows): a recheck that answers "nobody" must not drop them, as it cannot drop the
  // plan's. The recheck can still add.
  const keptNames = [...(o.keep && Array.isArray(o.keep.experts) ? o.keep.experts : []), ...(o.deltaFile && o.delta && Array.isArray(o.delta.experts) ? o.delta.experts : [])]
  const kept = keptNames.filter((n, i) => keptNames.indexOf(n) === i && available.some((e) => e.name === n) && !planned.includes(n))
  let experts = [...planned, ...kept]
  let added = []
  let recheck = false
  let recheckFailed = false
  const notInstalled = []
  if (!noExperts && available.length > 0 && o.recheck !== false) {
    announce(ph.recheck)
    const asked = await recheckAdd(
      (l) => ask(recheckPrompt(o.diffFile, available, experts), { agentType: agentName('uw-explorer'), label: l, phase: ph.recheck, schema: SELECTION }),
      label('recheck'), experts, available, retry
    )
    recheck = true
    if (asked.failed) {
      // Decided 2026-11-13: a recheck that answers nothing does not refuse the commit. The planned experts review, and the
      // lane says the recheck failed, so it is named in the report and never read as "no areas touched".
      recheckFailed = true
      log('recheck failed; continuing with the planned experts only, and the report names the failed recheck')
    } else {
      experts = asked.selected
      added = asked.added
      notInstalled.push(...asked.rejected)
      log(`recheck: ${added.length ? 'added ' + added.join(', ') : 'nothing to add'}${asked.rejected.length ? '; ignored unknown ' + asked.rejected.join(', ') : ''}`)
    }
  }
  // An expert with `review-when-skills` joins whenever the diff selected one of those review skills, whether or not the
  // plan or the recheck named it: quality reviews every change that touches tests.
  if (!noExperts) {
    for (const e of available) {
      const selected = o.skillNames ? o.skillNames(e.name) : []
      const triggers = Array.isArray(e.reviewWhenSkills) ? e.reviewWhenSkills : []
      if (triggers.some((t) => selected.includes(t)) && !experts.includes(e.name)) {
        experts = [...experts, e.name]
        added = [...added, e.name]
        log(`${e.name} joins: its review skills matched this diff`)
      }
    }
  }
  const reviewing = takingPart(available, experts, 'review')
  const reviewingNames = reviewing.map((e) => e.name)
  const agentFor = Object.fromEntries(reviewing.map((e) => [e.name, e.agent]))
  const lenses = [
    ...(expertsOnly ? [] : o.coreLenses || CORE),
    ...(expertsOnly ? [] : extraLenses.filter((l) => !CORE.includes(l) && !reviewingNames.includes(l))),
    ...reviewingNames,
  ]
  announce(ph.lenses)

  const skillsFor = o.skillsFor || (() => [])
  const droppedFor = o.droppedFor || (() => [])
  // A changed-only review: an expert whose last review covers the previous changes reads only what changed since, and
  // what uses it. An expert the recheck added, and the recheck itself, read the full diff.
  const deltaArgs = o.delta && o.deltaFile && Array.isArray(o.delta.experts) ? o.delta : null
  const narrowed = (lens) => Boolean(deltaArgs) && reviewingNames.includes(lens) && deltaArgs.experts.includes(lens)
  const usedDelta = reviewingNames.filter(narrowed)
  if (usedDelta.length) log(`changed-only review for ${usedDelta.join(', ')}: ${deltaArgs.files.length} file(s) since ${String(deltaArgs.base).slice(0, 12)}`)
  log(`Reviewing ${range} through ${lenses.length} lenses (rigor: ${rigor})`)

  const lensResults = await parallel(
    lenses.map((lens) => () =>
      ask(
        `${reviewingNames.includes(lens) ? `Review the diff for ${range} as the ${lens} expert.` : `Review the diff for ${range} through the ${lens} lens ONLY. Another reviewer has each of the other lenses; stay inside yours.`}

${
  reviewingNames.includes(lens)
    ? `${
        narrowed(lens)
          ? `You reviewed these changes before. Only some files changed since, or use a file that did: their current patches are at ${o.deltaFile}, and its header lists what changed, what uses it and what was removed. Review those files. Your earlier findings on every other file stand and are carried forward, so do not repeat them. The full diff is at ${o.diffFile} if you need context.`
          : `The diff for ${range} is saved at ${o.diffFile}. Read it there.`
      } Stage: review. ${readFirst(o.expertsDir, lens, 'review')}${
        o.plan
          ? ` The plan is at ${o.plan}: find the "Expert input" section, read what you required from this change at planning time, and report any requirement the diff does not honour.`
          : ''
      }`
    : 'Start by reading the diff: `git diff ' + range + '`.'
} Read the surrounding code, not just the changed lines -- a hunk is rarely comprehensible on its own.

${
  lens === 'surgical-scope'
    ? 'Read any PLAN-*.md in the repository first, to learn what was actually requested. Then, for each changed hunk, ask whether it traces to that request. Flag adjacent improvements, opportunistic refactors, drive-by formatting, and unrequested renames. If everything traces, say so explicitly in your verdict -- that is a real result.'
    : ''
}
${
  lens === 'test-coverage'
    ? 'The question is not only whether tests exist. Ask whether they would FAIL if the code were wrong. A test that passes against a broken implementation is worse than no test.'
    : ''
}

${
  reviewingNames.includes(lens)
    ? `You are the ${lens} domain expert. Follow your agent definition and its index for what to read.

Dependency audit (JSON, produced by a script before this run; do not fetch anything yourself): ${
        o.deps ? JSON.stringify(o.deps) : 'not provided'
      }
Treat a dependency item as a finding only when this diff introduces it or makes it reachable; otherwise mention it as pre-existing in lensVerdict.${skillBlock(skillsFor(lens))}`
    : ''
}

Every finding needs a file, a line, one sentence on the defect, and a concrete failure scenario. If you cannot describe the path from cause to symptom, it is a suspicion and does not belong in the list.

Set lensVerdict whether or not you find anything.

${NO_QUOTA}`,
        { agentType: agentName(reviewingNames.includes(lens) ? agentFor[lens] : 'uw-reviewer'), label: label(lens), phase: ph.lenses, schema: FINDINGS }
      )
    )
  )

  const failedLenses = lenses.filter((_, i) => !lensResults[i])
  // What an expert found is carried in the lane, because the lane is what gets recorded as evidence and what the commit gate
  // reads. Only findings from an expert's own lens, and only those the skeptic confirmed or never ruled on.
  const expertFindings = (list, status) => list.filter((f) => reviewingNames.includes(f.lens)).map((f) => laneFinding(f, f.lens, status))
  // What an expert worried about without being able to call it a finding (a core lens's are ignored).
  const gathered = collectConcerns(lenses.map((lens, i) => [lens, reviewingNames.includes(lens) ? lensResults[i] : null]))
  const lane = (found = []) => ({
    stage: 'review',
    available: available.map((e) => e.name),
    planned,
    selected: experts,
    added,
    ran: reviewingNames.filter((n) => !failedLenses.includes(n)),
    skillsLoaded: Object.fromEntries(reviewingNames.map((n) => [n, skillsFor(n).map((x) => x.name)])),
    skillsDropped: Object.fromEntries(reviewingNames.map((n) => [n, droppedFor(n)])),
    failed: reviewingNames.filter((n) => failedLenses.includes(n)),
    recheck,
    findings: found,
    concerns: gathered.list,
    concernsDropped: gathered.dropped,
    ...(usedDelta.length ? { delta: { base: deltaArgs.base, files: deltaArgs.files, removed: deltaArgs.removed || [], chain: deltaArgs.chain, experts: usedDelta } } : {}),
    ...(recheckFailed ? { recheckFailed: true } : {}),
    ...(notInstalled.length ? { ignoredUnknown: notInstalled } : {}),
    ...(noExperts ? { skipped: 'noExperts was passed, so domain experts were not considered' } : {}),
  })
  if (lenses.length === 0) {
    return {
      ok: true,
      range,
      rigor,
      experts,
      expertLane: lane(),
      findings: [],
      refuted: [],
      lensVerdicts: [],
      failedLenses,
      summary: noExperts ? 'Nothing ran: noExperts was passed and no lenses were asked for.' : 'No expert applies to this change, so nothing ran.',
    }
  }
  if (failedLenses.length === lenses.length) {
    return {
      ok: false,
      error: 'Every lens failed, so nothing was reviewed. This is NOT a clean review.',
      failedLenses,
      hint: 'Check the run in /workflows. If the uw-reviewer agent type is missing, agent definitions are read at host startup and need a restart.',
    }
  }

  // Flatten, keeping the lens that produced each finding.
  const all = []
  lenses.forEach((lens, i) => {
    const r = lensResults[i]
    if (!r) return
    ;(r.findings || []).forEach((f) => all.push({ ...f, lens }))
  })
  const verdicts = lenses.map((lens, i) => (lensResults[i] ? { lens, verdict: lensResults[i].lensVerdict } : null)).filter(Boolean)
  if (all.length === 0) {
    return {
      ok: true,
      range,
      rigor,
      experts,
      expertLane: lane(),
      findings: [],
      refuted: [],
      lensVerdicts: verdicts,
      failedLenses,
      summary:
        failedLenses.length > 0
          ? `No findings, but ${failedLenses.join(' and ')} did not run -- coverage was incomplete.`
          : 'No findings. Every lens ran and reported the change sound through its concern.',
    }
  }

  log(`${all.length} findings across ${lenses.length - failedLenses.length} lenses; verifying`)
  announce(ph.verify)
  const numbered = all.map((f, i) => ({ index: i, ...f }))
  // Normal rigor: one skeptic sees everything at once. High rigor: one skeptic per finding, each in its own context.
  const verifyRuns =
    rigor === 'high'
      ? numbered.map((f) => () =>
          ask(
            `Try to REFUTE this single finding. Your job is not to agree.

${JSON.stringify(f, null, 2)}

Read the code around it. Check whether the described failure path is actually reachable. Look for the guard the reviewer missed. Consider whether the behaviour is intentional and documented elsewhere.

Default to refuted when uncertain. A false finding costs the reader more than a missed one, because it burns trust in every other finding beside it. Return a verdict for index ${f.index} only.`,
            { agentType: agentName('uw-reviewer'), label: label(`verify:${f.index}`), phase: ph.verify, schema: VERDICTS }
          )
        )
      : [
          () =>
            ask(
              `Try to REFUTE each finding below. Your job is not to agree.

${JSON.stringify(numbered, null, 2)}

For each: read the code around it, check whether the described failure path is reachable, look for the guard the reviewer missed, and consider whether the behaviour is intentional and documented elsewhere.

Default to refuted when uncertain. A false finding costs the reader more than a missed one, because it burns trust in every other finding beside it.

Return one verdict per finding, by index. Do not soften -- confirmed or refuted, with the reason.`,
              { agentType: agentName('uw-reviewer'), label: label('refute'), phase: ph.verify, schema: VERDICTS }
            ),
        ]
  const verifyResults = await parallel(verifyRuns)
  const byIndex = new Map()
  verifyResults.filter(Boolean).forEach((r) => {
    ;(r.verdicts || []).forEach((v) => byIndex.set(v.index, v))
  })
  const confirmed = []
  const refuted = []
  const unverified = []
  numbered.forEach((f) => {
    const v = byIndex.get(f.index)
    if (!v) unverified.push({ ...f, note: 'The verifier returned no verdict for this finding.' })
    else if (v.verdict === 'confirmed') confirmed.push({ ...f, verifiedBecause: v.reason })
    else refuted.push({ ...f, refutedBecause: v.reason })
  })
  // Order for the reader: severity first where an expert gave one, then confidence.
  const rank = { high: 0, medium: 1, low: 2 }
  const by = (key) => (f) => (f[key] in rank ? rank[f[key]] : 1)
  confirmed.sort((a, b) => by('severity')(a) - by('severity')(b) || by('confidence')(a) - by('confidence')(b))
  log(`${confirmed.length} confirmed, ${refuted.length} refuted, ${unverified.length} unverified`)
  // Refuted findings are returned, not dropped: a verifier that silently filters cannot itself be audited.
  return {
    ok: true,
    range,
    rigor,
    experts,
    expertLane: lane([...expertFindings(confirmed, 'confirmed'), ...expertFindings(unverified, 'unverified')]),
    lensVerdicts: verdicts,
    findings: confirmed,
    refuted,
    unverified,
    failedLenses,
    summary: `${confirmed.length} confirmed, ${refuted.length} refuted by the adversarial pass, ${unverified.length} unverified. Refuted findings are listed so the verifier can be checked.`,
  }
}
// @@end review-range

// @@section harvest-proposals
// What a harvest agent returns: the lessons routed to a store, and the ones discarded with a reason. The by-hand harvest
// and the run's harvest step read the same shape.
const PROPOSALS = {
  type: 'object',
  required: ['proposals', 'discarded'],
  properties: {
    proposals: {
      type: 'array',
      items: {
        type: 'object',
        required: ['destination', 'path', 'text', 'source', 'rationale'],
        properties: {
          destination: { type: 'string', enum: ['gotcha', 'memory', 'progress'] },
          path: { type: 'string', description: 'Target file, e.g. CLAUDE.md or memory/gates.md' },
          text: { type: 'string', description: 'The exact text to add, ready to paste' },
          source: { type: 'string' },
          rationale: { type: 'string', description: 'Which threshold it met, and why this store not the other' },
          description: { type: 'string', description: 'A new memory topical: one line on what it covers (required for a new file)' },
          paths: { type: 'array', items: { type: 'string' }, description: 'A new memory topical: globs of the paths it is about, relative to the folder that holds memory.md' },
          keywords: { type: 'array', items: { type: 'string' }, description: 'A new memory topical: words or short phrases that cue it (paths or keywords is required for a new file)' },
          add_paths: { type: 'array', items: { type: 'string' }, description: 'An existing memory topical: globs to add to its header' },
          add_keywords: { type: 'array', items: { type: 'string' }, description: 'An existing memory topical: keywords to add to its header' },
          remove_paths: { type: 'array', items: { type: 'string' }, description: 'An existing memory topical: globs to remove from its header (a cue that matches no file)' },
        },
      },
    },
    discarded: {
      type: 'array',
      items: {
        type: 'object',
        required: ['lesson', 'why'],
        properties: {
          lesson: { type: 'string' },
          why: { type: 'string', description: 'Already recorded, not durable, obvious from code, or one-off' },
        },
      },
    },
  },
}
// @@end harvest-proposals


// @@section cover-rule
// Which files a card may change: its paths (globs, `dir/**`, `dir/`), and for a finding the test files its build wrote.
// experts/cards.js `covers` is the same rule for code that can import; a test holds the two to the same answers.
function covers(paths, file) {
  // 5.2.0: `demo:src/a.js` is a file of the repository `demo` (lib/repos.js). A path of another repository, or of the
  // main one, never covers it, whatever its glob. The name is taken off both before the glob is tried.
  const split = (x) => {
    const v = String(x || '').replace(/\\/g, '/').replace(/^\.\//, '')
    if (/^[A-Za-z]:\//.test(v)) return { repo: '', path: v }
    const m = /^([A-Za-z0-9][A-Za-z0-9._-]*):(.*)$/.exec(v)
    return m ? { repo: m[1], path: m[2].replace(/^\.\//, '') } : { repo: '', path: v }
  }
  const target = split(file)
  const f = target.path
  return (paths || []).some((g) => {
    const own = split(g)
    if (own.repo !== target.repo) return false
    const p = own.path
    if (p.endsWith('/**')) return f === p.slice(0, -3) || f.startsWith(p.slice(0, -2))
    if (p.endsWith('/')) return f.startsWith(p)
    const re = new RegExp(`^${p.split('**/').map((s) => s.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')).join('(?:.*/)?')}$`)
    return re.test(f)
  })
}

/**
 * Whether a finding's file is one this card may change: under its paths, or one of the test files
 * its build wrote. Agents often name a file by its absolute path, and the script has no project
 * root, so an absolute path is matched by its trailing segments.
 */
function inCard(card, file, testFiles = []) {
  const f = String(file || '').replace(/\\/g, '/').replace(/^\.\//, '')
  if (!f) return false
  const absolute = /^([A-Za-z]:)?\//.test(f)
  const parts = f.split('/').filter(Boolean)
  const candidates = absolute ? parts.map((_, i) => parts.slice(i).join('/')) : [f]
  const tests = (testFiles || []).map((t) => String(t).replace(/\\/g, '/'))
  return candidates.some((c) => covers(card.paths || [], c) || tests.some((t) => t === c || t.endsWith(`/${c}`)))
}
// @@end cover-rule


// @@section measure-parser
// How a `measure: bytes <glob> <= <number>` line of a plan is read. lib/claims.js evaluates this section and the tests
// phase script has it pasted in, so there is one parser.
const MEASURE = /^\s*[-*]\s+measure:\s*(.*)$/i;
// 5.2.0: a note after the number is read past (`<= 5000 (4,300 now)`, `<= 5000 bytes`, `<= 5000 - the index`): the claims
// check stopped on such a line and the plan author rewrote it. The note starts with a mark or the word "bytes", so a
// unit (`<= 5 KB`, `<= 5k`) is still not understood and is never read as 5 bytes.
const CLAIM = /^bytes\s+(\S+)\s+<=\s+([0-9][0-9_,]*)(?:\s*(?:[^A-Za-z0-9\s.]|bytes?\b).*)?$/i;
// A glob is letters, digits, dot, dash, underscore, slash and star: no shell syntax, no backslash, no drive.
const GLOB = /^[A-Za-z0-9._*/-]+$/;

/** Why a glob is refused, or '' when it stays inside the root. */
function globProblem(glob) {
  if (/^[A-Za-z0-9][A-Za-z0-9._-]*:/.test(glob)) return 'a measure is of the main repository: a path with a repository name is not measured';
  if (!GLOB.test(glob)) return 'the glob may hold only letters, digits, . _ - / and *';
  if (glob.startsWith('/')) return 'the glob must be relative to the project root';
  if (glob.split('/').includes('..')) return 'the glob must not leave the project root';
  return '';
}

/** Every `measure:` line of the plan, read: `{ line, understood, glob, limit }` or `{ line, understood: false, why }`. */
function parseMeasures(planText) {
  const out = [];
  for (const raw of String(planText || '').split(/\r?\n/)) {
    const m = MEASURE.exec(raw);
    if (!m) continue;
    const line = m[1].trim().replace(/^`|`$/g, '');
    const claim = CLAIM.exec(line);
    if (!claim) {
      out.push({ line, understood: false, why: 'not of the form "bytes <glob> <= <number>"' });
      continue;
    }
    const glob = claim[1].replace(/^`|`$/g, '');
    const why = globProblem(glob);
    if (why) out.push({ line, understood: false, why });
    else out.push({ line, understood: true, glob, limit: Number(claim[2].replace(/[_,]/g, '')) });
  }
  return out;
}

// @@end measure-parser
