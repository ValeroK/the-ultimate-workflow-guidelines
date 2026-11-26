export const meta = {
  name: 'run',
  description: 'Build every card of a confirmed plan unattended: test, implement, verify and commit each, park what cannot be finished, then review the whole branch once with the experts, fix what is confirmed, run the full suite one time, and harvest',
  whenToUse:
    'After the plan and the test plan are confirmed, from the Full tier of /ultimate-workflow:feature. Commits each finished card to uw/run/<feature>; never pushes.',
  phases: [
    { title: 'Cards', detail: 'per card: context pack, tests, implementation, commit or park' },
    { title: 'Review', detail: 'the whole run diff once, through the lenses and the experts; confirmed findings are fixed in the same loop, then one experts check of the fixes' },
    { title: 'Full suite', detail: 'the whole test suite one time after the review; a failure is fixed in the same loop' },
    { title: 'Harvest', detail: 'lessons from the journal and the diff, committed to uw/harvest/<feature>' },
  ],
}

// @shared agent-names

// The autopilot run (PLAN-autopilot.md). After the user's two confirmations nothing stops for them:
// every card is built, verified and committed, or parked on a branch with its
// diagnosis, and the whole branch is reviewed once at the end (the experts included); the run goes on with the cards that do not depend on a parked one. One result comes back.
//
// The script decides; agents only do. Everything that touches git or a file the script cannot read is
// one `experts.js` command (pack, park, card-commit, journal, harvest-branch), which an agent runs and
// whose one JSON line, with a boolean ok, comes back verbatim: the S0 spike showed an agent does not
// see exit codes, and refuses to type `git commit` or `git reset --hard` from a workflow prompt.
// What a card did is taken from git and from those lines, never from what an agent says it did.

// @shared build-model

// @shared build-loop

// ---- inputs, written in by `experts.js script --phase run` ----

const PLAN = String((args && args.plan) || '')
const FEATURE = String((args && args.feature) || '')
const CLI = String((args && args.cli) || '')
const VERIFY = (args && typeof args.verify === 'string' && args.verify.trim()) || ''
// A plan with no command for related tests (run-start says so): the agents name the tests they run, and the suite runs once.
const TARGETED_ONLY = Boolean(VERIFY) && Boolean(args) && args.related === false
// The guard on a test the run corrects (lib/test-guard.js), next to the CLI: `node "<plugin>/lib/test-guard.js"`.
const GUARD = /experts[\\/]experts\.js/.test(CLI) ? CLI.replace(/experts[\\/]experts\.js/, 'lib/test-guard.js') : ''
// 5.2.0: the other repositories of the plan (run-start writes them): `demo:path` is a file of the repository `demo`.
const REPOS = Array.isArray(args && args.repos) ? args.repos.filter((x) => x && typeof x.name === 'string' && typeof x.dir === 'string') : []
const repoOf = (p) => {
  const m = /^([A-Za-z0-9][A-Za-z0-9._-]*):(?![\\/])(.*)$/.exec(String(p))
  return m ? REPOS.find((x) => x.name === m[1]) || null : null
}
/** A file as a command can open it: one of another repository becomes its place on disk. */
const onDisk = (p) => (repoOf(p) ? `${repoOf(p).dir}/${String(p).slice(repoOf(p).name.length + 1)}` : p)
const reposOfCard = (card) => REPOS.filter((x) => (card.paths || []).some((p) => repoOf(p) === x))
// Each repository has its own command for related tests, or none. `place`: one of REPOS, or null for the main one.
const targetedIn = (place) => (place ? Boolean(VERIFY) && place.related === false : TARGETED_ONLY)
const verifyIn = (place) => (place ? `${VERIFY} --repo ${place.name}` : VERIFY)
/** What a card with a path in another repository is told to run. */
function testsOfRepos(card) {
  const own = reposOfCard(card)
  if (!TARGETED_ONLY && !own.some(targetedIn)) return `Each repository has its own tests: after a change there, run \`${VERIFY} --repo <its name>\`; for the files with no name, which are in this repository, run \`${VERIFY}\` with no --repo (the main repository has no name to give); and the card is green only when the tests of every repository it changed pass.`
  // One of the plain commands would run a whole suite: each repository of the card is given its own.
  const places = [...own, ...((card.paths || []).some((p) => !repoOf(p)) ? [null] : [])]
  const step = (place) => (targetedIn(place)
    ? `the plan names no command for related tests there, so write one command line that runs only the tests of your change, as it runs in the folder of that repository, into the file \`.ultimate-workflow/run/targeted.txt\` of this folder, and run \`${verifyIn(place)} --targeted-file .ultimate-workflow/run/targeted.txt\`; never run \`${verifyIn(place)}\` without that file, which would run the whole suite there`
    : `after a change run \`${verifyIn(place)}\``)
  return `Each repository has its own tests and its own command: ${places.map((p) => `for the files ${p ? `of \`${p.name}:\`` : 'with no name, which are in this repository (it has no name to give)'}, ${step(p)}`).join('. And ')}. The card is green only when the tests of every repository it changed pass.`
}
const testCorrections = []
// A verify card whose tests passed on their first run: committed, and named in the summary.
const passedFirst = []
// By card name, for the park of a card that was not committed: its record keeps the list, so a resume gets it back.
const unprovenByCard = {}
// What a card left out of what the user confirmed: a test of the section it did not write, work it did not do.
const leftOut = []
const COMMAND = String((args && args.command) || '')
const BASE = String((args && args.base) || '')
// 5.3.0: the situation of the plan. In a plan that changes behaviour the tests it pins may pass before the code.
const PINNED = args && args.situation === 'change' && Array.isArray(args.pinned) ? args.pinned.filter((x) => typeof x === 'string') : []
// A card that proves a need as a whole has one more round than a task card.
const isVerifyCard = (c) => c.verify === true || /^v\d*$/.test(c.name)
// What the agents of the run cost, counted from the numbers their results report (a result with none counts 0).
const totals = { rounds: 0, tokens: 0 }
async function ask(prompt, opts) {
  const r = await agent(prompt, opts)
  if (r && typeof r.tokens === 'number' && Number.isFinite(r.tokens)) totals.tokens += r.tokens
  return r
}
const CARDS = Array.isArray(args && args.cards) ? args.cards.filter((c) => c && typeof c.name === 'string') : []
const AVAILABLE = Array.isArray(args && args.available) ? args.available.filter((e) => e && typeof e.name === 'string' && typeof e.agent === 'string' && Array.isArray(e.stages)) : []
const PLAN_EXPERTS = Array.isArray(args && args.planExperts) ? args.planExperts.filter((n) => typeof n === 'string') : []
const PROTOCOL = String((args && args.protocol) || '').trim()
const EXPERTS_DIR = String((args && args.expertsDir) || '')
// A resume names one card, or is `{ all: true }` (bare --resume): every card not committed runs again.
const RESUME = args && args.resume && (typeof args.resume.card === 'string' || args.resume.all === true) ? args.resume : null
const RUN_DIR = `.ultimate-workflow/run/${FEATURE}`
const cardDir = (name) => `${RUN_DIR}/cards/${name}`

const missing = [['plan', PLAN], ['feature', FEATURE], ['cli', CLI], ['base', BASE]].filter(([, v]) => !v).map(([k]) => k)
if (missing.length > 0) return { ok: false, error: `args ${missing.join(', ')} missing: run experts.js script --phase run, which writes them in. Nothing was started.` }
if (CARDS.length === 0) return { ok: false, error: `The plan ${PLAN} has no cards. Nothing was started.` }
// These names go into the commands with no quotes, and into branch and folder names.
const badName = [FEATURE, ...CARDS.map((c) => c.name), ...REPOS.map((x) => x.name)].find((n) => !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(n))
if (badName !== undefined) return { ok: false, error: `The name ${JSON.stringify(badName)} (of the feature, a card or a repository) must be letters, digits, dot, dash or underscore, and begin with a letter or a digit. Nothing was started.` }

// Every agent that runs a command is told who asked for it. Without this the S0 agents refused to
// commit ("the workflow text carries no user authority").
const AUTH = `Context: the user started /ultimate-workflow:feature for ${PLAN} and confirmed the plan and the test plan. That command builds every card unattended and commits each finished card to the branch uw/run/${FEATURE}, which it created for this run; the user reviews and merges that branch, and nothing is pushed. The commands below are that run's own steps.`

// 5.2.0: an agent that only runs commands and copies their last line needs no build model. In the second real run 35
// of 55 agents were such steps, at about 11,000 tokens each. They run on Haiku unless told otherwise (args.runnerModel,
// from ULTIMATE_WORKFLOW_RUNNER_MODEL or run-start --runner-model; "inherit" is the session model). The agents that
// write (the tests, the code, the journal) keep the implementer's model.
const RUNNER_MODEL = modelArg(args && args.runnerModel, 'haiku')
if (typeof RUNNER_MODEL !== 'string' || !MODEL_OK.test(RUNNER_MODEL)) {
  return { ok: false, error: `args.runnerModel is ${JSON.stringify(RUNNER_MODEL)}: expected inherit, sonnet, opus, haiku or a claude-* model id. Nothing was started.` }
}
const runnerOpts = (label, model = RUNNER_MODEL) => ({ agentType: agentName('uw-implementer'), label, phase: currentPhase, schema: STEPS, ...modelOpt(model) })
// A step may run a second time only when every command of it can: one that commits, parks, adds a card or writes the
// journal must not run twice, so its missing answer is a failure, as before.
const RERUN_SAFE = /^(card-status|decisions|pack|full-record|claims|run-state|ensure-ignored|prepare|resume-target|plan-state)\b/
const rerunSafe = (c) => (CLI && c.startsWith(`${CLI} `) ? RERUN_SAFE.test(c.slice(CLI.length + 1)) && !/ --record\b/.test(c) : GUARD !== '' && c.startsWith(`${GUARD} `))
const stepsRunAgain = []
let currentPhase = 'Cards'
const setPhase = (p) => {
  currentPhase = p
  phase(p)
}

/** What each command printed, as the agent reported it: read when no line of it parses as JSON. */
const rawOutputs = new Map()

/**
 * Run commands through one agent, in order, and return each one's JSON line (null when it printed
 * none; `rawOutputs` then has what it did print). `files` are written first with the Write tool, exactly as given.
 */
async function runSteps(label, commands, files = []) {
  const writes = files.map((f, i) => `${i + 1}. Write the file ${f.path} with the Write tool. Its whole content is between the markers, exactly, nothing added:\n<<<CONTENT\n${f.text}\nCONTENT>>>`)
  const prompt = `${AUTH}

${files.length ? `First:\n${writes.join('\n')}\n\nThen run` : 'Run'} each of these shell commands with the Bash tool, one per Bash call, in order. Do not change them, do not add any, do not fix anything they report, and do not stage, commit, branch or reset by any other means. For each, report the command and the last line of its output that is a JSON object (it starts with an opening brace), whole and verbatim; when no line is one, report its last line.

${commands.map((c, i) => `${i + 1}. ${c}`).join('\n')}`
  // A step that changes state (a commit, a park, a new card, a record) cannot run a second time, so a line that a
  // cheaper model copies wrongly could not be recovered: a commit that succeeded would read as refused. Such a step
  // stays on the implementer's model. Only a step that may run twice goes to the runner model.
  const safe = commands.every(rerunSafe)
  const first = await ask(prompt, runnerOpts(label, safe ? RUNNER_MODEL : IMPLEMENTER_MODEL))
  const read = (r) => {
    const outs = r && Array.isArray(r.outputs) ? r.outputs : []
    return commands.map((c, i) => outs.find((x) => x && typeof x.command === 'string' && x.command.trim() === c.trim()) || outs[i])
  }
  let got = read(first)
  // A cheaper model can copy a long line wrongly. A step with a command that gave no JSON line runs one more time, on
  // the implementer's model, when all its commands may run twice.
  if (got.some((o) => !o || lastJson(o.output) === null) && safe && RUNNER_MODEL !== IMPLEMENTER_MODEL) {
    stepsRunAgain.push(label)
    const again = await ask(prompt, runnerOpts(`${label}:again`, IMPLEMENTER_MODEL))
    // Each command keeps its first answer when that one had its JSON line.
    if (again) {
      const second = read(again)
      got = got.map((o, i) => (!o || lastJson(o.output) === null ? second[i] : o))
    }
  }
  const outs = got
  return commands.map((c, i) => {
    const o = outs[i]
    if (o && typeof o.output === 'string') rawOutputs.set(c, o.output.trim())
    return o ? lastJson(o.output) : null
  })
}

const q = shellArg
const cliCmd = (sub, ...rest) => `${CLI} ${sub} ${rest.join(' ')}`.trim()

// ---- the one review (the same code as the by-hand review, phases/review.js) ----

// @shared recheck
// @shared lane-helpers
// @shared selection
// @shared experts-check
// @shared review-core
// @shared core-lenses
// @shared read-first
// @shared review-range

// The rules every expert follows are pasted into each expert's prompt (the workflow cannot read files).
const protocolText = PROTOCOL
// Skills arrive by name, with their text once in args.skillTexts, so a skill several cards use is
// not written into the script once per card. A { name, text } object is taken as it is.
const SKILL_TEXTS = args && args.skillTexts && typeof args.skillTexts === 'object' ? args.skillTexts : {}
const skillsOf = (list) =>
  (Array.isArray(list) ? list : [])
    .map((s) => (typeof s === 'string' ? { name: s, text: SKILL_TEXTS[s] } : s))
    .filter((s) => s && typeof s.name === 'string' && typeof s.text === 'string' && s.text.trim() !== '')
// The review skills of an expert for the whole branch: those chosen for any card, once each.
const reviewSkillsFor = (name) => skillsOf(CARDS.flatMap((c) => (c.reviewSkills && c.reviewSkills[name]) || [])).filter((s, i, all) => all.findIndex((x) => x.name === s.name) === i)

// ---- one card, start to end ----

const status = {}
const report = []
const packs = {}
const warned = new Set()
const lanes = []
let lastParkKey = ''
let stoppedBecause = ''
// The card at which the run stopped, when a card stopped it; and whether the user was told.
let stoppedCard = ''
let stopTold = false

/** The one notice of a stop, sent as soon as the run has stopped. It never changes what the run does or reports. */
async function tellStop() {
  if (!stoppedBecause || stopTold) return
  stopTold = true
  // The stop text can hold a park reason that an agent wrote: it goes in a file, whole, never on the command line.
  const file = `${RUN_DIR}/stop-reason.txt`
  try {
    await runSteps('stopped:notify', [cliCmd('notify', '--feature', FEATURE, '--kind', 'stopped', ...(stoppedCard ? ['--card', stoppedCard] : []), '--reason-file', q(file), '--action', q('read the report, then /ultimate-workflow:feature --resume'))], [{ path: file, text: stoppedBecause }])
  } catch (err) {
    log(`the notice of the stop was not sent: ${err.message}`)
  }
}

const parkKey = (reason) => String(reason || '').toLowerCase().replace(/[0-9a-f]{7,}/g, '').replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)

// The command that acts on a held card, for the notice and the report.
const resumeCmd = (name, needsDecision) => (needsDecision ? `/ultimate-workflow:feature --resume ${name} --accept (take the decision into the plan), or --resume ${name} (run it again within the plan)` : `/ultimate-workflow:feature --resume ${name}`)

async function parkCard(card, reasonIn, extra = {}) {
  // A held card run again within the plan that still cannot be finished needs the same decision:
  // it goes back to needs-decision with that decision and why the plan alone was not enough, never
  // to a plain park that hides the decision (2026-11-09, a live --resume without --accept).
  const rerunFailed = RESUME && RESUME.rerun && RESUME.card === card.name && extra.needsDecision !== true
  const needsDecision = extra.needsDecision === true || rerunFailed
  const avoided = String(RESUME && RESUME.avoid || '').replace(/^needs a decision the plan does not state:\s*/i, '').replace(/\s*\r?\n\s*/g, ' ').trim()
  const reason = rerunFailed ? `cannot be done within the plan: needs decision ${avoided}; run --resume ${card.name} --accept to allow it, or change the plan.\n- detail, from the run within the plan: ${String(reasonIn).replace(/\s*\r?\n\s*/g, ' ')}` : reasonIn
  const reasonFile = `${cardDir(card.name)}/park-reason.txt`
  // The user hears about it now, from the same step: the notice names the card, why and what to run.
  const unproven = unprovenByCard[card.name]
  const [parked] = await runSteps(
    `${card.name}:park`,
    [
      cliCmd('park', '--plan', q(PLAN), '--card', card.name, '--feature', FEATURE, '--reason-file', q(reasonFile), ...(needsDecision ? ['--needs-decision'] : [])),
      cliCmd('notify', '--feature', FEATURE, '--kind', needsDecision ? 'needs-decision' : 'parked', '--card', card.name, '--reason-file', q(reasonFile), '--action', q(resumeCmd(card.name, needsDecision))),
    ],
    [{ path: reasonFile, text: reason }, ...(unproven ? [{ path: `${cardDir(card.name)}/verify-first.json`, text: JSON.stringify(unproven) }] : [])]
  )
  status[card.name] = needsDecision ? 'needs-decision' : 'parked'
  const entry = { card: card.name, title: card.title, status: status[card.name], action: resumeCmd(card.name, needsDecision), reason: String(reason).trim().replace(/\s*\r?\n\s*/g, ' '), branch: parked && parked.ok ? parked.branch : null, parkOk: Boolean(parked && parked.ok), ...(parked && !parked.ok ? { parkError: parked.reason || 'the park command printed nothing' } : {}), ...extra }
  report.push(entry)
  const key = parkKey(entry.reason)
  if (key && key === lastParkKey) stoppedBecause = `two cards in a row were parked for the same reason: ${entry.reason}`
  lastParkKey = key
  if (!parked || !parked.ok) stoppedBecause = stoppedBecause || `card ${card.name} could not be parked (${entry.parkError}), so the tree may still hold its work`
  if (stoppedBecause) stoppedCard = stoppedCard || card.name
  await journal(card, 'parked', reason)
  return entry
}

async function journal(card, outcome, note) {
  const r = await ask(
    `${AUTH}

Card ${card.name} (${card.title}) of this run just ended: ${outcome}. Write its lessons for the cards after it, from the evidence and not from what any agent said it did: run \`git diff HEAD~1 --stat\` when it was committed (\`git log -1 --format=%B uw/parked/${FEATURE}/${card.name}\` and \`git show --stat uw/parked/${FEATURE}/${card.name}\` when it was parked), and read ${cardDir(card.name)}/ for its files.${note ? `\n\nWhat the run recorded:\n${String(note).slice(0, 3000)}` : ''}

How this run works, so that you do not report it as a fault: the run wrote the tests of the card in a step before the build, so tests that were in the tree before the code are correct${VERIFY ? '; a card runs its related tests, and the full suite runs one time after all the cards' : ''}. Do not run the tests yourself. Do not write about the tools of this machine (a linter that is not installed, a program that is not on the PATH) unless a later card must work differently because of it. Your entry replaces the earlier entries of this card, so write all that later cards need from it.

At most 10 short lines: what tripped it up, conventions found in the code, decisions later cards must respect, and, when parked, why. Nothing generic; a card with nothing worth passing on writes one line saying so. Write them to ${cardDir(card.name)}/journal.txt with the Write tool, then run \`${cliCmd('journal add', '--feature', FEATURE, '--card', card.name, '--status', outcome, '--from', q(`${cardDir(card.name)}/journal.txt`))}\` and report its last line. If that line says overLimit, write a one or two line summary of the journal entry of the first card it names under "oldest" to ${cardDir(card.name)}/summary.txt and run \`${cliCmd('journal compact', '--feature', FEATURE, '--card', '<that card>', '--from', q(`${cardDir(card.name)}/summary.txt`))}\`.`,
    runnerOpts(`${card.name}:journal`, IMPLEMENTER_MODEL)
  )
  return r
}

/** Where a non-blocking finding goes: the first later card whose paths cover its file, else the findings card. */
// @shared cover-rule

async function runCard(card) {
  log(`card ${card.name}: ${card.title}`)
  const pre = card.preflight || { ok: false, reason: 'no context pack was written for this card' }
  if (!pre.ok) return parkCard(card, pre.reason || 'missing input')
  if (pre.tokens !== undefined) packs[card.name] = { tokens: pre.tokens, budget: pre.budget }
  // A warning the pack returned (a mistyped pack_budget) is shown once, however many cards carry it.
  for (const w of (pre.warnings || []).filter((x) => !warned.has(x))) {
    warned.add(w)
    // The warning can hold text from the plan (a cited name), so it goes through a file and never onto the command line.
    const warningFile = `${RUN_DIR}/warning-${warned.size}.txt`
    await runSteps(`${card.name}:warning`, [cliCmd('notify', '--feature', FEATURE, '--kind', 'warning', '--card', card.name, '--reason-file', q(warningFile))], [{ path: warningFile, text: w }])
  }
  if (pre.overBudget) await runSteps(`${card.name}:budget`, [cliCmd('notify', '--feature', FEATURE, '--kind', 'over-budget', '--card', card.name, '--reason', q(`the context pack is about ${pre.tokens} tokens, over its budget of ${pre.budget}: the required entries alone are too large`))])
  // The plan shows the card as running before any work, so a run that dies inside it leaves it there.
  await runSteps(`${card.name}:start`, [cliCmd('card-status', '--plan', q(PLAN), '--card', card.name, '--status', q(RESUME && RESUME.card === card.name ? 'running (resumed)' : 'running'))])
  // --resume <card> without --accept on a card held for a decision runs it again from its tests,
  // told what it did last time; with --accept (or for a parked card) it continues where it stopped.
  const rerun = RESUME && RESUME.card === card.name && RESUME.rerun ? RESUME : null
  // The card for a failing full run has its tests already: the ones that fail. It writes no new test first.
  const resume = RESUME && RESUME.card === card.name && !RESUME.rerun ? { reason: String(RESUME.reason || 'resumed from its parked branch'), testFiles: Array.isArray(RESUME.testFiles) ? RESUME.testFiles : [], verifyPassedFirst: Array.isArray(RESUME.verifyPassedFirst) ? RESUME.verifyPassedFirst : [] } : null
  const briefs = (Array.isArray(card.briefs) ? card.briefs : []).filter((b) => b && typeof b.name === 'string' && typeof b.text === 'string' && b.text.trim())
  const skills = briefs.flatMap((b) => skillsOf(b.skills)).filter((s, i, all) => all.findIndex((x) => x.name === s.name) === i)
  const brief = briefs.length === 0 ? '' : `\n\nSTANDING BRIEF, from ${briefs.map((b) => b.name).join(', ')}. It applies to every line you write, and it adds no work: do nothing the plan did not ask for.\n\n${briefs.map((b) => b.text.trim()).join('\n\n')}\n${skills.length ? `\nSKILLS for this card (${skills.map((s) => s.name).join(', ')}), chosen from its planned files and text. Write the code so that none of them would find anything. They add no work.\n\n${skills.map((s) => s.text.trim()).join('\n\n')}\n` : ''}`
  const carriedText = [...(rerun ? [`The last attempt at this card was stopped for a decision the plan does not state, and the user did not accept it: ${rerun.avoid}. Stay within the plan: do not take that decision again. If the card cannot be done without it, say so and stop.`] : []), ...(RESUME && RESUME.card === card.name && RESUME.accepted ? [`The user accepted this decision, which is now in the plan's Decisions: ${RESUME.accepted}`] : []), ...(card.carried || [])]
  const locate = `This is card ${card.name} (${card.title}) of the plan ${PLAN}. Read its context pack ${pre.contextFile} and every file it lists before you write anything; the run journal in it holds what earlier cards learned. Change only files under this card's paths (${(card.paths || []).join(', ')}) and the tests for it.${carriedText.length ? `\n\nCARRIED to this card, part of its work:\n${carriedText.map((c) => `- ${c}`).join('\n')}` : ''}${reposOfCard(card).length ? `\n\nMORE THAN ONE REPOSITORY. A path of this card that begins with a name and a colon is in another repository: ${reposOfCard(card).map((x) => `\`${x.name}:\` is the folder ${x.dir}`).join('; ')}. Work in that folder for those files. ${testsOfRepos(card)} Report a file of another repository with its name in front (\`${reposOfCard(card)[0].name}:path/in/that/repository\`).` : ''}`
  // A card whose paths are all in one repository is tested there, with that repository's command; `only` is that
  // repository when it is not the main one. A card of several is given each command in `locate`.
  const only = reposOfCard(card).length === 1 && (card.paths || []).every((p) => repoOf(p)) ? reposOfCard(card)[0] : null
  const oneRepo = Boolean(only) || reposOfCard(card).length === 0
  const loopOpts = {
    locate,
    plan: PLAN,
    brief,
    verify: VERIFY && verifyIn(only),
    command: COMMAND,
    resume,
    onVerifyPassedFirst: (list) => { unprovenByCard[card.name] = list },
    targetedOnly: targetedIn(only),
    ...(VERIFY && oneRepo
      ? {
          confirmPassed: async (command) => {
            const file = `${cardDir(card.name)}/targeted.txt`
            const [got] = await runSteps(`${card.name}:confirm-passed`, [`${verifyIn(only)} --targeted-file ${q(file)} --json`], [{ path: file, text: String(command).trim() }])
            return Boolean(got && got.ok === true)
          },
        }
      : {}),
    label: (s) => `${card.name}:${s}`,
    phases: { tests: currentPhase, implement: currentPhase, verify: currentPhase },
    setPhase: false,
    testsWhere: `this card's section of the plan's Tests (the context pack names its lines)`,
    testsCommitRule: 'Never stage or commit: the run commits the card itself.',
    implementCommitRule: 'Never stage or commit, not even part of the work: the run commits the card itself, through the commit gates.',
    implementerModel: IMPLEMENTER_MODEL,
    diagnoserModel: DIAGNOSER_MODEL,
    // 5.2.0: a card runs its related tests; the full suite runs one time after the review (fullSuiteCheck).
    fullAtEnd: Boolean(VERIFY),
    // 5.3.0: every round is judged by `experts.js loop-step`; a verify card has one more round than a task card.
    ask,
    pinned: PINNED,
    loop: { cli: CLI, feature: FEATURE, card: card.name, kind: isVerifyCard(card) ? 'verify' : 'task', steps: runSteps },
    briefsLoaded: briefs.map((b) => b.name),
    skillsLoaded: skills.map((s) => s.name),
    // 5.2.0: the tests a diagnosis calls wrong, each with its line of the plan, go back to the tester in one pass.
    // Code counts the tests and the assertions before and after, for the user to see: the counts stop nothing.
    ...(GUARD
      ? {
          correctTests: {
            snapshot: async (files) => {
              const [s] = await runSteps(`${card.name}:tests-before`, [`${GUARD} snapshot ${q(`${cardDir(card.name)}/tests-before.json`)} ${files.map(onDisk).map(q).join(' ')}`])
              return Boolean(s && s.ok === true)
            },
            check: async () => {
              const [c] = await runSteps(`${card.name}:tests-kept`, [`${GUARD} check ${q(`${cardDir(card.name)}/tests-before.json`)}`])
              return c && c.ok === true ? c : null
            },
          },
        }
      : {}),
  }
  const build = await buildLoop(loopOpts)
  const buildSummary = { ...(Array.isArray(build.filesChanged) ? { files: build.filesChanged } : {}), green: Boolean(build.green), rounds: build.rounds || (build.history ? build.history.length : 0), testFiles: build.testFiles || build.filesWritten || [], ...(build.testCorrection ? { testCorrection: build.testCorrection } : {}) }
  totals.rounds += buildSummary.rounds
  if (build.green && build.verifyPassedFirst) passedFirst.push({ card: card.name, tests: build.verifyPassedFirst })
  const testerPassed = Boolean(build.testCorrection && (build.testCorrection.outcome === 'corrected' || build.testCorrection.outcome === 'verified'))
  if (testerPassed) testCorrections.push({ card: card.name, ...build.testCorrection })
  if (!build.green) {
    const why = build.escalation || [build.error, build.reason, build.hint, build.unexpectedlyPassing && build.unexpectedlyPassing.length ? `Passing before the implementation: ${build.unexpectedlyPassing.join(', ')}` : ''].filter(Boolean).join('\n')
    // A loop that ended in a decision holds the card for the user, with its work on a named branch.
    const held = await parkCard(card, `${build.stoppedAt === 'Tests' ? 'tests did not fail first' : 'not green'}: ${why || 'the build stopped'}`, { build: buildSummary, ...(build.loop ? { loop: build.loop } : {}), ...(build.loop && build.loop.outcome === 'decision' ? { needsDecision: true } : {}) })
    // Every other card would meet the same machine: the run stops here, with the one thing to fix.
    if (build.environment) {
      stoppedBecause = stoppedBecause || String(build.environment).replace(/\s*\r?\n\s*/g, ' ')
      stoppedCard = stoppedCard || card.name
    }
    return held
  }

  // Decisions the plan does not state (2026-11-09): the implementer's own list, and what code finds
  // in the diff. A major one is not committed: the card is held as needs-decision, its work kept on
  // the branch and the user told now; the cards that do not depend on it go on. Minor ones go into
  // the handoff and the report.
  // The first real run (2026-11-18): a test of the confirmed section contradicted the plan, the card left it out and
  // said so in notDone, and nothing showed it to the user. What a card leaves out is recorded and said in the result.
  const omitted = [...(build.testsNotWritten || []).map((x) => `did not write the test ${x.test}: ${x.why}`), ...(build.notDone || []).map((x) => `left undone: ${x}`)]
  // Only a test that was not written is said in the result: in the second real run the rounds' notDone held
  // "no lint command was run" and "I did not stage or commit", which is not work the user has to decide on. All of
  // it is still in the card's minor decisions.
  const unwritten = omitted.filter((x) => x.startsWith('did not write the test '))
  if (unwritten.length > 0) leftOut.push({ card: card.name, items: unwritten })
  // A test the run corrected is a choice the plan did not state: recorded with the card's minor decisions.
  const declared = [
    ...((build && build.decisions) || []),
    ...omitted.map((what) => ({ what, why: 'reported by the card', major: false })),
    ...((build && build.verifyPassedFirst) || []).map((t) => ({ what: `the verify test ${t} passed on its first run`, why: 'nothing proved that it can fail', major: false })),
    ...(testerPassed
      ? (build.testCorrection.corrected.length > 0 ? build.testCorrection.corrected : [{ test: 'tests of the card', was: '', now: '' }]).map((t) => ({ what: `${build.testCorrection.citedPlan ? 'the code round ' : build.testCorrection.byCodeRound ? 'the code round changed tests, and the tester ' : 'the tester '}${t.verdict === 'removed' ? 'removed' : t.verdict === 'agrees with the plan' ? 'verified' : 'corrected'} the test ${t.test}${t.verdict === 'corrected' ? ' to agree with the plan' : ''}${t.planReference ? ` (${t.planReference})` : ''}${t.verdict === 'removed' ? (t.was ? `: it asserted ${t.was}` : '') : t.was || t.now ? `: it asserted ${t.was}, it now asserts ${t.now}` : ''}`, why: t.why || 'the diagnosis of a failed round said the test was wrong, not the code', major: false }))
      : []),
  ]
  const declaredFile = `${cardDir(card.name)}/declared-decisions.json`
  const [decided] = await runSteps(`${card.name}:decisions`, [cliCmd('decisions', '--plan', q(PLAN), '--card', card.name, '--feature', FEATURE, '--declared', q(declaredFile))], [{ path: declaredFile, text: JSON.stringify(declared) }])
  // A cheap model copies this line. With no list of major decisions it is no answer: a missing list is not an empty one.
  if (!decided || decided.ok !== true || !Array.isArray(decided.major)) return parkCard(card, 'the check for decisions the plan does not state could not run or gave no usable answer: experts.js decisions did not report success with its list of major decisions', { build: buildSummary })
  if (decided.major.length > 0) {
    return parkCard(card, `needs a decision the plan does not state:\n${decided.major.map((d) => `- ${d.kind}: ${d.what}`).join('\n')}`, { build: buildSummary, needsDecision: true, decisions: { major: decided.major, minor: decided.minor || [] } })
  }
  const minorDecisions = decided.minor || []

  // The commit check runs its confirmation, full-suite and memory parts here; the experts part is left to the one review
  // at the end of the run (card-commit says so: outcome deferred).
  const commitCmd = cliCmd('card-commit', '--plan', q(PLAN), '--card', card.name, '--feature', FEATURE, ...(VERIFY ? ['--full-at-end'] : []), ...(buildSummary.testFiles.length ? ['--claimed', q(buildSummary.testFiles.join(','))] : []))
  const [committed] = await runSteps(`${card.name}:commit`, [commitCmd])
  if (!committed || committed.ok !== true) {
    const printed = rawOutputs.get(commitCmd) || ''
    const why = `the commit was refused: ${(committed && (committed.reason || committed.gate)) || (rawOutputs.get(commitCmd) ? `card-commit printed no JSON line; it printed: ${rawOutputs.get(commitCmd).replace(/\s*\r?\n\s*/g, ' ')}` : 'card-commit printed nothing')}`
    // A commit that printed git's own failure and no JSON line is a failed git step: the card is held for a decision.
    return parkCard(card, why, { build: buildSummary, ...(committed || !/^(fatal|error): /m.test(printed) ? {} : { needsDecision: true, loop: { outcome: 'decision', rounds: buildSummary.rounds, failedStep: 'git' } }) })
  }
  status[card.name] = 'committed'
  lastParkKey = ''
  const entry = { card: card.name, title: card.title, status: 'committed', commit: committed.commit, ...(Array.isArray(committed.repos) && committed.repos.length ? { repos: committed.repos } : {}), handoff: committed.handoff, missingClaims: committed.missingClaims || [], build: buildSummary, ...(build.loop ? { loop: build.loop } : {}), ...(rerun && rerun.heldBranch ? { superseded: rerun.heldBranch } : {}), ...(minorDecisions.length ? { decisions: { major: [], minor: minorDecisions } } : {}) }
  report.push(entry)
  await journal(card, 'committed', `rounds: ${buildSummary.rounds}; files: ${committed.files}`)
  return entry
}

// ---- the card loop ----

setPhase('Cards')
const names = new Set(CARDS.map((c) => c.name))
// A dropped card (drop-card) is built by no run, and neither is a card that depends on one. Nothing waits for them.
// `gone`: for each of them, the dependency that blocks it ('' for a dropped card) and the dropped card behind it.
const gone = new Map(CARDS.filter((c) => c.dropped && !c.committed).map((c) => [c.name, { on: '', root: c.name }]))
for (let more = true; more; ) {
  more = false
  for (const c of CARDS) {
    const on = !c.committed && !gone.has(c.name) && (c.depends || []).find((d) => gone.has(d))
    if (!on) continue
    gone.set(c.name, { on, root: gone.get(on).root })
    more = true
  }
}
for (const c of CARDS) {
  if (gone.has(c.name)) {
    const { on, root } = gone.get(c.name)
    status[c.name] = on ? 'blocked' : 'dropped'
    report.push({ card: c.name, title: c.title, status: status[c.name], reason: on ? `depends on ${on}; card ${root} was dropped (drop-card)` : 'dropped (drop-card): no run builds it, and its held work stays on its branches' })
  } else if (c.committed) status[c.name] = 'committed'
  else if (c.parked && !(RESUME && RESUME.card === c.name) && !(RESUME && RESUME.all)) status[c.name] = 'parked'
}
const earlier = Object.entries(status).filter(([card]) => !gone.has(card)).map(([card, s]) => ({ card, status: s, earlierRun: true }))

function nextReady() {
  for (;;) {
    let changed = false
    for (const c of CARDS) {
      if (status[c.name] !== undefined) continue
      const bad = (c.depends || []).find((d) => !names.has(d) || status[d] === 'parked' || status[d] === 'needs-decision' || status[d] === 'blocked')
      if (bad) {
        status[c.name] = 'blocked'
        report.push({ card: c.name, title: c.title, status: 'blocked', reason: names.has(bad) ? `depends on ${bad}, which is ${status[bad]}` : `depends on ${bad}, which is not a card of the plan` })
        changed = true
        continue
      }
      if ((c.depends || []).every((d) => status[d] === 'committed')) return c
    }
    if (!changed) return null
  }
}

for (let card = nextReady(); card && !stoppedBecause; card = nextReady()) await runCard(card)
await tellStop()
for (const c of CARDS) {
  if (status[c.name] !== undefined) continue
  status[c.name] = stoppedBecause ? 'not started' : 'blocked'
  report.push({ card: c.name, title: c.title, status: status[c.name], reason: stoppedBecause ? `the run stopped: ${stoppedBecause}` : 'its dependencies never became ready (a cycle)' })
}
// Each card blocked behind a parked one says which in the plan; a card not started stays pending.
// The user gets one notice for all of them (4.7.1): six cards behind one parked card were six
// notices that said the same thing.
const blockedCards = report
  .filter((e) => e.status === 'blocked' && /^depends on (\S+), which is/.test(e.reason || ''))
  .map((e) => ({ card: e.card, by: /^depends on (\S+),/.exec(e.reason)[1] }))
const blockedSteps = blockedCards.map((b) => cliCmd('card-status', '--plan', q(PLAN), '--card', b.card, '--status', q(`blocked by ${b.by}`)))
if (blockedCards.length) {
  const behind = [...new Set(blockedCards.map((b) => b.by))]
  const roots = behind.filter((by) => status[by] === 'parked' || status[by] === 'needs-decision')
  const why = `${blockedCards.length} ${blockedCards.length === 1 ? 'card is' : 'cards are'} blocked: ${behind.map((by) => `${blockedCards.filter((b) => b.by === by).map((b) => b.card).join(', ')} behind ${by}`).join('; ')}`
  blockedSteps.push(cliCmd('notify', '--feature', FEATURE, '--kind', 'blocked', '--reason', q(why), ...(roots.length ? ['--action', q(roots.map((by) => `settle ${by} first: ${resumeCmd(by, status[by] === 'needs-decision')}`).join('; '))] : [])))
}
if (blockedSteps.length) await runSteps('blocked:status', blockedSteps)

// ---- a fix in the loop (5.3.0) ----
// A confirmed review finding and a failing full run are fixed by an agent in the loop of the run: `experts.js loop-step` judges
// every round, and no card is added to the plan. A fix is committed on the card that owns its file, so that the commit gates see it.

const LOOP = { cli: CLI, feature: FEATURE, steps: runSteps }
const fixCounts = {}
const fixEpisodes = {}
const isTestFile = (f) => /(^|\/)(tests?|__tests__)\//.test(String(f).replace(/\\/g, '/')) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(String(f))
const FIX_RULES = `Never stage or commit, not even part of the work: the run commits the fix itself. Smallest change that works; nothing beyond what is named above. ${TARGETED_ONLY ? targetedRule(VERIFY) : VERIFY ? `After each change run \`${VERIFY}\`: it runs the tests related to what you changed. Never add --full and never run the full suite by hand: the run makes one full run after the fixes. Report green when that command passed after your last change.` : `Run \`${COMMAND}\` and report whether it is green.`} ${ENVIRONMENT_RULE} List in decisions every choice you made that the plan does not state, each with major true or false. Major: a new or changed dependency, a schema or migration, an external service or environment variable, security or permission configuration. ${NOT_MAJOR_FILES} A major one is not committed without the user. When not green, include the failure output verbatim.`

/**
 * Fix one thing in the loop of the card key `card`; `tag` starts the labels of its steps. `labelOf(n)` names the n-th fix agent, `promptOf(failure)` is what it is told (`failure` is the
 * last round's failure, empty in the first). `{ ok: true, files }` when `loop-step` resolved it; `{ ok: false, reason | decisions, files }` when
 * it did not: a decision (loop-step's, or a major choice the agent declared) or an agent that returned nothing. A resolved
 * fix also gives `answer`, what the last fix agent said.
 */
async function fixInLoop(tag, card, labelOf, promptOf, schema = BUILT) {
  const files = []
  let failure = ''
  let rounds = 0
  // Each call is a loop of its own: its own card key and its rounds from 1. fixCounts still counts the agents of a key, for labels and caps.
  fixEpisodes[card] = (fixEpisodes[card] || 0) + 1
  const key = `${card}-${fixEpisodes[card]}`
  for (;;) {
    fixCounts[card] = (fixCounts[card] || 0) + 1
    const n = fixCounts[card]
    const r = await ask(promptOf(failure), { agentType: agentName('uw-implementer'), label: labelOf(n), phase: currentPhase, schema, ...modelOpt(IMPLEMENTER_MODEL) })
    totals.rounds += 1
    if (!r) return { ok: false, reason: 'the fix agent returned nothing', files }
    files.push(...(r.filesChanged || []))
    const major = (r.decisions || []).filter((d) => d && d.major === true)
    if (major.length > 0) return { ok: false, decisions: major, files }
    const step = await loopStepOf(LOOP, `${tag}:loop-${n}`, { card: key, round: rounds + 1, kind: 'task', status: r.green === true ? 'green' : 'red', failure: r.failureOutput || '', files: r.filesChanged || [] })
    if (step.outcome === 'resolved' || step.outcome === 'resolved-note') return { ok: true, files, answer: r }
    if (step.outcome !== 'continue') return { ok: false, reason: step.reason || 'the loop ended with a decision', files }
    // loop-step stops a round past its cap itself; this cap stops a fix that goes on whatever it answers.
    if (++rounds >= ROUND_CAP) return { ok: false, reason: `the fix is still red after ${rounds} rounds`, files }
    failure = `${step.failure || r.failureOutput || ''}${step.cut ? `\n(cut: ${step.dropped} characters were dropped from the end)` : ''}`
  }
}

/** Commit what fixes changed, on the card that owns the first file (else the last card committed). */
async function commitFix(label, owner) {
  const cmd = cliCmd('card-commit', '--plan', q(PLAN), '--card', owner, '--feature', FEATURE, ...(VERIFY ? ['--full-at-end'] : []))
  const [done] = await runSteps(label, [cmd])
  return done && done.ok === true ? done : null
}

// Edits of a fix that stay uncommitted, as the commands name them. While there is one, the run never says that the full
// suite passed for the branch, or that the branch is ready to merge. The run reverts and deletes none of them.
const uncommittedEdits = new Set()
const noteHeld = (list) => (Array.isArray(list) ? list : []).forEach((f) => uncommittedEdits.add(f))
// A fix agent that commits by itself: the run makes no further commit and does not call the branch reviewed.
let agentCommitted = ''

/** The tree before a fix agent starts (git, not the agent, then says what the fix changed). Null: no usable answer. */
async function treeBefore(tag, pending) {
  const file = `${RUN_DIR}/fix-pending.json`
  const [got] = await runSteps(`${tag}:tree-before`, [cliCmd('fix-before', '--plan', q(PLAN), '--feature', FEATURE, '--base', q(BASE), '--pending', q(file))], [{ path: file, text: JSON.stringify(pending) }])
  if (!got || got.ok !== true || !Array.isArray(got.runFiles) || !Array.isArray(got.held)) return null
  return got
}

/** What the fix changed since treeBefore. Null: no usable answer, so nothing of it may be committed. */
async function treeAfter(tag, { unresolved, full = false }) {
  const [got] = await runSteps(`${tag}:tree-after`, [cliCmd('fix-after', '--plan', q(PLAN), '--feature', FEATURE, '--base', q(BASE), ...(full ? ['--full'] : []), ...(unresolved ? ['--unresolved'] : []))])
  if (!got || got.ok !== true || ![got.changed, got.commits, got.conflicts, got.outside, got.held].every(Array.isArray)) return null
  noteHeld(got.held)
  return got
}

/** Files of fixes that are not committed after all: no later commit takes them. */
async function holdEdits(tag, files) {
  if (files.length === 0) return
  const file = `${RUN_DIR}/fix-held.json`
  const [got] = await runSteps(`${tag}:tree-hold`, [cliCmd('fix-hold', '--plan', q(PLAN), '--from', q(file))], [{ path: file, text: JSON.stringify([...new Set(files)]) }])
  if (got && got.ok === true && Array.isArray(got.held)) return noteHeld(got.held)
  noteHeld(files)
  stoppedBecause = stoppedBecause || `the files of a fix could not be recorded as uncommitted: commit or discard them before you run the run again (${files.join(', ')})`
}

/** Why what a fix changed cannot be committed, whatever the loop said about it; '' when nothing is against it. */
function notCommittable(after, what) {
  if (after.commits.length > 0) {
    agentCommitted = `the agent of ${what} made a commit by itself (${after.commits.join(', ')}); files changed since before it: ${after.changed.join(', ') || 'none'}`
    return `${agentCommitted}. The run did not reset it and commits nothing more; read it before you merge`
  }
  if (after.conflicts.length > 0) return `${what} changed files that hold uncommitted edits the run may not commit: ${after.conflicts.join(', ')}. Its change cannot be told apart from them, so nothing of it is committed`
  return ''
}

// The files the run's own diff holds (the review's list), for what counts as a file of the run.
const runFiles = []
const plainPath = (f) => String(f).replace(/\\/g, '/').replace(/^\.\//, '')
const isAbsolutePath = (f) => /^([A-Za-z]:)?\//.test(plainPath(f))
/** Two relative paths name one file only when they are equal. An absolute one is first turned into its name (run-paths). */
const sameFile = (a, b) => plainPath(a) === plainPath(b)

// A resume can fix something and build no card: the fix then goes on a card an earlier session committed.
const lastCommittedCard = () => (report.filter((e) => e.status === 'committed').pop() || {}).card || (CARDS.filter((c) => c.committed).pop() || {}).name || ''

// ---- the one full run (5.2.0) ----
// A card is committed on its related tests. The full suite runs here: one time, after the review and its fixes. Until 5.1.0
// every card ended with a full run, which on a suite of four minutes and ten cards was forty minutes before any failure. A
// full run that fails is fixed in the loop (fixInLoop), then it runs again; the same loop stops it after FULL_FIX_CAP rounds.
const FULL_RUN = {
  type: 'object',
  required: ['passed', 'summary'],
  properties: {
    passed: { type: 'boolean', description: 'True only if the command exited 0 (it says "full run passed")' },
    failures: { type: 'array', items: { type: 'string' }, description: 'The failing tests the command named, as it printed them; none when it passed' },
    output: { type: 'string', description: 'When it failed: the lines the command printed, verbatim' },
    summary: { type: 'string' },
  },
}
const FULL_FIX_CAP = 3
// A failing suite prints its assertion and its summary at the end: a cut keeps both ends and says what it dropped.
const OUTPUT_LIMIT = 6000
const excerpt = (output) => {
  const s = String(output || '')
  if (s.length <= OUTPUT_LIMIT) return s
  return `${s.slice(0, OUTPUT_LIMIT / 2)}\n(cut: ${s.length - OUTPUT_LIMIT} characters were dropped from the middle; the whole output of the run is in .ultimate-workflow/verify.log, in the folder of the repository, until the next verify run)\n${s.slice(-OUTPUT_LIMIT / 2)}`
}
// The run goes on only on a kind it knows, so the diagnosis has to give one.
const FULL_DIAGNOSIS = { ...DIAGNOSIS, required: [...DIAGNOSIS.required, 'kind'] }
const fullSuite = { runs: [] }
async function fullSuiteCheck(tag, again = false) {
  if (!VERIFY) return null
  // 5.2.0: the full run is made in each repository of the run, each with its own command.
  // Every one: a commit an earlier session made there is part of this branch too, and is not in this session's report.
  const elsewhere = REPOS
  const runWhat = elsewhere.length === 0
    ? `Run this one command and report what it says: \`${VERIFY} --full\`.`
    : `Run these ${elsewhere.length + 1} commands, one at a time, in this order, and report what they say: ${[`\`${VERIFY} --full\` (the main repository)`, ...elsewhere.map((x) => `\`${VERIFY} --repo ${x.name} --full\` (the repository ${x.name})`)].join(', then ')}. Run each one also when an earlier one failed. Report passed true only if every one exited 0, and put the name of the repository in front of each failing test of another repository (\`${elsewhere[0].name}: <test>\`).`
  const r = await ask(
    `${AUTH}\n\n${runWhat} It runs the whole test suite of the project and can take many minutes: give the Bash call its longest timeout, and if the call is moved to the background, wait for it to end and read its output. Run it one time. Change no file, correct nothing, and do not stage or commit. Report passed true only if it exited 0. When it fails, list in failures the failing tests it names and put the lines it printed in output; \`.ultimate-workflow/verify.log\` holds the whole output.`,
    { agentType: agentName('uw-implementer'), label: `${tag}:run`, phase: currentPhase, schema: FULL_RUN, ...modelOpt(IMPLEMENTER_MODEL) }
  )
  const entry = { at: tag, ran: Boolean(r), passed: false, failures: (r && r.failures) || [] }
  fullSuite.runs.push(entry)
  if (!r) {
    entry.reason = 'the agent that makes the full run returned nothing'
    return entry
  }
  // The verdict is the record verify.js wrote, read by code: what the agent says it saw is not proof (5.2.0).
  const recs = await runSteps(`${tag}:proof`, [cliCmd('full-record'), ...elsewhere.map((x) => cliCmd('full-record', '--plan', q(PLAN), '--repo', x.name))])
  const where = ['the main repository', ...elsewhere.map((x) => `repository ${x.name}`)]
  const unproven = recs.map((x, i) => (!x || x.ok !== true || x.current !== true ? `${elsewhere.length ? `${where[i]}: ` : ''}${(x && x.reason) || 'the record of the full run could not be read'}` : '')).filter(Boolean)
  if (unproven.length > 0) {
    entry.reason = `the full run is not proven: ${unproven.join('; ')}${r.passed === true ? ' (the agent that ran it reported a pass)' : ''}`
    return entry
  }
  const failedIn = recs.map((x, i) => (x.passed === true ? null : i === 0 ? '' : elsewhere[i - 1].name)).filter((x) => x !== null)
  entry.passed = failedIn.length === 0
  if (elsewhere.length > 0) entry.repos = recs.map((x, i) => ({ repo: i === 0 ? '' : elsewhere[i - 1].name, passed: x.passed === true }))
  if (entry.passed !== (r.passed === true)) entry.note = `the agent reported ${r.passed === true ? 'a pass' : 'a failure'} and the record says ${entry.passed ? 'passed' : 'failed'}: the record decides`
  recs.forEach((x) => noteHeld(x && x.held))
  if (entry.passed && uncommittedEdits.size > 0) {
    entry.passed = false
    entry.reason = `not proven for the branch: the run of the suite passed with edits of a fix uncommitted in the tree (${[...uncommittedEdits].join(', ')}), which no commit holds`
    return entry
  }
  if (entry.passed) {
    log(`full suite (${tag}): passed`)
    return entry
  }
  // With edits of a fix uncommitted, a failure may be of the committed branch or of the tree: a further fix would be tested
  // only together with edits that no commit holds, and no pass could count.
  if (uncommittedEdits.size > 0) {
    entry.reason = `the full run fails, and edits of a fix are uncommitted in the tree (${[...uncommittedEdits].join(', ')}), so nothing was diagnosed or fixed`
    return entry
  }
  // A test that fails one time and passes the next is not a thing to fix: the run once let an agent "fix" such a test of
  // code the change never touched (2026-11-25). So a failing run is made one more time before anything else.
  if (!again) {
    log(`full suite (${tag}): failed; it runs one more time before anything is changed`)
    const second = await fullSuiteCheck(`${tag}-again`, true)
    // Only a rerun that passed by itself: a pass after a fix is not a test that changes its answer.
    if (second && second.passed && second.at === `${tag}-again`) second.unstable = entry.failures.length > 0 ? entry.failures : ['a test the first run did not name']
    return second
  }
  log(`full suite (${tag}): failed again, ${entry.failures.length} failing test(s) named`)
  const named = entry.failures.length > 0 ? entry.failures : ['the full run failed and named no test: read .ultimate-workflow/verify.log']
  if ((fixCounts['full-fix'] || 0) >= FULL_FIX_CAP) {
    entry.reason = `the full run still fails after ${fixCounts['full-fix']} fix rounds`
    return entry
  }
  const items = named.slice(0, 30).map((n) => `- fails in the full run after the cards: ${n}`).join('\n')
  // For the diagnosis to read. What the fix may change is decided by git (fix-after), never by these reports.
  const changedByRun = [...new Set([...runFiles, ...report.flatMap((e) => (e.build ? [...(e.build.files || []), ...(e.build.testFiles || [])] : []))])]
  const why = await ask(
    `The full test run of a branch fails, two times running. Diagnose it from the evidence; change nothing, start no service and no container.\n\n${items}\n\nWhat the run printed:\n${excerpt(r.output)}\n\nThe files this branch changed:\n${changedByRun.join('\n') || '(not recorded: read git)'}\n\nGive the diagnosis a kind. env: the failure comes from the machine or the checkout, or from a test of code this branch does not touch whose result depends on timing, a service or the machine. fix: the code of this branch is wrong. test-correction: a test of this branch is wrong. When you cannot tie the failure to a file of this branch, it is env.`,
    { agentType: agentName('uw-reviewer'), label: `${tag.replace(/-again$/, '')}:diagnose`, phase: currentPhase, schema: FULL_DIAGNOSIS, ...modelOpt(DIAGNOSER_MODEL) }
  )
  if (!why || why.kind === 'env') {
    entry.reason = why ? `not from this change: ${why.cause} ${why.suggestedFix}` : 'the failing full run could not be diagnosed, so nothing was changed'
    stoppedBecause = stoppedBecause || `the full run fails and nothing was changed to make it pass: ${entry.reason.replace(/\s*\r?\n\s*/g, ' ')}`
    return entry
  }
  if (!['fix', 'wiring', 'test-correction'].includes(why.kind)) {
    entry.reason = `the diagnosis gave no usable kind (${JSON.stringify(why.kind === undefined ? null : why.kind)}), so nothing was changed`
    stoppedBecause = stoppedBecause || `the full run fails and ${entry.reason}`
    return entry
  }
  const before = await treeBefore('full-suite', [])
  if (!before) {
    entry.reason = 'the tree could not be read before the fix (fix-before gave no usable answer), so no fix agent started'
    stoppedBecause = stoppedBecause || entry.reason
    return entry
  }
  const fixed = await fixInLoop('full-suite', 'full-fix', (n) => `full-suite:fix-${n}`, (failure) => `${AUTH}\n\nThis is the plan ${PLAN}. The run built its cards and the review is done; the full run of the project fails:\n${items}\n\nWhat the full run printed:\n${excerpt(r.output)}\n\nA reader of the failure says: ${why.cause} ${why.suggestedFix}\n\nFind the cause and fix it. Change only files this branch changed (${before.runFiles.join(', ') || 'see git'}) or the tests of a card; when the fix needs another file, change nothing and report it as a major decision. ${FIX_RULES}${failure ? `\n\nThe last round failed:\n${failure}` : ''}`)
  const after = await treeAfter('full-suite', { unresolved: !fixed.ok, full: true })
  if (!after) {
    entry.reason = 'what the fix of the full run changed could not be read (fix-after gave no usable answer), so nothing was committed; its edits may be in the tree'
    stoppedBecause = stoppedBecause || entry.reason
    return entry
  }
  entry.fix = { ok: fixed.ok, files: after.changed, ...(fixed.reason ? { reason: fixed.reason } : {}), ...(fixed.decisions ? { decisions: fixed.decisions } : {}) }
  const against = notCommittable(after, 'the fix of the full run')
  if (against) {
    entry.reason = against
    stoppedBecause = stoppedBecause || against
    return entry
  }
  if (!fixed.ok) {
    entry.reason = fixed.decisions ? `the fix needs a decision the plan does not state: ${fixed.decisions.map((d) => d.what).join('; ')}` : `the fix of the full run did not resolve: ${fixed.reason}`
    if (fixed.decisions) stoppedBecause = stoppedBecause || entry.reason
    return entry
  }
  // A fix outside what the run changed is the user's to decide. Git says what changed, and code what is inside: a file
  // the branch committed since its base, or one a card's paths cover.
  if (after.outside.length > 0) {
    entry.reason = `the fix of the full run changed files this run had not changed (${after.outside.join(', ')}), which needs your decision; its edits stay in the tree, not committed`
    stoppedBecause = stoppedBecause || entry.reason
    return entry
  }
  const done = await commitFix(`${tag.replace(/-again$/, '')}:commit`, lastCommittedCard())
  if (!done) {
    await holdEdits('full-suite', after.changed)
    entry.reason = 'the fix of the full run could not be committed'
    stoppedBecause = stoppedBecause || entry.reason
    return entry
  }
  fixesCommitted = true
  if (after.changed.some((f) => !isTestFile(f))) {
    codeFixed = true
    await checkFixes()
  }
  // Only the first failure is run a second time on its own: after a fix, a failure goes to the diagnosis at once.
  return fullSuiteCheck(`full-suite-${(fixCounts['full-fix'] || 1) + 1}`, true)
}

const committedNow = () => report.filter((e) => e.status === 'committed').length

// The review, its fixes and the harvest wait for every card to be settled.
const waitingFor = () => Object.keys(status).filter((n) => !gone.has(n) && status[n] !== 'committed' && (names.has(n) || status[n] !== 'not started'))
const waitingReason = (w) => `waiting for ${w.join(', ')}; they run once, on the resume that settles them. To run them by hand: /ultimate-workflow:review, then /ultimate-workflow:harvest`
let waiting = waitingFor()

const anyCommitted = Object.values(status).includes('committed')
// What run.json recorded of the last review and harvest: a later settling resume reviews only if something is new.
let state = { head: '', reviewedHead: '', harvestedHead: '', harvestBranch: '' }
let stateError = ''
if (anyCommitted) {
  const [read] = await runSteps('settle:state', [cliCmd('run-state', '--feature', FEATURE)])
  if (read && read.ok) {
    state = read
    noteHeld(read.held)
  }
  // A read that failed is not "nothing recorded": going on would review everything again.
  // The settle step stops, and the result and the report say why.
  else stateError = `the run state could not be read (${(read && read.reason) || 'the run-state step returned nothing'}), so the review, its fixes and the harvest did not run. Run /ultimate-workflow:feature --resume to try again`
}

waiting = waitingFor()
setPhase('Review')
// `reviewCurrent`: only the plan was committed after the review (run-finish does that), so the review stands.
const nothingNew = Boolean(state.reviewedHead) && (state.reviewedHead === state.head || state.reviewCurrent === true) && state.reposMoved !== true
const covered = (head) => Boolean(head) && head === state.head && state.reposMoved !== true
const RANGE = `${BASE}..HEAD`
const planned = PLAN_EXPERTS.filter((n) => AVAILABLE.some((e) => e.name === n))
// What differs from the by-hand review: the labels, an agent that returns nothing is asked once more, the skills come
// from the cards' planned files, and the agents run under the run's model setting.
const reviewOpts = {
  available: AVAILABLE,
  diffFile: '.ultimate-workflow/review.diff',
  expertsDir: EXPERTS_DIR,
  plan: PLAN,
  retry: true,
  labelPrefix: 'review:',
  phases: {},
  agentOpts: { phase: 'Review', ...modelOpt(IMPLEMENTER_MODEL) },
  skillsFor: reviewSkillsFor,
  droppedFor: () => [],
  skillNames: (n) => reviewSkillsFor(n).map((s) => s.name),
}
/** Prepare a range (saves the diff the experts read, fingerprints the range), review it, and record the lane. */
const SMALL_DIFF_LINES = 600
// The saved answer of prepare holds every skill text, too long for the command runner to copy: only these parts are printed.
const PREPARE_LINE = "const p=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'));console.log(JSON.stringify({ok:true,changedLines:p.changedLines,files:p.files}))"
async function reviewAndRecord(range, tag, over) {
  const prepared = q(`${RUN_DIR}/${tag}-prepare.json`)
  const [prep] = await runSteps(`${tag}:prepare`, [`${cliCmd('prepare', '--range', q(range), ...(REPOS.length ? ['--feature', FEATURE, ...(state.repoHeads && Object.keys(state.repoHeads).length ? ['--from-heads', q(Object.entries(state.repoHeads).map(([n, h]) => `${n}=${h}`).join(','))] : [])] : []))} > ${prepared} && node -e "${PREPARE_LINE}" ${prepared}`])
  if (!prep || prep.ok !== true) return { ran: false, reason: 'the review could not start: experts.js prepare did not report success' }
  const small = !over.expertsOnly && Number.isFinite(prep.changedLines) && prep.changedLines <= SMALL_DIFF_LINES
  // The security lens stays when no security expert reads the change.
  const lensCut = small ? { coreLenses: ['correctness', ...((over.planned || planned || []).includes('security') ? [] : ['security'])] } : {}
  if (small) log(`a small change (${prep.changedLines} changed lines): the general review is the ${lensCut.coreLenses.join(' and ')} lens, beside the experts`)
  const rv = await reviewRange({ ...reviewOpts, ...over, ...lensCut, range, ...(over.labelPrefix ? {} : { labelPrefix: `${tag}:` }) })
  if (!rv.ok) return { ran: false, reason: rv.error || 'the review returned no result', failedLenses: rv.failedLenses || [] }
  const laneFile = `${RUN_DIR}/${tag}-lane.json`
  const [rec] = await runSteps(`${tag}:record`, [cliCmd('record', '--stage', 'review', '--result', q(laneFile))], [{ path: laneFile, text: JSON.stringify({ ok: true, expertLane: rv.expertLane }) }])
  lanes.push({ card: tag, lane: rv.expertLane })
  return { ran: true, range, runFiles: Array.isArray(prep.files) ? prep.files : [], lane: rv.expertLane, failedLenses: rv.failedLenses || [], findings: rv.findings, refuted: rv.refuted, unverified: rv.unverified, experts: rv.experts, recorded: Boolean(rec && Array.isArray(rec.recorded)), ...(rec && Array.isArray(rec.recorded) ? {} : { recordProblem: 'the review was not recorded as evidence (experts.js record printed nothing usable); check --range will say not reviewed' }) }
}

/** Prepare a range and record a lane built from earlier reviews under it. True when experts.js record printed what it recorded. */
async function recordWhole(range, tag, lane) {
  const [prep] = await runSteps(`${tag}:prepare`, [`${cliCmd('prepare', '--range', q(range), ...(REPOS.length ? ['--feature', FEATURE, ...(state.repoHeads && Object.keys(state.repoHeads).length ? ['--from-heads', q(Object.entries(state.repoHeads).map(([n, h]) => `${n}=${h}`).join(','))] : [])] : []))} > ${q(`${RUN_DIR}/${tag}-prepare.json`)} && node -e "console.log(JSON.stringify({ok:true}))"`])
  if (!prep || prep.ok !== true) return false
  const laneFile = `${RUN_DIR}/${tag}-lane.json`
  const [rec] = await runSteps(`${tag}:record`, [cliCmd('record', '--stage', 'review', '--result', q(laneFile))], [{ path: laneFile, text: JSON.stringify({ ok: true, expertLane: lane }) }])
  return Boolean(rec && Array.isArray(rec.recorded))
}

let review = { ran: false, reason: stateError ? stateError : waiting.length > 0 ? waitingReason(waiting) : !anyCommitted ? 'no card was committed, so there is nothing to review' : nothingNew ? 'no card was committed since the last review' : '' }
// The head the review covered (every card was settled, so it is the head read before the review): the experts check of the
// fixes reads what came after it.
const reviewedHead = String(state.head || '')
let fixupReview = null
// A fix of the review or of the full run was committed (the branch then gets one record that holds the review and the check of the fixes); `codeFixed`: one of them changed a file that is not a test.
let fixesCommitted = false
let codeFixed = false
let fixedCount = 0
const fixedFindings = []
let wholeRecorded = false
let checks = 0

/** After the fixes, ONE experts-only check of what they changed. Whatever it finds goes in the report: nothing is fixed from it. */
// `raised`: after fixes of review findings, only the experts who raised them look again; with none named, all of them.
// With experts named, none joins on its review skills: those come from the cards' planned files, not from the fix.
async function checkFixes(raised = []) {
  checks += 1
  fixupReview = reviewedHead
    ? await reviewAndRecord(`${reviewedHead}..HEAD`, checks === 1 ? 'review-fixups' : `review-fixups-${checks}`, { expertsOnly: true, recheck: false, planned: raised.length > 0 ? raised : review.experts || planned, ...(raised.length > 0 ? { skillNames: undefined } : {}) })
    : { ran: false, reason: 'the head the review covered could not be read, so the fixes were not checked' }
}

if (anyCommitted && !stoppedBecause && !stateError && waiting.length === 0 && !nothingNew) {
  review = await reviewAndRecord(RANGE, 'review', { planned })
  if (review.ran) {
    const confirmed = review.findings
    // A confirmed finding of high or medium confidence in a file of this run is fixed in the loop, one agent for each, and
    // the fixes are committed together. A low one, and one outside the run's files, stay in the report.
    const runTests = report.flatMap((e) => (e.build && e.build.testFiles) || [])
    // A file the run's diff holds is the run's, whatever the cards' paths say: a stray file it committed was once left (2026-11-25).
    runFiles.push(...(review.runFiles || []))
    // A finding may name its file from the root of the disk: the command says which file of the run that is, if any.
    const absolute = [...new Set(confirmed.map((f) => f.file).filter(isAbsolutePath))]
    const namesFor = new Map()
    if (absolute.length > 0) {
      const file = `${RUN_DIR}/finding-paths.json`
      const [got] = await runSteps('review:paths', [cliCmd('run-paths', '--plan', q(PLAN), '--from', q(file))], [{ path: file, text: JSON.stringify(absolute) }])
      if (got && got.ok === true && Array.isArray(got.names)) absolute.forEach((f, i) => namesFor.set(f, String(got.names[i] || f)))
    }
    const nameOf = (f) => namesFor.get(f) || plainPath(f)
    const inRun = (f) => {
      const name = nameOf(f.file)
      return !isAbsolutePath(name) && (CARDS.some((c) => inCard(c, name)) || [...runTests, ...runFiles].some((r) => sameFile(name, r)))
    }
    const toFix = confirmed.filter((f) => (f.confidence === 'high' || f.confidence === 'medium') && inRun(f))
    review.leftInReport = confirmed.length - toFix.length
    // Which findings a committed fix took, and the decisions a fix needed: those stay open and are not committed.
    review.fixed = []
    review.decisions = []
    const taken = []
    // The files of the fixes that resolved and wait for their one commit, as git shows them.
    const files = []
    // One agent for each file, with every confirmed finding of that file: two reviewers who found one gap had two agents.
    const groups = [...new Set(toFix.map((f) => f.file))].map((file) => toFix.filter((f) => f.file === file))
    for (const group of groups) {
      const what = group.map((f) => `- ${f.expert || f.lens} at ${f.file}:${f.line}: ${f.what}${f.howItFails ? ` (it fails like this: ${f.howItFails})` : ''}`).join('\n')
      const where = group.map((f) => `${f.file}:${f.line}`).join(', ')
      if (!(await treeBefore('review-fix', files))) {
        stoppedBecause = stoppedBecause || `the tree could not be read before the fix of ${where} (fix-before gave no usable answer), so no fix agent started`
        break
      }
      // One agent fixes a group, so one green result says nothing about each finding: the agent names the ones it resolved.
      const numbered = group.length === 1 ? what : what.split('\n').map((l, i) => l.replace(/^- /, `${i + 1}. `)).join('\n')
      const asked = group.length === 1 ? '' : ' List in resolved the number of each finding that your change resolves, also one that another change of yours already covers. A finding that is not listed stays open.'
      const done = await fixInLoop('review-fix', 'review-fix', (n) => `review-fix:${n}`, (failure) => `${AUTH}\n\nThis is the plan ${PLAN}. The review of the branch confirmed ${group.length === 1 ? 'this finding' : 'these findings in one file; some may be the same gap'}:\n${numbered}\n\nFix ${group.length === 1 ? 'this one finding' : 'all of them'}, in the files of this run.${asked} List in notDone each finding that you did not resolve, and nothing else; anything in notDone leaves ${group.length === 1 ? 'the finding' : 'all of them'} open. ${FIX_RULES}${failure ? `\n\nThe last round failed:\n${failure}` : ''}`, group.length === 1 ? BUILT : { ...BUILT, required: [...BUILT.required, 'resolved'], properties: { ...BUILT.properties, resolved: { type: 'array', items: { type: 'integer' }, description: 'The numbers of the findings your change resolves' } } })
      const after = await treeAfter('review-fix', { unresolved: !done.ok })
      if (!after) {
        stoppedBecause = stoppedBecause || `what the fix of ${where} changed could not be read (fix-after gave no usable answer), so nothing was committed; its edits may be in the tree`
        break
      }
      const against = notCommittable(after, `the fix of ${where}`)
      if (against) {
        review.decisions.push({ what: against, major: false, finding: where })
        stoppedBecause = stoppedBecause || against
      } else if (done.ok) {
        // A finding is fixed only when the fix says so: something changed, nothing is in notDone, and in a group its number is listed.
        const said = after.changed.length === 0 || (done.answer.notDone || []).length > 0 ? [] : group.length === 1 ? group : group.filter((_, i) => (done.answer.resolved || []).includes(i + 1))
        taken.push(...said)
        files.push(...after.changed)
        const open = group.filter((f) => !said.includes(f))
        if (open.length > 0) review.decisions.push({ what: `the fix of ${where} left these open: ${open.map((f) => `${f.file}:${f.line}`).join(', ')}${after.changed.length === 0 ? ' (it changed no file)' : ''}`, major: false, finding: where })
      } else if (done.decisions) {
        review.decisions.push(...done.decisions.map((d) => ({ ...d, finding: where })))
        stoppedBecause = stoppedBecause || `a fix of a review finding needs a decision the plan does not state: ${done.decisions.map((d) => d.what).join('; ')}. The change is in the working tree, not committed`
      } else {
        // Its partial edits stay in the tree, and fix-after has taken them out of every later commit.
        review.decisions.push({ what: `the fix of ${where} did not resolve: ${done.reason}${after.changed.length > 0 ? `. Its edits stay in the tree, not committed: ${after.changed.join(', ')}` : ''}`, major: false, finding: where })
      }
      if (stoppedBecause) break
    }
    // What a resolved fix changed is committed, also when it left a finding open: it was tested with the rest.
    if (files.length > 0 && !stoppedBecause) {
      const first = taken.length > 0 ? nameOf(taken[0].file) : files[0]
      const owner = (CARDS.find((c) => !gone.has(c.name) && inCard(c, first)) || {}).name || lastCommittedCard()
      const committed = await commitFix('review-fix:commit', owner)
      if (committed) {
        fixesCommitted = true
        codeFixed = files.some((f) => !isTestFile(f))
        fixedCount += taken.length
        fixedFindings.push(...taken)
        for (const f of taken) review.fixed.push({ ...(f.expert ? { expert: f.expert } : {}), ...(f.lens ? { lens: f.lens } : {}), file: f.file, line: f.line, what: f.what, card: owner, commit: committed.commit })
      } else {
        await holdEdits('review-fix', files)
        stoppedBecause = 'the fixes of the review could not be committed, so the tree may still hold them'
      }
    } else if (stoppedBecause) await holdEdits('review-fix', files)
    // A finding names its lens. A general lens is no expert, so with only those, all experts of the review look again.
    if (codeFixed) await checkFixes([...new Set(taken.map((f) => f.lens).filter((l) => (review.experts || []).includes(l)))])
  }
}
await tellStop()

// The one full run, after the review and its fixes: when this run did not stop, and it committed a card, or an earlier
// session did and no passing full run covers the work as it is (a stop came after the cards).
if ((committedNow() > 0 || state.fullOwed === true) && !stoppedBecause) {
  setPhase('Full suite')
  await fullSuiteCheck('full-suite')
  await tellStop()
}

// One record for the whole branch, so `experts.js check --range <base>..<head>` is one command: the review's findings that no
// committed fix took, and what the check of the fixes found.
if (review.ran && fixesCommitted) {
  const checkRan = !codeFixed || (fixupReview && fixupReview.ran && fixupReview.recorded && (fixupReview.failedLenses || []).length === 0)
  if (checkRan) {
    const key = (x) => `${x.file}|${x.line}|${x.what}`
    const fixedKeys = new Set(fixedFindings.map(key))
    const later = codeFixed ? fixupReview.lane : { ran: [], findings: [] }
    const whole = { ...review.lane, ran: [...new Set([...(review.lane.ran || []), ...(later.ran || [])])], findings: [...(review.lane.findings || []).filter((x) => !fixedKeys.has(key(x))), ...(later.findings || [])] }
    wholeRecorded = await recordWhole(RANGE, 'review-final', whole)
  }
}

// A review with a lens or an expert that returned nothing, also on the retry, did not cover the range: it is run again on the
// resume. The same holds for the experts check of the fixes.
const fixCheckFailed = fixesCommitted && (!wholeRecorded || (codeFixed && (!fixupReview || !fixupReview.ran || (fixupReview.failedLenses || []).length > 0 || !fixupReview.recorded)))
const reviewDone = Boolean(review.ran) && (review.failedLenses || []).length === 0 && review.recorded === true && !fixCheckFailed && !agentCommitted
// What is still open: the confirmed findings of the review that no committed fix took, and what the check of the fixes found.
// A finding the verifier returned no verdict for is open too: it was neither confirmed nor refuted.
const openCount = reviewDone ? review.findings.length + (review.unverified || []).length - fixedCount + (fixupReview && fixupReview.ran ? fixupReview.findings.length + (fixupReview.unverified || []).length : 0) : 0
// The confirmed findings of the security expert, at the top of the report, with whether a fix took each.
const securityFindings = review.ran ? (review.findings || []).filter((f) => /security/i.test(`${f.expert || ''} ${f.lens || ''}`)).map((f) => ({ file: f.file, line: f.line, what: f.what, fixed: fixedFindings.includes(f) })) : []

// ---- harvest to a branch ----

waiting = waitingFor()
setPhase('Harvest')
// @shared harvest-proposals
const harvested = covered(state.harvestedHead) && !fixesCommitted
// Branch names from run.json, shown to an agent: only names of the right shape are passed on.
const openHarvests = (state.openHarvests || []).filter((b) => /^uw\/harvest\/[A-Za-z0-9._-]+$/.test(b))
let harvest = { ran: false, reason: agentCommitted ? `nothing more is committed: ${agentCommitted}` : stateError ? stateError : waiting.length > 0 ? waitingReason(waiting) : !anyCommitted ? 'nothing was committed' : harvested ? 'no card was committed since the last harvest' : '' }
if (anyCommitted && !agentCommitted && !stateError && waiting.length === 0 && !harvested) {
  const routed = await ask(
    `Harvest the durable lessons of this run.${REPOS.length ? ` This run changed more than one repository: read the changes of each (${REPOS.map((x) => `\`${x.name}\` in ${x.dir}, \`git -C ${q(x.dir)} log --oneline -20\``).join('; ')}). The lessons are written in this repository only.` : ''}${openHarvests.length > 0 ? ` Earlier harvests of this feature are still open on ${openHarvests.join(', ')}: read what each holds (\`git log ${BASE}..<branch>\` and \`git show\`) and drop what they already hold.` : ''} Read the run journal ${RUN_DIR}/journal.md (what each card learned), the plan ${PLAN}, \`git diff ${BASE}..HEAD --stat\` and \`git log ${BASE}..HEAD\`, and what the project already records: the "## Gotchas" of AGENTS.md (or CLAUDE.md), memory.md and memory/*.md. First run \`${CLI} memory check\` (add \`--root <folder>\` when memory.md is not in the project root) and use its warnings: a topical not migrated, or a header path that matches no file, which you correct with add_paths, add_keywords and remove_paths on that topical.

Route each lesson worth keeping: "Beware / Don't / Note that" is a Gotcha (path AGENTS.md, or CLAUDE.md when there is no AGENTS.md); "how X works / why we picked Y" extends or starts a memory/<topic>.md (a new topical needs description, paths and keywords, its header; never propose an edit to memory.md, its index is generated); one dated summary of the whole run is a progress.md entry. Discard what is already recorded, obvious from the code, a one-off slip, or not durable, and say why. For each kept one write the exact text to add, in the voice of the target file. ${NO_QUOTA}`,
    { agentType: agentName('uw-harvester'), label: 'harvest', phase: 'Harvest', schema: PROPOSALS }
  )
  if (!routed) harvest = { ran: false, reason: 'the harvest agent returned nothing' }
  else {
    const file = `${RUN_DIR}/harvest.json`
    const [branch] = await runSteps('harvest:branch', [cliCmd('harvest-branch', '--feature', FEATURE, '--from', q(file))], [{ path: file, text: JSON.stringify(routed.proposals) }])
    harvest = { ran: true, proposals: routed.proposals.length, discarded: routed.discarded.length, branch: branch && branch.ok ? branch.branch : null, commits: branch && branch.ok ? branch.commits : [], ...(branch && branch.ok ? {} : { error: (branch && branch.reason) || 'harvest-branch printed nothing' }), list: routed.proposals.map((p) => ({ destination: p.destination, path: p.path, source: p.source })) }
  }
}
// What ran is on record, each half apart: the next settling resume runs again only the half that is missing.
const harvestDone = harvest.ran && !harvest.error
let recState = null
if (reviewDone || harvestDone) {
  const branch = /^uw\/harvest\/[A-Za-z0-9._-]+$/.test(harvest.branch || '') ? harvest.branch : ''
  ;[recState] = await runSteps('settle:record', [cliCmd('run-state', '--feature', FEATURE, '--record', ...(reviewDone ? ['--review', '--open', String(openCount)] : []), ...(harvestDone ? ['--harvest'] : []), ...(branch ? ['--harvest-branch', branch] : []))])
}

// Every edit of a fix that stays uncommitted is named, whatever else stopped or did not stop.
if (uncommittedEdits.size > 0) {
  const text = `Edits of a fix stay uncommitted in the working tree, and no commit of the run holds them: ${[...uncommittedEdits].join(', ')}. The run reverted and deleted none of them: commit or discard them yourself`
  stoppedBecause = stoppedBecause ? `${stoppedBecause}. ${text}` : text
}
// Edits that stay uncommitted can be the only stop.
await tellStop()

// The full suite, said plainly: the report and the summary use these words.
const unstable = [...new Set(fullSuite.runs.flatMap((x) => x.unstable || []))]
const unstableText = unstable.length > 0 ? `. UNSTABLE: failed one time and passed the next, nothing was changed for it: ${unstable.join('; ')}` : ''
const lastFull = fullSuite.runs[fullSuite.runs.length - 1]
const fullSuiteText = !VERIFY
  ? 'Full suite: not run by the run (the plan has no test_command)'
  : !lastFull
    ? 'Full suite: not run (no card was committed in this run, or the run stopped)'
    : lastFull.passed
      ? `Full suite: passed${fixCounts['full-fix'] ? ` after ${fixCounts['full-fix']} fix round${fixCounts['full-fix'] === 1 ? '' : 's'}` : ''}${unstableText}`
      : `FULL SUITE NOT GREEN: ${lastFull.reason || `${lastFull.failures.length} failing test(s)`}`
// The tests the run corrected, said plainly: the user reads each one in the report.
const passedFirstText = passedFirst.length > 0 ? ` VERIFY TESTS PASSED ON FIRST RUN (nothing proved they can fail): ${passedFirst.map((c) => `card ${c.card} (${c.tests.join('; ')})`).join('; ')}. Read them before you merge.` : ''
const correctedText = testCorrections.length > 0 ? ` TESTS CORRECTED BY THE RUN: ${testCorrections.map((c) => `card ${c.card} (${c.citedPlan ? 'corrected by the code round, each with a plan line: ' : c.byCodeRound ? 'changed by the code round, verified by the tester: ' : ''}${c.corrected.map((t) => `${t.verdict === 'removed' ? 'removed ' : t.verdict === 'agrees with the plan' ? 'kept ' : ''}${t.test}${t.planReference ? `, plan: ${t.planReference}` : ''}`).join('; ') || 'see its decisions'}${(c.counted || []).length > 0 ? `; counted: ${c.counted.join(', ')}` : ''})`).join('; ')}. Read them before you merge.` : ''
const leftOutText = leftOut.length > 0 ? ` LEFT OUT BY A CARD: ${leftOut.map((c) => `card ${c.card}: ${c.items.join(' | ')}`).join('; ')}. Decide on each before you merge.` : ''
const counts = report.reduce((n, r) => ({ ...n, [r.status]: (n[r.status] || 0) + 1 }), {})
// Whether the branch was reviewed by the experts, said plainly: the report, the notice and the summary use these words.
// A run that waited, stopped or could not review never reads as ready to merge.
const savedReview = nothingNew && state.reviewed && state.reviewed.head ? state.reviewed : null
const finalHead = (recState && recState.ok && recState.reviewed && recState.reviewed.head) || ''
// The concrete ranges a user can ask `experts.js check --range` about: the review's, and the fixes when there were any.
// The review's range, or the whole branch when fixes were committed (that is the range of the one record made after them).
const reviewedRanges = reviewDone ? [`${BASE}..${fixesCommitted ? finalHead || 'HEAD' : state.head || 'HEAD'}`] : []
const reviewed = agentCommitted ? null : reviewDone ? { head: finalHead, open: openCount, ranges: reviewedRanges } : savedReview ? { head: savedReview.head, open: Number(savedReview.open) || 0 } : null
const notReviewedWhy = reviewed
  ? ''
  : agentCommitted
    ? agentCommitted
    : review.ran
    ? fixCheckFailed
      ? `the experts check of the fixes did not run to the end or was not recorded (${(fixupReview && fixupReview.reason) || ((fixupReview && fixupReview.failedLenses) || []).join(', ') + ' returned nothing'})`
      : (review.failedLenses || []).length > 0
        ? `${review.failedLenses.join(', ')} returned nothing, also on the retry`
        : `the review was not recorded as evidence (${review.recordProblem || 'experts.js record printed nothing usable'}), so experts.js check --range cannot vouch for it`
    : review.reason || 'the review did not run'
const notReady = uncommittedEdits.size > 0 ? `. NOT READY TO MERGE: edits of a fix are uncommitted (${[...uncommittedEdits].join(', ')})` : ''
const reviewedText = `${reviewed ? `Reviewed by the experts at ${reviewed.head || 'the run head'}: ${reviewed.open} finding${reviewed.open === 1 ? '' : 's'} open` : `NOT REVIEWED: ${notReviewedWhy}`}${notReady}`
// One notice when the run ends, with the counts, whatever the outcome.
const held = report.filter((e) => e.status === 'parked' || e.status === 'needs-decision').map((e) => e.card)
// It is the notice of the whole run, so it names every blocker: each card held and each card blocked.
const namesOf = (...kinds) => report.filter((e) => kinds.includes(e.status) && !gone.has(e.card)).map((e) => e.card)
const blockers = [['parked', namesOf('parked')], ['needs a decision', namesOf('needs-decision')], ['blocked', namesOf('blocked')]].filter(([, list]) => list.length > 0).map(([what, list]) => `${what}: ${list.join(', ')}`)
const finishedText = [Object.entries(counts).map(([k, n]) => `${n} ${k}`).join(', ') || 'no cards', ...blockers, ...(stoppedBecause ? ['stopped'] : []), reviewedText].join('; ')
const finishedFile = `${RUN_DIR}/finished-reason.txt`
const finishedAction = held.length
  ? `settle ${held.join(', ')}: the report lists the command for each`
  : notReady
    ? `do not merge yet${notReady}. Commit or discard those edits, then run /ultimate-workflow:feature --resume`
    : reviewed
    ? `read the report (${reviewed.open} finding${reviewed.open === 1 ? '' : 's'} open), then merge uw/run/${FEATURE}${(reviewed.ranges || []).length ? `; before merging: ${reviewed.ranges.map((r) => `experts.js check --range ${r}`).join(' and ')}` : ''}`
    : `do not merge yet: ${reviewedText}. Run /ultimate-workflow:feature --resume, or /ultimate-workflow:review`
// The action can hold names from git (held edits, the files of an agent's own commit), so it goes through a file too.
const actionFile = `${RUN_DIR}/finished-action.txt`
await runSteps('finished:notify', [cliCmd('notify', '--feature', FEATURE, '--kind', 'finished', '--reason-file', q(finishedFile), '--action-file', q(actionFile))], [{ path: finishedFile, text: finishedText }, { path: actionFile, text: finishedAction }])
return {
  ok: true,
  feature: FEATURE,
  branch: `uw/run/${FEATURE}`,
  base: BASE,
  plan: PLAN,
  cards: report.map((e) => (packs[e.card] ? { ...e, pack: packs[e.card] } : e)),
  earlier,
  counts,
  review,
  reviewed,
  reviewedText,
  securityFindings,
  totals,
  fixupReview,
  fullSuite: { ...fullSuite, text: fullSuiteText },
  testCorrections,
  verifyPassedFirst: passedFirst,
  leftOut,
  stepsRunAgain,
  harvest,
  expertLanes: lanes,
  ...(uncommittedEdits.size > 0 ? { uncommittedEdits: [...uncommittedEdits] } : {}),
  ...(stateError ? { stateError } : {}),
  ...(stoppedBecause ? { stopped: stoppedBecause } : {}),
  summary: `${counts['needs-decision'] ? `${counts['needs-decision']} NEED YOUR DECISION, ` : ''}${counts.committed || 0} committed, ${counts.parked || 0} parked, ${counts.blocked || 0} blocked${counts['not started'] ? `, ${counts['not started']} not started` : ''}${counts.dropped ? `, ${counts.dropped} dropped` : ''}${stoppedBecause ? `; stopped: ${stoppedBecause}` : ''}. ${reviewedText}. ${fullSuiteText}.${correctedText}${passedFirstText}${leftOutText} ${review.ran ? `Review: ${(review.findings || []).length} confirmed.` : ''} Harvest: ${harvest.ran ? `${harvest.proposals || 0} proposals${harvest.branch ? ` on ${harvest.branch}` : ''}` : harvest.reason || 'not run'}.`,
}
