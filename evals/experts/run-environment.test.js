'use strict';
// Found by the first real run (2026-11-25): a new worktree had none of the files git ignores, the baseline suite failed
// with no test name that the plugin recognised, and run-start started the run anyway. Real repositories, real commands.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const CLI = path.join(PLUGIN, 'experts', 'experts.js');

const git = (cwd, ...args) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
};
const write = (dir, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};
const cli = (cwd, args, env = {}) => spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', env: { ...process.env, ...env } });
const answer = (r) => JSON.parse(String(r.stdout).trim().split(/\r?\n/).pop());

// The suite needs deps/lib.txt, which git ignores, and fails with words no runner pattern reads.
const SUITE = "const fs = require('fs'); if (!fs.existsSync('deps/lib.txt')) { console.log('ENVIRONMENT: cannot find lib'); process.exit(1); }\n";
const PROVIDE = "const fs = require('fs'); fs.mkdirSync('deps', { recursive: true }); fs.writeFileSync('deps/lib.txt', 'ok');\n";

function plan(setup) {
  return `---\nphase: plan\nplan_confirmed: false\ntests_confirmed: false\ntest_command: node suite.js\n${setup ? `setup: ${setup}\n` : ''}---\n\n# Plan: env\n\n## Cards\n\n- 1: change a\n  paths: src/**\n\n## Tests\n\n### 1: change a\n- a works\n`;
}

/** A main checkout that has deps/lib.txt, and a new worktree of it that does not. Returns the worktree. */
function worktree({ setup = '', files = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'uw-env-'));
  const main = path.join(root, 'main');
  fs.mkdirSync(main);
  git(main, 'init', '-q', '-b', 'main');
  git(main, 'config', 'user.email', 't@localhost');
  git(main, 'config', 'user.name', 't');
  write(main, '.gitignore', '.ultimate-workflow/\ndeps/\n');
  write(main, 'suite.js', SUITE);
  write(main, 'provide.js', PROVIDE);
  write(main, 'src/a.js', '1\n');
  for (const [rel, text] of Object.entries(files)) write(main, rel, text);
  git(main, 'add', '-A');
  git(main, 'commit', '-q', '-m', 'init');
  write(main, 'deps/lib.txt', 'ok');
  const dir = path.join(root, 'wt');
  git(main, 'worktree', 'add', '-q', '-b', 'work', dir);
  write(dir, 'PLAN-env.md', plan(setup));
  confirm(dir);
  return dir;
}
function confirm(dir) {
  for (const key of ['plan_confirmed', 'tests_confirmed']) {
    const r = cli(dir, ['present', '--confirm', key, '--plan', 'PLAN-env.md']);
    assert.equal(r.status, 0, r.stderr + r.stdout);
  }
}
const start = (dir, env) => answer(cli(dir, ['run-start', '--plan', 'PLAN-env.md', '--feature', 'env'], env));

test('a suite that fails with no recognised test name stops run-start, with the log and what the worktree lacks', () => {
  const dir = worktree();
  const r = start(dir);
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.equal(r.needs, 'baseline');
  assert.match(r.reason, /the suite exits 1 before any change, so no card is built/);
  assert.match(r.reason, /`setup:`/);
  assert.match(r.log, /ENVIRONMENT: cannot find lib/);
  assert.deepStrictEqual(r.missingFromThisWorktree, ['deps/']);
  assert.equal(r.scriptPath, undefined, 'no run script is written');
  // The same command, once the checkout is able to run the suite: nothing from the stopped attempt is in the way.
  write(dir, 'deps/lib.txt', 'ok');
  const again = start(dir);
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.deepStrictEqual(again.baseline, { taken: true, failures: 0 });
});

test('the confirmed setup command runs before the baseline, and the run is set up', () => {
  const dir = worktree({ setup: 'node provide.js' });
  const r = start(dir);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.setup, 'ran');
  assert.ok(fs.existsSync(path.join(dir, 'deps/lib.txt')));
  assert.ok(r.scriptPath);
});

test('the setup command runs again on a resume, when the ignored files are gone', () => {
  const dir = worktree({ setup: 'node provide.js' });
  assert.equal(start(dir).ok, true);
  fs.rmSync(path.join(dir, 'deps'), { recursive: true, force: true });
  const r = answer(cli(dir, ['run-start', '--plan', 'PLAN-env.md', '--feature', 'env', '--resume', '--take-over']));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.setup, 'ran');
  assert.ok(fs.existsSync(path.join(dir, 'deps/lib.txt')));
});

test('a setup command changed after the confirmation is not run', () => {
  const dir = worktree({ setup: 'node provide.js' });
  const file = path.join(dir, 'PLAN-env.md');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('setup: node provide.js', 'setup: node other.js'));
  const r = start(dir);
  assert.equal(r.ok, false);
  assert.equal(r.missing, 'setup', JSON.stringify(r));
  assert.equal(git(dir, 'rev-parse', '--abbrev-ref', 'HEAD').trim(), 'work', 'no branch was made');
});

test('a setup command that fails stops with its output', () => {
  const dir = worktree({ setup: 'node broken.js', files: { 'broken.js': "console.log('no network'); process.exit(3);\n" } });
  const r = start(dir);
  assert.equal(r.needs, 'setup', JSON.stringify(r));
  assert.match(r.reason, /setup command failed \(exit 3\): node broken\.js/);
  assert.match(r.log, /no network/);
});

test('a setup command that leaves a file git does not ignore stops the run', () => {
  const dir = worktree({ setup: 'node dirty.js', files: { 'dirty.js': "require('fs').writeFileSync('left.txt', 'x');\n" } });
  const r = start(dir);
  assert.equal(r.needs, 'setup', JSON.stringify(r));
  assert.match(r.reason, /left\.txt/);
});

test('a repository with no git author is refused before any branch', () => {
  const dir = worktree();
  git(dir, 'config', '--unset', 'user.email');
  git(dir, 'config', '--unset', 'user.name');
  git(dir, 'config', 'user.useConfigOnly', 'true');
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'uw-home-'));
  const env = { HOME: empty, XDG_CONFIG_HOME: empty, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: undefined, GIT_AUTHOR_EMAIL: undefined, GIT_COMMITTER_NAME: undefined, GIT_COMMITTER_EMAIL: undefined, EMAIL: undefined };
  for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
  const clean = Object.fromEntries(Object.entries({ ...process.env, ...env }).filter(([k]) => !/^(GIT_(AUTHOR|COMMITTER)_|EMAIL$)/.test(k)));
  const r = answer(spawnSync(process.execPath, [CLI, 'run-start', '--plan', 'PLAN-env.md', '--feature', 'env'], { cwd: dir, encoding: 'utf8', env: clean }));
  assert.equal(r.needs, 'identity', JSON.stringify(r));
  assert.equal(git(dir, 'rev-parse', '--abbrev-ref', 'HEAD').trim(), 'work');
});
