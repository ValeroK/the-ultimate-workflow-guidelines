'use strict';

// PLAN-needs-driven-flow.md, card 2: the plan and tests phases and the rules the model reads (goals G9 and G10, need N1).
// The phase scripts are driven with a fake agent: what these tests prove is the text each script sends to its agent and
// the text of the four files that state the diagnose-first rule. A code test cannot check how a model reads a rule.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { loadWorkflow } = require('../security-expert/lib/run-workflow.js');

const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const needsLib = require(path.join(PLUGIN, 'experts', 'needs.js'));
const experts = require(path.join(PLUGIN, 'experts', 'experts.js'));
const read = (rel) => fs.readFileSync(path.join(PLUGIN, rel), 'utf8');

const PLAN_TEXT = '---\nphase: plan\n---\n\n# PLAN: x\n\n## Cards\n\n- 1: the part\n  paths: src/**\n';

/** Runs the plan phase with a fake agent; returns the prompt sent to the synthesis agent. */
async function planPrompt(feature) {
  const out = await loadWorkflow(path.join(PLUGIN, 'phases', 'plan.js'))({ feature, available: [] }, (call) => {
    if (call.label === 'synthesise') return { planMarkdown: PLAN_TEXT, openQuestions: [], deviations: [] };
    return { slice: 's', patterns: [], reusable: [], constraints: [], notCovered: 'n' };
  });
  const call = out.calls.find((c) => c.label === 'synthesise');
  assert.ok(call, 'the synthesis agent was called');
  return call.prompt;
}

/** Runs the tests phase with a fake agent; returns the prompt sent to the drafter. */
async function draftPrompt() {
  const out = await loadWorkflow(path.join(PLUGIN, 'phases', 'tests.js'))({ plan: 'PLAN-x.md', available: [], skills: {} }, (call) => {
    if (call.label === 'draft') return { testsMarkdown: '## Tests\n', testCommand: 'node --test', expectedTestNames: [] };
    return { angleVerdict: 'none', gaps: [] };
  });
  const call = out.calls.find((c) => c.label === 'draft');
  assert.ok(call, 'the drafter was called');
  return call.prompt;
}

test('plan phase prompt carries the diagnose-first and situation rules', async () => {
  const bug = await planPrompt('fix the crash when an empty file is saved');
  const feat = await planPrompt('add a route for exports');
  // The section that defines the situation is asked for by name, with its three words and the first rule.
  const at = bug.indexOf('## Situation');
  assert.ok(at !== -1, 'the prompt asks for a ## Situation section');
  const section = bug.slice(at, at + 1500);
  assert.match(section, /\bnew\b[\s\S]*\bchange\b[\s\S]*\bbugfix\b/);
  assert.match(section, /Diagnose first/);
  assert.match(bug, /## Needs/);
  // The model decides the situation: no keyword on the report picks the rule. The two prompts differ only in the request.
  assert.doesNotMatch(bug, /keyword/i);
  assert.strictEqual(bug.split('fix the crash when an empty file is saved').join('F'), feat.split('add a route for exports').join('F'));
});

test('tests phase prompt asks for unit tests only with proves lines', async () => {
  const p = await draftPrompt();
  assert.match(p, /unit tests only/i);
  assert.match(p, /proves:/);
  assert.match(p, /existing test[^\n]*keep, extend or change/i);
  // A test result with no proves line is refused by tests-check, with the test named.
  const plan = `${PLAN_TEXT}
## Needs

- N1: the part works. tasks: 1. verify: v

## Situation

new: a feature

## Cards

- 1: the part
  paths: src/**
- v: the proof
  paths: evals/**

## Tests

### 1: the part

- the part works
  file: evals/a.test.js

### v: the proof

- the proof runs
  proves: N1
`;
  const r = needsLib.testsCheck(plan, { readFile: () => '', makeRegExp: () => /$^/ });
  assert.strictEqual(r.ok, false);
  assert.ok(r.reasons.includes('test "the part works" cites no need or plan line'), r.reasons.join('\n'));
});

test('feature.md, SessionStart reminder, SKILL.md and Cursor rule state diagnose-first', () => {
  const brief = require(path.join(PLUGIN, 'hooks', 'lib', 'gates.js')).sessionBrief({ stage: 'none', file: null, data: {} });
  const sources = {
    'feature.md': read('commands/feature.md'),
    'the SessionStart reminder': brief,
    'SKILL.md': read('skills/the-ultimate-workflow-guidelines/SKILL.md'),
    'the Cursor rule': read('rules/the-ultimate-workflow-guidelines.mdc'),
  };
  for (const [name, text] of Object.entries(sources)) {
    const flat = text.split(/\s+/).join(' ');
    const at = flat.search(/Diagnose first/);
    assert.ok(at !== -1, `${name} does not say "Diagnose first"`);
    for (const m of flat.matchAll(/Diagnose first/g)) {
      assert.doesNotMatch(flat.slice(Math.max(0, m.index - 24), m.index), /\b(?:do not|don't|never)\s*$/i, `${name} negates the rule`);
    }
  }
});

// --- the tests phase, G11 and G12 --------------------------------------------------------------------------------------

/** Runs the tests phase with a drafter that returns `draft`, and an expert (quality) whose agent returns `cases`. */
async function testsPhase({ draft = {}, cases = [], gaps = false } = {}) {
  const args = { plan: 'PLAN-x.md', available: experts.list(PLUGIN).experts, experts: [], expertsDir: path.join(PLUGIN, 'experts'), skills: {} };
  return loadWorkflow(path.join(PLUGIN, 'phases', 'tests.js'))(args, (call) => {
    if (call.label === 'draft') return { testsMarkdown: '## Tests\n', testCommand: 'node --test', expectedTestNames: [], ...draft };
    if (call.label === 'merge') return { testsMarkdown: '## Tests\n', testCommand: 'node --test', expectedTestNames: [], changesMade: [], gapsDeclined: [], ...draft };
    if (call.label === 'tests:quality') return { summary: 'quality', cases };
    return { angleVerdict: 'x', gaps: gaps ? [{ gap: 'g', passingImplementation: 'w' }] : [] };
  });
}

test('tests phase prompt makes each expert case cite a need, goal or plan line and name a risk, with no cap', async () => {
  const cases = Array.from({ length: 10 }, (_, i) => ({ name: `cited case ${i}`, asserts: 'a', why: 'w', proves: i % 2 ? 'N1' : 'G1', risk: `risk ${i}` }));
  cases.push({ name: 'uncited case', asserts: 'a', why: 'w', risk: 'a risk' });
  cases.push({ name: 'no risk case', asserts: 'a', why: 'w', proves: 'N1', risk: '  ' });
  const out = await testsPhase({ cases });
  const call = out.calls.find((c) => c.label === 'tests:quality');
  assert.ok(call, 'the quality expert was asked for cases');
  assert.match(call.prompt, /proves:/);
  assert.match(call.prompt, /risk:/);
  assert.match(call.prompt, /need, goal or plan line/i);
  // No cap: not in the prompt, and not in the schema the agent must answer with.
  assert.doesNotMatch(call.prompt, /at most (?:eight|\d+)/i);
  assert.doesNotMatch(JSON.stringify(call.schema), /at most/i);
  assert.ok('proves' in call.schema.properties.cases.items.properties && 'risk' in call.schema.properties.cases.items.properties, 'the case schema has proves and risk');
  // All ten cited cases are kept. A case that cites nothing, or names no risk, is dropped by the merge.
  const md = out.result.testsMarkdown;
  for (let i = 0; i < 10; i++) assert.ok(md.includes(`cited case ${i}`), `cited case ${i} is kept`);
  assert.ok(!md.includes('uncited case'), 'a case that cites nothing is dropped');
  assert.ok(!md.includes('no risk case'), 'a case with no risk is dropped');
  assert.strictEqual(out.result.expertLane.casesAdded.quality, 10);
});

test('the tests command confirms by command when tests-check passes and no decision gap is open, and asks the user when one is', async () => {
  const stopClasses = ['dependency', 'schema', 'external-service', 'security', 'contradiction'];
  // An empty list lets the session continue.
  const none = await testsPhase({ draft: { decisionGaps: [] } });
  assert.deepStrictEqual(none.result.decisionGaps, []);
  assert.strictEqual(none.result.askUser, false);
  // A gap that is not in a stop class (a style choice, a name) does not stop; the same on the merge path.
  for (const gaps of [false, true]) {
    const soft = await testsPhase({ gaps, draft: { decisionGaps: [{ gap: 'which name for the helper', kind: 'name' }, { gap: 'tabs or spaces', kind: 'style' }] } });
    assert.strictEqual(soft.result.decisionGaps.length, 2, `merge path ${gaps}`);
    assert.strictEqual(soft.result.askUser, false, `merge path ${gaps}`);
    // A gap in a stop class makes the session stop and ask.
    for (const kind of stopClasses) {
      const hard = await testsPhase({ gaps, draft: { decisionGaps: [{ gap: 'which name for the helper', kind: 'name' }, { gap: `needs a ${kind} decision`, kind }] } });
      assert.strictEqual(hard.result.askUser, true, `${kind}, merge path ${gaps}`);
      assert.strictEqual(hard.result.decisionGaps.length, 2);
    }
  }
  // The two commands say so, in the words the test plan names.
  const tests = read('commands/tests.md').split(/\s+/).join(' ');
  const feature = read('commands/feature.md').split(/\s+/).join(' ');
  for (const [name, text] of [['tests.md', tests], ['feature.md', feature]]) {
    assert.match(text, /tests confirmed by code/, name);
    assert.match(text, /tests-check/, name);
    assert.match(text, /decisionGaps/, name);
  }
  assert.match(tests, /present --confirm tests_confirmed/);
});

// --- red-first (G10) ---------------------------------------------------------------------------------------------------
// Nothing in production can record per test whether it failed before the code, so `redFirst` had no caller. It is removed
// rather than left exported with no user (the plan's card 5: "gets a real call or is removed").

test('needs.js exports only what the plugin calls', () => {
  assert.deepStrictEqual(Object.keys(needsLib).sort(), ['pinnedIds', 'testsCheck']);
});

