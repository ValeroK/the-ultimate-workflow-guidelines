'use strict';

// A plan of several repositories whose main folder has no test command of its own: the Cortex M0b plan
// (2026-12-11) had `test_command:` empty and `test_command@cortex`, `test_command@hello`, because its workspace folder is
// no git repository. The build agents were never given verify.js, the commit gate asked for a recorded full run (G7) that
// nothing made, and the full run at the end was skipped. verify.js, run-start, the run script, card-commit and git are
// real, in temporary repositories; only the model roles are fakes.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const h = require('./lib/run-harness.js');
const tmpDirs = require('./lib/tmp-dirs.js');

const source = (value) => `module.exports = ${value};\n`;
const testOf = (name, value) => `const test = require('node:test');\nconst assert = require('node:assert');\ntest('${name} is ${value}', () => assert.strictEqual(require('../src/${name}.js'), ${value}));\n`;
const typeTest = (name) => `const test = require('node:test');\nconst assert = require('node:assert');\ntest('${name} loads', () => assert.ok(require('../src/${name}.js')));\n`;

// ---- the arguments of the run script, in a workspace folder that is no repository ----------------

const git = (dir, ...a) => {
  const r = spawnSync('git', a, { cwd: dir, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${a.join(' ')} in ${dir}: ${r.stderr}`);
  return r.stdout.trim();
};
const write = (dir, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};
const envOf = () => {
  const e = { ...process.env, ULTIMATE_WORKFLOW_GATES: '' };
  delete e.NODE_TEST_CONTEXT;
  return e;
};
const cli = (dir, args) => {
  const r = spawnSync(process.execPath, [h.CLI, ...args], { cwd: dir, encoding: 'utf8', env: envOf() });
  const last = r.stdout.trim().split(/\r?\n/).pop();
  assert.ok(last && last.startsWith('{'), `no JSON line; stdout: ${r.stdout} stderr: ${r.stderr}`);
  return JSON.parse(last);
};
function repo(dir) {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@localhost');
  git(dir, 'config', 'user.name', 't');
  git(dir, 'config', 'core.autocrlf', 'false');
  write(dir, '.gitignore', '.ultimate-workflow/\n');
  write(dir, 'src/keep.js', source(1));
  write(dir, 'test/keep.test.js', typeTest('keep'));
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
}
const embeddedArgs = (scriptPath) => {
  const m = /^const EMBEDDED_ARGS = (.*)$/m.exec(fs.readFileSync(scriptPath, 'utf8'));
  assert.ok(m, 'the script has its arguments built in');
  return JSON.parse(m[1]);
};

test('a workspace folder that is no repository, with a test command for each repository only: the run gets verify.js and knows the folder has no suite', () => {
  const root = fs.realpathSync(tmpDirs.make('uw-workspace-tests-'));
  repo(path.join(root, 'api'));
  repo(path.join(root, 'web'));
  write(root, 'PLAN-two.md', `---
phase: build
plan_confirmed: false
tests_confirmed: false
test_command:
test_command@api: node --test
test_command@web: node --test
experts: []
---

# PLAN: two

## Cards

- a: card a
  paths: api/src/**
- b: card b
  paths: web/src/**

## Tests

### a: card a

- it works

### b: card b

- it works
`);
  for (const key of ['plan_confirmed', 'tests_confirmed']) cli(root, ['present', '--confirm', key, '--plan', 'PLAN-two.md']);
  const made = cli(root, ['run-worktree', '--plan', 'PLAN-two.md', '--feature', 'two']);
  assert.equal(made.ok, true, JSON.stringify(made));
  const started = cli(made.folder, ['run-start', '--plan', 'PLAN-two.md', '--feature', 'two']);
  assert.equal(started.ok, true, JSON.stringify(started));
  const args = embeddedArgs(started.scriptPath);
  assert.match(String(args.verify), /verify\.js" --plan "PLAN-two\.md"$/, 'the build agents get verify.js, and the commit is made with --full-at-end');
  assert.strictEqual(args.mainTests, false, 'the run folder has no suite of its own');
});

// ---- a run whose main folder has no test command ------------------------------------------------

const DEMO = { 'src/d.js': source(1), 'test/d.test.js': typeTest('d') };
const DEMO_CARD = { name: 'd', paths: ['demo/src/d.js', 'demo/test/d2.test.js'] };
const DEMO_WORK = { tests: { 'demo/test/d2.test.js': testOf('d', 2) }, code: { 'demo/src/d.js': source(2) } };

test('a card of another repository is built with verify.js --repo, committed through the gate, and the full run at the end runs there only', async () => {
  const world = h.createWorld({ files: { 'src/a.js': source(1) } });
  const demo = world.addRepo('demo', DEMO);
  world.main.write(world.planFile, h.planText({ front: { test_command: '', 'test_command@demo': 'node --test', 'test_related_command@demo': 'node --test {tests}' }, cards: [DEMO_CARD] }));
  world.confirm();
  world.main.commit('the confirmed plan');
  const done = await world.run(world.start(), h.standardModels({ cards: { d: DEMO_WORK } }), { maxCalls: 120 });
  assert.deepStrictEqual(done.result.counts, { committed: 1 }, done.result.summary);
  const build = done.calls.find((c) => c.label === 'd:attempt-1').prompt;
  assert.match(build, /After each change run `[^`]+verify\.js" --plan "?PLAN-f\.md"? --repo demo`/);
  assert.match(done.result.fullSuite.text, /^Full suite: passed/, done.result.summary);
  const fullRuns = done.commands.filter((c) => /verify\.js"? --plan \S+ .*--full/.test(c.command)).map((c) => c.command);
  assert.ok(fullRuns.length > 0, 'the full run at the end ran');
  assert.ok(fullRuns.every((c) => / --repo demo /.test(c)), `no full run in the folder that has no suite: ${fullRuns.join('\n')}`);
  assert.ok(demo.exists('.ultimate-workflow/verify.json'), 'the full run of demo is recorded there');
});
