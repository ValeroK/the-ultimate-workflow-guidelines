'use strict';

// Rule 9: a test that fails on the base tree before the work starts is old, whatever the plan says about it. The plan
// is the real one of Run 2a, whose lines 139 and 280 name the old failing test (the run excluded it and ended "not ready").

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const h = require('./lib/run-harness.js');

const VERIFY = path.join(h.PLUGIN, 'hooks', 'verify.js');
const verify = require(VERIFY);
const REAL = path.join(__dirname, 'fixtures', 'real-plans', 'run2a-PLAN-fr-price.md');
const OLD = 'tests/unit/test_zz_old_failure.py::test_old_failure_of_the_test_copy';
const NEW = 'tests/unit/test_money.py::test_fr_abbreviation_is_not_multiplied_by_100';

const made = [];
process.on('exit', () => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});
const git = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });

// The suite prints pytest's summary lines for the names in fails.txt and exits 1 when there are any.
const SUITE = [
  "const fs = require('fs')",
  "const names = fs.existsSync('fails.txt') ? fs.readFileSync('fails.txt', 'utf8').split('\\n').filter(Boolean) : []",
  "for (const n of names) console.log('FAILED ' + n + ' - assert 1 == 2')",
  "console.log(names.length + ' failed, 1755 passed in 9.12s')",
  'process.exit(names.length ? 1 : 0)',
].join('\n');

/** The real plan with its run commands made local: same lines, same line numbers. */
function realPlan({ test = 'node suite.js' } = {}) {
  return fs.readFileSync(REAL, 'utf8')
    .replace(/^setup: .*$/m, 'setup:')
    .replace(/^test_command: .*$/m, `test_command: ${test}`)
    .replace(/^check_command: .*$/m, 'check_command:');
}

function repo({ fails = [OLD], plan = realPlan(), where = 'PLAN-fr-price.md' } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uw-known-')));
  made.push(dir);
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'core.autocrlf', 'false');
  git(dir, 'config', 'user.email', 't@t');
  git(dir, 'config', 'user.name', 't');
  fs.writeFileSync(path.join(dir, 'suite.js'), `${SUITE}\n`);
  fs.writeFileSync(path.join(dir, '.gitignore'), 'fails.txt\n.ultimate-workflow/\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
  fs.mkdirSync(path.dirname(path.join(dir, where)), { recursive: true });
  fs.writeFileSync(path.join(dir, where), plan);
  fs.writeFileSync(path.join(dir, 'fails.txt'), fails.map((n) => `${n}\n`).join(''));
  return dir;
}
const run = (dir, args) => spawnSync(process.execPath, [VERIFY, ...args], { cwd: dir, encoding: 'utf8' });
const baseline = (dir) => JSON.parse(fs.readFileSync(path.join(dir, '.ultimate-workflow', 'baseline.json'), 'utf8'));
const read = (dir, file) => fs.readFileSync(path.join(dir, file), 'utf8');

test('the real plan of Run 2a names the old failing test on lines 139 and 280, outside any Known failures list', () => {
  const lines = fs.readFileSync(REAL, 'utf8').split('\n');
  for (const n of [139, 280]) assert.ok(lines[n - 1].includes(OLD), `line ${n}: ${lines[n - 1].slice(0, 80)}`);
  assert.doesNotMatch(lines.join('\n'), /^## Known failures/m);
});

test('run start records the old failing test as old, though the plan names it', () => {
  const dir = repo();
  const r = run(dir, ['--baseline', '--plan', 'PLAN-fr-price.md']);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.deepStrictEqual(baseline(dir).failures, [OLD]);
  assert.deepStrictEqual(verify.knownListOf(read(dir, 'PLAN-fr-price.md')), [OLD], 'listed in the plan under Known failures');
  // It does not block: a later full run with only that failure passes.
  const full = run(dir, ['--full', '--plan', 'PLAN-fr-price.md']);
  assert.strictEqual(full.status, 0, full.stdout);
  assert.match(full.stdout, /1 known failure .* and 0 new/);
});

test('by hand, the first full run records it as old too, and a later new failure is the work\'s', () => {
  const dir = repo();
  const first = run(dir, ['--full', '--plan', 'PLAN-fr-price.md']);
  assert.deepStrictEqual(baseline(dir).failures, [OLD], first.stdout);
  fs.writeFileSync(path.join(dir, 'fails.txt'), `${OLD}\n${NEW}\n`);
  const full = run(dir, ['--full', '--plan', 'PLAN-fr-price.md']);
  assert.notStrictEqual(full.status, 0, full.stdout);
  assert.match(full.stdout, new RegExp(`not in the accepted baseline:\\n  - ${NEW.replace(/\./g, '\\.')}`));
});

test('a card does not close while its own named test fails, also when that test is on the known list', async () => {
  const PRICE = "const test = require('node:test');\nconst assert = require('node:assert');\ntest('price is rounded', () => assert.strictEqual(require('../src/price.js')(1.4), 1));\n";
  // A second old failure that imports the same source, so the related run takes it in. It is not the work of the card.
  const OTHER = "const test = require('node:test');\nconst assert = require('node:assert');\ntest('an old failure of another task', () => assert.strictEqual(typeof require('../src/price.js'), 'string'));\n";
  /** One run of card a, whose code round writes `body` into src/price.js. */
  const buildWith = async (body, { others = {}, old = ['price is rounded'] } = {}) => {
    const world = h.createWorld({ files: { 'src/price.js': 'module.exports = (x) => x;\n', 'test/price.test.js': PRICE, ...others } });
    const plan = h.planText({ front: { test_command: 'node --test', test_related_command: 'node --test {tests}' }, cards: [{ name: 'a', paths: ['src/price.js', 'test/price.test.js'] }] });
    world.main.write(world.planFile, plan.replace('- card a works', '- `price is rounded` passes\n  file: test/price.test.js'));
    world.confirm();
    world.main.commit('the confirmed plan');
    const started = world.start();
    assert.deepStrictEqual([...baseline(world.main.dir).failures].sort(), old, 'the tests are on the accepted list');
    const done = await world.run(started, h.standardModels({
      cards: { a: { tests: { 'test/price.test.js': PRICE }, code: (agent, round) => agent.edit({ 'src/price.js': `module.exports = ${body};\n// round ${round}\n` }) } },
      // The root-cause step of a loop that repeats its failing test.
      override: (agent) => (/^diagnose-\d+$/.test(agent.role) ? { cause: 'the price is not rounded', signature: 'price', suggestedFix: 'round it', confidence: 'low', kind: 'fix', evidence: 'the failing test', whyNotFixed: 'the code does not round', plan: 'round the price' } : undefined),
    }));
    return { world, done, entry: done.result.cards.find((c) => c.card === 'a') };
  };

  const red = await buildWith('(x) => x * 1');
  assert.notStrictEqual(red.entry.status, 'committed', red.done.result.summary);
  assert.match(JSON.stringify(red.entry), /price is rounded/);
  assert.doesNotMatch(red.world.main.git('log', '--format=%s', 'uw/run/f'), /^card a/m);

  const repaired = await buildWith('(x) => Math.round(x)', { others: { 'test/other.test.js': OTHER }, old: ['an old failure of another task', 'price is rounded'] });
  assert.strictEqual(repaired.entry.status, 'committed', repaired.done.result.summary);
});

test('an old failure of a pytest case with parameters is not excused when the running card names the test', () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uw-known-')));
  const file = path.join(dir, 'PLAN-p.md');
  const plan = h.planText({ cards: [{ name: 'a', paths: ['tests/test_price.py'] }] });
  fs.writeFileSync(file, plan.replace('- card a works', '- `test_price` passes').replace(/^(- a: .*)$/m, '$1\n  status: running'));
  const failures = ['tests/test_price.py::test_price[fr]', 'tests/test_price.py::test_price[a::b]', 'tests/test_x.py::test_other[fr]'];
  assert.deepStrictEqual(verify.withoutOwnTests({ failures }, file).failures, ['tests/test_x.py::test_other[fr]']);
  fs.rmSync(dir, { recursive: true, force: true });
});

// Seen in a real run of 5.10.0 (2026-12-29): `pytest && node --test`, with one old failure in pytest, passed broken web code.
const WEB = "delete process.env.NODE_TEST_CONTEXT; require('node:test')('the web text', () => require('node:assert')(!require('fs').existsSync('web-broken.txt')));\n";
const twoParts = (command) => {
  const dir = repo({ plan: realPlan({ test: command }) });
  fs.writeFileSync(path.join(dir, 'web.js'), WEB);
  fs.appendFileSync(path.join(dir, '.gitignore'), 'web-broken.txt\n');
  git(dir, 'add', 'web.js', '.gitignore');
  git(dir, 'commit', '-q', '-m', 'web');
  return dir;
};

test('an old failure that stops the test command before its last part is not recorded as old, and the run start says how to write the command', () => {
  for (const command of ['node suite.js && node web.js', 'node suite.js || exit 1; node web.js', 'cd . && node suite.js || exit 1; node web.js', "env sh -c 'node suite.js && node web.js'"]) {
    const dir = twoParts(command);
    const r = run(dir, ['--baseline', '--plan', 'PLAN-fr-price.md']);
    assert.strictEqual(r.status, 1, r.stdout);
    assert.ok(r.stdout.includes(verify.STOPPED_EARLY), r.stdout);
    assert.ok(!fs.existsSync(path.join(dir, '.ultimate-workflow', 'baseline.json')), 'no record');
    const accept = run(dir, ['--accept-baseline', '--plan', 'PLAN-fr-price.md']);
    assert.strictEqual(accept.status, 2, accept.stdout + accept.stderr);
  }
});

test('a run with an accepted old failure does not pass when a later part of its command did not run', () => {
  const dir = twoParts('node web.js && node suite.js');
  assert.strictEqual(run(dir, ['--baseline', '--plan', 'PLAN-fr-price.md']).status, 0, 'the failing part is the last one, so nothing is hidden');
  const full = run(dir, ['--full', '--plan', 'PLAN-fr-price.md']);
  assert.strictEqual(full.status, 0, full.stdout);
  assert.doesNotMatch(full.stdout + read(dir, '.ultimate-workflow/verify.log'), /uw-verify-last-part/, 'the mark is not shown');
  // The accepted list counts for a related run of the same plan, whose command has the parts the other way round.
  const plan = path.join(dir, 'PLAN-fr-price.md');
  fs.writeFileSync(plan, fs.readFileSync(plan, 'utf8').replace(/^test_related_command: .*$/m, 'test_related_command: node suite.js {files} && node web.js'));
  fs.writeFileSync(path.join(dir, 'web.js'), `${WEB}// changed\n`);
  fs.writeFileSync(path.join(dir, 'web-broken.txt'), '');
  const related = run(dir, ['--plan', 'PLAN-fr-price.md']);
  assert.match(related.stdout, /related because/);
  assert.notStrictEqual(related.status, 0, related.stdout);
  assert.ok(related.stdout.includes(verify.STOPPED_EARLY), related.stdout);
});

test('a command that runs every part keeps its old failures excused, and sees a new failure of the last part', { skip: process.platform === 'win32' && 'the command is for a POSIX shell' }, () => {
  // Each form runs every part; the old failure is in the first part or in the last one.
  for (const form of ['node web.js; r=$?; node suite.js || r=$?; exit $r', 'node web.js; r=$?; node suite.js && exit $r', "node web.js && node suite.js 'a && b'", "sh -c 'node web.js && node suite.js'"]) {
    const last = run(twoParts(form), ['--baseline', '--plan', 'PLAN-fr-price.md']);
    assert.strictEqual(last.status, 0, `${form}\n${last.stdout}`);
  }
  const quoted = run(twoParts("node suite.js && node web.js 'a && b'"), ['--baseline', '--plan', 'PLAN-fr-price.md']);
  assert.ok(quoted.stdout.includes(verify.STOPPED_EARLY), 'a quoted && does not hide the real one');
  const dir = twoParts('node suite.js; r=$?; node web.js || r=$?; exit $r');
  assert.strictEqual(run(dir, ['--baseline', '--plan', 'PLAN-fr-price.md']).status, 0);
  assert.strictEqual(run(dir, ['--full', '--plan', 'PLAN-fr-price.md']).status, 0);
  fs.writeFileSync(path.join(dir, 'web-broken.txt'), '');
  const broken = run(dir, ['--full', '--plan', 'PLAN-fr-price.md']);
  assert.notStrictEqual(broken.status, 0, broken.stdout);
  assert.match(broken.stdout, /not in the accepted baseline:\n  - .*the web text/);
});

test('run-start stops with the correction of the command when an old failure hides the tests after it', () => {
  const world = h.createWorld({ files: { 'suite.js': `${SUITE}\n`, 'web.js': WEB, 'fails.txt': `${OLD}\n`, 'src/a.js': '\n' } });
  world.main.write(world.planFile, h.planText({ front: { test_command: 'node suite.js && node web.js' }, cards: [{ name: 'a', paths: ['src/a.js'] }] }));
  world.confirm();
  world.main.commit('the confirmed plan');
  const said = world.start({ refused: true });
  assert.ok(said.answer, said.stdout + said.stderr);
  assert.strictEqual(said.answer.needs, 'baseline');
  assert.ok(said.answer.reason.includes(verify.STOPPED_EARLY), said.answer.reason);
});
