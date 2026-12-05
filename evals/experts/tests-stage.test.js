'use strict';

// Batch 2: the tests stage puts each expert case under its card (expert-cases), checks the merged section in the
// workflow and repairs it (tests-merge), and a verify card lists its test files as paths (verify-paths).
// The phase scripts run with a fake agent; the commands run for real.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { loadWorkflow } = require('../security-expert/lib/run-workflow.js');
const h = require('./lib/run-harness.js');

const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const TESTS = path.join(PLUGIN, 'phases', 'tests.js');
const PLAN = path.join(PLUGIN, 'phases', 'plan.js');
const experts = require(path.join(PLUGIN, 'experts', 'experts.js'));
const needsLib = require(path.join(PLUGIN, 'experts', 'needs.js'));
const cardsLib = require(path.join(PLUGIN, 'experts', 'cards.js'));
const autopilot = require(path.join(PLUGIN, 'experts', 'autopilot.js'));

const PLAN_TEXT = `---
phase: plan
plan_confirmed: true
---

# Plan: f

## Goal

1. The value is two.

## Needs

- N1: the user reads two
  tasks: a
  verify: v

## Situation

change: the value changes

## Cards

- a: the value
  paths: src/a.js, test/a.test.js
- v: the proof
  paths: test/v.test.js
  depends: a
`;
const GOOD = `## Tests

### a: the value

- a gives two
  proves: N1, G1

### v: the proof

- two end to end
  proves: N1
  file: test/v.test.js
`;
const CARDS = [{ name: 'a', title: 'the value' }, { name: 'v', title: 'the proof' }];

/** The tests phase with a fake: `draft` and `merged` are the markdown the agents return, `cases` the quality expert's. */
async function phase({ draft = GOOD, merged = draft, cases = [], gaps = false, repairs = [], planText = PLAN_TEXT, summary = 'quality' } = {}) {
  const args = { plan: 'PLAN-x.md', planText, cards: CARDS, available: experts.list(PLUGIN).experts, experts: ['quality'], expertsDir: path.join(PLUGIN, 'experts'), skills: {} };
  let repair = 0;
  const out = await loadWorkflow(TESTS)(args, (call) => {
    if (call.label === 'draft') return { testsMarkdown: draft, testCommand: 'node --test', expectedTestNames: [], decisionGaps: [] };
    if (call.label === 'merge') return { testsMarkdown: merged, testCommand: 'node --test', expectedTestNames: [], changesMade: [], gapsDeclined: [], decisionGaps: [] };
    if (/^repair-tests/.test(call.label)) return { testsMarkdown: repairs[repair++] };
    if (call.label === 'tests:quality') return { summary, cases };
    return gaps ? { angleVerdict: 'x', gaps: [{ gap: 'g', passingImplementation: 'w' }] } : { angleVerdict: 'x', gaps: [] };
  });
  return { ...out, prompt: (label) => (out.calls.find((c) => c.label === label) || { prompt: '' }).prompt };
}
const QUALITY_CASE = { name: 'cased', asserts: 'two in, two out', why: 'w', proves: 'N1', risk: 'wrong number', card: 'a' };
const sectionOf = (md, heading) => {
  const at = md.indexOf(heading);
  if (at === -1) return '';
  const next = md.indexOf('\n### ', at + 1);
  return md.slice(at, next === -1 ? md.length : next);
};

// ---- expert-cases ----------------------------------------------------------------------------------------------

test('an expert case with a card goes under that card, in its section and in its pack; one with no card keeps the global heading', async () => {
  const loose = { name: 'loose', asserts: 'a', why: 'w', proves: 'N1', risk: 'r' };
  const r = await phase({ cases: [QUALITY_CASE, loose, { ...QUALITY_CASE, name: 'wrongcard', card: 'zz' }] });
  const md = r.result.testsMarkdown;
  assert.match(sectionOf(md, '### a: the value'), /#### Expert cases \(quality\)[\s\S]*cased/);
  assert.doesNotMatch(sectionOf(md, '### v: the proof'), /cased/);
  const global = sectionOf(md, '### Expert test cases');
  assert.match(global, /loose/);
  assert.match(global, /wrongcard/, 'a card that is not the plan\'s is no card');
  assert.doesNotMatch(global, /cased/);
  assert.ok('card' in r.calls.find((c) => c.label === 'tests:quality').schema.properties.cases.items.properties, 'the case schema has a card');
  assert.deepStrictEqual(r.calls.find((c) => c.label === 'tests:quality').schema.properties.cases.items.properties.card.enum, ['a', 'v']);
  // The pack of card a reads the range of its test section: the case is inside it.
  const plan = `${PLAN_TEXT}\n${md}`;
  const sec = autopilot.testSection(plan, 'a', 2);
  const range = plan.split('\n').slice(sec.start - 1, sec.end).join('\n');
  assert.match(range, /cased/);
  assert.doesNotMatch(range, /loose/);
});

test('no case has a card: no global heading is added for the cards that have none, and a failed expert still shows', async () => {
  const r = await phase({ cases: [QUALITY_CASE] });
  assert.doesNotMatch(r.result.testsMarkdown, /### Expert test cases/);
});

test('the merge gets the expert cases as input, the critics never do, and the case is kept once', async () => {
  const r = await phase({ cases: [QUALITY_CASE], gaps: true });
  assert.match(r.prompt('merge'), /cased/);
  assert.match(r.prompt('merge'), /EXPERT CASES/);
  for (const angle of ['coverage', 'edge-cases', 'oracle-quality', 'runnability']) assert.doesNotMatch(r.prompt(angle), /cased/, angle);
  assert.strictEqual(r.result.testsMarkdown.split('cased').length - 1, 1);
});

// ---- tests-merge -----------------------------------------------------------------------------------------------

test('the merge prompt carries the needs rule: proves and risk, one file per bullet', async () => {
  const r = await phase({ gaps: true });
  assert.match(r.prompt('merge'), /proves: <N1, G2 or L<line number of the plan>>/);
  assert.match(r.prompt('merge'), /ONLY a test or an expert case is a list item/);
});

const NO_PROVES = GOOD.replace('- a gives two\n  proves: N1, G1', '- a gives two');

test('a merged section with no proves line is repaired inside the workflow, by one agent', async () => {
  const r = await phase({ gaps: true, merged: NO_PROVES, repairs: [GOOD] });
  assert.deepStrictEqual(r.calls.map((c) => c.label).filter((l) => /^repair/.test(l)), ['repair-tests']);
  assert.match(r.prompt('repair-tests'), /cites no need or plan line/);
  assert.match(r.result.testsMarkdown, /- a gives two\n  proves: N1, G1/);
  assert.strictEqual(r.result.testsCheck.ok, true);
  assert.deepStrictEqual(r.result.testsCheck.counts, { a: 1, v: 1 });
});

test('a section that stays broken is repaired twice at most and is reported broken, so code does not confirm it', async () => {
  const r = await phase({ gaps: true, merged: NO_PROVES, repairs: [NO_PROVES, NO_PROVES] });
  assert.deepStrictEqual(r.calls.map((c) => c.label).filter((l) => /^repair/.test(l)), ['repair-tests', 'repair-tests-2']);
  assert.strictEqual(r.result.testsCheck.ok, false);
  assert.match(r.result.testsCheck.reasons.join(' '), /cites no need or plan line/);
  assert.strictEqual(r.result.askUser, true, 'the user is told, not code');
  // code-confirm reads the same plan and refuses.
  const world = h.createWorld({ files: { 'src/a.js': 'module.exports = 1;\n' } });
  const front = '---\nphase: plan\nplan_confirmed: false\ntests_confirmed: false\nexperts: []\ntest_command: node --test\n---\n';
  world.main.write(world.planFile, `${front}${PLAN_TEXT.replace(/^---[\s\S]*?---\n/, '')}\n${r.result.testsMarkdown}`);
  world.main.commit('the plan');
  assert.strictEqual(world.cli(['present', '--confirm', 'plan_confirmed', '--plan', world.planFile]).status, 0);
  world.main.write('.ultimate-workflow/run/r.json', JSON.stringify({ result: { ok: true, decisionGaps: [], askUser: false } }));
  const c = world.cli(['code-confirm', '--plan', world.planFile, '--result', '.ultimate-workflow/run/r.json']);
  assert.strictEqual(c.json.ok, false, JSON.stringify(c.json));
  assert.strictEqual(c.json.needs, 'tests-check');
  assert.ok(c.json.counts, 'code-confirm returns the counts with the reasons');
});

test('a section that passes is not repaired, and no check runs without the plan text', async () => {
  const r = await phase({ gaps: true });
  assert.strictEqual(r.calls.filter((c) => /^repair/.test(c.label)).length, 0);
  assert.strictEqual(r.result.testsCheck.ok, true);
  const none = await phase({ gaps: true, merged: NO_PROVES, planText: null });
  assert.strictEqual(none.calls.filter((c) => /^repair/.test(c.label)).length, 0);
  assert.strictEqual(none.result.testsCheck, undefined);
});

test('the tests script gets the plan text built in', () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uw-tstage-')));
  try {
    fs.mkdirSync(path.join(dir, '.ultimate-workflow', 'run'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'PLAN-x.md'), PLAN_TEXT);
    fs.writeFileSync(path.join(dir, 'a.json'), JSON.stringify({ plan: 'PLAN-x.md', experts: [] }));
    const r = spawnSync(process.execPath, [path.join(PLUGIN, 'experts', 'experts.js'), 'script', '--phase', 'tests', '--args-file', 'a.json'], { cwd: dir, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(fs.readFileSync(path.join(dir, '.ultimate-workflow', 'run', 'tests.js'), 'utf8'), /"planText":"---\\nphase: plan/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('testsCheck reads one bullet that names two files as two files', () => {
  const plan = `${PLAN_TEXT}\n${GOOD.replace('file: test/v.test.js', 'file: test/v.test.js, test/w.test.js')}`;
  const seen = [];
  const r = needsLib.testsCheck(plan, { readFile: (f) => (seen.push(f), 'x') });
  assert.deepStrictEqual(seen, ['test/v.test.js', 'test/w.test.js']);
  assert.deepStrictEqual(r.reasons, []);
  const missing = needsLib.testsCheck(plan, { readFile: (f) => (f === 'test/w.test.js' ? null : 'x') });
  assert.match(missing.reasons.join(' '), /test\/w\.test\.js, which cannot be read/);
});

test('a verify test file that is not written yet passes when it is in the verify card\'s paths', () => {
  // Real run: the verify card would create tests/unit/test_installed_stack.py, and the check refused it.
  const plan = `${PLAN_TEXT}\n${GOOD}`;
  const r = needsLib.testsCheck(plan, { readFile: () => null });
  assert.deepStrictEqual(r.reasons, []);
  // test/a.test.js is in the paths of card a, not of the verify card, so it is still refused.
  const outside = needsLib.testsCheck(`${PLAN_TEXT}\n${GOOD.replace('file: test/v.test.js', 'file: test/a.test.js')}`, { readFile: () => null });
  assert.match(outside.reasons.join(' '), /test\/a\.test\.js, which cannot be read and is not in the paths of card v/);
});

test('a verify test file written after code confirmed the tests is checked at commit for faking the module of its own need', () => {
  const world = h.createWorld({ files: { 'src/a.js': 'module.exports = 1;\n' } });
  const front = '---\nphase: plan\nplan_confirmed: false\ntests_confirmed: false\nexperts: []\ntest_command: node --test\n---\n';
  world.main.write(world.planFile, `${front}${PLAN_TEXT.replace(/^---[\s\S]*?---\n/, '')}\n${GOOD}`);
  world.main.commit('the plan');
  assert.strictEqual(world.cli(['present', '--confirm', 'plan_confirmed', '--plan', world.planFile]).status, 0);
  world.main.write('.ultimate-workflow/run/r.json', JSON.stringify({ result: { ok: true, decisionGaps: [], askUser: false } }));
  const c = world.cli(['code-confirm', '--plan', world.planFile, '--result', '.ultimate-workflow/run/r.json']);
  assert.strictEqual(c.json.ok, true, 'test/v.test.js is not written yet, and it is in the verify card\'s paths');
  const text = () => fs.readFileSync(path.join(world.main.dir, world.planFile), 'utf8');
  const read = (f) => {
    try {
      return fs.readFileSync(path.join(world.main.dir, f), 'utf8');
    } catch {
      return null;
    }
  };
  world.main.write('test/v.test.js', "const { mock } = require('node:test');\nmock.module('../src/a.js', { defaultExport: 2 });\n");
  const faked = experts.checkConfirmed(text(), { atCommit: true, readFile: read });
  assert.strictEqual(faked.ok, false);
  assert.match(faked.reason, /fakes the module src\/a/);
  world.main.write('test/v.test.js', "const a = require('../src/a.js');\n");
  assert.strictEqual(experts.checkConfirmed(text(), { atCommit: true, readFile: read }).ok, true);
});

// ---- verify-paths ----------------------------------------------------------------------------------------------

/** The text the plan agent is given for the shape of the plan, from a run of the plan phase. */
async function planPrompt() {
  const out = await loadWorkflow(PLAN)({ feature: 'x', available: [], cards: true }, (call) => {
    if (call.label === 'synthesise') return { planMarkdown: PLAN_TEXT, openQuestions: [], deviations: [] };
    return { slice: 's', patterns: [], reusable: [], constraints: [], notCovered: 'n' };
  });
  return { out, prompt: out.calls.find((c) => c.label === 'synthesise').prompt };
}

test('the plan prompt says a verify card lists its test files as paths, and never that it may have none', async () => {
  const { prompt } = await planPrompt();
  assert.match(prompt, /A verify card[^\n]*lists its test files as its paths/);
  assert.doesNotMatch(prompt, /may have no paths/);
});

test('a plan whose verify card follows the prompt passes cardsNote and the confirm check with no note', async () => {
  const { out } = await planPrompt();
  assert.strictEqual(out.result.cardsNote, undefined);
  assert.deepStrictEqual(cardsLib.cardReports(PLAN_TEXT, { listDir: () => [], isTestPath: experts.gates ? experts.gates.isTestPath : () => true }), []);
  // The same rule everywhere: a verify card with no paths is named by both.
  const bare = PLAN_TEXT.replace('  paths: test/v.test.js\n', '');
  assert.match(cardsLib.cardReports(bare, { listDir: () => [], isTestPath: () => true }).join(' '), /card v has no path/);
  const noted = await loadWorkflow(PLAN)({ feature: 'x', available: [], cards: true }, (call) => (call.label === 'synthesise' ? { planMarkdown: bare, openQuestions: [], deviations: [] } : call.label.startsWith('repair') ? { planMarkdown: bare } : { slice: 's', patterns: [], reusable: [], constraints: [], notCovered: 'n' }));
  assert.match(noted.result.cardsNote, /no paths line: v/);
});
