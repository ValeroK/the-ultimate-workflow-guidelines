'use strict';

// PLAN-run-faults.md, card 2: resume always works (goals G1 and G3). Every command is real: run-start, park, unpark,
// drop-card, commit-plan, verify.js and git run as processes in temporary repositories. The cases that need a run use the
// card 0 harness (evals/experts/lib/run-harness.js), where only the model roles are fakes.

const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./lib/run-harness.js');
const cardsLib = require('../../.cursor-plugin/ultimate-workflow/experts/cards.js');
const experts = require('../../.cursor-plugin/ultimate-workflow/experts/experts.js');

// The suite does what the control file of its repository says. The folder of that file is ignored, so a change of it
// moves no fingerprint: `writes` are the files a run writes, `red` makes it fail with one named test.
const SUITE = [
  "const fs = require('fs');",
  "const path = require('path');",
  'let control = {};',
  "try { control = JSON.parse(fs.readFileSync('.ultimate-workflow/suite.json', 'utf8')); } catch {}",
  'for (const [file, text] of Object.entries(control.writes || {})) {',
  '  fs.mkdirSync(path.dirname(file), { recursive: true });',
  '  fs.writeFileSync(file, text);',
  '}',
  // A failure with no test name: run start cannot record it as old, so it stops (rule 9).
  "if (control.red) { console.log('the machine is not ready'); process.exit(1); }",
  '',
].join('\n');
// The setup command: it notes that it ran and whether the held file was there, and does what its control file says.
const SETUP = [
  "const fs = require('fs');",
  "fs.mkdirSync('.ultimate-workflow', { recursive: true });",
  "fs.appendFileSync('.ultimate-workflow/setup.log', `held ${fs.existsSync('src/held.js') ? 'present' : 'absent'}\\n`);",
  'let control = {};',
  "try { control = JSON.parse(fs.readFileSync('.ultimate-workflow/setup.json', 'utf8')); } catch {}",
  'for (const [file, text] of Object.entries(control.writes || {})) fs.writeFileSync(file, text);',
  "if (control.fail) { console.log('no network'); process.exit(3); }",
  '',
].join('\n');

const FRONT = { test_command: 'node suite.js', test_related_command: 'node suite.js {files}' };
const source = (value) => `module.exports = ${value};\n`;
const card = (name, paths = [`src/${name}.js`, `test/${name}.test.js`], extra = {}) => ({ name, paths, ...extra });
const VERIFY = `node "${h.fwd(h.VERIFY)}" --plan PLAN-f.md`;
const said = (r) => `${r.stdout}${r.stderr}`;

/** A confirmed plan in real repositories, and the real commands on it. `demo` adds a second repository. */
function session({ cards = [card('a', ['src/a.js', 'src/held.js']), card('b')], front = {}, files = {}, demo = null, start = true } = {}) {
  const both = { ...FRONT, ...(demo ? { 'test_command@demo': 'node suite.js' } : {}), ...front };
  const world = h.createWorld({ files: { 'suite.js': SUITE, 'setup.js': SETUP, 'src/a.js': source(1), 'src/b.js': source(1), ...files }, plan: '' });
  if (demo) world.addRepo('demo', { 'suite.js': SUITE, 'src/d.js': source(1), ...demo });
  world.main.write(world.planFile, h.planText({ front: both, cards }));
  world.confirm();
  world.main.commit('the confirmed plan');
  // A run of two repositories works in its run folder.
  if (demo) world.enterRunFolder();
  const s = { world, main: world.main, demo: world.repos.demo };
  const repoOf = (name) => (name ? world.repos[name] : world.main);
  s.control = (what, value, repo = '') => repoOf(repo).write(`.ultimate-workflow/${what}.json`, JSON.stringify(value));
  /** One real full run of verify.js whose suite writes `writes`. */
  s.testRun = (writes, repo = '') => {
    s.control('suite', { writes }, repo);
    const r = world.sh(`${VERIFY} --full${repo ? ` --repo ${repo}` : ''}`);
    assert.strictEqual(r.status, 0, said(r));
    s.control('suite', {}, repo);
  };
  s.park = (name = 'a', { decision = '', reason = 'held for the test' } = {}) => {
    const r = world.cli(['park', '--plan', world.planFile, '--card', name, '--feature', 'f', '--reason', decision ? `needs a decision the plan does not state: ${decision}` : reason, ...(decision ? ['--needs-decision'] : [])]);
    assert.ok(r.json && r.json.ok === true, said(r));
    return r.json;
  };
  s.unpark = (name = 'a') => world.cli(['unpark', '--plan', world.planFile, '--card', name, '--feature', 'f']);
  s.resumeArgs = (name = 'a', accept = false) => ['run-start', '--plan', world.planFile, '--feature', 'f', '--resume-card', name, ...(accept ? ['--accept'] : [])];
  s.startArgs = () => ['run-start', '--plan', world.planFile, '--feature', 'f'];
  s.plan = () => world.main.read(world.planFile);
  s.cardOf = (name) => cardsLib.findCard(s.plan(), name);
  s.accepted = () => (s.plan().match(/^- Accepted during the run for card /gm) || []).length;
  s.resumeJson = () => JSON.parse(world.main.read('.ultimate-workflow/run/f/run.args.json')).resume;
  s.setupLog = () => (world.main.exists('.ultimate-workflow/setup.log') ? world.main.read('.ultimate-workflow/setup.log') : '');
  if (start) s.started = world.start();
  return s;
}

const bytesHash = (repo, file) => {
  try {
    const stat = fs.lstatSync(path.join(repo.dir, file));
    if (!stat.isFile()) return `not a file`;
    return crypto.createHash('sha256').update(fs.readFileSync(path.join(repo.dir, file))).digest('hex');
  } catch {
    return null;
  }
};
/** Everything that "unchanged" means: HEAD, branch, refs, status, the bytes of each changed or untracked file, the plan. */
function picture(s) {
  const of = (repo) => {
    const status = repo.status();
    return { head: repo.head(), branch: repo.branch(), refs: repo.git('for-each-ref', '--format=%(refname) %(objectname)'), status, files: Object.fromEntries(status.map((l) => [l, bytesHash(repo, l.replace(/^.. ?/, '').trim())])) };
  };
  return { main: of(s.main), ...(s.demo ? { demo: of(s.demo) } : {}), plan: s.plan() };
}
const heldRefs = (repo) => repo.git('for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads/uw/parked/');

/** The command refuses: exit status, ok false, the text that names this reason, and nothing changed. */
function refused(s, args, reason, label = args.join(' ')) {
  const before = picture(s);
  const r = s.world.cli(args);
  assert.ok(r.status !== 0 && r.json && r.json.ok === false, `${label}: not refused (exit ${r.status}):\n${said(r)}`);
  for (const part of [].concat(reason)) assert.match(JSON.stringify(r.json), part, label);
  assert.deepStrictEqual(picture(s), before, `${label}: something changed`);
  return r.json;
}
const succeeds = (s, args) => {
  const r = s.world.cli(args);
  assert.ok(r.status === 0 && r.json && r.json.ok === true, `${args.join(' ')} (exit ${r.status}):\n${said(r)}`);
  return r.json;
};

// ---- one meaning of clean ----

// What is dirty before the command: each row makes it with the real commands, in the repository `repo`.
const ROWS = [
  { name: 'a changed volatile file', clean: true, make: (s, repo, at) => at.write('times.json', 'changed\n'), files: ['times.json'] },
  { name: 'an unchanged recorded test file', clean: true, make: (s, repo) => s.testRun({ 'notes/report.txt': 'report\n' }, repo), files: ['notes/report.txt'] },
  { name: 'a tracked file that a test run changed', clean: true, make: (s, repo) => s.testRun({ 'lock.txt': 'lock 1\n' }, repo), files: ['lock.txt'] },
  { name: 'an unrecorded new file', clean: false, make: (s, repo, at) => at.write('notes/mine.txt', 'mine\n'), files: ['notes/mine.txt'] },
  {
    name: 'a tracked file that a test run changed and that was edited after',
    clean: false,
    make: (s, repo, at) => {
      s.testRun({ 'lock.txt': 'lock 1\n' }, repo);
      at.write('lock.txt', 'edited\n');
    },
    files: ['lock.txt'],
  },
];
const TRACKED = { 'times.json': '0\n', 'lock.txt': 'lock 0\n' };
const twoRepos = (start) => session({ cards: [card('a', ['src/a.js', 'demo/src/**']), card('b')], front: { volatile_paths: 'times.json', 'volatile_paths@demo': 'times.json' }, files: TRACKED, demo: TRACKED, start });

for (const row of ROWS) {
  test(`run start, unpark and the second repository agree on what is clean: ${row.name}`, () => {
    for (const where of ['first start', 'first start, second repository', 'unpark', 'unpark, second repository']) {
      const first = where.startsWith('first start');
      const repo = where.endsWith('second repository') ? 'demo' : '';
      const s = twoRepos(!first);
      if (!first) {
        s.main.write('src/a.js', source(2));
        s.demo.write('src/d.js', source(2));
        s.park('a');
      }
      const at = repo ? s.demo : s.main;
      row.make(s, repo, at);
      const before = Object.fromEntries(row.files.map((f) => [f, at.read(f)]));
      const args = first ? s.startArgs() : ['unpark', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f'];
      if (row.clean) {
        succeeds(s, args);
        for (const [f, bytes] of Object.entries(before)) assert.strictEqual(at.read(f), bytes, `${where}: ${f}`);
        if (!first) assert.deepStrictEqual([s.main.read('src/a.js'), s.demo.read('src/d.js')], [source(2), source(2)], where);
      } else {
        refused(s, args, row.files.map((f) => new RegExp(`${repo ? 'demo/' : ''}${f.replace(/\./g, '\\.')}`)), where);
      }
    }
  });
}

test('a first start can be made again after a red baseline or a setup stop that left test reports and volatile changes', () => {
  for (const stop of ['red baseline', 'setup']) {
    const s = session({ front: { volatile_paths: 'times.json', ...(stop === 'setup' ? { setup: 'node prepare.js' } : {}) }, files: { 'times.json': '0\n', 'prepare.js': `require('child_process').execSync(${JSON.stringify(`${VERIFY} --full`)}); if (require('fs').existsSync('.ultimate-workflow/broken')) process.exit(3);\n` }, start: false });
    s.control('suite', { writes: { 'report.out': 'report\n', 'times.json': '1\n' }, red: stop === 'red baseline' });
    if (stop === 'setup') s.main.write('.ultimate-workflow/broken', '');
    const first = s.world.cli(s.startArgs());
    assert.strictEqual(first.json.needs, stop === 'setup' ? 'setup' : 'baseline', said(first));
    assert.deepStrictEqual([s.main.read('report.out'), s.main.read('times.json')], ['report\n', '1\n'], 'the attempt left them');
    // The cause goes, and the suite would write the same report again.
    s.control('suite', { writes: { 'report.out': 'report\n', 'times.json': '1\n' } });
    s.main.remove('.ultimate-workflow/broken');
    succeeds(s, s.startArgs());
    assert.deepStrictEqual([s.main.read('report.out'), s.main.read('times.json')], ['report\n', '1\n'], stop);
  }
});

// (guard) The check of the first start is made also when HEAD is already on the run branch.
test('first start checks for a clean tree when HEAD is already on the run branch', () => {
  const s = session({ front: { setup: 'node setup.js' }, start: false });
  s.main.git('switch', '-q', '-c', 'uw/run/f');
  s.main.write('src/stray.js', source(0));
  refused(s, s.startArgs(), /src\/stray\.js/);
  assert.strictEqual(s.setupLog(), '', 'no setup ran');
  assert.ok(!s.main.exists('.ultimate-workflow/baseline.json') && !s.main.exists('.ultimate-workflow/run/f/run.args.json'));

  const t = session({ cards: [card('a', ['src/a.js', 'demo/src/**'])], demo: {}, start: false });
  t.demo.write('src/stray.js', source(0));
  refused(t, t.startArgs(), /demo\/src\/stray\.js/);
  t.demo.remove('src/stray.js');
  t.main.write('PLAN-f.md', `${t.plan()}\n`);
  succeeds(t, t.startArgs());
});

// ---- setup and baseline on a resume ----

test('a resume runs setup before it brings the held work back', () => {
  const s = session({ front: { setup: 'node setup.js' } });
  s.main.write('src/held.js', source(2));
  s.park('a');
  s.main.remove('.ultimate-workflow/setup.log');
  succeeds(s, s.resumeArgs('a'));
  assert.strictEqual(s.setupLog(), 'held absent\n');
  assert.strictEqual(s.main.read('src/held.js'), source(2));
});

test('a resume takes a baseline when none applies, and a red one stops with the held work still held', () => {
  const file = '.ultimate-workflow/baseline.json';
  const stale = [
    ['no record', (s) => s.main.remove(file)],
    ['a record for another command', (s) => s.main.write(file, JSON.stringify({ ...JSON.parse(s.main.read(file)), command: 'node other.js' }))],
  ];
  for (const [label, make] of stale) {
    const s = session();
    s.main.write('src/held.js', source(2));
    s.park('a');
    make(s);
    s.control('suite', { red: true });
    const stop = refused(s, s.resumeArgs('a'), /"needs":"baseline"/, label);
    assert.match(stop.log, /the machine is not ready/, label);
    assert.ok(s.cardOf('a').parked, label);
    s.control('suite', {});
    const done = succeeds(s, s.resumeArgs('a'));
    assert.deepStrictEqual(done.baseline, { taken: true, failures: 0 }, label);
    assert.strictEqual(s.main.read('src/held.js'), source(2), label);
  }
});

// The green list of the first start is accepted as it is. The plan commit of the park moved HEAD, and it still applies.
test('an accepted baseline that applies is not taken again on a resume', () => {
  const s = session();
  s.main.write('src/held.js', source(2));
  s.park('a');
  const record = s.main.read('.ultimate-workflow/baseline.json');
  s.control('suite', { red: true });
  const done = succeeds(s, s.resumeArgs('a'));
  assert.strictEqual(done.baseline.kept, true, JSON.stringify(done));
  assert.strictEqual(s.main.read('.ultimate-workflow/baseline.json'), record);
});

test('a setup that changes files stops every time until the tree is clean', () => {
  for (const before of [false, true]) {
    const s = session({ front: { setup: 'node setup.js' } });
    s.main.write('src/held.js', source(2));
    s.park('a');
    if (before) s.main.write('left.txt', 'left\n');
    s.control('setup', { writes: { 'left.txt': 'left\n' } });
    // This session works in the main checkout, which is not proven to be the run's own folder (rule 7): once the file
    // is there before a call, that call stops on it before anything runs. holds-start.test.js has the run's own folder.
    for (let call = 1; call <= 3; call++) {
      const r = s.world.cli(s.resumeArgs('a'));
      assert.deepStrictEqual([r.json.ok, r.json.needs], [false, before || call > 1 ? 'uncommitted' : 'setup'], `call ${call}, file there before ${before}: ${said(r)}`);
      assert.match(r.json.reason, /left\.txt/, `call ${call}`);
      assert.ok(!s.main.exists('src/held.js') && s.cardOf('a').parked, `call ${call}: the work is still held`);
    }
    s.main.remove('left.txt');
    s.control('setup', {});
    succeeds(s, s.resumeArgs('a'));
    assert.strictEqual(s.main.read('src/held.js'), source(2));
  }
});

test('setup runs only when its recorded hash equals the current one', () => {
  const changes = {
    'a changed command': (text) => text.replace('setup: node setup.js', 'setup: node setup.js --again'),
    'a plan with no setup record': (text) => text.replace(/,"setup":"[0-9a-f]+"/, ''),
    'a plan with no record of its settings': (text) => text.replace(/^confirmed_settings:.*\n/m, ''),
  };
  for (const [label, change] of Object.entries(changes)) {
    for (const resume of [false, true]) {
      const s = session({ front: { setup: 'node setup.js' }, start: resume });
      if (resume) {
        s.main.write('src/held.js', source(2));
        s.park('a');
        s.main.remove('.ultimate-workflow/setup.log');
      }
      const changed = change(s.plan());
      assert.notStrictEqual(changed, s.plan(), label);
      s.main.write('PLAN-f.md', changed);
      refused(s, resume ? s.resumeArgs('a') : s.startArgs(), [/"needs":"confirmation"/, /"missing":"setup"/], `${label}, resume ${resume}`);
      assert.strictEqual(s.setupLog(), '', `${label}: setup did not run`);
    }
  }
  // (guard) An equal record runs it.
  const s = session({ front: { setup: 'node setup.js' } });
  assert.strictEqual(s.setupLog(), 'held absent\n');
});

test('a first start takes a green baseline again when the work has moved since', () => {
  const s = session({ start: false });
  assert.strictEqual(s.world.sh(`${VERIFY} --baseline`).status, 0);
  s.main.write('NOTES.md', 'a note\n');
  s.main.commit('a note');
  assert.deepStrictEqual(succeeds(s, s.startArgs()).baseline, { taken: true, failures: 0 });
});

test('a baseline that cannot be taken on a resume is not answered with an earlier record', () => {
  const s = session();
  const file = '.ultimate-workflow/baseline.json';
  s.main.write(file, JSON.stringify({ ...JSON.parse(s.main.read(file)), command: 'node other.js' }));
  // Another test run holds the lock (this process is alive), so the baseline of the resume cannot be taken.
  s.main.write('.ultimate-workflow/verify.lock', JSON.stringify({ pid: process.pid, at: 'now' }));
  s.world.env.ULTIMATE_WORKFLOW_VERIFY_WAIT_S = '1';
  const r = s.world.cli(['run-start', '--plan', 'PLAN-f.md', '--feature', 'f', '--resume']);
  assert.deepStrictEqual([r.json.ok, r.json.needs], [false, 'baseline'], said(r));
  assert.match(r.json.reason, /another test run/);
});

// ---- the accept and the restore ----

const DECISION = '- declared: keeps the result in a cache file';

test('accept is written only after the held work is back', () => {
  const s = session({ front: { setup: 'node setup.js' }, files: { 'src/shared.js': source('"base"') } });
  s.main.write('src/held.js', source(2));
  s.main.write('src/shared.js', source('"held"'));
  s.park('a', { decision: DECISION });
  const refs = heldRefs(s.main);
  const kept = (label) => {
    assert.strictEqual(s.accepted(), 0, `${label}: an accept line was written`);
    assert.match(s.cardOf('a').decision, /cache file/, label);
    assert.strictEqual(heldRefs(s.main), refs, label);
  };
  const stops = (label, reason) => {
    refused(s, s.resumeArgs('a', true), reason, label);
    kept(label);
  };
  s.control('setup', { fail: true });
  stops('setup', /"needs":"setup"/);
  s.control('setup', {});
  s.main.remove('.ultimate-workflow/baseline.json');
  s.control('suite', { red: true });
  stops('baseline', /"needs":"baseline"/);
  s.control('suite', {});
  s.main.write('stray.txt', 'x\n');
  // With a setup command, the check after it is the one that names the file.
  stops('dirty tree', /stray\.txt/);
  s.main.remove('stray.txt');
  s.main.write('src/shared.js', source('"other"'));
  s.main.commit('another change of the same line');
  stops('conflict', [/"needs":"conflict"/, /src\/shared\.js/]);
  s.main.write('src/shared.js', source('"base"'));
  s.main.commit('the other change is taken back');

  succeeds(s, s.resumeArgs('a', true));
  assert.deepStrictEqual([s.main.read('src/held.js'), s.main.read('src/shared.js')], [source(2), source('"held"')]);
  assert.strictEqual(s.accepted(), 1);
  assert.strictEqual(s.cardOf('a').decision, undefined);
  const again = s.world.cli(s.resumeArgs('a', true));
  assert.strictEqual(again.json.ok, false, said(again));
  assert.strictEqual(s.accepted(), 1, 'a further call adds no second line');
});

test('a restore conflict gives a named result and leaves the tree and the plan as they were', () => {
  const files = { ...TRACKED, 'reports/tracked.md': 'report 0\n', 'src/shared.js': source('"base"') };
  const make = () => session({ cards: [card('a', ['src/**', 'demo/src/**']), card('b', ['other/**'])], front: { volatile_paths: 'times.json, local/**', 'volatile_paths@demo': 'times.json, local/**' }, files, demo: files });
  /** The allowed dirty files of one repository, made by a real verify run. */
  const dirty = (s, repo) => s.testRun({ 'times.json': 'rewritten\n', 'reports/tracked.md': 'report 1\n', 'notes/kept.txt': 'kept\n' }, repo);
  for (const at of ['', 'demo']) {
    const s = make();
    for (const repo of [s.main, s.demo]) {
      repo.write('src/held.js', source(2));
      repo.write('src/shared.js', source('"held"'));
    }
    s.park('a');
    const repo = at ? s.demo : s.main;
    repo.write('src/shared.js', source('"other"'));
    repo.commit('another change of the same line');
    dirty(s, '');
    dirty(s, 'demo');
    const stop = refused(s, s.resumeArgs('a'), [/"needs":"conflict"/, /src\/shared\.js/, /does not apply/], `conflict in ${at || 'main'}`);
    assert.deepStrictEqual(stop.files, [at ? 'demo/src/shared.js' : 'src/shared.js']);
    for (const r of [s.main, s.demo]) {
      assert.deepStrictEqual([r.read('times.json'), r.read('reports/tracked.md'), r.read('notes/kept.txt')], ['rewritten\n', 'report 1\n', 'kept\n']);
      assert.doesNotMatch(r.read('src/shared.js'), /<<<<<<<|>>>>>>>/);
      assert.ok(!r.exists('src/held.js'), 'nothing was brought back in any repository');
    }
    repo.write('src/shared.js', source('"base"'));
    repo.git('add', 'src/shared.js');
    repo.git('commit', '-q', '-m', 'the other change is taken back');
    succeeds(s, s.resumeArgs('a'));
    for (const r of [s.main, s.demo]) assert.deepStrictEqual([r.read('src/held.js'), r.read('src/shared.js'), r.read('times.json'), r.read('reports/tracked.md'), r.read('notes/kept.txt')], [source(2), source('"held"'), 'rewritten\n', 'report 1\n', 'kept\n']);
  }
  // The held branch adds new.txt, and an untracked new.txt with other bytes is there: as a volatile file and as a recorded test file.
  for (const kind of ['volatile', 'recorded']) {
    for (const at of ['', 'demo']) {
      const name = kind === 'volatile' ? 'local/new.txt' : 'notes/new.txt';
      const s = make();
      for (const repo of [s.main, s.demo]) repo.write('src/held.js', source(2));
      const repo = at ? s.demo : s.main;
      // The park takes the new file as work. In the volatile case the plan lists it only after the park.
      repo.write('src/new.txt', 'held\n');
      s.park('a');
      s.main.write('PLAN-f.md', kind === 'volatile' ? s.plan().replace(/^volatile_paths: (.*)$/m, 'volatile_paths: $1, src/new.txt').replace(/^volatile_paths@demo: (.*)$/m, 'volatile_paths@demo: $1, src/new.txt') : s.plan());
      if (kind === 'volatile') repo.write('src/new.txt', 'other bytes\n');
      else s.testRun({ 'src/new.txt': 'other bytes\n' }, at);
      const stop = refused(s, ['unpark', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f'], [/"needs":"conflict"/, /src\/new\.txt/], `${kind} ${name} in ${at || 'main'}`);
      assert.deepStrictEqual(stop.files, [at ? 'demo/src/new.txt' : 'src/new.txt']);
      assert.strictEqual(repo.read('src/new.txt'), 'other bytes\n');
      assert.ok(!s.main.exists('src/held.js') && !s.demo.exists('src/held.js'));
      repo.remove('src/new.txt');
      succeeds(s, ['unpark', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f']);
      assert.deepStrictEqual([repo.read('src/new.txt'), s.main.read('src/held.js'), s.demo.read('src/held.js')], ['held\n', source(2), source(2)]);
    }
  }
});

test('accept uses the recorded branch and never an older one', () => {
  const twice = () => {
    const s = session();
    s.main.write('src/held.js', source('"older"'));
    s.park('a', { decision: DECISION });
    s.main.write('src/held.js', source('"newer"'));
    s.park('a', { decision: DECISION });
    assert.strictEqual(s.cardOf('a').parked.branch, 'uw/parked/f/a-2');
    return s;
  };
  const s = twice();
  succeeds(s, s.resumeArgs('a', true));
  assert.strictEqual(s.main.read('src/held.js'), source('"newer"'));

  const gone = twice();
  gone.main.git('branch', '-D', 'uw/parked/f/a-2');
  refused(gone, gone.resumeArgs('a', true), /uw\/parked\/f\/a-2/);
  assert.ok(!gone.main.exists('src/held.js'));
  assert.strictEqual(gone.accepted(), 0);

  // No recorded branch: the base name is not guessed.
  const none = twice();
  none.main.write('PLAN-f.md', cardsLib.setField(none.plan(), 'a', 'parked', null));
  for (const args of [none.resumeArgs('a', true), ['unpark', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f']]) refused(none, args, /records no parked branch/);
});

test('a resume that builds the pack with no parked.md reads the recorded branch, never an older one', () => {
  const s = session();
  const parkedMd = '.ultimate-workflow/run/f/cards/a/parked.md';
  s.main.write('src/held.js', source('"older"'));
  s.park('a', { reason: 'the reason of the older park' });
  s.main.write('src/held.js', source('"newer"'));
  s.park('a', { reason: 'the reason of the newer park' });
  s.main.remove(parkedMd);
  succeeds(s, s.resumeArgs('a'));
  assert.match(s.main.read(parkedMd), /the reason of the newer park/);
  assert.doesNotMatch(s.main.read(parkedMd), /the reason of the older park/);
  // With no parked.md and no recorded branch, the pack says so. unpark keeps the `parked:` line, so it is taken out here.
  s.main.remove(parkedMd);
  s.main.write('PLAN-f.md', cardsLib.setField(s.plan(), 'a', 'parked', null));
  const r = s.world.cli(['pack', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f', '--resume']);
  assert.strictEqual(r.json.ok, false, said(r));
  assert.match(r.json.reason, /records no parked branch/);
  assert.ok(!s.main.exists(parkedMd));
});

test('a resume tried again after an interrupted run still finds the held branch, and runs the card the plan names', () => {
  for (const mode of ['parked', 'accepted']) {
    const s = session();
    s.main.write('src/held.js', source('"older"'));
    s.park('a', { reason: 'the reason of the older park' });
    s.main.write('src/held.js', source('"held"'));
    s.park('a', mode === 'accepted' ? { decision: DECISION } : {});
    succeeds(s, s.resumeArgs('a', mode === 'accepted'));
    // The run starts the card and dies. The user discards the dirty files; the plan is not one of them.
    succeeds(s, ['card-status', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f', '--status', 'running (resumed)']);
    s.main.remove('src/held.js');
    assert.strictEqual(s.cardOf('a').parked.branch, 'uw/parked/f/a-2', mode);
    // The user may write the card's name in another case. run.js compares it with the plan's name as it is.
    succeeds(s, s.resumeArgs(mode === 'parked' ? 'A' : 'a', mode === 'accepted'));
    assert.strictEqual(s.main.read('src/held.js'), source('"held"'), mode);
    assert.strictEqual(s.resumeJson().card, 'a', mode);
    assert.strictEqual(s.accepted(), mode === 'accepted' ? 1 : 0, mode);
    // A new park replaces the line, and card-commit clears it.
    s.park('a', { reason: 'held a third time' });
    assert.strictEqual(s.cardOf('a').parked.branch, 'uw/parked/f/a-3', mode);
    succeeds(s, s.resumeArgs('a'));
    const full = s.world.sh(`${VERIFY} --full`);
    assert.strictEqual(full.status, 0, said(full));
    succeeds(s, ['card-commit', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f']);
    assert.strictEqual(s.cardOf('a').parked, undefined, mode);
  }
});

test('an older Git stops run start and unpark by the version it needs, and is not reported as a conflict', () => {
  const autopilot = require('../../.cursor-plugin/ultimate-workflow/experts/autopilot.js');
  for (const text of ['git version 2.25.1', 'git version 2.31.8', 'git version 1.9.5']) assert.match(autopilot.oldGitReason(text), /Git 2\.32 or later/, text);
  for (const text of ['git version 2.32.0', 'git version 2.53.0', 'git version 3.0.0', 'git version 2.39.5 (Apple Git-154)', 'git version 2.45.1.windows.1']) assert.strictEqual(autopilot.oldGitReason(text), '', text);

  const s = session();
  s.main.write('src/held.js', source(2));
  s.park('a');
  const before = picture(s);
  const gitVersion = 'git version 2.30.2';
  assert.throws(() => autopilot.unpark(s.main.dir, { plan: 'PLAN-f.md', card: 'a', feature: 'f', gitVersion }), (err) => err.result.needs === 'git-version' && /2\.32/.test(err.message) && /2\.30\.2/.test(err.message));
  for (const resume of [null, { all: true }, { card: 'a', reason: 'r', accept: false }]) {
    const r = autopilot.runStart(s.main.dir, { plan: 'PLAN-f.md', feature: 'f', resume, gitVersion });
    assert.deepStrictEqual([r.ok, r.needs], [false, 'git-version'], JSON.stringify(r));
    assert.match(r.reason, /Git 2\.32 or later/);
  }
  assert.deepStrictEqual(picture(s), before, 'nothing changed');
});

test('a park record that is missing or forged never makes a resume use another branch', () => {
  const make = () => {
    const s = session({ cards: [card('a', ['src/**', 'demo/src/**'])], demo: {} });
    s.main.write('src/held.js', source(2));
    return s;
  };
  const rewrite = (s, change) => {
    const branch = 'uw/parked/f/a';
    const message = s.main.git('log', '-1', '--format=%B', branch);
    const commit = s.main.git('commit-tree', `${branch}^{tree}`, '-p', `${branch}^`, '-m', change(message));
    s.main.git('update-ref', `refs/heads/${branch}`, commit);
  };
  const other = (s) => {
    s.demo.git('switch', '-q', '-c', 'old-try');
    s.demo.write('src/old.js', 'an older try\n');
    s.demo.commit('an older try');
    s.demo.git('switch', '-q', 'uw/run/f');
  };
  // No record at all, and a branch of this name in the second repository that this park did not make.
  const missing = make();
  missing.park('a');
  other(missing);
  missing.demo.git('branch', 'uw/parked/f/a', 'old-try');
  rewrite(missing, (m) => m.split('\n').filter((l) => !/^Parked-/.test(l)).join('\n'));
  refused(missing, ['unpark', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f'], /records no repositories/);

  // The branch of the second repository is not the commit that the park made.
  const moved = make();
  moved.demo.write('src/held.js', source(2));
  moved.park('a');
  other(moved);
  moved.demo.git('branch', '-f', 'uw/parked/f/a', 'old-try');
  for (const args of [['unpark', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f'], moved.resumeArgs('a')]) refused(moved, args, [/demo/, /uw\/parked\/f\/a/]);

  // A record that names the repository and no commit of it.
  const bare = make();
  bare.demo.write('src/held.js', source(2));
  bare.park('a');
  rewrite(bare, (m) => m.split('\n').filter((l) => !/^Parked-commits:/.test(l)).join('\n'));
  refused(bare, ['unpark', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f'], [/demo/, /records no commit/]);
});

test('a recorded parked branch that is not this card\'s held branch is refused', () => {
  const s = session();
  s.main.write('src/b.js', source('"b"'));
  s.park('b');
  // A real park of a card of the same name, moved to the name of another feature.
  s.main.write('src/held.js', source('"another feature"'));
  s.park('a');
  s.main.git('branch', '-m', 'uw/parked/f/a', 'uw/parked/other/a');
  s.main.write('src/held.js', source(2));
  s.park('a', { decision: DECISION });
  s.main.git('tag', 'a-tag', 'uw/parked/f/b');
  const target = path.join(s.world.root, 'PWNED');
  const raw = s.main.git('rev-parse', 'uw/parked/f/b');
  const real = s.plan();
  s.main.remove('.ultimate-workflow/run/f/cards/a/parked.md');
  for (const forged of ['uw/parked/f/b', 'uw/parked/other/a', 'main', 'a-tag', raw, `--output=${target}`]) {
    const text = real.replace(/^( {2}parked: )uw\/parked\/f\/a;/m, `$1${forged};`);
    assert.notStrictEqual(text, real, forged);
    s.main.write('PLAN-f.md', text);
    const name = new RegExp(forged.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'));
    for (const args of [['unpark', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f'], s.resumeArgs('a', true), ['pack', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f', '--resume']]) {
      refused(s, args, name, `${forged}: ${args.join(' ')}`);
    }
    assert.strictEqual(s.accepted(), 0, forged);
    assert.ok(!s.main.exists('.ultimate-workflow/run/f/cards/a/parked.md'), forged);
    assert.deepStrictEqual(fs.readdirSync(s.world.root).concat(fs.readdirSync(s.main.dir)).filter((f) => f.startsWith('PWNED')), [], forged);
  }
  // (guard) The real name is accepted; the form with -2 is covered by "accept uses the recorded branch".
  s.main.write('PLAN-f.md', real);
  succeeds(s, s.resumeArgs('a', true));
});

test('--accept never records a plan setting that the user did not confirm', () => {
  const held = (front = {}) => {
    const s = session({ cards: [card('a', ['src/a.js', 'src/held.js', 'demo/src/**'])], front: { volatile_paths: 'times.json', ...front }, demo: {} });
    s.main.write('src/held.js', source(2));
    s.park('a', { decision: DECISION });
    return s;
  };
  const s = held();
  s.main.write('PLAN-f.md', s.plan().replace('volatile_paths: times.json', 'volatile_paths: times.json, src/**'));
  assert.deepStrictEqual(experts.settingsChanged(s.plan()), ['volatile_paths']);
  succeeds(s, s.resumeArgs('a', true));
  assert.strictEqual(s.accepted(), 1);
  assert.deepStrictEqual(experts.settingsChanged(s.plan()), ['volatile_paths']);
  assert.strictEqual(experts.checkConfirmed(s.plan()).ok, true);

  // A changed run command asks the user, and --accept is no answer to that (rule 8).
  const commands = held();
  commands.main.write('PLAN-f.md', commands.plan().replace('test_command: node suite.js', 'test_command: node suite.js --weaker').replace('test_command@demo: node suite.js', 'test_command@demo: node suite.js --weaker'));
  refused(commands, commands.resumeArgs('a', true), [/"needs":"confirmation"/, /test_command@demo/]);
  assert.deepStrictEqual(experts.settingsChanged(commands.plan()).sort(), ['test_command', 'test_command@demo']);

  for (const change of [(t) => t.replace('setup: node setup.js', 'setup: node setup.js --again'), (t) => t.replace('setup: node setup.js', 'setup: node setup.js\nsetup@demo: node anything.js')]) {
    const t = held({ setup: 'node setup.js' });
    t.main.remove('.ultimate-workflow/setup.log');
    t.main.write('PLAN-f.md', change(t.plan()));
    for (let call = 0; call < 2; call++) refused(t, t.resumeArgs('a', true), [/"needs":"confirmation"/, /"missing":"setup"/]);
    assert.strictEqual(t.setupLog(), '');
  }
  // (guard) With no changed setting, --accept works and the plan stays confirmed.
  const same = held();
  succeeds(same, same.resumeArgs('a', true));
  assert.deepStrictEqual(experts.settingsChanged(same.plan()), []);
  assert.strictEqual(experts.checkConfirmed(same.plan()).ok, true);
});

test('after each kind of stop the same resume command works when the cause is gone', () => {
  const kinds = {
    'setup fails': { reason: /"needs":"setup"/, cause: (s) => s.control('setup', { fail: true }), fix: (s) => s.control('setup', {}) },
    'setup changes files': {
      reason: /"needs":"setup"/,
      cause: (s) => s.control('setup', { writes: { 'left.txt': 'left\n' } }),
      fix: (s) => {
        s.control('setup', {});
        s.main.remove('left.txt');
      },
      changes: true,
    },
    'red baseline': {
      reason: /"needs":"baseline"/,
      cause: (s) => {
        s.main.remove('.ultimate-workflow/baseline.json');
        s.control('suite', { red: true });
      },
      fix: (s) => s.control('suite', {}),
    },
    conflict: {
      reason: /"needs":"conflict"/,
      cause: (s) => {
        s.main.write('src/shared.js', source('"other"'));
        s.main.commit('another change of the same line');
      },
      fix: (s) => {
        s.main.write('src/shared.js', source('"base"'));
        s.main.git('add', 'src/shared.js');
        s.main.git('commit', '-q', '-m', 'taken back');
      },
    },
    'missing identity': {
      reason: /"needs":"identity"/,
      cause: (s) => {
        s.main.git('config', '--unset', 'user.email');
        s.main.git('config', '--unset', 'user.name');
        s.main.git('config', 'user.useConfigOnly', 'true');
        assert.notStrictEqual(s.world.sh('git var GIT_AUTHOR_IDENT').status, 0);
        assert.strictEqual(s.world.sh('git var GIT_AUTHOR_IDENT', { cwd: s.demo.dir }).status, 0);
      },
      fix: (s) => {
        s.main.git('config', 'user.email', 't@localhost');
        s.main.git('config', 'user.name', 't');
      },
    },
  };
  for (const [label, kind] of Object.entries(kinds)) {
    const s = session({ cards: [card('a', ['src/**', 'demo/src/**']), card('b', ['other/**'])], front: kind.front || { setup: 'node setup.js' }, files: { 'src/shared.js': source('"base"') }, demo: {} });
    s.main.write('src/held.js', source(2));
    s.main.write('src/shared.js', source('"held"'));
    s.demo.write('src/held.js', source(2));
    s.park('a');
    const refs = [heldRefs(s.main), heldRefs(s.demo)];
    const args = s.resumeArgs('a');
    kind.cause(s);
    if (kind.changes) {
      const r = s.world.cli(args);
      assert.strictEqual(r.status === 0, false, said(r));
      assert.match(JSON.stringify(r.json), kind.reason, label);
    } else refused(s, args, kind.reason, label);
    assert.deepStrictEqual([heldRefs(s.main), heldRefs(s.demo)], refs, `${label}: through the stop`);
    kind.fix(s);
    succeeds(s, args);
    assert.deepStrictEqual([s.main.read('src/held.js'), s.demo.read('src/held.js'), heldRefs(s.main), heldRefs(s.demo)], [source(2), source(2), ...refs], label);
  }
});

test('a resume that stopped once and then succeeds is equal to one that never stopped', () => {
  for (const mode of ['parked', 'held, accepted', 'held, run again']) {
    const make = () => {
      const s = session({ cards: [card('a', ['src/**', 'demo/src/**', 'test/**']), card('b', ['other/**'])], front: { setup: 'node setup.js' }, demo: {} });
      s.main.write('src/held.js', source(2));
      s.main.write('test/a.test.js', "require('node:test')('a', () => {});\n");
      s.demo.write('src/held.js', source(2));
      s.park('a', mode === 'parked' ? {} : { decision: DECISION });
      return s;
    };
    const accept = mode === 'held, accepted';
    const a = make();
    succeeds(a, a.resumeArgs('a', accept));

    const b = make();
    const parked = b.plan();
    b.control('setup', { fail: true });
    refused(b, b.resumeArgs('a', accept), /"needs":"setup"/, `${mode}: setup`);
    assert.strictEqual(b.plan(), parked);
    b.control('setup', {});
    b.demo.remove('.ultimate-workflow/baseline.json');
    b.control('suite', { red: true }, 'demo');
    refused(b, b.resumeArgs('a', accept), [/"needs":"baseline"/, /"repo":"demo"/], `${mode}: baseline of demo`);
    assert.strictEqual(b.plan(), parked);
    b.control('suite', {}, 'demo');
    succeeds(b, b.resumeArgs('a', accept));

    assert.deepStrictEqual(b.resumeJson(), a.resumeJson(), mode);
    const lines = (s) => cardsLib.parseCards(s.plan());
    assert.deepStrictEqual(lines(b), lines(a), mode);
    for (const repo of ['main', 'demo']) {
      const tree = (s) => Object.fromEntries(['src/a.js', 'src/held.js', 'src/d.js', 'test/a.test.js'].map((f) => [f, s[repo].exists(f) ? s[repo].read(f) : null]));
      assert.deepStrictEqual(tree(b), tree(a), `${mode}: ${repo}`);
    }
    assert.strictEqual(a.main.exists('src/held.js'), mode !== 'held, run again', mode);
    assert.strictEqual(a.demo.exists('src/held.js'), mode !== 'held, run again', mode);
  }
});

// ---- the run after a stop ----

const testOf = (name) => `const test = require('node:test');\nconst assert = require('node:assert');\ntest('${name} is 2', () => assert.strictEqual(require('../src/${name}.js'), 2));\n`;
const work = (name, extra = {}) => ({ tests: { [`test/${name}.test.js`]: testOf(name) }, code: { [`src/${name}.js`]: source(2), ...extra } });
// A full run (no file named) fails while the marker of the machine is there.
const MACHINE_SUITE = [
  "const fs = require('fs');",
  "const { spawnSync } = require('child_process');",
  "if (process.argv.length === 2 && fs.existsSync('.ultimate-workflow/machine-down')) { console.log('not ok 1 - the service is down'); process.exit(1); }",
  "const files = process.argv.slice(2).filter((f) => f.endsWith('.test.js'));",
  "process.exit(files.length ? spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' }).status : 0);",
  '',
].join('\n');

function finishRun(world, result) {
  world.main.write('.ultimate-workflow/run/output.json', JSON.stringify({ result }));
  const r = world.cli(['run-finish', '--output', '.ultimate-workflow/run/output.json', '--plan', world.planFile]);
  assert.ok(r.json && r.json.ok === true, said(r));
  return world.main.read(r.json.report);
}

test('a resume after a stop that came after the cards still runs the full suite', async () => {
  // A finding the run fixes and that does not block (rule 30): with a blocking one open the resume reviews again.
  const finding = { file: 'src/a.js', line: 1, what: 'the value is wrong', howItFails: 'it returns the wrong number', confidence: 'medium', severity: 'high' };
  for (const at of ['the full suite', 'a review fix', 'a review that did not finish']) {
    const s = session({ cards: [card('a'), card('b')], front: { test_related_command: 'node suite.js {tests}' }, files: { 'suite.js': MACHINE_SUITE }, start: false });
    const { world, main } = s;
    let lensDown = at === 'a review that did not finish';
    const models = h.standardModels({
      cards: { a: work('a'), b: work('b') },
      findings: at === 'a review fix' ? { correctness: [finding] } : {},
      fix: at === 'a review fix' ? (agent) => agent.edit({ 'src/a.js': `// fixed\n${source(2)}` }) : null,
      override: (agent) => {
        if (agent.label === 'review-fix:1') {
          agent.edit({ 'src/a.js': `// half a fix\n${source(2)}` });
          return { green: false, filesChanged: ['src/a.js'], summary: 'needs a decision', decisions: [{ what: 'adds a cache service', why: 'speed', major: true }] };
        }
        if (/:diagnose$/.test(agent.label) && /^full-suite/.test(agent.label)) return { cause: 'the service of the machine is down', signature: 'service-down', suggestedFix: 'start it', confidence: 'high', kind: 'env' };
        // The one repair of the environment (rule 14): this service cannot be started from the folder of the run.
        if (/^full-suite:fix-\d+$/.test(agent.label)) return { green: false, filesChanged: [], failureOutput: 'the service cannot be started', summary: 'cannot repair' };
        if (lensDown && /^review:correctness/.test(agent.label)) return null;
        return undefined;
      },
    });
    s.started = world.start();
    if (at === 'the full suite') main.write('.ultimate-workflow/machine-down', '');
    // A fix that needs a decision stops the run only when it cannot be set aside: this ref blocks its side branch.
    if (at === 'a review fix') main.git('branch', 'uw/held', 'HEAD');
    const first = await world.run(s.started, models);
    assert.deepStrictEqual(first.result.counts, { committed: 2 }, first.result.summary);
    if (at === 'the full suite') assert.match(first.result.summary, /FULL SUITE NOT GREEN/);
    if (at === 'a review fix') {
      assert.ok(first.result.stopped, first.result.summary);
      assert.strictEqual(first.result.reviewed.open, 1, first.result.reviewedText);
      main.git('checkout', '-q', 'HEAD', '--', 'src/a.js');
    }
    if (at === 'a review that did not finish') assert.match(first.result.reviewedText, /^NOT REVIEWED/);
    finishRun(world, first.result);
    main.remove('.ultimate-workflow/machine-down');
    lensDown = false;
    const cardCommits = () => main.git('log', '--format=%H', '--grep', '^card ').split('\n').length;
    const commits = cardCommits();
    const second = await world.run(world.start({ resume: true }), models);
    assert.strictEqual(cardCommits(), commits, `${at}: no new card is committed`);
    // The review that did not finish stopped nothing: the full run of the first session passed, and none is owed.
    if (at !== 'a review that did not finish') assert.match(second.result.fullSuite.text, /^Full suite: passed/, `${at}: ${second.result.summary}`);
    if (at !== 'a review that did not finish') {
      const proof = world.cli(['full-record']);
      assert.deepStrictEqual({ current: proof.json.current, passed: proof.json.passed }, { current: true, passed: true }, `${at}: ${proof.stdout}`);
    }
    if (at === 'a review fix') assert.strictEqual(second.result.reviewed && second.result.reviewed.open, 1, second.result.reviewedText);
    if (at === 'a review that did not finish') assert.match(second.result.reviewedText, /^Reviewed by the experts/, second.result.reviewedText);
    // A resume after a run that ended well does not make the full run again.
    if (at === 'the full suite') {
      finishRun(world, second.result);
      const third = await world.run(world.start({ resume: true }), models);
      assert.deepStrictEqual(third.labels().filter((l) => /^full-suite/.test(l)), [], third.result.summary);
    }
  }
});

test('drop-card keeps the held branch, records the drop and blocks every card that depends on it', async () => {
  const s = session({
    cards: [card('a', ['src/a.js', 'test/a.test.js', 'demo/src/**']), card('b', ['src/b.js', 'test/b.test.js'], { depends: ['a'] }), card('c', ['src/c.js', 'test/c.test.js'], { depends: ['b'] }), card('d')],
    front: { test_related_command: 'node suite.js {tests}' },
    files: { 'suite.js': MACHINE_SUITE },
    demo: { 'suite.js': SUITE },
  });
  const { world, main, demo } = s;
  main.write('src/a.js', source(2));
  demo.write('src/new.js', source(2));
  s.park('a', { decision: DECISION });
  const refs = [heldRefs(main), heldRefs(demo)];
  const dropArgs = (name) => ['drop-card', '--plan', 'PLAN-f.md', '--card', name, '--feature', 'f'];
  const dropped = succeeds(s, dropArgs('a'));
  assert.deepStrictEqual([heldRefs(main), heldRefs(demo)], refs);
  assert.deepStrictEqual(dropped.blocked, ['b', 'c']);
  const record = () => JSON.parse(main.read('.ultimate-workflow/run/f/dropped.json'));
  assert.deepStrictEqual(record().map((e) => ({ card: e.card, branches: e.branches, files: e.files })), [{ card: 'a', branches: ['uw/parked/f/a', 'demo/uw/parked/f/a'], files: ['src/a.js', 'demo/src/new.js'] }]);
  assert.match(s.cardOf('a').status, /^dropped; .*uw\/parked\/f\/a.*demo\/src\/new\.js/);
  assert.deepStrictEqual([s.cardOf('b').status, s.cardOf('c').status, s.cardOf('d').status], ['blocked by a', 'blocked by b', 'pending']);
  assert.deepStrictEqual([s.cardOf('a').parked, s.cardOf('a').decision], [undefined, undefined]);
  assert.match(main.git('log', '-1', '--format=%s'), /card a dropped/);
  assert.strictEqual(experts.checkConfirmed(s.plan()).ok, true, 'a drop is not a change of the confirmed plan');

  const plan = s.plan();
  succeeds(s, dropArgs('a'));
  assert.strictEqual(record().length, 1);
  assert.strictEqual(s.plan(), plan);
  refused(s, dropArgs('zz'), /zz/);

  const done = await world.run(world.start({ resume: true }), h.standardModels({ cards: { d: work('d') } }));
  const status = Object.fromEntries(done.result.cards.map((c) => [c.card, c.status]));
  assert.deepStrictEqual(status, { a: 'dropped', b: 'blocked', c: 'blocked', d: 'committed' }, done.result.summary);
  for (const c of done.result.cards.filter((x) => x.card !== 'd')) assert.match(c.reason, /dropped/, c.card);
  assert.strictEqual(done.result.review.ran, true, done.result.summary);
  assert.match(done.result.fullSuite.text, /^Full suite: passed/, done.result.summary);
  assert.strictEqual(done.result.harvest.ran, true, done.result.summary);
  const report = finishRun(world, done.result);
  // A card blocked by a dropped one is nothing to settle: no command to resume it.
  assert.doesNotMatch(report, /## Needs you/);
  assert.match(report, /\| a \| card a \| dropped \|/);
  for (const name of ['b', 'c']) assert.match(report, new RegExp(`\\| ${name} \\| card ${name} \\| blocked \\|.*dropped`));

  for (const accept of [false, true]) refused(s, s.resumeArgs('a', accept), [/card a/, /dropped/]);
  refused(s, s.resumeArgs('b'), [/card b/, /dropped/]);
  const again = await world.run(world.start({ resume: true }), h.standardModels());
  assert.deepStrictEqual(again.labels().filter((l) => /^[abc]:/.test(l)), []);
  refused(s, dropArgs('d'), [/card d/, /committed/]);
  // Nothing is left for a resume to do: the dropped card and the cards behind it are not open work.
  const target = world.cli(['resume-target']);
  assert.strictEqual(target.json.ok, false, said(target));
  assert.strictEqual(target.json.needs, 'folder', said(target));
});

test('a fix of the full run on a resume that builds no card is committed on a committed card, also with a file outside the card paths', async () => {
  for (const file of ['lib/outside.js', 'src/a.js']) {
    const s = session({ cards: [card('a'), card('b')], front: { test_related_command: 'node suite.js {tests}' }, files: { 'suite.js': MACHINE_SUITE, 'lib/outside.js': source(1) }, start: false });
    const { world, main } = s;
    let kind = 'env';
    const models = h.standardModels({
      cards: { a: work('a'), b: work('b') },
      fix: (agent) => {
        main.remove('.ultimate-workflow/machine-down');
        return agent.edit({ [file]: `// fixed\n${source(2)}` });
      },
      override: (agent) => {
        if (/^full-suite.*:diagnose$/.test(agent.label)) return { cause: 'the full run fails', signature: 'full', suggestedFix: 'fix it', confidence: 'high', kind };
        return kind === 'env' && /^full-suite:fix-\d+$/.test(agent.label) ? { green: false, filesChanged: [], failureOutput: 'the service cannot be started', summary: 'cannot repair' } : undefined;
      },
    });
    s.started = world.start();
    main.write('.ultimate-workflow/machine-down', '');
    const first = await world.run(s.started, models);
    finishRun(world, first.result);
    kind = 'fix';
    const second = await world.run(world.start({ resume: true }), models);
    const subject = main.git('log', '-1', '--format=%s');
    assert.match(second.result.fullSuite.text, /^Full suite: passed after 1 fix round/, second.result.summary);
    assert.strictEqual(subject, 'fix on card b: card b', 'the fix is committed on a card of the earlier session');
    assert.deepStrictEqual(main.filesOf('HEAD').filter((f) => !f.startsWith('PLAN-')), [file]);
    // Rule 25: only the file outside the branch and the cards is an extra one.
    const listed = finishRun(world, second.result).split('\n').filter((l) => /extra file/i.test(l));
    assert.strictEqual(listed.some((l) => l.includes('lib/outside.js')), file === 'lib/outside.js', listed.join('\n'));
  }
});

// ---- commit-plan ----

test('commit-plan commits only the plan file and keeps all other changes', () => {
  const s = session({ start: false });
  const { main } = s;
  main.write('src/a.js', source('"staged"'));
  main.git('add', 'src/a.js');
  main.write('src/a.js', source('"unstaged"'));
  main.write('src/b.js', source('"unstaged"'));
  main.write('untracked.txt', 'u\n');
  main.write('PLAN-f.md', `${s.plan()}\n## Notes\n\none more line\n`);
  s.world.confirm();
  const before = { staged: main.git('diff', '--cached', '--', 'src'), unstaged: main.git('diff', '--', 'src') };
  const head = main.head();
  const done = succeeds(s, ['commit-plan', '--plan', 'PLAN-f.md']);
  assert.strictEqual(done.committed, true, JSON.stringify(done));
  assert.strictEqual(main.git('rev-parse', 'HEAD~1'), head);
  assert.deepStrictEqual(main.filesOf('HEAD'), ['PLAN-f.md']);
  assert.strictEqual(main.show('HEAD', 'PLAN-f.md'), s.plan());
  assert.deepStrictEqual({ staged: main.git('diff', '--cached', '--', 'src'), unstaged: main.git('diff', '--', 'src') }, before);
  assert.deepStrictEqual([main.read('src/a.js'), main.read('untracked.txt')], [source('"unstaged"'), 'u\n']);
  assert.deepStrictEqual(main.status().map((l) => l.trim()).sort(), ['?? untracked.txt', 'M src/b.js', 'MM src/a.js']);
  // Nothing to commit says so.
  assert.strictEqual(succeeds(s, ['commit-plan', '--plan', 'PLAN-f.md']).committed, false);
});

test('commit-plan goes through the commit check and a refusal commits nothing', () => {
  const s = session({ start: false });
  s.main.write('PLAN-f.md', s.plan().replace('plan_confirmed: true', 'plan_confirmed: false'));
  s.main.write('untracked.txt', 'u\n');
  refused(s, ['commit-plan', '--plan', 'PLAN-f.md'], [/Confirmation: the plan is not confirmed/, /"gate":"confirmation"/]);
  s.main.write('PLAN-f.md', `${s.plan().replace('plan_confirmed: false', 'plan_confirmed: true')}\n`);
  succeeds(s, ['commit-plan', '--plan', 'PLAN-f.md']);
  assert.deepStrictEqual(s.main.filesOf('HEAD'), ['PLAN-f.md']);
});

test('commit-plan commits nothing but a real plan file', () => {
  const s = session({ start: false });
  const { main, world } = s;
  main.write('PLAN-other.md', s.plan());
  main.write('secrets.env', 'KEY=1\n');
  main.write('src/a.js', source('"changed"'));
  main.write('src/b.js', source('"staged"'));
  main.git('add', 'src/b.js');
  main.write('PLAN-folder.md/inside.txt', 'x\n');
  fs.symlinkSync('secrets.env', path.join(main.dir, 'PLAN-link.md'));
  const outside = path.join(world.root, 'PLAN-outside.md');
  fs.writeFileSync(outside, s.plan());
  fs.symlinkSync(outside, path.join(main.dir, 'PLAN-away.md'));
  for (const arg of ['.', ':/', '*', 'PLAN-*.md', 'secrets.env', 'src/a.js', 'PLAN-folder.md', 'PLAN-link.md', 'PLAN-away.md', outside, '../PLAN-outside.md', ':(glob)PLAN-f.md']) {
    const quoted = JSON.stringify(arg).slice(1, -1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    refused(s, ['commit-plan', '--plan', arg], new RegExp(quoted), arg);
  }
});

// ---- the answer of the user ----

const ANSWER = 'MARK use port 8080';
const A_TEST = "const test = require('node:test');\nconst assert = require('node:assert');\ntest('a is 2', () => assert.strictEqual(require('../src/a.js'), 2));\n";
const CARRIED = ['CARRIED-ONE keep the log line', 'CARRIED-TWO name the port'];

/**
 * A started run whose card a holds two carried items and is parked with its failing test, then resumed. `decision` holds
 * it for that decision; `oldStop` is the park reason file that the run writes for a parked card. Returns the first prompt
 * that a model role of card a read in the resumed session, and the plan's count of accepted decisions.
 */
async function resumedPrompt({ decision = '', oldStop = '', accept = false, answer = ANSWER }) {
  const world = h.createWorld({ files: { 'src/a.js': source(1), 'test/base.test.js': "const test = require('node:test');\ntest('base', () => {});\n" } });
  const text = h.planText({ front: { test_command: 'node --test', test_related_command: 'node --test {tests}' }, cards: [{ name: 'a', paths: ['src/a.js', 'test/a.test.js'] }] });
  world.main.write(world.planFile, cardsLib.setField(text, 'a', 'carried', CARRIED.join('; ')));
  world.confirm();
  world.main.commit('the confirmed plan');
  world.start();
  world.main.write('test/a.test.js', A_TEST);
  const parked = world.cli(['park', '--plan', world.planFile, '--card', 'a', '--feature', 'f', '--reason', decision ? `needs a decision the plan does not state: ${decision}` : oldStop, ...(decision ? ['--needs-decision'] : [])]);
  assert.ok(parked.json && parked.json.ok === true, said(parked));
  if (oldStop) world.main.write('.ultimate-workflow/run/f/cards/a/park-reason.txt', oldStop);
  const started = world.start({ resumeCard: 'a', accept, flags: answer ? ['--resume-reason', answer] : [] });
  const given = JSON.parse(world.main.read('.ultimate-workflow/run/f/run.args.json')).resume;
  const done = await world.run(started, h.standardModels({ cards: { a: { tests: { 'test/a.test.js': A_TEST }, code: { 'src/a.js': source(2) } } } }));
  const first = done.calls.find((c) => String(c.label).startsWith('a:') && !(c.schema && c.schema.required && c.schema.required[0] === 'outputs'));
  assert.ok(first, `no model role of card a ran: ${done.labels().join(', ')}`);
  return { prompt: first.prompt, given, accepted: (world.main.read(world.planFile).match(/^- Accepted during the run for card /gm) || []).length };
}

function answerComesFirst(prompt, after, label) {
  const at = prompt.indexOf(ANSWER);
  assert.ok(at !== -1, `${label}: the prompt does not hold the answer of the user:\n${prompt}`);
  for (const part of ['Read its context pack', ...after, ...CARRIED]) {
    assert.ok(prompt.includes(part), `${label}: the prompt does not hold "${part}":\n${prompt}`);
    assert.ok(at < prompt.indexOf(part), `${label}: the answer does not stand before "${part}":\n${prompt}`);
  }
}

test('the answer of the user is the first line of the resumed card', async () => {
  const oldStop = 'OLDSTOP the build stopped on a red test';
  const decision = 'DECIDE add a cache';

  const parked = await resumedPrompt({ oldStop });
  answerComesFirst(parked.prompt, [oldStop], 'a parked card');
  assert.strictEqual(parked.accepted, 0, 'a parked card');

  const refusedDecision = await resumedPrompt({ decision });
  answerComesFirst(refusedDecision.prompt, [decision], 'a held card with no --accept');
  assert.strictEqual(refusedDecision.accepted, 0, 'a held card with no --accept');

  const acceptedDecision = await resumedPrompt({ decision, accept: true });
  answerComesFirst(acceptedDecision.prompt, [decision], 'a held card with --accept');
  assert.strictEqual(acceptedDecision.accepted, 1, 'a held card with --accept');
});

test('a resume without a reason carries no answer', async () => {
  const { prompt, given } = await resumedPrompt({ oldStop: 'OLDSTOP the build stopped on a red test', answer: '' });
  assert.strictEqual(given.card, 'a');
  // No words that the user did not give travel to the run as the reason of the resume.
  assert.ok(!given.reason, `the run is given a reason that the user did not give: ${given.reason}`);
  assert.ok(prompt.includes('Read its context pack'), prompt);
  assert.doesNotMatch(prompt, /resumed by the user/i);
  assert.doesNotMatch(prompt, /answer of the user|the user's answer|the user answered/i);
});
