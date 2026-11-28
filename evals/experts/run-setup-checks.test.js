'use strict';

// PLAN-run-faults.md, card 7: the setup checks (goals G6 and G3). Every command is real: run-worktree, run-start,
// present --confirm, park and verify.js run as processes in temporary repositories
// (evals/experts/lib/run-harness.js). Only the model roles are fakes.

const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { loadWorkflow } = require('../security-expert/lib/run-workflow.js');
const h = require('./lib/run-harness.js');

const FRONT = { test_command: 'node suite.js', test_related_command: 'node suite.js {files}' };
const IGNORE = '.ultimate-workflow/\nnode_modules\ndeps\nbuilt.txt\n';
// A suite notes that it ran. The repository that needs `built.txt` fails without it.
const note = (what) => `require('fs').mkdirSync('.ultimate-workflow', { recursive: true });\nrequire('fs').appendFileSync('.ultimate-workflow/order.log', \`${what} \${process.cwd()}\\n\`);\n`;
const SUITE = note('suite');
const NEEDY_SUITE = `${SUITE}if (!require('fs').existsSync('built.txt')) { console.log('not ok 1 - built.txt is not there'); process.exit(1); }\n`;
// A setup command: it notes that it ran, makes the ignored file, and does what its control file says.
const SETUP = [
  note('setup').trimEnd(),
  "const fs = require('fs');",
  "fs.writeFileSync('built.txt', 'built\\n');",
  'let control = {};',
  "try { control = JSON.parse(fs.readFileSync('.ultimate-workflow/setup.json', 'utf8')); } catch {}",
  'for (const [file, text] of Object.entries(control.writes || {})) fs.writeFileSync(file, text);',
  "for (const [link, target] of Object.entries(control.links || {})) fs.symlinkSync(target, link, 'junction');",
  "if (control.fail) { console.log('no network'); process.exit(3); }",
  '',
].join('\n');
const source = (value) => `module.exports = ${value};\n`;
const said = (r) => `${r.stdout}${r.stderr}`;
const START = ['run-start', '--plan', 'PLAN-f.md', '--feature', 'f'];
const RESUME = [...START, '--resume'];

const succeeds = (world, args) => {
  const r = world.cli(args);
  assert.ok(r.status === 0 && r.json && r.json.ok === true, `${args.join(' ')} (exit ${r.status}):\n${said(r)}`);
  return r.json;
};

/** A confirmed plan with one card in the main repository, and in `demo` too when asked. Its setups are in `front`. */
function session({ front = {}, demo = false, files = {}, demoFiles = {} } = {}) {
  const paths = ['src/a.js', ...(demo ? ['demo:src/d.js'] : [])];
  const both = { ...FRONT, ...(demo ? { repos: 'demo=../demo', 'test_command@demo': 'node suite.js' } : {}), ...front };
  const world = h.createWorld({ files: { '.gitignore': IGNORE, 'suite.js': SUITE, 'setup.js': SETUP, 'src/a.js': source(1), ...files } });
  if (demo) world.addRepo('demo', { '.gitignore': IGNORE, 'suite.js': SUITE, 'setup.js': SETUP, 'src/d.js': source(1), ...demoFiles });
  world.main.write('PLAN-f.md', h.planText({ front: both, cards: [{ name: 'a', paths }] }));
  world.confirm();
  world.main.commit('the confirmed plan');
  return world;
}

const refsOf = (repo) => repo.git('for-each-ref', '--format=%(refname) %(objectname)');
const stateOf = (repo) => ({ head: repo.head(), branch: repo.branch(), refs: refsOf(repo), status: repo.status() });

/** Everything under a folder, by name: the bytes of a file, the text of a link. `.git` is not read. */
function snapshot(dir, rel = '', out = {}) {
  for (const entry of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    if (entry.name === '.git') continue;
    const name = rel ? `${rel}/${entry.name}` : entry.name;
    const full = path.join(dir, name);
    if (entry.isSymbolicLink()) out[name] = `link ${fs.readlinkSync(full)}`;
    else if (entry.isDirectory()) {
      out[name] = 'folder';
      snapshot(dir, name, out);
    } else out[name] = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
  }
  return out;
}

const runScript = (dir) => path.join(dir, '.ultimate-workflow', 'run', 'run.js');
const orderLog = (repo) => (repo.exists('.ultimate-workflow/order.log') ? repo.read('.ultimate-workflow/order.log').trim().split('\n') : []);
const control = (repo, value) => repo.write('.ultimate-workflow/setup.json', JSON.stringify(value));

// ---- the git identity ----

test('run start checks the git identity of every repository of the plan before it makes any branch', () => {
  const world = session({ demo: true });
  const demo = world.repos.demo;
  demo.git('config', '--unset', 'user.name');
  demo.git('config', '--unset', 'user.email');
  demo.git('config', 'user.useConfigOnly', 'true');
  const ident = (dir) => spawnSync('git', ['var', 'GIT_AUTHOR_IDENT'], { cwd: dir, env: world.env, encoding: 'utf8' }).status;
  assert.notStrictEqual(ident(demo.dir), 0, 'the fixture: demo has no identity');
  assert.strictEqual(ident(world.main.dir), 0, 'the fixture: the main repository has one');
  const before = [stateOf(world.main), stateOf(demo)];

  const r = world.cli(START);
  assert.ok(r.status !== 0 && r.json && r.json.ok === false, said(r));
  assert.strictEqual(r.json.needs, 'identity', said(r));
  assert.strictEqual(r.json.repo, 'demo');
  assert.match(r.json.reason, /repository demo/);
  assert.deepStrictEqual([stateOf(world.main), stateOf(demo)], before);

  demo.git('config', 'user.name', 't');
  demo.git('config', 'user.email', 't@localhost');
  succeeds(world, START);
  assert.strictEqual(demo.branch(), 'uw/run/f');
});

// ---- setup@<repo> ----

test('setup@repo runs in that repository before its baseline, on start and resume', () => {
  const world = session({ demo: true, front: { 'setup@demo': 'node setup.js' }, demoFiles: { 'suite.js': NEEDY_SUITE } });
  const demo = world.repos.demo;
  const started = succeeds(world, START);
  assert.strictEqual(started.setup, 'ran');
  assert.deepStrictEqual(orderLog(demo), [`setup ${demo.dir}`, `suite ${demo.dir}`]);
  assert.ok(demo.exists('built.txt') && !world.main.exists('built.txt'));

  demo.remove('built.txt');
  succeeds(world, RESUME);
  assert.ok(demo.exists('built.txt'), 'the resume makes it again');
  assert.strictEqual(orderLog(demo).filter((l) => l.startsWith('setup ')).length, 2);

  for (const [what, value, files] of [
    ['a failed command', { fail: true }, null],
    ['a changed tracked file', { writes: { 'src/d.js': source(9) } }, ['demo:src/d.js']],
    ['a new unignored file', { writes: { 'stray.txt': 'stray\n' } }, ['demo:stray.txt']],
  ]) {
    control(demo, value);
    const r = world.cli(RESUME);
    assert.ok(r.status !== 0 && r.json && r.json.ok === false, `${what}: ${said(r)}`);
    assert.strictEqual(r.json.needs, 'setup', `${what}: ${said(r)}`);
    assert.strictEqual(r.json.repo, 'demo', what);
    assert.match(r.json.reason, /repository demo/, what);
    if (files) assert.deepStrictEqual(r.json.files, files, what);
    else assert.match(r.json.log, /no network/);
    control(demo, {});
    demo.write('src/d.js', source(1));
    demo.remove('stray.txt');
    succeeds(world, RESUME);
  }
});

test('a setup@repo that fails on a first start stops before that baseline, and the same command works after', () => {
  const world = session({ demo: true, front: { 'setup@demo': 'node setup.js' }, demoFiles: { 'suite.js': NEEDY_SUITE } });
  const demo = world.repos.demo;
  control(demo, { fail: true });
  const r = world.cli(START);
  assert.ok(r.status !== 0 && r.json && r.json.needs === 'setup' && r.json.repo === 'demo', said(r));
  assert.deepStrictEqual(orderLog(demo), [`setup ${demo.dir}`]);
  assert.ok(!fs.existsSync(runScript(world.main.dir)));
  control(demo, {});
  succeeds(world, START);
});

test('a setup@repo that was changed or not recorded does not run', () => {
  const refused = (world, args, label) => {
    const before = [stateOf(world.main), stateOf(world.repos.demo), world.main.read('PLAN-f.md')];
    const r = world.cli(args);
    assert.ok(r.status !== 0 && r.json && r.json.ok === false, `${label}: ${said(r)}`);
    assert.strictEqual(r.json.needs, 'confirmation', `${label}: ${said(r)}`);
    assert.strictEqual(r.json.missing, 'setup', label);
    assert.deepStrictEqual(orderLog(world.repos.demo), [], `${label}: no marker`);
    assert.deepStrictEqual([stateOf(world.main), stateOf(world.repos.demo), world.main.read('PLAN-f.md')], before, label);
  };
  const edit = (world, from, to) => {
    const text = world.main.read('PLAN-f.md').replace(from, to);
    assert.notStrictEqual(text, world.main.read('PLAN-f.md'), String(from));
    world.main.write('PLAN-f.md', text);
    world.main.commit('the plan changed');
  };
  const confirm = (world, key) => {
    const r = world.cli(['present', '--confirm', key, '--plan', 'PLAN-f.md']);
    assert.strictEqual(r.status, 0, said(r));
    if (world.main.status().length > 0) world.main.commit(`confirmed ${key}`);
  };

  // Changed after the confirmation. The tests confirmation, which code can run, does not approve the command.
  const changed = session({ demo: true, front: { 'setup@demo': 'node setup.js' } });
  edit(changed, 'setup@demo: node setup.js', 'setup@demo: node setup.js --again');
  refused(changed, START, 'changed');
  confirm(changed, 'tests_confirmed');
  refused(changed, START, 'changed, then the tests confirmed');

  // Added after the confirmation, then the tests confirmed.
  const added = session({ demo: true });
  edit(added, 'test_command@demo: node suite.js', 'test_command@demo: node suite.js\nsetup@demo: node setup.js');
  refused(added, START, 'added');
  confirm(added, 'tests_confirmed');
  refused(added, START, 'added, then the tests confirmed');
  confirm(added, 'plan_confirmed');
  confirm(added, 'tests_confirmed');
  succeeds(added, START);
  assert.strictEqual(orderLog(added.repos.demo)[0], `setup ${added.repos.demo.dir}`);

  // No record at all.
  const unrecorded = session({ demo: true, front: { 'setup@demo': 'node setup.js' } });
  edit(unrecorded, /^confirmed_settings:.*\n/m, '');
  refused(unrecorded, START, 'no record');

  // Taken away: the user's confirmation of the plan takes its record away too.
  const removed = session({ demo: true, front: { 'setup@demo': 'node setup.js' } });
  edit(removed, 'setup@demo: node setup.js\n', '');
  refused(removed, START, 'removed');
  confirm(removed, 'plan_confirmed');
  confirm(removed, 'tests_confirmed');
  succeeds(removed, START);
});

test('a confirmed setup: line that was removed or emptied is refused, on a start and on a resume', () => {
  for (const [label, line] of [['removed', ''], ['emptied', 'setup:\n']]) {
    for (const args of [START, RESUME]) {
      const world = session({ front: { setup: 'node setup.js' } });
      if (args === RESUME) succeeds(world, START);
      const text = world.main.read('PLAN-f.md');
      assert.ok(text.includes('setup: node setup.js\n'), label);
      world.main.write('PLAN-f.md', text.replace('setup: node setup.js\n', line));
      const r = world.cli(args);
      assert.ok(r.status !== 0 && r.json && r.json.ok === false, `${label} ${args.join(' ')}: ${said(r)}`);
      assert.deepStrictEqual([r.json.needs, r.json.missing], ['confirmation', 'setup'], `${label}: ${said(r)}`);
    }
  }
});

// ---- folder links ----

const link = (target, at) => {
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.symlinkSync(target, at, 'junction');
};
const unlink = (at) => fs.unlinkSync(at);

/**
 * The layout of the real failure: the run folder lies beside the main checkout, and its name starts with the name of the
 * main checkout. There is a third worktree, and the main checkout has installed dependencies.
 */
function layout(options = {}) {
  const world = session(options);
  const origin = world.main;
  const folder = succeeds(world, ['run-worktree', '--plan', 'PLAN-f.md', '--feature', 'f']).folder;
  assert.ok(folder.startsWith(origin.dir) && path.dirname(folder) === path.dirname(origin.dir), folder);
  const sibling = path.join(world.root, 'sibling');
  origin.git('worktree', 'add', '-q', '-b', 'side', sibling, 'main');
  for (const dir of [origin.dir, sibling]) {
    fs.mkdirSync(path.join(dir, 'node_modules', 'dep'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'node_modules', 'dep', 'index.js'), source(1));
  }
  const run = world.moveTo(folder);
  return { world, origin, folder, sibling, run };
}

/** run-start stops on the link: it names the link and its target, stages nothing and changes nothing. */
function stoppedOnLink(l, args, name, target, label, others = []) {
  const trees = [l.origin.dir, l.sibling, ...others.map((r) => r.dir)];
  const before = [trees.map((d) => snapshot(d)), stateOf(l.run), refsOf(l.origin), l.run.read('PLAN-f.md'), others.map(stateOf)];
  const had = fs.existsSync(runScript(l.folder)) ? fs.readFileSync(runScript(l.folder), 'utf8') : null;
  const r = l.world.cli(args);
  assert.ok(r.status !== 0 && r.json && r.json.ok === false, `${label}: ${said(r)}`);
  assert.strictEqual(r.json.needs, 'links', `${label}: ${said(r)}`);
  assert.ok(r.json.reason.includes(name), `${label}: the link ${name} is not named: ${r.json.reason}`);
  assert.ok(r.json.reason.includes(h.fwd(target)), `${label}: the target ${target} is not named: ${r.json.reason}`);
  assert.strictEqual(fs.existsSync(runScript(l.folder)) ? fs.readFileSync(runScript(l.folder), 'utf8') : null, had, `${label}: a run script was written`);
  assert.deepStrictEqual([trees.map((d) => snapshot(d)), stateOf(l.run), refsOf(l.origin), l.run.read('PLAN-f.md'), others.map(stateOf)], before, `${label}: something changed`);
}

const INTO = [
  { name: 'a direct link into the main checkout', at: 'node_modules', to: (l) => path.join(l.origin.dir, 'node_modules'), target: (l) => path.join(l.origin.dir, 'node_modules') },
  { name: 'a direct link into a sibling worktree', at: 'node_modules', to: (l) => path.join(l.sibling, 'node_modules'), target: (l) => path.join(l.sibling, 'node_modules') },
  { name: 'a link nested inside an ignored dependency folder', at: 'node_modules/@scope/pkg', to: (l) => path.join(l.origin.dir, 'src'), target: (l) => path.join(l.origin.dir, 'src') },
  { name: 'a link in the dependency folder of a workspace package', at: 'deps/web/node_modules/dep', to: (l) => path.join(l.sibling, 'node_modules', 'dep'), target: (l) => path.join(l.sibling, 'node_modules', 'dep') },
  { name: 'a relative link', at: 'node_modules', to: (l) => path.relative(l.folder, path.join(l.origin.dir, 'node_modules')), target: (l) => path.join(l.origin.dir, 'node_modules') },
  {
    name: 'a chain of two links',
    at: 'node_modules',
    to: (l) => {
      const hop = path.join(l.world.root, 'hop');
      link(path.join(l.origin.dir, 'node_modules'), hop);
      return hop;
    },
    target: (l) => path.join(l.origin.dir, 'node_modules'),
  },
  {
    // The link is written into the main checkout, whose own entry is a link to a store: the run folder still goes through the live checkout.
    name: 'a link to a link that the main checkout holds',
    at: 'node_modules',
    to: (l) => {
      fs.mkdirSync(path.join(l.world.root, 'main-store'));
      link(path.join(l.world.root, 'main-store'), path.join(l.origin.dir, 'deps'));
      return path.join(l.origin.dir, 'deps');
    },
    target: (l) => path.join(l.origin.dir, 'deps'),
  },
];

test('a folder link into another checkout of the same repository stops run start before the first card', () => {
  for (const row of INTO) {
    const l = layout({ front: { setup: 'node setup.js' } });
    const at = path.join(l.folder, row.at);
    link(row.to(l), at);
    stoppedOnLink(l, START, row.at, row.target(l), row.name);
    assert.deepStrictEqual(orderLog(l.run), [], `${row.name}: setup ran through the link`);
    unlink(at);
    succeeds(l.world, START);
  }
});

test('a folder link into another checkout stops a resume too, and the same command works after', () => {
  const l = layout();
  succeeds(l.world, START);
  l.run.write('src/a.js', source(2));
  succeeds(l.world, ['park', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f', '--reason', 'held for the test']);
  const at = path.join(l.folder, 'node_modules');
  link(path.join(l.origin.dir, 'node_modules'), at);
  const resume = [...START, '--resume-card', 'a'];
  stoppedOnLink(l, resume, 'node_modules', path.join(l.origin.dir, 'node_modules'), 'resume');
  unlink(at);
  succeeds(l.world, resume);
  assert.strictEqual(l.run.read('src/a.js'), source(2));
});

test('a folder link of the second repository into another checkout of it stops run start', () => {
  const l = layout({ demo: true, front: { 'setup@demo': 'node setup.js' } });
  const demo = l.world.repos.demo;
  const other = path.join(l.world.root, 'demo-other');
  demo.git('worktree', 'add', '-q', '-b', 'side', other, 'main');
  fs.mkdirSync(path.join(other, 'node_modules'));
  const at = path.join(demo.dir, 'node_modules');
  link(path.join(other, 'node_modules'), at);
  const target = path.join(other, 'node_modules');
  const targets = snapshot(other);
  stoppedOnLink(l, START, 'demo:node_modules', target, 'first start', [demo]);
  assert.deepStrictEqual(orderLog(demo), []);
  unlink(at);
  succeeds(l.world, START);
  link(path.join(other, 'node_modules'), at);
  stoppedOnLink(l, RESUME, 'demo:node_modules', target, 'resume', [demo]);
  assert.deepStrictEqual(snapshot(other), targets);
  unlink(at);
  succeeds(l.world, RESUME);
});

test('a folder link that setup creates stops run start after setup and before the baseline', () => {
  const l = layout({ front: { setup: 'node setup.js' } });
  const target = path.join(l.origin.dir, 'node_modules');
  control(l.run, { links: { node_modules: target } });
  const before = snapshot(l.origin.dir);
  const r = l.world.cli(START);
  assert.ok(r.status !== 0 && r.json && r.json.needs === 'links', said(r));
  assert.ok(r.json.reason.includes('node_modules') && r.json.reason.includes(h.fwd(target)), r.json.reason);
  assert.deepStrictEqual(orderLog(l.run).map((x) => x.split(' ')[0]), ['setup'], 'no suite ran');
  assert.ok(!fs.existsSync(runScript(l.folder)));
  assert.deepStrictEqual(snapshot(l.origin.dir), before);
  control(l.run, {});
  unlink(path.join(l.folder, 'node_modules'));
  succeeds(l.world, START);
});

test('a folder link that setup@repo creates stops run start before the baseline of that repository', () => {
  const l = layout({ demo: true, front: { 'setup@demo': 'node setup.js' } });
  const demo = l.world.repos.demo;
  const other = path.join(l.world.root, 'demo-other');
  demo.git('worktree', 'add', '-q', '-b', 'side', other, 'main');
  control(demo, { links: { node_modules: other } });
  const r = l.world.cli(START);
  assert.ok(r.status !== 0 && r.json && r.json.needs === 'links', said(r));
  assert.ok(r.json.reason.includes('demo:node_modules') && r.json.reason.includes(h.fwd(other)), r.json.reason);
  assert.deepStrictEqual(orderLog(demo).map((x) => x.split(' ')[0]), ['setup'], 'no suite of demo ran');
  assert.ok(!fs.existsSync(runScript(l.folder)));
});

test('links to a package store, inside the run folder, broken or looping do not stop the run', () => {
  const l = layout();
  const store = `${l.origin.dir}-store`;
  fs.mkdirSync(path.join(store, 'pkg'), { recursive: true });
  const at = (rel) => path.join(l.folder, rel);
  link(path.join(store, 'pkg'), at('node_modules/stored'));
  link(at('src'), at('node_modules/own'));
  link(path.join('..', 'src'), at('node_modules/own-relative'));
  link(path.join(l.world.root, 'nowhere'), at('node_modules/broken'));
  link(at('node_modules/loop-b'), at('node_modules/loop-a'));
  link(at('node_modules/loop-a'), at('node_modules/loop-b'));
  link(l.folder, at('node_modules/self'));
  fs.symlinkSync(path.join(l.origin.dir, 'src', 'a.js'), at('node_modules/file-link'), 'file');
  succeeds(l.world, START);

  // A normal main checkout, with a worktree inside it: the worktree's own links are not the run's.
  const normal = session();
  const inner = path.join(normal.main.dir, 'deps', 'inner');
  const outer = path.join(normal.root, 'outer');
  normal.main.git('worktree', 'add', '-q', '-b', 'side', inner, 'main');
  normal.main.git('worktree', 'add', '-q', '-b', 'outer', outer, 'main');
  link(path.join(outer, 'src'), path.join(inner, 'node_modules', 'theirs'));
  link(path.join(normal.main.dir, 'src'), path.join(normal.main.dir, 'node_modules', 'own'));
  succeeds(normal, START);

  // A run folder inside the main checkout: a link inside it is its own, and a link out of it into the main checkout is not.
  const nested = session();
  const origin = nested.main;
  const folder = path.join(origin.dir, 'deps', 'run');
  origin.git('worktree', 'add', '-q', '-b', 'uw/run/f', folder, 'main');
  nested.moveTo(folder);
  link(path.join(folder, 'src'), path.join(folder, 'node_modules', 'own'));
  succeeds(nested, START);
  link(path.join(origin.dir, 'src'), path.join(folder, 'node_modules', 'live'));
  const r = nested.cli(RESUME);
  assert.ok(r.status !== 0 && r.json && r.json.needs === 'links', said(r));
  assert.deepStrictEqual(r.json.links.map((x) => x.link), ['node_modules/live']);
});

// ---- the prompts ----

const SHARED = fs.readFileSync(path.join(h.PLUGIN, 'lib', 'phase-shared.js'), 'utf8');
// The environment rule of the run (rule 14), with the words of its row put in.
const { rowOf } = require(path.join(h.PLUGIN, 'lib', 'holds.js'));
const ENVIRONMENT_RULE = /^const RUN_ENVIRONMENT_RULE = `(.*)`\r?$/m.exec(SHARED)[1].replace('${HOLD_WORDS[14]}', rowOf(14).agent);

test('the tester prompt has the same environment rule as the build and fix prompts', async () => {
  // The full run is green before the card, and red on the built value until its last line is there.
  const suite = "const text = require('fs').readFileSync('src/a.js', 'utf8');\nif (process.argv.length === 2 && text.includes('= 2;') && !text.includes('final')) { console.log('not ok 1 - the full run'); process.exit(1); }\n";
  const world = session({ files: { 'suite.js': suite } });
  const started = world.start();
  const TEST = (value) => `const test = require('node:test');\nconst assert = require('node:assert');\ntest('a', () => assert.strictEqual(require('../src/a.js'), ${value}));\n`;
  let fixes = 0;
  const models = h.standardModels({
    cards: { a: { tests: { 'test/a.test.js': TEST(3) }, code: { 'src/a.js': source(2) } } },
    findings: { correctness: [{ file: 'src/a.js', line: 1, what: 'the value is bare', howItFails: 'a reader cannot tell', confidence: 'medium' }] },
    fix: (agent) => agent.edit({ 'src/a.js': /^full-suite/.test(agent.label) ? `${source(2)}// final\n` : `${source(2)}// ${(fixes += 1)}\n` }),
    override: (agent) => {
      if (agent.who === 'a' && agent.role === 'attempt-1') {
        agent.edit({ 'src/a.js': source(2) });
        return { green: false, filesChanged: ['src/a.js'], summary: 'red', failureOutput: 'not ok 1 - a' };
      }
      if (agent.who === 'a' && agent.role === 'diagnose-1') return { cause: 'the test asks for 3', signature: 'a-value', suggestedFix: 'correct the test', confidence: 'high', kind: 'test-correction', testMayBeWrong: true, wrongTests: [{ test: 'test/a.test.js::a', asserts: '3', planSays: '2', planReference: 'PLAN-f.md: card a works' }] };
      if (agent.who === 'a' && agent.role === 'correct-tests') {
        agent.edit({ 'test/a.test.js': TEST(2) });
        return { changed: true, tests: [{ test: 'test/a.test.js::a', verdict: 'corrected' }], summary: 'the test asserts 2' };
      }
      if (/^full-suite.*:diagnose$/.test(agent.label)) return { cause: 'the last line is not there', signature: 'full', suggestedFix: 'add it', confidence: 'high', kind: 'fix' };
      return undefined;
    },
  });
  const done = await world.run(started, models);
  for (const [what, label] of [['write-tests', /^a:write-tests$/], ['the test correction', /^a:correct-tests$/], ['attempt', /^a:attempt-1$/], ['review fix', /^review-fix:1$/], ['full-suite fix', /^full-suite.*:fix-1$/]]) {
    const call = done.calls.find((c) => label.test(c.label));
    assert.ok(call, `no prompt of ${what}: ${done.labels().join(' ')}`);
    assert.ok(call.prompt.includes(ENVIRONMENT_RULE), `${what} has not the environment rule`);
  }
});

const plannerPrompt = async (args) => {
  const slice = { area: 'a', filesRead: [], patterns: [], risks: [], notes: '' };
  const { calls } = await loadWorkflow(path.join(h.PLUGIN, 'phases', 'plan.js'))({ feature: 'x', areas: ['a.ts'], available: [], skills: {}, ...args }, async (c) => (c.label === 'synthesise' ? null : slice));
  return calls.find((c) => c.label === 'synthesise').prompt;
};

// (guard) The prompt asked for `setup:` before this card.
test('the plan phase asks for setup when a new worktree cannot run the tests', async () => {
  const prompt = await plannerPrompt({});
  assert.match(prompt, /setup \(one shell command line that makes a FRESH checkout of this repository able to run the test command, because the unattended run may build in a new worktree/);
  assert.ok(!prompt.includes('setup@'), 'a plan of one repository is not asked for a setup@ line');
});

test('the plan phase asks for setup@name for another repository whose fresh checkout cannot run its tests', async () => {
  const prompt = await plannerPrompt({ repos: [{ name: 'demo', place: '../demo' }] });
  assert.match(prompt, /`setup@<name>` \(when a fresh checkout of that repository cannot run its test command/);
});
