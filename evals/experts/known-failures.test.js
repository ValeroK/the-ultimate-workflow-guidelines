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
