'use strict';

// 5.2.0, from the sessions of 2026-11-16 to 2026-11-18.
// (1) The cards are part of the plan the user confirms: the plan phase asks for a `## Cards` section and
//     reports the cards it read, so a plan cannot reach the unattended run with none.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const { loadWorkflow } = require(path.join(__dirname, '..', 'security-expert', 'lib', 'run-workflow.js'));
const cardsLib = require(path.join(PLUGIN, 'experts', 'cards.js'));
const read = (...p) => fs.readFileSync(path.join(PLUGIN, ...p), 'utf8');

const WITH_CARDS = `---
phase: plan
---

# PLAN: x

## Cards

- harness: the end-to-end harness
  paths: test/e2e/**
- 2a: the route
  paths: src/route.js, src/route.test.js
  depends: harness

## Open questions

- none
`;
const NO_CARDS = '---\nphase: plan\n---\n\n# PLAN: x\n\n## Goal\n\nSmall.\n';

const runPlan = async (args, planMarkdown) => {
  const calls = [];
  const out = await loadWorkflow(path.join(PLUGIN, 'phases', 'plan.js'))({ feature: 'add a route', available: [], ...args }, (call) => {
    calls.push(call);
    if (call.label === 'synthesise') return { planMarkdown, openQuestions: [], deviations: [] };
    return { experts: [], skills: [], summary: 'read', findings: [] };
  });
  return { result: out.result || out, calls: out.calls || calls };
};

test('plan: the synthesis prompt asks for a Cards section in the form experts/cards.js reads', async () => {
  const { calls } = await runPlan({ cards: true }, WITH_CARDS);
  const p = calls.find((c) => c.label === 'synthesise').prompt;
  assert.match(p, /\*\*Cards\*\* -- required/);
  assert.match(p, /headed exactly `## Cards`/);
  assert.match(p, /^\s+paths: /m);
  assert.match(p, /^\s+depends: /m);
});

test('plan: with no cards argument the Cards section is asked for only when the work has parts', async () => {
  const { calls } = await runPlan({}, NO_CARDS);
  const p = calls.find((c) => c.label === 'synthesise').prompt;
  assert.match(p, /\*\*Cards\*\* -- only when the work has more than one part/);
});

test('plan: the result lists the cards of the plan, the same cards experts/cards.js reads', async () => {
  const { result } = await runPlan({ cards: true }, WITH_CARDS);
  assert.deepEqual(result.cards, [
    { name: 'harness', title: 'the end-to-end harness', paths: ['test/e2e/**'] },
    { name: '2a', title: 'the route', paths: ['src/route.js', 'src/route.test.js'] },
  ]);
  assert.deepEqual(result.cards.map((c) => c.name), cardsLib.parseCards(WITH_CARDS).map((c) => c.name));
  assert.equal(result.cardsNote, undefined);
});

test('plan: the Full tier with no Cards section in the plan says so, before the user sees the plan', async () => {
  const { result } = await runPlan({ cards: true }, NO_CARDS);
  assert.deepEqual(result.cards, []);
  assert.match(result.cardsNote, /no ## Cards section/);
  assert.match(result.cardsNote, /before the user sees the plan/);
});

test('plan: a small plan with no cards and no cards argument has no note', async () => {
  const { result } = await runPlan({}, NO_CARDS);
  assert.deepEqual(result.cards, []);
  assert.equal(result.cardsNote, undefined);
});

test('plan: a card with no paths line is named in the note', async () => {
  const { result } = await runPlan({ cards: true }, WITH_CARDS.replace('  paths: test/e2e/**\n', ''));
  assert.match(result.cardsNote, /no paths line: harness/);
});

test('the commands put the cards in the plan before the confirmation, not after it', () => {
  const run = read('phases', 'run.md');
  assert.match(run, /"cards": true/);
  assert.doesNotMatch(run, /Then split the plan into cards, in code/);
  assert.match(run, /cardsNote/);
  const plan = read('commands', 'plan.md');
  assert.match(plan, /"cards": true/);
  assert.match(plan, /cardsNote/);
  assert.match(read('commands', 'feature.md'), /"cards": true/);
});

// 5.7.3: a Light plan with a `## Cards` section goes to the unattended run (card light-run).
const ROOT = path.join(__dirname, '..', '..');
const feature = () => read('commands', 'feature.md');
const lightSection = () => {
  const t = feature();
  const from = t.indexOf('\n**Light**\n');
  const rest = t.slice(from + 10);
  return rest.slice(0, rest.search(/\n\*\*[^\n]+\*\*/));
};
const RUN = '${CLAUDE_PLUGIN_ROOT}/phases/run.md';

test('light-run: the Light list sends a plan with cards to run.md after tests.md and before build.md, and skips steps 3-4 there', () => {
  const s = lightSection();
  const iTests = s.indexOf('`tests.md`');
  const iRun = s.indexOf(RUN);
  const iBuild = s.indexOf('`build.md`');
  assert.ok(iTests >= 0 && iRun > iTests, 'run.md comes after tests.md');
  assert.ok(iBuild > iRun, 'build.md comes after the run.md instruction');
  const sentence = s.split(/(?<=\.)\s/).find((x) => x.includes(RUN) && x.includes('--plan'));
  assert.ok(sentence, 'one sentence holds run.md and --plan');
  assert.match(sentence, /## Cards/);
  assert.match(sentence, /Workflow tool/);
  assert.doesNotMatch(sentence, /\b(no|without|not)\s+(`?## Cards|the Workflow tool|a Workflow tool)/i);
  assert.match(sentence, /(skip|not run|instead|not go)[^.]*(3-4|`build\.md`)|(3-4|`build\.md`)[^.]*(skip|not run|instead|not)/i);
  const row = feature().split('\n').find((l) => l.startsWith('| **Light**'));
  assert.match(row, /run\.md|unattended run/);
});

test('light-run: the Light list still reaches build.md and experts.md for a plan with no cards or a host with no Workflow tool', () => {
  const s = lightSection();
  const iBuild = s.indexOf('`build.md`');
  const iExperts = s.indexOf('`experts.md`');
  assert.ok(iBuild >= 0 && iExperts > iBuild);
  const intro = s.slice(0, iBuild);
  const near = intro.slice(intro.lastIndexOf(RUN));
  assert.match(near, /(no|without)[^.]*Cards[^.]*(or|and)[^.]*Workflow tool|Workflow tool[^.]*(or|and)[^.]*(no|without)[^.]*Cards/);
});

test('light-run: the commit sentence names Light with cards on uw/run/<feature>, and the review line limits the experts check to no cards', () => {
  const t = feature();
  const commit = t.split('\n').find((l) => l.startsWith('Commit only if the user asks'));
  assert.match(commit, /Light[^.]*cards[^.]*`uw\/run\/<feature>`/);
  assert.match(commit, /never to the user's/);
  assert.match(commit, /experts check[^.]*(no|without)[^.]*cards|(no|without)[^.]*cards[^.]*experts check/i);
  const review = t.split('\n').find((l) => l.startsWith('- the review result'));
  assert.match(review, /Light[^)]*(no|without)[^)]*cards/i);
});

test('light-run: run.md opens with both the Full tier and a Light plan with cards', () => {
  const first = read('phases', 'run.md').split('\n').find((l) => l.startsWith('This is '));
  assert.match(first, /Full tier/);
  assert.match(first, /Light plan with cards/);
  assert.doesNotMatch(first, /^This is the Full tier of/);
});

test('light-run: the --plan entry no longer calls the run the Full tier alone, and the Full row has no "split into cards"', () => {
  const t = feature();
  const entry = t.split('\n').find((l) => l.startsWith('`$ARGUMENTS`'));
  assert.doesNotMatch(entry, /is the Full tier's unattended run/);
  assert.match(entry, /Light/);
  const full = t.split('\n').find((l) => l.startsWith('| **Full**'));
  assert.doesNotMatch(full, /split into cards/);
});

test('light-run: the Light route tells the user the commands that will run and that section 0 may ask once to switch mode, with no fallback', () => {
  const s = lightSection();
  assert.match(s, /test_command/);
  assert.match(s, /check_command/);
  assert.match(s, /section 0/);
  assert.match(s, /permission mode/);
  assert.match(s, /once/);
  assert.doesNotMatch(s, /fall back to steps 3-4|fall back to `build\.md`/i);
});

test('light-run: run.js whenToUse and HOW-TO-USE do not describe the run as reached from the Full tier only', () => {
  const js = fs.readFileSync(path.join(PLUGIN, 'phases', 'run.js'), 'utf8');
  const when = js.match(/whenToUse:\s*\n?\s*'([^']*)'/)[1];
  assert.match(when, /Light/);
  const how = fs.readFileSync(path.join(ROOT, 'HOW-TO-USE.md'), 'utf8').split('\n');
  assert.match(how[91], /Light/);
  assert.match(how[116], /Light/);
  assert.doesNotMatch(how[91], /except the Full tier's unattended run/);
});

test('light-run: the Full row still names security or infrastructure, and the confirmation sentence stays', () => {
  const t = feature();
  const full = t.split('\n').find((l) => l.startsWith('| **Full**'));
  assert.match(full, /security or infrastructure/);
  assert.ok(t.includes('Never write `tier: light` on a plan to get past a confirmation.'));
});


