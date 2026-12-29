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
const tmpDirs = require('./lib/tmp-dirs.js');

function plan(setup) {
  return `---\nphase: plan\nplan_confirmed: false\ntests_confirmed: false\ntest_command: node suite.js\n${setup ? `setup: ${setup}\n` : ''}---\n\n# Plan: env\n\n## Cards\n\n- 1: change a\n  paths: src/**\n\n## Tests\n\n### 1: change a\n- a works\n`;
}

/** A main checkout that has deps/lib.txt, and a new worktree of it that does not. Returns the worktree. */
function worktree({ setup = '', files = {} } = {}) {
  const root = tmpDirs.make('uw-env-');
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

// ---- G10: the app commands of the confirmed plan ----------------------------------------------

const f = require('./lib/holds-finish-world.js');

const INSTALL = 'npm install --save-dev screenshot-tool';
const START = 'node tools/app.js start --free-port';
const STOP = 'node tools/app.js stop --own';
const WITH_APP = `## New tools\n\n- \`${INSTALL}\`, for the screenshots\nApp start: \`${START}\`\nApp stop: \`${STOP}\``;
const EXCEPTION = /\b(except|exception|other than|apart from|unless)\b/i;

/** A whole run with one card, one review fix and one repair of the full run: the three kinds of prompt that edit. */
function editingWorld(newTools) {
  return f.setup({ files: { ...f.FILES, 'test/b.test.js': f.typeTest('b') }, extra: newTools });
}
async function editingPrompts(world, started) {
  const done = await world.run(started || world.start(), f.h.standardModels({
    cards: { a: f.WORK },
    findings: { correctness: [f.finding('src/b.js')] },
    override: (agent) => {
      if (f.isDiagnose(agent)) return f.diagnosis();
      // The test of b changes with it, so the related run of this fix runs that test and not the full suite.
      if (f.isReviewFix(agent)) return f.fixes(agent, { 'src/b.js': f.source(2), 'test/b.test.js': `${f.typeTest('b')}// checked\n` });
      if (f.isFullFix(agent)) return f.fixes(agent, { 'src/c.js': f.AGREED });
      return undefined;
    },
  }));
  return ['a:attempt-1', 'review-fix:1', 'full-suite:fix-1'].map((label) => {
    const call = done.calls.find((c) => c.label === label);
    assert.ok(call, `no agent "${label}": ${done.labels().join(' ')}`);
    return call;
  });
}
/** What follows "start no service" up to the end of the rule: where an exception to it is written. */
const afterNoService = (call) => {
  const at = call.prompt.indexOf('start no service');
  assert.ok(at >= 0, `${call.label} does not say "start no service"`);
  return call.prompt.slice(at, at + 300);
};
const humanActionOf = (build) => build.schema.properties.humanAction.description;

test('the environment rule names only the app commands of the confirmed plan', async () => {
  const calls = await editingPrompts(editingWorld(WITH_APP));
  for (const call of calls) {
    assert.ok(call.prompt.includes(START), `${call.label} does not name the start command`);
    assert.ok(call.prompt.includes(STOP), `${call.label} does not name the stop command`);
    assert.ok(!call.prompt.includes(INSTALL), `${call.label} names the install command`);
    assert.match(call.prompt, /container[^.\n]*another checkout|another checkout[^.\n]*container/i, call.label);
    assert.match(afterNoService(call), EXCEPTION, call.label);
  }
  assert.match(humanActionOf(calls[0]), EXCEPTION);

  for (const newTools of [`## New tools\n\n- \`${INSTALL}\`, for the screenshots`, '## New tools\n\nNone.']) {
    const plain = await editingPrompts(editingWorld(newTools));
    for (const call of plain) assert.doesNotMatch(afterNoService(call), EXCEPTION, `${call.label} with ${newTools}`);
    assert.doesNotMatch(humanActionOf(plain[0]), EXCEPTION, newTools);
  }
});

test('an app command changed after the confirmation is not given to an agent', async () => {
  // The control: the confirmed command does reach the agent, so its absence below says something.
  const [build] = await editingPrompts(editingWorld(WITH_APP));
  assert.ok(build.prompt.includes(START), 'the confirmed start command reaches the build');

  const world = editingWorld(WITH_APP);
  const changed = 'node tools/app.js start --port 5180';
  world.main.write(world.planFile, world.main.read(world.planFile).replace(START, changed));
  world.main.commit('the start command changed after the confirmation');
  const started = world.start({ refused: true });
  if (!started.answer || started.answer.ok !== true) {
    assert.equal(started.answer && started.answer.needs, 'confirmation', started.stdout + started.stderr);
    return;
  }
  for (const call of await editingPrompts(world, started)) assert.ok(!call.prompt.includes(changed), `${call.label} holds the changed command`);
});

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
  const empty = tmpDirs.make('uw-home-');
  const env = { HOME: empty, XDG_CONFIG_HOME: empty, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: undefined, GIT_AUTHOR_EMAIL: undefined, GIT_COMMITTER_NAME: undefined, GIT_COMMITTER_EMAIL: undefined, EMAIL: undefined };
  for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
  const clean = Object.fromEntries(Object.entries({ ...process.env, ...env }).filter(([k]) => !/^(GIT_(AUTHOR|COMMITTER)_|EMAIL$)/.test(k)));
  const r = answer(spawnSync(process.execPath, [CLI, 'run-start', '--plan', 'PLAN-env.md', '--feature', 'env'], { cwd: dir, encoding: 'utf8', env: clean }));
  assert.equal(r.needs, 'identity', JSON.stringify(r));
  assert.equal(git(dir, 'rev-parse', '--abbrev-ref', 'HEAD').trim(), 'work');
});
