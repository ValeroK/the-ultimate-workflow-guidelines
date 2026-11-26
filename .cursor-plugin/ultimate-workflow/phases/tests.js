export const meta = {
  name: 'tests',
  description: 'Draft a test plan, then have independent critics find what it would let through',
  whenToUse:
    'After the plan is confirmed, before any implementation. Returns a Tests section for review; writes nothing.',
  phases: [
    { title: 'Draft', detail: 'a first test plan from the confirmed plan' },
    { title: 'Experts', detail: 'selected domain experts add the cases their domain needs' },
    { title: 'Attack', detail: 'critics from four angles find what it would let pass' },
    { title: 'Merge', detail: 'fold the surviving criticism back in' },
  ],
}

// @shared agent-names

// Draft, attack, merge.
//
// The attack stage exists because the author of a test plan is the worst
// possible judge of it: they know what they meant, so a test that only checks
// what they meant looks complete to them. Four critics with clean contexts and
// one angle each ask the question the author cannot -- could an implementation
// pass all of this and still be wrong?
//
// Nothing here writes. The Tests section comes back for review, because
// "what would prove this is done" is the cheapest thing in the whole workflow
// to negotiate on paper and the most expensive to discover was wrong later.

const planFile = (args && args.plan) || ''
// A list or a comma-separated text (5.2.0): a list stopped the script before any agent ran.
const rawAngles = args && args.angles
const extraAngles = (Array.isArray(rawAngles) ? rawAngles.map(String) : String(rawAngles || '').split(','))
  .map((a) => a.trim())
  .filter(Boolean)

const CORE_ANGLES = ['coverage', 'edge-cases', 'oracle-quality', 'runnability']
const angles = [...CORE_ANGLES, ...extraAngles.filter((a) => !CORE_ANGLES.includes(a))]

// @shared selection
// @shared lane-helpers

const TESTS_INPUT = {
  type: 'object',
  required: ['summary', 'cases'],
  properties: {
    summary: { type: 'string', description: 'One or two sentences: what this domain needs the tests to prove' },
    cases: {
      type: 'array',
      description: 'Each is a test someone could write from this description alone. There is no limit on their number',
      items: {
        type: 'object',
        required: ['name', 'asserts', 'why'],
        properties: {
          name: { type: 'string' },
          asserts: { type: 'string', description: 'The input and the exact outcome the test must check' },
          why: { type: 'string', description: 'The failure in this domain it would catch' },
          proves: { type: 'string', description: 'The need, goal or plan line this case answers (N1, G2 or L<line number>). A case that cites nothing is dropped' },
          risk: { type: 'string', description: 'The risk this case covers. A case with no risk is dropped' },
        },
      },
    },
  },
}

// A gap only a human can decide. Code, not the agent, decides whether it stops the session: see STOP_KINDS.
const STOP_KINDS = ['dependency', 'schema', 'external-service', 'security', 'contradiction']
const DECISION_GAPS = {
  type: 'array',
  description: `Each thing the tests need that a human must decide. kind is one of ${STOP_KINDS.join(', ')} for a new dependency, a schema or migration, a new external service, security or permission settings, or a requirement that contradicts another; any other kind (a name, a style) does not stop the session`,
  items: { type: 'object', required: ['gap', 'kind'], properties: { gap: { type: 'string' }, kind: { type: 'string' } } },
}

const DRAFT = {
  type: 'object',
  required: ['testsMarkdown', 'testCommand'],
  properties: {
    testsMarkdown: { type: 'string', description: 'The Tests section as markdown' },
    testCommand: { type: 'string', description: "The project's real verification command" },
    expectedTestNames: {
      type: 'array',
      items: { type: 'string' },
      description: 'The specific test names this plan says must exist and pass',
    },
    decisionGaps: DECISION_GAPS,
  },
}

const CRITIQUE = {
  type: 'object',
  required: ['angleVerdict', 'gaps'],
  properties: {
    angleVerdict: { type: 'string', description: 'One sentence, INCLUDING when nothing was found' },
    gaps: {
      type: 'array',
      items: {
        type: 'object',
        required: ['gap', 'passingImplementation'],
        properties: {
          gap: { type: 'string', description: 'What the plan does not constrain' },
          passingImplementation: {
            type: 'string',
            description: 'A concrete wrong implementation that passes every listed test',
          },
          suggestedTest: { type: 'string', description: 'What a test closing it would assert' },
        },
      },
    },
  },
}

const MERGED = {
  type: 'object',
  required: ['testsMarkdown', 'testCommand', 'expectedTestNames', 'changesMade', 'gapsDeclined'],
  properties: {
    testsMarkdown: { type: 'string' },
    testCommand: { type: 'string' },
    expectedTestNames: { type: 'array', items: { type: 'string' } },
    decisionGaps: DECISION_GAPS,
    changesMade: { type: 'array', items: { type: 'string' } },
    gapsDeclined: {
      type: 'array',
      items: {
        type: 'object',
        required: ['gap', 'why'],
        properties: { gap: { type: 'string' }, why: { type: 'string' } },
      },
    },
  },
}

phase('Draft')

// The plan's size claims (4.8.0): the section states each size or count a test relies on as a
// `measure:` line, and `experts.js claims` measures them before the user confirms. This script has no
// file access, so it only reads the lines out of the final section and says which it cannot read; the
// rule is the one in lib/claims.js (a test holds the two equal).
// @shared measure-parser
function claimsOf(text) {
  const lines = parseMeasures(text).map((m) => ({ line: m.line, understood: m.understood }))
  return {
    lines,
    stop: lines.some((l) => !l.understood),
    command: `node "${(args && args.expertsDir) || '<plugin>/experts'}/experts.js" claims --plan <the file the section was written to>`,
    note: 'Run the command after the section is written and before the confirmation. When its `stop` is true, or `stop` here is true, ask the user before confirming: a line not understood is never shown as passing.',
  }
}

// The plan's cards, read from the plan by experts.js `script` (5.2.0). The unattended run builds each card against its own
// section of the Tests, found by a heading that starts with the card's name. A test plan written by test file, with
// the card only named in the text, parked every card of a seven-card plan as "missing input".
const CARDS = (Array.isArray(args && args.cards) ? args.cards : []).filter((c) => c && typeof c.name === 'string' && c.name.trim())
const cardHeading = (c) => `### ${c.name}: ${c.title || c.name}`
const CARD_RULE =
  CARDS.length > 1
    ? `\n\nThe plan has ${CARDS.length} cards, and each card is built and tested on its own against its own part of this section. Write one subsection for each card, in this order, with exactly this heading line, and put every test of that card under it:\n${CARDS.map(cardHeading).join('\n')}\nWhat belongs to no single card (the verification command, constraints, what done means) goes before the first of them. A test that several cards need goes under the first card that needs it. A card with no test of its own still gets its heading, with one line that says why.`
    : ''
const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** The cards with no heading of their own in the markdown: the same rule the run's context pack uses. */
const missingCardSections = (md) => (CARDS.length > 1 ? CARDS.filter((c) => !new RegExp(`^#{2,6}\\s+(?:card\\s+)?${escapeRe(c.name)}(?![A-Za-z0-9])`, 'im').test(String(md || ''))).map((c) => c.name) : [])
const cardNote = (md) => {
  const missing = missingCardSections(md)
  return missing.length > 0 ? { missingCardSections: missing, cardSectionsNote: `No heading for ${missing.join(', ')}: the unattended run finds a card's tests by a heading that starts with the card's name, and parks a card without one. Add the headings (move the text, do not rewrite it) before the user confirms.` } : {}
}

// The plan's needs and situation decide what the tests are (PLAN-needs-driven-flow.md). `experts.js tests-check` reads the
// result: a test with no `proves:` line is refused, and a need or goal with no test is refused.
const NEEDS_RULE = `

In a card's part of the section, ONLY a test or an expert case is a list item: the check reads every list item there as a test. Write a rule, a contract or a note the card must meet as a plain paragraph. Write unit tests only here: the integration or end-to-end test of a need is written in its verify card, on the real pieces, after its tasks. Write each test as a list item with the lines \`proves: <N1, G2 or L<line number of the plan>>\` (the need, goal or plan line it proves) and, for a test in a verify card, \`file: <its test file>\`. A test that proves nothing in the plan is removed, so add the need to the plan instead. Each need has a unit test and a verify test, and each goal of the plan is cited by a test. Put the expert cases of a card under a subheading named "Expert cases", each with \`proves:\` and \`risk:\` lines; there is no limit on their number.

Read the plan's \`## Situation\`. new: the harness task is green before any verify test, and tests of new behaviour must fail first. change: first list the existing tests that cover the touched behaviour, and mark each keep, extend or change; changing one needs a plan line. Write unit tests for new behaviour only and reuse the existing harness; a test that passes before the code exists is marked \`pinned\`, and a plan line names it. bugfix: write one failing reproduction test and little else; its failure text must contain the symptom named in the plan's diagnosis.

Return in \`decisionGaps\` each thing a human must decide before these tests can be written (a new dependency, a schema or migration, a new external service, security or permission settings, a requirement that contradicts another), and nothing else: an empty list when there is none.`

const locate = planFile
  ? `Read ${planFile}.`
  : 'Find the active PLAN-*.md in this repository -- the most recently modified one if there are several -- and read it.'

const draft = await agent(
  `${locate}

Write the Tests section for it: what to test, how, and what counts as done.

Ground every test in a stated goal or success criterion from the plan. A criterion in the plan with nothing testing it is the specific failure this section exists to prevent.

Also determine the project's real verification command by looking at how tests are actually run here -- CI config, scripts, existing test files -- not by guessing a convention.

Name the specific tests that must exist and pass. That turns "is this done" from a judgement into something anyone can check.

For each size or count a test relies on (a byte budget, a file that must stay under a limit), also write one list line in the section, exactly in this form, so code can measure it before the tests are confirmed: \`- measure: bytes <glob> <= <number>\` (the glob is relative to the project root; \`*\` stays in one folder, \`**\` crosses folders).

If the plan splits the work into cards, put the cases that need the running system (a browser capture, an integration or end-to-end harness) in the first card's harness and list them before the source-level checks, so every later card is verified against them.${NEEDS_RULE}${CARD_RULE}`,
  { agentType: agentName('uw-critic'), label: 'draft', phase: 'Draft', schema: DRAFT }
)

if (!draft) {
  return {
    ok: false,
    error: 'The draft failed, so there is no test plan. This is NOT an empty result.',
    hint: 'Check /workflows. If uw-critic is missing, agent definitions load with a delay after being added.',
  }
}

log(`Draft written (${draft.expectedTestNames ? draft.expectedTestNames.length : 0} named tests); attacking from ${angles.length} angles`)

// Domain experts that take part in testing add the cases their domain needs. They are the
// experts the plan selected (args.experts); no question is asked here, because selection
// already happened. Their cases are appended by this script under their names, after the
// critics have attacked the draft, so a critic never sees them and cannot be anchored by them.
const availableExperts = (args && args.available) || []
const selectedExperts = asList(args && args.experts)
let expertLane
let expertCases = ''
if (!args || args.available === undefined || args.available === null) {
  expertLane = { stage: 'tests', skipped: 'args.available was not passed, so domain experts were not considered. Run "node experts/experts.js list" and pass it.' }
} else if (!wellFormedAvailable(availableExperts)) {
  expertLane = { stage: 'tests', skipped: 'args.available is not the output of experts/experts.js list, so domain experts were not considered.' }
} else if (availableExperts.length > 0 && selectedExperts.length > 0 && !args.expertsDir) {
  expertLane = { stage: 'tests', skipped: 'args.expertsDir was not passed, so experts could not be pointed at their references.' }
} else if (availableExperts.length > 0 && selectedExperts.length > 0 && (!args.skills || typeof args.skills !== 'object' || Array.isArray(args.skills))) {
  expertLane = { stage: 'tests', skipped: 'args.skills was not passed, so the experts would have run without their skills. Run "node experts/experts.js skills --stage tests --plan <plan file>" and pass its JSON unchanged.' }
} else {
  // An expert whose agent file says `always: [tests]` joins here whether or not the plan selected
  // it: every test plan is about tests. It is added to the selection, so the record says it ran.
  const forced = availableExperts.filter((e) => Array.isArray(e.always) && e.always.includes('tests') && !selectedExperts.includes(e.name)).map((e) => e.name)
  const selectedHere = [...selectedExperts, ...forced]
  const taking = takingPart(availableExperts, selectedHere, 'tests')
  // The workflow cannot read files, so experts.js sends the shared rules (experts/protocol.md) with
  // the skills, under `_protocol`, and they are pasted into each expert's prompt. Telling an expert
  // to open a file did not get it opened, which is why skills are pasted too.
  const protocolText = args && args.skills && typeof args.skills === 'object' && typeof args.skills._protocol === 'string' ? args.skills._protocol.trim() : ''
  // @shared read-first
  // Skills were chosen in code from the plan (`experts.js skills --stage tests --plan`) and arrive
  // as { <expert>: { skills: [{ name, text }], dropped } }; the text is pasted into the prompt.
  const skillsFor = (name) => {
    const entry = args.skills && typeof args.skills === 'object' ? args.skills[name] : null
    return (entry && Array.isArray(entry.skills) ? entry.skills : []).filter((x) => x && typeof x.name === 'string' && typeof x.text === 'string' && x.text.trim() !== '')
  }
  const skillBlock = (name) => {
    const mine = skillsFor(name)
    return mine.length === 0
      ? ''
      : `\n\nSKILLS for this plan (${mine.map((x) => x.name).join(', ')}), chosen by the workflow from the plan. Read them before you add cases. Do not open other skill files.\n\n${mine.map((x) => x.text.trim()).join('\n\n')}`
  }
  if (taking.length > 0) phase('Experts')
  const results = await parallel(
    taking.map((e) => () =>
      agent(
        `You are the ${e.name} domain expert, adding the test cases your domain needs. Stage: tests. ${readFirst(args.expertsDir, e.name, 'tests')}

${planFile ? `The plan is at ${planFile}; read it, including its "Expert input" section where you stated what you required.` : 'Read the active PLAN-*.md, including its "Expert input" section where you stated what you required.'}

THE DRAFT TESTS
${draft.testsMarkdown}

Add only cases that the draft does not already cover and that your domain says must exist. Do not restate the draft. There is no limit on the number of cases, but each must answer a real need: give it a \`proves:\` line naming the need, goal or plan line it answers (N1, G2 or L<line number>) and a \`risk:\` line. A case that cites nothing, or names no risk, is dropped.${skillBlock(e.name)}`,
        { agentType: agentName(e.agent), label: `tests:${e.name}`, phase: 'Experts', schema: TESTS_INPUT }
      )
    )
  )
  const ran = []
  const failed = []
  const sections = []
  const casesAdded = {}
  taking.forEach((e, i) => {
    const r = results[i]
    if (!r) {
      failed.push(e.name)
      sections.push(`#### ${e.name}\n\nThe consult failed, so no cases from this expert. Treat the tests as not reviewed for this domain.`)
      return
    }
    ran.push(e.name)
    // The merge drops a case that cites nothing or names no risk (PLAN-needs-driven-flow.md, G12); there is no cap.
    const kept = (r.cases || []).filter((c) => String(c.proves || '').trim() !== '' && String(c.risk || '').trim() !== '')
    casesAdded[e.name] = kept.length
    const rows = kept.map((c) => `- **${c.name}**: ${c.asserts} (catches: ${c.why})\n  proves: ${c.proves.trim()}\n  risk: ${c.risk.trim()}`)
    sections.push(`#### ${e.name}\n\n${r.summary}${rows.length ? '\n\n' + rows.join('\n') : ''}`)
  })
  if (sections.length > 0) expertCases = `\n\n### Expert test cases\n\n${sections.join('\n\n')}\n`
  expertLane = {
    stage: 'tests',
    available: availableExperts.map((e) => e.name),
    selected: selectedHere,
    ran,
    failed,
    added: forced,
    casesAdded,
    skillsLoaded: Object.fromEntries(taking.map((e) => [e.name, skillsFor(e.name).map((x) => x.name)])),
  }
}

phase('Attack')

const critiques = await parallel(
  angles.map((angle) => () =>
    agent(
      `Attack this draft test plan from the ${angle} angle ONLY. Other critics have the other angles.

${draft.testsMarkdown}

${planFile ? `The plan it belongs to is at ${planFile}; read it for the goals these tests are meant to prove.` : 'Read the active PLAN-*.md for the goals these tests are meant to prove.'}

Your question is not whether these are good tests. It is: **could someone write an implementation that passes every one of them and is still wrong?** If you can describe that implementation, that is your finding.

Read the actual code the tests would run against. A gap that is real in the abstract but impossible in this codebase is not a gap.

You have no quota. Zero gaps is a correct answer, and common from an angle this change does not touch.`,
      { agentType: agentName('uw-critic'), label: angle, phase: 'Attack', schema: CRITIQUE }
    )
  )
)

const failedAngles = angles.filter((_, i) => !critiques[i])
const gaps = []
angles.forEach((angle, i) => {
  const c = critiques[i]
  if (!c) return
  ;(c.gaps || []).forEach((g) => gaps.push({ ...g, angle }))
})

const verdicts = angles
  .map((angle, i) => (critiques[i] ? { angle, verdict: critiques[i].angleVerdict } : null))
  .filter(Boolean)

if (failedAngles.length === angles.length) {
  return {
    ok: false,
    error: 'Every critic failed, so the draft was never attacked. Do not treat it as reviewed.',
    failedAngles,
    draft,
  }
}

// A session stops to ask only for a gap in a stop class; a gap of any other kind is shown and does not stop it.
const gapResult = (list) => {
  const decisionGaps = Array.isArray(list) ? list : []
  return { decisionGaps, askUser: decisionGaps.some((g) => g && STOP_KINDS.includes(g.kind)) }
}

if (gaps.length === 0) {
  return {
    ok: true,
    ...gapResult(draft.decisionGaps),
    testsMarkdown: draft.testsMarkdown + expertCases,
    claims: claimsOf(draft.testsMarkdown + expertCases),
    ...cardNote(draft.testsMarkdown),
    expertLane,
    testCommand: draft.testCommand,
    expectedTestNames: draft.expectedTestNames || [],
    angleVerdicts: verdicts,
    failedAngles,
    changesMade: [],
    gapsDeclined: [],
    note:
      failedAngles.length > 0
        ? `No gaps found, but ${failedAngles.join(' and ')} did not run -- the draft is only partly attacked.`
        : 'No gaps found. Every angle ran and could not construct a wrong implementation that passes.',
  }
}

log(`${gaps.length} gaps found; merging`)

phase('Merge')

const merged = await agent(
  `Revise this test plan to close the gaps that are worth closing.

DRAFT
${draft.testsMarkdown}

GAPS FOUND
${JSON.stringify(gaps, null, 2)}

For each gap, either close it -- by adding or strengthening a test, and say what you changed -- or decline it and say why. Declining is legitimate: a gap can be real but not worth a test, or already covered by another test the critic did not see, or describe an implementation nobody would write.

Do not simply append every suggested test. A test plan that grows to cover every hypothetical is one nobody runs and nobody maintains. Prefer strengthening a weak assertion over adding a new case: an existing test with a real oracle catches more than two tests with none.

Return the full revised Tests section, the verification command, and the specific test names that must exist and pass.${CARD_RULE ? `${CARD_RULE}\nKeep these headings as they are, and put a test you add under the card it belongs to.` : ''}`,
  { agentType: agentName('uw-critic'), label: 'merge', phase: 'Merge', schema: MERGED }
)

if (!merged) {
  return {
    ok: false,
    error: 'The merge failed after critics found gaps. The draft and gaps are returned unmerged.',
    draft,
    gaps,
  }
}

return {
  ok: true,
  ...gapResult(merged.decisionGaps || draft.decisionGaps),
  testsMarkdown: merged.testsMarkdown + expertCases,
  claims: claimsOf(merged.testsMarkdown + expertCases),
  ...cardNote(merged.testsMarkdown),
  expertLane,
  testCommand: merged.testCommand,
  expectedTestNames: merged.expectedTestNames,
  changesMade: merged.changesMade,
  gapsDeclined: merged.gapsDeclined,
  angleVerdicts: verdicts,
  failedAngles,
  note:
    'Nothing was written. Review this, append it to the plan file, and set tests_confirmed to true only after you have actually confirmed it.',
}
