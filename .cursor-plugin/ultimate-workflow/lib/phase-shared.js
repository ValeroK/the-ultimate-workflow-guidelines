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
// The agents that only search and read run on a smaller model, chosen in code. `experts.js
// script` passes ULTIMATE_WORKFLOW_READER_MODEL as args.readerModel ("inherit" turns it off). A
// reader that returns nothing with the override is asked once more on the agent's default model, so an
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
  log(`${opts.label}: no answer on ${READER_MODEL}; retried on the agent's default model`)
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
// --- build model ---
// The agents that write the tests and the code run on Sonnet unless told otherwise, and the
// diagnosis on the session model. `experts.js script` passes ULTIMATE_WORKFLOW_BUILD_MODEL as
// args.implementerModel; a build.args.json value wins. "inherit" means the agent's default. Before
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
// The tests, proven red, then implementation rounds with a fresh diagnosis after each failed one. One function so the
// build phase and every card of the autopilot run share it: a hand copy would drift. It returns what the build phase
// returns. `o.locate` says what to read, `o.brief` is the standing brief text, `o.label` and `o.phases` name the agents
// and their phase, `o.setPhase` says whether to call phase(), and `o.commitRule` says who commits. `o.fullAtEnd` (a
// card of the unattended run): the rounds run the related tests only and green needs no full run, because the run makes
// the full run one time after all the cards. `o.loop` (`{ cli, feature, card, kind, steps }`): rules 10 to 13 of
// memory/holds.md apply. The outcome of every round is the answer of `experts.js loop-step`, so code decides when to go
// on and when to stop: there is no round limit, and every round that does not end the build goes through that command.
// Without `o.loop` (a build by hand with no feature) the build stops after ROUND_CAP rounds or on a test dispute, and
// hands back to the user. `o.ask` runs an agent (the run counts tokens there). `o.pinned`: the tests that may pass
// before the code, in a plan that changes behaviour. `o.onTestsWritten` runs when the tests are written and before any
// code. A build gives `flags` (a test that is not proven, a dispute about a test) and `testReasons`.
const ROUND_CAP = 3

// What the cards after this one must know: the implementer writes it to a file of the card, and the run puts it in the journal.
const LESSONS_TEXT = 'At most 10 short lines for the cards after this one, from what you saw and not from what you meant to do: what tripped you up, conventions found in the code, decisions later cards must respect, and, when you could not finish, why. Nothing generic, and nothing about the tools of this machine (a linter that is not installed, a program that is not on the PATH) unless a later card must work differently because of it. The run wrote the tests of the card in a step before your round, so tests that were in the tree before your code are correct and are no fault to report; a card runs its related tests, and the full suite runs one time after all the cards. Write no file when there is nothing worth passing on'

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
    passingReasons: {
      type: 'array',
      description: 'In a repair pass: for each test that still passes, why it cannot fail before the implementation',
      items: { type: 'object', required: ['test', 'why'], properties: { test: { type: 'string' }, why: { type: 'string' } } },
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

// A setup fault is the user's to fix, not the agent's.
// A plan with no command for related tests: `verify` alone would run the whole suite, so the agent names the tests.
const targetedRule = (verify, file) => `The plan names no command for related tests, so \`${verify}\` alone would run the whole suite: never run it that way or with --full, and never run the whole suite by hand. The run makes the one full run at the end. Write one command line that runs only the tests of this change and the tests that cover the code you changed into the file \`${file}\`, then run \`${verify} --targeted-file ${file}\`. Report green when that passed after your last change.`

// The folder of the plugin that runs a build, from the experts folder that experts.js script embeds (`args.expertsDir`).
// A run on the plugin's own repository has a copy of the same folders in the project, so the read-only rule names this
// one by its path: in the host-practice run the old rule, which named no path, kept card v3 from a fix in the project.
const pluginDirOf = (expertsDir) => String(expertsDir || '').replace(/[\\/]experts[\\/]?$/, '')

// A test run can outlast the Bash tool's default 2 minutes: moved to the background, it was waited on with a loop whose
// `pgrep -f verify.js` matched the loop itself, which held a card for its whole 400 s timeout.
// The number is the host's BASH_MAX_TIMEOUT_MS when the staged script carries it.
const TEST_TIME_RULE = 'A test run can take minutes: give each Bash call that runs tests the timeout 600000, so it finishes in the foreground. Never move a test run to the background or wait for one with a loop.'
  .replace('600000', String((typeof args !== 'undefined' && args && args.testTimeoutMs) || 600000))

// The commands of the confirmed plan that start and stop the project's app: the one exception to the rules on services.
const APP = (typeof args !== 'undefined' && args && args.appCommands) || {}
const APP_COMMANDS = [APP.start && `start it with \`${APP.start}\``, APP.stop && `stop it with \`${APP.stop}\``].filter(Boolean).join(' and ')

// Rule 11: the repeat stop compares the failing test names that verify.js recorded, so a red round has to leave a run.
// A fix that no agent of the run may make (Cortex M0b, 2026-12-11: an edit of .claude/settings.json that the permission
// classifier refused each round; a container that the environment rule forbids to recreate). The card stops at once and
// the report names what the person does, in one line.
const HUMAN_ACTION_TEXT = `Only when no agent of the run may make the fix: a protected file whose edit is refused (such as .claude/**), a permission that the host or its classifier denied, or a step that the environment rule forbids (start, stop or recreate a service or a container${APP_COMMANDS ? ' other than the app through the commands of the confirmed plan' : ''}, a change outside the run folder). The one action a person must take, in one line: the file and the change, or the command. Empty in every other case`
const HUMAN_ACTION_RULE = 'When the only fix is one that you may not make (an edit that was refused, a permission that was denied, or a step that the environment rule forbids), do not try it again and do not work around it: report green false and write in humanAction the one action a person must take, in one line (the file and the change, or the command). The card then waits for that person.'
const RED_RUN_RULE = 'Before you report green false, make your last test run with that command, change no file after it, and let it fail: code reads the names of the failing tests from that run, not from your report. When it cannot read them, the loop stops after 5 failed rounds.'

const ENVIRONMENT_RULE ='When the tests cannot run because of this machine or checkout (a dependency, a tool or a file that git ignores is not there, a service is down, a permission is refused), do not fix that: install nothing, download nothing, and create no link or copy of anything outside this working folder. Report green false and say exactly what is missing.'
// The unattended run (rule 14): the agent can repair a missing listed dependency in the folder of the run, and says what
// it did. By hand the rule above stays.
const RUN_ENVIRONMENT_RULE = `When the tests cannot run because of this machine or checkout (a dependency, a tool or a file that git ignores is not there), repair it only inside these limits. ${HOLD_WORDS[14]} Install only a dependency that the dependency files of the last commit list, or that the confirmed plan names: add no dependency, and change no dependency file or lockfile for this. When a dependency file of the working copy lists a package that neither of these two has, also one that this work added, run no install command that reads that file: report green false and name the package in decisions as major. Change nothing in another checkout, in a folder for all users or in a setting of the system, start no service, and create no link or copy to anything outside this working folder. When this is not enough (a service is down, a permission is refused, nothing lists what is missing), stop there: report green false and say exactly what is missing. Files under .ultimate-workflow/ are the run's records, written only by code: never edit, create or delete one.`
/** The environment rule of a role that edits in the run, with the command that puts a repair into the report. */
const runEnvironmentRule = (cli, feature, card, round) => `${APP_COMMANDS ? RUN_ENVIRONMENT_RULE.replace('start no service', () => `start no service (except the project's app, only with the commands of the confirmed plan: ${APP_COMMANDS}; never touch the containers of another checkout)`) : RUN_ENVIRONMENT_RULE} Report each repair: right after it run \`${cli} loop-note --feature ${feature} --card ${card} --round ${round} --kind env --text "<what you installed or repaired, and the command, in plain words with no quotes>"\`.`

const TESTS_NOT_YOURS = 'The tests are not yours. Never edit, add or delete a test file, not even to correct a test that is wrong: a test that the code round changes proves nothing about the code. Never make a test pass by special-casing its input. If a test does not agree with the plan, leave it failing, report green false, and say in your summary which test and which line of the plan: the tests then go back to the tester, and you get them again, corrected.'
// The unattended run (rules 12 and 13): the agent repairs a wrong test itself and no test change stops the build. Code
// finds each changed test; the report and the final review get it with its reason.
const TESTS_IN_LOOP = `A test that is wrong (it does not agree with the plan, or it is wrong where the plan does not settle it) is yours to repair, in any test file, including a test file that is not part of this card. ${HOLD_WORDS[13]} ${HOLD_WORDS[12]} List each test file you change in testEdits with the reason, and with the plan line it did not agree with, copied word for word, when there is one. Change a test only when the test is wrong, never only because the code fails it. Never remove an assertion with no replacement, never add a skip or an expected-failure mark, and never make a test pass by special-casing its input. When you think a test is wrong and you leave it failing, report green false and name it in testDisputes.`

// Rule 11: the root-cause step, before the attempt that follows the first repeat of the failing tests, and the second
// failed round whose names code cannot read. Its answer goes to the next attempt, to the report and into the stop.
const rootCauseSchema = (base) => ({
  ...base,
  required: [...base.required, 'evidence', 'whyNotFixed', 'plan'],
  properties: {
    ...base.properties,
    evidence: { type: 'string', description: 'What shows the root cause: the lines of the real failure output and of the code, with file and line' },
    whyNotFixed: { type: 'string', description: 'Why the earlier attempts did not fix it' },
    plan: { type: 'string', description: 'A fix that differs from the earlier attempts' },
  },
})
const ROOT_CAUSE = rootCauseSchema({ type: 'object', required: ['cause'], properties: { cause: { type: 'string', description: 'The root cause' } } })
/** What the root-cause step is asked. `step` is the answer of loop-step, `earlier` what each earlier attempt said. */
const rootCauseTask = (step, earlier) => `This is the root-cause step of rule 11, before the next attempt. ${step.analyse === 'list' ? `The same tests fail again: ${(step.failures || []).join(', ')}.` : `Code cannot read the names of the failing tests: ${step.unreadable}.`}
Analyse why exactly these tests fail. Read the real failure output (the newest .ultimate-workflow/verify.log of each repository, and the output given here) and the code. State the root cause in cause, and its evidence in evidence. Say in whyNotFixed why the earlier attempts did not fix it, and plan in plan a fix that differs from theirs.
What the earlier attempts said:
${earlier.filter(Boolean).map((s) => `- ${s}`).join('\n') || '- nothing'}`
const analysisText = (a) => (a && a.plan !== undefined ? `Root cause: ${a.cause}\nEvidence: ${a.evidence}\nWhy the earlier attempts did not fix it: ${a.whyNotFixed}\nThe different fix: ${a.plan}` : 'The root-cause step gave no analysis.')
/** What a stop shows of the analyses of its loop; '' with none. */
const analysesText = (list) => (list.length ? `\n\nRoot-cause analysis (rule 11):\n${list.map(analysisText).join('\n\n')}` : '')
/** What the attempt after the root-cause step is told, with the approach of the round that failed. */
const retryNoteOf = (approach, analysis) => `\n${HOLD_WORDS[11]}\nThe approach that failed: ${approach}\nTHE ROOT-CAUSE ANALYSIS\n${analysisText(analysis)}\n${analysis && analysis.plan !== undefined ? 'Follow its plan. When you do not follow it, say in your summary why.' : 'Find the root cause yourself, and make a different fix.'}\n`

// What of a build's own choices is major (rule 21), and what never is. No note of rules 15 to 20 or of the function rule
// is an example of major.
const NOT_MAJOR_FILES = `A file outside the paths of the card is not major, and neither is a deletion or a rename that the work needs. ${HOLD_WORDS.function} The one exception, which is major: deleting or renaming a migration or a sensitive file with no plan line that says to remove, rename, drop, delete or replace that file.`
const MAJOR_EXAMPLES = 'Examples of major: a new dependency or package source that the plan does not state; an edit of an existing migration, or a change that removes data, that the plan does not state; an edit of a real environment file, of package access settings, of code approval rules, of an automated workflow or of a security setting, that the plan does not state; a new external host that the plan does not name.'
const MAJOR_RULE = `${HOLD_WORDS[21]} ${MAJOR_EXAMPLES} ${NOT_MAJOR_FILES}`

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
      items: { type: 'object', required: ['what', 'major'], properties: { what: { type: 'string' }, why: { type: 'string' }, major: { type: 'boolean', description: MAJOR_RULE } } },
    },
    failureOutput: { type: 'string', description: 'Verbatim, when not green' },
    fullSuiteGreen: { type: 'boolean', description: 'True only if the full run (verify --full) was run after the last change and passed' },
    testEdits: {
      type: 'array',
      description: 'Every test file you changed, with the reason. Empty when you changed none',
      items: { type: 'object', required: ['file', 'why'], properties: { file: { type: 'string' }, planLine: { type: 'string', description: 'A line of the plan, copied word for word, that the old test contradicted, when there is one' }, why: { type: 'string' } } },
    },
    testDisputes: {
      type: 'array',
      description: 'Every test you think is wrong and left failing. Empty when there is none',
      items: { type: 'object', required: ['test', 'why'], properties: { test: { type: 'string', description: 'file::name' }, why: { type: 'string' } } },
    },
    summary: { type: 'string' },
  },
}

// The code round of a card's loop also names a fix that only a person can make; a fix of the run does not.
const BUILT_IN_LOOP = { ...BUILT, properties: { ...BUILT.properties, humanAction: { type: 'string', description: HUMAN_ACTION_TEXT } } }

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
    humanAction: { type: 'string', description: HUMAN_ACTION_TEXT },
  },
}

// What the tester reports when the run sends it the tests a diagnosis called wrong: a verdict for each one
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

// A failed full run is not followed by the whole suite again: it is slow.
const FAILED_FIRST =
  "After a full run that fails, do not run the full suite again at once: correct the cause, run only the tests that failed (with the project's runner, by file or by name) until they pass, and then make the full run one more time."

const TESTS_COMMIT_RULE ='Never stage or commit: the user commits the whole change after the review.'
const IMPLEMENT_COMMIT_RULE = 'Never stage or commit, not even part of the work: the user commits the whole change after the review, and a partial commit is refused by the gates.'

// The commands of a card's loop. Code decides the outcome (experts.js loop-step); an answer that cannot be used ends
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
async function loopStepOf(lp, label, { card, round, kind, status, failure = '', noted = false }) {
  const failureFile = `.ultimate-workflow/run/${lp.feature}/cards/${card}/failure-${round}.txt`
  const command = `${lp.cli} loop-step --feature ${lp.feature} --card ${card} --round ${round} --kind ${kind} --status ${status}${lp.plan ? ` --plan ${shellArg(lp.plan)}` : ''}${status === 'red' ? ` --failure-file "${failureFile}"` : ''}${noted ? ' --noted' : ''}`
  const written = status === 'red' ? [{ path: failureFile, text: String(failure).trim() || '(the round reported no failure output)' }] : []
  const [got] = await lp.steps(label, [command], written)
  return loopAnswerOf(got)
}

/** The line of a loop-step command as the loop reads it: an answer that cannot be used is a decision, never `continue` or `resolved`. */
function loopAnswerOf(got) {
  if (!got || got.ok !== true || !LOOP_OUTCOMES.includes(got.outcome)) return { outcome: 'decision', failedStep: 'loop-step', reason: `loop-step gave no usable answer${got && got.reason ? `: ${got.reason}` : ''}` }
  return got
}

/**
 * One `loop-note` command: a choice or a flag of the agent, written to the log of the run. True when the command said ok.
 * With `textFile` the text goes whole through that file: a test name can hold what a command line cannot carry.
 */
async function loopNoteOf(lp, label, { card, round, kind, text, textFile = '' }) {
  const said = textFile ? `--text-file "${textFile}"` : `--text "${plainArg(text) || 'no reason given'}"`
  const [got] = await lp.steps(label, [`${lp.cli} loop-note --feature ${lp.feature} --card ${card} --round ${round} --kind ${kind} ${said}`], textFile ? [{ path: textFile, text }] : [])
  return got && got.ok === true ? { ok: true } : { ok: false, reason: (got && got.reason) || 'loop-note gave no usable answer' }
}

/** A flag of the agent that nothing waits for: queued when the script has a queue (`lp.queue`), written with its next step; else written at once. */
async function flagNoteOf(lp, label, note) {
  if (!lp.queue) return loopNoteOf(lp, label, note)
  // With a `fallback` the agent wrote the text to `textFile` itself, and the queue holds the path, not the text.
  lp.queue({ card: note.card, round: note.round, kind: note.kind, text: note.fallback || note.text, ...(note.fallback ? { textFile: note.textFile } : {}) })
  return { ok: true }
}

async function buildLoop(o) {
  const ask = o.ask || agent
  const label = o.label || ((s) => s)
  const ph = o.phases || { tests: 'Tests', implement: 'Implement', verify: 'Verify' }
  const resumed = o.resume ? { resumedAt: 'implement', resumeReason: o.resume.reason } : {}
  const testsWhere = o.testsWhere || 'its confirmed Tests section'
  // The test writer gets the brief of the tests, the code writer that of the code; one `brief` serves both.
  const TESTS_BRIEF = o.testsBrief === undefined ? o.brief : o.testsBrief
  const CODE_BRIEF = o.codeBrief === undefined ? o.brief : o.codeBrief
  // In the unattended run the agents that can write save what the run keeps (lessons, the reason of a note) to files of the
  // card themselves: agent text never goes into the prompt of a command step.
  const agentFiles = Boolean(o.loop && o.loop.queue)
  const cardFile = (name) => `.ultimate-workflow/run/${o.loop.feature}/cards/${o.loop.card}/${name}`
  const lessonsRule = (replace) => (agentFiles ? `\n\nLessons. With the Write tool write the file ${cardFile('lessons.txt')}, one lesson a line${replace ? ' (replace the file; your lessons are the ones the next cards read)' : ''}. ${LESSONS_TEXT}.` : '')
  const envRule = (round) => (o.loop ? runEnvironmentRule(o.loop.cli, o.loop.feature, o.loop.card, round) : ENVIRONMENT_RULE)
  const tests = o.resume ? { filesWritten: o.resume.testFiles, testsFailAsExpected: true, testCommand: o.command } : await ask(
    `${o.locate} ${EXPERT_NOTE}${TESTS_BRIEF}

Write the tests from ${testsWhere}: the tests it names, and no others. Only the tests. Do not write the implementation yet. ${o.testsCommitRule || TESTS_COMMIT_RULE}

${envRule(1)}

Then RUN them and confirm they FAIL.

A new test that passes before the implementation exists is testing nothing, and it is invisible afterwards -- a green suite looks the same whether its tests constrain the behaviour or merely coexist with it. If any new test passes now, list it in unexpectedlyPassing and say so plainly. That is a finding, not a convenience.

If the section names a test you cannot write as it is (it contradicts the plan, or another test of the section), do not write it and do not write a changed form of it: list it in notWritten with the reason. The user confirmed that section, so a test left out without a word is a fault.

Report the project's real verification command as testCommand, and as targetedCommand one command line that runs only the tests you wrote.${o.targetedOnly ? ' Run only those: do not run the whole suite.' : ''}${lessonsRule(false)}`,
    { agentType: agentName('uw-implementer'), label: label('write-tests'), phase: ph.tests, schema: WROTE, ...modelOpt(o.implementerModel) }
  )

  if (!tests) {
    return { ok: false, error: 'The test-writing step failed. Nothing was implemented.' }
  }

  const testCommand = o.command || tests.testCommand
  log(`${tests.filesWritten.length} test files written; verify command: ${testCommand}`)
  const slash = (p) => String(p).replace(/\\/g, '/')
  const pinnedFile = (f) => (o.pinned || []).some((p) => slash(p) === slash(f) || slash(f).endsWith(`/${slash(p)}`))
  const unpinned = (list) => (list || []).filter((t) => !pinnedFile(String(t).split('::')[0]))
  const passing = tests.unexpectedlyPassing || []
  // A plan that changes behaviour pins the tests that pass before the code (they hold the old behaviour): each one is on record.
  const allPinned = !tests.testsFailAsExpected && passing.length > 0 && unpinned(passing).length === 0

  // A verify card comes after the tasks of its need, so its test can pass the first time it runs: the tasks already did the work.
  // That is not a stop. The tests are committed, and the result says that nothing proved they can fail.
  const isVerify = Boolean(o.loop && o.loop.kind === 'verify')

  // What the report and the final review get beside the result: tests that are not proven, and disputes about a test.
  const flags = []
  // `fallback`: the entry that code makes when the agent's file `<step>.txt` is not there; the log then holds no agent text from code.
  const flag = async (kind, step, text, round = 1, fallback = '') => {
    if (flags.some((f) => f.kind === kind && f.text === text)) return
    flags.push({ kind, text })
    const noted = await flagNoteOf(o.loop, label(step), { card: o.loop.card, round, kind, text, fallback: agentFiles ? fallback : '', textFile: `.ultimate-workflow/run/${o.loop.feature}/cards/${o.loop.card}/${step}.txt` })
    if (!noted.ok) log(`The ${kind} flag was not written to the log of the run (${noted.reason}); it stays in the result: ${text}`)
  }
  const testReasons = []
  const reasonsOf = (list) => {
    for (const x of list) if (x && (x.file || x.test) && x.why) testReasons.push({ file: String(x.file || x.test).split('::')[0], why: String(x.why) })
  }
  let last = null
  const extras = () => ({ ...(flags.length ? { flags } : {}), ...(testReasons.length ? { testReasons } : {}) })

  // Rule 10: a new test that passes before the code proves nothing, and the tester gets one pass to repair it. Then the
  // build goes on, and each test that still passes is reported as not proven, with the reason.
  const toRepair = o.loop && !o.resume && !isVerify && (tests.filesWritten || []).length > 0 ? unpinned(passing) : []
  if (toRepair.length > 0) {
    const repair = await ask(
      `${o.locate} ${EXPERT_NOTE}${TESTS_BRIEF}

You are the tester of this change. These new tests passed before any code was written, so nothing shows that they can fail:
${JSON.stringify(toRepair)}

${HOLD_WORDS[10]} This is that pass. Repair each of them: make it check the behaviour that ${testsWhere} names and that is still missing, so that it fails now. Change only tests: do not write the implementation. Never make a test fail by an assertion that is wrong. When a test cannot fail before the implementation (the behaviour is there already), leave it. Then run the tests again. Report in unexpectedlyPassing every test that still passes, and for each one in passingReasons why.${agentFiles ? ` With the Write tool write the reason of the n-th test of unexpectedlyPassing (n counts from 1) to the file ${cardFile('unproven-<n>.txt')}: one line, the test name, a colon, the reason.` : ''} ${o.testsCommitRule || TESTS_COMMIT_RULE}

${envRule(1)}`,
      { agentType: agentName('uw-implementer'), label: label('repair-tests'), phase: ph.tests, schema: WROTE, ...modelOpt(o.implementerModel) }
    )
    // A pass that ran no test says nothing: each test it was sent is still not proven.
    const ran = Boolean(repair) && (repair.testsFailAsExpected === true || (repair.unexpectedlyPassing || []).length > 0)
    const reasons = (repair && repair.passingReasons) || []
    // A pass in which every test fails now can leave the list out.
    for (const [i, t] of (ran ? repair.unexpectedlyPassing || [] : toRepair).entries()) {
      if (ran && !unpinned([t]).length) continue
      const own = reasons.find((r) => r && r.test === t)
      await flag('unproven', `unproven-${i + 1}`, `${t}: ${own ? own.why : repair ? `the tester gave no reason: ${repair.summary}` : 'the tester returned nothing'}`, 1, `a new test passed before any code and the tester wrote no file for its reason (test ${i + 1} of its list)`)
    }
    if (repair) {
      tests.filesWritten = [...new Set([...tests.filesWritten, ...(repair.filesWritten || [])])]
      if (repair.targetedCommand) tests.targetedCommand = repair.targetedCommand
    }
  }
  const testFiles = tests.filesWritten || []
  // The tests of a verify card that passed before its code, pinned ones apart: all of them, or some beside tests that failed.
  // Also when the card wrote no test file. A verify card may only run tests that exist, and it is not parked for that.
  // It is not proven either: the report names each of its tests.
  const passedNow = isVerify ? unpinned(passing) : []
  // When every test of the card passed before any code, the run confirms it with one command (below). The snapshot step
  // carries that command, so the same tests do not run twice.
  const confirmFirst = !o.resume && passedNow.length > 0 && !tests.testsFailAsExpected && o.confirmPassed && tests.targetedCommand ? tests.targetedCommand : ''
  // The test files as they are before the first code round: what the tester's pass changes is counted against them. When
  // the tests were written in this build, code also records them (`asWritten`), so that every later change is found.
  const snapshotTests = async (asWritten, confirm = '') => Boolean(o.correctTests && testFiles.length > 0 && (await o.correctTests.snapshot(testFiles, asWritten, confirm)))
  let guarded = await snapshotTests(!o.resume, confirmFirst)

  // A resumed card does not write its tests again: what the first build saw comes back with the resume.
  const unproven = o.resume ? o.resume.verifyPassedFirst || [] : passedNow
  const verifyPassedFirst = unproven.length > 0
  // Said at once, so that a card this build cannot finish keeps it with its parked work.
  // An empty list is said too: it clears the record of an earlier build of this card.
  if (isVerify && o.onVerifyPassedFirst) o.onVerifyPassedFirst(unproven)
  if (verifyPassedFirst) log(`The verify tests passed on their first run, so nothing proved that they can fail: ${unproven.join(', ')}`)

  if (!tests.testsFailAsExpected && !allPinned && !verifyPassedFirst && toRepair.length === 0) {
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
      ...(o.loop && o.loop.deferGreen ? { close: { round: 0 } } : {}),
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
      ...extras(),
    }
  }

  if (o.setPhase !== false) phase(ph.implement)

  let round = 0
  let diagnosis = null
  // The failure of the last red round, as loop-step hashes it.
  let redHash = ''
  // Rule 11. `analysing`: the answer of loop-step that asks for the root-cause step of this round. After that step,
  // `failedApproach` (the summary of the round that failed) and its answer go to the next attempt.
  let analysing = null
  let failedApproach = ''
  let analysis = null
  const rootCauses = []
  // Rule 21: the choices of the work as the last round leaves it. Each round is shown the choices declared before it
  // and lists again the ones its work still holds, so a major one of a red round still stops the card while the work
  // holds it, and one a later round undid does not. In the host-practice run, card v3's round 1 declared "did not edit
  // scanReads" as major and round 2 edited it and went green: the card was parked for a choice it no longer held.
  // Changes that code finds in the diff (a dependency, a schema, a removal...) are judged from the diff whatever is declared.
  let choices = []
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
    escalation: `${escalationText(round, diagnosis, history, step.reason)}${analysesText(rootCauses)}`,
    // What the run compares between two cards (rule 22): a stop on red tests, by its list of failing names. With names
    // that code cannot read there is no list, and such a stop matches no other.
    ...(step.hash || step.unreadable ? { redTests: true } : {}),
    ...(step.hash ? { failureHash: step.hash } : {}),
    ...extras(),
    ...loopOf('decision', step),
  })
  // What the tester or the code round changed in the tests, for the result.
  let correction = null
  // The unattended run only (`o.correctTests`): one pass of the tester for each build.
  let testerRan = false
  const testerRules = () => `Verify every one of these tests against the plan, all in this one pass. The plan is what the user confirmed, so it decides. A test that does not agree with the plan: correct it so that it asserts what the plan says. A test that is wrong where the plan does not settle it: correct it to what the goal of the plan asks for, and say that the plan does not settle it. A test the change does not need (the plan does not ask for what it checks, or it repeats another test): remove it. A test that agrees with the plan: leave it, and say so. While you are in these files, verify their other tests in the same way, so that the code is written one time against tests that are right. The aim is that these files hold the tests this change needs, and only those.

${envRule(round)}

The plan decides, never the code: do not change or remove a test because the code fails it. Do not add a skip or an expected-failure mark: a test is right, corrected or removed. Do not touch any file that is not a test file: the implementation is not yours. ${o.testsCommitRule || TESTS_COMMIT_RULE}

Report one entry for each test you were sent, with its verdict, and one for each other test you changed or removed. For each of those give what it asserted, what it asserts now (nothing, when removed), the line of the plan and why. The agent that writes the code next, and the user, read your report and nothing else about this, so make it complete.`
  const testerOpts = { agentType: agentName('uw-implementer'), label: label('correct-tests'), phase: ph.verify, schema: CORRECTED, ...modelOpt(o.implementerModel) }
  /** After a pass of the tester: what code counted against the tests before it, and the new baseline. */
  const afterTester = async () => {
    if (!guarded) return []
    const c = await o.correctTests.check()
    guarded = await snapshotTests(false)
    return c && Array.isArray(c.problems) ? c.problems : []
  }

  // With loop-step there is no round limit (rule 11): each round below ends the build or is judged by that command.
  while (o.loop || round < ROUND_CAP) {
    round += 1
    const retryNote = failedApproach ? retryNoteOf(failedApproach, analysis) : ''
    failedApproach = ''

    const attempt = await ask(
      `${o.locate} ${EXPERT_NOTE}${CODE_BRIEF}

Write the minimal implementation that makes the tests pass. ${
  o.verify
    ? o.targetedOnly
      ? targetedRule(o.verify, cardFile('targeted.txt'))
      : o.fullAtEnd
      ? `After each change run \`${o.verify}\`: it runs the tests related to what you changed, or the full suite when the change needs it, and says which. Never add --full and never run the full suite by hand: the run makes one full run after all the cards, and a full run here is time spent twice. Report green when that command passed after your last change; run it one more time if you changed anything after it passed.`
      : `After each change run \`${o.verify}\`: it runs the tests related to what you changed, or the full suite when the change needs it, and says which. Do not run the full suite by hand while iterating. When it passes, run \`${o.verify} --full\` once. Report green only if that full run passed after your last change, and set fullSuiteGreen to say so. ${FAILED_FIRST}`
    : `Run \`${testCommand}\` and report whether it is green.`
} ${TEST_TIME_RULE}
${
  diagnosis
    ? `\nThis is attempt ${round}. A previous attempt failed and a fresh reader diagnosed it:\n${JSON.stringify(diagnosis, null, 2)}\n\nUse that diagnosis. Do not re-derive it, and do not repeat the fix that already failed.${o.loop && diagnosis.kind === 'env' ? ' The diagnosis says the environment is wrong: this is the one round that repairs it, inside the limits of the environment rule below. When you cannot, say why in your summary.' : ''}`
    : ''
}${retryNote}

${o.implementCommitRule || IMPLEMENT_COMMIT_RULE}

${envRule(round)}

Smallest change that works. Nothing beyond the plan. Do not improve adjacent code, reformat untouched lines, or rename anything not in scope -- every changed line must trace to a plan item.${o.pluginDir ? ` The folder of the plugin that runs this build, \`${o.pluginDir}\`, is read-only: never create or edit a file in it. A file outside that folder is the project's, also when it is a copy of the plugin's code.` : ''}

List in decisions every choice you made that the plan does not state, each with major true or false. ${MAJOR_RULE} Minor: everything else (a helper's name, an error message, an internal structure). A major one is not committed without the user, so prefer the plan's way when there is one.${choices.length ? `\n\nEarlier rounds declared these choices:\n${choices.map((d) => `- ${d && d.what} (${d && d.major === true ? 'major' : 'minor'})`).join('\n')}\nIn decisions, list each one that the work still holds, and any new one. Leave out one that the work no longer holds.` : ''}

${o.loop ? TESTS_IN_LOOP : TESTS_NOT_YOURS}${agentFiles ? ` With the Write tool write the account of the n-th test of testDisputes (n counts from 1) to the file ${cardFile(`dispute-${round}-<n>.txt`)}: one line, the test, a colon, why.` : ''}

Some tests may have been failing before this change and be recorded as old (the plan lists them under "Known failures"). They are not yours: do not edit, skip or work around them. The full run already allows exactly those, and it says "N known failures ... and 0 new" when only they fail; any other failing test is yours.

When not green, include the failure output verbatim.${o.loop && o.verify ? ` ${RED_RUN_RULE}` : ''}${o.loop ? ` ${HUMAN_ACTION_RULE}` : ''}${lessonsRule(true)}`,
      { agentType: agentName('uw-implementer'), label: label(`attempt-${round}`), phase: round === 1 ? ph.implement : ph.verify, schema: o.loop ? BUILT_IN_LOOP : BUILT, ...modelOpt(o.implementerModel) }
    )

    if (!attempt) {
      history.push({ round, note: 'the implementer returned nothing' })
      break
    }

    last = attempt
    const listed = []
    for (const d of Array.isArray(attempt.decisions) ? attempt.decisions : []) {
      if (!listed.some((x) => JSON.stringify([x.what, x.major]) === JSON.stringify([d && d.what, d && d.major]))) listed.push(d)
    }
    // An answer with no decisions field says nothing about them, so the choices declared before stay; an empty list is
    // the round saying its work holds none.
    if (Array.isArray(attempt.decisions)) choices = listed
    // With verify.js, green means the full suite passed at the end, not only the related tests.
    const green = attempt.green === true && (!o.verify || o.fullAtEnd === true || attempt.fullSuiteGreen === true)
    history.push({ round, green, summary: attempt.summary, ...(attempt.green && !green ? { note: 'reported green without a passing full run' } : {}) })

    // Rules 12 and 13: no test change and no dispute about a test stops the build. The reason of each change goes to the
    // commit, which finds the changed tests by code, and each dispute is flagged.
    const edits = (Array.isArray(attempt.testEdits) ? attempt.testEdits : []).filter((e) => e && e.file)
    reasonsOf(edits)
    if (o.loop) {
      for (const [i, d] of (Array.isArray(attempt.testDisputes) ? attempt.testDisputes : []).filter((x) => x && x.test).entries()) {
        await flag('dispute', `dispute-${round}-${i + 1}`, `${d.test}: ${d.why}`, round, `the code round disputed a test and wrote no file for its account (dispute ${i + 1} of round ${round})`)
      }
    }
    if (green && o.loop && edits.length > 0) {
      const entries = edits.map((e) => ({ test: e.file, verdict: 'corrected', planReference: e.planLine || '', why: e.why }))
      correction = { round, byCodeRound: true, citedPlan: entries.every((e) => e.planReference), named: entries, tests: entries, corrected: entries, counted: [], outcome: 'corrected' }
      history.push({ round, note: `the code round changed ${edits.length} test file(s): ${edits.map((e) => e.file).join(', ')}` })
    }

    if (green) {
      let step = null
      // The run asks for this answer in its one close step (`card-close`), after the decisions are known.
      if (o.loop && !o.loop.deferGreen) {
        step = await loopStepOf(o.loop, label(`loop-${round}`), { card: o.loop.card, round, kind: o.loop.kind, status: 'green', noted: notedRound === round })
        if (step.outcome !== 'resolved' && step.outcome !== 'resolved-note') return loopStop(step)
      }
      log(`Green on round ${round}`)
      // A task card that changed no file is closed only on a passing run of its own tests at this commit: the run makes it.
      if (!isVerify && o.confirmPassed && (attempt.filesChanged || []).length === 0 && tests.targetedCommand) await o.confirmPassed(tests.targetedCommand)
      return {
        ok: true,
        green: true,
        rounds: round,
        ...(step ? loopOf(step.outcome) : {}),
        ...(o.loop && o.loop.deferGreen ? { close: { round, noted: notedRound === round, stop: loopStop } } : {}),
        testFiles: tests.filesWritten,
        ...(verifyPassedFirst ? { verifyPassedFirst: unproven } : {}),
        ...resumed,
        briefsLoaded: o.briefsLoaded || [],
        skillsLoaded: o.skillsLoaded || [],
        filesChanged: attempt.filesChanged,
        notDone: attempt.notDone || [],
        noticed: attempt.noticed || [],
        decisions: choices,
        testsNotWritten: tests.notWritten || [],
        history,
        summary: attempt.summary,
        ...(correction ? { testCorrection: correction } : {}),
        ...extras(),
      }
    }

    // Rule 14: after a diagnosis of kind env, this round was the one repair of the environment. The stop names what is
    // missing and what that round said.
    const repaired = o.loop && diagnosis && diagnosis.kind === 'env' ? diagnosis : null
    const envStop = (found) => {
      const why = `the environment is not ready: ${found.cause} Fix: ${found.suggestedFix} The repair round could not repair it: ${attempt.summary || 'it said nothing'}`
      return {
        ...(correction ? { testCorrection: correction } : {}),
        ok: false,
        green: false,
        stoppedAt: `round ${round}`,
        reason: why,
        environment: why,
        diagnosis: found,
        history,
        testFiles: tests.filesWritten,
        escalation: `${why}${analysesText(rootCauses)}`,
        ...extras(),
      }
    }

    // A fix that only a person can make: the card stops at once, held for that person, and the reason starts with the action.
    const humanStop = (action, found = diagnosis) => ({
      ...loopStop({ reason: `only a person can make the fix: ${action}` }),
      ...(found ? { diagnosis: found } : {}),
      humanAction: action,
    })

    let redStep = null
    if (o.loop) {
      redStep = await loopStepOf(o.loop, label(`loop-${round}`), { card: o.loop.card, round, kind: o.loop.kind, status: 'red', failure: attempt.failureOutput || '' })
      // The round says that only a person can make the fix: no other round, and no diagnosis, can.
      if (humanOf(attempt)) return humanStop(humanOf(attempt))
      // A stop right after the repair of the environment, on the same tests or on names nobody can read, is its stop.
      if (redStep.outcome !== 'continue') return repaired && (redStep.unreadable || (redStep.hash && redStep.hash === redHash)) ? envStop(repaired) : loopStop(redStep)
      redHash = redStep.hash || ''
      if (redStep.analyse) analysing = redStep
    }

    if (!o.loop && round >= ROUND_CAP) break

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

Read the relevant code and tests. Say what is actually wrong -- not what might be. Give the failure a short stable signature.

If the TEST looks wrong rather than the code, say so: that is a legitimate outcome. Then do not stop at the test that failed: read every test in the test files of this change against the plan, and name in wrongTests every one that does not agree with it, each with what it asserts, what the plan says, and planReference (the plan file and line, with the words of the plan). One wrong test often has others like it, and they all go back to the tester in one pass. Leave planReference empty for a test where the plan does not settle which of the two is right.${o.loop ? '\n\nGive the diagnosis a kind. wiring: every piece works alone and nothing connects them, so the connection is to be written; that is a choice the run records. fix: the code is wrong. test-correction: the test is wrong. env: the failure comes from the machine or the checkout (something missing, down or refused), and no change of the code or the tests would be the right fix. Use env only for that; say in cause what is missing and in suggestedFix what repairs it: the next round may install the listed dependencies of the project inside the folder of the run, and the card stops when that round cannot repair it.\n\nhumanAction: fill it in only when no agent of the run may make the fix (a refused edit of a protected file such as .claude/**, a denied permission, or a step that the environment rule forbids, such as to start or recreate a service or a container). Then the card stops at once and waits for that person, so write the one action in one line: the file and the change, or the command.' : ''}${analysing ? `\n\n${rootCauseTask(analysing, history.map((x) => x.summary || x.note))}` : ''}`,
      { agentType: agentName('uw-reviewer'), label: label(`diagnose-${round}`), phase: ph.verify, schema: analysing ? rootCauseSchema(DIAGNOSIS) : DIAGNOSIS, ...modelOpt(o.diagnoserModel) }
    )
    if (analysing) {
      analysing = null
      analysis = next
      rootCauses.push(next)
      failedApproach = attempt.summary || 'the change of the last round'
      await flag('root-cause', `note-root-cause-${round}`, `round ${round}: ${analysisText(next)}`, round)
    }

    if (o.loop && humanOf(next)) return humanStop(humanOf(next), next)

    // The first diagnosis of kind env gives the next round its one repair (rule 14). A second one stops the card and the
    // run: another round would fail the same way, or "fix" it with something the user never agreed to.
    if (o.loop && next && next.kind === 'env') {
      if (repaired) return envStop(next)
      diagnosis = next
      continue
    }

    diagnosis = next

    // By hand with no loop-step, a dispute about a test goes to the user.
    if (!o.loop && next && next.testMayBeWrong) {
      return {
        ok: false,
        green: false,
        stoppedAt: `round ${round}`,
        reason: 'The diagnosis says the test may be wrong, not the code. That needs a decision, not another attempt.',
        diagnosis: next,
        history,
        testFiles: tests.filesWritten,
        escalation: escalationText(round, next, history),
      }
    }

    // Rule 13: a dispute about a test never stops the build. The first time, the tests the diagnosis names go back to the
    // tester in one pass, and the next code round gets the full account. When the tester changes nothing, and at
    // every later dispute, the code round gets the dispute and may repair the test. Each dispute is flagged. A dispute
    // that never settles ends as any failure does: the same tests fail again (rule 11). Code counts the tests and the
    // assertions before and after the tester (lib/test-guard.js) for the user to see; the counts stop nothing.
    if (next && next.testMayBeWrong) {
      const named = (Array.isArray(next.wrongTests) ? next.wrongTests : []).filter((w) => w && w.test)
      let pass = null
      let fixed = null
      if (named.length > 0 && o.correctTests && !testerRan) {
        testerRan = true
        fixed = await ask(
          `${o.locate}

You are the tester of this change: its tests are yours. A build round failed, and a fresh reader says that tests are wrong, not the code. These are all the tests it named, with what the plan says for each:
${JSON.stringify({ cause: next.cause, wrongTests: named }, null, 2)}

The test files of this change: ${JSON.stringify(testFiles)}

${testerRules()}`,
          testerOpts
        )
        const answered = (fixed && Array.isArray(fixed.tests) ? fixed.tests : []).filter((x) => x && x.test)
        pass = {
          round,
          named,
          tests: answered,
          corrected: answered.filter((x) => x.verdict === 'corrected' || x.verdict === 'removed'),
          // What code counted before and after: fewer tests, fewer assertions, a new skip mark, a file gone. It is shown
          // to the user and stops nothing: a tester that keeps only the tests the change needs removes some.
          counted: fixed && fixed.changed === true ? await afterTester() : [],
          outcome: !fixed ? 'the tester returned nothing' : fixed.changed !== true ? `the tester changed nothing: ${fixed.summary}` : 'corrected',
        }
        correction = pass
        reasonsOf(pass.corrected)
      }
      const what = named.map((w) => `${w.test} (${w.why})`).join('; ') || 'a test of the change'
      await flag('dispute', `dispute-${round}`, `${what}: ${next.cause}. ${pass ? `The tester: ${pass.outcome}` : 'The next code round got the dispute'}`, round)
      if (pass && pass.outcome === 'corrected') {
        history.push({ round, note: `the tester corrected or removed ${pass.corrected.length || 'some'} test(s) to agree with the plan` })
        // The full account for the code round: the diagnosis, every test the tester was sent with its verdict, and
        // every change with what it asserted, what it asserts now and the line of the plan.
        diagnosis = {
          cause: next.cause,
          signature: next.signature,
          confidence: next.confidence,
          testsWereWrong: true,
          testsChangedByTheTester: pass.tests,
          testerSummary: fixed.summary,
          suggestedFix: 'The tests changed since your last round: the tester verified them against the plan, and corrected or removed the ones listed. Read each changed test before you touch the code. Run the tests again, and change the code only where they still fail. Do not change the tests back.',
        }
        continue
      }
      diagnosis = { ...next, ...(pass ? { testerSaid: pass.outcome } : {}), suggestedFix: `${next.suggestedFix} No test was changed for this dispute. When a test is wrong, repair it yourself, as the rule about tests below says. When it is right, correct the code.` }
    }

    // A connection that nothing made: the agent writes it in the next round, and the run writes down that it did.
    if (o.loop && next && next.kind === 'wiring') {
      const written = await loopNoteOf(o.loop, label(`note-${round}`), { card: o.loop.card, round: round + 1, kind: 'wiring', text: next.cause })
      if (!written.ok) return loopStop({ failedStep: 'loop-note', reason: 'loop-note did not write the note for the wiring' })
      notedRound = round + 1
    }
  }

  const silent = !history.length || history[history.length - 1].note === 'the implementer returned nothing'
  return {
    ok: false,
    green: false,
    stoppedAt: `round ${round}`,
    ...resumed,
    reason: silent ? `The implementer returned nothing in round ${round}.` : `Verification failed ${round} times. Round cap reached.`,
    ...(correction ? { testCorrection: correction } : {}),
    diagnosis,
    history,
    testFiles: tests.filesWritten,
    lastFailure: last && last.failureOutput,
    escalation: escalationText(round, diagnosis, history),
    ...extras(),
  }
}

/** The action a person must take that an answer names, in one line, or ''. */
const humanOf = (answer) => (answer && typeof answer.humanAction === 'string' ? answer.humanAction.replace(/\s*\r?\n\s*/g, ' ').trim() : '')

// The escalation is the blocker protocol the workflow already specifies:
// state the problem, say what changed between attempts, give the signature,
// and present options rather than picking one.
function escalationText(rounds, dx, hist, stop = '') {
  return [
    `Verification failed ${rounds} times. Stopping.`,
    ...(stop ? [`Why it stopped: ${stop}`] : []),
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
    'Pick one. Do not start another attempt without a decision.',
  ].join('\n')
}
// --- end build loop ---
// @@end build-loop

// @@section protocol-text
// The workflow cannot read files, so experts.js sends the shared rules (experts/protocol.md) with the skills, under
// `_protocol`, and they are pasted into each expert's prompt.
const protocolText = args && args.skills && typeof args.skills === 'object' && typeof args.skills._protocol === 'string' ? args.skills._protocol.trim() : ''
// @@end protocol-text

// @@section skills-for
// The skills code chose for an expert arrive as { <expert>: { skills: [{ name, path, when }] } }; the prompt lists
// each path for the expert to Read.
const skillsFor = (name) => {
  const entry = args && args.skills && typeof args.skills === 'object' ? args.skills[name] : null
  return (entry && Array.isArray(entry.skills) ? entry.skills : []).filter((x) => x && typeof x.name === 'string' && typeof x.path === 'string' && x.path !== '' && typeof x.when === 'string')
}
// @@end skills-for

// @@section read-first
// One line for each skill code chose: its name, the path the expert Reads, and when it applies.
const skillList = (mine) => mine.map((x) => `- ${x.name} (${x.path}): ${x.when}`).join('\n')
// How an expert is told where its stage reference is: the protocol is pasted in when the command passed it
// (`protocolText`, declared by the script before this line), else named as a file to read first.
const readFirst = (dir, name, stage) =>
  protocolText
  ? `Read ${dir}/${name}/references/${stage}.md.\n\nTHE PROTOCOL every expert follows:\n${protocolText}`
  : `Read ${dir}/protocol.md first (the rules every expert follows), then ${dir}/${name}/references/${stage}.md.`
// @@end read-first

// @@section core-lenses
// The four lenses every review runs, by hand and at the end of a run.
const CORE_LENSES = ['correctness', 'simplicity', 'surgical-scope', 'test-coverage']
// @@end core-lenses


// @@section review-core
// The schemas and rules every expert review uses, by hand and in each card of the run: what a finding must say, what a
// verdict says, the no-quota line and the basis rule.
const FINDINGS = {
  type: 'object',
  required: ['findings', 'lensVerdict', 'diffMarker'],
  properties: {
    diffMarker: {
      type: 'string',
      description: 'The marker in the first line of the saved diff file you read (after "uw-review-marker:"); empty when the file has none',
    },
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
        required: ['file', 'line', 'what', 'howItFails', 'confidence', 'severity'],
        properties: {
          file: { type: 'string' },
          line: { type: 'integer' },
          what: { type: 'string', description: 'One sentence naming the defect' },
          howItFails: { type: 'string', description: 'Concrete inputs or state leading to a wrong result' },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
          wouldSettleIt: { type: 'string', description: 'What check would confirm or kill this' },
          evidence: { type: 'array', items: { type: 'string' }, description: 'Domain experts: one step per item, each with file and line (or the plan line, or a cited URL), ending at the failure' },
          category: { type: 'string', description: 'Domain experts: the category from your reference, or the owning expert when it is outside your domain' },
          severity: { type: 'string', enum: ['high', 'medium', 'low'], description: 'How bad the failure is. Only high confidence with high severity blocks. Domain experts: by the protocol and your reference' },
          fix: { type: 'string', description: 'Domain experts: the fix in one sentence, smaller than the problem' },
          basis: { type: 'string', description: 'Domain experts: where this finding came from: "skill:<name>" for a skill listed in your prompt that you read, "reference:<category>" for your stage reference, or "general" for your own knowledge' },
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
  ' For each finding set basis: "skill:<name>" when a row of a listed skill that you read is what made you see it, and copy that row\'s words into basisQuote; "reference:<category>" when it comes from your stage reference; "general" when it comes from your own knowledge. Say "general" rather than name a skill that did not lead you to it: the quote is checked against the skill.'
// `mine` is the skills chosen for this expert: [{ name, path, when }].
const skillBlock = (mine) => {
  return mine.length === 0
    ? `\n\nNo skill applies to this change by its files and lines. Do not open skill files.${BASIS_RULE}`
    : `\n\nSKILLS for this change (${mine.map((x) => x.name).join(', ')}), chosen by the workflow from the diff. Read each file listed below before you look for findings.${BASIS_RULE}\n\n${skillList(mine)}`
}
// @@end review-core


// @@section selection
// The shape of an answer to "which experts": a name and one sentence each. Used by the plan question.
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
// an expert's finding as the lane records it, and the concerns an expert raised.
const CONCERN_CAP = 3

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
// the four core lenses and the experts in parallel, and one verify pass. The caller passes what differs: the range, the
// experts (chosen by experts.js prepare from the diff alone) and their skills, the labels and phase names, whether an
// agent that returns nothing is asked once more (`retry`), and, for a changed-only review, `delta`. It returns the result
// the by-hand review always returned. Uses review-core, lane-helpers, experts-check, core-lenses and read-first, and the
// caller's agentName.
async function reviewRange(o) {
  const { range, rigor = 'normal', available = [], noExperts = false, expertsOnly = false, retry = false } = o
  const label = (s) => `${o.labelPrefix || ''}${s}`
  const ph = o.phases || {}
  const announce = (p) => {
    if (p) phase(p)
  }
  const agentOpts = o.agentOpts || {}
  const askAgent = o.ask || agent
  // An agent that returns nothing is asked once more, under the same label with a retry mark, when the caller asks for it.
  const ask = async (prompt, opts) => {
    const first = await askAgent(prompt, { ...opts, ...agentOpts })
    if (first || !retry) return first
    return askAgent(prompt, { ...opts, label: `${opts.label}:retry`, ...agentOpts })
  }
  const CORE = CORE_LENSES
  const extraLenses = o.extraLenses || []

  const chosen = noExperts ? [] : o.experts || []
  const experts = chosen.filter((n, i) => chosen.indexOf(n) === i)
  // A changed-only review: an expert with no finding in the review it builds on does not look again (record carries its review).
  const quietArgs = o.deltaFile && o.delta && Array.isArray(o.delta.quiet) ? o.delta.quiet : []
  const quiet = experts.filter((n) => quietArgs.includes(n))
  if (quiet.length) log(`not asked again, no finding in the review this builds on: ${quiet.join(', ')}`)
  const reviewing = takingPart(available, experts.filter((n) => !quiet.includes(n)), 'review')
  const reviewingNames = reviewing.map((e) => e.name)
  const agentFor = Object.fromEntries(reviewing.map((e) => [e.name, e.agent]))
  const lenses = [
    ...(expertsOnly ? [] : o.coreLenses || CORE),
    ...(expertsOnly ? [] : extraLenses.filter((l) => !CORE.includes(l) && !reviewingNames.includes(l))),
    ...reviewingNames,
  ]
  announce(ph.lenses)

  const skillsFor = o.skillsFor || (() => [])
  // A changed-only review: an expert whose last review covers the previous changes reads only what changed since, and
  // what uses it. Any other expert reads the full diff.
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
    : o.marker && o.diffFile
      ? `Start by reading the diff saved at ${o.diffFile}.`
      : 'Start by reading the diff: `git diff ' + range + '`.'
}${o.marker ? `\n\nThe first line of the saved diff file is \`# uw-review-marker: <marker>\`. Copy that marker into diffMarker of your answer. If the file is not there or has no marker, you are reading the wrong place: say so and stop.` : ''} Read the surrounding code, not just the changed lines -- a hunk is rarely comprehensible on its own.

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

${NO_QUOTA}${o.runRecord || ''}`,
        { agentType: agentName(reviewingNames.includes(lens) ? agentFor[lens] : 'uw-reviewer'), label: label(lens), phase: ph.lenses, schema: FINDINGS }
      )
    )
  )

  // A lane that did not echo the marker of the saved diff did not read it: it fails like a lane that answered nothing.
  if (o.marker) lensResults.forEach((r, i) => { if (r && r.diffMarker !== o.marker) lensResults[i] = null })
  const failedLenses = lenses.filter((_, i) => !lensResults[i])
  // What an expert found is carried in the lane, because the lane is what gets recorded as evidence and what the commit gate
  // reads. Only findings from an expert's own lens, and only those the skeptic confirmed or never ruled on.
  const expertFindings = (list, status) => list.filter((f) => reviewingNames.includes(f.lens)).map((f) => laneFinding(f, f.lens, status))
  // What a general lens found stands apart: it is no expert's evidence, and a commit does not ask for it. `record` gives
  // each blocking one an id, so that the user can dismiss it.
  const generalFindings = (list, status) => list.filter((f) => !reviewingNames.includes(f.lens)).map((f) => laneFinding(f, f.lens, status))
  // What an expert worried about without being able to call it a finding (a core lens's are ignored).
  const gathered = collectConcerns(lenses.map((lens, i) => [lens, reviewingNames.includes(lens) ? lensResults[i] : null]))
  // The general lenses that answered. Only their earlier blockers may be cleared by this review.
  const generalRan = lenses.filter((l) => !reviewingNames.includes(l) && !failedLenses.includes(l))
  const lane = (found = [], general = []) => ({
    ...(general.length ? { general } : {}),
    ...(generalRan.length ? { generalRan } : {}),
    stage: 'review',
    available: available.map((e) => e.name),
    selected: experts,
    ran: reviewingNames.filter((n) => !failedLenses.includes(n)),
    skillsLoaded: Object.fromEntries(reviewingNames.map((n) => [n, skillsFor(n).map((x) => x.name)])),
    failed: reviewingNames.filter((n) => failedLenses.includes(n)),
    findings: found,
    concerns: gathered.list,
    concernsDropped: gathered.dropped,
    ...(usedDelta.length || quiet.length ? { delta: { base: o.delta.base, files: o.delta.files, removed: o.delta.removed || [], chain: o.delta.chain, experts: usedDelta, ...(quiet.length ? { quiet } : {}) } } : {}),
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
    expertLane: lane([...expertFindings(confirmed, 'confirmed'), ...expertFindings(unverified, 'unverified')], [...generalFindings(confirmed, 'confirmed'), ...generalFindings(unverified, 'unverified')]),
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
          replaces: { type: 'string', description: 'Only when the lesson corrects or extends text of the file: that text, copied exactly. It must be in the file once; `text` takes its place' },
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
// What both harvest steps keep.
const LESSON_KINDS = 'Keep three kinds of lesson and no other: traps (what to beware of), reasons (why something is as it is) and open faults (a known fault that nobody repaired yet). A summary of what was built is not a lesson. Write to progress.md only for an open fault, one line for each. When a lesson corrects or extends text that the file already holds, copy that text exactly in replaces and give its whole new version in text; without replaces the old text stays.'
// @@end harvest-proposals


// @@section cover-rule
// Which files are a card's own: its paths (globs, `dir/**`, `dir/`), and for a finding the test files its build wrote.
// experts/cards.js `covers` is the same rule for code that can import; a test holds the two to the same answers.
function covers(paths, file) {
  const clean = (x) => String(x || '').replace(/\\/g, '/').replace(/^\.\//, '')
  const f = clean(file)
  return (paths || []).some((g) => {
    const p = clean(g)
    if (p.endsWith('/**')) return f === p.slice(0, -3) || f.startsWith(p.slice(0, -2))
    if (p.endsWith('/')) return f.startsWith(p)
    const re = new RegExp(`^${p.split('**/').map((s) => s.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')).join('(?:.*/)?')}$`)
    return re.test(f)
  })
}

/**
 * Whether a finding's file is one of this card's own: under its paths, or one of the test files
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
