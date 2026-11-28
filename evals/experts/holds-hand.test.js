'use strict';

// PLAN-lighter-flow.md, card hand: rules 1, 8, 9 and 28 to 31 of memory/holds.md at a commit made by hand.
//
// What is real: the hook (hooks/gate.js as a child process, lib/hand-harness.js), git, verify.js, run-start, the writers
// of the review records, card-commit, and for the run's review the real run script. Only the model roles are fakes.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const h = require('./lib/run-harness.js');
const { handCommit, GATE } = require('./lib/hand-harness.js');

const stateLib = require(path.join(h.PLUGIN, 'hooks', 'lib', 'state.js'));
const memoryLib = require(path.join(h.PLUGIN, 'lib', 'memory.js'));
const { rowOf } = require(path.join(h.PLUGIN, 'lib', 'holds.js'));

const made = [];
process.on('exit', () => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});

const read = (rel) => fs.readFileSync(path.join(h.PLUGIN, rel), 'utf8');
const flat = (text) => text.replace(/\*\*/g, '').replace(/\s+/g, ' ');
const said = (r) => `${r.stdout}${r.stderr}`;
const source = (value) => `module.exports = ${value};\n`;
const BASE_TEST = "const test = require('node:test');\ntest('base', () => {});\n";
const FILES = { 'src/a.js': source(1), 'test/base.test.js': BASE_TEST };

/** A plan that passes the structure check and the tests check, not confirmed. */
function planOf({ front = {}, extra = '' } = {}) {
  const head = Object.entries({ phase: 'plan', plan_confirmed: false, tests_confirmed: false, experts: '[]', test_command: 'node --test', test_related_command: 'node --test {tests}', ...front }).map(([k, v]) => `${k}: ${v}`);
  return `---\n${head.join('\n')}\n---\n\n# Plan: f\n\n## Goal\n\n- G1. The value is two.\n\n## Needs\n\n- N1: the user reads two\n  tasks: a\n  verify: v\n\n## Situation\n\nchange: the value changes\n\n${extra ? `${extra}\n\n` : ''}## Cards\n\n- a: the value\n  paths: src/a.js, test/a.test.js\n- v: the proof\n  paths: test/v.test.js\n  depends: a\n\n## Tests\n\n### a: the value\n\n- a gives two\n  proves: N1\n- the goal holds\n  proves: G1\n\n### v: the proof\n\n- two end to end\n  proves: N1\n`;
}

const planOfWorld = (world) => world.main.read(world.planFile);
const change = (world, from, to) => {
  const text = planOfWorld(world);
  assert.ok(text.includes(from), `the plan holds no "${from}":\n${text}`);
  world.main.write(world.planFile, text.replace(from, to));
};

/** A world whose plan the user confirmed, committed. */
const confirmedWorld = (opts = {}) => h.createWorld({ files: { ...FILES, ...(opts.files || {}) }, plan: planOf(opts) });

/** A world with the plan on disk, the tests confirmed by code, committed. */
function codeConfirmedWorld(text) {
  const world = h.createWorld({ files: FILES });
  world.main.write(world.planFile, text);
  world.main.write('.ultimate-workflow/run/tests.result.json', JSON.stringify({ result: { ok: true, decisionGaps: [], askUser: false } }));
  const r = world.cli(['code-confirm', '--plan', world.planFile, '--result', '.ultimate-workflow/run/tests.result.json']);
  assert.ok(r.json && r.json.ok === true, said(r));
  world.main.commit('the plan');
  return world;
}

/** The review of the changes as they are now, recorded by the real writers. */
function review(world, { experts = [], findings = [], failed = [] } = {}) {
  const prep = world.cli(['prepare', '--range', 'working']);
  assert.strictEqual(prep.status, 0, prep.stderr);
  world.main.write('.ultimate-workflow/run/lane.json', JSON.stringify({ ok: true, expertLane: { stage: 'review', available: experts, selected: experts, ran: experts.filter((e) => !failed.includes(e)), failed, recheck: true, findings } }));
  const r = world.cli(['record', '--stage', 'review', '--plan', world.planFile, '--result', '.ultimate-workflow/run/lane.json']);
  assert.strictEqual(r.status, 0, said(r));
  return r.json;
}

const verify = (world, ...args) => world.sh(`node "${h.fwd(h.VERIFY)}" --plan ${world.planFile} ${args.join(' ')}`);
const warningOf = (found) => `Commit check warning, ${rowOf(28).user}: ${found}`;

/** The block of an expected refusal: nothing is committed. */
function refused(world, pattern) {
  const head = world.main.head();
  const r = handCommit(world);
  assert.strictEqual(r.allow, false, r.text);
  assert.strictEqual(world.main.head(), head, 'nothing is committed');
  if (pattern) assert.match(r.text, pattern);
  return r;
}
function allowed(world, opts) {
  const head = world.main.head();
  const r = handCommit(world, opts);
  assert.strictEqual(r.allow, true, r.text);
  assert.notStrictEqual(r.commit, head, 'the commit is made');
  return r;
}

// ---- the hand level of a row ---------------------------------------------------------------------

/** A copy of the plugin with `code` added to lib/holds.js. */
function pluginCopy(code) {
  const dir = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uw-hand-'))), 'ultimate-workflow');
  made.push(path.dirname(dir));
  fs.cpSync(h.PLUGIN, dir, { recursive: true });
  fs.appendFileSync(path.join(dir, 'lib', 'holds.js'), `\n${code}\n`);
  return { gate: path.join(dir, 'hooks', 'gate.js') };
}

test('G1: the hand level of a row decides warning or refusal at a commit', () => {
  const stops = pluginCopy("module.exports.rowOf(28).hand = 'stop';");
  const world = confirmedWorld();
  world.main.write('src/a.js', source(2));
  review(world);
  const head = world.main.head();
  const no = handCommit(world, { gate: stops.gate });
  assert.strictEqual(no.allow, false, no.text);
  assert.match(no.text, /Gate G7/);
  assert.strictEqual(world.main.head(), head);
  allowed(world);

  // The words of each warning come from its row.
  const words = pluginCopy("for (const r of module.exports.ROWS) { r.user = 'USERWORDS_' + r.rule + '_END'; r.agent = 'AGENTWORDS_' + r.rule + '_END'; }");
  const w = h.createWorld({ files: { ...FILES, 'test/old.test.js': "require('node:test')('MARK-old', () => { throw new Error('x'); });\n" } });
  w.main.write(w.planFile, planOf({ front: { tier: 'light', experts: '[security]' } }));
  w.confirm();
  w.main.commit('confirmed');
  assert.strictEqual(verify(w, '--full').status, 0, 'the old failure is recorded');
  w.main.write('src/a.js', source(2));
  w.main.write('memory.md', '# Memory\n\nSee [gone](gone.md).\n');
  review(w, { experts: ['security'], findings: [{ expert: 'security', file: 'src/a.js', line: 1, what: 'blocks', confidence: 'high', severity: 'high' }] });
  const deny = handCommit(w, { gate: words.gate });
  assert.strictEqual(deny.allow, false, deny.text);
  assert.ok(deny.text.includes('AGENTWORDS_30_END'), deny.text);
  review(w, { experts: ['security'] });
  const ok = handCommit(w, { gate: words.gate });
  assert.strictEqual(ok.allow, true, ok.text);
  for (const rule of ['1', '9', '28', '31']) assert.ok(ok.text.includes(`USERWORDS_${rule}_END`), `row ${rule}: ${ok.text}`);
});

// ---- rule 1 ------------------------------------------------------------------------------------

test('rule 1: a light plan commits with no plan confirmation and the warning names tier light', () => {
  const world = codeConfirmedWorld(planOf({ front: { tier: 'light' } }));
  assert.strictEqual(stateLib.parseFrontMatter(planOfWorld(world)).data.plan_confirmed, false);
  world.main.write('src/a.js', source(2));
  assert.strictEqual(verify(world, '--full').status, 0);
  review(world);
  const r = allowed(world);
  const line = r.text.split('\n').filter((l) => l.includes(rowOf(1).user));
  assert.strictEqual(line.length, 1, r.text);
  assert.match(line[0], /not asked/);
  assert.match(line[0], /tier: light/);
});

test('rule 1: a larger or unclear plan with no confirmation is still refused', () => {
  const rows = { 'no tier': {}, 'tier full': { tier: 'full' }, 'an unknown value': { tier: 'lightweight' }, 'an empty value': { tier: '' } };
  for (const [name, front] of Object.entries(rows)) {
    const world = h.createWorld({ files: FILES });
    world.main.write(world.planFile, planOf({ front }));
    const r = world.cli(['present', '--confirm', 'tests_confirmed', '--plan', world.planFile]);
    assert.strictEqual(r.status, 0, said(r));
    world.main.commit('tests only');
    world.main.write('src/a.js', source(2));
    assert.strictEqual(verify(world, '--full').status, 0, name);
    review(world);
    refused(world, /the plan is not confirmed/);
  }
});

// ---- rule 8 ------------------------------------------------------------------------------------

test('rule 8: the commit check and run start judge the same changed plan the same way', () => {
  const noRecord = (w) => w.main.write(w.planFile, planOfWorld(w).replace(/^confirmed_settings:.*\n/m, ''));
  const badRecord = (w) => w.main.write(w.planFile, stateLib.setFrontLine(planOfWorld(w), 'confirmed_settings', '{not json'));
  const rows = [
    ['a changed goal', false, (w) => change(w, 'The value is two.', 'The value is three.')],
    ['a reworded need', false, (w) => change(w, 'the user reads two', 'the user reads the number two')],
    ['a changed command', false, (w) => w.main.write(w.planFile, stateLib.setFrontLine(planOfWorld(w), 'test_command', 'node --test test/'))],
    ['a new setup command', false, (w) => w.main.write(w.planFile, stateLib.setFrontLine(planOfWorld(w), 'setup', 'node -p 1'))],
    ['a big question', false, (w) => change(w, '## Cards', '## Open questions\n\n- May the value be negative?\n\n## Cards')],
    ['changed tests', true, (w) => change(w, '- a gives two', '- a gives the number two')],
    ['changed tests that fail the tests check', false, (w) => change(w, '- a gives two\n  proves: N1', '- a gives two')],
    ['changed card prose', true, (w) => change(w, '- a: the value', '- a: the value, in one file')],
    ['no record and a changed goal', false, (w) => { noRecord(w); change(w, 'The value is two.', 'The value is three.'); }],
    ['an unreadable record and changed prose', false, (w) => { badRecord(w); change(w, 'the value changes', 'the value moves'); }],
    ['no record and an unchanged plan', true, noRecord],
    ['an unreadable record and an unchanged plan', true, badRecord],
  ];
  for (const [name, goesOn, edit] of rows) {
    const start = confirmedWorld();
    edit(start);
    start.main.commit('the changed plan');
    const answer = start.start({ refused: true }).answer;
    assert.strictEqual(answer.ok, goesOn, `run start, ${name}: ${answer.reason}`);

    const hand = confirmedWorld();
    edit(hand);
    hand.main.write('src/a.js', source(2));
    assert.strictEqual(hand.sh('node --test').status, 0);
    review(hand);
    const head = hand.main.head();
    const r = handCommit(hand);
    assert.strictEqual(r.allow, goesOn, `commit, ${name}: ${r.text}`);
    if (!goesOn) {
      assert.strictEqual(hand.main.head(), head, name);
      assert.match(r.text, /Confirmation: /, name);
      assert.doesNotMatch(r.text, /re-confirm when convenient/, name);
    } else assert.doesNotMatch(r.text, /re-confirm when convenient/, name);
  }
});

// ---- rule 28 -----------------------------------------------------------------------------------

test('rule 28: a missing, old, failed or related-only full test result is a warning by hand', () => {
  const failing = "require('node:test')('fails', () => { throw new Error('x'); });\n";
  const states = {
    missing: [{}, () => {}, 'no full test run is on record'],
    old: [{}, (w) => { assert.strictEqual(verify(w, '--full').status, 0); w.main.write('src/a.js', source(3)); }, 'the last passing full test run is old: the changes have changed since'],
    failed: [{}, (w) => { w.main.write('test/new.test.js', failing); assert.notStrictEqual(verify(w, '--full').status, 0); }, 'the last full test run failed'],
    'related only': [{}, (w) => { w.main.write('test/a.test.js', "require('node:test')('a', () => { require('../src/a.js'); });\n"); assert.strictEqual(verify(w).status, 0); assert.ok(w.main.exists('.ultimate-workflow/verify-related.json'), 'a related run is on record'); }, 'only the related tests ran: no full test run is on record'],
    'no test_command': [{ front: { test_command: '' } }, () => {}, 'the plan has no test_command, so no full test run can cover these changes'],
    'an unreadable record': [{}, (w) => w.main.write('.ultimate-workflow/verify.json', '{'), 'no full test result can be read'],
  };
  for (const [name, [opts, make, found]] of Object.entries(states)) {
    const world = confirmedWorld(opts);
    world.main.write('src/a.js', source(2));
    make(world);
    const bare = refused(world, /Gate G6/);
    assert.ok(bare.text.includes(warningOf(found)), `${name}: ${bare.text}`);
    review(world);
    const r = allowed(world);
    const lines = r.text.split('\n').filter((l) => l.startsWith(warningOf(found)));
    assert.strictEqual(lines.length, 1, `${name}: ${r.text}`);
    assert.match(lines[0], /does not block a commit by hand/, name);
    assert.doesNotMatch(r.text, /Gate G7/, name);
  }
});

test('rule 28: a run commit still needs a passing test of the exact changes', () => {
  const world = confirmedWorld();
  world.start();
  const commit = (...flags) => world.cli(['card-commit', '--plan', world.planFile, '--card', 'a', '--feature', 'f', ...flags]).json;
  const rows = {
    none: () => {},
    old: () => { assert.strictEqual(verify(world, '--full').status, 0); world.main.write('src/a.js', source(3)); },
    failed: () => { world.main.write('test/new.test.js', "require('node:test')('fails', () => { throw new Error('x'); });\n"); verify(world, '--full'); },
  };
  for (const [name, make] of Object.entries(rows)) {
    world.main.write('src/a.js', source(2));
    make();
    const head = world.main.head();
    for (const flags of [[], ['--full-at-end']]) {
      const r = commit(...flags);
      assert.strictEqual(r.ok, false, `${name}: ${JSON.stringify(r)}`);
      assert.strictEqual(r.gate, 'G7', name);
    }
    assert.strictEqual(world.main.head(), head, name);
  }
});

test('rule 28: the experts check runs the full tests first, shows a red result and goes on', () => {
  const text = flat(read('commands/experts.md'));
  const first = text.indexOf('verify.js" --full --if-stale');
  assert.ok(first !== -1 && first < text.indexOf('commands/review.md'), 'the full tests come before the review');
  assert.match(text, /A red result does not block[^.]*: show it to the user and go on/);
  assert.doesNotMatch(text, /fix them until they pass|A commit needs both/);

  const world = confirmedWorld();
  world.main.write('src/a.js', source(2));
  world.main.write('test/new.test.js', "require('node:test')('fails', () => { throw new Error('x'); });\n");
  const ran = verify(world, '--full', '--if-stale');
  assert.notStrictEqual(ran.status, 0, said(ran));
  assert.strictEqual(JSON.parse(world.main.read('.ultimate-workflow/verify.json')).passed, false);
  review(world);
  const r = allowed(world);
  assert.ok(r.text.includes(warningOf('the last full test run failed')), r.text);
});

// ---- rule 30 -----------------------------------------------------------------------------------

const VALUES = ['high', 'medium', 'low', undefined, 'High', 'unknown'];
const CELLS = VALUES.flatMap((confidence) => VALUES.map((severity) => ({ confidence, severity })));
// Written from the rule text, not read from the code: a finding is let through only when it is known not to be high on
// one of the two scales.
const expected = ({ confidence, severity }) => !['medium', 'low'].includes(confidence) && !['medium', 'low'].includes(severity);
const cellName = (c) => `confidence ${c.confidence}, severity ${c.severity}`;
const findingOf = (cell, extra) => ({ line: 1, what: `a fault, ${cellName(cell)}`, howItFails: 'it gives the wrong value', ...(cell.confidence ? { confidence: cell.confidence } : {}), ...(cell.severity ? { severity: cell.severity } : {}), ...extra });

test('rule 30: only a finding with high confidence and high severity blocks', () => {
  const world = confirmedWorld({ front: { experts: '[security]' } });
  let value = 1;
  const changed = () => world.main.write('src/a.js', source(++value));
  for (const cell of CELLS) {
    changed();
    review(world, { experts: ['security'], findings: [findingOf(cell, { expert: 'security', file: 'src/a.js' })] });
    if (expected(cell)) refused(world, /1 blocking finding/);
    else {
      const r = allowed(world);
      assert.ok(r.text.includes(`a fault, ${cellName(cell)}`), `${cellName(cell)} is listed: ${r.text}`);
    }
  }
  // One blocking finding among many.
  changed();
  const many = [{ confidence: 'high', severity: 'medium' }, { confidence: 'low', severity: 'high' }, { confidence: 'high', severity: 'high' }, { confidence: 'medium', severity: 'medium' }];
  review(world, { experts: ['security'], findings: many.map((c) => findingOf(c, { expert: 'security', file: 'src/a.js' })) });
  const r = refused(world, /1 blocking finding/);
  assert.match(r.text, /a fault, confidence high, severity high/);
  // A failed or half review is not a pass.
  changed();
  review(world, { experts: ['security'], failed: ['security'] });
  refused(world, /no review from security/);
});

const typeTest = "const test = require('node:test');\nconst assert = require('node:assert');\ntest('a is 2', () => assert.strictEqual(require('../src/a.js'), 2));\n";

/** A whole run of one card whose review gives `findings` (files outside the run, so no fix takes them). */
async function reviewedRun(cells) {
  const world = h.createWorld({ files: FILES });
  world.main.write(world.planFile, h.planText({ front: { test_command: 'node --test', test_related_command: 'node --test {tests}', experts: '[quality]' }, cards: [{ name: 'a', paths: ['src/a.js', 'test/a.test.js'] }] }));
  world.confirm();
  world.main.commit('the confirmed plan');
  const findings = cells.map((c) => findingOf(c, { file: `other/${CELLS.indexOf(c)}x.js` }));
  const done = await world.run(world.start(), h.standardModels({ cards: { a: { tests: { 'test/a.test.js': typeTest }, code: { 'src/a.js': source(2) } } }, findings: { quality: findings } }));
  assert.deepStrictEqual(done.result.counts, { committed: 1 }, done.result.summary);
  world.main.write('.ultimate-workflow/run/output.json', JSON.stringify({ result: done.result }));
  const finished = world.cli(['run-finish', '--output', '.ultimate-workflow/run/output.json', '--plan', world.planFile]);
  assert.strictEqual(finished.json && finished.json.ok, true, said(finished));
  assert.ok(done.result.reviewed && done.result.reviewed.ranges.length === 1, done.result.summary);
  const range = world.cli(['check', '--range', done.result.reviewed.ranges[0]]);
  const notice = world.main.read('.ultimate-workflow/run/f/notifications.jsonl').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((n) => n.kind === 'finished').pop();
  return { result: done.result, report: world.main.read(finished.json.report), range: range.json, notice };
}
const named = (text, cell) => new RegExp(`other/${CELLS.indexOf(cell)}x\\.js:1\\b`).test(text);

test("rule 30: the run's review uses the same blocking rule", async () => {
  // Every cell in one review: the run names exactly the blocking ones, and the check of the range holds the same open ones.
  const all = await reviewedRun(CELLS);
  const notReady = /NOT READY TO MERGE: [^\n]*/.exec(all.result.summary);
  assert.ok(notReady, all.result.summary);
  assert.match(notReady[0], new RegExp(`${CELLS.filter(expected).length} blocking findings? of the review`));
  assert.ok(all.range.reviewed, JSON.stringify(all.range));
  for (const cell of CELLS) {
    assert.strictEqual(named(notReady[0], cell), expected(cell), `${cellName(cell)}: ${notReady[0]}`);
    assert.strictEqual(all.range.open.some((f) => f.file === `other/${CELLS.indexOf(cell)}x.js`), expected(cell), `check --range, ${cellName(cell)}`);
    assert.ok(all.report.includes(`other/${CELLS.indexOf(cell)}x.js`), `the report lists ${cellName(cell)}`);
  }
  assert.match(all.report, /Do not merge this branch yet/);
  assert.match(all.notice.action, /do not merge yet/);

  // Non-blocking findings alone never make the run not ready, and the report lists each one.
  const rest = CELLS.filter((c) => !expected(c));
  const ready = await reviewedRun(rest);
  assert.doesNotMatch(ready.result.summary, /NOT READY|NOT REVIEWED/, ready.result.summary);
  assert.doesNotMatch(ready.report, /Do not merge/i);
  assert.match(ready.notice.action, /then merge uw\/run\/f/);
  assert.strictEqual(ready.range.ok, true, JSON.stringify(ready.range));
  for (const cell of rest) assert.ok(ready.report.includes(`other/${CELLS.indexOf(cell)}x.js`), cellName(cell));

  // One blocking finding alone is never ready.
  for (const cell of [{ confidence: 'high', severity: undefined }, { confidence: 'High', severity: 'high' }]) {
    const own = CELLS.find((c) => c.confidence === cell.confidence && c.severity === cell.severity);
    const one = await reviewedRun([own]);
    assert.match(one.result.summary, /NOT READY TO MERGE: 1 blocking finding of the review/, `${cellName(own)}: ${one.result.summary}`);
    assert.match(one.notice.action, /do not merge yet/);
  }
});

test("rule 30: the run's review honors a dismissal that resolve wrote, as the commit check does", async () => {
  const world = h.createWorld({ files: FILES });
  world.main.write(world.planFile, h.planText({ front: { test_command: 'node --test', test_related_command: 'node --test {tests}', experts: '[quality]' }, cards: [{ name: 'a', paths: ['src/a.js', 'test/a.test.js'] }] }));
  world.confirm();
  world.main.commit('the confirmed plan');
  const found = (extra = {}) => ({ file: 'other/x.js', line: 1, what: 'MARK-DISMISSED gives the wrong value', howItFails: 'it gives the wrong value', confidence: 'high', severity: 'high', ...extra });
  const reportOf = (result) => {
    world.main.write('.ultimate-workflow/run/output.json', JSON.stringify({ result }));
    const finished = world.cli(['run-finish', '--output', '.ultimate-workflow/run/output.json', '--plan', world.planFile]);
    assert.strictEqual(finished.json && finished.json.ok, true, said(finished));
    return world.main.read(finished.json.report);
  };
  const notice = () => world.main.read('.ultimate-workflow/run/f/notifications.jsonl').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((n) => n.kind === 'finished').pop();
  /** One more session of the run: the review reports `findings` again. */
  const resume = async (findings) => (await world.run(world.start({ resume: true }), h.standardModels({ findings: { quality: findings } }))).result;

  // An agent cannot dismiss its own finding: a field of its answer is no record of the resolve command.
  const forged = { dismissed: 'the reviewer says it is fine', waived: true };
  const first = (await world.run(world.start(), h.standardModels({ cards: { a: { tests: { 'test/a.test.js': typeTest }, code: { 'src/a.js': source(2) } } }, findings: { quality: [found(forged)] } }))).result;
  assert.match(first.summary, /NOT READY TO MERGE: 1 blocking finding/, first.summary);
  assert.doesNotMatch(reportOf(first), /dismissed by the user|the reviewer says it is fine/);

  // The user dismisses it, with the id that the check of the range gives.
  const open = world.cli(['check', '--range', first.reviewed ? first.reviewed.ranges[0] : `${first.base}..HEAD`]).json.open;
  assert.strictEqual(open.length, 1, JSON.stringify(open));
  const dismissed = world.cli(['resolve', '--id', open[0].id, '--reason', 'MARK-REASON the user leaves it open']);
  assert.strictEqual(dismissed.status, 0, said(dismissed));

  // A resume on the same work records the saved review again, and the dismissal holds.
  const again = await resume([found()]);
  assert.doesNotMatch(again.summary, /NOT READY|NOT REVIEWED/, again.summary);
  assert.ok(again.reviewed && again.reviewed.ranges.length === 1, again.summary);
  const checked = world.cli(['check', '--range', again.reviewed.ranges[0]]).json;
  assert.strictEqual(checked.ok, true, JSON.stringify(checked));
  assert.match(notice().action, /then merge uw\/run\/f/);
  const report = reportOf(again);
  assert.doesNotMatch(report, /Do not merge/i);
  const line = report.split('\n').find((l) => l.includes('MARK-DISMISSED'));
  assert.ok(line && /dismissed by the user: MARK-REASON/.test(line), report);

  // Another finding in the same file is not dismissed with it.
  world.main.write('.ultimate-workflow/run/f/run.json', JSON.stringify({ ...JSON.parse(world.main.read('.ultimate-workflow/run/f/run.json')), reviewedHead: '', reviewed: null }));
  // This one reviews again, and writes the path of the dismissed finding another way: the same id rule.
  const other = await resume([found({ file: './other/x.js' }), found({ what: 'MARK-OTHER loses the value' })]);
  assert.match(other.summary, /NOT READY TO MERGE: 1 blocking finding/, other.summary);
});

test('rule 30: the agent repairs a blocking finding without a question and asks only to leave it open', () => {
  const text = flat(read('commands/review.md'));
  const part = text.slice(text.indexOf('## Blocking findings'), text.indexOf('## When it returns'));
  assert.ok(part.length > 100, 'the section is there');
  assert.match(part, /high confidence and high severity/);
  assert.match(part, /Repair it without a question/);
  assert.match(part, /Ask the user only to leave it open/);
  assert.match(part, /Repair or list/);
  assert.doesNotMatch(part, /stop and ask: fix it, or dismiss it/);
  assert.match(part, /Only when the user says to, in their words/);
  assert.match(part, /Never dismiss a finding on your own authority/);
  const check = flat(read('commands/experts.md'));
  assert.match(check, /Blocking findings/);
  assert.doesNotMatch(check, /Raise each finding to the user and wait/);
  assert.doesNotMatch(flat(read('commands/feature.md')), /an open high-confidence finding/);
});

// ---- rule 31 -----------------------------------------------------------------------------------

const topic = (desc) => `---\ndescription: ${desc}\nread_when:\n  paths:\n    - src/**\n---\n\n# ${desc}\n\nbody\n`;
const MEMORY = { 'memory/a.md': topic('Topic A.'), 'memory.md': memoryLib.renderIndex('# Memory\n', { 'memory/a.md': topic('Topic A.') }) };
const PROBLEMS = {
  'a stale index': [(w) => w.main.write('memory/b.md', topic('Topic B.')), /memory\/b\.md is missing from the index/],
  'a broken header': [(w) => w.main.write('memory/a.md', topic('Topic A.').replace('description:', 'colour: blue\ndescription:')), /invalid header/],
  'a malformed index': [(w) => w.main.write('memory.md', '# Memory\n\n<!-- uw:memory-index:start -->\n- [A](memory/a.md)\n'), /the memory could not be read/],
};

test('rule 31: a memory problem never blocks a commit and is shown as a warning', () => {
  for (const [name, [make, wanted]] of Object.entries(PROBLEMS)) {
    for (const docsOnly of [true, false]) {
      const world = confirmedWorld({ files: MEMORY });
      make(world);
      if (!docsOnly) {
        world.main.write('src/a.js', source(2));
        assert.strictEqual(verify(world, '--full').status, 0);
        review(world);
      }
      const r = allowed(world, docsOnly ? { outcome: 'exempt' } : {});
      const lines = r.text.split('\n').filter((l) => wanted.test(l));
      assert.ok(lines.some((l) => l.includes(rowOf(31).user)), `${name}, docs only ${docsOnly}: ${r.text}`);
    }
  }
});

test('rule 31: the experts check and a run commit rebuild an old index', () => {
  // The experts check: the index is rebuilt before the review hash is taken, so the review stays current.
  const world = confirmedWorld({ files: MEMORY });
  world.main.write('memory/b.md', topic('Topic B.'));
  world.main.write('src/a.js', source(2));
  const prep = world.cli(['prepare', '--range', 'working', '--delta']);
  assert.strictEqual(prep.status, 0, said(prep));
  assert.strictEqual(prep.json.memoryIndex, 'rebuilt');
  assert.match(world.main.read('memory.md'), /memory\/b\.md/);
  world.main.write('.ultimate-workflow/run/lane.json', JSON.stringify({ ok: true, expertLane: { stage: 'review', selected: [], ran: [], recheck: true, findings: [] } }));
  assert.strictEqual(world.cli(['record', '--stage', 'review', '--plan', world.planFile, '--result', '.ultimate-workflow/run/lane.json']).status, 0);
  const r = allowed(world);
  assert.ok(!r.text.includes(rowOf(31).user), r.text);
  assert.ok(world.main.filesOf(r.commit).includes('memory.md'));
  assert.match(flat(read('commands/experts.md')), /memoryIndex/);

  // An index that cannot be rebuilt is a warning of the experts check, and the check goes on.
  const bad = confirmedWorld({ files: MEMORY });
  PROBLEMS['a malformed index'][0](bad);
  const answer = bad.cli(['prepare', '--range', 'working', '--delta']);
  assert.strictEqual(answer.status, 0, said(answer));
  assert.strictEqual(answer.json.memoryIndex, undefined);
  assert.ok((answer.json.memoryWarnings || []).length > 0, answer.stdout);

  // A run commit holds the new index, also when the index was old before the card.
  const rows = {
    'made old by the card': [(w) => w.main.write('memory/b.md', topic('Topic B.')), () => {}, null],
    'old before the card': [(w) => w.main.write('memory/a.md', `${topic('Topic A.')}more\n`), (w) => w.main.write('memory.md', memoryLib.renderIndex('# Memory\n', {})), null],
    'a broken header': [PROBLEMS['a broken header'][0], () => {}, /invalid header/],
    'a malformed index': [PROBLEMS['a malformed index'][0], () => {}, /the memory could not be read/],
  };
  for (const [name, [byCard, before, warning]] of Object.entries(rows)) {
    const run = confirmedWorld({ files: MEMORY });
    before(run);
    if (run.main.status().length > 0) run.main.commit('an old index');
    run.start();
    byCard(run);
    run.main.write('src/a.js', source(2));
    assert.strictEqual(verify(run, '--full').status, 0);
    const done = run.cli(['card-commit', '--plan', run.planFile, '--card', 'a', '--feature', 'f']).json;
    assert.strictEqual(done.ok, true, `${name}: ${JSON.stringify(done)}`);
    if (!warning) {
      assert.ok(run.main.filesOf('HEAD').includes('memory.md'), name);
      assert.deepStrictEqual(memoryLib.workingProblems(run.main.dir), [], name);
    }
    run.main.write('.ultimate-workflow/run/result.json', JSON.stringify({ ok: true, feature: 'f', branch: 'uw/run/f', base: 'abc', cards: [{ card: 'a', status: 'committed' }], review: { ran: false }, harvest: { ran: false } }));
    const reported = run.cli(['run-report', '--result', '.ultimate-workflow/run/result.json']).json;
    // What the card commit said. The warnings of run-start stand beside it, as the memory was at the start.
    const lines = run.main.read(reported.report).split('\n').filter((l) => l.startsWith('- card a: commit check: ') && l.includes(rowOf(31).user));
    if (warning) assert.ok(lines.some((l) => warning.test(l)), `${name}: ${lines.join(' / ')}`);
    else assert.deepStrictEqual(lines, [], name);
  }
});

/** Every file of the tree outside git's own folder, with its bytes. */
function treeBytes(dir, skip) {
  const out = {};
  (function walk(at) {
    for (const e of fs.readdirSync(at, { withFileTypes: true })) {
      if (e.name === '.git') continue;
      const full = path.join(at, e.name);
      const rel = path.relative(dir, full).split(path.sep).join('/');
      if (e.isDirectory()) walk(full);
      else if (rel !== skip) out[rel] = fs.readFileSync(full).toString('base64');
    }
  })(dir);
  return out;
}

test('rule 31: the commit hook writes no file', () => {
  const world = confirmedWorld({ files: MEMORY });
  world.main.write('memory/b.md', topic('Topic B.'));
  world.main.write('src/a.js', source(2));
  assert.strictEqual(verify(world, '--full').status, 0);
  review(world);
  const status = world.main.status();
  const bytes = treeBytes(world.main.dir, stateLib.COMMIT_STAMP.split(path.sep).join('/'));
  const payload = JSON.stringify({ cwd: world.main.dir, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'git add -A && git commit -q -m x' } });
  const r = spawnSync(process.execPath, [GATE], { cwd: world.main.dir, env: world.env, input: payload, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /memory\/b\.md is missing from the index/);
  assert.doesNotMatch(r.stdout, /"deny"/);
  assert.deepStrictEqual(treeBytes(world.main.dir, stateLib.COMMIT_STAMP.split(path.sep).join('/')), bytes);
  assert.deepStrictEqual(world.main.status(), status);
});

// ---- rule 9 ------------------------------------------------------------------------------------

test('rule 9: a commit by hand shows the recorded old failures', () => {
  const world = confirmedWorld({ files: { 'test/old.test.js': "require('node:test')('MARK-old-test', () => { throw new Error('x'); });\n" } });
  assert.strictEqual(verify(world, '--full').status, 0, 'the first run by hand records the old failure');
  world.main.write('src/a.js', source(2));
  assert.strictEqual(verify(world, '--full').status, 0);
  review(world);
  const r = allowed(world);
  const lines = r.text.split('\n').filter((l) => l.includes(rowOf(9).user));
  assert.strictEqual(lines.length, 1, r.text);
  assert.match(lines[0], /MARK-old-test/);
});

test('rule 9: the build command records old failures with no question', () => {
  const text = flat(read('commands/build.md'));
  assert.match(text, /verify\.js" --baseline --plan/);
  assert.match(text, /Code records them with no question/);
  assert.match(text, /Stop only when the tests cannot run or the failures have no names/);
  assert.doesNotMatch(text, /do these count as known failures|Never accept them yourself|accept the user did not give/);
});
