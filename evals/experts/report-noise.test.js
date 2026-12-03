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

// Real Run 3 (fixtures/real-runs/run3/report.md): each verify test that passed on its first run was said three times,
// in the summary, as not proven and as a declared choice of the agent. Card 2's planned test change had
// "reason: missing", as the plan's test rows of card 2 name no file. The plan is fixtures/real-plans/run3-PLAN-swiss-franc-prices.md.
const RUN3 = path.join(__dirname, 'fixtures', 'real-runs', 'run3');
const PLAN3 = fs.readFileSync(path.join(__dirname, 'fixtures', 'real-plans', 'run3-PLAN-swiss-franc-prices.md'), 'utf8');

test('a verify test that passed on its first run is said in the summary and once as not proven, not as a declared choice', () => {
  const old = fs.readFileSync(path.join(RUN3, 'report.md'), 'utf8');
  const declared = /declared: the verify test .+ passed on its first run/;
  assert.strictEqual(old.split('\n').filter((l) => declared.test(l)).length, 3);
  const result = JSON.parse(fs.readFileSync(path.join(RUN3, 'result.json'), 'utf8'));
  const dir = project();
  const runDir = path.join(dir, '.ultimate-workflow', 'run', result.feature);
  fs.mkdirSync(runDir, { recursive: true });
  fs.copyFileSync(path.join(RUN3, 'decision-notes.json'), path.join(runDir, 'decision-notes.json'));
  fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify({ feature: result.feature, plan: 'PLAN-fr-price.md' }));
  fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify({ ...result, cards: [], review: { ran: false }, harvest: { ran: false } }));
  const text = fs.readFileSync(path.resolve(dir, autopilot.runReport(dir, { result: 'result.json' }).report), 'utf8');
  const lines = text.split('\n');
  assert.ok(!lines.some((l) => declared.test(l)), text);
  const header = lines.find((l) => l.includes('VERIFY TESTS PASSED ON FIRST RUN'));
  for (const t of result.verifyPassedFirst[0].tests) {
    assert.ok(header && header.includes(t), text);
    assert.strictEqual(lines.filter((l) => l === `- card v1: ${NOT_PROVEN}: ${t}`).length, 1, text);
  }
  // A card of an earlier session of the run: this session's result does not list its tests, so the note stays.
  fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify({ ...result, summary: '', verifyPassedFirst: [], cards: [], review: { ran: false }, harvest: { ran: false } }));
  const earlier = fs.readFileSync(path.resolve(dir, autopilot.runReport(dir, { result: 'result.json' }).report), 'utf8');
  assert.strictEqual(earlier.split('\n').filter((l) => declared.test(l)).length, 3, earlier);
});

test('a planned test row that names no file gives its reason to a test file in the card\'s paths, where Run 3 said "reason: missing"', () => {
  assert.ok(fs.readFileSync(path.join(RUN3, 'report.md'), 'utf8').includes('- card 2: Test changed during the build: tests/unit/test_money.py (edited); reason: missing'));
  const dir = project();
  const file = path.join(dir, 'tests', 'unit', 'test_money.py');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'CASES = [\n    ("19.90", "19.90"),\n]\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'tests');
  fs.writeFileSync(file, 'CASES = [\n    ("19.90", "19.90"),\n    ("Fr. 19.-", "19"),\n]\n');
  git(dir, 'add', '-A');
  const [change] = autopilot.testChangesOf(dir, { card: '2', feature: 'fr-price', places: [{ name: '', dir }], planText: PLAN3 });
  assert.strictEqual(change.file, 'tests/unit/test_money.py');
  assert.match(change.reason, /^planned in the plan's tests of card 2: .*\btest_zero_cents_suffix\b/);
  // A test file outside the card's paths keeps no reason.
  assert.strictEqual(needs.plannedTestsReason(PLAN3, '2', 'tests/unit/test_patterns_c.py'), '');
});

test('a same-named first-run test noted by another card (v2) keeps its note, and card v1 whose test the result lists has none', () => {
  const result = JSON.parse(fs.readFileSync(path.join(RUN3, 'result.json'), 'utf8'));
  const sameName = 'TestSelectorSwissFranc::test_zero_cents_price_via_selectors';
  const notes = JSON.parse(fs.readFileSync(path.join(RUN3, 'decision-notes.json'), 'utf8'));
  notes.v2 = { major: [], minor: [{ kind: 'declared', what: `the verify test ${sameName} passed on its first run` }], check: [] };
  const dir = project();
  const runDir = path.join(dir, '.ultimate-workflow', 'run', result.feature);
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, 'decision-notes.json'), JSON.stringify(notes));
  fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify({ feature: result.feature, plan: 'PLAN-fr-price.md' }));
  fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify({ ...result, cards: [], review: { ran: false }, harvest: { ran: false } }));
  const text = fs.readFileSync(path.resolve(dir, autopilot.runReport(dir, { result: 'result.json' }).report), 'utf8');
  const declared = text.split('\n').filter((l) => /declared: the verify test .+ passed on its first run/.test(l));
  assert.strictEqual(declared.length, 1, text);
  assert.ok(declared[0].includes('card v2') && declared[0].includes(sameName), text);
  assert.ok(!declared.some((l) => l.includes('card v1')), text);
});

// Real Run 4 (the plugin's own light-runs plan): its test rows are sentences with no `test name` in front, and it named
// five changed tests in a "change" list and in a card's build detail, not in any card's tests. The report said
// "reason: missing" for all of them. The plan is fixtures/real-plans/run4-PLAN-light-runs-with-cards.md.
const PLAN4 = fs.readFileSync(path.join(__dirname, 'fixtures', 'real-plans', 'run4-PLAN-light-runs-with-cards.md'), 'utf8');

test('a planned test change takes its reason from a test row written as a sentence', () => {
  const r = needs.plannedTestsReason(PLAN4, 'light-run', 'evals/experts/plan-cards.test.js');
  assert.match(r, /^planned in the plan's tests of card light-run: light-run: in the feature\.md Light list/);
});

test('an existing test that the plan says is changed takes that plan line as its reason, and a file it never names keeps none', () => {
  for (const f of ['evals/experts/selection.test.js', 'evals/experts/commit-contract.test.js', 'evals/experts/harness.test.js', '.cursor-plugin/ultimate-workflow/hooks/status.test.js']) {
    assert.match(needs.plannedTestsReason(PLAN4, 'security', f), /^planned in the plan as a change of an existing test: .*Rewrite the five existing tests/, f);
  }
  // Named in the plan, but only as a file to keep: no change is planned there.
  assert.strictEqual(needs.plannedTestsReason(PLAN4, 'security', 'evals/experts/rewash.test.js'), '');
  assert.strictEqual(needs.plannedTestsReason(PLAN4, 'security', 'evals/experts/fixtures/4.8.0/checksums.json'), '');
});

test('a changed test named only in a nested bullet takes the change mark of the bullet above it, and a path::test id names its file', () => {
  const plan = [
    '---', 'phase: plan', '---', '', '# Plan: p', '', '## Situation', '', 'change', '',
    '- **change, done by card a:**', '  - `test/old.test.js:12` "the old pick": becomes exactly two experts', '- `test/kept.test.js`: keep', '',
    '## Cards', '', '- a: the work', '  paths: src/a.js', '', '## Tests', '', '### a: the work', '', '- `test/b.test.js::test_b` (fail-first)', '  proves: G1', '',
  ].join('\n');
  assert.match(needs.plannedTestsReason(plan, 'a', 'test/old.test.js'), /^planned in the plan as a change of an existing test: `test\/old\.test\.js:12`/);
  assert.strictEqual(needs.plannedTestsReason(plan, 'a', 'test/kept.test.js'), '');
  assert.match(needs.plannedTestsReason(plan, 'a', 'test/b.test.js'), /^planned in the plan's tests of card a: test_b \(fail-first\)$/);
});
