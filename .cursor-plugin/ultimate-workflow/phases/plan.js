export const meta = {
  name: 'plan',
  description: 'Explore the codebase in parallel, then draft a plan anchored in what already exists',
  whenToUse:
    'At the start of a non-trivial change, before any code. Returns a plan document for review; writes nothing.',
  phases: [
    { title: 'Explore', detail: 'readers over code, bootstrap docs, and matching memory topicals' },
    { title: 'Synthesise', detail: 'existing-design review, deviations, and the plan itself' },
    { title: 'Experts', detail: 'ask which domain experts apply, then collect their input for the plan' },
  ],
}

// @shared agent-names

// @shared reader-model

// @shared hold-words
// @shared small-question
// @shared plan-structure

// Exploration is the breadth-shaped part of planning: several independent
// readers over different slices, each with a clean context, rather than one
// agent accumulating everything it has read into a window that gets worse the
// longer it works.
//
// The barrier before synthesis is genuinely required -- a design review is a
// statement about how the pieces fit, which nobody can make while holding only
// one piece.
//
// Nothing here writes. The plan comes back as text for the user to read before
// it lands, which is the point: a plan reviewed after it is on disk has already
// spent some of its value.

const feature = (args && args.feature) || ''
// A comma-separated string or a list: an agent writing the args file reasonably wrote a list, and
// `.split` on it crashed the run before any agent started (2026-10-29).
const rawAreas = (args && args.areas) || ''
const areas = (Array.isArray(rawAreas) ? rawAreas : String(rawAreas).split(','))
  .map((a) => String(a).trim())
  .filter(Boolean)

if (!feature) {
  return {
    ok: false,
    error: 'No feature described. Pass one, for example: {"feature": "add rate limiting to the public API"}',
  }
}

// 5.2.0: one plan for several repositories (lib/repos.js). `args.repos` are the other repositories the user named, each
// with its folder as seen from the main one, which is the folder of this session. With none, every prompt here is the
// text it was before.
const PLAN_REPOS = (Array.isArray(args && args.repos) ? args.repos : []).filter((x) => x && typeof x.name === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(x.name) && typeof x.place === 'string' && x.place.trim())
const REPOS_NOTE = PLAN_REPOS.length
  ? `\n\nThis change is in more than one repository. This folder is the main one. The others: ${PLAN_REPOS.map((x) => `"${x.name}" in the folder ${x.place}`).join('; ')}. Read there too where your slice reaches, and say which repository each thing you report is in.`
  : ''
const REPOS_SHAPE = PLAN_REPOS.length
  ? `\n- **Repositories** -- this plan is for more than one repository, and it lives in this one, the main one. In the front matter write the line \`repos: ${PLAN_REPOS.map((x) => `${x.name}=${x.place}`).join(', ')}\`, and for each of those repositories its own commands: \`test_command@<name>\` (its real full verification command, required), \`test_related_command@<name>\` (when its runner supports it) and \`setup@<name>\` (when a fresh checkout of that repository cannot run its test command: one shell command line that is run in that repository, under the same rules as setup). In the Cards section a path in another repository carries its name and a colon in front: \`${PLAN_REPOS[0].name}:src/lib/**\`; a path with no name is in the main repository. A card may have paths in more than one repository when one change needs both sides to be right together; otherwise give each repository its own card.`
  : ''

// @shared selection
// @shared lane-helpers

// The workflow cannot read files, so experts.js sends the shared rules (experts/protocol.md) with
// the skills, under `_protocol`, and they are pasted into each expert's prompt. Telling an expert
// to open a file did not get it opened, which is why skills are pasted too.
const protocolText = args && args.skills && typeof args.skills === 'object' && typeof args.skills._protocol === 'string' ? args.skills._protocol.trim() : ''
// @shared read-first

// Skills at the plan stage. No code can see the draft (it exists only in this script), so the
// selection call is also asked which skills the draft needs, from a list experts.js built:
// args.skills is { <expert>: [{ name, headline, text }] } from `experts.js skills --stage plan`.
// The answer can only pick from that list; the chosen text is pasted into the expert's prompt.
const offeredSkills = (() => {
  const raw = args && args.skills && typeof args.skills === 'object' && !Array.isArray(args.skills) ? args.skills : {}
  const out = {}
  for (const [expert, list] of Object.entries(raw)) {
    if (expert.startsWith('_')) continue
    const ok = (Array.isArray(list) ? list : []).filter((x) => x && typeof x.name === 'string' && typeof x.headline === 'string' && typeof x.text === 'string' && x.text.trim() !== '')
    if (ok.length > 0) out[expert] = ok
  }
  return out
})()
const SKILL_CHOICE = {
  type: 'array',
  items: {
    type: 'object',
    required: ['expert', 'name', 'why'],
    properties: { expert: { type: 'string' }, name: { type: 'string' }, why: { type: 'string', description: 'One sentence tying this skill to something in the draft' } },
  },
}
const describeSkills = (experts) =>
  experts
    .filter((n) => offeredSkills[n])
    .map((n) => offeredSkills[n].map((x) => `- expert ${n}, skill ${x.name}: ${x.headline}`).join('\n'))
    .join('\n')

const QUESTION = {
  type: 'object',
  required: ['question', 'class', 'decision'],
  properties: {
    question: { type: 'string' },
    class: { type: 'string', description: CLASS_TEXT },
    decision: { type: 'string', description: 'For a small question: what you decided. For a big one: what you recommend' },
  },
}

const PLAN_INPUT = {
  type: 'object',
  required: ['summary', 'constraints', 'risks', 'questions'],
  properties: {
    summary: { type: 'string', description: 'Two sentences at most: what this domain needs from the plan' },
    constraints: { type: 'array', items: { type: 'string' }, description: 'Requirements the implementation must meet, each one checkable by someone who is not you. At most four' },
    risks: { type: 'array', items: { type: 'string' }, description: 'What goes wrong if the plan is built as written. At most four' },
    questions: { type: 'array', items: QUESTION, description: 'Each open decision, with its class. Empty when there are none' },
  },
}

const SLICE = {
  type: 'object',
  required: ['slice', 'patterns', 'reusable', 'constraints', 'notCovered'],
  properties: {
    slice: { type: 'string', description: 'What you actually read' },
    patterns: {
      type: 'array',
      items: { type: 'string' },
      description: 'Conventions in use that this feature would have to follow, with paths',
    },
    reusable: {
      type: 'array',
      items: { type: 'string' },
      description: 'Existing utilities that would otherwise be rewritten. Path and signature',
    },
    constraints: {
      type: 'array',
      items: { type: 'string' },
      description: 'Non-obvious things that would break, and why',
    },
    wouldLiveAt: { type: 'string', description: 'Where this feature naturally belongs, and the alternative rejected' },
    notCovered: { type: 'string', description: 'What your slice did NOT cover, so the gap is visible' },
  },
}

const PLAN = {
  type: 'object',
  required: ['planMarkdown', 'openQuestions', 'deviations'],
  properties: {
    planMarkdown: { type: 'string', description: 'The complete plan document, ready to write to PLAN-<feature>.md' },
    openQuestions: { type: 'array', items: QUESTION, description: 'Each open decision, with its class. Empty when there are none' },
    deviations: {
      type: 'array',
      description: 'Every place the plan departs from an existing pattern. Empty is the expected answer',
      items: {
        type: 'object',
        required: ['current', 'proposed', 'prosCons'],
        properties: {
          current: { type: 'string' },
          proposed: { type: 'string' },
          prosCons: { type: 'string' },
        },
      },
    },
  },
}

phase('Explore')

// Three fixed readers plus one per named area. The fixed three are the sources
// the workflow skill already says to read before planning: the code, the
// project's own docs, and its accumulated memory.
const readers = [
  {
    label: 'code',
    prompt: `Read the parts of this codebase that a change described as "${feature}" would touch. Start by locating them -- do not assume a layout.`,
  },
  {
    label: 'project-docs',
    prompt: `Read this project's own documentation: PRD.md, CLAUDE.md, ROADMAP.md, progress.md, and any README, if they exist. Report what they say that constrains "${feature}" -- stated conventions, architecture decisions, and especially the "## Gotchas" section, which records mistakes earlier sessions learned not to repeat. If a document does not exist, say so rather than inferring its content.`,
  },
  {
    label: 'memory',
    prompt: `Read memory.md if it exists, then read every memory/<topic>.md whose "Read when" cue plausibly matches "${feature}". Those topicals carry the rationale behind existing decisions -- often the direct answer to "why is it done this way". If there is no memory.md, say so; that is a finding in itself.`,
  },
  ...areas.map((area) => ({
    label: area,
    prompt: `Read ${area} and report what it constrains for a change described as "${feature}".`,
  })),
  ...PLAN_REPOS.map((x) => ({
    label: `repo:${x.name}`,
    prompt: `Read the repository "${x.name}" in the folder ${x.place}: its own documentation (README, AGENTS.md, CLAUDE.md), how its tests are run, and the code that a change described as "${feature}" touches there. Report what it constrains, and the exact command that runs its full test suite.`,
  })),
]

const slices = await parallel(
  readers.map((r) => () =>
    asReader(
      `${r.prompt}${REPOS_NOTE}

Report what someone about to build this would need to know: the patterns they must follow, the utilities that already exist so they are not rewritten, and the constraints that are not obvious from reading the code once.

Do not summarise the code. Do not review its quality. Say plainly what your slice did not cover.`,
      { agentType: agentName('uw-explorer'), label: r.label, phase: 'Explore', schema: SLICE }
    )
  )
)

const failed = readers.filter((_, i) => !slices[i]).map((r) => r.label)
if (failed.length === readers.length) {
  return {
    ok: false,
    error: 'Every reader failed, so nothing was explored. This is NOT an empty codebase.',
    failedReaders: failed,
    hint: 'Check /workflows. If uw-explorer is missing, agent definitions load with a delay after being added.',
  }
}

// 5.2.0: the cards are part of the plan the user confirms. They were added after the confirmation, by hand, and a plan
// reached the unattended run with none: the run refused, the cards were added, and the plan needed a second confirmation.
// `args.cards` (the Full tier) makes the section required; without it the section is written when the work has parts.
const WANT_CARDS = Boolean(args && args.cards)
const CARDS_SHAPE = `- **Cards** -- ${WANT_CARDS ? 'required' : 'only when the work has more than one part that can be built and proved by its own tests; leave the section out for a small change'}. A section headed exactly \`## Cards\`, the parts of the work in build order, one list item for each card and nothing else in the section, in exactly this form:

  - <name>: <what the card does, one line>
    paths: <the globs the card may change, comma-separated, relative to the project root>
    depends: <the names of the cards that must be committed first; leave the line out when there are none>

  A name is short, with letters, digits, dot, dash and underscore only (\`1\`, \`2a\`, \`harness\`). Every file the plan changes is under the paths of one card. A card is small enough for one build and big enough to be proved by its own tests. Every card changes code or content that a test of its own can prove: a step that only checks, measures or reports (a pre-flight check, a note in a progress file) is not a card, because the run stops a card whose tests cannot fail first. Put such a step in the plan's text as a thing to do before or after the build. Put the detail of a card in the plan's other sections, not here.`

// The needs, the situation and the map (PLAN-needs-driven-flow.md). The model reads the request and decides the situation,
// as the type of work is decided: no word list on the request picks it. Code checks the sections (experts/cards.js).
const NEEDS_SHAPE = `- **Needs** -- a section headed exactly \`## Needs\`, before \`## Cards\`: one list item for each thing a user can observe when the work is done, in exactly this form (the tasks are the cards that deliver it, the verify card is the card that proves it on the real pieces):

  - N1: <one thing the user can observe>
    tasks: <card names, comma-separated>
    verify: <the name of one verify card>

  Every need has at least one task and a verify card. Every task delivers at least one need. A verify card is an ordinary card in \`## Cards\`, named for its proof (\`v1\`), that depends on its tasks and may have no paths of its own.
- **Situation** -- a section headed exactly \`## Situation\`: one word, then one line of reason. Choose it by reading the request. \`new\`: a new feature; its first card is a harness (a fake of each external service and a temporary store, with its own unit tests, green). \`change\`: a change to existing code; list the existing tests that cover the touched behaviour and mark each keep, extend or change, and changing one needs a plan line. \`bugfix\`: a bug report that describes a symptom of existing behaviour is never planned as a feature because it is called a bug. Diagnose first: does the symptom happen, where, and why. Write the diagnosis in the plan, naming the symptom text a failing reproduction test must show. The one test of a bugfix is that reproduction.`

/** The cards of a plan's \`## Cards\` section, read as experts/cards.js reads them: name, title and paths. */
function readCards(md) {
  const all = String(md || '').split(/\r?\n/)
  const at = all.findIndex((l) => /^#{1,6}\s+cards\s*#*\s*$/i.test(l))
  if (at === -1) return []
  const out = []
  let cur = null
  for (let i = at + 1; i < all.length && !/^#{1,6}\s/.test(all[i]); i++) {
    const item = /^[-*]\s+([A-Za-z0-9][A-Za-z0-9._-]*):(?:\s+(.*))?$/.exec(all[i])
    if (item) {
      cur = { name: item[1], title: (item[2] || '').trim(), paths: [] }
      out.push(cur)
      continue
    }
    const paths = cur && /^[ \t]+paths:\s*(.*)$/i.exec(all[i])
    if (paths) cur.paths.push(...paths[1].split(',').map((s) => s.trim()).filter(Boolean))
  }
  return out
}

const found = slices.filter(Boolean)
log(`${found.length}/${readers.length} slices read; synthesising`)

phase('Synthesise')

const plan = await agent(
  `Write a plan for: ${feature}

Here is what independent readers found across the codebase, its documentation, and its accumulated memory:

${JSON.stringify(found, null, 2)}
${failed.length ? `\nNOTE: these readers failed and their ground is uncovered: ${failed.join(', ')}. Say so in the plan, under its feature description.` : ''}

Produce the complete plan document as markdown, following this shape:

- YAML front matter: phase, plan_confirmed (false), tests_confirmed (false), test_related_command matters: without it every card and every fix would have to run the whole suite or name its tests by hand, so give it whenever the runner can run chosen files or tests; setup (one shell command line that makes a FRESH checkout of this repository able to run the test command, because the unattended run may build in a new worktree, which gets none of the files git ignores: installing the locked dependencies, building or providing a tool the tests need. Take it from the CI workflow or the setup docs the readers found. It runs again on every resume, so it must be safe to repeat, and it must change no file that git does not ignore. Leave it empty when a fresh checkout passes as it is, and return a question in openQuestions when you cannot tell), test_command (the project's real full verification command if the readers found one, otherwise empty), test_related_command (the same runner narrowed to the changed code, with {files} for the changed files or {tests} for the test files that use them, when the runner supports it: for example \`npx vitest related --run {files}\`, \`npx jest --findRelatedTests {files}\`, \`pytest {tests}\`, \`node --test {tests}\`; otherwise empty, and every run is the full suite), full_suite_paths (empty unless the readers found shared code whose change should always run the full suite: comma-separated globs), volatile_paths (empty unless the readers found tracked files that tests or the running app rewrite on every run, such as a test-timing file or a local database: comma-separated globs)
- Feature description and goal
- Goal / success criteria, in verifiable terms, each a list item that begins with its id: \`- G1. ...\`, \`- G2. ...\` (the tests cite these ids)
- Files explored, as a table of path and why it matters
- **Existing-design review** -- the patterns, utilities, and conventions this touches, drawn from what the readers actually found. Prefer reuse and say what will be reused.
- **Deviation justification** -- every place you propose departing from an existing pattern, with the current pattern, the alternative, and pros and cons for both. If there are none, write "None -- reuses existing patterns." Do not manufacture a deviation to look thorough; do not hide one to look tidy.
- Open questions: return them in openQuestions, each with its class, and write no "Open questions" or "Decided by the agent" section yourself: the script writes both from your answer. ${HOLD_WORDS[2]}
${NEEDS_SHAPE}
${CARDS_SHAPE}${REPOS_SHAPE}

Two rules on content. Anchor every claim about the codebase in something a reader actually reported -- do not assert structure nobody observed. And leave the Tests section out entirely; it is written and confirmed separately, after this plan is.

If the work is split into cards and a check needs the running system (a browser capture, an integration or end-to-end harness, a load run), that harness is the first card, and later cards are built and verified against it: built last, it finds defects the earlier cards already committed.`,
  { agentType: agentName('uw-explorer'), label: 'synthesise', phase: 'Synthesise', schema: PLAN }
)

if (!plan || typeof plan.planMarkdown !== 'string') {
  return { ok: false, error: 'Synthesis failed after the readers succeeded. Rerun, or inspect the journal.' }
}

// Domain experts. The question "which of these apply to this plan" is put to a model with the
// list in front of it; the answer is merged by code. Each selected expert that takes part in
// planning then reads the draft and adds what its domain requires. The input is rendered into
// the plan by this script, not by a model, so it appears under the expert's name exactly as
// the expert gave it, and a failed consult is visible as a failed consult.
const available = (args && args.available) || []
const currentExperts = asList(args && args.experts)
let planMarkdown = plan.planMarkdown

// Rule 3: the structure check runs before the plan is shown, and the agent repairs what it finds. A plan with no needs
// and no cards has nothing for a run to build, so there is nothing to check.
const hasParts = (md) => parseCards(md).length > 0 || parseNeeds(md).needs.length > 0
const structureReasons = (md) => (hasParts(md) ? checkMap(md).reasons : [])
const MAX_REPAIRS = 2
let structure = structureReasons(planMarkdown)
let repairs = 0
while (structure.length > 0 && repairs < MAX_REPAIRS) {
  repairs += 1
  const fixed = await agent(
    `Repair the structure of this plan. ${HOLD_WORDS[3]} Change only what these reasons name, and keep every card and need that is part of the work. Return the whole plan.

THE REASONS
${structure.map((r) => `- ${r}`).join('\n')}

THE PLAN
${planMarkdown}

The two sections must have this form.
${NEEDS_SHAPE}
${CARDS_SHAPE}`,
    { agentType: agentName('uw-explorer'), label: repairs === 1 ? 'repair-plan' : `repair-plan-${repairs}`, phase: 'Synthesise', schema: { type: 'object', required: ['planMarkdown'], properties: { planMarkdown: { type: 'string' } } } }
  )
  // A repair that drops every card and need would pass the check and repair nothing.
  if (!fixed || typeof fixed.planMarkdown !== 'string' || !hasParts(fixed.planMarkdown)) continue
  planMarkdown = fixed.planMarkdown
  structure = structureReasons(planMarkdown)
}
if (structure.length > 0) {
  return {
    ok: false,
    needs: 'map',
    reasons: structure,
    error: `The plan fails the structure check after ${repairs} repair(s), so it is not shown as ready: ${structure.join('; ')}`,
    planMarkdown,
  }
}

// Rule 2: only a big question goes to the user. The others are decided by the agent and listed in the plan.
const oneLine = (value) => String(value).replace(/\s*[\r\n]+\s*/g, ' ').trim()
const openQuestions = []
const decidedQuestions = []
/** Sorts one question into the two lists. True when it goes to the user. */
const sortQuestion = (q, from) => {
  const text = `${from}${oneLine(q && typeof q.question === 'string' && q.question.trim() ? q.question : typeof q === 'string' ? q : JSON.stringify(q))}`
  const small = isSmall(q, 'class')
  if (small) decidedQuestions.push({ question: text, decision: oneLine(q.decision) })
  else openQuestions.push(text)
  return !small
}
const listOf = (value) => (Array.isArray(value) ? value : value ? [value] : [])
for (const q of listOf(plan.openQuestions)) sortQuestion(q, '')

let expertLane

if (!args || args.available === undefined || args.available === null) {
  expertLane = { stage: 'plan', skipped: 'args.available was not passed, so domain experts were not considered. Run "node experts/experts.js list" and pass it.' }
} else if (!wellFormedAvailable(available)) {
  expertLane = { stage: 'plan', skipped: 'args.available is not the output of experts/experts.js list, so domain experts were not considered.' }
} else if (available.length > 0 && !args.expertsDir) {
  expertLane = { stage: 'plan', skipped: 'args.expertsDir was not passed, so experts could not be pointed at their references.' }
} else if (available.length > 0 && (!args.skills || typeof args.skills !== 'object' || Array.isArray(args.skills))) {
  expertLane = { stage: 'plan', skipped: 'args.skills was not passed, so the experts would have run without their skills. Run "node experts/experts.js skills --stage plan" and pass its JSON unchanged.' }
} else if (available.length === 0) {
  expertLane = { stage: 'plan', available: [], selected: currentExperts, ran: [], failed: [], added: [] }
} else {
  phase('Experts')
  const skillsOnOffer = Object.keys(offeredSkills).length > 0
  const ask = await agent(
    `Decide which domain experts should contribute to this plan before it is confirmed.

THE REQUEST
${feature}

THE DRAFT PLAN
${planMarkdown}

Available experts (the only names you may answer with):
${describeExperts(available)}

Name every available expert whose domain this work touches, each with one sentence tying it to something in the request or the plan. When you are unsure whether one applies, include it: a consult costs a few minutes, and a missing one is discovered at review, after the code exists. If none apply, return an empty list.${
      skillsOnOffer
        ? `

Some experts can also be given skills: short references pasted into the expert's prompt. For every expert you name or that is already selected (${currentExperts.join(', ') || 'none yet'}), name each skill below that this draft needs, with one sentence tying it to the draft. When unsure, include it: a skill costs a few thousand tokens, a missing one leaves the expert without the check it holds. Name none if none apply.
${describeSkills(available.map((e) => e.name))}`
        : ''
    }`,
    {
      agentType: agentName('uw-explorer'),
      label: 'select-experts',
      phase: 'Experts',
      schema: skillsOnOffer ? { ...SELECTION, required: [...SELECTION.required, 'skills'], properties: { ...SELECTION.properties, skills: SKILL_CHOICE } } : SELECTION,
    }
  )
  if (!ask) {
    expertLane = { stage: 'plan', available: available.map((e) => e.name), selected: currentExperts, ran: [], failed: [], added: [], selectionFailed: true }
  } else {
    const merged = addOnly(currentExperts, ask.experts, available)
    const taking = takingPart(available, merged.experts, 'plan')
    // Only a skill on offer for that expert is applied; anything else is reported, never pasted.
    const chosenSkills = {}
    const ignoredSkills = []
    for (const c of Array.isArray(ask.skills) ? ask.skills : []) {
      const expert = String((c && c.expert) || '').trim()
      const name = String((c && c.name) || '').trim()
      const offer = (offeredSkills[expert] || []).find((x) => x.name === name)
      if (!offer || !taking.some((e) => e.name === expert)) ignoredSkills.push(`${expert}/${name}`)
      else if (!(chosenSkills[expert] || []).some((x) => x.name === name)) (chosenSkills[expert] = chosenSkills[expert] || []).push(offer)
    }
    const skillBlock = (name) => {
      const mine = chosenSkills[name] || []
      if (mine.length > 0) return `\n\nSKILLS for this plan (${mine.map((x) => x.name).join(', ')}), chosen for this draft. Read them before you answer. Do not open other skill files.\n\n${mine.map((x) => x.text).join('\n\n')}`
      return offeredSkills[name] ? '\n\nNo skill was chosen for this draft. Do not open skill files.' : ''
    }
    const results = await parallel(
      taking.map((e) => () =>
        agent(
          `You are the ${e.name} domain expert, giving input to a plan before it is confirmed. Stage: plan. ${readFirst(args.expertsDir, e.name, 'plan')}

THE REQUEST
${feature}

THE DRAFT PLAN
${planMarkdown}

Say what your domain requires of this plan that it does not yet say. Read the code the plan touches where you need to.${skillBlock(e.name)}`,
          { agentType: agentName(e.agent), label: `plan:${e.name}`, phase: 'Experts', schema: PLAN_INPUT }
        )
      )
    )
    const ran = []
    const failed = []
    const sections = []
    taking.forEach((e, i) => {
      const r = results[i]
      if (!r) {
        failed.push(e.name)
        sections.push(`### ${e.name}\n\nThe consult failed, so there is no input from this expert. Treat the plan as not reviewed for this domain.`)
        return
      }
      ran.push(e.name)
      const asked = []
      for (const q of listOf(r.questions)) if (sortQuestion(q, `[${e.name}] `)) asked.push(openQuestions[openQuestions.length - 1].slice(e.name.length + 3))
      const list = (title, items) => (items && items.length ? `**${title}**\n${items.map((x) => `- ${x}`).join('\n')}\n` : '')
      sections.push(`### ${e.name}\n\n${r.summary}\n\n${list('Constraints', r.constraints)}${list('Risks', r.risks)}${list('Questions for you', asked)}`.trimEnd())
    })
    if (sections.length > 0) planMarkdown = `${planMarkdown.trimEnd()}\n\n## Expert input\n\n${sections.join('\n\n')}\n`
    expertLane = {
      stage: 'plan',
      available: available.map((e) => e.name),
      selected: merged.experts,
      added: merged.added,
      ran,
      failed,
      reasons: ask.experts,
      skillsLoaded: Object.fromEntries(taking.map((e) => [e.name, (chosenSkills[e.name] || []).map((x) => x.name)])),
      ...(skillsOnOffer ? { skillReasons: (ask.skills || []).filter((c) => !ignoredSkills.includes(`${c.expert}/${c.name}`)) } : {}),
      ...(ignoredSkills.length ? { ignoredSkills } : {}),
      ...(merged.rejected.length ? { ignoredUnknown: merged.rejected } : {}),
    }
  }
}

/** `md` with these list items at the end of its `## <title>` section, which is added when there is none. */
function addToSection(md, title, items) {
  if (items.length === 0) return md
  const all = md.trimEnd().split('\n')
  const at = all.findIndex((l) => l.trim().toLowerCase() === `## ${title.toLowerCase()}`)
  if (at === -1) return `${all.join('\n')}\n\n## ${title}\n\n${items.join('\n')}\n`
  let end = at + 1
  while (end < all.length && !/^#{1,2}\s/.test(all[end])) end++
  while (end > at + 1 && all[end - 1].trim() === '') end--
  all.splice(end, 0, '', ...items)
  return `${all.join('\n')}\n`
}
planMarkdown = addToSection(planMarkdown, 'Open questions', openQuestions.map((q) => `- ${q}`))
planMarkdown = addToSection(planMarkdown, 'Decided by the agent', decidedQuestions.map((d) => `- ${d.question} -- ${d.decision}`))

// Rule 1: `tier: light` is what lets a plan go on with no confirmation, so code writes it, only when the light tier was
// asked for.
const LIGHT = Boolean(args && args.light)
planMarkdown = planMarkdown.replace(/^(﻿?---[ \t]*\r?\n)([\s\S]*?)(\r?\n---)/, (m, open, block, close) => {
  const kept = block.split(/\r?\n/).filter((l) => !/^tier[ \t]*:/.test(l))
  return `${open}${[...kept, ...(LIGHT ? ['tier: light'] : [])].join(open.endsWith('\r\n') ? '\r\n' : '\n')}${close}`
})

const cards = readCards(planMarkdown)
const noPaths = cards.filter((c) => c.paths.length === 0).map((c) => c.name)
// A path with a repository name the plan's header does not declare: the run refuses to start on it.
const declaredRepos = ((/^repos:\s*(.*)$/m.exec(String(planMarkdown).split(/\r?\n---\r?\n/)[0] || '') || [])[1] || '').replace(/^\[|\]$/g, '').split(',').map((s) => s.split('=')[0].trim()).filter(Boolean)
const undeclared = [...new Set(cards.flatMap((c) => c.paths.map((x) => (/^([A-Za-z0-9][A-Za-z0-9._-]*):(?![\\/])/.exec(x) || [])[1]).filter(Boolean)))].filter((n) => !declaredRepos.includes(n))
const cardsNote =
  undeclared.length > 0
    ? `Card paths name ${undeclared.length === 1 ? 'a repository' : 'repositories'} the plan's header does not declare: ${undeclared.join(', ')}. Add ${undeclared.length === 1 ? 'it' : 'them'} to the header line \`repos: <name>=<folder>\`, or correct the paths, before the user sees the plan.`
    : WANT_CARDS && cards.length === 0
    ? 'The plan has no ## Cards section, and this tier builds cards. Add them with `experts.js card-add` before the user sees the plan: the cards are part of what the user confirms.'
    : noPaths.length > 0
      ? `These cards have no paths line: ${noPaths.join(', ')}. Give each its paths in the plan file before the user sees the plan.`
      : ''

return {
  ok: true,
  feature,
  slicesRead: found.length,
  failedReaders: failed,
  deviations: plan.deviations,
  openQuestions,
  decidedQuestions,
  planMarkdown,
  expertLane,
  cards,
  ...(cardsNote ? { cardsNote } : {}),
  note:
    'Nothing was written. The expert input is already inside planMarkdown, so it is not returned a second time. Write the plan from the Workflow output file with `experts.js present`, and set plan_confirmed to true only after the user has accepted it.',
}
