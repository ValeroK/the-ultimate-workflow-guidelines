'use strict';

// PLAN-lighter-flow.md, card start: rules 7, 9 and 14 of memory/holds.md.
//
// What is real: every command (run-worktree, run-start, card-commit, loop-note, run-report, verify.js) and git run as
// processes in temporary repositories, and a whole run goes through the real run script (lib/run-harness.js). Only the
// model roles are fakes. A restart is judged in the run's own folder: a linked worktree that run-worktree made.

const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const h = require('./lib/run-harness.js');
const { rowOf } = require(path.join(h.PLUGIN, 'lib', 'holds.js'));
const autopilot = require(path.join(h.PLUGIN, 'experts', 'autopilot.js'));

const FRONT = { test_command: 'node suite.js', test_related_command: 'node suite.js {files}' };
// The suite does what the ignored control file says, so a change of it moves no fingerprint.
const SUITE = [
  "const fs = require('fs');",
  "let control = {};",
  "try { control = JSON.parse(fs.readFileSync('.ultimate-workflow/suite.json', 'utf8')); } catch {}",
  "if (control.broken) { console.log('the machine is not ready'); process.exit(1); }",
  "for (const name of control.red || []) console.log(`not ok 1 - ${name}`);",
  "if ((control.red || []).length) process.exit(1);",
  '',
].join('\n');
// The setup command notes that it ran. It leaves a file or fails when its control file says so.
const SETUP = [
  "const fs = require('fs');",
  "let control = {};",
  "try { control = JSON.parse(fs.readFileSync('.ultimate-workflow/setup.json', 'utf8')); } catch {}",
  "for (const [file, text] of Object.entries(control.writes || {})) fs.writeFileSync(file, text);",
  "if (control.fail) { console.log('no network'); process.exit(3); }",
  '',
].join('\n');

const source = (value) => `module.exports = ${value};\n`;
const said = (r) => `${r.stdout}${r.stderr}`;
const card = (name, paths = [`src/${name}.js`, `test/${name}.test.js`]) => ({ name, paths });
const CARDS = [card('a'), card('b')];

const succeeds = (world, args, cwd = world.main.dir) => {
  const r = world.cli(args, { cwd });
  assert.ok(r.status === 0 && r.json && r.json.ok === true, `${args.join(' ')} (exit ${r.status}):\n${said(r)}`);
  return r.json;
};
const START = ['run-start', '--plan', 'PLAN-f.md', '--feature', 'f'];
const RESUME = [...START, '--resume'];

/**
 * A confirmed plan in a repository, and the run's own folder made by run-worktree: `world.main` is that folder,
 * `origin` the main checkout. `demo` adds a second repository. With `start`, the first run-start has run there.
 */
function runFolder({ files = {}, front = {}, cards = CARDS, demo = null, start = true, extra = '' } = {}) {
  const both = { ...FRONT, ...(demo ? { repos: 'demo=../demo', 'test_command@demo': 'node suite.js' } : {}), ...front };
  const all = demo && !cards.some((c) => c.paths.some((p) => p.startsWith('demo:'))) ? [...cards, card('d', ['demo:src/d.js'])] : cards;
  const world = h.createWorld({ files: { 'suite.js': SUITE, 'setup.js': SETUP, 'src/a.js': source(1), 'src/b.js': source(1), ...files } });
  if (demo) world.addRepo('demo', { 'suite.js': SUITE, 'src/d.js': source(1), ...demo });
  world.main.write(world.planFile, h.planText({ front: both, cards: all, extra }));
  world.confirm();
  world.main.commit('the confirmed plan');
  const origin = world.main;
  const made = succeeds(world, ['run-worktree', '--plan', 'PLAN-f.md', '--feature', 'f']);
  world.moveTo(made.folder);
  const s = { world, origin, main: world.main, demo: world.repos.demo };
  if (start) s.started = succeeds(world, START);
  return s;
}

const gitRaw = (s, repo, args, options = {}) => spawnSync('git', args, { cwd: repo.dir, env: s.world.env, maxBuffer: 64 * 1024 * 1024, ...options });
/** The exact bytes a ref holds for a file, or null. */
const blobAt = (s, repo, ref, file) => {
  const r = gitRaw(s, repo, ['cat-file', 'blob', `${ref}:${file}`]);
  return r.status === 0 ? r.stdout : null;
};
const modeAt = (s, repo, ref, file) => repo.git('--literal-pathspecs', 'ls-tree', ref, '--', file).split(' ')[0];
const refsOf = (repo) => repo.git('for-each-ref', '--format=%(refname) %(objectname)');
const savedBranches = (repo) => repo.git('for-each-ref', '--format=%(refname:short)', 'refs/heads/uw/saved').split('\n').filter(Boolean);
/** The porcelain lines, the plan left out. */
const dirt = (repo) => repo.status().filter((l) => !/PLAN-[^/]*\.md$/.test(l));

/** The bytes of everything under a folder, links not followed, `.git` left out. */
function treeBytes(dir, rel = '') {
  const out = {};
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    if (e.name === '.git' && !rel) continue;
    const at = rel ? `${rel}/${e.name}` : e.name;
    if (at === '.ultimate-workflow') continue;
    // A name that is not UTF-8 cannot be opened by this text; its case reads it by its bytes.
    if (e.name.includes('�')) out[at] = 'a name that is not UTF-8';
    else if (e.isSymbolicLink()) out[at] = `link ${fs.readlinkSync(path.join(dir, at))}`;
    else if (e.isDirectory()) Object.assign(out, treeBytes(dir, at));
    else out[at] = crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, at))).digest('hex');
  }
  return out;
}
const picture = (repo) => ({ head: repo.head(), branch: repo.branch(), refs: refsOf(repo), status: repo.status(), bytes: treeBytes(repo.dir) });

/** The command refuses with this `needs`, names each reason, and changes nothing in any of the repositories. */
function refusedUnchanged(s, { args = RESUME, cwd = s.main.dir, needs, reason = [], repos = [s.main, s.demo].filter(Boolean), label = '' }) {
  const before = repos.map(picture);
  const r = s.world.cli(args, { cwd });
  assert.ok(r.status !== 0 && r.json && r.json.ok === false, `${label}: not refused (exit ${r.status}):\n${said(r)}`);
  if (needs) assert.strictEqual(r.json.needs, needs, `${label}: ${r.line}`);
  for (const part of [].concat(reason)) assert.match(r.json.reason, part, label);
  assert.deepStrictEqual(repos.map(picture), before, `${label}: something changed`);
  return r.json;
}

/** The report of a run that built nothing, written by the real report command. */
function reportNow(s) {
  s.main.write('.ultimate-workflow/run/result.json', JSON.stringify({ ok: true, feature: 'f', branch: 'uw/run/f', base: 'abc', cards: [], review: { ran: false }, harvest: { ran: false } }));
  const r = succeeds(s.world, ['run-report', '--result', '.ultimate-workflow/run/result.json']);
  return s.main.read(r.report);
}

// ---- rule 7 -----------------------------------------------------------------------------------

const ODD = 'src/we are [1] *.js';
const DIRTY_FILES = {
  '.gitignore': '.ultimate-workflow/\nignored.log\n',
  '.gitattributes': '*.crlf text\n',
  'src/mod.js': 'mod 0\n',
  'src/staged.js': 'staged 0\n',
  'src/both.js': 'both 0\n',
  'src/gone.js': 'gone 0\n',
  'src/old.js': 'the file that is renamed, with enough text to be found again\n',
  'src/we are 1 x.js': 'a neighbour that the odd name would match as a pattern\n',
  'src/lines.crlf': 'one\ntwo\n',
  'bin.dat': 'x',
};
const BINARY = Buffer.from([0, 1, 2, 255, 254, 13, 10, 0, 128]);

/** Every kind of uncommitted work in one repository. The bytes each file must have on the side branch. */
function makeWork(repo, tag) {
  repo.write('src/mod.js', `mod ${tag}\n`);
  repo.write('src/staged.js', `staged ${tag}\n`);
  repo.git('add', 'src/staged.js');
  repo.write('src/both.js', `staged first ${tag}\n`);
  repo.git('add', 'src/both.js');
  repo.write('src/both.js', `then changed ${tag}\n`);
  repo.remove('src/gone.js');
  repo.git('mv', 'src/old.js', 'src/renamed.js');
  repo.write('src/new.js', `untracked ${tag}\n`);
  fs.writeFileSync(path.join(repo.dir, 'bin.dat'), BINARY);
  repo.write(ODD, `odd ${tag}\n`);
  // With a text attribute a plain `git add` would store these bytes with other line ends.
  repo.write('src/lines.crlf', `one ${tag}\r\ntwo\r\n`);
  repo.write('ignored.log', `ignored ${tag}\n`);
  const present = ['src/mod.js', 'src/staged.js', 'src/both.js', 'src/renamed.js', 'src/new.js', 'bin.dat', ODD, 'src/lines.crlf'];
  return { present: Object.fromEntries(present.map((f) => [f, fs.readFileSync(path.join(repo.dir, f))])), gone: ['src/gone.js', 'src/old.js'] };
}

test('rule 7: a restart never moves the uncommitted work of another repository', () => {
  // The second repository is on the run branch and the record names it: it is still the user's own checkout.
  for (const mainDirty of [false, true]) {
    const s = runFolder({ files: DIRTY_FILES, demo: DIRTY_FILES });
    makeWork(s.demo, 'demo');
    if (mainDirty) s.main.write('src/a.js', source(2));
    assert.strictEqual(s.demo.branch(), 'uw/run/f');
    const r = refusedUnchanged(s, { needs: 'uncommitted', reason: [/demo:src\/mod\.js/, /demo:src\/new\.js/, /not a folder that the run made/], label: `main dirty: ${mainDirty}` });
    assert.ok(r.files.includes('demo:src/mod.js'), JSON.stringify(r));
    assert.deepStrictEqual([savedBranches(s.main), savedBranches(s.demo)], [[], []]);
  }
  // A linked worktree that the user made is not one the run made.
  const s = runFolder({ demo: {}, start: false });
  const theirs = path.join(s.world.root, 'demo-theirs');
  s.demo.git('worktree', 'add', '-q', '-b', 'uw/run/f', theirs);
  s.main.write('PLAN-f.md', s.main.read('PLAN-f.md').replace('demo=../demo', 'demo=../demo-theirs'));
  s.world.confirm();
  succeeds(s.world, START);
  fs.writeFileSync(path.join(theirs, 'src', 'd.js'), source('"mine"'));
  const r = s.world.cli(RESUME);
  assert.deepStrictEqual([r.status !== 0, r.json.ok, r.json.needs], [true, false, 'uncommitted'], said(r));
  assert.match(r.json.reason, /demo:src\/d\.js/);
  assert.strictEqual(fs.readFileSync(path.join(theirs, 'src', 'd.js'), 'utf8'), source('"mine"'));
});

test('rule 7: a restart saves the uncommitted work of the run folder to a side branch, names it and goes on', () => {
  const s = runFolder({ files: DIRTY_FILES });
  const places = [{ repo: s.main, tag: 'main' }].map((p) => ({ ...p, head: p.repo.head(), work: makeWork(p.repo, p.tag) }));

  const done = succeeds(s.world, RESUME);
  assert.strictEqual(done.saved && done.saved.branch, 'uw/saved/f-1', JSON.stringify(done));
  assert.ok(done.saved.files.includes('src/mod.js'), JSON.stringify(done.saved));
  assert.ok(done.scriptPath, 'the restart goes on');

  for (const { repo, tag, head, work } of places) {
    for (const [file, bytes] of Object.entries(work.present)) assert.deepStrictEqual(blobAt(s, repo, 'uw/saved/f-1', file), bytes, `${tag}: ${file}`);
    for (const file of work.gone) assert.strictEqual(blobAt(s, repo, 'uw/saved/f-1', file), null, `${tag}: ${file} is deleted on the branch`);
    // What was staged and then changed again stays reachable from the side branch too.
    assert.ok(repo.git('log', '-p', '--format=%s', `${head}..uw/saved/f-1`).includes(`+staged first ${tag}`), `${tag}: the staged content is kept`);
    assert.deepStrictEqual(dirt(repo), [], `${tag}: the tree is clean`);
    for (const file of ['src/mod.js', 'src/gone.js', 'src/old.js']) assert.strictEqual(repo.read(file), DIRTY_FILES[file], `${tag}: ${file} is as the last commit has it`);
    for (const file of ['src/new.js', 'src/renamed.js', ODD]) assert.ok(!repo.exists(file), `${tag}: ${file}`);
    assert.strictEqual(repo.read('src/we are 1 x.js'), DIRTY_FILES['src/we are 1 x.js'], `${tag}: no name was read as a pattern`);
    assert.strictEqual(repo.read('ignored.log'), `ignored ${tag}\n`, `${tag}: an ignored file is not touched`);
    assert.strictEqual(blobAt(s, repo, 'uw/saved/f-1', 'ignored.log'), null, tag);
    // The run branch has the plan commits only.
    const since = repo.git('log', '--format=', '--name-only', `${head}..HEAD`).split('\n').filter(Boolean);
    assert.deepStrictEqual(since.filter((f) => !/^PLAN-[^/]*\.md$/.test(f)), [], `${tag}: the run branch holds none of the saved work`);
  }
  const report = reportNow(s);
  const lines = report.split('\n').filter((l) => l.startsWith(`- ${rowOf(7).user}`) && l.includes('uw/saved/f-1'));
  assert.strictEqual(lines.length, 1, report);
});

test('rule 7: changes that must stay in the folder stay, and setup runs after the save', () => {
  const s = runFolder({ files: { 'times.json': '0\n' }, front: { volatile_paths: 'times.json', setup: 'node setup.js' } });
  s.main.write('PLAN-f.md', s.main.read('PLAN-f.md').replace('- a: card a', '- a: card a, in other words'));
  s.world.confirm();
  s.main.write('.ultimate-workflow/keep.json', '{"mine":true}\n');
  s.main.write('times.json', 'changed\n');
  s.main.write('src/a.js', source(2));
  // The setup command leaves a file that git does not ignore.
  s.main.write('.ultimate-workflow/setup.json', JSON.stringify({ writes: { 'left.txt': 'left\n' } }));
  const r = s.world.cli(RESUME);
  assert.deepStrictEqual([r.status !== 0, r.json.ok, r.json.needs], [true, false, 'setup'], said(r));
  assert.match(r.json.reason, /left\.txt/);
  assert.strictEqual(r.json.saved && r.json.saved.branch, 'uw/saved/f-1', 'a stop after the save still names the branch');
  assert.match(r.json.reason, /uw\/saved\/f-1/);
  assert.strictEqual(blobAt(s, s.main, 'uw/saved/f-1', 'src/a.js').toString(), source(2));
  assert.strictEqual(blobAt(s, s.main, 'uw/saved/f-1', 'left.txt'), null, 'the file of the setup command is not on the side branch');
  assert.strictEqual(blobAt(s, s.main, 'uw/saved/f-1', 'times.json').toString(), '0\n', 'a volatile file is not saved');
  assert.strictEqual(s.main.read('left.txt'), 'left\n');
  assert.strictEqual(s.main.read('times.json'), 'changed\n');
  assert.strictEqual(s.main.read('.ultimate-workflow/keep.json'), '{"mine":true}\n');
  assert.match(s.main.read('PLAN-f.md'), /- a: card a, in other words/);
});

test('rule 7: a second restart makes the next number and overwrites no branch', () => {
  const s = runFolder();
  const first = s.main.head();
  const other = s.main.git('commit-tree', `${first}^{tree}`, '-p', first, '-m', 'an older save');
  s.main.git('branch', 'uw/saved/f-1', first);
  s.main.git('branch', 'uw/saved/f-3', other);
  s.main.write('src/a.js', source(2));
  assert.strictEqual(succeeds(s.world, RESUME).saved.branch, 'uw/saved/f-4');
  assert.deepStrictEqual([s.main.git('rev-parse', 'uw/saved/f-1'), s.main.git('rev-parse', 'uw/saved/f-3')], [first, other]);
  s.main.write('src/a.js', source(3));
  assert.strictEqual(succeeds(s.world, RESUME).saved.branch, 'uw/saved/f-5');
  assert.strictEqual(blobAt(s, s.main, 'uw/saved/f-4', 'src/a.js').toString(), source(2));

  // The number is taken only in the second repository.
  const t = runFolder({ demo: {} });
  const theirs = t.demo.head();
  t.demo.git('branch', 'uw/saved/f-1', theirs);
  t.main.write('src/a.js', source(2));
  assert.strictEqual(succeeds(t.world, RESUME).saved.branch, 'uw/saved/f-2');
  assert.strictEqual(t.demo.git('rev-parse', 'uw/saved/f-1'), theirs);
});

test('rule 7: a restart with a clean folder makes no side branch', () => {
  const s = runFolder({ demo: {} });
  const done = succeeds(s.world, RESUME);
  assert.strictEqual(done.saved, undefined, JSON.stringify(done));
  assert.deepStrictEqual([savedBranches(s.main), savedBranches(s.demo)], [[], []]);
});

test('rule 7: a folder not proven to be the run\'s own stops and changes nothing', () => {
  // The main checkout of the user, also when a run was started in it.
  const world = h.createWorld({ files: { 'suite.js': SUITE, 'src/a.js': source(1) } });
  world.main.write('PLAN-f.md', h.planText({ front: FRONT, cards: [card('a')] }));
  world.confirm();
  world.main.commit('the confirmed plan');
  succeeds(world, START);
  world.main.write('src/a.js', source('"mine"'));
  world.main.write('mine.txt', 'mine\n');
  refusedUnchanged({ world, main: world.main }, { needs: 'uncommitted', reason: [/mine\.txt/, /src\/a\.js/], label: 'the main checkout' });

  // The main checkout while the run has its own folder.
  const s = runFolder();
  s.main.remove('.ultimate-workflow/run/active.json');
  s.origin.write('src/a.js', source('"mine"'));
  refusedUnchanged(s, { cwd: s.origin.dir, repos: [s.origin, s.main], label: 'the main checkout beside the run folder' });

  // A folder on the run branch with no run record.
  const bare = runFolder({ start: false });
  bare.main.write('src/a.js', source('"mine"'));
  bare.main.write('mine.txt', 'mine\n');
  refusedUnchanged(bare, { needs: 'uncommitted', reason: /mine\.txt/, label: 'no run record' });

  // A second repository that the record does not name.
  const two = runFolder({ demo: {} });
  const record = JSON.parse(two.main.read('.ultimate-workflow/run/f/run.json'));
  delete record.repos;
  two.main.write('.ultimate-workflow/run/f/run.json', JSON.stringify(record));
  two.demo.write('src/d.js', source('"mine"'));
  two.main.write('src/a.js', source('"mine"'));
  refusedUnchanged(two, { needs: 'uncommitted', reason: /demo:src\/d\.js/, label: 'a repository with no record' });

  // A second repository that is on another branch: its work is not the run's.
  const away = runFolder({ demo: {} });
  away.demo.git('switch', '-q', 'main');
  away.demo.write('src/d.js', source('"mine"'));
  refusedUnchanged(away, { needs: 'uncommitted', reason: /demo:src\/d\.js/, label: 'a repository on another branch' });
});

test('rule 7: an unsafe save stops and deletes nothing', () => {
  const commitOn = (repo, branch, file, text) => {
    repo.git('switch', '-q', '-c', branch);
    repo.write(file, text);
    repo.git('add', '--', file);
    repo.git('commit', '-q', '-m', branch);
    repo.git('switch', '-q', 'uw/run/f');
  };
  const diverge = (s) => {
    // The plan lines that run start wrote are committed first, so git can rebase.
    s.main.commit('the plan as run start left it');
    commitOn(s.main, 'side', 'src/b.js', source('"side"'));
    s.main.write('src/b.js', source('"run"'));
    s.main.git('add', 'src/b.js');
    s.main.git('commit', '-q', '-m', 'run side');
  };
  const badName = (s) => Buffer.concat([Buffer.from(`${s.main.dir}/bad-`), Buffer.from([0xff]), Buffer.from('.txt')]);
  const cases = {
    'an unresolved merge': {
      reason: /merge/i,
      make: (s) => {
        diverge(s);
        assert.notStrictEqual(gitRaw(s, s.main, ['merge', 'side']).status, 0);
      },
    },
    'a merge in progress': {
      reason: /merge/i,
      make: (s) => {
        commitOn(s.main, 'side', 'src/side.js', source(1));
        s.main.git('merge', '--no-ff', '--no-commit', '-q', 'side');
      },
    },
    'a rebase in progress': {
      reason: /rebase/i,
      make: (s) => {
        // The run is over, so the folder check of an active run does not answer first.
        s.main.remove('.ultimate-workflow/run/active.json');
        diverge(s);
        assert.notStrictEqual(gitRaw(s, s.main, ['rebase', 'side']).status, 0);
      },
    },
    'a nested repository': {
      reason: /nested|its own repository/i,
      make: (s) => {
        s.main.write('vendor/lib/lib.js', source(1));
        const at = { dir: path.join(s.main.dir, 'vendor', 'lib') };
        gitRaw(s, at, ['init', '-q']);
        s.main.write('src/a.js', source(2));
      },
      more: (s) => assert.ok(fs.existsSync(path.join(s.main.dir, 'vendor', 'lib', '.git'))),
    },
    // Git's names are read as text, so a save would miss this file. Linux keeps such a name as it is.
    ...(process.platform === 'linux'
      ? {
          'a file name that is not UTF-8': {
            reason: /not UTF-8/,
            make: (s) => {
              fs.writeFileSync(badName(s), 'mine\n');
              s.main.write('src/a.js', source(2));
            },
            more: (s) => assert.strictEqual(fs.readFileSync(badName(s), 'utf8'), 'mine\n'),
          },
        }
      : {}),
    // To put the last commit back would delete the folder, with the ignored file in it.
    'an ignored file where a tracked file must come back': {
      reason: /ignored\.log|src\/mod\.js/,
      files: { '.gitignore': '.ultimate-workflow/\nignored.log\n', 'src/mod.js': 'mod 0\n' },
      make: (s) => {
        s.main.remove('src/mod.js');
        s.main.write('src/mod.js/ignored.log', 'mine\n');
        s.main.write('src/a.js', source(2));
      },
      more: (s) => assert.strictEqual(s.main.read('src/mod.js/ignored.log'), 'mine\n'),
    },
    'a ref that cannot be written': {
      reason: /uw\/saved/,
      make: (s) => {
        s.main.git('branch', 'uw/saved');
        s.main.write('src/a.js', source(2));
        s.main.write('new.txt', 'new\n');
      },
    },
  };
  for (const [label, c] of Object.entries(cases)) {
    const s = runFolder({ files: c.files || {} });
    c.make(s);
    refusedUnchanged(s, { needs: 'unsafe-save', reason: c.reason, label });
    if (c.more) c.more(s);
  }
});

test('rule 7: the side-branch save and cleanup never follow a link', () => {
  const SENTINEL = 'SENTINEL-SECRET-uw-7f3a\n';
  const make = () => {
    const s = runFolder({ files: { 'src/replaced.js': source(1), 'docs/note.txt': 'note 0\n' } });
    const outside = path.join(s.world.root, 'outside');
    fs.mkdirSync(path.join(outside, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(outside, 'secret.txt'), SENTINEL);
    fs.writeFileSync(path.join(outside, 'docs', 'note.txt'), SENTINEL);
    const link = (at, target, type) => fs.symlinkSync(target, path.join(s.main.dir, at), type);
    link('to-secret', path.join(outside, 'secret.txt'), 'file');
    link('to-folder', outside, 'junction');
    s.main.remove('src/replaced.js');
    link('src/replaced.js', path.join(outside, 'secret.txt'), 'file');
    // A tracked folder replaced by a link to a folder that holds a file of the same name.
    fs.rmSync(path.join(s.main.dir, 'docs'), { recursive: true });
    link('docs', path.join(outside, 'docs'), 'junction');
    return { s, outside, link };
  };
  const untouched = (outside) => {
    assert.strictEqual(fs.readFileSync(path.join(outside, 'secret.txt'), 'utf8'), SENTINEL);
    assert.strictEqual(fs.readFileSync(path.join(outside, 'docs', 'note.txt'), 'utf8'), SENTINEL);
  };
  // A link into the main checkout stops the start, and nothing changes.
  const a = make();
  a.link('to-main', path.join(a.s.origin.dir, 'src'), 'junction');
  refusedUnchanged(a.s, { needs: 'links', repos: [a.s.main, a.s.origin], label: 'a link into the main checkout' });
  untouched(a.outside);

  const { s, outside } = make();
  const done = succeeds(s.world, RESUME);
  assert.strictEqual(done.saved.branch, 'uw/saved/f-1');
  for (const [file, target] of [['to-secret', 'secret.txt'], ['to-folder', ''], ['src/replaced.js', 'secret.txt'], ['docs', 'docs']]) {
    assert.strictEqual(modeAt(s, s.main, 'uw/saved/f-1', file), '120000', file);
    assert.strictEqual(blobAt(s, s.main, 'uw/saved/f-1', file).toString(), path.join(outside, target), file);
  }
  const secret = gitRaw(s, s.main, ['hash-object', '--no-filters', path.join(outside, 'secret.txt')], { encoding: 'utf8' }).stdout.trim();
  assert.notStrictEqual(gitRaw(s, s.main, ['cat-file', '-e', secret]).status, 0, 'no git object holds the secret');
  untouched(outside);
  assert.strictEqual(s.main.read('docs/note.txt'), 'note 0\n', 'the tracked folder is back');
  assert.ok(!fs.lstatSync(path.join(s.main.dir, 'docs')).isSymbolicLink());
  assert.strictEqual(s.main.read('src/replaced.js'), source(1));
  assert.deepStrictEqual(dirt(s.main), []);
});

test('rule 7: a restart does not hide or lose an uncommitted plan edit', () => {
  const goal = runFolder({ extra: '## Goal\n\n- G1. The value is two.' });
  goal.main.write('PLAN-f.md', goal.main.read('PLAN-f.md').replace('The value is two.', 'The value is nine.'));
  goal.main.write('PLAN-other.md', 'another plan\n');
  goal.main.write('src/a.js', source(2));
  refusedUnchanged(goal, { needs: 'confirmation', reason: /the goals/, label: 'a changed goal' });
  assert.match(goal.main.read('PLAN-f.md'), /The value is nine\./);
  assert.strictEqual(goal.main.read('PLAN-other.md'), 'another plan\n');

  const prose = runFolder();
  prose.main.write('PLAN-f.md', prose.main.read('PLAN-f.md').replace('- a: card a', '- a: card a, in other words'));
  prose.main.write('PLAN-other.md', 'another plan\n');
  prose.main.write('src/a.js', source(2));
  const done = succeeds(prose.world, RESUME);
  assert.strictEqual(done.saved.branch, 'uw/saved/f-1');
  assert.deepStrictEqual(done.saved.files, ['src/a.js']);
  assert.match(prose.main.read('PLAN-f.md'), /- a: card a, in other words/);
  assert.strictEqual(prose.main.read('PLAN-other.md'), 'another plan\n');
  assert.match(reportNow(prose), new RegExp(`^- ${rowOf(8).user}: card a changed`, 'm'));
});

// (guard) Each of these stops is there before this card.
test('rule 7: each kept start stop still stops', () => {
  const check = (label, { make, args = START, cwd, needs, reason, front, files, demo }) => {
    const s = runFolder({ start: false, front, files, demo });
    const where = (make && make(s)) || {};
    const head = s.main.head();
    const r = s.world.cli(args, { cwd: where.cwd || cwd || s.main.dir });
    assert.ok(r.status !== 0 && r.json && r.json.ok === false, `${label}: ${said(r)}`);
    if (needs) assert.strictEqual(r.json.needs, needs, `${label}: ${r.line}`);
    assert.match(r.json.reason, reason, label);
    assert.strictEqual(s.main.head(), head, `${label}: nothing is committed`);
    assert.ok(!s.main.exists('.ultimate-workflow/run/run.args.json'), `${label}: no run script`);
  };
  check('a wrong folder', {
    make: (s) => {
      succeeds(s.world, START);
      fs.rmSync(path.join(s.main.dir, '.ultimate-workflow', 'run', 'run.args.json'));
      return { cwd: s.origin.dir };
    },
    needs: 'run-folder',
    reason: /works in the folder/,
  });
  check('a wrong branch', {
    make: (s) => {
      succeeds(s.world, START);
      fs.rmSync(path.join(s.main.dir, '.ultimate-workflow', 'run', 'run.args.json'));
      s.main.git('switch', '-q', '-c', 'elsewhere');
    },
    needs: 'run-folder',
    reason: /works on the branch uw\/run\/f/,
  });
  check('a dirty first start', { make: (s) => s.main.write('mine.txt', 'mine\n'), needs: 'uncommitted', reason: /mine\.txt/ });
  check('another active run', {
    make: (s) => {
      // The run of g works in this folder: its mark is here and its branch is checked out.
      s.main.git('switch', '-q', '-c', 'uw/run/g');
      s.main.write('.ultimate-workflow/run/active.json', JSON.stringify({ feature: 'g', plan: 'PLAN-g.md', started: 'now' }));
    },
    needs: 'other-run',
    reason: /the run of "g"/,
  });
  check('a folder link into another checkout', {
    files: { '.gitignore': '.ultimate-workflow/\ndeps\n' },
    make: (s) => fs.symlinkSync(path.join(s.origin.dir, 'src'), path.join(s.main.dir, 'deps'), 'junction'),
    needs: 'links',
    reason: /deps/,
  });
  check('no git author', {
    make: (s) => {
      s.main.git('config', '--unset', 'user.email');
      s.main.git('config', '--unset', 'user.name');
      s.main.git('config', 'user.useConfigOnly', 'true');
    },
    needs: 'identity',
    reason: /no author/,
  });
  check('a failed setup command', {
    front: { setup: 'node setup.js' },
    make: (s) => s.main.write('.ultimate-workflow/setup.json', JSON.stringify({ fail: true })),
    needs: 'setup',
    reason: /setup command failed/,
  });

  // An old Git.
  const old = runFolder({ start: false });
  const r = autopilot.runStart(old.main.dir, { plan: 'PLAN-f.md', feature: 'f', gitVersion: 'git version 2.30.2' });
  assert.deepStrictEqual([r.ok, r.needs], [false, 'git-version'], JSON.stringify(r));

  // Parked work whose restore would lose what the folder has.
  const s = runFolder();
  s.main.write('src/a.js', source('"held"'));
  succeeds(s.world, ['park', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f', '--reason', 'held for the test']);
  s.main.write('src/a.js', source('"other"'));
  s.main.git('add', 'src/a.js');
  s.main.git('commit', '-q', '-m', 'the same line changed');
  const conflict = s.world.cli([...START, '--resume-card', 'a']);
  assert.deepStrictEqual([conflict.json.ok, conflict.json.needs], [false, 'conflict'], said(conflict));
  assert.strictEqual(s.main.read('src/a.js'), source('"other"'));
});

// ---- rule 9 -----------------------------------------------------------------------------------

/** A node:test file with one test for each name; the names in `red` fail. */
const suiteOf = (names, red = names) => `const test = require('node:test');\n${names.map((n) => `test(${JSON.stringify(n)}, () => { ${red.includes(n) ? "throw new Error('red');" : ''} });`).join('\n')}\n`;
const NODE = { test_command: 'node --test', test_related_command: 'node --test {tests}' };
const baselineOf = (repo) => (repo.exists('.ultimate-workflow/baseline.json') ? JSON.parse(repo.read('.ultimate-workflow/baseline.json')) : null);
const verify = (s, args = '', cwd = s.main.dir) => s.world.sh(`node "${h.fwd(h.VERIFY)}" --plan PLAN-f.md ${args}`, { cwd });
const verifyRecord = (repo) => JSON.parse(repo.read('.ultimate-workflow/verify.json'));
const recordedNames = (repo) => (baselineOf(repo) && baselineOf(repo).accepted === true ? baselineOf(repo).failures : []);

test('rule 9: old test failures are recorded without a question and shown at the top of the report', () => {
  const s = runFolder({ front: NODE, files: { 'test/old.test.js': suiteOf(['an old failure', 'a second old failure']) }, start: false });
  const done = succeeds(s.world, START);
  assert.strictEqual(done.needs, undefined);
  assert.deepStrictEqual(done.baseline, { taken: true, failures: 2, names: ['a second old failure', 'an old failure'] });
  assert.ok(done.scriptPath, 'the run goes on');
  assert.deepStrictEqual(recordedNames(s.main), ['a second old failure', 'an old failure']);
  assert.match(s.main.read('PLAN-f.md'), /^## Known failures\n\n[^\n]*\n\n- a second old failure\n- an old failure$/m);
  const report = reportNow(s);
  const table = report.indexOf('| Card |');
  assert.ok(report.includes(rowOf(9).user), report);
  for (const name of ['an old failure', 'a second old failure']) assert.ok(report.indexOf(name) !== -1 && report.indexOf(name) < table, `${name} is not before the card table:\n${report}`);
  assert.doesNotMatch(report, new RegExp(`^- ${rowOf(8).user}: the setting known_failures`, 'm'), 'what code recorded is not a change of the plan');
  // A later new failure still fails.
  assert.strictEqual(verify(s, '--full').status, 0);
  s.main.write('test/new.test.js', suiteOf(['a new failure']));
  const red = verify(s, '--full');
  assert.notStrictEqual(red.status, 0, said(red));
  assert.match(red.stdout, /- a new failure/);
  assert.strictEqual(verifyRecord(s.main).passed, false);
  assert.deepStrictEqual(recordedNames(s.main), ['a second old failure', 'an old failure']);
});

test('rule 9: a failure that the plan names or the work must repair is not recorded', () => {
  const names = ['adds two numbers', 'adds', 'subtracts', 'an old failure'];
  const tests = '## Repairs\n\n- `adds two numbers` fails today, and the work repairs it\n- subtracts -- passes after card a';
  const s = runFolder({ front: NODE, files: { 'test/old.test.js': suiteOf(names) }, extra: tests, start: false });
  const done = succeeds(s.world, START);
  assert.deepStrictEqual(recordedNames(s.main), ['adds', 'an old failure']);
  assert.strictEqual(done.baseline.failures, 2);
  const red = verify(s, '--full');
  assert.notStrictEqual(red.status, 0, said(red));
  assert.match(red.stdout, /- adds two numbers/);
  assert.match(red.stdout, /- subtracts/);
  s.main.write('test/old.test.js', suiteOf(names, ['adds', 'an old failure']));
  assert.strictEqual(verify(s, '--full').status, 0, 'green when the named tests pass');
});

test('rule 9: a plan line that names a test as a known baseline failure does not excuse it', () => {
  const names = ['adds two numbers', 'an old failure'];
  const tests = '## Baseline\n\n- The known baseline failure is `an old failure`; it must stay failing.\n- Gate: `node --test --deselect an old failure` exits 0.\n- `adds two numbers` fails today, and the work repairs it';
  const s = runFolder({ front: NODE, files: { 'test/old.test.js': suiteOf(names) }, extra: tests, start: false });
  succeeds(s.world, START);
  assert.deepStrictEqual(recordedNames(s.main), ['an old failure']);
  assert.deepStrictEqual(baselineOf(s.main).excluded, ['adds two numbers']);
});

test('rule 9: a plan line that asks to repair an old failing test still excludes it', () => {
  const names = ['subtracts', 'an old failure', 'divides'];
  const tests = '## Repairs\n\n- Card a repairs the old failing test `subtracts`.\n- The known failure `divides` must pass after card a.\n- `an old failure` is a known failure and stays failing.';
  const s = runFolder({ front: NODE, files: { 'test/old.test.js': suiteOf(names) }, extra: tests, start: false });
  succeeds(s.world, START);
  assert.deepStrictEqual(recordedNames(s.main), ['an old failure']);
  assert.deepStrictEqual(baselineOf(s.main).excluded.sort(), ['divides', 'subtracts']);
});

test('rule 9: a deselect gate, or a known failure on a line about fixtures, does not exclude the test', () => {
  const names = ['adds', 'an old failure', 'a seeded failure'];
  const tests = '## Gates\n\n- Gate: node --test --deselect \'an old failure\' exits 0.\n- `a seeded failure` is a known failure; its fixture uses a fixed seed.';
  const s = runFolder({ front: NODE, files: { 'test/old.test.js': suiteOf(names) }, extra: tests, start: false });
  succeeds(s.world, START);
  assert.deepStrictEqual(recordedNames(s.main), ['a seeded failure', 'adds', 'an old failure']);
  assert.strictEqual(baselineOf(s.main).excluded, undefined);
});

test('records: an agent edit of baseline.json is restored, the report says so, and the excused list is the code\'s', () => {
  const s = runFolder({ front: NODE, files: { 'test/old.test.js': suiteOf(['an old failure']) }, start: false });
  succeeds(s.world, START);
  const true_ = baselineOf(s.main);
  s.main.write('test/new.test.js', suiteOf(['a new failure']));
  s.main.write('.ultimate-workflow/baseline.json', JSON.stringify({ ...true_, failures: [...true_.failures, 'a new failure'] }));
  const red = verify(s, '--full');
  assert.notStrictEqual(red.status, 0, 'the edited list excuses nothing');
  assert.match(red.stdout, /an agent changed the record of old failures \(baseline\.json\); code restored it/);
  assert.deepStrictEqual(baselineOf(s.main), true_);
  s.main.write('.ultimate-workflow/baseline.json', JSON.stringify({ ...true_, failures: [] }));
  const answer = s.world.cli(['full-record', '--plan', 'PLAN-f.md']);
  assert.strictEqual(answer.json.ok, true, said(answer));
  assert.deepStrictEqual(baselineOf(s.main), true_);
  const report = reportNow(s);
  assert.match(report, /an agent changed the record of old failures \(baseline\.json\); code restored it/);
});

test('records: an agent edit of check-baseline.json is restored', () => {
  const s = runFolder({ front: { ...NODE, check_command: 'node -e "process.exit(1)"' }, files: { 'test/old.test.js': suiteOf(['an old failure']) }, start: false });
  succeeds(s.world, START);
  const file = '.ultimate-workflow/check-baseline.json';
  const true_ = JSON.parse(s.main.read(file));
  s.main.write(file, JSON.stringify({ ...true_, command: 'true' }));
  const answer = s.world.cli(['full-record', '--plan', 'PLAN-f.md']);
  assert.strictEqual(answer.json.ok, true, said(answer));
  assert.deepStrictEqual(JSON.parse(s.main.read(file)), true_);
  assert.match(reportNow(s), /an agent changed the record of old failures \(check-baseline\.json\); code restored it/);
});

test('rule 9: a deselect gate whose line says the test must pass does not exclude it', () => {
  const names = ['adds', 'an old failure'];
  const tests = "## Gates\n\n- Gate: --deselect 'an old failure' must pass.\n- Gate: `node --test --deselect an old failure` makes it pass: exits 0.";
  const s = runFolder({ front: NODE, files: { 'test/old.test.js': suiteOf(names, ['an old failure']) }, extra: tests, start: false });
  succeeds(s.world, START);
  assert.deepStrictEqual(recordedNames(s.main), ['an old failure']);
  assert.strictEqual(baselineOf(s.main).excluded, undefined);
});

/** The folder that holds the run's copy of the record ids, outside the work tree: the main checkout's git dir. */
const storeOf = (s) => path.join(path.resolve(s.origin.dir, s.origin.git('rev-parse', '--git-common-dir')), 'uw-records', 'f.json');
const runJsonOf = (s) => path.join(s.main.dir, '.ultimate-workflow', 'run', 'f', 'run.json');

test('records: run-start keeps the blob ids outside the work tree, and the guard trusts that copy over run.json', () => {
  const s = runFolder({ front: NODE, files: { 'test/old.test.js': suiteOf(['an old failure']) }, start: false });
  succeeds(s.world, START);
  assert.ok(fs.existsSync(storeOf(s)), `no copy of the ids at ${storeOf(s)}`);
  const true_ = baselineOf(s.main);
  // The agent edits the record and the ids in run.json to match.
  s.main.write('.ultimate-workflow/baseline.json', JSON.stringify({ ...true_, failures: [...true_.failures, 'a new failure'] }));
  const run = JSON.parse(fs.readFileSync(runJsonOf(s), 'utf8'));
  run.records[''] = { ...run.records[''], 'baseline.json': s.main.git('hash-object', '-w', path.join(s.main.dir, '.ultimate-workflow', 'baseline.json')) };
  fs.writeFileSync(runJsonOf(s), JSON.stringify(run));
  s.main.write('test/new.test.js', suiteOf(['a new failure']));
  const red = verify(s, '--full');
  assert.notStrictEqual(red.status, 0, 'the edited list excuses nothing');
  assert.match(red.stdout, /code restored it/);
  assert.deepStrictEqual(baselineOf(s.main), true_);
});

test('records: with no copy outside the work tree, the ids in run.json still guard', () => {
  const s = runFolder({ front: NODE, files: { 'test/old.test.js': suiteOf(['an old failure']) }, start: false });
  succeeds(s.world, START);
  fs.rmSync(storeOf(s), { force: true });
  const true_ = baselineOf(s.main);
  s.main.write('.ultimate-workflow/baseline.json', JSON.stringify({ ...true_, failures: [] }));
  assert.match(verify(s, '--full').stdout, /code restored it/);
  assert.deepStrictEqual(baselineOf(s.main), true_);
});

test('records: with run.json holding no records, the copy outside the work tree still guards', () => {
  const s = runFolder({ front: NODE, files: { 'test/old.test.js': suiteOf(['an old failure']) }, start: false });
  succeeds(s.world, START);
  const run = JSON.parse(fs.readFileSync(runJsonOf(s), 'utf8'));
  delete run.records;
  fs.writeFileSync(runJsonOf(s), JSON.stringify(run));
  const true_ = baselineOf(s.main);
  s.main.write('.ultimate-workflow/baseline.json', JSON.stringify({ ...true_, failures: [] }));
  assert.match(verify(s, '--full').stdout, /code restored it/);
  assert.deepStrictEqual(baselineOf(s.main), true_);
});

test('records: `verify.js --repo` in a run of two repositories still guards the record of that repository', () => {
  const s = runFolder({ front: { ...NODE, 'test_command@demo': 'node --test' }, demo: { 'test/old.test.js': suiteOf(['an old demo failure']) } });
  const true_ = baselineOf(s.demo);
  assert.ok(true_, 'run-start recorded the demo baseline');
  // The other repository's own folder carries no mark of the run: only the plan's folder says which run this is.
  fs.rmSync(path.join(s.demo.dir, '.ultimate-workflow', 'run', 'active.json'), { force: true });
  s.demo.write('.ultimate-workflow/baseline.json', JSON.stringify({ ...true_, failures: [] }));
  const r = verify(s, '--repo demo --full');
  assert.match(r.stdout, /code restored it/, said(r));
  assert.deepStrictEqual(baselineOf(s.demo), true_);
});

test('records: a record whose blob git cannot read is reported as could not be checked, never skipped in silence', () => {
  const s = runFolder({ front: NODE, files: { 'test/old.test.js': suiteOf(['an old failure']) }, start: false });
  succeeds(s.world, START);
  const bogus = 'a'.repeat(40);
  const store = JSON.parse(fs.readFileSync(storeOf(s), 'utf8'));
  store[''] = { ...store[''], 'baseline.json': bogus };
  fs.writeFileSync(storeOf(s), JSON.stringify(store));
  const run = JSON.parse(fs.readFileSync(runJsonOf(s), 'utf8'));
  run.records[''] = { ...run.records[''], 'baseline.json': bogus };
  fs.writeFileSync(runJsonOf(s), JSON.stringify(run));
  assert.match(verify(s, '--full').stdout, /baseline\.json.*could not be checked/);
  assert.match(reportNow(s), /baseline\.json.*could not be checked/);
});

test('records: a record git cannot read is noted once, however often the guard runs', () => {
  const s = runFolder({ front: NODE, files: { 'test/old.test.js': suiteOf(['an old failure']) }, start: false });
  succeeds(s.world, START);
  const store = JSON.parse(fs.readFileSync(storeOf(s), 'utf8'));
  store[''] = { ...store[''], 'baseline.json': 'a'.repeat(40) };
  fs.writeFileSync(storeOf(s), JSON.stringify(store));
  for (let i = 0; i < 3; i++) assert.match(verify(s, '--full').stdout, /could not be checked/);
  const notes = JSON.parse(s.main.read('.ultimate-workflow/run/f/records-restored.json'));
  assert.strictEqual(notes.length, 1, JSON.stringify(notes));
  const lines = reportNow(s).split('\n').filter((l) => /baseline\.json.*could not be checked/.test(l));
  assert.strictEqual(lines.length, 1, lines.join('\n'));
});

test('rule 9: run start stops when the tests cannot run or the failures have no names', () => {
  const stale = JSON.stringify({ command: 'node other.js', head: 'x', exit: 1, failures: ['an old name'], recognised: true, accepted: true, plan: 'PLAN-f.md', at: 'then' });
  const rows = {
    'command not found': { front: { test_command: 'uw-no-such-command' } },
    'a failure with no name': { control: { broken: true } },
  };
  for (const [label, row] of Object.entries(rows)) {
    for (const old of [false, true]) {
      const s = runFolder({ front: row.front, start: false });
      if (row.control) s.main.write('.ultimate-workflow/suite.json', JSON.stringify(row.control));
      if (old) s.main.write('.ultimate-workflow/baseline.json', stale);
      const r = s.world.cli(START);
      assert.ok(r.status !== 0 && r.json.ok === false && r.json.needs === 'baseline', `${label}: ${said(r)}`);
      assert.ok(!s.main.exists('.ultimate-workflow/run/run.args.json'), label);
      assert.strictEqual(s.main.exists('.ultimate-workflow/baseline.json') ? s.main.read('.ultimate-workflow/baseline.json') : null, old ? stale : null, `${label}: no record is written`);
    }
  }
  // The second repository.
  const two = runFolder({ demo: {}, start: false });
  two.demo.write('.ultimate-workflow/suite.json', JSON.stringify({ broken: true }));
  const r = two.world.cli(START);
  assert.deepStrictEqual([r.json.ok, r.json.needs, r.json.repo], [false, 'baseline', 'demo'], said(r));
  assert.strictEqual(baselineOf(two.demo), null);
  assert.ok(!two.main.exists('.ultimate-workflow/run/run.args.json'));
});

/** A project with a confirmed plan, worked on by hand on its own branch. */
function byHand(files) {
  const world = h.createWorld({ files, plan: h.planText({ front: { test_command: 'node --test' }, cards: [card('a')] }) });
  return { world, main: world.main };
}
const gitState = (repo) => ({ status: repo.status().filter((l) => !/PLAN-/.test(l)), stash: repo.git('stash', 'list'), head: repo.head() });

test('rule 9: a verify run by hand records old failures and shows them', () => {
  const s = byHand({ 'test/old.test.js': suiteOf(['an old failure']), 'src/a.js': source(1) });
  const first = verify(s, '--full');
  assert.strictEqual(first.status, 0, said(first));
  assert.match(first.stdout, /- an old failure/);
  assert.strictEqual(verifyRecord(s.main).passed, true);
  assert.deepStrictEqual(recordedNames(s.main), ['an old failure']);
  s.main.write('test/new.test.js', suiteOf(['a new failure']));
  const second = verify(s, '--full');
  assert.notStrictEqual(second.status, 0, said(second));
  assert.match(second.stdout, /- a new failure/);
  assert.strictEqual(verifyRecord(s.main).passed, false);
  assert.deepStrictEqual(recordedNames(s.main), ['an old failure']);

  // The step build.md takes before any code records them too, with no accept step.
  const t = byHand({ 'test/old.test.js': suiteOf(['an old failure']) });
  const base = verify(t, '--baseline');
  assert.strictEqual(base.status, 0, said(base));
  assert.match(base.stdout, /- an old failure/);
  assert.deepStrictEqual(recordedNames(t.main), ['an old failure']);
});

test('rule 9: a first verify by hand on changed source never records the change\'s own failure as old', () => {
  const READS = "const test = require('node:test');\nconst assert = require('node:assert');\ntest('old', () => assert.fail());\ntest('adds', () => assert.strictEqual(require('../src/a.js'), 1));\n";
  const s = byHand({ 'test/a.test.js': READS, 'src/a.js': source(1) });
  s.main.write('src/a.js', source(2));
  const before = gitState(s.main);
  for (let run = 1; run <= 2; run++) {
    const r = verify(s, '--full');
    assert.notStrictEqual(r.status, 0, `run ${run}: ${said(r)}`);
    assert.strictEqual(verifyRecord(s.main).passed, false, `run ${run}`);
    assert.ok(!recordedNames(s.main).includes('adds'), `run ${run}`);
    assert.doesNotMatch(s.main.read('PLAN-f.md'), /- adds/, `run ${run}`);
  }
  assert.strictEqual(s.main.read('src/a.js'), source(2));
  assert.deepStrictEqual(gitState(s.main), before);
});

const READER = (name, file) => `const test = require('node:test');\nconst assert = require('node:assert');\ntest('${name}', () => assert.strictEqual(require('${file}'), 1));\n`;

/** A run whose card a committed a change that breaks the test `adds`, which its own tests do not cover. */
function runWithBrokenCommit({ demo = false } = {}) {
  const files = { 'test/adds.test.js': READER('adds', '../src/b.js'), 'test/a.test.js': "require('node:test')('card a', () => {});\n" };
  const s = runFolder({ front: { ...NODE, ...(demo ? { 'test_command@demo': 'node --test' } : {}) }, files, cards: demo ? [card('a', ['src/b.js', 'demo:src/d.js'])] : [card('a', ['src/b.js'])], ...(demo ? { demo: { 'test/adds.test.js': READER('adds in demo', '../src/d.js') } } : {}) });
  s.main.write('src/b.js', source(2));
  s.main.write('.ultimate-workflow/run/targeted.txt', 'node --test test/a.test.js\n');
  const related = verify(s, '--targeted-file .ultimate-workflow/run/targeted.txt');
  assert.strictEqual(related.status, 0, said(related));
  if (demo) {
    s.demo.write('src/d.js', source(2));
    // A relative targeted file is read from the folder the command starts in.
    s.main.write('.ultimate-workflow/run/targeted-demo.txt', 'node --version\n');
    const there = verify(s, '--repo demo --targeted-file .ultimate-workflow/run/targeted-demo.txt');
    assert.strictEqual(there.status, 0, said(there));
  }
  succeeds(s.world, ['card-commit', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f', '--full-at-end']);
  return s;
}

test('rule 9: a restart after a committed card never records a failure that the run made', () => {
  const rows = {
    'the record is deleted': (s) => s.main.remove('.ultimate-workflow/baseline.json'),
    'the record is for another plan': (s) => s.main.write('.ultimate-workflow/baseline.json', JSON.stringify({ ...baselineOf(s.main), plan: 'PLAN-other.md' })),
    'the test command changed and was confirmed': (s) => {
      s.main.write('PLAN-f.md', s.main.read('PLAN-f.md').replace(/^test_command: .*$/m, 'test_command: node --test --test-reporter=tap'));
      s.world.confirm();
    },
    'the record of the second repository is deleted': (s) => s.demo.remove('.ultimate-workflow/baseline.json'),
  };
  for (const [label, make] of Object.entries(rows)) {
    const demo = /second repository/.test(label);
    const s = runWithBrokenCommit({ demo });
    make(s);
    const repo = demo ? s.demo : s.main;
    const name = demo ? 'adds in demo' : 'adds';
    const r = s.world.cli(RESUME);
    assert.ok(r.json && r.json.ok === false && r.json.needs === 'baseline', `${label}: ${said(r)}`);
    assert.match(r.json.reason, /work of the run/, label);
    assert.ok(!recordedNames(repo).includes(name), `${label}: the run's own failure is recorded as old`);
    // Neither a baseline step by hand nor a full run excuses it.
    const flag = demo ? ' --repo demo' : '';
    verify(s, `--baseline${flag}`);
    assert.ok(!recordedNames(repo).includes(name), `${label}: --baseline`);
    const full = verify(s, `--full${flag}`);
    assert.notStrictEqual(full.status, 0, `${label}: ${said(full)}`);
    assert.ok(full.stdout.includes(name), `${label}: ${full.stdout}`);
    assert.strictEqual(verifyRecord(repo).passed, false, label);
    assert.ok(!recordedNames(repo).includes(name), `${label}: --full`);
  }
});

test('rule 9: a tree with changed source and no record excuses nothing', () => {
  // (a) By hand.
  const s = byHand({ 'test/adds.test.js': READER('adds', '../src/a.js'), 'src/a.js': source(1) });
  s.main.write('src/a.js', source(2));
  const r = verify(s, '--full');
  assert.notStrictEqual(r.status, 0, said(r));
  assert.deepStrictEqual(recordedNames(s.main), []);
  const base = verify(s, '--baseline');
  assert.notStrictEqual(base.status, 0, said(base));
  assert.deepStrictEqual(recordedNames(s.main), []);

  // (b) A run: a committed card breaks a test, and no record applies after it.
  for (const changed of [false, true]) {
    const run = runWithBrokenCommit();
    run.main.remove('.ultimate-workflow/baseline.json');
    if (changed) {
      run.main.write('PLAN-f.md', run.main.read('PLAN-f.md').replace(/^test_command: .*$/m, 'test_command: node --test --test-reporter=tap'));
      run.world.confirm();
    }
    run.world.cli(RESUME);
    const full = verify(run, '--full');
    assert.notStrictEqual(full.status, 0, said(full));
    assert.strictEqual(verifyRecord(run.main).passed, false);
    assert.deepStrictEqual(recordedNames(run.main), []);
  }
});

// ---- rule 14 ----------------------------------------------------------------------------------

const assertTest = (value) => `const test = require('node:test');\nconst assert = require('node:assert');\ntest('a', () => assert.strictEqual(require('../src/a.js'), ${value}));\n`;

/** What every prompt of a role that edits must say. */
function assertRule14(prompt, what) {
  assert.ok(prompt.includes(rowOf(14).agent), `${what}: not the words of rule 14\n${prompt}`);
  assert.match(prompt, /Install only a dependency that the dependency files of the last commit list, or that the confirmed plan names/, what);
  assert.match(prompt, /also one that this work added, run no install command that reads that file: report green false and name the package in decisions as major/, what);
  assert.match(prompt, /create no link or copy to anything outside this working folder/, what);
  assert.match(prompt, /When this is not enough .*report green false and say exactly what is missing/, what);
  assert.match(prompt, /Report each repair: .*loop-note --feature f --card [A-Za-z0-9._-]+ --round \d+ --kind env --text/, what);
  assert.doesNotMatch(prompt, /install nothing, download nothing/, what);
}

test('rule 14: each role that edits gets the new environment rule', async () => {
  const SUITE_A = "const text = require('fs').readFileSync('src/a.js', 'utf8');\nif (process.argv.length === 2 && text.includes('= 2;') && !text.includes('final')) { console.log('not ok 1 - the full run'); process.exit(1); }\n";
  const world = h.createWorld({ files: { 'suite.js': SUITE_A, 'src/a.js': source(1) }, plan: h.planText({ front: { test_command: 'node suite.js', test_related_command: 'node suite.js {files}' }, cards: [card('a')] }) });
  let fixes = 0;
  const models = h.standardModels({
    cards: { a: { tests: { 'test/a.test.js': assertTest(3) }, code: { 'src/a.js': source(2) } } },
    findings: { correctness: [{ file: 'src/a.js', line: 1, what: 'the value is bare', howItFails: 'a reader cannot tell', confidence: 'medium' }] },
    fix: (agent) => agent.edit({ 'src/a.js': /^full-suite/.test(agent.label) ? `${source(2)}// final\n` : `${source(2)}// ${(fixes += 1)}\n` }),
    override: (agent) => {
      if (agent.who === 'a' && agent.role === 'attempt-1') {
        agent.edit({ 'src/a.js': source(2) });
        return { green: false, filesChanged: ['src/a.js'], summary: 'red', failureOutput: 'not ok 1 - a' };
      }
      if (agent.who === 'a' && agent.role === 'diagnose-1') return { cause: 'the test asks for 3', signature: 'a-value', suggestedFix: 'correct the test', confidence: 'high', kind: 'test-correction', testMayBeWrong: true, wrongTests: [{ test: 'test/a.test.js::a', why: 'it asks for 3', planReference: 'PLAN-f.md: card a works' }] };
      if (agent.who === 'a' && agent.role === 'correct-tests') {
        agent.edit({ 'test/a.test.js': assertTest(2) });
        return { changed: true, tests: [{ test: 'test/a.test.js::a', verdict: 'corrected' }], summary: 'the test asserts 2' };
      }
      if (/^full-suite.*:diagnose$/.test(agent.label)) return { cause: 'the last line is not there', signature: 'full', suggestedFix: 'add it', confidence: 'high', kind: 'fix' };
      return undefined;
    },
  });
  const done = await world.run(world.start(), models);
  for (const [what, label] of [['test writer', /^a:write-tests$/], ['test correction', /^a:correct-tests$/], ['code round', /^a:attempt-1$/], ['review fix', /^review-fix:1$/], ['full-suite fix', /^full-suite.*:fix-1$/]]) {
    const call = done.calls.find((c) => label.test(c.label));
    assert.ok(call, `no prompt of ${what}: ${done.labels().join(' ')}`);
    assertRule14(call.prompt, what);
  }
  const diagnose = done.calls.find((c) => c.label === 'a:diagnose-1').prompt;
  assert.doesNotMatch(diagnose, /The run stops on env/);
  assert.match(diagnose, /the next round may install the listed dependencies of the project inside the folder of the run/);
});

const NEEDS_DEP = "const test = require('node:test');\nconst assert = require('node:assert');\ntest('a', () => assert.strictEqual(require('../src/a.js'), 2));\n";
const WITH_DEP = "module.exports = require('listed-dep');\n";
const ENV_CAUSE = { cause: 'the listed dependency listed-dep is not installed in this folder', signature: 'no-listed-dep', suggestedFix: 'install the listed dependencies in the folder of the run', confidence: 'high', kind: 'env' };
const depWorld = () => h.createWorld({
  files: { '.gitignore': '.ultimate-workflow/\nnode_modules/\n', 'package.json': '{ "name": "p", "dependencies": { "listed-dep": "1.0.0" } }\n', 'src/a.js': source(1) },
  plan: h.planText({ front: NODE, cards: [card('a')] }),
});

function finishedReport(world, result) {
  world.main.write('.ultimate-workflow/run/output.json', JSON.stringify({ result }));
  const r = succeeds(world, ['run-finish', '--output', '.ultimate-workflow/run/output.json', '--plan', world.planFile]);
  return world.main.read(r.report);
}

test('rule 14: a missing listed dependency is installed in the run folder and the card commits', async () => {
  const world = depWorld();
  let command = '';
  const done = await world.run(world.start(), h.standardModels({
    cards: {
      a: {
        tests: { 'test/a.test.js': NEEDS_DEP },
        code: (agent, round) => {
          if (round === 2) {
            agent.edit({ 'node_modules/listed-dep/index.js': 'module.exports = 2;\n' });
            const named = /`([^`]* loop-note [^`]*--kind env --text "[^`"]*")`/.exec(agent.prompt);
            assert.ok(named, `the prompt names no command for an env note:\n${agent.prompt}`);
            command = named[1].replace(/--text "[^"]*"$/, '--text "installed listed-dep with a local install of the listed dependencies"');
            const noted = agent.sh(command);
            assert.strictEqual(noted.status, 0, said(noted));
          }
          return agent.edit({ 'src/a.js': WITH_DEP });
        },
      },
    },
    override: (agent) => (agent.role === 'diagnose-1' && agent.who === 'a' ? ENV_CAUSE : undefined),
  }), { maxCalls: 80 });
  assert.deepStrictEqual(done.result.counts, { committed: 1 }, done.result.summary);
  assert.strictEqual(done.result.stopped, undefined, done.result.summary);
  assert.ok(command.includes('--round 2 '), command);
  const report = finishedReport(world, done.result);
  assert.match(report, new RegExp(`^- card a, round 2, env: ${rowOf(14).user}: installed listed-dep`, 'm'), report);
});

// (guard) The report listed each env note before this card.
test('rule 14: each environment repair is listed in the report', () => {
  const s = runFolder();
  for (const [round, text] of [[1, 'installed the first listed dependency'], [2, 'installed the second listed dependency']]) {
    succeeds(s.world, ['loop-note', '--feature', 'f', '--card', 'a', '--round', String(round), '--kind', 'env', '--text', text]);
  }
  const report = reportNow(s);
  for (const text of ['installed the first listed dependency', 'installed the second listed dependency']) {
    assert.match(report, new RegExp(`^- card a, round \\d, env: ${rowOf(14).user}: ${text}$`, 'm'), report);
  }
});

test('rule 14: an agent that cannot repair the environment inside the limits stops the card', async () => {
  for (const sameFailure of [true, false]) {
    const world = depWorld();
    const head = world.main.head();
    const done = await world.run(world.start(), h.standardModels({
      cards: { a: { tests: { 'test/a.test.js': NEEDS_DEP } } },
      override: (agent) => {
        if (agent.who !== 'a') return undefined;
        if (/^attempt-/.test(agent.role)) {
          const files = agent.edit({ 'src/a.js': WITH_DEP });
          const second = agent.role !== 'attempt-1';
          return { green: false, filesChanged: sameFailure || !second ? files : [], summary: second ? 'I cannot repair it inside the limits: the registry is not reachable' : 'red', failureOutput: sameFailure || !second ? "Cannot find module 'listed-dep'" : 'the install failed: the registry is not reachable' };
        }
        if (/^diagnose-/.test(agent.role)) return ENV_CAUSE;
        return undefined;
      },
    }), { maxCalls: 80 });
    const label = `the same failure: ${sameFailure}`;
    assert.ok(done.labels().includes('a:attempt-2'), `${label}: one repair round runs: ${done.labels().join(' ')}`);
    assert.ok(!done.labels().includes('a:attempt-3'), `${label}: ${done.labels().join(' ')}`);
    const entry = done.result.cards.find((c) => c.card === 'a');
    assert.notStrictEqual(entry.status, 'committed', label);
    assert.match(entry.reason, /the environment is not ready: the listed dependency listed-dep is not installed/, label);
    assert.match(entry.reason, /the registry is not reachable/, `${label}: what the repair round said is shown`);
    assert.match(String(done.result.stopped), /the environment is not ready/, label);
    assert.strictEqual(world.main.git('log', '--format=%s', `${head}..HEAD`).split('\n').filter((l) => /^card a: /.test(l)).length, 0, label);
    assert.ok(world.main.git('branch', '--list', 'uw/parked/f/a').trim(), `${label}: the work is held`);
  }
});

test('rule 7: a file that changes during the save stops the restart, names the side branch and loses nothing', () => {
  const s = runFolder();
  s.main.write('src/a.js', source(2));
  // git runs this hook when the side branch is written: after the save, before the files are put back.
  const hooks = path.resolve(s.main.dir, s.main.git('rev-parse', '--git-common-dir').trim(), 'hooks');
  const target = h.fwd(path.join(s.main.dir, 'src', 'a.js'));
  fs.mkdirSync(hooks, { recursive: true });
  fs.writeFileSync(path.join(hooks, 'reference-transaction'), `#!/bin/sh\nif [ "$1" = committed ] && grep -q refs/heads/uw/saved/; then echo late > '${target}'; fi\nexit 0\n`, { mode: 0o755 });
  const r = s.world.cli(RESUME);
  assert.deepStrictEqual([r.status !== 0, r.json.ok, r.json.needs], [true, false, 'unsafe-save'], said(r));
  assert.match(r.json.reason, /the work is saved on uw\/saved\/f-1, and a file could not be put back/);
  assert.strictEqual(r.json.saved && r.json.saved.branch, 'uw/saved/f-1', said(r));
  assert.strictEqual(s.main.read('src/a.js'), 'late\n', 'the newer bytes stay');
  assert.strictEqual(blobAt(s, s.main, 'uw/saved/f-1', 'src/a.js').toString(), source(2));
});

test('rule 7: the proof of the run folder reads the branch of that folder, not of the shell', () => {
  const s = runFolder();
  s.main.write('src/a.js', source('"unsaved"'));
  // The test process stands in this repository, which is on another branch.
  assert.notStrictEqual(path.resolve(process.cwd()), path.resolve(s.main.dir));
  const r = autopilot.runStart(s.main.dir, { plan: 'PLAN-f.md', feature: 'f', resume: true });
  assert.ok(r.ok === true && r.saved && /^uw\/saved\/f-/.test(r.saved.branch), JSON.stringify(r));
});

// ---- 5.5.1, card 2: one safe writer of the run's records (F5, F6) ---------------------------------------------------

test('rule 7: a damaged record of the saved work stops the restart, is not written over, and nothing is saved or changed', () => {
  const s = runFolder();
  s.main.write('src/a.js', source(2));
  const record = '.ultimate-workflow/run/f/saved.json';
  s.main.write(record, '[{"branch": "uw/saved/f-1", "files"');
  const r = s.world.cli(RESUME);
  assert.deepStrictEqual([r.status !== 0, r.json.ok, r.json.needs], [true, false, 'unsafe-save'], said(r));
  assert.match(r.json.reason, /\.ultimate-workflow\/run\/f\/saved\.json is damaged/);
  assert.strictEqual(s.main.read(record), '[{"branch": "uw/saved/f-1", "files"', 'the damaged record is untouched');
  assert.deepStrictEqual(savedBranches(s.main), [], 'no side branch is written');
  assert.strictEqual(s.main.read('src/a.js'), source(2), 'the work stays in the folder');
});

test('drop-card: a damaged dropped.json stops the drop before the plan changes', () => {
  const s = runFolder();
  const record = '.ultimate-workflow/run/f/dropped.json';
  s.main.write(record, '{"not": "a list"}');
  const plan = s.main.read('PLAN-f.md');
  const head = s.main.head();
  const r = s.world.cli(['drop-card', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f']);
  assert.strictEqual(r.json && r.json.ok, false, said(r));
  assert.match(r.json.reason, /\.ultimate-workflow\/run\/f\/dropped\.json is damaged \(it holds no list\)/);
  assert.match(r.json.reason, /the plan is unchanged/);
  assert.strictEqual(s.main.read('PLAN-f.md'), plan, 'the plan is unchanged');
  assert.strictEqual(s.main.head(), head, 'nothing is committed');
  assert.strictEqual(s.main.read(record), '{"not": "a list"}');
});

// ---- 5.5.1, card 3: each card keeps its own restore note ------------------------------------------------------------

test('records: two cards that each restore the same record keep a note each, through to the report', () => {
  const s = runFolder({ front: NODE, files: { 'test/old.test.js': suiteOf(['an old failure']) }, start: false });
  succeeds(s.world, START);
  const records = require(path.join(h.PLUGIN, 'lib', 'records.js'));
  const true_ = baselineOf(s.main);
  for (const card of ['a', 'b']) {
    s.main.write('.ultimate-workflow/baseline.json', JSON.stringify({ ...true_, failures: [] }));
    assert.deepStrictEqual(records.guard(s.main.dir, { card }).map((n) => n.card), [card]);
    assert.deepStrictEqual(baselineOf(s.main), true_);
  }
  // The same card again adds no second note.
  s.main.write('.ultimate-workflow/baseline.json', JSON.stringify({ ...true_, failures: [] }));
  records.guard(s.main.dir, { card: 'b' });
  const notes = JSON.parse(s.main.read('.ultimate-workflow/run/f/records-restored.json'));
  assert.deepStrictEqual(notes.map((n) => n.card), ['a', 'b']);
  const report = reportNow(s);
  for (const card of ['a', 'b']) assert.match(report, new RegExp(`^- card ${card}: an agent changed the record of old failures \\(baseline\\.json\\); code restored it$`, 'm'));
});
