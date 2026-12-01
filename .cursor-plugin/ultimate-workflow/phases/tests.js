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
// A list or a comma-separated text: a list used to stop the script before any agent ran.
const rawAngles = args && args.angles
const extraAngles = (Array.isArray(rawAngles) ? rawAngles.map(String) : String(rawAngles || '').split(','))
  .map((a) => a.trim())
  .filter(Boolean)

const CORE_ANGLES = ['coverage', 'edge-cases', 'oracle-quality', 'runnability']
const angles = [...CORE_ANGLES, ...extraAngles.filter((a) => !CORE_ANGLES.includes(a))]

// @shared selection
// @shared lane-helpers
// @shared hold-words
// @shared small-question
// @shared plan-structure
// @shared tests-check

// The plan's cards, read from the plan by experts.js `script`. The unattended run builds each card against its own
// section of the Tests, found by a heading that starts with the card's name.
const CARDS = (Array.isArray(args && args.cards) ? args.cards : []).filter((c) => c && typeof c.name === 'string' && c.name.trim())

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
          ...(CARDS.length > 0 ? { card: { type: 'string', enum: CARDS.map((c) => c.name), description: 'The card of the plan whose tests this case belongs under. Leave it out when no single card owns it' } } : {}),
        },
      },
    },
  },
}

// Each question about the tests. Code, not the agent, decides which goes to the user: see isSmall (rule 2).
const DECISION_GAPS = {
  type: 'array',
  description: 'Each open question about what the tests need, with its kind. An empty list when there is none',
  items: { type: 'object', required: ['gap', 'kind', 'decision'], properties: { gap: { type: 'string' }, kind: { type: 'string', description: CLASS_TEXT }, decision: { type: 'string', description: 'For a small question: what you decided. For a big one: what you recommend' } } },
}

const DRAFT = {
  type: 'object',
  required: ['testsMarkdown', 'testCommand', 'decisionGaps'],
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
  required: ['testsMarkdown', 'testCommand', 'expectedTestNames', 'changesMade', 'gapsDeclined', 'decisionGaps'],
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

// The plan's needs and situation decide what the tests are. `experts.js tests-check` reads the
// result: a test with no `proves:` line is refused, and a need or goal with no test is refused.
const NEEDS_RULE = `

In a card's part of the section, ONLY a test or an expert case is a list item: the check reads every list item there as a test. Write a rule, a contract or a note the card must meet as a plain paragraph. Write unit tests only here: the integration or end-to-end test of a need is written in its verify card, on the real pieces, after its tasks. Write each test as a list item with the lines \`proves: <N1, G2 or L<line number of the plan>>\` (the need, goal or plan line it proves) and, for a test in a verify card, \`file: <its test file>\`. A test that proves nothing in the plan is removed, so add the need to the plan instead. Each need has a unit test and a verify test, and each goal of the plan is cited by a test.

Read the plan's \`## Situation\`. new: the harness task is green before any verify test, and tests of new behaviour must fail first. change: first list the existing tests that cover the touched behaviour, and mark each keep, extend or change; changing one needs a plan line. Write unit tests for new behaviour only and reuse the existing harness; a test that passes before the code exists is marked \`pinned\`, and a plan line names it. bugfix: write one failing reproduction test and little else; its failure text must contain the symptom named in the plan's diagnosis.

Return in \`decisionGaps\` each open question about these tests, each with its kind and your decision or recommendation: an empty list when there is none. ${HOLD_WORDS[4]} ${HOLD_WORDS[2]}`

const locate = planFile
  ? `Read ${planFile}.`
  : 'Find the active PLAN-*.md in this repository -- the most recently modified one if there are several -- and read it.'

const draft = await agent(
  `${locate}

Write the Tests section for it: what to test, how, and what counts as done.

Ground every test in a stated goal or success criterion from the plan. A criterion in the plan with nothing testing it is the specific failure this section exists to prevent.

Also determine the project's real verification command by looking at how tests are actually run here -- CI config, scripts, existing test files -- not by guessing a convention.

Name the specific tests that must exist and pass. That turns "is this done" from a judgement into something anyone can check.

${HOLD_WORDS[5]}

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
// already happened. Their cases are put in by this script under the card each names, and the critics
// never see them, so they cannot be anchored by them. The merge sees them, to dedupe the critics' gaps.
const availableExperts = (args && args.available) || []
const selectedExperts = asList(args && args.experts)
let expertLane
const expertParts = []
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
  // @shared protocol-text
  // @shared read-first
  // @shared skills-for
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

Add only cases that the draft does not already cover and that your domain says must exist. Do not restate the draft. There is no limit on the number of cases, but each must answer a real need: give it a \`proves:\` line naming the need, goal or plan line it answers (N1, G2 or L<line number>) and a \`risk:\` line. A case that cites nothing, or names no risk, is dropped.${CARDS.length > 0 ? `\n\nSet \`card\` on each case to the card whose tests it belongs under, and leave it out when no single card owns it. The cards: ${CARDS.map((c) => `${c.name} (${c.title || c.name})`).join('; ')}.` : ''}${skillBlock(e.name)}`,
        { agentType: agentName(e.agent), label: `tests:${e.name}`, phase: 'Experts', schema: TESTS_INPUT }
      )
    )
  )
  const ran = []
  const failed = []
  const casesAdded = {}
  taking.forEach((e, i) => {
    const r = results[i]
    if (!r) {
      failed.push(e.name)
      expertParts.push({ name: e.name, failed: true, cases: [] })
      return
    }
    ran.push(e.name)
    // The merge drops a case that cites nothing or names no risk; there is no cap.
    const kept = (r.cases || []).filter((c) => String(c.proves || '').trim() !== '' && String(c.risk || '').trim() !== '')
    casesAdded[e.name] = kept.length
    expertParts.push({
      name: e.name,
      summary: r.summary,
      cases: kept.map((c) => ({ card: CARDS.some((k) => k.name === c.card) ? c.card : '', name: c.name, asserts: c.asserts, row: `- **${c.name}**: ${c.asserts} (catches: ${c.why})\n  proves: ${c.proves.trim()}\n  risk: ${c.risk.trim()}` })),
    })
  })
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

// Each case goes under its card, in a subheading one level below the card's heading. A case with no card, or whose
// card has no heading in the text, and a consult that failed, go under the one global heading.
const putUnderCard = (md, card, block) => {
  const all = String(md).split('\n')
  const re = new RegExp(`^(#{2,6})\\s+(?:card\\s+)?${escapeRe(card)}(?![A-Za-z0-9])`, 'i')
  const at = all.findIndex((l) => re.test(l))
  if (at === -1) return null
  const level = re.exec(all[at])[1].length
  let end = all.length
  for (let i = at + 1; i < all.length; i++) {
    const m = /^(#{1,6})\s/.exec(all[i])
    if (m && m[1].length <= level) {
      end = i
      break
    }
  }
  while (end > at + 1 && all[end - 1].trim() === '') end--
  all.splice(end, 0, '', ...block(level).split('\n'))
  return all.join('\n')
}
const withExpertCases = (md) => {
  let text = String(md)
  const global = []
  for (const part of expertParts) {
    if (part.failed) {
      global.push(`#### ${part.name}\n\nThe consult failed, so no cases from this expert. Treat the tests as not reviewed for this domain.`)
      continue
    }
    const loose = []
    for (const card of [...new Set(part.cases.map((c) => c.card).filter(Boolean))]) {
      const rows = part.cases.filter((c) => c.card === card).map((c) => c.row)
      const next = putUnderCard(text, card, (level) => `${'#'.repeat(Math.min(level + 1, 6))} Expert cases (${part.name})\n\n${rows.join('\n')}`)
      if (next === null) loose.push(...part.cases.filter((c) => c.card === card))
      else text = next
    }
    loose.push(...part.cases.filter((c) => !c.card))
    if (loose.length > 0) global.push(`#### ${part.name}\n\n${part.summary}\n\n${loose.map((c) => c.row).join('\n')}`)
  }
  return global.length > 0 ? `${text}\n\n### Expert test cases\n\n${global.join('\n\n')}\n` : text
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

// Rules 2 and 4: only a big question goes to the user. A question of the draft stays one when the merge leaves it out.
// An answer with no list of questions is no pass: the result then has no list, and code cannot confirm from it.
const oneLine = (value) => String(value).replace(/\s*[\r\n]+\s*/g, ' ').replace(/^[-*]\s+/, '').trim()
const gapText = (g) => oneLine((g && typeof g.gap === 'string' && g.gap.trim() && g.gap) || (typeof g === 'string' ? g : JSON.stringify(g)))
const questionsOf = (answers, section) => {
  const missing = answers.some((a) => !Array.isArray(a.decisionGaps))
  const all = []
  const seen = new Set()
  for (const g of answers.flatMap((a) => (Array.isArray(a.decisionGaps) ? a.decisionGaps : []))) {
    const key = JSON.stringify(g)
    if (seen.has(key)) continue
    seen.add(key)
    all.push(g)
  }
  const openQuestions = [...new Set(all.filter((g) => !isSmall(g, 'kind')).map(gapText))]
  const decided = all.filter((g) => isSmall(g, 'kind') && !openQuestions.includes(gapText(g)))
  // Paragraphs, not list items: the tests check reads a list item of this section as a test.
  const listed = decided.length ? `\n\n### Decided by the agent\n\n${decided.map((g) => `Decided: ${gapText(g)} -- ${oneLine(g.decision)}`).join('\n\n')}\n` : ''
  return {
    testsMarkdown: section + listed,
    ...(missing ? { questionsMissing: true } : { decisionGaps: all }),
    openQuestions,
    askUser: missing || openQuestions.length > 0,
  }
}

// Rule 3: the tests check runs on the section before the user sees it, and an agent repairs what it finds, at most twice
// (as the plan's structure check does). It needs the plan's text; without it nothing is checked. A section that stays
// broken is returned with its reasons, and is not confirmed by code.
const MAX_REPAIRS = 2
const checkSection = (md) => (typeof (args && args.planText) === 'string' ? testsCheck(`${args.planText}\n\n${md}`, { readFile: null }) : null)
const settle = async (first) => {
  let section = first
  let check = checkSection(section)
  let repairs = 0
  while (check && !check.ok && repairs < MAX_REPAIRS) {
    repairs += 1
    const fixed = await agent(
      `Repair the Tests section of this plan. Change only what these reasons name: a test that cites no need or plan line gets the line it proves, or is removed when it proves nothing; keep every other test, every heading and every expert case. Return the whole section.

THE REASONS
${check.reasons.map((r) => `- ${r}`).join('\n')}

THE PLAN (without its Tests section)
${args.planText}

THE TESTS SECTION
${section}${NEEDS_RULE}${CARD_RULE}`,
      { agentType: agentName('uw-critic'), label: repairs === 1 ? 'repair-tests' : `repair-tests-${repairs}`, phase: 'Merge', schema: { type: 'object', required: ['testsMarkdown'], properties: { testsMarkdown: { type: 'string' } } } }
    )
    // A repair that returns nothing would pass the check and repair nothing.
    if (!fixed || typeof fixed.testsMarkdown !== 'string' || fixed.testsMarkdown.trim() === '') continue
    section = fixed.testsMarkdown
    check = checkSection(section)
  }
  return { section, ...(check ? { testsCheck: { ok: check.ok, counts: check.counts, reasons: check.reasons, repairs } } : {}) }
}
const brokenNote = (c) => (c && !c.ok ? { askUser: true } : {})

if (gaps.length === 0) {
  const done = await settle(withExpertCases(draft.testsMarkdown))
  return {
    ok: true,
    ...questionsOf([draft], done.section),
    ...(done.testsCheck ? { testsCheck: done.testsCheck, ...brokenNote(done.testsCheck) } : {}),
    ...cardNote(done.section),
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

const allCases = expertParts.flatMap((p) => p.cases)
const merged = await agent(
  `Revise this test plan to close the gaps that are worth closing.

DRAFT
${draft.testsMarkdown}

GAPS FOUND
${JSON.stringify(gaps, null, 2)}

For each gap, either close it -- by adding or strengthening a test, and say what you changed -- or decline it and say why. Declining is legitimate: a gap can be real but not worth a test, or already covered by another test the critic did not see, or describe an implementation nobody would write.

Do not simply append every suggested test. A test plan that grows to cover every hypothetical is one nobody runs and nobody maintains. Prefer strengthening a weak assertion over adding a new case: an existing test with a real oracle catches more than two tests with none.

${allCases.length > 0 ? `EXPERT CASES (the domain experts' cases, which code puts under their cards after your section: do not write them again. A gap that one of them already closes is declined, and you say which case closes it.)\n${allCases.map((c) => `- ${c.name}${c.card ? ` (card ${c.card})` : ''}: ${c.asserts}`).join('\n')}\n\n` : ''}Return the full revised Tests section, the verification command, the specific test names that must exist and pass, and in \`decisionGaps\` each question that is open after your revision, each with its kind and your decision or recommendation (an empty list when there is none).${NEEDS_RULE}${CARD_RULE ? `${CARD_RULE}\nKeep these headings as they are, and put a test you add under the card it belongs to.` : ''}`,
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

const done = await settle(withExpertCases(merged.testsMarkdown))

return {
  ok: true,
  ...questionsOf([draft, merged], done.section),
  ...(done.testsCheck ? { testsCheck: done.testsCheck, ...brokenNote(done.testsCheck) } : {}),
  ...cardNote(done.section),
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
