'use strict';

// Report noise of real Run 2a (fixtures/real-runs/run2a/report.md): a test the plan pins was reported as not proven,
// each not-proven test was listed twice (the record and the run result word it differently), and every test change
// had "reason: missing". The plan is the real one (fixtures/real-plans/run2a-PLAN-fr-price.md).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const h = require('./lib/run-harness.js');

const autopilot = require(path.join(h.PLUGIN, 'experts', 'autopilot.js'));
const needs = require(path.join(h.PLUGIN, 'experts', 'needs.js'));
const PLAN = fs.readFileSync(path.join(__dirname, 'fixtures', 'real-plans', 'run2a-PLAN-fr-price.md'), 'utf8');
const RUN = path.join(__dirname, 'fixtures', 'real-runs', 'run2a');
const OLD_REPORT = fs.readFileSync(path.join(RUN, 'report.md'), 'utf8');
const NOT_PROVEN = 'Test not proven, it passed before the code';

const made = [];
process.on('exit', () => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});
const git = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });

function project() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uw-noise-')));
  made.push(dir);
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@t');
  git(dir, 'config', 'user.name', 't');
  fs.writeFileSync(path.join(dir, 'PLAN-fr-price.md'), PLAN);
  fs.writeFileSync(path.join(dir, '.gitignore'), '.ultimate-workflow/\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
  return dir;
}

/** The lines of the old report that say a test of `card` is not proven. */
const oldLines = (card) => OLD_REPORT.split('\n').filter((l) => l.startsWith(`- card ${card}: ${NOT_PROVEN}: `));

/** A report from the real record of the flags, with the run result's own words of the same flags. */
function report() {
  const dir = project();
  const runDir = path.join(dir, '.ultimate-workflow', 'run', 'fr-price');
  fs.mkdirSync(runDir, { recursive: true });
  fs.copyFileSync(path.join(RUN, 'agent-decisions.json'), path.join(runDir, 'agent-decisions.json'));
  fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify({ feature: 'fr-price', plan: 'PLAN-fr-price.md' }));
  // The second wording of each flag of zerocents, as the run result carried it (the last five lines of the old report).
  const flags = oldLines('zerocents').slice(5).map((l) => ({ card: 'zerocents', kind: 'unproven', text: l.slice(`- card zerocents: ${NOT_PROVEN}: `.length) }));
  const v1 = oldLines('v1').map((l) => l.slice(`- card v1: ${NOT_PROVEN}: `.length));
  const result = { ok: true, feature: 'fr-price', branch: 'uw/run/fr-price', base: 'abc', cards: [], flags, verifyPassedFirst: [{ card: 'v1', tests: v1 }], review: { ran: false }, harvest: { ran: false } };
  fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify(result));
  const r = autopilot.runReport(dir, { result: 'result.json' });
  return fs.readFileSync(path.resolve(dir, r.report), 'utf8');
}

test('the old report of Run 2a lists ten not-proven lines for card zerocents, two of them for pinned tests', () => {
  assert.strictEqual(oldLines('zerocents').length, 10);
  assert.deepStrictEqual([...needs.pinnedTests(PLAN, 'zerocents')].sort(), ['test_a_bare_separator_is_not_a_number', 'test_unparseable_input_returns_none']);
});

test('a test the plan marks pinned is not reported as not proven, and each not-proven test is said once', () => {
  const lines = report().split('\n').filter((l) => l.includes(NOT_PROVEN));
  // The record's words win; the result's second wording of the same test is not said again.
  assert.deepStrictEqual(lines, [...oldLines('v1'), ...oldLines('zerocents').slice(0, 3)]);
  assert.ok(!lines.some((l) => /test_unparseable_input_returns_none|test_a_bare_separator_is_not_a_number/.test(l)), lines.join('\n'));
});

test('a test that a card pins in one entry and extends in another is not pinned', () => {
  // abbrev: test_currency_and_stray_text_are_stripped has pinned rows and rows that fail today.
  assert.deepStrictEqual([...needs.pinnedTests(PLAN, 'abbrev')], ['test_unparseable_input_returns_none']);
  assert.deepStrictEqual([...needs.pinnedTests(PLAN, 'v1')], []);
});

test('a planned test change takes its reason from the card\'s tests in the plan, where Run 2a said "reason: missing"', () => {
  assert.ok(OLD_REPORT.includes('- card v1: Test changed during the build: tests/unit/test_patterns_c.py (edited); reason: missing'));
  const dir = project();
  const file = path.join(dir, 'tests', 'unit', 'test_patterns_c.py');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '    @pytest.mark.parametrize(\n        "price_text",\n        ["", "not a price", "abc"],\n    )\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'tests');
  // The planned rows go into the existing list: a line changes, so it is an edit and not only an addition.
  fs.writeFileSync(file, '    @pytest.mark.parametrize(\n        "price_text",\n        ["", "not a price", "abc", ".-", "Fr."],\n    )\n');
  git(dir, 'add', '-A');
  const changes = autopilot.testChangesOf(dir, { card: 'v1', feature: 'fr-price', places: [{ name: '', dir }], planText: PLAN });
  assert.deepStrictEqual(changes, [{ card: 'v1', file: 'tests/unit/test_patterns_c.py', change: 'edited', reason: "planned in the plan's tests of card v1: test_glyphs_and_separators_stripped (extend), test_swiss_franc_prices_with_chf_currency, test_unparseable_returns_none (extend)" }]);
  // A reason the agent gave comes first; a file the card's tests do not name keeps no reason.
  fs.writeFileSync(path.join(dir, 'reasons.json'), JSON.stringify([{ file: 'tests/unit/test_patterns_c.py', why: 'two rows added' }]));
  assert.strictEqual(autopilot.testChangesOf(dir, { card: 'v1', feature: 'fr-price', places: [{ name: '', dir }], planText: PLAN, reasonsFile: 'reasons.json' })[0].reason, 'two rows added');
  assert.strictEqual(autopilot.testChangesOf(dir, { card: 'abbrev', feature: 'fr-price', places: [{ name: '', dir }], planText: PLAN })[0].reason, '');
});
