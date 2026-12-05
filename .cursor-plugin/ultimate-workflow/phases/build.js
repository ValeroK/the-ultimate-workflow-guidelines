export const meta = {
  name: 'build',
  description: 'Write the tests, then the minimal implementation, and loop until green or escalate',
  whenToUse:
    'After both the plan and the test plan are confirmed. The only phase that writes to the repository.',
  phases: [
    { title: 'Tests', detail: 'write them, and confirm they fail' },
    { title: 'Implement', detail: 'the smallest change that makes them pass' },
    { title: 'Verify', detail: 'run, diagnose in a clean context, retry, escalate when the same tests keep failing after a root-cause analysis' },
  ],
}

// @shared agent-names

// The only writing phase, and the only one with a loop.
//
// Two things make the loop safe rather than a way to burn tokens on thrashing:
//
// A stated end. With a feature, `experts.js loop-step` judges every round (rule 11
// of memory/holds.md): at the first repeat of the failing tests their root cause
// is analysed, and the build stops when tests seen before fail again after that
// (or after five rounds whose failing tests code cannot name). With no
// feature it stops after three failing rounds. MAST puts "unaware of termination
// conditions" at 12.4% of multi-agent failures; this is that condition, stated.
//
// Diagnosis in a clean context. The agent that just failed three times has a
// window full of its own wrong theories. A fresh reader gets the failure output
// and the diff and nothing else, which is also what keeps the raw stack trace
// out of the conversation entirely.

const planFile = (args && args.plan) || ''
const command = (args && args.command) || ''
// The feature and the command line of experts.js. With both, every round is judged by `experts.js loop-step`
// (the same as the unattended run); without them the loop stops after three rounds.
const feature = String((args && args.feature) || '')
const cli = String((args && args.cli) || '')
if ((feature || cli) && !(/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(feature) && cli)) {
  return { ok: false, error: 'args feature (letters, digits, dot, dash, underscore) and cli (the experts.js command) go together. Nothing was started.' }
}
// The plugin's verify.js, set by experts.js script when the plan names its test_command.
// Each round runs the tests related to the change; at green, the full suite once.
const verify = (args && typeof args.verify === 'string' && args.verify.trim()) || ''
// Standing briefs from the experts that declare the build stage, found by the command in code
// (this script cannot read files) and passed in as [{ name, text }]. Anything malformed is dropped,
// not guessed at.
const briefs = ((args && args.briefs) || []).filter((b) => b && typeof b.name === 'string' && typeof b.text === 'string' && b.text.trim() !== '')
// The skills a brief carries were chosen by the command from the plan (`experts.js brief --plan`).
const skillsOf = (b) => (Array.isArray(b.skills) ? b.skills : []).filter((s) => s && typeof s.name === 'string' && typeof s.path === 'string' && s.path !== '' && typeof s.when === 'string')
const skillsLoaded = briefs.flatMap((b) => skillsOf(b).map((s) => s.name)).filter((n, i, all) => all.indexOf(n) === i)
// Resuming at the implementation, by the user's decision: the tests are already written, and the
// ones that passed before the change were accepted (for example a guard shown rejecting a bad
// sample). Without this a stopped build could only be resumed by hand-editing a copy of this
// script. The decision and the command are required, and the result carries them.
const resume = args && args.resumeAt === 'implement'
  ? { reason: String(args.resumeReason || '').trim(), testFiles: (Array.isArray(args.testFiles) ? args.testFiles : []).filter((f) => typeof f === 'string') }
  : null

// A standing brief is loaded on every build. It says how to write, never what to build, so the plan
// still decides the scope.
const BRIEF =
  briefs.length === 0
    ? ''
    : `\n\nSTANDING BRIEF, from ${briefs.map((b) => b.name).join(', ')}. It applies to every line you write, and it adds no work: do nothing the plan did not ask for.\n\n${briefs.map((b) => b.text.trim()).join('\n\n')}\n${
        skillsLoaded.length === 0
          ? ''
          : `\nSKILLS for this change (${skillsLoaded.join(', ')}), chosen from the plan's files and text. Read each file listed below before you write. Most are written as review checks: write the code so that none of them would find anything. Like the brief, they add no work.\n\n${briefs
              .flatMap(skillsOf)
              .filter((s, i, all) => all.findIndex((x) => x.name === s.name) === i)
              .map((s) => `- ${s.name} (${s.path}): ${s.when}`)
              .join('\n')}\n`
      }`

const locate = planFile
  ? `Read ${planFile}.`
  : 'Find the active PLAN-*.md in this repository -- the most recently modified one -- and read it.'

// @shared build-model

// @shared hold-words

// @shared build-loop

// One agent runs the loop commands and copies each one's JSON line back.
async function runSteps(label, commands, files = []) {
  const writes = files.map((f, i) => `${i + 1}. Write the file ${f.path} with the Write tool. Its whole content is between the markers, exactly, nothing added:\n<<<CONTENT\n${f.text}\nCONTENT>>>`)
  const r = await agent(
    `${files.length ? `First:\n${writes.join('\n')}\n\nThen run` : 'Run'} each of these shell commands with the Bash tool, one per Bash call, in order. Do not change them, do not add any, and do not fix anything they report. For each, report the command and the last line of its output that is a JSON object (it starts with an opening brace), whole and verbatim; when no line is one, report its last line.\n\n${commands.map((c, i) => `${i + files.length + 1}. ${c}`).join('\n')}`,
    { agentType: agentName('uw-runner'), label, phase: 'Verify', schema: STEPS, ...modelOpt(IMPLEMENTER_MODEL) }
  )
  const outs = r && Array.isArray(r.outputs) ? r.outputs : []
  return commands.map((c, i) => {
    const o = outs.find((x) => x && typeof x.command === 'string' && x.command.trim() === c.trim()) || outs[i]
    return o ? lastJson(o.output) : null
  })
}

phase('Tests')

if (resume && (!command || !resume.reason)) {
  return { ok: false, error: 'resumeAt "implement" needs command (the verification command) and resumeReason (the user\'s decision on the tests that already pass), so the skipped test step is on record. Nothing was implemented.' }
}
if (resume) log(`Resumed at the implementation, tests not rewritten: ${resume.reason}`)

return await buildLoop({
  locate,
  plan: planFile,
  brief: BRIEF,
  verify,
  command,
  resume,
  loop: feature ? { cli, feature, plan: planFile, card: 'build', kind: 'task', steps: runSteps } : null,
  pluginDir: pluginDirOf(args && args.expertsDir),
  implementerModel: IMPLEMENTER_MODEL,
  diagnoserModel: DIAGNOSER_MODEL,
  briefsLoaded: briefs.map((b) => b.name),
  skillsLoaded,
})
