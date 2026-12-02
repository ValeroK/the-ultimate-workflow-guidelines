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


