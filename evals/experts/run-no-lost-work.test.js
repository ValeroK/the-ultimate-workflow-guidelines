'use strict';

// PLAN-run-faults.md, card 1: no lost work (goals G1 and G2). Every command is real (evals/experts/lib/run-harness.js):
// the artifact records come from real verify.js runs, and card-commit, park, unpark, decisions, run-start and run-finish
// run as processes in temporary repositories. The commit gates are on, unless a test says why they are off.

const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const h = require('./lib/run-harness.js');

// The suite writes what the test puts in .ultimate-workflow/suite.json of its repository. The folder is ignored, so a
// change of that file moves no fingerprint: each real test run writes exactly the files the case asks for.
const SUITE = [
  "const fs = require('fs');",
  "const path = require('path');",
  'let writes = {};',
  "try { writes = JSON.parse(fs.readFileSync('.ultimate-workflow/suite.json', 'utf8')); } catch {}",
  'for (const [file, bytes] of Object.entries(writes)) {',
  '  fs.mkdirSync(path.dirname(file), { recursive: true });',
  "  fs.writeFileSync(file, Buffer.from(bytes, 'base64'));",
  '}',
  '',
].join('\n');
const SUITE_FRONT = { test_command: 'node suite.js', test_related_command: 'node suite.js {files}' };
const HOWS = ['commit', 'park'];
const source = (value) => `module.exports = ${value};\n`;
const card = (name, paths = [`src/${name}.js`, `test/${name}.test.js`]) => ({ name, paths });
const VERIFY = `node "${h.fwd(h.VERIFY)}" --plan PLAN-f.md`;

const lastWords = (r) => `${r.stdout}${r.stderr}`;
const bytesOf = (v) => (Buffer.isBuffer(v) ? v : Buffer.from(v));

/** A started run: real run-start on a confirmed plan, and the real commands of a card. `demo` adds a second repository. */
function session({ cards = [card('a'), card('b')], front = {}, files = {}, demo = null, extra = '', before = null, start = true } = {}) {
  const both = { ...SUITE_FRONT, ...(demo ? { 'test_command@demo': 'node suite.js' } : {}), ...front };
  const world = h.createWorld({ files: { 'suite.js': SUITE, 'src/a.js': source(1), 'src/b.js': source(1), ...files }, plan: '' });
  if (demo) world.addRepo('demo', { 'suite.js': SUITE, 'src/d.js': source(1), ...demo });
  world.main.write(world.planFile, h.planText({ front: both, cards, extra }));
  world.confirm();
  world.main.commit('the confirmed plan');
  const s = { world, main: world.main, demo: world.repos.demo };
  const repoOf = (name) => (name ? world.repos[name] : world.main);

  /** What the next test runs of a repository write: `{ file: text or bytes }`. */
  s.suite = (writes, repo = '') => {
    repoOf(repo).write('.ultimate-workflow/suite.json', JSON.stringify(Object.fromEntries(Object.entries(writes).map(([f, v]) => [f, bytesOf(v).toString('base64')]))));
  };
  /** One real run of verify.js that passes: `full`, `related`, `targeted` or `baseline`. */
  s.verify = (mode = 'full', repo = '') => {
    let flags = { full: ' --full', related: '', targeted: ' --targeted-file .ultimate-workflow/run/targeted.txt', baseline: ' --baseline' }[mode];
    if (mode === 'targeted') world.main.write('.ultimate-workflow/run/targeted.txt', 'node suite.js\n');
    if (repo) flags += ` --repo ${repo}`;
    const r = world.sh(`${VERIFY}${flags}`);
    assert.strictEqual(r.status, 0, lastWords(r));
    if (mode === 'related' || mode === 'targeted') assert.match(r.stdout, /verify: related because/, r.stdout);
    return r;
  };
  s.run = (writes, mode = 'full', repo = '') => {
    s.suite(writes, repo);
    s.verify(mode, repo);
    s.suite({}, repo);
  };
  /** The real card-commit or park of a card. `gatesOff` says that this case has no test run after its last edit. */
  s.finish = (how, name = 'a', { gatesOff = false } = {}) => {
    const args = how === 'commit'
      ? ['card-commit', '--plan', world.planFile, '--card', name, '--feature', 'f', '--full-at-end']
      : ['park', '--plan', world.planFile, '--card', name, '--feature', 'f', '--reason', 'held for the test'];
    if (gatesOff) world.env.ULTIMATE_WORKFLOW_GATES = 'off';
    const r = world.cli(args);
    delete world.env.ULTIMATE_WORKFLOW_GATES;
    assert.ok(r.status === 0 && r.json && r.json.ok === true, `${how}: ${lastWords(r)}`);
    const ref = how === 'commit' ? 'HEAD' : r.json.branch;
    return { how, ref, answer: r.json, dropped: r.json.dropped || [], removed: r.json.removed || [] };
  };
  s.report = () => {
    // The Workflow output file of a run with no card: run-finish builds the report from it and from the run folder.
    world.main.write('.ultimate-workflow/run/output.json', JSON.stringify({ result: { ok: true, feature: 'f', branch: 'uw/run/f', cards: [] } }));
    const r = world.cli(['run-finish', '--output', '.ultimate-workflow/run/output.json', '--plan', world.planFile]);
    assert.ok(r.json && r.json.ok === true, lastWords(r));
    return world.main.read(r.json.report);
  };
  if (before) before(s);
  if (start) s.started = world.start();
  return s;
}

/** A file as a commit or branch holds it, in bytes; null when it does not hold it. */
function blob(repo, world, ref, file) {
  const r = spawnSync('git', ['cat-file', 'blob', `${ref}:${file}`], { cwd: repo.dir, env: world.env });
  return r.status === 0 ? r.stdout : null;
}
const diskOf = (repo, file) => (repo.exists(file) ? fs.readFileSync(path.join(repo.dir, file)) : null);
const hasEntry = (repo, file) => {
  try {
    fs.lstatSync(path.join(repo.dir, file));
    return true;
  } catch {
    return false;
  }
};
const treeOf = (repo, ref) => repo.git('-c', 'core.quotePath=false', 'ls-tree', '-r', '--name-only', ref).split('\n').filter(Boolean);
/** What the commit or the parked branch changed. */
const changedBy = (repo, ref) => repo.git('-c', 'core.quotePath=false', 'diff', '--name-only', '--no-renames', `${ref}^`, ref).split('\n').filter(Boolean).sort();

/** The file is gone from disk and from the commit or the parked branch, and the answer names it. */
function assertDeleted(s, done, file, { repo = s.main, name = file } = {}) {
  assert.ok(!hasEntry(repo, file), `${done.how}: ${file} is still on disk`);
  assert.strictEqual(blob(repo, s.world, done.ref, file), null, `${done.how}: ${done.ref} holds ${file}`);
  assert.ok(done.dropped.includes(`${name} (written by a test run)`), `${done.how}: the answer does not name ${name}: ${JSON.stringify(done.answer)}`);
}
/** The commit or the parked branch holds these bytes, and the answer does not call the file deleted. */
function assertKept(s, done, file, bytes, { repo = s.main, name = file } = {}) {
  const held = blob(repo, s.world, done.ref, file);
  assert.deepStrictEqual(held, bytesOf(bytes), `${done.how}: ${done.ref} holds ${held === null ? 'no file' : JSON.stringify(String(held))} for ${file}`);
  if (done.how === 'commit') assert.deepStrictEqual(diskOf(repo, file), bytesOf(bytes), `${file} on disk`);
  assert.ok(!done.dropped.includes(`${name} (written by a test run)`), `${done.how}: ${file} is named as deleted`);
}

/** Everything that "unchanged" means: HEAD, branch, refs, status, the bytes of each changed or untracked file, the plan. */
function picture(world, repo = world.main) {
  const status = repo.status();
  return {
    head: repo.head(),
    branch: repo.branch(),
    refs: repo.git('for-each-ref', '--format=%(refname) %(objectname)'),
    status,
    files: Object.fromEntries(status.map((l) => l.slice(3)).map((f) => [f, repo.exists(f) ? crypto.createHash('sha256').update(fs.readFileSync(path.join(repo.dir, f))).digest('hex') : null])),
    plan: world.main.read(world.planFile),
  };
}

function startRefused(world, flags = {}) {
  const r = world.start({ ...flags, refused: true });
  assert.ok(r.status !== 0 && r.json && r.json.ok === false, `run-start was not refused: ${lastWords(r)}`);
  return r.json;
}

// ---- the delete rule ----

test('an unchanged new file from a test run is deleted at a card commit and at a park, and is named', () => {
  for (const mode of ['full', 'related', 'targeted', 'baseline']) {
    for (const how of HOWS) {
      const s = session();
      // A baseline is taken before any source change.
      if (mode === 'baseline') s.run({ 'reports/check.md': 'report\n' }, 'baseline');
      s.main.write('src/a.js', source(2));
      if (mode !== 'baseline') s.run({ 'reports/check.md': 'report\n' }, mode);
      if (how === 'commit') s.verify('full');
      const done = s.finish(how);
      assertDeleted(s, done, 'reports/check.md');
      assert.deepStrictEqual(blob(s.main, s.world, done.ref, 'src/a.js'), bytesOf(source(2)), `${mode} ${how}`);
    }
  }
});

test('an edited test-made file stays and is committed, also after one more test run that leaves it alone', () => {
  for (const more of [false, true]) {
    for (const how of HOWS) {
      const s = session();
      s.main.write('src/a.js', source(2));
      s.run({ 'notes/made.txt': 'from the test\n' });
      s.main.write('notes/made.txt', 'edited by the work\n');
      if (more) s.verify('full');
      // Gates off with no further run: the commit check would ask for one more test run, and this case is the one without it.
      const done = s.finish(how, 'a', { gatesOff: !more && how === 'commit' });
      assertKept(s, done, 'notes/made.txt', 'edited by the work\n');
    }
  }
});

test('an edited file that a later test run rewrites is still kept', () => {
  for (const second of ['from run 2\n', 'from run 1\n']) {
    for (const how of HOWS) {
      const s = session();
      s.main.write('src/a.js', source(2));
      s.run({ 'notes/made.txt': 'from run 1\n' });
      s.main.write('notes/made.txt', 'edited by the work\n');
      s.run({ 'notes/made.txt': second });
      const done = s.finish(how);
      assertKept(s, done, 'notes/made.txt', second);
    }
  }
});

test('an unedited artifact that a later test run rewrites takes the new hash and is deleted', () => {
  for (const how of HOWS) {
    const s = session();
    s.main.write('src/a.js', source(2));
    s.run({ 'reports/time.txt': 'run 1\n' });
    s.run({ 'reports/time.txt': 'run 2\n' });
    assertDeleted(s, s.finish(how), 'reports/time.txt');
  }
});

test('a file that the work made before a test run stays when that run rewrites it', () => {
  for (const how of HOWS) {
    const s = session();
    s.main.write('src/a.js', source(2));
    s.main.write('helper.js', 'by the work\n');
    s.run({ 'helper.js': 'rewritten by the run\n' });
    assertKept(s, s.finish(how), 'helper.js', 'rewritten by the run\n');
  }
});

test('each protection alone keeps a test-made file: in HEAD, covered by a card path, or a snapshot', () => {
  const cases = [
    { what: 'a file that another card path covers', file: 'gen/out.txt' },
    { what: 'a .snap file outside all card paths', file: 'ui/view.snap' },
    { what: 'a file of a __snapshots__ folder outside all card paths', file: 'test/__snapshots__/view.js' },
  ];
  const cards = [card('a'), card('b', ['src/b.js', 'gen/**'])];
  for (const how of HOWS) {
    for (const c of cases) {
      const s = session({ cards });
      s.main.write('src/a.js', source(2));
      s.run({ [c.file]: `${c.what}\n` });
      assertKept(s, s.finish(how), c.file, `${c.what}\n`);
    }
    // In HEAD at decision time: the run made it, and it was committed with other content before the card ends.
    const s = session();
    s.main.write('src/a.js', source(2));
    s.run({ 'notes/later.txt': 'from the test\n' });
    s.main.write('notes/later.txt', 'committed content\n');
    s.main.git('add', 'notes/later.txt');
    s.main.git('commit', '-q', '-m', 'an earlier step committed it', '--', 'notes/later.txt');
    s.main.write('notes/later.txt', 'from the test\n');
    s.verify('full');
    assertKept(s, s.finish(how), 'notes/later.txt', 'from the test\n');
  }
});

test('the record compares exact bytes and handles any file name', () => {
  const made = Buffer.from([0x41, 0xff, 0x42, 0x0a]);
  const edited = Buffer.from([0x41, 0xfe, 0x42, 0x0a]);
  const artifact = 'out dir/résumé made.txt';
  const changed = 'out dir/résumé edited.txt';
  const normal = 'out dir/résumé work.txt';
  for (const how of HOWS) {
    const s = session();
    s.main.write('src/a.js', source(2));
    s.main.write(normal, 'normal work\n');
    s.run({ 'blob.dat': made, [artifact]: 'unchanged\n', [changed]: 'from the test\n' });
    s.main.write('blob.dat', edited);
    s.main.write(changed, 'edited by the work\n');
    s.verify('full');
    const done = s.finish(how);
    assertKept(s, done, 'blob.dat', edited);
    assertKept(s, done, changed, 'edited by the work\n');
    assertKept(s, done, normal, 'normal work\n');
    assertDeleted(s, done, artifact);
  }
});

test('a file that cannot be read is kept', () => {
  for (const how of HOWS) {
    const s = session();
    s.main.write('src/a.js', source(2));
    s.run({ 'out/to-folder': 'x\n', 'out/to-nothing': 'y\n' });
    // A link to a folder and a link to a missing target cannot be read as a file, also as root.
    fs.mkdirSync(path.join(s.world.root, 'folder'));
    for (const [file, target] of [['out/to-folder', path.join(s.world.root, 'folder')], ['out/to-nothing', path.join(s.world.root, 'nothing')]]) {
      fs.rmSync(path.join(s.main.dir, file));
      fs.symlinkSync(target, path.join(s.main.dir, file));
    }
    s.verify('full');
    const done = s.finish(how);
    for (const file of ['out/to-folder', 'out/to-nothing']) {
      assert.ok(treeOf(s.main, done.ref).includes(file), `${how}: ${done.ref} lacks ${file}`);
      if (how === 'commit') assert.ok(hasEntry(s.main, file), `${file} is still on disk`);
      assert.ok(!done.dropped.includes(`${file} (written by a test run)`), JSON.stringify(done.dropped));
    }
  }
});

test('a record from an earlier run, or a record with no hash, deletes nothing', () => {
  for (const how of HOWS) {
    // A resume is a new start of the run: the record of the earlier start deletes nothing. The work comes after it,
    // since a resume starts from a clean tree.
    const resumed = session();
    resumed.run({ 'notes/made.txt': 'same bytes\n' });
    resumed.world.start({ resume: true });
    resumed.main.write('src/a.js', source(2));
    resumed.verify('full');
    assertKept(resumed, resumed.finish(how), 'notes/made.txt', 'same bytes\n');

    // A run by hand before the first start, then the work writes the same bytes at the same path.
    const first = session({
      before: (s) => {
        s.run({ 'notes/made.txt': 'same bytes\n' });
        s.main.remove('notes/made.txt');
      },
    });
    first.main.write('src/a.js', source(2));
    first.main.write('notes/made.txt', 'same bytes\n');
    first.verify('full');
    assertKept(first, first.finish(how), 'notes/made.txt', 'same bytes\n');

    // The old list form, and an entry with no hash.
    for (const record of [['notes/made.txt'], { files: { 'notes/made.txt': '' } }]) {
      const s = session();
      s.main.write('src/a.js', source(2));
      s.main.write('notes/made.txt', 'by the work\n');
      s.main.write('.ultimate-workflow/test-artifacts.json', JSON.stringify(record));
      s.verify('full');
      assertKept(s, s.finish(how), 'notes/made.txt', 'by the work\n');
    }
  }
});

test('an artifact of the baseline that run start makes is deleted at the first card commit', () => {
  const s = session({ before: (x) => x.suite({ 'report.out': 'baseline report\n' }) });
  assert.strictEqual(s.started.answer.baseline.taken, true, s.started.line);
  assert.strictEqual(s.main.read('report.out'), 'baseline report\n', 'the baseline of run-start wrote the report');
  s.suite({});
  s.main.write('src/a.js', source(2));
  s.verify('full');
  assertDeleted(s, s.finish('commit'), 'report.out');
});

test('a tracked file that a test run changed is committed as it was tested and never reverted', () => {
  for (const how of HOWS) {
    const s = session({ files: { 'package-lock.json': 'lock 0\n', 'reports/tracked.md': 'report 0\n' } });
    s.main.write('src/a.js', source(2));
    s.run({ 'package-lock.json': 'lock 1\n', 'reports/tracked.md': 'report 1\n' });
    const done = s.finish(how);
    assertKept(s, done, 'package-lock.json', 'lock 1\n');
    assertKept(s, done, 'reports/tracked.md', 'report 1\n');
    assert.deepStrictEqual(done.dropped, []);
  }
});

test('a volatile file is left out of the commit and the parked branch, and its content stays', () => {
  for (const how of HOWS) {
    const s = session({ front: { volatile_paths: 'times.json, local/**' }, files: { 'times.json': '0\n' } });
    s.main.write('src/a.js', source(2));
    s.run({ 'times.json': '1\n', 'local/cache.txt': 'cache\n' });
    const done = s.finish(how);
    assert.deepStrictEqual(blob(s.main, s.world, done.ref, 'times.json'), bytesOf('0\n'), `${how}: the tracked volatile file is not changed there`);
    assert.strictEqual(blob(s.main, s.world, done.ref, 'local/cache.txt'), null, how);
    assert.deepStrictEqual({ times: s.main.read('times.json'), cache: s.main.exists('local/cache.txt') ? s.main.read('local/cache.txt') : null }, { times: '1\n', cache: 'cache\n' }, how);
    assert.deepStrictEqual(done.dropped.slice().sort(), ['local/cache.txt (volatile)', 'times.json (volatile)'], how);
  }
});

test('a left-out file that is already staged does not enter the commit or the parked branch', () => {
  for (const flag of [[], ['-N']]) {
    for (const how of HOWS) {
      const s = session({ front: { volatile_paths: 'times.json, local/**' }, files: { 'times.json': '0\n' } });
      s.main.write('src/a.js', source(2));
      s.run({ 'times.json': '1\n', 'local/cache.txt': 'cache\n', 'reports/check.md': 'report\n' });
      s.main.git('add', ...flag, '--', 'times.json', 'local/cache.txt', 'reports/check.md');
      const done = s.finish(how);
      const label = `${how} after git add ${flag.join(' ')}`;
      assert.deepStrictEqual(changedBy(s.main, done.ref).filter((f) => !f.startsWith('PLAN-')), ['src/a.js'], label);
      assert.deepStrictEqual({ times: s.main.read('times.json'), cache: s.main.exists('local/cache.txt') ? s.main.read('local/cache.txt') : null }, { times: '1\n', cache: 'cache\n' }, label);
      assert.ok(!s.main.exists('reports/check.md'), label);
      assert.deepStrictEqual(s.main.git('diff', '--cached', '--name-only').split('\n').filter((f) => f && !f.startsWith('PLAN-')), [], `${label}: nothing stays staged`);
    }
  }
});

test('the same keep, delete and leave-out rules apply in a second repository', () => {
  for (const how of HOWS) {
    const s = session({
      cards: [card('a', ['src/a.js', 'demo/src/**'])],
      front: { 'volatile_paths@demo': 'times.json, local/**' },
      demo: { 'times.json': '0\n', 'package-lock.json': 'lock 0\n' },
    });
    s.main.write('src/a.js', source(2));
    s.demo.write('src/d.js', source(2));
    s.run({ 'times.json': '1\n', 'local/cache.txt': 'cache\n', 'package-lock.json': 'lock 1\n', 'reports/same.md': 'same\n', 'reports/edited.md': 'made\n', 'out/link': 'x\n' }, 'full', 'demo');
    s.demo.write('reports/edited.md', 'edited\n');
    fs.rmSync(path.join(s.demo.dir, 'out/link'));
    fs.symlinkSync(path.join(s.world.root, 'nothing'), path.join(s.demo.dir, 'out/link'));
    s.demo.git('add', 'times.json');
    s.verify('full', 'demo');
    s.verify('full');
    const done = s.finish(how);
    const inDemo = { ...done, ref: how === 'commit' ? 'HEAD' : done.ref };
    assertDeleted(s, inDemo, 'reports/same.md', { repo: s.demo, name: 'demo/reports/same.md' });
    assertKept(s, inDemo, 'reports/edited.md', 'edited\n', { repo: s.demo, name: 'demo/reports/edited.md' });
    assertKept(s, inDemo, 'package-lock.json', 'lock 1\n', { repo: s.demo, name: 'demo/package-lock.json' });
    assert.deepStrictEqual(changedBy(s.demo, inDemo.ref), ['out/link', 'package-lock.json', 'reports/edited.md', 'src/d.js'], how);
    assert.ok(treeOf(s.demo, inDemo.ref).includes('out/link'), how);
    assert.deepStrictEqual({ times: s.demo.read('times.json'), cache: s.demo.exists('local/cache.txt') ? s.demo.read('local/cache.txt') : null }, { times: '1\n', cache: 'cache\n' }, how);
    for (const name of ['demo/times.json (volatile)', 'demo/local/cache.txt (volatile)', 'demo/reports/same.md (written by a test run)']) assert.ok(done.dropped.includes(name), `${how}: ${name} in ${JSON.stringify(done.dropped)}`);
    const report = s.report();
    for (const name of ['demo/times.json', 'demo/local/cache.txt', 'demo/reports/same.md']) assert.ok(report.includes(`\`${name}\``), `${how}: the report names ${name}:\n${report}`);
  }
  // A new start of the run clears the record of the second repository too.
  const s = session({ cards: [card('a', ['src/a.js', 'demo/src/**'])], demo: {} });
  s.run({ 'reports/same.md': 'same\n' }, 'full', 'demo');
  s.world.start({ resume: true });
  s.demo.write('src/d.js', source(2));
  s.main.write('src/a.js', source(2));
  s.verify('full', 'demo');
  s.verify('full');
  const done = s.finish('commit');
  assertKept(s, done, 'reports/same.md', 'same\n', { repo: s.demo, name: 'demo/reports/same.md' });
});

// ---- deletions and renames ----

const SOURCES = { 'src/old.js': source('"old"'), 'lib/helper.js': source('"helper"') };
const testOf = (name) => `const test = require('node:test');\nconst assert = require('node:assert');\ntest('${name} is 2', () => assert.strictEqual(require('../src/${name}.js'), 2));\n`;
const workOf = (name, extra = () => []) => ({
  tests: { [`test/${name}.test.js`]: testOf(name) },
  code: (agent) => [...agent.edit({ [`src/${name}.js`]: source(2) }), ...extra(agent)],
});
const REAL_FRONT = { test_command: 'node suite.js', test_related_command: 'node suite.js {files}' };

/** The report's lines under one `### <title>` heading of the part about deleted and left-out files. */
function reportPart(report, title) {
  const at = report.indexOf(`\n### ${title}`);
  assert.ok(at !== -1, `the report has no part "${title}":\n${report}`);
  const rest = report.slice(at + 1).split('\n').slice(1);
  const end = rest.findIndex((l) => l.startsWith('#'));
  return rest.slice(0, end === -1 ? rest.length : end).join('\n');
}
function finishRun(world, result) {
  world.main.write('.ultimate-workflow/run/output.json', JSON.stringify({ result }));
  const r = world.cli(['run-finish', '--output', '.ultimate-workflow/run/output.json', '--plan', world.planFile]);
  assert.ok(r.json && r.json.ok === true, lastWords(r));
  return world.main.read(r.json.report);
}

test('a deletion or rename that the work made is committed with no stop and named in the report', async () => {
  const s = session({ cards: [card('a', ['src/a.js', 'src/helper.js', 'test/a.test.js'])], front: REAL_FRONT, files: SOURCES });
  const done = await s.world.run(s.started, h.standardModels({
    cards: {
      // src/old.js is deleted and lib/helper.js, outside the paths of the card, is renamed.
      a: workOf('a', (agent) => agent.edit({ 'src/old.js': null, 'lib/helper.js': null, 'src/helper.js': source('"helper"') })),
    },
  }));
  assert.deepStrictEqual(done.result.counts, { committed: 1 }, done.result.summary);
  const commit = s.main.git('log', '--format=%H', '--grep', '^card a:', '-1');
  assert.deepStrictEqual(changedBy(s.main, commit).filter((f) => !f.startsWith('PLAN-')), ['lib/helper.js', 'src/a.js', 'src/helper.js', 'src/old.js', 'test/a.test.js']);
  assert.ok(!treeOf(s.main, commit).includes('src/old.js') && !treeOf(s.main, commit).includes('lib/helper.js'));
  const part = reportPart(finishRun(s.world, done.result), 'Deleted by the work');
  for (const file of ['src/old.js', 'lib/helper.js']) assert.ok(part.includes(`\`${file}\``), part);

  // A park and unpark keeps a deletion and a rename, staged or not.
  for (const staged of [false, true]) {
    const p = session({ files: SOURCES });
    if (staged) {
      p.main.git('rm', '-q', 'src/old.js');
      p.main.git('mv', 'lib/helper.js', 'lib/helper2.js');
    } else {
      p.main.remove('src/old.js');
      p.main.write('lib/helper2.js', p.main.read('lib/helper.js'));
      p.main.remove('lib/helper.js');
    }
    const parked = p.finish('park');
    assert.deepStrictEqual(changedBy(p.main, parked.ref), ['lib/helper.js', 'lib/helper2.js', 'src/old.js'], `staged ${staged}`);
    assert.deepStrictEqual(parked.removed.slice().sort(), ['lib/helper.js', 'src/old.js'], JSON.stringify(parked.answer));
    assert.deepStrictEqual(p.main.status(), [], `staged ${staged}: the park left the tree clean`);
    const back = p.world.cli(['unpark', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f']);
    assert.ok(back.json && back.json.ok === true, lastWords(back));
    assert.deepStrictEqual(['src/old.js', 'lib/helper.js', 'lib/helper2.js'].map((f) => p.main.exists(f)), [false, false, true], `staged ${staged}`);
  }
  // A staged deletion is committed too.
  const c = session({ files: SOURCES });
  c.main.git('rm', '-q', 'src/old.js');
  c.verify('full');
  const committed = c.finish('commit');
  assert.ok(!treeOf(c.main, 'HEAD').includes('src/old.js'));
  assert.deepStrictEqual(committed.removed, ['src/old.js']);
});

const PROTECTED = [
  { kind: 'schema', file: 'db/migrate/001_init.sql', to: 'db/migrate/001_start.sql' },
  { kind: 'security', file: 'config/auth-policy.json', to: 'config/access-policy.json' },
];
const PROTECTED_FILES = Object.fromEntries(PROTECTED.map((p) => [p.file, 'requests==1.0\n']));

/** A repository where one protected file is deleted or renamed, and what the real decisions check says. */
function decided({ files = PROTECTED_FILES, file, to = '', extra = '', stage = false }) {
  const world = h.createWorld({ files: { 'src/a.js': source(1), ...files }, plan: h.planText({ front: SUITE_FRONT, cards: [card('a')], extra }) });
  const { main } = world;
  const bytes = main.read(file);
  if (stage && to) main.git('mv', file, to);
  else {
    if (to) main.write(to, bytes);
    main.remove(file);
  }
  const r = world.cli(['decisions', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f']);
  assert.ok(r.json && r.json.ok === true, lastWords(r));
  return { world, main, bytes, major: r.json.major, minor: r.json.minor };
}
const aboutFile = (list, file) => list.filter((d) => d.what.endsWith(` ${file}`));

test('a deleted or renamed migration or security configuration with no plan line still holds the card, and with a plan line does not', () => {
  for (const p of PROTECTED) {
    for (const to of ['', p.to]) {
      for (const stage of to ? [false, true] : [false]) {
        const held = decided({ file: p.file, to, stage });
        const verb = to && stage ? 'renamed' : 'deleted';
        const found = held.major.filter((d) => d.kind === p.kind && d.what.startsWith(`${verb} the `) && d.what.endsWith(p.file));
        assert.strictEqual(found.length, 1, `${p.file} ${to}: ${JSON.stringify(held.major)}`);
        const r = held.world.cli(['park', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f', '--needs-decision', '--reason', `needs a decision: ${found[0].what}`]);
        assert.ok(r.json && r.json.ok === true, lastWords(r));
        const tree = treeOf(held.main, r.json.branch);
        assert.ok(!tree.includes(p.file), `${p.file}: the held branch keeps the deletion`);
        if (to) assert.strictEqual(held.main.show(r.json.branch, to), held.bytes, `${to} is on the held branch`);

        const line = to ? `Rename ${p.file} to ${to}.` : `Delete ${p.file}.`;
        const planned = decided({ file: p.file, to, stage, extra: line });
        assert.deepStrictEqual(planned.major, [], `${line}: ${JSON.stringify(planned.major)}`);
      }
    }
  }
});

test('a plan line that names a file but does not say to delete it does not approve its deletion', () => {
  for (const p of PROTECTED) {
    for (const line of [`Add a key to \`${p.file}\`.`, `Remove the debug value from \`${p.file}\`.`, `Do not delete \`${p.file}\`.`, `Delete the old helper and update ${p.file}.`, `Delete the old helper. ${p.file} gets a new key.`]) {
      for (const to of ['', p.to]) {
        const r = decided({ file: p.file, to, extra: line });
        assert.strictEqual(aboutFile(r.major, p.file).filter((d) => d.kind === p.kind).length, 1, `"${line}" ${to ? 'rename' : 'delete'}: ${JSON.stringify(r.major)}`);
      }
    }
    for (const line of [`Delete the old file \`${p.file}\`.`, `Drop ./${p.file}.`, `\`${p.file}\` is removed.`, `Replace ${p.file} with a new file.`]) {
      const r = decided({ file: p.file, extra: line });
      assert.deepStrictEqual(r.major, [], `"${line}": ${JSON.stringify(r.major)}`);
    }
  }
});

test('naming a protected file in the plan does not approve its deletion or rename', () => {
  const files = { 'config/settings-policy.json': '{"a":1}\n', 'db/migrate/001_init.sql': 'create table a;\n' };
  const cases = [
    { file: 'config/settings-policy.json', to: 'config/other-policy.json', kind: 'security', line: 'Add a field to settings-policy.json' },
    { file: 'db/migrate/001_init.sql', to: 'db/migrate/001_start.sql', kind: 'schema', line: 'Read db/migrate/001_init.sql before the change' },
  ];
  for (const c of cases) {
    for (const to of ['', c.to]) {
      const r = decided({ files, file: c.file, to, extra: c.line });
      assert.strictEqual(aboutFile(r.major, c.file).filter((d) => d.kind === c.kind).length, 1, `${c.line}, ${to || 'deleted'}: ${JSON.stringify(r.major)}`);
    }
  }
  // A line with delete for one file only releases that file and no other.
  const world = h.createWorld({ files, plan: h.planText({ front: SUITE_FRONT, cards: [card('a')], extra: 'Delete config/settings-policy.json.\n\nRead db/migrate/001_init.sql before the change' }) });
  world.main.remove('config/settings-policy.json');
  world.main.remove('db/migrate/001_init.sql');
  const two = world.cli(['decisions', '--plan', 'PLAN-f.md', '--card', 'a']).json;
  assert.deepStrictEqual(two.major.map((d) => d.what), ['deleted the schema or migration db/migrate/001_init.sql'], JSON.stringify(two));
  // The same mention still releases an edit of the file. The first case names it by its file name alone.
  for (const c of cases) {
    const w = h.createWorld({ files, plan: h.planText({ front: SUITE_FRONT, cards: [card('a')], extra: c.line }) });
    w.main.write(c.file, `${files[c.file]}-- more\n`);
    assert.deepStrictEqual(w.cli(['decisions', '--plan', 'PLAN-f.md', '--card', 'a']).json.major, [], c.line);
  }
  assert.deepStrictEqual(decided({ files, file: 'config/settings-policy.json', extra: 'Delete config/settings-policy.json' }).major, []);
});

test('the run fields of a card do not approve a deletion, and an accepted decision does', () => {
  // After a park the plan holds the decision on the card: that line is the run's own, and approves nothing.
  const p = PROTECTED[1];
  const held = decided({ file: p.file });
  const plan = held.main.read('PLAN-f.md').replace(/^( {2}paths: .*)$/m, (m) => `${m}\n  parked: uw/parked/f/a; delete ${p.file}\n  status: needs-decision uw/parked/f/a; delete ${p.file}\n  decision: delete ${p.file}`);
  held.main.write('PLAN-f.md', plan);
  const again = held.world.cli(['decisions', '--plan', 'PLAN-f.md', '--card', 'a']).json;
  assert.strictEqual(aboutFile(again.major, p.file).length, 1, JSON.stringify(again));
  const decision = `- security: deleted the security or permission configuration ${p.file}`;
  const heldPlan = held.main.read('PLAN-f.md');
  // The same line written by hand is no acceptance.
  held.main.write('PLAN-f.md', `${heldPlan}\n## Decisions\n\n- Accepted during the run for card a: ${decision}\n`);
  assert.strictEqual(aboutFile(held.world.cli(['decisions', '--plan', 'PLAN-f.md', '--card', 'a']).json.major, p.file).length, 1);
  held.main.write('PLAN-f.md', heldPlan);
  require(path.join(h.PLUGIN, 'experts', 'autopilot.js')).acceptDecision(held.main.dir, 'PLAN-f.md', { name: 'a', decision });
  assert.deepStrictEqual(held.world.cli(['decisions', '--plan', 'PLAN-f.md', '--card', 'a']).json.major, []);
});

// ---- the first start ----

function dirtyWorld(files = {}) {
  return h.createWorld({
    files: { 'suite.js': SUITE, 'src/a.js': source(1), 'src/b.js': source(1), 'src/c.js': source(1), ...files },
    plan: h.planText({ front: SUITE_FRONT, cards: [card('a')] }),
  });
}

test('a first start with uncommitted changes stops, names each one and changes nothing', () => {
  const world = dirtyWorld();
  const { main } = world;
  main.write('.gitignore', '.ultimate-workflow/\nbuild/\n');
  main.commit('ignore build');
  main.write('src/a.js', source(2));
  main.write('src/b.js', source(2));
  main.git('add', 'src/b.js');
  main.remove('src/c.js');
  main.write('notes/new file.txt', 'new\n');
  const before = picture(world);
  const answer = startRefused(world);
  assert.strictEqual(answer.needs, 'uncommitted', JSON.stringify(answer));
  for (const file of ['src/a.js', 'src/b.js', 'src/c.js', 'notes/new file.txt']) assert.ok(answer.reason.includes(file), `${file} in: ${answer.reason}`);
  assert.deepStrictEqual(picture(world), before);
  assert.strictEqual(main.git('branch', '--list', 'uw/*'), '');

  // Only the plan changed, and a file git ignores: the run starts.
  main.git('reset', '-q', '--hard', 'HEAD');
  fs.rmSync(path.join(main.dir, 'notes'), { recursive: true, force: true });
  main.write('PLAN-f.md', `${main.read('PLAN-f.md')}\n## Run status\n\n- Date: today\n`);
  main.write('build/out.txt', 'ignored\n');
  assert.deepStrictEqual(main.status(), [' M PLAN-f.md']);
  world.start();
  assert.strictEqual(main.branch(), 'uw/run/f');
});

test('the delete record holds only what this run\'s tests newly made, including at the run-start baseline', () => {
  // (a) A file the work made is not in the record, whatever a related run does to it.
  for (const how of HOWS) {
    const s = session();
    s.main.write('src/a.js', source(2));
    s.main.write('docs/notes.txt', 'by the agent\n');
    s.run({ 'docs/notes.txt': 'rewritten by the run\n' }, 'related');
    const done = s.finish(how);
    assertKept(s, done, 'docs/notes.txt', 'rewritten by the run\n');
    assert.deepStrictEqual(done.dropped, [], JSON.stringify(done.dropped));
  }
  // (b) What the baseline of run-start made is deleted, also after a later run that rewrites it with no edit between.
  const s = session({ before: (x) => x.suite({ 'report.out': 'baseline\n' }) });
  s.suite({});
  s.main.write('src/a.js', source(2));
  s.run({ 'report.out': 'second\n' });
  s.verify('full');
  assertDeleted(s, s.finish('commit'), 'report.out');
});

// ---- parked branches ----

const parkedRefs = (repo) => Object.fromEntries(repo.git('for-each-ref', '--format=%(refname:short) %(objectname)', 'refs/heads/uw/parked/').split('\n').filter(Boolean).map((l) => l.split(' ')));

/** Two parks of one card: the first with work in both repositories, the second in the main one only. */
function twoParks() {
  const s = session({ cards: [card('a', ['src/**', 'demo/src/**'])], demo: {} });
  s.main.write('src/first.js', 'first, main\n');
  s.demo.write('src/first.js', 'first, demo\n');
  const one = s.finish('park');
  const afterOne = { main: parkedRefs(s.main), demo: parkedRefs(s.demo) };
  s.main.write('src/second.js', 'second, main\n');
  const two = s.finish('park');
  return { s, one, two, afterOne };
}

test('a second park keeps every earlier parked branch in each repository and records its own branches', () => {
  const { s, one, two, afterOne } = twoParks();
  assert.notStrictEqual(two.ref, one.ref);
  for (const name of ['main', 'demo']) {
    const now = parkedRefs(s[name]);
    for (const [ref, sha] of Object.entries(afterOne[name])) assert.strictEqual(now[ref], sha, `${name}: ${ref} of the first park`);
  }
  assert.deepStrictEqual(Object.keys(afterOne.demo), [one.ref]);
  assert.match(s.main.git('log', '-1', '--format=%B', one.ref), /^Parked-repos: demo$/m);
  assert.match(s.main.git('log', '-1', '--format=%B', two.ref), /^Parked-repos: none$/m);

  // A park never takes a name that a branch of any repository of the plan holds.
  s.demo.git('branch', 'uw/parked/f/a-3', 'HEAD');
  const held = parkedRefs(s.demo)['uw/parked/f/a-3'];
  s.demo.write('src/third.js', 'third, demo\n');
  const three = s.finish('park');
  assert.notStrictEqual(three.ref, 'uw/parked/f/a-3');
  assert.strictEqual(parkedRefs(s.demo)['uw/parked/f/a-3'], held);
});

test('a resume brings back exactly the branches that the last park recorded', () => {
  const { s, two } = twoParks();
  // Newer branches with matching names that no park recorded, in both repositories.
  for (const [repo, name] of [[s.demo, two.ref], [s.demo, 'uw/parked/f/a-3'], [s.main, 'uw/parked/f/a-3']]) {
    repo.write('src/unrecorded.js', 'no park recorded this\n');
    repo.git('add', 'src/unrecorded.js');
    const tree = repo.git('write-tree');
    repo.git('branch', name, repo.git('commit-tree', tree, '-p', 'HEAD', '-m', 'unrecorded'));
    repo.git('reset', '-q', 'HEAD');
    repo.remove('src/unrecorded.js');
  }
  const r = s.world.cli(['unpark', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f']);
  assert.ok(r.json && r.json.ok === true, lastWords(r));
  assert.strictEqual(r.json.from, two.ref);
  assert.deepStrictEqual(s.main.status().filter((l) => !l.endsWith('PLAN-f.md')), ['?? src/second.js']);
  assert.deepStrictEqual(s.demo.status(), [], 'the second repository gets nothing from the first park');

  // A park that recorded a repository whose branch is gone brings back nothing anywhere.
  const lost = session({ cards: [card('a', ['src/**', 'demo/src/**'])], demo: {} });
  lost.main.write('src/first.js', 'first, main\n');
  lost.demo.write('src/first.js', 'first, demo\n');
  const parked = lost.finish('park');
  lost.demo.git('branch', '-q', '-D', parked.ref);
  const was = [picture(lost.world), picture(lost.world, lost.demo)];
  const refused = lost.world.cli(['unpark', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f']);
  assert.ok(refused.status !== 0 && refused.json.ok === false, lastWords(refused));
  assert.match(refused.json.reason, /repository demo/);
  assert.deepStrictEqual([picture(lost.world), picture(lost.world, lost.demo)], was);
});

// ---- the report ----

test('the run report lists each file the run deleted or left out and each deletion of the work', async () => {
  const s = session({ cards: [card('a'), card('b')], front: { ...REAL_FRONT, volatile_paths: 'times.json' }, files: { ...SOURCES, 'times.json': '0\n' } });
  const b64 = (v) => Buffer.from(v).toString('base64');
  /** The code of a card: its source, one deletion, and what its test runs write. */
  const codeOf = (name, gone) => workOf(name, (agent) => {
    agent.edit({ [gone]: null, '.ultimate-workflow/suite.json': JSON.stringify({ 'times.json': b64(`${name}\n`), [`reports/${name}.md`]: b64('report\n') }) });
    return [gone];
  });
  const models = h.standardModels({
    cards: { a: { ...codeOf('a', 'src/old.js'), answer: { decisions: [{ what: 'keeps the result in a cache file', major: true }] } }, b: codeOf('b', 'lib/helper.js') },
  });
  const done = await s.world.run(s.started, models);
  assert.deepStrictEqual(Object.fromEntries(done.result.cards.map((c) => [c.card, c.status])), { a: 'needs-decision', b: 'committed' }, done.result.summary);
  const report = finishRun(s.world, done.result);
  const deleted = reportPart(report, 'Deleted by the run');
  const volatile = reportPart(report, 'Left out');
  const work = reportPart(report, 'Deleted by the work');
  for (const name of ['a', 'b']) assert.match(deleted, new RegExp(`\`reports/${name}\\.md\`.*card ${name}`), report);
  assert.match(volatile, /`times\.json`.*card a.*card b|`times\.json`.*card a[\s\S]*`times\.json`.*card b/, report);
  assert.match(work, /`src\/old\.js`.*card a.*parked/, report);
  assert.match(work, /`lib\/helper\.js`.*card b.*commit/, report);
  assert.doesNotMatch(deleted, /times\.json|old\.js|helper\.js/);
  assert.doesNotMatch(volatile, /reports\/|old\.js|helper\.js/);
  assert.doesNotMatch(work, /reports\/|times\.json/);
});

// ---- file names and paths that must not widen a command ----

test('git pattern characters in a file name never widen what is staged, deleted or restored', () => {
  for (const how of HOWS) {
    // (a) A work file named like a pattern, beside a volatile file the pattern would match.
    const s = session({
      cards: [card('a', ['src/a.js', 'demo/src/**'])],
      front: { volatile_paths: 'cfg/local.json', 'volatile_paths@demo': 'cfg/local.json' },
      files: { 'cfg/local.json': 'local 0\n' },
      demo: { 'cfg/local.json': 'local 0\n' },
    });
    for (const repo of [s.main, s.demo]) {
      repo.write('cfg/local.json', 'local secret\n');
      repo.write('cfg/*.json', 'literal\n');
    }
    s.verify('full', 'demo');
    s.verify('full');
    const done = s.finish(how);
    for (const repo of [s.main, s.demo]) {
      assert.deepStrictEqual(blob(repo, s.world, done.ref, 'cfg/*.json'), bytesOf('literal\n'), how);
      assert.deepStrictEqual(blob(repo, s.world, done.ref, 'cfg/local.json'), bytesOf('local 0\n'), how);
      assert.strictEqual(repo.read('cfg/local.json'), 'local secret\n', how);
      assert.strictEqual(repo.exists('cfg/*.json'), how === 'commit', how);
    }

    // (b) Artifacts named like patterns delete only themselves.
    const t = session({ files: { 'z.txt': 'z 0\n', ':keep.txt': 'colon 0\n' } });
    t.main.write('a.txt', 'a\n');
    t.main.write('b.txt', 'b\n');
    t.main.write('z.txt', 'z 1\n');
    t.main.write(':keep.txt', 'colon 1\n');
    t.run({ '[ab].txt': 'x\n', '*': 'y\n', ':(exclude)out.txt': 'w\n' });
    const ended = t.finish(how);
    for (const file of ['[ab].txt', '*', ':(exclude)out.txt']) assertDeleted(t, ended, file);
    for (const [file, text] of [['a.txt', 'a\n'], ['b.txt', 'b\n'], ['z.txt', 'z 1\n'], [':keep.txt', 'colon 1\n']]) assertKept(t, ended, file, text);

    // The same names as normal work.
    const u = session();
    const names = ['[ab].txt', '*', ':(exclude)work.txt', 'a.txt'];
    for (const f of names) u.main.write(f, `${f}\n`);
    u.verify('full');
    const kept = u.finish(how);
    for (const f of names) assertKept(u, kept, f, `${f}\n`);
  }
});

// ---- one way to set work aside: a park, the save of a resume and a held review fix -----------

const RESUME = ['run-start', '--plan', 'PLAN-f.md', '--feature', 'f', '--resume'];
const PARK = ['park', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f', '--reason', 'held for the test'];
const ASIDE_CARDS = [card('a', ['src/**', 'test/a.test.js'])];

/** A started run, ready for a park. */
const parkRun = () => session({ cards: ASIDE_CARDS });
/** A started run in its own folder, which is what a resume saves work from. */
function resumeRun() {
  const s = session({ cards: ASIDE_CARDS, start: false });
  s.world.enterRunFolder();
  s.world.start();
  return s;
}
/** A run of one card whose review fix of src/b.js does `change` and then asks for a decision. */
async function heldFix(change) {
  const s = session({ cards: ASIDE_CARDS, front: REAL_FRONT });
  s.done = await s.world.run(s.started, h.standardModels({
    cards: { a: workOf('a') },
    findings: { correctness: [{ file: 'src/b.js', line: 1, what: 'a wrong value', howItFails: 'it is wrong', confidence: 'high', severity: 'high' }] },
    override: (agent) => {
      if (!/^review-fix:\d+$/.test(agent.label)) return undefined;
      const changed = change(s, agent);
      return h.built(agent.verify({ targeted: 'node --test' }), changed, { decisions: [{ what: 'MARK-DECISION adds a cache', major: true }] });
    },
  }), { maxCalls: 120 });
  return s;
}
const asideBranches = (repo) => repo.git('for-each-ref', '--format=%(refname:short)', 'refs/heads/uw/').split('\n').filter((b) => b && b !== 'uw/run/f');
/** git runs this when a ref changes. `body` runs for each branch under uw/ other than the run branch. */
function refHook(repo, state, body) {
  const hooks = path.resolve(repo.dir, repo.git('rev-parse', '--git-common-dir'), 'hooks');
  fs.mkdirSync(hooks, { recursive: true });
  fs.writeFileSync(path.join(hooks, 'reference-transaction'), `#!/bin/sh\n[ "$1" = ${state} ] || exit 0\nwhile read old new ref; do\n  case "$ref" in\n    refs/heads/uw/run/*) ;;\n    refs/heads/uw/*) ${body} ;;\n  esac\ndone\nexit 0\n`, { mode: 0o755 });
}

/** A CRLF file under autocrlf, an executable file and a link. Returns their names. */
function oddFiles(repo) {
  repo.git('config', 'core.autocrlf', 'true');
  repo.write('src/crlf.txt', 'one\r\ntwo\r\n');
  repo.write('src/run.sh', '#!/bin/sh\n');
  fs.chmodSync(path.join(repo.dir, 'src/run.sh'), 0o755);
  fs.symlinkSync('a.js', path.join(repo.dir, 'src/link'));
  return ['src/crlf.txt', 'src/run.sh', 'src/link'];
}
/** `<mode> <blob id>` of each odd file as it is in the folder, from its exact bytes, or as git adds it. */
function inFolder(s, how = ['--no-filters']) {
  const id = (input) => spawnSync('git', ['hash-object', '--stdin', ...how], { cwd: s.main.dir, env: s.world.env, input, encoding: 'utf8' }).stdout.trim();
  const read = (f) => fs.readFileSync(path.join(s.main.dir, f));
  return {
    'src/crlf.txt': `100644 ${id(how.length ? read('src/crlf.txt') : read('src/crlf.txt').toString().replace(/\r\n/g, '\n'))}`,
    'src/run.sh': `100755 ${id(read('src/run.sh'))}`,
    'src/link': `120000 ${id(fs.readlinkSync(path.join(s.main.dir, 'src/link')))}`,
  };
}
/** The same of a branch; null when there is no branch. */
const onBranch = (s, ref) => (ref ? Object.fromEntries(['src/crlf.txt', 'src/run.sh', 'src/link'].map((f) => {
  const [mode, , rest = ''] = s.main.git('ls-tree', ref, '--', f).split(' ');
  return [f, `${mode} ${rest.split('\t')[0]}`];
})) : null);

test('saved and held work keeps the exact bytes, and a park has the line endings of a commit', async () => {
  const want = {};
  const got = {};

  const parked = parkRun();
  oddFiles(parked.main);
  want.park = inFolder(parked, []);
  const park = parked.world.cli(PARK);
  assert.ok(park.json && park.json.ok === true, lastWords(park));
  got.park = onBranch(parked, park.json.branch);

  const resumed = resumeRun();
  oddFiles(resumed.main);
  want.resume = inFolder(resumed);
  const save = resumed.world.cli(RESUME);
  assert.ok(save.json && save.json.ok === true && save.json.saved, lastWords(save));
  got.resume = onBranch(resumed, save.json.saved.branch);

  const held = await heldFix((s) => {
    const files = oddFiles(s.main);
    want.held = inFolder(s);
    return files;
  });
  got.held = onBranch(held, asideBranches(held.main)[0]);

  assert.deepStrictEqual(got, want);
});

test('a parked card comes back beside a later commit of the same file, also when the folder has other line endings than git', () => {
  const s = parkRun();
  const lines = (edit = {}) => `${Array.from({ length: 40 }, (_, i) => edit[i] || `// line ${i}`).join('\r\n')}\r\n`;
  s.main.git('config', 'core.autocrlf', 'true');
  s.main.write('src/a.js', lines());
  s.main.commit('forty lines');
  s.main.write('src/a.js', lines({ 3: '// of the card' }));
  const park = s.world.cli(PARK);
  assert.ok(park.json && park.json.ok === true, lastWords(park));
  s.main.write('src/a.js', lines({ 36: '// of another card' }));
  s.main.commit('another line');
  const back = s.world.cli(PARK.map((x, i) => (i === 0 ? 'unpark' : x)));
  assert.ok(back.json && back.json.ok === true, lastWords(back));
  assert.strictEqual(s.main.read('src/a.js').replace(/\r\n/g, '\n'), lines({ 3: '// of the card', 36: '// of another card' }).replace(/\r\n/g, '\n'));
});

test('no file goes back before its branch exists', async () => {
  const BLOCKED = /cannot lock ref|exists; cannot create/;

  const parked = parkRun();
  parked.main.write('src/a.js', source(2));
  parked.main.write('src/new.js', source(3));
  parked.main.git('branch', 'uw/parked', 'HEAD');
  const park = parked.world.cli(PARK);
  assert.strictEqual(park.json && park.json.ok, false, lastWords(park));
  assert.match(park.json.reason, BLOCKED);
  assert.deepStrictEqual([parked.main.read('src/a.js'), parked.main.read('src/new.js')], [source(2), source(3)], 'park');

  const resumed = resumeRun();
  resumed.main.write('src/a.js', source(2));
  resumed.main.write('src/new.js', source(3));
  resumed.main.git('branch', 'uw/saved', 'HEAD');
  const save = resumed.world.cli(RESUME);
  assert.strictEqual(save.json && save.json.ok, false, lastWords(save));
  assert.match(save.json.reason, BLOCKED);
  assert.deepStrictEqual([resumed.main.read('src/a.js'), resumed.main.read('src/new.js')], [source(2), source(3)], 'resume');

  // The name of the branch of a held fix is not fixed by the plan, so git refuses every new branch under uw/ here.
  const held = await heldFix((s, agent) => {
    const changed = agent.edit({ 'src/b.js': source(2), 'src/new.js': source(3) });
    refHook(s.main, 'prepared', 'echo MARK-GIT-REFUSES >&2; exit 1');
    return changed;
  });
  assert.match(JSON.stringify(held.done.result), /MARK-GIT-REFUSES/, held.done.result.summary);
  assert.deepStrictEqual([held.main.read('src/b.js'), held.main.read('src/new.js')], [source(2), source(3)], 'held fix');
  assert.deepStrictEqual(asideBranches(held.main), []);
});

test('a file that changes after its save is not put back by a park or a held fix', async () => {
  const late = (repo, file) => refHook(repo, 'committed', `echo late > '${h.fwd(path.join(repo.dir, file))}'`);

  const parked = parkRun();
  parked.main.write('src/a.js', source(2));
  late(parked.main, 'src/a.js');
  const park = parked.world.cli(PARK);
  assert.strictEqual(park.json && park.json.ok, false, lastWords(park));
  assert.match(park.json.reason, /src\/a\.js/);
  assert.strictEqual(parked.main.read('src/a.js'), 'late\n', 'park: the newer bytes stay');
  assert.strictEqual(String(blob(parked.main, parked.world, asideBranches(parked.main)[0], 'src/a.js')), source(2));

  const held = await heldFix((s, agent) => {
    const changed = agent.edit({ 'src/b.js': source(2) });
    late(s.main, 'src/b.js');
    return changed;
  });
  assert.match(String(held.done.result.stopped), /src\/b\.js/, held.done.result.summary);
  assert.strictEqual(held.main.read('src/b.js'), 'late\n', 'held fix: the newer bytes stay');
  const side = asideBranches(held.main);
  assert.strictEqual(side.length, 1, `one side branch: ${side.join(' ')}`);
  assert.strictEqual(String(blob(held.main, held.world, side[0], 'src/b.js')), source(2));
});

test('the artifact record cannot delete anything outside the repository', () => {
  const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
  for (const how of HOWS) {
    const s = session();
    const outside = path.join(s.world.root, 'outside');
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'sentinel'), 'sentinel\n');
    s.main.write('src/a.js', source(2));
    // A real run records linkdir/sentinel as a new file; the folder is then replaced by a link to the outside one.
    s.run({ 'linkdir/sentinel': 'sentinel\n' });
    const file = '.ultimate-workflow/test-artifacts.json';
    const record = JSON.parse(s.main.read(file));
    assert.strictEqual(record.files['linkdir/sentinel'], sha('sentinel\n'), JSON.stringify(record));
    const config = s.main.read('.git/config');
    const bad = [path.join(outside, 'sentinel'), '../outside/sentinel', '.git/config'];
    for (const name of bad) record.files[name] = sha(name === '.git/config' ? config : 'sentinel\n');
    s.main.write(file, JSON.stringify(record));
    fs.rmSync(path.join(s.main.dir, 'linkdir'), { recursive: true });
    fs.symlinkSync(outside, path.join(s.main.dir, 'linkdir'), 'dir');
    s.verify('full');
    // The run above keeps only what it can still prove: the forged entries are put back before the decision.
    const now = JSON.parse(s.main.read(file));
    Object.assign(now.files, record.files);
    s.main.write(file, JSON.stringify(now));
    const done = s.finish(how);
    assert.strictEqual(fs.readFileSync(path.join(outside, 'sentinel'), 'utf8'), 'sentinel\n', how);
    assert.strictEqual(s.main.read('.git/config'), config, how);
    assert.deepStrictEqual(done.dropped, [], JSON.stringify(done.dropped));
  }
});
