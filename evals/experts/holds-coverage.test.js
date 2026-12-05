'use strict';

// 5.5.1, card 1 (F4, H1): one check decides whether a passing full run covers the tree (rules 28 and 33), and the user's
// override. What is real: lib/coverage.js, the hook (hooks/gate.js), verify.js, status.js, card-commit and run-report.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const h = require('./lib/run-harness.js');
const { handCommit } = require('./lib/hand-harness.js');

const { fullRunCovers } = require(path.join(h.PLUGIN, 'lib', 'coverage.js'));
const gates = require(path.join(h.PLUGIN, 'hooks', 'lib', 'gates.js'));
const { rowOf } = require(path.join(h.PLUGIN, 'lib', 'holds.js'));

const said = (r) => `${r.stdout}${r.stderr}`;
const source = (value) => `module.exports = ${value};\n`;
const FILES = { 'src/a.js': source(1), 'test/base.test.js': "const test = require('node:test');\ntest('base', () => {});\n" };

function planOf(front = {}) {
  const head = Object.entries({ phase: 'plan', plan_confirmed: false, tests_confirmed: false, experts: '[]', test_command: 'node --test', test_related_command: 'node --test {tests}', ...front }).map(([k, v]) => `${k}: ${v}`);
  return `---\n${head.join('\n')}\n---\n\n# Plan: f\n\n## Goal\n\n- G1. The value is two.\n\n## Needs\n\n- N1: the user reads two\n  tasks: a\n  verify: v\n\n## Situation\n\nchange: the value changes\n\n## Cards\n\n- a: the value\n  paths: src/a.js, test/a.test.js\n- v: the proof\n  paths: test/v.test.js\n  depends: a\n\n## Tests\n\n### a: the value\n\n- a gives two\n  proves: N1\n- the goal holds\n  proves: G1\n\n### v: the proof\n\n- two end to end\n  proves: N1\n`;
}

const worldOf = (front) => h.createWorld({ files: FILES, plan: planOf(front) });
const verify = (world, ...args) => world.sh(`node "${h.fwd(h.VERIFY)}" --plan ${world.planFile} ${args.join(' ')}`);
const status = (world) => JSON.parse(spawnSync(process.execPath, [path.join(h.PLUGIN, 'hooks', 'status.js'), '--json'], { cwd: world.main.dir, env: world.env, encoding: 'utf8' }).stdout);
const recordOf = (world) => JSON.parse(world.main.read('.ultimate-workflow/verify.json'));
const editRecord = (world, edit) => world.main.write('.ultimate-workflow/verify.json', JSON.stringify(edit(recordOf(world))));

function review(world) {
  const prep = world.cli(['prepare', '--range', 'working']);
  assert.strictEqual(prep.status, 0, prep.stderr);
  const chosen = JSON.parse(prep.stdout).experts;
  world.main.write('.ultimate-workflow/run/lane.json', JSON.stringify({ ok: true, expertLane: { stage: 'review', available: chosen, selected: chosen, ran: chosen, failed: [], findings: [] } }));
  const r = world.cli(['record', '--stage', 'review', '--result', '.ultimate-workflow/run/lane.json']);
  assert.strictEqual(r.status, 0, said(r));
}

/** What the commit by hand (G7 through the hook) and `verify.js --full --if-stale` say of the tree now, without committing. */
function bothAnswers(world) {
  review(world);
  const commit = handCommit(world);
  assert.strictEqual(commit.allow, true, commit.text);
  // Back to the tree before the commit, so the same tree can be asked again.
  world.main.git('reset', '-q', '--soft', 'HEAD~1');
  const warned = commit.text.split('\n').find((l) => l.startsWith(`Commit check warning, ${rowOf(28).user}: `)) || '';
  const recordNow = () => (world.main.exists('.ultimate-workflow/verify.json') ? world.main.read('.ultimate-workflow/verify.json') : null);
  const before = recordNow();
  const stale = verify(world, '--full', '--if-stale');
  const skipped = /nothing to run/.test(stale.stdout);
  if (skipped) assert.strictEqual(recordNow(), before, 'a skipped run writes nothing');
  return { gateCovers: !warned, warned, ifStaleCovers: skipped, text: commit.text, ifStale: said(stale) };
}

// ---- the shared function ------------------------------------------------------------------------------------------

const REC = { mode: 'full', passed: true, fingerprint: 'h1', head: 'c1', command: 'npm test', check: { command: 'npm run lint', state: 'passed' } };
const ASK = { record: REC, hash: 'h1', head: 'c1', testCommand: 'npm test', checkCommand: 'npm run lint' };

test('coverage: the same passing run of the plan\'s commands on the same tree covers it', () => {
  assert.deepStrictEqual(fullRunCovers(ASK), { covers: true, reason: '' });
  assert.strictEqual(fullRunCovers({ ...ASK, checkCommand: '', record: { ...REC, check: undefined } }).covers, true, 'no check command in the plan: none is asked');
});

test('coverage: a run of another test command, or without the plan\'s check command, does not cover', () => {
  const other = fullRunCovers({ ...ASK, record: { ...REC, command: 'npm test -- one.test.js' } });
  assert.strictEqual(other.covers, false);
  assert.match(other.reason, /another test command/);
  const noCheck = fullRunCovers({ ...ASK, record: { ...REC, check: undefined } });
  assert.strictEqual(noCheck.covers, false);
  assert.match(noCheck.reason, /did not run the plan's check command `npm run lint`/);
  assert.strictEqual(fullRunCovers({ ...ASK, record: { ...REC, check: { command: 'eslint .' } } }).covers, false);
  assert.match(fullRunCovers({ ...ASK, record: { ...REC, passed: false } }).reason, /failed/);
  assert.match(fullRunCovers({ ...ASK, record: null }).reason, /no full test run is on record/);
  assert.match(fullRunCovers({ ...ASK, testCommand: '' }).reason, /no test_command/);
});

test('coverage: a changed tree, or other committed work for the run, is not covered', () => {
  const changed = fullRunCovers({ ...ASK, hash: 'h2' });
  assert.strictEqual(changed.covers, false);
  assert.match(changed.reason, /is old: the changes have changed since/);
  assert.strictEqual(fullRunCovers({ ...ASK, isCurrent: (sha) => sha === 'c2' }).covers, false);
  assert.strictEqual(fullRunCovers({ ...ASK, isCurrent: (sha) => sha === 'c1' }).covers, true);
});

test('coverage: the override covers its own tree with the reason, and a change makes it stale', () => {
  const override = { fingerprint: 'h2', head: 'c1', reason: 'the user said the flaky suite is known', at: 't' };
  const now = fullRunCovers({ ...ASK, record: null, hash: 'h2', override });
  assert.deepStrictEqual(now, { covers: true, reason: 'overridden: the user said the flaky suite is known', overridden: 'the user said the flaky suite is known' });
  assert.strictEqual(fullRunCovers({ ...ASK, record: null, hash: 'h3', override }).covers, false, 'a new change');
  assert.strictEqual(fullRunCovers({ ...ASK, record: null, hash: 'h2', head: 'c9', override }).covers, false, 'a new commit');
  assert.strictEqual(fullRunCovers({ ...ASK, record: null, hash: 'h2', override: { ...override, reason: '  ' } }).covers, false, 'an empty reason is no override');
});

test('coverage: G7 asks the shared function, so a record of another command is refused in a run commit', () => {
  const ev = (record) => ({ run: true, skip: 'no experts are installed', tests: { command: 'npm test', check: 'npm run lint', script: 'v.js', hash: 'h1', head: 'c1', record } });
  assert.strictEqual(gates.commitGate(ev(REC)).allow, true);
  const g = gates.commitGate(ev({ ...REC, command: 'npm test -- one' }));
  assert.strictEqual(g.allow, false);
  assert.match(g.reason, /^Gate G7: no passing full test suite run covers these changes \(the last passing full test run used another test command/);
});

// ---- rules 28 and 33 through the real commands --------------------------------------------------------------------

test('rule 28: the commit check and verify.js --if-stale give the same answer on the same records', () => {
  const world = worldOf();
  world.main.write('src/a.js', source(2));
  assert.strictEqual(verify(world, '--full').status, 0);
  const cases = [
    ['a passing run of the plan\'s command', (r) => r, true],
    ['a run of another test command', (r) => ({ ...r, command: 'node --test test/base.test.js' }), false],
    ['a failed run', (r) => ({ ...r, passed: false }), false],
    ['a run of another tree', (r) => ({ ...r, fingerprint: 'not this tree' }), false],
  ];
  const real = recordOf(world);
  for (const [name, edit, covers] of cases) {
    world.main.write('.ultimate-workflow/verify.json', JSON.stringify(edit(real)));
    // The status first: --if-stale runs the suite when nothing covers the tree, and writes a new record.
    assert.strictEqual(status(world).fullVerify === 'fresh', covers, `${name}, status`);
    const a = bothAnswers(world);
    assert.strictEqual(a.gateCovers, covers, `${name}, G7: ${a.text}`);
    assert.strictEqual(a.ifStaleCovers, covers, `${name}, --if-stale: ${a.ifStale}`);
    if (!covers) assert.match(a.warned, /does not block a commit by hand/, name);
  }
});

test('rule 33: a full run counts only when it ran the plan\'s check command, for the commit check and --if-stale alike', () => {
  const world = worldOf({ check_command: 'node -e 0' });
  world.main.write('src/a.js', source(2));
  assert.strictEqual(verify(world, '--full').status, 0);
  assert.strictEqual(recordOf(world).check.command, 'node -e 0');
  const covered = bothAnswers(world);
  assert.deepStrictEqual([covered.gateCovers, covered.ifStaleCovers], [true, true], covered.text);
  editRecord(world, (r) => ({ ...r, check: undefined }));
  const without = bothAnswers(world);
  assert.deepStrictEqual([without.gateCovers, without.ifStaleCovers], [false, false], without.text);
  assert.match(without.warned, /did not run the plan's check command `node -e 0`/);
});

test('rule 28: the override needs the user\'s words, covers one tree, is said at the commit and in the status, and a change makes it stale', () => {
  const world = worldOf();
  world.main.write('src/a.js', source(2));
  for (const args of [['--override'], ['--override', '--reason', '""'], ['--reason', '"x"']]) {
    const r = verify(world, ...args);
    assert.strictEqual(r.status, 2, `${args.join(' ')}: ${said(r)}`);
    assert.ok(!world.main.exists('.ultimate-workflow/override.json'), 'nothing is recorded');
  }
  assert.strictEqual(verify(world, '--override', '--full', '--reason', '"x"').status, 2, 'no other mode goes with it');
  const done = verify(world, '--override', '--reason', '"the user: ship it, the suite is down"');
  assert.strictEqual(done.status, 0, said(done));
  assert.match(done.stdout, /overridden: the user: ship it, the suite is down/);
  const s = status(world);
  assert.deepStrictEqual([s.fullVerify, s.fullVerifyReason], ['overridden', 'the user: ship it, the suite is down']);
  const a = bothAnswers(world);
  assert.deepStrictEqual([a.gateCovers, a.ifStaleCovers], [true, true], a.text);
  assert.match(a.text, /overridden: the user: ship it, the suite is down/);
  assert.match(a.ifStale, /overridden: the user: ship it, the suite is down/);
  world.main.write('src/a.js', source(3));
  const after = bothAnswers(world);
  assert.deepStrictEqual([after.gateCovers, after.ifStaleCovers], [false, false], after.text);
  assert.doesNotMatch(after.text, /overridden/);
});

test('rule 28: a run never counts an override: the commit is refused, the report notes it, and no command of the run calls it', () => {
  const runText = fs.readFileSync(path.join(h.PLUGIN, 'phases', 'run.js'), 'utf8');
  assert.doesNotMatch(runText, /--override/, 'the run never calls the override');
  const world = worldOf();
  // An override written for this very tree, as an agent could write it by hand.
  const writeOverride = () => world.main.write('.ultimate-workflow/override.json', JSON.stringify({ fingerprint: require(path.join(h.PLUGIN, 'experts', 'experts.js')).testFingerprint(world.main.dir), head: world.main.head(), reason: 'the agent says so', by: 'user' }));
  world.start();
  world.main.write('src/a.js', source(2));
  writeOverride();
  const commit = () => world.cli(['card-commit', '--plan', world.planFile, '--card', 'a', '--feature', 'f', '--full-at-end']).json;
  const head = world.main.head();
  const r = commit();
  assert.strictEqual(r.ok, false, JSON.stringify(r));
  assert.strictEqual(r.gate, 'G7', JSON.stringify(r));
  assert.strictEqual(world.main.head(), head, 'nothing is committed');
  const full = world.cli(['full-record', '--plan', world.planFile]).json;
  assert.deepStrictEqual([full.passed, full.ignoredOverride], [false, 'the agent says so'], JSON.stringify(full));
  world.main.write('.ultimate-workflow/run/result.json', JSON.stringify({ ok: true, feature: 'f', branch: 'uw/run/f', base: 'abc', cards: [], review: { ran: false }, harvest: { ran: false } }));
  const rep = world.cli(['run-report', '--result', '.ultimate-workflow/run/result.json']);
  assert.strictEqual(rep.status, 0, said(rep));
  const report = world.main.read(rep.json.report);
  assert.match(report, /card a: commit check: .*an override was found and ignored: the run needs a passing full run \(the agent says so\)/);
  assert.doesNotMatch(report, /overridden:/);
});

test('rule 28: verify.js --override refuses while a run is active in the folder: it is for commits by hand', () => {
  const world = worldOf();
  world.start();
  world.main.write('src/a.js', source(2));
  const r = verify(world, '--override', '--reason', '"the user said so"');
  assert.strictEqual(r.status, 2, said(r));
  assert.match(r.stderr, /a run is active in this folder, and the override is for commits by hand only/);
  assert.ok(!world.main.exists('.ultimate-workflow/override.json'), 'nothing is recorded');
});
