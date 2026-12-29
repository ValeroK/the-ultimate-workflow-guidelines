'use strict';

// PLAN-a-smaller-plugin-with-fewer-stops, card v-folders (N3, G4): two plans in one folder, a run started inside a run
// folder, and the run folder of a workspace. Every command and the staged script are real (lib/run-harness.js); only the
// model roles are fakes.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./lib/run-harness.js');

const said = (r) => `${r.stdout}${r.stderr}`;
const source = (value) => `module.exports = ${value};\n`;
const FILES = { 'suite.js': '', 'src/a.js': source(1), 'src/b.js': source(1) };

const succeeds = (world, args, cwd = world.main.dir) => {
  const r = world.cli(args, { cwd });
  assert.ok(r.status === 0 && r.json && r.json.ok === true, `${args.join(' ')} in ${cwd} (exit ${r.status}):\n${said(r)}`);
  return r.json;
};

const confirm = (world, plan, cwd = world.main.dir) => {
  for (const key of ['plan_confirmed', 'tests_confirmed']) {
    const r = world.cli(['present', '--confirm', key, '--plan', plan], { cwd });
    assert.strictEqual(r.status, 0, said(r));
  }
};

/** A repository with the confirmed and committed plans `one` (card a) and `two` (card b). The world is of `feature`. */
function twoPlans(feature) {
  const world = h.createWorld({ feature, files: FILES });
  for (const [name, card] of [['one', 'a'], ['two', 'b']]) {
    world.main.write(`PLAN-${name}.md`, h.planText({ feature: name, front: { test_command: 'node suite.js' }, cards: [{ name: card, paths: [`src/${card}.js`] }] }));
    confirm(world, `PLAN-${name}.md`);
  }
  world.main.commit('the confirmed plans');
  return world;
}

const startArgs = (feature) => ['run-start', '--plan', `PLAN-${feature}.md`, '--feature', feature];
const worktreeArgs = (feature) => ['run-worktree', '--plan', `PLAN-${feature}.md`, '--feature', feature];

/** The model roles that build one card: its test wants 2, its code gives 2. */
const builds = (card) => h.standardModels({
  cards: { [card]: { tests: { [`test/${card}.test.js`]: `require('node:test')('${card}', () => require('node:assert').strictEqual(require('../src/${card}.js'), 2));\n` }, code: { [`src/${card}.js`]: source(2) } } },
});

test('two plans staged in one folder do not change each other', async () => {
  const world = twoPlans('one');
  const one = succeeds(world, startArgs('one'));
  // The second start is made from main: a start on the run branch of `one` is refused.
  world.main.git('switch', '-q', 'main');
  const two = succeeds(world, startArgs('two'));
  world.main.git('switch', '-q', 'uw/run/one');

  const runDir = path.join(world.main.dir, '.ultimate-workflow', 'run');
  // The arguments file of a start lies beside the script that the start staged.
  const planBeside = (start) => JSON.parse(fs.readFileSync(path.join(path.dirname(start.scriptPath), 'run.args.json'), 'utf8')).plan;
  assert.deepStrictEqual([planBeside(one), planBeside(two)], ['PLAN-one.md', 'PLAN-two.md']);

  /** Every file of `two`: its run folder, its plan, the mark that names it, and its branch. */
  const filesOfTwo = () => {
    const files = { plan: fs.readFileSync(path.join(world.main.dir, 'PLAN-two.md'), 'base64'), mark: fs.readFileSync(path.join(runDir, 'active.json'), 'base64'), branch: world.main.git('rev-parse', 'uw/run/two') };
    for (const name of fs.readdirSync(path.join(runDir, 'two'), { recursive: true }).sort()) {
      const file = path.join(runDir, 'two', name);
      if (fs.statSync(file).isFile()) files[name] = fs.readFileSync(file, 'base64');
    }
    return files;
  };
  const before = filesOfTwo();
  assert.ok(before['run.js'] && before['run.args.json'] && before['run.json'], `two is not staged: ${Object.keys(before).join(', ')}`);
  assert.strictEqual(two.scriptPath, path.join(runDir, 'two', 'run.js'));

  const done = await world.run(one, builds('a'));
  assert.strictEqual(done.result.ok, true, JSON.stringify(done.result));
  assert.deepStrictEqual(done.result.cards.map((c) => c.card), ['a']);
  assert.strictEqual(world.main.show('uw/run/one', 'src/a.js'), source(2));
  assert.strictEqual(world.main.show('uw/run/one', 'src/b.js'), source(1));
  world.finish(done.result);

  assert.deepStrictEqual(filesOfTwo(), before);
});

test('a run started inside a run folder works to its end', async () => {
  const world = twoPlans('two');
  const origin = world.main;
  const one = succeeds(world, worktreeArgs('one')).folder;
  const first = world.moveTo(one);
  succeeds(world, startArgs('one'));
  // Work in progress in both checkouts, which the second run must leave alone.
  first.write('src/a.js', source(7));
  origin.write('untracked.txt', 'mine\n');
  const stateOf = (repo) => ({ branch: repo.branch(), head: repo.head(), status: repo.status() });
  const before = [stateOf(origin), stateOf(first)];

  const two = succeeds(world, worktreeArgs('two'), one).folder;
  assert.strictEqual(two, path.join(origin.dir, '.claude', 'worktrees', 'uw-two'));
  const second = world.moveTo(two);
  const done = await world.run(world.start(), builds('b'));
  assert.strictEqual(done.result.ok, true, JSON.stringify(done.result));
  const finish = world.finish(done.result);

  assert.strictEqual(second.show('uw/run/two', 'src/b.js'), source(2));
  assert.match(second.git('log', '--format=%s', 'main..uw/run/two'), /^card b: /m);
  const report = path.resolve(two, finish.report);
  assert.strictEqual(path.dirname(report), path.join(two, '.ultimate-workflow', 'run', 'two'));
  assert.ok(fs.existsSync(report), `no report at ${report}`);
  assert.deepStrictEqual([stateOf(origin), stateOf(first)], before);
});

test('a folder with several repositories keeps its run folder place', () => {
  const world = h.createWorld();
  const root = path.join(world.root, 'space');
  const names = ['api', 'apps/web'];
  const repos = names.map((name) => {
    const dir = path.join(root, name);
    fs.mkdirSync(dir, { recursive: true });
    const repo = world.moveTo(dir);
    repo.git('init', '-q', '-b', 'main');
    repo.git('config', 'user.email', 't@localhost');
    repo.git('config', 'user.name', 't');
    repo.write('src/own.js', `// ${name}\n`);
    repo.commit('init');
    return repo;
  });
  const front = Object.fromEntries(names.map((name) => [`test_command@${name}`, 'node suite.js']));
  fs.writeFileSync(path.join(root, 'PLAN-f.md'), h.planText({ front, cards: names.map((name, i) => ({ name: `c${i}`, paths: [`${name}/src/own.js`] })) }));
  confirm(world, 'PLAN-f.md', root);

  const made = succeeds(world, worktreeArgs('f'), root);

  const folder = path.join(root, '.claude', 'worktrees', 'uw-f');
  assert.strictEqual(made.folder, folder);
  assert.strictEqual(fs.existsSync(path.join(folder, '.git')), false, 'the run folder of a workspace is no repository');
  names.forEach((name, i) => {
    const tree = world.moveTo(path.join(folder, name));
    const commonDir = (repo) => fs.realpathSync(path.resolve(repo.dir, repo.git('rev-parse', '--git-common-dir')));
    assert.strictEqual(commonDir(tree), commonDir(repos[i]), `${name}: not a worktree of the repository at the same place`);
    assert.deepStrictEqual([tree.branch(), tree.head(), tree.read('src/own.js')], ['uw/run/f', repos[i].head(), `// ${name}\n`], name);
    assert.strictEqual(repos[i].branch(), 'main', `${name}: the user's checkout was switched`);
  });
});
