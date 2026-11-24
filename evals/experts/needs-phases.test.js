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
// `redFirst(planText, { harnessGreen, tests })` is the code check of "tests of new behaviour must fail first", by the
// plan's situation. A test is `{ id, kind: 'unit' | 'verify' | 'reproduction', failedBeforeCode, failure, source }`. A plan
// line `pinned: <test id>` pins a test that may pass before the code (change plans). A bugfix plan has a line
// `symptom: <text>` in its Situation section: a reproduction counts only when its failure text contains that text.

const SYMPTOM = "TypeError: Cannot read properties of undefined (reading 'length')";
const situationPlan = (situation, extra = '') => `---
plan_confirmed: true
---

# Plan: demo

## Situation

${situation}: a reason in one line
${extra}
## Cards

- 1: the part
  paths: src/**
`;
const red = (id, kind, failure = 'AssertionError: expected 1') => ({ id, kind, failedBeforeCode: true, failure });
const green = (id, kind, source = '') => ({ id, kind, failedBeforeCode: false, failure: '', source });

test('new-feature plan needs its harness task green before any verify test', () => {
  const plan = situationPlan('new');
  const refused = needsLib.redFirst(plan, { harnessGreen: false, tests: [red('t1', 'unit'), red('v1', 'verify')] });
  assert.strictEqual(refused.ok, false);
  assert.deepStrictEqual(refused.reasons, ['verify test v1 comes before the harness task is green']);
  assert.deepStrictEqual(needsLib.redFirst(plan, { harnessGreen: true, tests: [red('t1', 'unit'), red('v1', 'verify')] }), { ok: true, reasons: [] });
  // No verify test yet: the harness need not be green.
  assert.strictEqual(needsLib.redFirst(plan, { harnessGreen: false, tests: [red('t1', 'unit')] }).ok, true);
  // A test of new behaviour that passes before the code is refused, in a new-feature plan.
  const passing = needsLib.redFirst(plan, { harnessGreen: true, tests: [green('t1', 'unit')] });
  assert.deepStrictEqual(passing.reasons, ['test t1 passed before the code']);
});

test('red-first refuses a bugfix plan with no failing reproduction test', () => {
  const plan = situationPlan('bugfix', `symptom: ${SYMPTOM}\n`);
  for (const [name, tests] of [['no test', []], ['only a unit test', [red('t1', 'unit', SYMPTOM)]], ['a reproduction that passes', [green('r1', 'reproduction')]]]) {
    const r = needsLib.redFirst(plan, { harnessGreen: true, tests });
    assert.strictEqual(r.ok, false, name);
    assert.ok(r.reasons.includes('a bugfix plan has no failing reproduction test'), `${name}: ${r.reasons.join('; ')}`);
  }
  assert.deepStrictEqual(needsLib.redFirst(plan, { harnessGreen: true, tests: [red('r1', 'reproduction', `${SYMPTOM}\n    at save (src/a.js:4:9)`)] }), { ok: true, reasons: [] });
});

test('red-first checks a bugfix reproduction failure against the diagnosis', () => {
  const plan = situationPlan('bugfix', `symptom: ${SYMPTOM}\n`);
  const rows = [
    ['the symptom, with a stack', `${SYMPTOM}\n    at save (src/a.js:4:9)`, true],
    ['the symptom inside a longer message', `not ok 1 - saves\n  error: '${SYMPTOM}'`, true],
    ['a different assertion failure in the same file', "AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:\n1 !== 2", false],
    ['a syntax error', 'SyntaxError: Unexpected token }', false],
    ['a timeout', 'test timed out after 30000ms', false],
    ['a missing module', "Error: Cannot find module '../src/save.js'", false],
    ['empty failure text', '', false],
    ['whitespace only', '  \n ', false],
  ];
  for (const [name, failure, accepted] of rows) {
    const r = needsLib.redFirst(plan, { harnessGreen: true, tests: [red('r1', 'reproduction', failure)] });
    assert.strictEqual(r.ok, accepted, name);
    if (!accepted) assert.deepStrictEqual(r.reasons, [`the failure of r1 does not contain the symptom "${SYMPTOM}"`], name);
  }
});

test('red-first accepts a pinned test passing before code in a change plan', () => {
  const plan = situationPlan('change', 'pinned: t7\n');
  assert.deepStrictEqual(needsLib.redFirst(plan, { harnessGreen: true, tests: [green('t7', 'unit'), red('t8', 'unit')] }), { ok: true, reasons: [] });
});

test('red-first refuses an unpinned passing test in a change plan', () => {
  const rows = [
    ['no pin', situationPlan('change'), green('t7', 'unit')],
    ['a pin that names a different test', situationPlan('change', 'pinned: t70\n'), green('t7', 'unit')],
    ['another pin does not cover it', situationPlan('change', 'pinned: t8\n'), green('t7', 'unit')],
    ['a code comment with no plan line', situationPlan('change'), green('t7', 'unit', '// pinned: t7\ntest("x", () => {});\n')],
  ];
  for (const [name, plan, test7] of rows) {
    const r = needsLib.redFirst(plan, { harnessGreen: true, tests: [test7, red('t8', 'unit')] });
    assert.strictEqual(r.ok, false, name);
    assert.deepStrictEqual(r.reasons, ['test t7 passed before the code and no plan line pins it'], name);
  }
});
