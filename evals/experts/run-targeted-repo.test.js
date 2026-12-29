'use strict';

// PLAN-run-faults.md, card 5 (problem 8): targeted tests, also in a second repository. verify.js, run-start, the run
// script, card-commit and git are real, in temporary repositories; only the model roles are fakes. verify.js is run
// with spawnSync (world.sh), so both output streams are read.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const h = require('./lib/run-harness.js');

const source = (value) => `module.exports = ${value};\n`;
const testOf = (name, value) => `const test = require('node:test');\nconst assert = require('node:assert');\ntest('${name} is ${value}', () => assert.strictEqual(require('../src/${name}.js'), ${value}));\n`;
const typeTest = (name) => `const test = require('node:test');\nconst assert = require('node:assert');\ntest('${name} loads', () => assert.ok(require('../src/${name}.js')));\n`;
// A command that says where it ran: it makes `ran-<word>` in the ignored folder of the folder it runs in.
const MARK = [
  "const fs = require('fs');",
  "fs.mkdirSync('.ultimate-workflow', { recursive: true });",
  "fs.writeFileSync(`.ultimate-workflow/ran-${process.argv[2]}`, '');",
  'process.exit(Number(process.argv[3] || 0));',
  '',
].join('\n');
// The related command of a repository: it notes its arguments and runs those tests.
const REL = [
  "const fs = require('fs');",
  "const { spawnSync } = require('child_process');",
  "fs.mkdirSync('.ultimate-workflow', { recursive: true });",
  "fs.appendFileSync('.ultimate-workflow/rel.log', `${process.argv.slice(2).join(' ')}\\n`);",
  "process.exit(spawnSync(process.execPath, ['--test', ...process.argv.slice(2)], { stdio: 'inherit' }).status);",
  '',
].join('\n');
const FILES = { 'mark.js': MARK, 'rel.js': REL, 'src/a.js': source(1), 'test/a.test.js': typeTest('a'), 'sub/keep.txt': 'x\n' };
const DEMO = { 'mark.js': MARK, 'rel.js': REL, 'src/d.js': source(1), 'test/d.test.js': typeTest('d') };
const VERIFY = `node "${h.fwd(h.VERIFY)}" --plan PLAN-f.md`;
const REL_COMMAND = 'node rel.js {tests}';
const TARGET = '.ultimate-workflow/run/targeted.txt';
const said = (r) => `${r.stdout}${r.stderr}`;
const lastOut = (r) => r.stdout.trim().split(/\r?\n/).pop();
const ONE_LINE = /holds one command line/;

/** Two repositories and a plan that is only written: enough for verify.js by itself. */
function commands(front = {}) {
  const world = h.createWorld({ files: FILES });
  const demo = world.addRepo('demo', DEMO);
  world.main.write(world.planFile, h.planText({ front: { test_command: 'node mark.js suite', 'test_command@demo': 'node mark.js demo-suite', ...front }, cards: [{ name: 'a', paths: ['src/a.js', 'demo/src/d.js'] }] }));
  world.main.commit('the plan');
  return { world, main: world.main, demo };
}
const ran = (repo) => (repo.exists('.ultimate-workflow') ? fs.readdirSync(path.join(repo.dir, '.ultimate-workflow')).filter((f) => f.startsWith('ran-')).sort() : []);
const recordOf = (repo, name) => (repo.exists(`.ultimate-workflow/${name}`) ? repo.read(`.ultimate-workflow/${name}`) : null);
const records = (s) => [s.main, s.demo].flatMap((r) => ['verify.json', 'verify-related.json'].map((n) => recordOf(r, n)));

test('a targeted file is found from the start folder with --repo and from a subfolder', () => {
  const s = commands();
  s.main.write(TARGET, 'node mark.js right\n');
  s.demo.write(TARGET, 'node mark.js wrong\n');
  const r = s.world.sh(`${VERIFY} --repo demo --targeted-file ${TARGET}`);
  assert.strictEqual(r.status, 0, said(r));
  assert.deepStrictEqual(ran(s.demo), ['ran-right'], said(r));
  assert.deepStrictEqual(ran(s.main), []);
  assert.strictEqual(JSON.parse(recordOf(s.demo, 'verify-related.json')).command, 'node mark.js right');
  assert.strictEqual(recordOf(s.main, 'verify-related.json'), null);

  // From a subfolder: the file beside the caller, not the one of that name in the folder the command runs in.
  const sub = path.join(s.main.dir, 'sub');
  s.main.write('sub/targeted.txt', 'node mark.js sub\n');
  s.main.write('targeted.txt', 'node mark.js wrong\n');
  s.demo.write('targeted.txt', 'node mark.js wrong\n');
  const own = s.world.sh(`${VERIFY} --targeted-file targeted.txt`, { cwd: sub });
  assert.strictEqual(own.status, 0, said(own));
  assert.deepStrictEqual(ran(s.main), ['ran-sub'], said(own));
  assert.strictEqual(JSON.parse(recordOf(s.main, 'verify-related.json')).command, 'node mark.js sub');
  s.demo.remove('.ultimate-workflow/ran-right');
  const both = s.world.sh(`${VERIFY} --repo demo --targeted-file targeted.txt`, { cwd: sub });
  assert.strictEqual(both.status, 0, said(both));
  assert.deepStrictEqual(ran(s.demo), ['ran-sub'], said(both));
});

test('a targeted file that cannot be read has its own message', () => {
  const s = commands();
  s.main.write('src/a.js', source(2));
  fs.mkdirSync(path.join(s.main.dir, '.ultimate-workflow', 'run', 'folder.txt'), { recursive: true });
  for (const repo of ['', ' --repo demo']) {
    for (const name of ['.ultimate-workflow/run/missing.txt', '.ultimate-workflow/run/folder.txt']) {
      const r = s.world.sh(`${VERIFY}${repo} --targeted-file ${name} --json`);
      assert.strictEqual(r.status, 2, said(r));
      assert.match(r.stderr, /cannot read the targeted file/, said(r));
      assert.ok(h.fwd(r.stderr).includes(h.fwd(path.join(s.main.dir, name))), `the message names the path:\n${said(r)}`);
      assert.doesNotMatch(said(r), ONE_LINE);
      assert.strictEqual(lastOut(r), '{"ok":false}', said(r));
      assert.deepStrictEqual([...ran(s.main), ...ran(s.demo)], []);
      assert.deepStrictEqual(records(s), [null, null, null, null]);
    }
  }
});

test('targeted-file and json refusals run nothing and write no record', () => {
  const s = commands();
  s.main.write('src/a.js', source(2));
  const rows = [
    ['an empty file', '', `--targeted-file ${TARGET}`],
    ['a blank file', '  \n\n \t\n', `--targeted-file ${TARGET}`],
    ['two lines', 'node mark.js one\nnode mark.js two\n', `--targeted-file ${TARGET}`],
    ['with --full', 'node mark.js one\n', `--targeted-file ${TARGET} --full`],
    ['no value path', 'node mark.js one\n', '--targeted-file'],
  ];
  const refused = (name, flags, before) => {
    const r = s.world.sh(`${VERIFY} ${flags} --json`);
    assert.strictEqual(r.status, 2, `${name}: ${said(r)}`);
    assert.strictEqual(lastOut(r), '{"ok":false}', `${name}: ${said(r)}`);
    assert.match(r.stderr, /--targeted-file/, `${name}: ${said(r)}`);
    assert.deepStrictEqual(ran(s.main), [], `${name}: a command ran`);
    assert.deepStrictEqual(records(s), before, `${name}: a record changed`);
  };
  for (const [name, text, flags] of rows) {
    s.main.write(TARGET, text);
    refused(name, flags, [null, null, null, null]);
  }
  // A full run that already covers these changes does not turn the refusal into "nothing to run".
  const full = s.world.sh(`${VERIFY} --full`);
  assert.strictEqual(full.status, 0, said(full));
  s.main.remove('.ultimate-workflow/ran-suite');
  s.main.write(TARGET, 'node mark.js one\n');
  refused('with --full --if-stale', `--targeted-file ${TARGET} --full --if-stale`, records(s));
});

test('a targeted command that fails exits with its code, prints ok false and records a failed related run', () => {
  const s = commands();
  s.main.write('src/a.js', source(2));
  s.main.write(TARGET, 'node mark.js red 7\n');
  const commit = () => s.world.cli(['card-commit', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f', '--full-at-end']);
  s.main.git('checkout', '-q', '-b', 'uw/run/f');
  s.world.confirm();
  const check = (older) => {
    const r = s.world.sh(`${VERIFY} --targeted-file ${TARGET} --json`);
    assert.strictEqual(r.status, 7, said(r));
    assert.strictEqual(lastOut(r), '{"ok":false}', said(r));
    assert.ok(ran(s.main).includes('ran-red'), said(r));
    const rec = JSON.parse(recordOf(s.main, 'verify-related.json'));
    assert.deepStrictEqual([rec.mode, rec.passed, rec.command], ['related', false, 'node mark.js red 7']);
    assert.strictEqual(recordOf(s.main, 'verify.json'), older);
    const head = s.main.head();
    const refusal = commit();
    assert.ok(refusal.json && refusal.json.ok === false && refusal.json.gate === 'G7', said(refusal));
    assert.strictEqual(s.main.head(), head);
  };
  check(null);
  // With a full run of earlier changes on record: it stays byte for byte.
  s.main.write('src/a.js', source(3));
  const full = s.world.sh(`${VERIFY} --full`);
  assert.strictEqual(full.status, 0, said(full));
  const older = recordOf(s.main, 'verify.json');
  s.main.write('src/a.js', source(4));
  check(older);
});

// ---- the run ----

/** A confirmed plan of two repositories. */
function session({ front, cards }) {
  const world = h.createWorld({ files: FILES });
  const demo = world.addRepo('demo', DEMO);
  world.main.write(world.planFile, h.planText({ front: { test_command: 'node --test', 'test_command@demo': 'node --test', ...front }, cards }));
  world.confirm();
  world.main.commit('the confirmed plan');
  return { world, main: world.main, demo };
}
const DEMO_CARD = { name: 'd', paths: ['demo/src/d.js', 'demo/test/d2.test.js'] };
const DEMO_WORK = { tests: { 'demo/test/d2.test.js': testOf('d', 2) }, code: { 'demo/src/d.js': source(2) } };
const MAIN_CARD = { name: 'a', paths: ['src/a.js', 'test/a2.test.js'] };
const MAIN_WORK = { tests: { 'test/a2.test.js': testOf('a', 2) }, code: { 'src/a.js': source(2) } };
const promptOf = (done, label) => {
  const call = done.calls.find((c) => c.label === label);
  assert.ok(call, `no agent ${label}: ${done.labels().join(' ')}`);
  return call.prompt;
};
const commandsOf = (done, label) => done.commands.filter((c) => c.label === label).map((c) => c.command);
const NO_RELATED = /The plan names no command for related tests/;
const RUN_ONLY = /Run only those: do not run the whole suite/;
// The commands ending in `tail` that a prompt tells the agent to run; "never run `...`" is not one.
const plainRun = (prompt, tail) => [...prompt.matchAll(/(?<!never )\b[Rr]un `([^`]+)`/g)].map((m) => m[1]).filter((c) => c.endsWith(tail));
/** A build round of a card with no related command: it writes the code and names its targeted tests. */
const targetedBuild = (card, files, targeted) => (agent) => {
  if (agent.who !== card || !/^attempt-\d+$/.test(agent.role)) return undefined;
  const changed = agent.edit(files);
  return h.built(agent.verify({ targeted }), changed);
};

test('test_related_command@repo counts for a card of a second repository', async () => {
  const s = session({ front: { 'test_related_command@demo': REL_COMMAND }, cards: [DEMO_CARD, MAIN_CARD] });
  const done = await s.world.run(s.world.start(), h.standardModels({
    cards: { d: DEMO_WORK, a: MAIN_WORK },
    override: (agent) => {
      if (agent.label === 'd:attempt-1') assert.doesNotMatch(agent.prompt, NO_RELATED, 'the card of demo is told that there is no related command');
      return targetedBuild('a', MAIN_WORK.code, 'node --test test/a2.test.js')(agent);
    },
  }));
  assert.deepStrictEqual(done.result.counts, { committed: 2 }, done.result.summary);
  const build = promptOf(done, 'd:attempt-1');
  assert.doesNotMatch(build, NO_RELATED);
  assert.doesNotMatch(build, /--targeted-file/);
  assert.match(build, /After each change run `[^`]+--repo demo`/);
  assert.doesNotMatch(promptOf(done, 'd:write-tests'), RUN_ONLY);
  assert.match(s.demo.read('.ultimate-workflow/rel.log'), /test\/d2\.test\.js/, 'the real verify command used the related command of demo, in demo');
  assert.strictEqual(s.main.exists('.ultimate-workflow/rel.log'), false);
  assert.match(JSON.parse(recordOf(s.demo, 'verify-related.json')).command, /^node rel\.js "/);
  // The main repository has no related command of its own: its card is told to name its tests.
  assert.match(promptOf(done, 'a:attempt-1'), NO_RELATED);
  assert.match(promptOf(done, 'a:write-tests'), RUN_ONLY);
});

test('a repository with no related command gets the targeted rule, although the main one has a command', async () => {
  const s = session({ front: { test_related_command: REL_COMMAND }, cards: [DEMO_CARD, MAIN_CARD] });
  const done = await s.world.run(s.world.start(), h.standardModels({
    cards: { d: DEMO_WORK, a: MAIN_WORK },
    override: targetedBuild('d', DEMO_WORK.code, 'node --test test/d2.test.js'),
  }));
  assert.deepStrictEqual(done.result.counts, { committed: 2 }, done.result.summary);
  const build = promptOf(done, 'd:attempt-1');
  assert.match(build, NO_RELATED);
  assert.match(build, /--repo demo --targeted-file \.ultimate-workflow\/run\/f\/cards\/d\/targeted\.txt`/);
  assert.doesNotMatch(build, /After each change run/);
  // No line of the prompt tells the agent to run the whole suite of demo.
  assert.deepStrictEqual(plainRun(build, '--repo demo'), []);
  assert.match(build, /`[^`]+--repo demo` alone would run the whole suite: never run it that way/);
  assert.match(promptOf(done, 'd:write-tests'), RUN_ONLY);
  assert.strictEqual(JSON.parse(recordOf(s.demo, 'verify-related.json')).command, 'node --test test/d2.test.js');
  assert.doesNotMatch(promptOf(done, 'a:attempt-1'), NO_RELATED);
  assert.doesNotMatch(promptOf(done, 'a:write-tests'), RUN_ONLY);
});

test('a card of two repositories is given for each one the command that fits it', async () => {
  const both = { name: 'b', paths: ['src/a.js', 'test/a2.test.js', 'demo/src/d.js', 'demo/test/d2.test.js'] };
  const s = session({ front: { test_related_command: REL_COMMAND }, cards: [both] });
  const done = await s.world.run(s.world.start(), h.standardModels({
    cards: { b: { tests: { ...MAIN_WORK.tests, ...DEMO_WORK.tests } } },
    override: (agent) => {
      if (agent.role !== 'attempt-1') return undefined;
      const changed = agent.edit({ ...MAIN_WORK.code, ...DEMO_WORK.code });
      const named = [...agent.prompt.matchAll(/`([^`]*--repo demo --targeted-file [^`]*)`/g)].map((m) => m[1]);
      assert.ok(named.length > 0, 'the prompt gives the targeted command of demo');
      // Into the file that the command of the prompt names, as an agent does.
      agent.edit({ [/--targeted-file "?([^\s"]+)/.exec(named[0])[1]]: 'node --test test/d2.test.js\n' });
      const demo = agent.sh(named[0]);
      const main = agent.verify();
      return h.built(demo.status === 0 ? main : demo, changed);
    },
  }));
  assert.deepStrictEqual(done.result.counts, { committed: 1 }, done.result.summary);
  const build = promptOf(done, 'b:attempt-1');
  assert.deepStrictEqual(plainRun(build, '--repo demo'), [], 'no plain run of demo, which would be its whole suite');
  assert.doesNotMatch(build, /--repo <its name>/);
  assert.match(build, /After each change run `[^`]+--plan "?PLAN-f\.md"?`/);
});

test('a card of a second repository proves a passing verify test with its targeted command and is committed', async () => {
  const s = session({ front: {}, cards: [{ name: 'v1', paths: ['demo/test/v.test.js'] }] });
  const done = await s.world.run(s.world.start(), h.standardModels({
    override: (agent) => {
      assert.notStrictEqual(agent.label, 'v1:attempt-1', 'a code round started for a verify card whose tests pass: nothing confirmed them with one command');
      if (agent.label !== 'v1:write-tests') return undefined;
      const written = agent.edit({ 'demo/test/v.test.js': testOf('d', 1) });
      const run = agent.sh('node --test test/v.test.js', { cwd: s.demo.dir });
      assert.strictEqual(run.status, 0, said(run));
      return { filesWritten: written, testsFailAsExpected: false, unexpectedlyPassing: ['demo/test/v.test.js::d is 1'], targetedCommand: run.command, testCommand: 'node --test', summary: 'they pass' };
    },
  }));
  assert.deepStrictEqual(done.result.counts, { committed: 1 }, done.result.summary);
  assert.ok(!done.labels().includes('v1:attempt-1'), done.labels().join(' '));
  // The tests-before step makes the one targeted run: nothing runs them a second time.
  assert.ok(!done.labels().includes('v1:confirm-passed'), done.labels().join(' '));
  const confirm = commandsOf(done, 'v1:tests-before').filter((c) => /--targeted-file /.test(c));
  assert.strictEqual(confirm.length, 1, confirm.join('\n'));
  assert.match(confirm[0], /--repo demo --targeted-file /);
  assert.strictEqual(done.commands.find((c) => c.label === 'v1:tests-before' && /--targeted-file /.test(c.command)).line, '{"ok":true}');
  const rec = JSON.parse(recordOf(s.demo, 'verify-related.json'));
  assert.deepStrictEqual([rec.passed, rec.command], [true, 'node --test test/v.test.js']);
  assert.strictEqual(recordOf(s.main, 'verify-related.json'), null);
  assert.deepStrictEqual(s.demo.filesOf('HEAD'), ['test/v.test.js']);
});

// ---- file names in the related command ----

// Records the arguments it gets, byte for byte.
const RECORDER = [
  "const fs = require('fs');",
  "fs.mkdirSync('.ultimate-workflow', { recursive: true });",
  "fs.writeFileSync('.ultimate-workflow/argv.json', JSON.stringify(process.argv.slice(2)));",
  '',
].join('\n');

test('file names put into {tests} and {files} reach the test runner as literal text and run nothing', () => {
  // Windows cannot hold these names, and cmd.exe expands none of this: there the names are plain ones.
  const hostile = process.platform === 'win32' ? ['$(x).test.js'] : ['$(touch PWNED1).test.js', 'a`touch PWNED2`.test.js', 'a\\$(touch PWNED3).test.js', "q$'`touch PWNED4`\".test.js"];
  const sources = process.platform === 'win32' ? [] : ['$(touch PWNED5).js'];
  for (const key of ['{tests}', '{files}']) {
    for (const repoName of ['', 'demo']) {
      const names = key === '{files}' ? [...hostile, ...sources] : hostile;
      const s = commands({ [repoName ? 'test_related_command@demo' : 'test_related_command']: `node recorder.js ${key}` });
      const repo = repoName ? s.demo : s.main;
      repo.write('recorder.js', RECORDER);
      repo.commit('the recorder');
      for (const name of names) repo.write(name, '// a file with a hostile name\n');
      const r = s.world.sh(`${VERIFY}${repoName ? ' --repo demo' : ''}`);
      const what = `${key} ${repoName || 'main'}:\n${said(r)}`;
      assert.strictEqual(r.status, 0, what);
      for (const dir of [s.main.dir, s.demo.dir, s.world.home]) assert.deepStrictEqual(fs.readdirSync(dir).filter((f) => /^PWNED/.test(f)), [], what);
      assert.deepStrictEqual(JSON.parse(repo.read('.ultimate-workflow/argv.json')).sort(), [...names].sort(), what);
    }
  }
});
