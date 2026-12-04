'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
// Every temporary directory this file creates is removed when it exits (node --test runs each
// file in its own process); without this, each run left hundreds behind in the system temp folder.
{
  const made = [];
  const mkdtemp = fs.mkdtempSync;
  fs.mkdtempSync = (...args) => {
    const dir = mkdtemp(...args);
    made.push(dir);
    return dir;
  };
  process.on('exit', () => {
    for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
  });
}
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const CLI = path.join(PLUGIN, 'experts', 'experts.js');
const ex = require(CLI);
const gates = require(path.join(PLUGIN, 'hooks', 'lib', 'gates.js'));

// ---- helpers -------------------------------------------------------------

const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), `uw-${prefix}-`));
const write = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

function git(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}

/** A repository with one commit, a plan file and a source file. */
const stampedPlan = (text) => { const x = require('../../.cursor-plugin/ultimate-workflow/experts/experts.js'); return x.setFrontLine(text, 'confirmed_hash', x.confirmHash(text)); };
function repo() {
  const dir = tmp('repo');
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 't');
  write(path.join(dir, 'src', 'a.js'), 'exports.v = 1;\n');
  write(path.join(dir, 'README.md'), '# x\n');
  write(path.join(dir, 'PLAN-x.md'), stampedPlan('---\nplan_confirmed: true\ntests_confirmed: true\ntest_command: node --test x\n---\nbody\n'));
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  return dir;
}

/** A plugin root holding only agents/, so discovery can be exercised in isolation. */
function pluginWith(files) {
  const root = tmp('plugin');
  for (const [name, text] of Object.entries(files)) write(path.join(root, 'agents', name), text);
  return root;
}

const agentText = (name, extra = {}) => {
  const fm = { name: `uw-expert-${name}`, description: `${name} expert. Applies when the work touches ${name}.`, stages: '[plan, review]', 'review-when': 'always', tools: 'Read, Grep, Glob', ...extra };
  const lines = Object.entries(fm).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}: ${v}`);
  return `---\n${lines.join('\n')}\n---\n\n# ${name}\n`;
};

// These tests are about the experts check (G6): a passing full run is recorded before a `check` so G7 holds.
const cli = (cwd, args, input) => {
  if (args[0] === 'check') require(path.join(PLUGIN, 'hooks', 'verify.js')).recordFull(cwd, { passed: true, command: 'node --test x' });
  return spawnSync(process.execPath, [CLI, ...args], { cwd, input, encoding: 'utf8' });
};

// ---- discovery -----------------------------------------------------------

test('the plugin discovers the security expert from its agent file, with name, agent, description and stages', () => {
  const { experts, problems } = ex.list(PLUGIN);
  assert.deepStrictEqual(problems, []);
  const sec = experts.find((e) => e.name === 'security');
  assert.strictEqual(sec.agent, 'uw-expert-security');
  assert.deepStrictEqual(sec.stages, ['plan', 'review']);
  assert.match(sec.description, /^Security expert[^\n]*Applies when/);
});

test('list: `applies` is joined to the short description for selection, and an expert with no `applies` keeps its description as it is', () => {
  const root = pluginWith({ 'uw-expert-a.md': agentText('a', { description: 'A short line.', applies: 'Applies when a changes. Not for: b.' }), 'uw-expert-b.md': agentText('b') });
  const found = ex.list(root).experts;
  assert.strictEqual(found.find((e) => e.name === 'a').description, 'A short line. Applies when a changes. Not for: b.');
  assert.strictEqual(found.find((e) => e.name === 'b').description, 'b expert. Applies when the work touches b.');
});

test('the shipped experts have a one-line description for the host and their selection text in `applies`', () => {
  const dir = path.join(PLUGIN, 'agents');
  const files = fs.readdirSync(dir).filter((f) => /^uw-expert-.*\.md$/.test(f));
  assert.strictEqual(files.length, 9);
  for (const f of files) {
    const head = fs.readFileSync(path.join(dir, f), 'utf8').split(/\r?\n---/)[0];
    const description = /^description: (.*)$/m.exec(head)[1];
    assert.ok(description.length <= 110 && !/Applies when/.test(description), `${f}: ${description.length} characters`);
    assert.match(head, /^applies: Applies when /m, f);
  }
});

test('dropping an agent file into the folder is the whole of adding an expert', () => {
  const root = pluginWith({ 'uw-expert-security.md': agentText('security') });
  assert.deepStrictEqual(ex.list(root).experts.map((e) => e.name), ['security']);
  write(path.join(root, 'agents', 'uw-expert-devops.md'), agentText('devops'));
  const after = ex.list(root).experts;
  assert.deepStrictEqual(after.map((e) => e.name), ['devops', 'security'], 'sorted, no other file edited');
  assert.strictEqual(after[0].agent, 'uw-expert-devops');
});

test('files that are not experts are not experts', () => {
  const root = pluginWith({
    'uw-reviewer.md': agentText('reviewer', { name: 'uw-reviewer' }),
    'uw-expert-.md': agentText('x'),
    'uw-expert-Bad.md': agentText('Bad'),
    'notes.txt': 'x',
    'uw-expert-ok.md': agentText('ok'),
  });
  assert.deepStrictEqual(ex.list(root).experts.map((e) => e.name), ['ok']);
});

test('a malformed expert is reported and left out, never guessed at', () => {
  const root = pluginWith({
    'uw-expert-a.md': agentText('a', { name: 'uw-expert-wrong' }),
    'uw-expert-b.md': agentText('b', { description: '' }),
    'uw-expert-c.md': agentText('c', { stages: '[plan, ship]' }),
    'uw-expert-d.md': agentText('d', { stages: '[]' }),
    'uw-expert-e.md': 'no frontmatter at all',
    'uw-expert-f.md': agentText('f', { 'review-when': undefined }),
    'uw-expert-g.md': agentText('g', { 'review-when': 'added: [unclosed' }),
    'uw-expert-h.md': agentText('h', { stages: '[plan]' }),
    'uw-expert-good.md': agentText('good'),
  });
  const { experts, problems } = ex.list(root);
  assert.deepStrictEqual(experts.map((e) => e.name), ['good']);
  assert.strictEqual(problems.length, 8, problems.join(' | '));
  assert.ok(problems.some((p) => /uw-expert-f\.md/.test(p) && /review-when is required/.test(p)));
  assert.ok(problems.some((p) => /uw-expert-g\.md/.test(p) && /review-when: /.test(p)));
  assert.ok(problems.some((p) => /uw-expert-h\.md/.test(p) && /only with it/.test(p)));
  assert.ok(problems.some((p) => /uw-expert-a\.md/.test(p) && /expected "uw-expert-a"/.test(p)));
  assert.ok(problems.some((p) => /uw-expert-b\.md/.test(p) && /description/.test(p)));
  assert.ok(problems.some((p) => /uw-expert-c\.md/.test(p) && /stages/.test(p)));
});

test('stages default to review when none is declared, which keeps a plain reviewer expert valid', () => {
  const root = pluginWith({ 'uw-expert-old.md': agentText('old', { stages: undefined }) });
  assert.deepStrictEqual(ex.list(root).experts[0].stages, ['review']);
});

test('an unreadable plugin root is a problem, not a crash', () => {
  const r = ex.list(path.join(tmp('none'), 'missing'));
  assert.deepStrictEqual(r.experts, []);
  assert.strictEqual(r.problems.length, 1);
});

// ---- the working tree --------------------------------------------------------

test('the fingerprint is stable, and changes when a tracked file, a new file or a deletion changes the tree', () => {
  const dir = repo();
  const clean = ex.fingerprint(dir);
  assert.strictEqual(ex.fingerprint(dir), clean, 'stable');
  assert.deepStrictEqual(ex.workingChanges(dir).files, []);

  write(path.join(dir, 'src', 'a.js'), 'exports.v = 2;\n');
  const edited = ex.fingerprint(dir);
  assert.notStrictEqual(edited, clean);

  write(path.join(dir, 'src', 'new.js'), 'x\n');
  const withNew = ex.fingerprint(dir);
  assert.notStrictEqual(withNew, edited, 'an untracked file counts');
  assert.deepStrictEqual(ex.workingChanges(dir).files.sort(), ['src/a.js', 'src/new.js']);

  write(path.join(dir, 'src', 'new.js'), 'y\n');
  assert.notStrictEqual(ex.fingerprint(dir), withNew, 'an edit to an untracked file counts');

  fs.rmSync(path.join(dir, 'README.md'));
  assert.ok(ex.workingChanges(dir).files.includes('README.md'), 'a deletion counts');
});

test('evidence and the plan file are outside the fingerprint, or recording evidence would make it stale', () => {
  const dir = repo();
  write(path.join(dir, 'src', 'a.js'), 'exports.v = 2;\n');
  const before = ex.fingerprint(dir);
  write(path.join(dir, '.ultimate-workflow', 'experts', 'review', 'security.json'), '{}');
  write(path.join(dir, '.ultimate-workflow', 'review.diff'), 'x');
  fs.appendFileSync(path.join(dir, 'PLAN-x.md'), 'more\n');
  write(path.join(dir, 'PLAN-y.md'), 'a new plan\n');
  assert.strictEqual(ex.fingerprint(dir), before);
  assert.deepStrictEqual(ex.workingChanges(dir).files, ['src/a.js']);
});

test('a plan kept in a subfolder is outside the fingerprint too', () => {
  // The run writes to its plan, wherever the plan is kept.
  const dir = repo();
  write(path.join(dir, 'internal', 'plans', 'PLAN-y.md'), '---\nplan_confirmed: true\n---\nbody\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'plan in a subfolder');
  write(path.join(dir, 'src', 'a.js'), 'exports.v = 2;\n');
  const before = ex.fingerprint(dir);
  write(path.join(dir, 'internal', 'plans', 'PLAN-y.md'), '---\nplan_confirmed: true\ntests_confirmed: true\n---\nbody\n');
  write(path.join(dir, 'docs', 'deep', 'PLAN-new.md'), 'an untracked plan\n');
  assert.strictEqual(ex.fingerprint(dir), before);
  assert.deepStrictEqual(ex.workingChanges(dir).files, ['src/a.js']);
});

test('a repository with no commit yet still fingerprints', () => {
  const dir = tmp('fresh');
  git(dir, 'init', '-q', '-b', 'main');
  write(path.join(dir, 'a.js'), 'x\n');
  const f1 = ex.fingerprint(dir);
  write(path.join(dir, 'a.js'), 'y\n');
  assert.notStrictEqual(ex.fingerprint(dir), f1);
});

test('prepare saves the diff the experts will read, records what it fingerprinted, and lists the experts', () => {
  const dir = repo();
  write(path.join(dir, 'src', 'a.js'), 'exports.v = 2;\n');
  const p = ex.prepare(dir, 'working', PLUGIN);
  assert.strictEqual(p.diffFile, path.join(dir, '.ultimate-workflow', 'review.diff'));
  assert.match(fs.readFileSync(p.diffFile, 'utf8'), /\+exports\.v = 2;/);
  assert.strictEqual(p.hash, ex.fingerprint(dir));
  assert.deepStrictEqual(p.files, ['src/a.js']);
  assert.ok(p.available.some((e) => e.name === 'security'));
  assert.deepStrictEqual(p.experts, ['developer', 'security'], 'chosen from the changed file, plus security for a final review');
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, '.ultimate-workflow', 'experts', 'prepared.json'), 'utf8')).hash, p.hash);
});

// 4.0.2 capped review at two skills per expert; removed 2026-11-07, by decision: an expert gets
// every review skill whose selector matches, and nothing is left out.
test('prepare gives each expert every matching review skill, with none left out', () => {
  const dir = repo();
  write(path.join(dir, 'web', 'Panel.tsx'), [
    'export function Panel() {',
    '  return <button className="ml-4 fixed transition-opacity" dir="rtl" style={{ color: "rgba(0,0,0,.5)" }} onPointerDown={go}>x</button>;',
    '}',
    '',
  ].join('\n'));
  write(path.join(dir, 'web', 'panel.css'), '.p { color: red; transition: opacity 1s; height: 100vh; }\n');
  const p = ex.prepare(dir, 'working', PLUGIN);
  const fe = p.skills.frontend;
  const got = fe.skills.map((s) => s.name);
  assert.deepStrictEqual(got.slice(0, 2), ['semantics-and-aria', 'visual-accessibility'], 'still in skills.md order');
  assert.ok(got.includes('ui-on-real-data') && got.includes('motion'), got.join(','));
  assert.equal('dropped' in fe, false);
  assert.ok(!(p.skillProblems || []).some((x) => /left out/.test(x)), JSON.stringify(p.skillProblems));
  for (const [name, v] of Object.entries(p.skills)) if (name !== '_protocol') assert.equal('dropped' in v, false, name);
});

test('prepare with a git range saves that range, while the fingerprint stays the working tree', () => {
  const dir = repo();
  git(dir, 'checkout', '-q', '-b', 'feature');
  write(path.join(dir, 'src', 'b.js'), 'b\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'feature');
  const p = ex.prepare(dir, 'main..HEAD', PLUGIN);
  assert.match(fs.readFileSync(p.diffFile, 'utf8'), /b\.js/);
  assert.deepStrictEqual(p.files, ['src/b.js'], 'the files of the saved range, not of the working tree (fault 20)');
});

// ---- recording evidence --------------------------------------------------------

const reviewResult = (over = {}) => ({
  ok: true,
  expertLane: { stage: 'review', available: ['developer', 'security'], selected: ['developer', 'security'], ran: ['developer', 'security'], failed: [], ...over },
});

test('record refuses a result that is not ok, has no lane for the stage, or was skipped', () => {
  const dir = repo();
  ex.prepare(dir, 'working', PLUGIN);
  const opts = { pluginRoot: PLUGIN };
  assert.throws(() => ex.record(dir, 'review', { ok: false, error: 'x' }, opts), /not ok/);
  assert.throws(() => ex.record(dir, 'review', { ok: true }, opts), /no expertLane/);
  assert.throws(() => ex.record(dir, 'plan', reviewResult(), opts), /no expertLane for stage "plan"/);
  assert.throws(() => ex.record(dir, 'review', reviewResult({ skipped: 'noExperts was passed' }), opts), /skipped/);
  assert.throws(() => ex.record(dir, 'ship', reviewResult(), opts), /unknown stage/);
  assert.ok(!fs.existsSync(path.join(dir, '.ultimate-workflow', 'experts', 'review')), 'a refused result leaves nothing behind');
});

test('record refuses an expert that is not installed', () => {
  const dir = repo();
  ex.prepare(dir, 'working', PLUGIN);
  assert.throws(() => ex.record(dir, 'review', reviewResult({ ran: ['ghost'], selected: ['ghost'] }), { pluginRoot: PLUGIN }), /ghost/);
});

test('a review record needs the prepared fingerprint, so it says what was reviewed', () => {
  const dir = repo();
  assert.throws(() => ex.record(dir, 'review', reviewResult(), { pluginRoot: PLUGIN }), /prepare/);
});

test('record writes one file per expert that ran and the mark of the review, against the prepared fingerprint', () => {
  const dir = repo();
  write(path.join(dir, 'src', 'a.js'), 'exports.v = 2;\n');
  const p = ex.prepare(dir, 'working', PLUGIN);
  const out = ex.record(dir, 'review', reviewResult({ failed: ['devops'] }), { pluginRoot: PLUGIN });
  assert.deepStrictEqual(out.recorded, ['developer', 'security']);
  const rec = JSON.parse(fs.readFileSync(path.join(dir, '.ultimate-workflow', 'experts', 'review', 'security.json'), 'utf8'));
  assert.strictEqual(rec.hash, p.hash);
  const re = JSON.parse(fs.readFileSync(path.join(dir, '.ultimate-workflow', 'experts', 'review', '_recheck.json'), 'utf8'));
  assert.deepStrictEqual(re.final, ['developer', 'security']);
  assert.strictEqual(re.hash, p.hash);
  assert.ok(!fs.existsSync(path.join(dir, '.ultimate-workflow', 'experts', 'review', 'devops.json')), 'a failed expert has no record');
});

test('record never writes the plan file', () => {
  const dir = repo();
  const plan = path.join(dir, 'PLAN-x.md');
  const text = fs.readFileSync(plan, 'utf8');
  ex.record(dir, 'plan', { ok: true, expertLane: { stage: 'plan', selected: ['security'], ran: ['security'], failed: [] } }, { pluginRoot: PLUGIN });
  ex.prepare(dir, 'working', PLUGIN);
  ex.record(dir, 'review', reviewResult(), { pluginRoot: PLUGIN });
  assert.strictEqual(fs.readFileSync(plan, 'utf8'), text);
});

// ---- the commit gate's view of the evidence -----------------------------------

function ready() {
  const dir = repo();
  write(path.join(dir, 'src', 'a.js'), 'exports.v = 2;\n');
  const plan = path.join(dir, 'PLAN-x.md');
  fs.writeFileSync(plan, stampedPlan('---\nplan_confirmed: true\ntests_confirmed: true\ntest_command: node --test x\n---\nbody\n'));
  return { dir, plan };
}
const verdict = (dir, plan) => gates.commitGate(ex.commitEvidence(dir, plan, PLUGIN));

test('the commit is blocked until the experts the changes call for reviewed them, and the message names the command to run', () => {
  const { dir, plan } = ready();
  const v = verdict(dir, plan);
  assert.strictEqual(v.allow, false);
  assert.match(v.reason, /Gate G6/);
  assert.match(v.reason, /\/ultimate-workflow:experts/);
});

test('a review without the expert the changes call for is blocked, naming the expert', () => {
  const { dir, plan } = ready();
  ex.prepare(dir, 'working', PLUGIN);
  ex.record(dir, 'review', reviewResult({ ran: ['security'], failed: ['developer'] }), { pluginRoot: PLUGIN });
  const v = verdict(dir, plan);
  assert.strictEqual(v.allow, false);
  assert.match(v.reason, /no review from developer covers these changes/);
});

test('reviewed by every expert the changes call for: the commit is allowed', () => {
  const { dir, plan } = ready();
  ex.prepare(dir, 'working', PLUGIN);
  ex.record(dir, 'review', reviewResult(), { pluginRoot: PLUGIN });
  assert.deepStrictEqual(verdict(dir, plan), { allow: true });
});

test('any change after the review makes the evidence stale and the gate fires again', () => {
  const { dir, plan } = ready();
  ex.prepare(dir, 'working', PLUGIN);
  ex.record(dir, 'review', reviewResult(), { pluginRoot: PLUGIN });
  assert.strictEqual(verdict(dir, plan).allow, true);
  write(path.join(dir, 'src', 'a.js'), 'exports.v = 3;\n');
  assert.strictEqual(verdict(dir, plan).allow, false);
  write(path.join(dir, 'src', 'a.js'), 'exports.v = 2;\n');
  assert.strictEqual(verdict(dir, plan).allow, true, 'putting it back makes the old evidence true again');
});

test('the gate asks for the experts of the changes, not of the plan: a change no expert reads needs no review, a code file needs developer', () => {
  const dir = repo();
  const plan = path.join(dir, 'PLAN-x.md');
  write(path.join(dir, 'config', 'app.json'), '{"a":1}\n');
  assert.deepStrictEqual(ex.commitEvidence(dir, plan, PLUGIN).required, []);
  assert.strictEqual(verdict(dir, plan).allow, true);
  write(path.join(dir, 'src', 'a.js'), 'exports.v = 99;\n');
  assert.deepStrictEqual(ex.commitEvidence(dir, plan, PLUGIN).required, ['developer']);
  assert.strictEqual(verdict(dir, plan).allow, false);
});

test('a commit with nothing to review is allowed: no changes, documentation only, no experts installed', () => {
  const clean = repo();
  assert.strictEqual(verdict(clean, path.join(clean, 'PLAN-x.md')).allow, true);

  const docs = repo();
  write(path.join(docs, 'README.md'), '# changed\n');
  write(path.join(docs, 'docs', 'new.md'), 'new\n');
  assert.strictEqual(verdict(docs, path.join(docs, 'PLAN-x.md')).allow, true);

  const { dir, plan } = ready();
  const empty = tmp('empty');
  assert.strictEqual(gates.commitGate(ex.commitEvidence(dir, plan, empty)).allow, true);
});

test('a directory that is not a repository fails open', () => {
  const dir = tmp('norepo');
  assert.strictEqual(gates.commitGate(ex.commitEvidence(dir, '', PLUGIN)).allow, true);
});

// ---- the command line ----------------------------------------------------------

test('cli list prints the discovered experts as JSON', () => {
  const r = cli(process.cwd(), ['list']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(JSON.parse(r.stdout).some((e) => e.name === 'security' && Array.isArray(e.stages)));
});

test('cli list --plugin-root reads another plugin root and prints problems on stderr only', () => {
  const root = pluginWith({ 'uw-expert-a.md': agentText('a', { description: '' }), 'uw-expert-good.md': agentText('good') });
  const r = cli(process.cwd(), ['list', '--plugin-root', root]);
  assert.strictEqual(r.status, 0);
  assert.deepStrictEqual(JSON.parse(r.stdout).map((e) => e.name), ['good']);
  assert.match(r.stderr, /uw-expert-a\.md/);
});

test('cli record reads the workflow result from stdin, and says why when it refuses', () => {
  const dir = repo();
  cli(dir, ['prepare']);
  const ok = cli(dir, ['record', '--stage', 'review'], JSON.stringify(reviewResult()));
  assert.strictEqual(ok.status, 0, ok.stderr);
  assert.deepStrictEqual(JSON.parse(ok.stdout).recorded, ['developer', 'security']);

  const garbage = cli(dir, ['record', '--stage', 'review'], 'not json');
  assert.strictEqual(garbage.status, 2);
  assert.match(garbage.stderr, /JSON/);

  const noStage = cli(dir, ['record'], '{}');
  assert.strictEqual(noStage.status, 2);
});

test('cli record --result reads the Workflow output file whole, wrapper and all, and refuses one it cannot use', () => {
  const dir = repo();
  cli(dir, ['prepare']);
  const file = path.join(dir, 'review.result.json');
  fs.writeFileSync(file, JSON.stringify({ summary: 's', agentCount: 2, logs: [], result: reviewResult() }, null, 2));
  const ok = cli(dir, ['record', '--stage', 'review', '--result', file]);
  assert.strictEqual(ok.status, 0, ok.stderr);
  assert.deepStrictEqual(JSON.parse(ok.stdout).recorded, ['developer', 'security']);

  const missing = cli(dir, ['record', '--stage', 'review', '--result', path.join(dir, 'absent.json')]);
  assert.strictEqual(missing.status, 2);
  assert.match(missing.stderr, /record --result could not use/);
  assert.strictEqual(missing.stdout, '');

  fs.writeFileSync(file, '{"summary":"s","result":{"ok":true,"expertLane":{"stage":"review"');
  const cut = cli(dir, ['record', '--stage', 'review', '--result', file]);
  assert.strictEqual(cut.status, 2, 'a result cut off mid-way is refused, not recorded');
  assert.match(cut.stderr, /not a phase result/);
});

test('cli check exits 0 with ok when a commit would be allowed and 1 with the reason when it would not', () => {
  const { dir, plan } = ready();
  const blocked = cli(dir, ['check', '--plan', plan]);
  assert.strictEqual(blocked.status, 1);
  assert.strictEqual(JSON.parse(blocked.stdout).ok, false);
  assert.match(JSON.parse(blocked.stdout).reason, /Gate G6/);

  cli(dir, ['prepare']);
  cli(dir, ['record', '--stage', 'review', '--plan', plan], JSON.stringify(reviewResult()));
  const ok = cli(dir, ['check', '--plan', plan]);
  assert.strictEqual(ok.status, 0, ok.stdout);
  assert.deepStrictEqual(JSON.parse(ok.stdout), { ok: true });
});

test('cli with an unknown command or argument exits 2 and says what it expected', () => {
  const a = cli(process.cwd(), ['frobnicate']);
  assert.strictEqual(a.status, 2);
  assert.match(a.stderr, /expected list, brief, skills, prepare/);
  const b = cli(process.cwd(), ['list', '--nope']);
  assert.strictEqual(b.status, 2);
  assert.match(b.stderr, /unknown argument/);
});

test('a review record from older changes does not satisfy the gate even when the mark of the last review is current', () => {
  const { dir, plan } = ready();
  ex.prepare(dir, 'working', PLUGIN);
  ex.record(dir, 'review', reviewResult(), { pluginRoot: PLUGIN });
  const file = path.join(dir, '.ultimate-workflow', 'experts', 'review', 'developer.json');
  const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...rec, hash: 'an-older-fingerprint' }));
  const v = verdict(dir, plan);
  assert.strictEqual(v.allow, false);
  assert.match(v.reason, /developer/);
});

// ---- findings that must be resolved before a commit -------------------------------------

const found = (over = {}) => ({ expert: 'security', file: 'src/a.js', line: 3, what: 'The admin check lets support read any order', confidence: 'high', status: 'confirmed', ...over });
const withFindings = (...fs_) => reviewResult({ findings: fs_ });

function reviewed(findings) {
  const { dir, plan } = ready();
  ex.prepare(dir, 'working', PLUGIN);
  const out = ex.record(dir, 'review', withFindings(...findings), { pluginRoot: PLUGIN });
  return { dir, plan, out };
}

test('an open blocking finding blocks the commit, and the reason lists it with its id, file and line', () => {
  const { dir, plan, out } = reviewed([found()]);
  assert.strictEqual(out.open.length, 1);
  const v = verdict(dir, plan);
  assert.strictEqual(v.allow, false);
  assert.match(v.reason, /1 blocking finding is still open/);
  assert.ok(v.reason.includes(`[${out.open[0].id}]`));
  assert.ok(v.reason.includes('src/a.js:3'));
  assert.match(v.reason, /Do not dismiss one on your own authority/);
});

test('findings below high confidence are raised in the review but do not block', () => {
  const { dir, plan } = reviewed([found({ confidence: 'medium' }), found({ confidence: 'low', what: 'another thing' })]);
  assert.strictEqual(verdict(dir, plan).allow, true);
});

test('a finding nobody ruled on blocks exactly as a confirmed one does', () => {
  const { dir, plan } = reviewed([found({ status: 'unverified' })]);
  assert.strictEqual(verdict(dir, plan).allow, false);
});

test('fixing the code resolves a finding: the next review no longer reports it, and the commit is allowed', () => {
  const { dir, plan } = reviewed([found()]);
  assert.strictEqual(verdict(dir, plan).allow, false);
  write(path.join(dir, 'src', 'a.js'), 'exports.v = 3; // fixed\n');
  assert.strictEqual(verdict(dir, plan).allow, false, 'the old review is stale, so the gate asks for a new one');
  ex.prepare(dir, 'working', PLUGIN);
  ex.record(dir, 'review', withFindings(), { pluginRoot: PLUGIN });
  assert.strictEqual(verdict(dir, plan).allow, true);
});

test('a finding that is still there after an unrelated edit stays open', () => {
  const { dir, plan } = reviewed([found()]);
  write(path.join(dir, 'src', 'b.js'), 'x\n');
  ex.prepare(dir, 'working', PLUGIN);
  ex.record(dir, 'review', withFindings(found({ line: 40 })), { pluginRoot: PLUGIN });
  const v = verdict(dir, plan);
  assert.strictEqual(v.allow, false);
  assert.match(v.reason, /src\/a\.js:40/);
});

test('the id does not depend on the line, so a moved finding is the same finding', () => {
  assert.strictEqual(ex.findingId(found({ line: 3 })), ex.findingId(found({ line: 300 })));
  assert.notStrictEqual(ex.findingId(found()), ex.findingId(found({ file: 'src/b.js' })));
  assert.notStrictEqual(ex.findingId(found()), ex.findingId(found({ expert: 'devops' })));
  assert.notStrictEqual(ex.findingId(found()), ex.findingId(found({ what: 'Something else entirely' })));
  assert.strictEqual(ex.findingId(found({ what: 'The admin check lets support read ANY order!' })), ex.findingId(found({ what: 'the admin check lets support read any order' })), 'case and punctuation do not matter');
});

test('dismissing a finding needs the user\'s reason, and then the commit is allowed', () => {
  const { dir, plan, out } = reviewed([found()]);
  const id = out.open[0].id;
  assert.throws(() => ex.resolve(dir, id, '', PLUGIN), /reason/);
  assert.throws(() => ex.resolve(dir, id, 'ok', PLUGIN), /reason/);
  assert.throws(() => ex.resolve(dir, 'nosuchid', 'because the user said so', PLUGIN), /no recorded finding/);
  assert.strictEqual(verdict(dir, plan).allow, false, 'nothing changed yet');

  const done = ex.resolve(dir, id, 'Support staff are meant to see every order (the user, 19 Oct)', PLUGIN);
  assert.strictEqual(done.reason, 'Support staff are meant to see every order (the user, 19 Oct)');
  assert.strictEqual(verdict(dir, plan).allow, true);
});

test('a dismissal holds when the same finding is reported again by a later review of the same code', () => {
  const { dir, plan, out } = reviewed([found()]);
  ex.resolve(dir, out.open[0].id, 'accepted by the user for the demo', PLUGIN);
  write(path.join(dir, 'src', 'b.js'), 'x\n');
  ex.prepare(dir, 'working', PLUGIN);
  const again = ex.record(dir, 'review', withFindings(found({ line: 9 })), { pluginRoot: PLUGIN });
  assert.strictEqual(again.open.length, 0, 'the record reports it as dismissed');
  assert.strictEqual(verdict(dir, plan).allow, true);
});

test('a dismissal covers that finding only', () => {
  const { dir, plan, out } = reviewed([found(), found({ what: 'The order is written to the log', line: 21 })]);
  assert.strictEqual(out.open.length, 2);
  ex.resolve(dir, out.open[0].id, 'accepted by the user', PLUGIN);
  const v = verdict(dir, plan);
  assert.strictEqual(v.allow, false);
  assert.match(v.reason, /1 blocking finding is still open/);
  assert.match(v.reason, /written to the log/);
});

test('a failed expert leaves no findings and no record, so the gate asks for the review, not for nothing', () => {
  const { dir, plan } = ready();
  ex.prepare(dir, 'working', PLUGIN);
  ex.record(dir, 'review', reviewResult({ ran: ['security'], failed: ['developer'], findings: [found({ expert: 'developer', confidence: 'low' })] }), { pluginRoot: PLUGIN });
  assert.ok(!fs.existsSync(path.join(dir, '.ultimate-workflow', 'experts', 'review', 'developer.json')));
  assert.match(verdict(dir, plan).reason, /no review from developer/);
});

test('findings from an expert that did not run in this review are not recorded against it', () => {
  const { dir, plan } = ready();
  ex.prepare(dir, 'working', PLUGIN);
  const out = ex.record(dir, 'review', reviewResult({ findings: [found({ expert: 'devops' })] }), { pluginRoot: PLUGIN }).findings;
  assert.strictEqual(out, 0);
});

test('cli findings lists what is open and what is dismissed, and resolve dismisses by id', () => {
  const { dir, plan } = ready();
  cli(dir, ['prepare']);
  const rec = JSON.parse(cli(dir, ['record', '--stage', 'review', '--plan', plan], JSON.stringify(withFindings(found()))).stdout);
  const id = rec.open[0].id;

  const listed = JSON.parse(cli(dir, ['findings']).stdout).findings;
  assert.deepStrictEqual(listed.map((f) => [f.id, f.waived, f.current]), [[id, false, true]]);

  const blocked = cli(dir, ['check', '--plan', plan]);
  assert.strictEqual(blocked.status, 1);
  assert.strictEqual(JSON.parse(blocked.stdout).open[0].id, id);

  const noReason = cli(dir, ['resolve', '--id', id]);
  assert.strictEqual(noReason.status, 2);
  const ok = cli(dir, ['resolve', '--id', id, '--reason', 'the user accepted the risk']);
  assert.strictEqual(ok.status, 0, ok.stderr);
  assert.strictEqual(JSON.parse(cli(dir, ['findings']).stdout).findings[0].waived, true);
  assert.strictEqual(cli(dir, ['check', '--plan', plan]).status, 0);
});

// ---- the build stage: a standing brief, loaded on every build ----

test('briefs: an expert that declares the build stage contributes its build.md, others contribute nothing', () => {
  const { payload } = (function copy() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'uw-brief-'));
    fs.cpSync(PLUGIN, path.join(root, 'plugin'), { recursive: true });
    return { payload: path.join(root, 'plugin') };
  })();
  const { briefs } = require(path.join(payload, 'experts', 'experts.js'));
  const names = briefs(payload).briefs.map((b) => b.name);
  assert.ok(names.includes('developer'), 'developer declares build');
  assert.ok(!names.includes('security'), 'security does not declare build');
  assert.deepEqual(briefs(payload).problems, [], 'an expert that does not declare build is not asked for a brief, so nothing is reported for it');
  const dev = briefs(payload).briefs.find((b) => b.name === 'developer');
  assert.ok(dev.text.length > 200 && dev.text.length < 4096);
  assert.match(dev.text, /adds no work/);
});

test('briefs: a missing, empty or oversized build.md is reported and left out, never guessed', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'uw-brief-'));
  const payload = path.join(root, 'plugin');
  fs.cpSync(PLUGIN, payload, { recursive: true });
  const { briefs } = require(path.join(payload, 'experts', 'experts.js'));
  const file = path.join(payload, 'experts', 'developer', 'references', 'build.md');
  const original = fs.readFileSync(file, 'utf8');

  fs.rmSync(file);
  const dev = (x) => x.briefs.filter((b) => b.name === 'developer');
  let r = briefs(payload);
  assert.deepEqual(dev(r), []);
  assert.match(r.problems.join('|'), /developer: declares the build stage but .*build\.md cannot be read/);

  fs.writeFileSync(file, '   \n');
  r = briefs(payload);
  assert.deepEqual(dev(r), []);
  assert.match(r.problems.join('|'), /build\.md is empty/);

  fs.writeFileSync(file, 'x'.repeat(5000));
  r = briefs(payload);
  assert.deepEqual(dev(r), []);
  assert.match(r.problems.join('|'), /capped at 4096/);

  fs.writeFileSync(file, original);
  assert.equal(dev(briefs(payload)).length, 1);
});

test('briefs: the build stage is declarable but is not a lane stage, so nothing can be recorded for it', () => {
  const x = require(path.join(PLUGIN, 'experts', 'experts.js'));
  assert.throws(() => x.record(os.tmpdir(), 'build', { ok: true, expertLane: { stage: 'build' } }), /unknown stage "build"/);
});

test('briefs: the cli prints the briefs as JSON and says why one was left out', () => {
  const r = spawnSync(process.execPath, [path.join(PLUGIN, 'experts', 'experts.js'), 'brief'], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  const out = JSON.parse(r.stdout);
  assert.deepEqual(out.map((b) => b.name), ['developer', 'quality']);
  assert.equal(typeof out[0].text, 'string');
});

// ---- where a finding came from (basis) --------------------------------------------------

const quoteOf = (skill) => {
  // A real row of a real skill, so the test follows the skill if it is reworded.
  const text = ex.readSkill(PLUGIN, skill).text;
  return text.split('\n').find((l) => l.startsWith('- ') && l.length > 60).slice(2, 80);
};

function attributed(findings, loaded = ['failure-handling']) {
  const { dir } = ready();
  ex.prepare(dir, 'working', PLUGIN);
  const out = ex.record(dir, 'review', reviewResult({ findings, skillsLoaded: { security: loaded } }), { pluginRoot: PLUGIN });
  return { dir, out, report: ex.attribution(dir, PLUGIN).experts.find((e) => e.expert === 'security') };
}

test('a skill basis whose quote is in a loaded skill checks out, and the report credits that skill', () => {
  const q = quoteOf('failure-handling');
  const { out, report } = attributed([found({ basis: 'skill:failure-handling', basisQuote: q })]);
  assert.strictEqual(out.basisProblems, undefined);
  assert.deepEqual(report.byBasis, { skill: 1, reference: 0, general: 0, missing: 0 });
  assert.strictEqual(report.bySkill['failure-handling'], 1);
  assert.deepEqual(report.uncited, []);
});

test('an invented skill, a skill that was not loaded, a quote not in the skill, and no basis are each reported', () => {
  const q = quoteOf('failure-handling');
  const { out, report } = attributed([
    found({ what: 'one', basis: 'skill:no-such-skill', basisQuote: q }),
    found({ what: 'two', basis: 'skill:go-craft', basisQuote: quoteOf('go-craft') }),
    found({ what: 'three', basis: 'skill:failure-handling', basisQuote: 'a rule that this skill has never said anywhere at all' }),
    found({ what: 'four' }),
  ]);
  const checks = report.problems.map((p) => p.check).sort();
  assert.deepEqual(checks, ['missing', 'not-loaded', 'quote-not-found', 'unknown-skill']);
  assert.strictEqual(out.basisProblems.length, 4);
  assert.deepEqual(report.uncited, ['failure-handling'], 'a skill no finding credibly cites is listed as loaded and unused');
});

test('reference and general bases are counted, not checked against a skill', () => {
  const { report } = attributed([found({ what: 'one', basis: 'reference:Data exposure' }), found({ what: 'two', basis: 'general' })], []);
  assert.deepEqual(report.byBasis, { skill: 0, reference: 1, general: 1, missing: 0 });
  assert.deepEqual(report.problems, []);
});

// ---- offered, read and cited (PLAN-host-practice-four-changes.md, card 3) ---------------------------------------

// A review that offered `skillsLoaded` to each expert, with `findings`, and the transcript results `reads` (the scan's output).
function measured(findings, skillsLoaded, reads) {
  const { dir } = ready();
  ex.prepare(dir, 'working', PLUGIN);
  ex.record(dir, 'review', reviewResult({ findings, skillsLoaded }), { pluginRoot: PLUGIN });
  return ex.attribution(dir, PLUGIN, { reads });
}
const rowOf = (r, name) => r.experts.find((e) => e.expert === name);
const A = 'failure-handling';
const B = 'go-craft';
const C = 'test-craft';

test('rates from records: offered, read, cited, both rates and the never-read skills, for each expert and for each skill', () => {
  const r = measured(
    [found({ what: 'one', basis: `skill:${A}`, basisQuote: quoteOf(A) })],
    { security: [A, B, C], developer: [A] },
    [
      { expert: 'security', stage: 'review', reads: { [A]: 1, [B]: 4 } },
      { expert: 'developer', stage: 'review', reads: {} },
    ]
  );
  const x = rowOf(r, 'security');
  assert.deepStrictEqual(Object.fromEntries(Object.entries(x.skills).map(([s, v]) => [s, [v.offered, v.read, v.cited]])), { [A]: [1, 1, 1], [B]: [1, 1, 0], [C]: [1, 0, 0] });
  assert.strictEqual(x.offeredToRead, 2 / 3);
  assert.strictEqual(x.readToCited, 1 / 2);
  assert.deepStrictEqual(x.neverRead, [C]);
  const y = rowOf(r, 'developer');
  assert.deepStrictEqual([y.skills[A].offered, y.skills[A].read], [1, 0]);
  assert.deepStrictEqual(y.neverRead, [A]);
  const across = r.perSkill[A];
  assert.deepStrictEqual([across.offered, across.read, across.cited, across.offeredToRead], [2, 1, 1, 1 / 2]);
});

test('a Read of a skill that was not offered does not count, and no rate is above 1', () => {
  const r = measured([], { security: [A], developer: [] }, [{ expert: 'security', stage: 'review', reads: { [A]: 1, [B]: 2 } }]);
  const x = rowOf(r, 'security');
  assert.deepStrictEqual(Object.keys(x.skills), [A]);
  assert.deepStrictEqual([x.skills[A].offered, x.skills[A].read], [1, 1]);
  assert.strictEqual(x.offeredToRead, 1);
  assert.strictEqual(r.perSkill[B], undefined);
  for (const v of [...Object.values(x.skills), ...Object.values(r.perSkill), x]) for (const k of ['offeredToRead', 'readToCited']) assert.ok(v[k] === null || v[k] <= 1, `${k} is ${v[k]}`);
});

test('a skill that is cited but not read is its own count, outside read-to-cited', () => {
  const q = quoteOf(A);
  const r = measured(
    [found({ what: 'one', basis: `skill:${A}`, basisQuote: q }), found({ expert: 'developer', what: 'two', basis: `skill:${A}`, basisQuote: q })],
    { security: [A], developer: [A] },
    [
      { expert: 'security', stage: 'review', reads: {} },
      { expert: 'developer', stage: 'review', reads: { [A]: 1 } },
    ]
  );
  const x = rowOf(r, 'security');
  assert.deepStrictEqual([x.skills[A].cited, x.skills[A].citedNotRead, x.readToCited], [1, 1, null]);
  assert.strictEqual(r.perSkill[A].cited, 2);
  assert.strictEqual(r.perSkill[A].citedNotRead, 1);
  assert.strictEqual(r.perSkill[A].readToCited, 1);
});

test('cited counts only a basis that passes checkBasis: a quote that is not in the skill is not cited', () => {
  const r = measured(
    [found({ what: 'one', basis: `skill:${A}`, basisQuote: quoteOf(A) }), found({ what: 'two', basis: `skill:${B}`, basisQuote: 'a rule that this skill has never said anywhere at all' })],
    { security: [A, B], developer: [] },
    [{ expert: 'security', stage: 'review', reads: { [A]: 1, [B]: 1 } }]
  );
  const x = rowOf(r, 'security');
  assert.deepStrictEqual([x.skills[A].cited, x.skills[B].cited], [1, 0]);
  assert.strictEqual(x.readToCited, 1 / 2);
});

test('no transcript means read unknown: read is null, and the offer is left out of both rates and of never-read', () => {
  const r = measured([], { security: [A, B], developer: [A] }, [{ expert: 'developer', stage: 'review', reads: { [A]: 1 } }, { expert: 'security', stage: 'review', reads: null }]);
  const x = rowOf(r, 'security');
  assert.strictEqual(x.skills[A].read, null);
  assert.strictEqual(x.skills[A].offered, 1);
  assert.deepStrictEqual([x.offeredToRead, x.readToCited, x.neverRead], [null, null, []]);
  assert.strictEqual(r.perSkill[A].read, 1, 'only the offer with a transcript is read');
  assert.strictEqual(r.perSkill[A].offeredToRead, 1, 'the unlinked offer is not in the denominator');
  const none = ex.attribution(measuredDir(), PLUGIN);
  assert.strictEqual(rowOf(none, 'security').skills[A].read, null, 'with no scan at all, read is unknown');
});

function measuredDir() {
  const { dir } = ready();
  ex.prepare(dir, 'working', PLUGIN);
  ex.record(dir, 'review', reviewResult({ skillsLoaded: { security: [A], developer: [] } }), { pluginRoot: PLUGIN });
  return dir;
}

test('the skills offered to the implementer get a report row beside the experts', () => {
  const dir = measuredDir();
  const led = require(path.join(PLUGIN, 'experts', 'ledger.js'));
  led.addRun(dir, 'build', { runId: 'wf_b', tokens: 10 }, { ok: true, green: true, skillsLoaded: [C] });
  const r = ex.attribution(dir, PLUGIN, { reads: [{ expert: 'uw-implementer', stage: 'build', reads: { [C]: 3 } }] });
  const impl = rowOf(r, 'uw-implementer');
  assert.ok(impl, 'a row for the implementer');
  assert.deepStrictEqual([impl.skills[C].offered, impl.skills[C].read], [1, 1], 'three Reads of the file are one read');
  assert.ok(rowOf(r, 'security'), 'the experts keep their rows');
});

test('attribution on the command line with no transcripts reports read unknown, never 0', () => {
  const dir = measuredDir();
  const home = tmp('home');
  const run = spawnSync(process.execPath, [CLI, 'attribution', '--cwd', dir], { encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, '.claude') } });
  assert.strictEqual(run.status, 0, run.stderr);
  const r = JSON.parse(run.stdout);
  const x = rowOf(r, 'security');
  assert.strictEqual(x.skills[A].offered, 1);
  assert.strictEqual(x.skills[A].read, null);
  assert.deepStrictEqual([x.offeredToRead, x.readToCited, x.neverRead], [null, null, []]);
  assert.ok(!run.stdout.includes(os.homedir()), 'no path under the real home');
});
