'use strict';

// PLAN-run-faults.md, card 6: the run folder (goal G5). Every command is real: run-worktree, run-start, the run script,
// card-commit, park, unpark, drop-card, commit-plan, run-state and run-finish run as processes in temporary repositories
// (evals/experts/lib/run-harness.js). Only the model roles are fakes.

const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./lib/run-harness.js');

const FRONT = { test_command: 'node suite.js', test_related_command: 'node suite.js {files}' };
const FILES = { 'suite.js': '', 'src/a.js': 'module.exports = 1;\n', 'src/b.js': 'module.exports = 1;\n', 'src/c.js': 'module.exports = 1;\n' };
const CARDS = [{ name: 'a', paths: ['src/a.js'] }, { name: 'b', paths: ['src/b.js'] }, { name: 'c', paths: ['src/c.js'] }];
const source = (value) => `module.exports = ${value};\n`;
const said = (r) => `${r.stdout}${r.stderr}`;
const planOf = (feature = 'f', front = {}) => h.planText({ feature, front: { ...FRONT, ...front }, cards: CARDS });

/** A repository with one confirmed and committed plan on `main`. */
function repository({ front = {} } = {}) {
  const world = h.createWorld({ files: FILES });
  world.main.write('PLAN-f.md', planOf('f', front));
  world.confirm();
  world.main.commit('the confirmed plan');
  return world;
}

const succeeds = (world, args, cwd = world.main.dir) => {
  const r = world.cli(args, { cwd });
  assert.ok(r.status === 0 && r.json && r.json.ok === true, `${args.join(' ')} in ${cwd} (exit ${r.status}):\n${said(r)}`);
  return r.json;
};

const worktreeArgs = (feature = 'f') => ['run-worktree', '--plan', `PLAN-${feature}.md`, '--feature', feature];
const startArgs = (feature = 'f') => ['run-start', '--plan', `PLAN-${feature}.md`, '--feature', feature];

/** The bytes of one thing in a tree. */
const bytes = (file) => {
  try {
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink()) return `link ${fs.readlinkSync(file)}`;
    return stat.isFile() ? crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') : 'not a file';
  } catch {
    return null;
  }
};
const git = (world, dir, ...args) => {
  const r = world.sh(['git', ...args].map((a) => (/^[\w./=:-]+$/.test(a) ? a : `"${a}"`)).join(' '), { cwd: dir });
  assert.strictEqual(r.status, 0, said(r));
  return r.stdout.replace(/\s+$/, '');
};
const readIf = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);
/**
 * "Unchanged", for each checkout: HEAD, branch, all refs, the status, the bytes of each changed or untracked file, the
 * plan, and the state of the run in it (the active mark, the record, the last result).
 */
function picture(world, dirs, feature = 'f') {
  return dirs.map((dir) => {
    const status = git(world, dir, 'status', '--porcelain', '--untracked-files=all').split('\n').filter(Boolean);
    const run = path.join(dir, '.ultimate-workflow', 'run');
    return {
      dir,
      head: git(world, dir, 'rev-parse', 'HEAD'),
      branch: git(world, dir, 'rev-parse', '--abbrev-ref', 'HEAD'),
      refs: git(world, dir, 'for-each-ref', '--format=%(refname) %(objectname)'),
      status,
      files: status.map((l) => bytes(path.join(dir, l.replace(/^.. ?/, '').trim()))),
      plan: readIf(path.join(dir, `PLAN-${feature}.md`)),
      mark: readIf(path.join(run, 'active.json')),
      record: readIf(path.join(run, feature, 'run.json')),
      result: readIf(path.join(run, feature, 'run.result.json')),
    };
  });
}

/** The run commands, each with arguments that would act in the run folder. */
const COMMANDS = {
  'card-commit': (world) => ['card-commit', '--plan', 'PLAN-f.md', '--card', 'b', '--feature', 'f'],
  park: () => ['park', '--plan', 'PLAN-f.md', '--card', 'b', '--feature', 'f', '--reason', 'held for the test'],
  unpark: () => ['unpark', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f'],
  resume: () => ['run-start', '--plan', 'PLAN-f.md', '--feature', 'f', '--resume-card', 'a'],
  'resume of the run': () => ['run-start', '--plan', 'PLAN-f.md', '--feature', 'f', '--resume'],
  'run-finish': (world) => {
    const file = path.join(world.root, 'output.json');
    fs.writeFileSync(file, JSON.stringify({ ok: false, feature: 'f', error: 'stopped for the test' }));
    return ['run-finish', '--output', file];
  },
  'drop-card': () => ['drop-card', '--plan', 'PLAN-f.md', '--card', 'c', '--feature', 'f'],
  'commit-plan': () => ['commit-plan', '--plan', 'PLAN-f.md'],
};

/**
 * A repository with a run folder made by run-worktree and started by run-start. Card a is parked in it. The main checkout
 * and a third worktree have work and the plan, so that each command could damage something there.
 */
function started() {
  const world = repository();
  const origin = world.main;
  const made = succeeds(world, worktreeArgs());
  const folder = made.folder;
  const run = world.moveTo(folder);
  succeeds(world, startArgs());
  run.write('src/a.js', source(2));
  succeeds(world, ['park', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f', '--reason', 'held for the test']);
  const third = path.join(world.root, 'third');
  origin.git('worktree', 'add', '-q', '-b', 'side', third, 'main');
  for (const dir of [origin.dir, third]) {
    fs.writeFileSync(path.join(dir, 'src', 'b.js'), source(7));
    fs.writeFileSync(path.join(dir, 'untracked.txt'), 'mine\n');
  }
  return { world, origin, run, folder, third };
}

/** What gives every command work of its own in the run folder. */
const dirtyRunFolder = (s) => {
  s.run.write('src/b.js', source(3));
  s.run.write('src/new.js', source(4));
};

/** Exit status, ok false, the run folder reason, the texts that name this refusal, and nothing changed anywhere. */
function refused(s, command, cwd, reason, label = command) {
  const dirs = [s.origin.dir, s.folder, s.third].filter((d) => fs.existsSync(d));
  const args = COMMANDS[command](s.world);
  const before = picture(s.world, dirs);
  const r = s.world.cli(args, { cwd });
  assert.ok(r.status !== 0 && r.json && r.json.ok === false, `${label}: not refused (exit ${r.status}):\n${said(r)}`);
  assert.strictEqual(r.json.needs, 'run-folder', `${label}: ${said(r)}`);
  for (const part of [].concat(reason)) assert.ok(r.json.reason.includes(part), `${label}: the reason does not name ${part}: ${r.json.reason}`);
  assert.deepStrictEqual(picture(s.world, dirs), before, `${label}: something changed`);
  return r.json;
}

// ---- the new command ----

test('the new command makes the run worktree and branch under .claude/worktrees and leaves the main checkout unchanged', async () => {
  const world = h.createWorld({ files: FILES });
  const origin = world.main;
  // The confirmed plan is not committed.
  origin.write('PLAN-f.md', planOf());
  world.confirm();
  origin.write('src/a.js', source(9));
  origin.git('add', 'src/a.js');
  origin.write('src/b.js', source(8));
  origin.write('untracked.txt', 'mine\n');
  const tip = origin.head();
  const planText = origin.read('PLAN-f.md');
  const before = picture(world, [origin.dir]);
  // The plan moves with the run (5.3.0): the old folder is the same but for its plan.
  const keep = before[0].status.map((l) => !l.endsWith('PLAN-f.md'));
  before[0] = { ...before[0], plan: null, status: before[0].status.filter((_, i) => keep[i]), files: before[0].files.filter((_, i) => keep[i]) };

  const made = succeeds(world, worktreeArgs());
  assert.strictEqual(made.folder, path.join(origin.dir, '.claude', 'worktrees', 'uw-f'));
  assert.strictEqual(made.branch, 'uw/run/f');
  assert.deepStrictEqual([...made.notCarried].sort(), ['src/a.js', 'src/b.js', 'untracked.txt']);
  assert.strictEqual(git(world, made.folder, 'rev-parse', '--abbrev-ref', 'HEAD'), 'uw/run/f');
  assert.strictEqual(git(world, made.folder, 'rev-parse', 'HEAD'), tip);
  assert.strictEqual(fs.readFileSync(path.join(made.folder, 'PLAN-f.md'), 'utf8'), planText);
  assert.strictEqual(made.planMoved, true);
  assert.deepStrictEqual([fs.readFileSync(path.join(made.folder, 'src', 'a.js'), 'utf8'), fs.existsSync(path.join(made.folder, 'untracked.txt'))], [source(1), false]);
  const unchanged = () => {
    const now = picture(world, [origin.dir]);
    // The one ref that the command made, and that the run then moves.
    now[0].refs = now[0].refs.split('\n').filter((l) => !l.startsWith('refs/heads/uw/')).join('\n');
    assert.deepStrictEqual(now, before);
  };
  unchanged();

  world.moveTo(made.folder);
  const start = world.start();
  const done = await world.run(start, h.standardModels({
    cards: Object.fromEntries(CARDS.map((c) => [c.name, { tests: { [`test/${c.name}.test.js`]: `require('node:test')('${c.name}', () => require('node:assert').strictEqual(require('../src/${c.name}.js'), 2));\n` }, code: { [`src/${c.name}.js`]: source(2) } }])),
  }));
  assert.strictEqual(done.result.ok, true, JSON.stringify(done.result));
  assert.match(git(world, made.folder, 'log', '--format=%s', `${tip}..HEAD`), /^card a: /m);
  assert.strictEqual(git(world, made.folder, 'show', 'HEAD:src/a.js'), source(2).trim());
  unchanged();
});

test('a tree where only the plan changed starts in the new folder, and a stray file there does not', () => {
  // (guard) The check of the first start, on the folder as the new command leaves it: HEAD is already the run branch.
  const world = repository();
  fs.appendFileSync(path.join(world.main.dir, 'PLAN-f.md'), '\n');
  world.confirm();
  const made = succeeds(world, worktreeArgs());
  world.moveTo(made.folder);
  world.main.write('src/stray.js', source(0));
  const r = world.cli(startArgs());
  assert.ok(r.status !== 0 && r.json.ok === false, said(r));
  assert.match(r.json.reason, /src\/stray\.js/);
  world.main.remove('src/stray.js');
  succeeds(world, startArgs());
});

test('the new command carries an ignored plan, and refuses an unconfirmed one before it makes anything', () => {
  const world = h.createWorld({ files: { ...FILES, '.gitignore': '.ultimate-workflow/\nPLAN-*.md\n' } });
  world.main.write('PLAN-f.md', planOf());
  const no = world.cli(worktreeArgs());
  assert.ok(no.status !== 0 && no.json.ok === false && no.json.needs === 'confirmation', said(no));
  assert.deepStrictEqual([fs.existsSync(path.join(world.main.dir, '.claude', 'worktrees', 'uw-f')), world.main.git('branch', '--list', 'uw/run/f')], [false, '']);
  world.confirm();
  const planText = world.main.read('PLAN-f.md');
  const made = succeeds(world, worktreeArgs());
  assert.strictEqual(fs.readFileSync(path.join(made.folder, 'PLAN-f.md'), 'utf8'), planText);
  assert.deepStrictEqual([made.planMoved, fs.existsSync(path.join(world.main.dir, 'PLAN-f.md'))], [true, false], 'an ignored plan moves too');
});

test('the new command refuses a feature name and a plan path that it cannot use, and makes nothing', () => {
  const world = repository();
  world.main.write('notes.txt', 'mine\n');
  const before = picture(world, [world.main.dir]);
  const rows = [
    [['--plan', 'PLAN-f.md', '--feature', '../x'], /feature/],
    [['--plan', 'PLAN-f.md', '--feature', 'a..b'], /a\.\.b/],
    [['--plan', 'PLAN-f.md', '--feature', '-x'], /feature/],
    [['--plan', 'notes.txt', '--feature', 'f'], /notes\.txt/],
    [['--plan', path.join(world.root, 'PLAN-out.md'), '--feature', 'f'], /outside the repository/],
  ];
  for (const [flags, reason] of rows) {
    const r = world.cli(['run-worktree', ...flags]);
    assert.ok(r.status !== 0 && r.json && r.json.ok === false, said(r));
    assert.match(r.json.reason, reason);
  }
  assert.deepStrictEqual(picture(world, [world.main.dir]), before);
  assert.deepStrictEqual(fs.readdirSync(world.root).sort(), ['home', 'main', 'tmp']);
});

test('the new command refuses an existing folder or branch and removes nothing', () => {
  const a = repository();
  const folder = path.join(a.main.dir, '.claude', 'worktrees', 'uw-f');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'mine.txt'), 'mine\n');
  const first = picture(a, [a.main.dir]);
  const r = a.cli(worktreeArgs());
  assert.ok(r.status !== 0 && r.json && r.json.ok === false && r.json.needs === 'folder', said(r));
  assert.ok(r.json.reason.includes(folder), r.json.reason);
  assert.deepStrictEqual([fs.readdirSync(folder), fs.readFileSync(path.join(folder, 'mine.txt'), 'utf8')], [['mine.txt'], 'mine\n']);
  assert.deepStrictEqual(picture(a, [a.main.dir]), first);

  const b = repository();
  b.main.git('switch', '-q', '-c', 'uw/run/f');
  b.main.write('src/own.js', source(5));
  const own = b.main.commit('own work');
  b.main.git('switch', '-q', 'main');
  const second = picture(b, [b.main.dir]);
  const s = b.cli(worktreeArgs());
  assert.ok(s.status !== 0 && s.json && s.json.ok === false && s.json.needs === 'branch', said(s));
  assert.match(s.json.reason, /uw\/run\/f/);
  assert.strictEqual(b.main.git('rev-parse', 'uw/run/f'), own);
  assert.strictEqual(fs.existsSync(path.join(b.main.dir, '.claude', 'worktrees', 'uw-f')), false);
  assert.deepStrictEqual(picture(b, [b.main.dir]), second);
});

// ---- run folders are flat: always under the main checkout ----

test('a run folder made from a linked worktree is under the main checkout', () => {
  const world = repository();
  const origin = world.main;
  const one = succeeds(world, ['run-worktree', '--plan', 'PLAN-f.md', '--feature', 'one']).folder;
  world.moveTo(one);
  // The calling folder is ahead of the main checkout, and the plan of the new run is only there.
  world.main.write('src/a.js', source(5));
  const head = world.main.commit('work of the run one');
  world.main.write('PLAN-two.md', planOf('two'));
  for (const key of ['plan_confirmed', 'tests_confirmed']) assert.strictEqual(world.cli(['present', '--confirm', key, '--plan', 'PLAN-two.md']).status, 0);
  const planText = world.main.read('PLAN-two.md');

  const made = succeeds(world, worktreeArgs('two'), one);
  assert.strictEqual(made.folder, path.join(origin.dir, '.claude', 'worktrees', 'uw-two'));
  assert.strictEqual(made.base, head.slice(0, 12));
  assert.strictEqual(git(world, made.folder, 'rev-parse', 'HEAD'), head);
  assert.strictEqual(fs.readFileSync(path.join(made.folder, 'PLAN-two.md'), 'utf8'), planText);
  assert.strictEqual(fs.existsSync(path.join(one, '.claude', 'worktrees')), false, 'no run folder inside a run folder');
});

test('an old nested run folder stays and can still resume', () => {
  const world = repository();
  const origin = world.main;
  const outer = succeeds(world, worktreeArgs()).folder;
  // As an earlier version made it: a run folder inside another run folder, started, with a parked card.
  const nested = path.join(outer, '.claude', 'worktrees', 'uw-old');
  origin.git('worktree', 'add', '-q', '-b', 'uw/run/old', nested, 'main');
  world.moveTo(nested);
  world.main.write('PLAN-old.md', planOf('old'));
  for (const key of ['plan_confirmed', 'tests_confirmed']) assert.strictEqual(world.cli(['present', '--confirm', key, '--plan', 'PLAN-old.md']).status, 0);
  world.main.commit('the confirmed plan of the old run');
  succeeds(world, startArgs('old'));
  world.main.write('src/a.js', source(2));
  succeeds(world, ['park', '--plan', 'PLAN-old.md', '--card', 'a', '--feature', 'old', '--reason', 'held for the test']);
  // All but the refs, which every worktree shares: the new run makes a branch.
  const oldFolder = () => picture(world, [nested], 'old').map(({ refs, ...rest }) => rest);
  const before = oldFolder();

  world.moveTo(origin.dir);
  origin.write('PLAN-new.md', planOf('new'));
  for (const key of ['plan_confirmed', 'tests_confirmed']) assert.strictEqual(world.cli(['present', '--confirm', key, '--plan', 'PLAN-new.md']).status, 0);
  succeeds(world, worktreeArgs('new'));

  assert.deepStrictEqual(oldFolder(), before, 'the old run folder changed');
  assert.ok(origin.git('worktree', 'list', '--porcelain').includes(`worktree ${h.fwd(nested)}`), 'the old run folder is no worktree at its place');
  succeeds(world, [...startArgs('old'), '--resume'], nested);
});

// ---- the record ----

test('run json records the real path and the branch of the run folder', () => {
  const world = repository();
  const made = succeeds(world, worktreeArgs());
  const link = path.join(world.root, 'link');
  fs.symlinkSync(made.folder, link, 'junction');
  world.moveTo(link);
  succeeds(world, startArgs());
  const record = () => JSON.parse(fs.readFileSync(path.join(made.folder, '.ultimate-workflow', 'run', 'f', 'run.json'), 'utf8'));
  const holds = (when) => assert.deepStrictEqual([record().folder, record().branch], [fs.realpathSync(made.folder), 'uw/run/f'], when);
  holds('after run-start');
  succeeds(world, ['run-state', '--feature', 'f', '--record', '--review'], link);
  holds('after run-state');
  world.main.write('src/a.js', source(2));
  succeeds(world, ['park', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f', '--reason', 'held for the test'], link);
  succeeds(world, ['run-start', '--plan', 'PLAN-f.md', '--feature', 'f', '--resume-card', 'a'], link);
  holds('after a resume');
});

test('run-start in an ordinary checkout is allowed, and records that folder', () => {
  const world = repository();
  succeeds(world, startArgs());
  const record = JSON.parse(world.main.read('.ultimate-workflow/run/f/run.json'));
  assert.deepStrictEqual([record.folder, record.branch], [world.main.dir, 'uw/run/f']);
});

test('each run command from another folder stops with a named reason and changes nothing', () => {
  const s = started();
  dirtyRunFolder(s);
  for (const command of Object.keys(COMMANDS)) {
    for (const [where, cwd] of [['main checkout', s.origin.dir], ['third worktree', s.third]]) refused(s, command, cwd, [s.folder, `runs in ${cwd}`], `${command} from the ${where}`);
  }
});

test('each run command in the run folder on another branch stops with a named reason', () => {
  const s = started();
  s.run.git('switch', '-q', '-c', 'other');
  for (const command of Object.keys(COMMANDS)) refused(s, command, s.folder, ['uw/run/f', 'the branch other'], `${command} on another branch`);
  s.run.git('switch', '-q', '--detach');
  for (const command of Object.keys(COMMANDS)) refused(s, command, s.folder, ['uw/run/f', 'detached HEAD'], `${command} with a detached HEAD`);
  // (guard) The resume works after the correct branch is checked out.
  s.run.git('switch', '-q', 'uw/run/f');
  succeeds(s.world, COMMANDS.resume());
  assert.strictEqual(s.run.read('src/a.js'), source(2));
});

const BROKEN = [
  ['invalid JSON', () => '{"folder": ', 'is not JSON'],
  ['an empty file', () => '', 'is not JSON'],
  ['not an object', () => '[]', 'is not a JSON object'],
  ['no folder', (good) => ({ ...good, folder: undefined }), 'has no folder'],
  ['no branch', (good) => ({ ...good, branch: undefined }), 'has no branch'],
  ['a folder of a wrong type', (good) => ({ ...good, folder: 7 }), 'has no folder'],
  ['a branch of a wrong type', (good) => ({ ...good, branch: ['uw/run/f'] }), 'has no branch'],
  ['a folder that does not exist', (good) => ({ ...good, folder: `${good.folder}-gone` }), 'which does not exist'],
  ['a folder that is another checkout', (good, s) => ({ ...good, folder: s.origin.dir }), 'but it lies in'],
  ['a branch that is not the run branch', (good) => ({ ...good, branch: 'main' }), 'names the branch main'],
  ['a missing record', () => null, 'is missing'],
];

test('a broken run record stops each run command with no fall back to the shell folder', () => {
  const s = started();
  dirtyRunFolder(s);
  const file = path.join(s.folder, '.ultimate-workflow', 'run', 'f', 'run.json');
  const good = fs.readFileSync(file, 'utf8');
  // Every command reads the record through the one reader (the unit test of readRunFolder holds each fault), so every
  // command meets the first fault and one command each of the others.
  for (const [i, [name, make, fault]] of BROKEN.entries()) {
    const value = make(JSON.parse(good), s);
    if (value === null) fs.rmSync(file);
    else fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
    for (const command of i === 0 ? Object.keys(COMMANDS) : ['card-commit']) refused(s, command, s.folder, ['run.json', fault], `${command} with ${name}`);
    // From another checkout too: the shell folder is never taken in its place.
    refused(s, 'park', s.origin.dir, ['run.json', fault], `park from the main checkout with ${name}`);
    fs.writeFileSync(file, good);
  }
});

test('a run record of an earlier plugin version names the way to continue, and that way works', () => {
  const s = started();
  const run = path.join(s.folder, '.ultimate-workflow', 'run');
  const file = path.join(run, 'f', 'run.json');
  const { folder, branch, ...old } = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify(old));
  for (const command of ['resume of the run', 'run-finish']) refused(s, command, s.folder, ['earlier plugin version', 'To continue the run, delete', 'active.json', 'run-start --resume']);
  fs.rmSync(path.join(run, 'active.json'));
  succeeds(s.world, [...startArgs(), '--resume'], s.folder);
  assert.deepStrictEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8'))).filter((k) => k === 'folder' || k === 'branch').sort(), ['branch', 'folder']);
});

test('an active mark that cannot be read stops each run command in its folder', () => {
  const s = started();
  dirtyRunFolder(s);
  fs.writeFileSync(path.join(s.folder, '.ultimate-workflow', 'run', 'active.json'), '{');
  for (const command of Object.keys(COMMANDS)) refused(s, command, s.folder, ['active.json', 'cannot be read']);
  refused(s, 'park', s.origin.dir, ['active.json', 'cannot be read']);
});

test('a run command in another repository of the plan stops and names the folder of the run', () => {
  const world = h.createWorld({ files: FILES });
  const demo = world.addRepo('demo', FILES);
  world.main.write('PLAN-f.md', h.planText({ front: { ...FRONT, 'test_command@demo': 'node suite.js' }, cards: [{ name: 'a', paths: ['demo/src/a.js'] }] }));
  world.confirm();
  world.main.commit('the confirmed plan');
  const made = succeeds(world, worktreeArgs());
  world.moveTo(made.folder);
  succeeds(world, startArgs());
  demo.write('src/a.js', source(2));
  const before = picture(world, [made.folder, demo.dir]);
  const r = world.cli(['park', '--plan', path.join(made.folder, 'PLAN-f.md'), '--card', 'a', '--feature', 'f', '--reason', 'held for the test'], { cwd: demo.dir });
  assert.ok(r.status !== 0 && r.json && r.json.needs === 'run-folder', said(r));
  assert.ok(r.json.reason.includes(made.folder) && r.json.reason.includes(`runs in ${demo.dir}`), r.json.reason);
  assert.deepStrictEqual(picture(world, [made.folder, demo.dir]), before);
});

test('two runs in two worktrees of one repository each keep their own record', () => {
  const world = h.createWorld({ files: FILES });
  const origin = world.main;
  for (const feature of ['f', 'g']) {
    origin.write(`PLAN-${feature}.md`, planOf(feature));
    for (const key of ['plan_confirmed', 'tests_confirmed']) assert.strictEqual(world.cli(['present', '--confirm', key, '--plan', `PLAN-${feature}.md`]).status, 0);
  }
  origin.commit('the confirmed plans');
  const folders = {};
  for (const feature of ['f', 'g']) {
    folders[feature] = succeeds(world, worktreeArgs(feature)).folder;
    succeeds(world, startArgs(feature), folders[feature]);
  }
  const recordOf = (feature) => fs.readFileSync(path.join(folders[feature], '.ultimate-workflow', 'run', feature, 'run.json'), 'utf8');
  const edit = (feature, file, text) => fs.writeFileSync(path.join(folders[feature], file), text);
  const park = (feature, card) => ['park', '--plan', `PLAN-${feature}.md`, '--card', card, '--feature', feature, '--reason', 'held for the test'];
  const commit = (feature) => ['card-commit', '--plan', `PLAN-${feature}.md`, '--card', 'a', '--feature', feature];
  for (const feature of ['f', 'g']) {
    edit(feature, 'src/a.js', source(2));
    const r = world.sh(`node "${h.fwd(h.VERIFY)}" --plan PLAN-${feature}.md --full`, { cwd: folders[feature] });
    assert.strictEqual(r.status, 0, said(r));
    // The commit check wants the experts part from the run's review: card-commit leaves it to that.
    succeeds(world, commit(feature), folders[feature]);
    edit(feature, 'src/b.js', source(2));
    succeeds(world, park(feature, 'b'), folders[feature]);
  }
  edit('g', 'src/b.js', source(3));
  const before = picture(world, [origin.dir, folders.f, folders.g], 'g');
  for (const args of [park('f', 'c'), commit('f'), ['commit-plan', '--plan', 'PLAN-f.md']]) {
    const r = world.cli(args, { cwd: folders.g });
    assert.ok(r.status !== 0 && r.json && r.json.needs === 'run-folder', said(r));
    assert.ok(r.json.reason.includes(folders.f) && r.json.reason.includes(`runs in ${folders.g}`), r.json.reason);
  }
  assert.deepStrictEqual(picture(world, [origin.dir, folders.f, folders.g], 'g'), before);
  succeeds(world, ['commit-plan', '--plan', 'PLAN-g.md'], folders.g);

  const recordG = recordOf('g');
  const output = path.join(world.root, 'output.json');
  fs.writeFileSync(output, JSON.stringify({ ok: false, feature: 'f', error: 'stopped for the test' }));
  const finish = world.cli(['run-finish', '--output', output], { cwd: folders.f });
  assert.strictEqual(finish.json && finish.json.reason, 'stopped for the test', said(finish));
  assert.strictEqual(fs.existsSync(path.join(folders.f, '.ultimate-workflow', 'run', 'active.json')), false);
  assert.strictEqual(recordOf('g'), recordG);
  edit('g', 'src/c.js', source(4));
  succeeds(world, park('g', 'c'), folders.g);
});

test('with no active run the run commands behave as before', () => {
  // (guard) A repository where no run ever started, and one after a finished run, with its record left behind.
  for (const finished of [false, true]) {
    const world = repository();
    if (finished) {
      succeeds(world, startArgs());
      const output = path.join(world.root, 'output.json');
      fs.writeFileSync(output, JSON.stringify({ ok: false, feature: 'f', error: 'stopped for the test' }));
      world.cli(['run-finish', '--output', output]);
      world.main.write('.ultimate-workflow/run/f/run.json', '{broken');
      if (world.main.status().length) world.main.commit('the card statuses');
    } else world.main.git('switch', '-q', '-c', 'uw/run/f');
    const label = finished ? 'after a finished run' : 'no run';
    world.main.write('src/a.js', source(2));
    succeeds(world, ['park', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f', '--reason', 'held for the test']);
    succeeds(world, ['unpark', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f']);
    const full = world.sh(`node "${h.fwd(h.VERIFY)}" --plan PLAN-f.md --full`);
    assert.strictEqual(full.status, 0, said(full));
    succeeds(world, ['card-commit', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f']);
    assert.strictEqual(world.main.show('HEAD', 'src/a.js'), source(2), label);
    succeeds(world, ['drop-card', '--plan', 'PLAN-f.md', '--card', 'c', '--feature', 'f']);
    fs.appendFileSync(path.join(world.main.dir, 'PLAN-f.md'), '\n');
    succeeds(world, ['commit-plan', '--plan', 'PLAN-f.md']);
  }
});

test('one reader in lib reads the run folder record for all run commands', () => {
  const { readRunFolder } = require(path.join(h.PLUGIN, 'lib', 'run-folder.js'));
  const world = repository();
  assert.deepStrictEqual(readRunFolder(world.main.dir, 'f'), { state: 'none' });
  const write = (value) => world.main.write('.ultimate-workflow/run/f/run.json', value);
  write(JSON.stringify({ folder: world.main.dir, branch: 'uw/run/f' }));
  assert.deepStrictEqual(readRunFolder(world.main.dir, 'f'), { state: 'valid', folder: world.main.dir, branch: 'uw/run/f' });
  for (const [value, fault] of [['{', 'is not JSON'], ['null', 'is not a JSON object'], ['{"branch":"uw/run/f"}', 'has no folder'], [JSON.stringify({ folder: 'main', branch: 'uw/run/f' }), 'has no folder'], [JSON.stringify({ folder: world.main.dir, branch: '' }), 'has no branch']]) {
    write(value);
    const read = readRunFolder(world.main.dir, 'f');
    assert.strictEqual(read.state, 'broken', value);
    assert.ok(read.reason.includes(fault), `${value}: ${read.reason}`);
  }
  world.main.remove('.ultimate-workflow/run/f/run.json');
  world.main.write('.ultimate-workflow/run/active.json', JSON.stringify({ feature: 'f' }));
  assert.strictEqual(readRunFolder(world.main.dir, 'f').state, 'broken', 'a missing record of an active run');
});

test('run md moves the session into the new folder before run start', () => {
  const text = fs.readFileSync(path.join(h.PLUGIN, 'phases', 'run.md'), 'utf8');
  const section = text.slice(text.indexOf('## 2.'), text.indexOf('## 3.'));
  const make = section.indexOf('experts.js" run-worktree --plan');
  const move = section.indexOf('Move the session into that `folder`');
  const start = section.indexOf('experts.js" run-start --plan');
  assert.ok(make !== -1 && move > make && start > move, `order: run-worktree ${make}, move ${move}, run-start ${start}`);
});

// ---- 5.3.0: the plan moves with the run ----

test('a plan that is committed in the old folder stays there, and the new folder has the same plan', () => {
  const world = repository();
  const before = world.main.read('PLAN-f.md');
  const made = succeeds(world, worktreeArgs());
  assert.strictEqual(made.planMoved, undefined);
  assert.match(made.planKept, /PLAN-f\.md is committed/);
  assert.deepStrictEqual([world.main.read('PLAN-f.md'), fs.readFileSync(path.join(made.folder, 'PLAN-f.md'), 'utf8')], [before, before]);
  assert.strictEqual(git(world, world.main.dir, 'status', '--porcelain'), '', 'nothing changed in the old folder');
});

test('after a run in a new folder the run branch merges in the old folder with no plan in the way', async () => {
  const world = h.createWorld({ files: FILES });
  const origin = world.main;
  origin.write('PLAN-f.md', planOf());
  world.confirm();
  const made = succeeds(world, worktreeArgs());
  world.moveTo(made.folder);
  const start = world.start();
  const done = await world.run(start, h.standardModels({
    cards: Object.fromEntries(CARDS.map((c) => [c.name, { tests: { [`test/${c.name}.test.js`]: `require('node:test')('${c.name}', () => require('node:assert').strictEqual(require('../src/${c.name}.js'), 2));\n` }, code: { [`src/${c.name}.js`]: source(2) } }])),
  }));
  assert.strictEqual(done.result.ok, true, JSON.stringify(done.result));
  const r = world.sh('git merge --ff-only uw/run/f', { cwd: origin.dir });
  assert.strictEqual(r.status, 0, said(r));
  assert.match(origin.read('PLAN-f.md'), /status: committed/, 'the old folder has the plan of the run');
});

test('card-commit records a verify card that changed no file as verified with no commit, and still refuses a task card', () => {
  // Run 1c (2026-11-29): such a card parked on "nothing to commit" at every resume, and the run was never reviewed.
  const world = h.createWorld({ files: FILES });
  world.main.write('PLAN-f.md', h.planText({ feature: 'f', front: FRONT, cards: [...CARDS, { name: 'v1', paths: ['src/a.js'] }] }));
  world.confirm();
  world.main.commit('the confirmed plan');
  succeeds(world, startArgs());
  const head = git(world, world.main.dir, 'rev-parse', 'HEAD');
  const task = world.cli(['card-commit', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f']);
  assert.ok(task.status !== 0 && task.json && task.json.ok === false, said(task));
  assert.match(task.json.reason, /nothing to commit: the card changed no file/);
  const done = succeeds(world, ['card-commit', '--plan', 'PLAN-f.md', '--card', 'v1', '--feature', 'f']);
  assert.deepStrictEqual([done.verified, done.commit], [true, '']);
  assert.strictEqual(git(world, world.main.dir, 'rev-parse', 'HEAD'), head, 'no commit');
  const cardsLib = require(path.join(h.PLUGIN, 'experts', 'cards.js'));
  const v1 = cardsLib.findCard(world.main.read('PLAN-f.md'), 'v1');
  assert.deepStrictEqual([v1.status, v1.committed], ['verified', 'verified']);
  const again = world.cli(['card-commit', '--plan', 'PLAN-f.md', '--card', 'v1', '--feature', 'f']);
  assert.ok(again.json && again.json.ok === false, 'a card already done is not verified again');
});

// ---- a task card with no change ----

/** A suite that fails while the ignored file `.ultimate-workflow/red` is there. */
const RED_SUITE = "process.exit(require('fs').existsSync('.ultimate-workflow/red') ? 1 : 0);\n";

/** A started run of cards a, b and c (c depends on b), and what one card's own test run and commit do in it. */
function taskRun({ front = {}, files = {}, paths = ['src/b.js'] } = {}) {
  const world = h.createWorld({ files: { ...FILES, 'suite.js': RED_SUITE, ...files } });
  world.main.write('PLAN-f.md', h.planText({ feature: 'f', front: { ...FRONT, ...front }, cards: [{ name: 'a', paths: ['src/a.js'] }, { name: 'b', paths }, { name: 'c', paths: ['src/c.js'], depends: ['b'] }] }));
  world.confirm();
  world.main.commit('the confirmed plan');
  succeeds(world, startArgs());
  const cardsLib = require(path.join(h.PLUGIN, 'experts', 'cards.js'));
  return {
    world,
    card: (name) => cardsLib.findCard(world.main.read('PLAN-f.md'), name),
    /** The test run of one card, with the card's own targeted file, as the run makes it. */
    test(name) {
      const file = `.ultimate-workflow/run/f/cards/${name}/targeted.txt`;
      world.main.write(file, 'node suite.js\n');
      return world.sh(`node "${h.fwd(h.VERIFY)}" --plan PLAN-f.md --targeted-file ${file}`);
    },
    commit: (name) => world.cli(['card-commit', '--plan', 'PLAN-f.md', '--card', name, '--feature', 'f', '--full-at-end']),
  };
}
const passes = (r) => assert.strictEqual(r.status, 0, said(r));
const closed = (r) => assert.ok(r.status === 0 && r.json && r.json.ok === true, said(r));

test('a task card with passing tests and no change closes as done', () => {
  const run = taskRun();
  const head = run.world.main.head();
  passes(run.test('b'));
  const done = run.commit('b');
  closed(done);
  assert.strictEqual(done.json.commit, '', said(done));
  assert.strictEqual(run.world.main.head(), head, 'no commit');
  assert.ok(run.card('b').committed, 'the plan shows b as done, so card c can start');
  run.world.main.write('src/c.js', source(2));
  passes(run.test('c'));
  closed(run.commit('c'));
});

test('a card with no change and no passing test does not close', () => {
  const run = taskRun();
  const { main } = run.world;
  const noRecords = () => ['verify.json', 'verify-related.json'].forEach((f) => main.remove(`.ultimate-workflow/${f}`));
  const rows = {
    'a red test run': () => {
      main.write('.ultimate-workflow/red', '');
      assert.notStrictEqual(run.test('b').status, 0);
      main.remove('.ultimate-workflow/red');
    },
    'no test run': () => noRecords(),
    'the passing related record that card a left behind': () => {
      noRecords();
      main.write('src/a.js', source(2));
      passes(run.test('a'));
      closed(run.commit('a'));
    },
    'a passing record of a clean tree at an earlier HEAD': () => {
      noRecords();
      passes(run.test('b'));
      main.write('src/other.js', source(1));
      main.commit('the HEAD moves');
    },
  };
  for (const [label, make] of Object.entries(rows)) {
    make();
    const r = run.commit('b');
    assert.ok(r.status !== 0 && r.json && r.json.ok === false && r.json.reason, `${label}: ${said(r)}`);
    assert.ok(!run.card('b').committed && !/^(committed|verified)/.test(run.card('b').status || ''), `${label}: the plan shows b as done`);
  }
  passes(run.test('b'));
  closed(run.commit('b'));
  assert.ok(run.card('b').committed);
});

// pinned: it guards the branch of code that the no-change close changes.
test('a card whose only change is left out of the commit does not close as no change', () => {
  const run = taskRun({ front: { volatile_paths: 'data/*.json' }, files: { 'data/x.json': '0\n' }, paths: ['src/b.js', 'data/x.json'] });
  run.world.main.write('data/x.json', '1\n');
  passes(run.test('b'));
  const r = run.commit('b');
  assert.ok(r.status !== 0 && r.json && r.json.ok === false, said(r));
  assert.match(r.json.reason, /data\/x\.json/);
  assert.strictEqual(run.world.main.read('data/x.json'), '1\n');
  assert.ok(!run.card('b').committed);
});
