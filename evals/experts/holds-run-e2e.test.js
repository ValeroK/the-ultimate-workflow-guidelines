'use strict';

// PLAN-lighter-flow.md, card verify-run: whole runs for the needs N1 to N6.
//
// What is real: run-start, the staged run script, every command of every command step, run-finish and the report it
// writes, run-worktree, the tests phase script, git, verify.js and the commit check, in temporary repositories
// (lib/run-harness.js). A fake answers only for a model role. Each test reads the final report file.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./lib/run-harness.js');
const { rowOf } = require(path.join(h.PLUGIN, 'lib', 'holds.js'));

const source = (value) => `module.exports = ${value};\n`;
const testOf = (name, value) => `const test = require('node:test');\nconst assert = require('node:assert');\ntest('${name} is ${value}', () => assert.strictEqual(require('../src/${name}.js'), ${value}));\n`;
/** A test of a module that exports an object with a `value`. */
const valueOf = (name) => `const test = require('node:test');\nconst assert = require('node:assert');\ntest('${name} has the value 2', () => assert.strictEqual(require('../src/${name}.js').value, 2));\n`;
const BASE_TEST = "require('node:test')('base', () => {});\n";
const FRONT = { test_command: 'node --test', test_related_command: 'node --test {tests}' };
const said = (r) => `${r.stdout}${r.stderr}`;
const card = (name, extra = {}) => ({ name, paths: [`src/${name}.js`, `test/${name}.test.js`], ...extra });
const work = (name) => ({ tests: { [`test/${name}.test.js`]: testOf(name, 2) }, code: { [`src/${name}.js`]: source(2) } });
const statuses = (result) => Object.fromEntries(result.cards.map((c) => [c.card, c.status]));

const succeeds = (world, args) => {
  const r = world.cli(args);
  assert.ok(r.status === 0 && r.json && r.json.ok === true, `${args.join(' ')} (exit ${r.status}):\n${said(r)}`);
  return r.json;
};

/** The final report file of a run, as run-finish writes it from the result of the run. */
function finalReport(world, result) {
  world.main.write('.ultimate-workflow/run/output.json', JSON.stringify({ result }));
  return world.main.read(succeeds(world, ['run-finish', '--output', '.ultimate-workflow/run/output.json', '--plan', world.planFile]).report);
}

/** The lines of one section of the report. */
function section(report, title) {
  const lines = report.split('\n');
  const from = lines.indexOf(`## ${title}`);
  if (from === -1) return [];
  const to = lines.findIndex((l, i) => i > from && l.startsWith('## '));
  return lines.slice(from + 1, to === -1 ? lines.length : to).filter(Boolean);
}
/** The notes of the report: the two sections that hold them. */
const notesOf = (report) => [...section(report, 'Notes, warnings and flags'), ...section(report, 'Check before release')];

const notices = (world) => world.main.read('.ultimate-workflow/run/f/notifications.jsonl').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const lastFinished = (world) => notices(world).filter((n) => n.kind === 'finished').pop();

/** The summary, the notice and the report of a run that is ready to merge. */
function ready(world, result, report) {
  assert.doesNotMatch(result.summary, /NOT READY|NOT REVIEWED|NOT GREEN/, result.summary);
  assert.match(lastFinished(world).action, /then merge uw\/run\/f/);
  assert.doesNotMatch(report, /Do not merge/i, report);
  assert.match(report, /Reviewed by the experts at /, report);
}

/** The subjects of the card commits since `from`. */
const cardCommits = (world, from) => world.main.git('log', '--reverse', '--format=%s', `${from}..HEAD`).split('\n').filter((l) => /^card /.test(l)).map((l) => l.split(':')[0].slice(5));

/** Every note that the real decisions command gave in the run, by card. */
const decisionNotes = (done) => done.commands.filter((c) => / (decisions|card-close) /.test(c.command)).flatMap((c) => {
  const answer = / card-close /.test(c.command) ? c.json && c.json.decisions : c.json;
  assert.ok(answer && answer.ok === true, c.line);
  return [...answer.major, ...answer.minor].map((d) => ({ card: c.label.split(':')[0], ...d }));
});

/** Run the command for an environment note, as the prompt names it (rule 14). */
function noteRepair(agent, text) {
  const named = /`([^`]* loop-note [^`]*--kind env --text "[^`"]*")`/.exec(agent.prompt);
  assert.ok(named, `the prompt names no command for an environment note:\n${agent.prompt}`);
  const noted = agent.sh(named[1].replace(/--text "[^"]*"$/, `--text "${text}"`));
  assert.strictEqual(noted.status, 0, said(noted));
}

// A new test that passes before the code, and what the tester says when its one repair pass leaves it so.
const PASSES = (name) => `require('node:test')('${name} loads', () => require('node:assert').ok(require('../src/${name}.js') !== undefined));\n`;
const passingId = (name) => `test/${name}-loads.test.js::${name} loads`;
const firstPassing = (name, beside) => (agent) => {
  agent.edit({ [`test/${name}-loads.test.js`]: PASSES(name), ...beside });
  return { filesWritten: [`test/${name}-loads.test.js`, ...Object.keys(beside)], testsFailAsExpected: true, unexpectedlyPassing: [passingId(name)], testCommand: 'node --test', targetedCommand: 'node --test', summary: 'written' };
};
const stillPassing = (name, why) => ({ filesWritten: [`test/${name}-loads.test.js`], testsFailAsExpected: false, unexpectedlyPassing: [passingId(name)], passingReasons: [{ test: passingId(name), why }], summary: 'it cannot fail' });

// ---- N1 ----------------------------------------------------------------------------------------

const manifest = (more = {}) => `${JSON.stringify({ name: 'x', version: '1.0.0', scripts: { check: 'node --test' }, dependencies: {}, ...more }, null, 2)}\n`;
const lock = (version) => `${JSON.stringify({ name: 'x', version, lockfileVersion: 3 }, null, 2)}\n`;

test('rule 21: N1 each note, warning and flag of a whole run reaches the report', async () => {
  const cards = [
    card('a', { paths: ['src/a.js', 'test/a.test.js', 'test/a-loads.test.js', 'test/shape.test.js', '.env.example'] }),
    card('b', { paths: ['src/b.js', 'test/b.test.js', 'package.json', 'Dockerfile'] }),
    card('c', { paths: ['src/c.js', 'test/c.test.js', 'package-lock.json'] }),
    card('d', { paths: ['src/d.js', 'test/d.test.js', 'db/migrations/**', 'schema.graphql'] }),
    card('e', { paths: ['src/e.js', 'test/e.test.js', 'src/gone.js', 'tools/package.json', 'old/schema.graphql'] }),
  ];
  const world = h.createWorld({
    files: {
      'src/a.js': source(1), 'src/b.js': source(1), 'src/c.js': source(1), 'src/d.js': source(1), 'src/e.js': source(1),
      'src/gone.js': "module.exports = function goneHelper() {\n  return 1;\n};\n",
      'test/base.test.js': BASE_TEST,
      'test/shape.test.js': "require('node:test')('a is there', () => require('node:assert').ok(require('../src/a.js')));\n",
      'test/old.test.js': "require('node:test')('MARK-old-failure', () => { throw new Error('old'); });\n",
      'package.json': manifest(),
      'package-lock.json': lock('1.0.0'),
      Dockerfile: 'FROM node:22\n',
      'db/migrations/001_items.sql': 'CREATE TABLE items (id int);\n',
      'schema.graphql': 'type Item {\n  id: Int\n}\n',
      'old/schema.graphql': 'type Old {\n  id: Int\n}\n',
      'tools/package.json': manifest({ name: 'tools' }),
    },
    plan: h.planText({ front: FRONT, cards }),
  });
  // Another plan change after the confirmation: only the prose of a card.
  world.main.write(world.planFile, world.main.read(world.planFile).replace('- c: card c', '- c: card c, the lockfile'));
  world.main.commit('the prose of a card');
  const head = world.main.head();

  const A_CODE = {
    'src/a.js': "function MARK_helper() {\n  return process.env.MARK_NEW_KEY || 2;\n}\nmodule.exports = { value: 2, MARK_helper };\n",
    '.env.example': 'MARK_NEW_KEY=\n',
    'test/shape.test.js': "require('node:test')('a has a value', () => require('node:assert').ok(require('../src/a.js').value));\n",
  };
  const codes = {
    b: { 'src/b.js': source(2), 'package.json': manifest({ version: '1.1.0', scripts: { check: 'node --test test/' } }), Dockerfile: 'FROM node:22\nRUN node --version\n' },
    c: { 'src/c.js': source(2), 'package-lock.json': lock('1.0.1') },
    d: { 'src/d.js': source(2), 'db/migrations/002_tags.sql': 'CREATE TABLE tags (id int);\n', 'schema.graphql': 'type Item {\n  id: Int\n  name: String\n}\n' },
    e: { 'src/e.js': source(2), 'src/gone.js': null, 'tools/package.json': null, 'old/schema.graphql': null },
  };
  const done = await world.run(world.start(), h.standardModels({
    cards: Object.fromEntries(Object.entries(codes).map(([name, code]) => [name, { tests: { [`test/${name}.test.js`]: testOf(name, 2) }, code }])),
    override: (agent) => {
      if (agent.who !== 'a') return undefined;
      if (agent.role === 'write-tests') return firstPassing('a', { 'test/a.test.js': valueOf('a') })(agent);
      if (agent.role === 'repair-tests') return agent.writesUnproven(stillPassing('a', 'MARK-unproven-reason the module is there already'));
      if (agent.role !== 'attempt-1') return undefined;
      noteRepair(agent, 'MARK-env-repair installed the listed dependencies');
      const changed = agent.edit(A_CODE);
      return h.built(agent.verify(), changed, { testEdits: [{ file: 'test/shape.test.js', why: 'MARK-test-change-reason the shape changed' }] });
    },
  }), { maxCalls: 200 });

  assert.deepStrictEqual(statuses(done.result), { a: 'committed', b: 'committed', c: 'committed', d: 'committed', e: 'committed' }, done.result.summary);
  assert.deepStrictEqual(cardCommits(world, head), ['a', 'b', 'c', 'd', 'e']);
  const report = finalReport(world, done.result);
  ready(world, done.result, report);

  // Each kind that the run must make, in the words that the real decisions command gave.
  const given = decisionNotes(done);
  const kinds = {
    'the export note': ['a', /^interface: added the exported name MARK_helper in src\/a\.js$/],
    'the export note of a deleted file': ['e', /^interface: removed or renamed the exported name goneHelper in src\/gone\.js$/],
    'the environment variable': ['a', /^env: reads the environment variable MARK_NEW_KEY in src\/a\.js$/],
    'the example environment file': ['a', /^security: added the example environment file \.env\.example$/],
    'a script or version change of a manifest': ['b', /^dependency: .*package\.json/],
    'a container file': ['b', /^security: changed the container file Dockerfile$/],
    'a lockfile-only change': ['c', /^dependency: changed the lockfile package-lock\.json, with no manifest change$/],
    'an additive migration': ['d', /^schema: added the schema or migration db\/migrations\/002_tags\.sql$/],
    'a schema change': ['d', /^schema: changed the schema or migration schema\.graphql$/],
    'a deleted source file': ['e', /^removal: deleted the file src\/gone\.js$/],
    'a deleted manifest': ['e', /^removal: deleted the file tools\/package\.json$/],
    'a deleted non-migration schema': ['e', /^removal: deleted the file old\/schema\.graphql$/],
  };
  for (const [name, [of, wanted]] of Object.entries(kinds)) {
    assert.ok(given.some((d) => d.card === of && wanted.test(`${d.kind}: ${d.what}`)), `${name}: decisions gave no such note: ${JSON.stringify(given, null, 1)}`);
  }
  const notes = notesOf(report);
  for (const d of given) assert.ok(notes.some((l) => l.startsWith(`- card ${d.card}: `) && l.endsWith(`${d.kind}: ${d.what}`)), `the note of card ${d.card} "${d.what}" is not in the report:\n${report}`);
  assert.ok(section(report, 'Check before release').some((l) => l.includes('MARK_NEW_KEY')), report);

  const line = (...parts) => assert.ok(report.split('\n').some((l) => parts.every((p) => l.includes(p))), `no line with ${parts.join(' and ')}:\n${report}`);
  line(rowOf(12).user, 'test/shape.test.js', 'MARK-test-change-reason');
  line(rowOf(10).user, passingId('a'), 'MARK-unproven-reason');
  line(rowOf(14).user, 'MARK-env-repair');
  line(rowOf(8).user, 'card c');
  line(rowOf(9).user, 'MARK-old-failure');
});

// ---- N2 ----------------------------------------------------------------------------------------

const SECTION = '## Tests\n\n### a: the value\n\n- a gives two\n  proves: N1\n- the goal holds\n  proves: G1\n\n### v: the proof\n\n- two end to end\n  proves: N1';
const LARGER = `---\nphase: plan\nplan_confirmed: false\ntests_confirmed: false\nexperts: []\ntest_command: node --test\ntest_related_command: node --test {tests}\n---\n\n# Plan: f\n\n## Goal\n\n- G1. The value is two.\n\n## Needs\n\n- N1: the user reads two\n  tasks: a\n  verify: v\n\n## Situation\n\nchange: the value changes\n\n## Cards\n\n- a: the value\n  paths: src/a.js, test/a.test.js\n- v: the proof\n  paths: test/v.test.js\n  depends: a\n`;

/** The plan, confirmed by the user; its tests, made by the real tests phase and confirmed by code. */
async function codeConfirmedRun() {
  const world = h.createWorld({ files: { 'src/a.js': source(1), 'test/base.test.js': BASE_TEST } });
  world.main.write(world.planFile, LARGER);
  const confirmed = world.cli(['present', '--confirm', 'plan_confirmed', '--plan', world.planFile]);
  assert.strictEqual(confirmed.status, 0, said(confirmed));
  world.main.write('.ultimate-workflow/run/tests.args.json', JSON.stringify({ plan: world.planFile, experts: [] }));
  const staged = world.cli(['script', '--phase', 'tests', '--args-file', '.ultimate-workflow/run/tests.args.json']);
  assert.ok(staged.status === 0 && staged.json && staged.json.scriptPath, said(staged));
  const phase = await world.run({ scriptPath: staged.json.scriptPath }, (agent) => {
    if (agent.label === 'draft') return { testsMarkdown: SECTION, testCommand: 'node --test', expectedTestNames: [], decisionGaps: [] };
    if (agent.call.schema.required.includes('angleVerdict')) return { angleVerdict: 'read', gaps: [] };
    return undefined;
  });
  assert.strictEqual(phase.result.ok, true, JSON.stringify(phase.result));
  // The steps 1 and 4a of commands/tests.md.
  world.main.write('.ultimate-workflow/run/tests.result.json', JSON.stringify({ result: phase.result }));
  const draft = '.ultimate-workflow/run/tests.draft.md';
  for (const args of [['present', '--from', world.planFile, '--out', draft], ['present', '--result', '.ultimate-workflow/run/tests.result.json', '--field', 'testsMarkdown', '--out', draft, '--append'], ['present', '--from', draft, '--out', world.planFile]]) {
    const r = world.cli(args);
    assert.strictEqual(r.status, 0, said(r));
  }
  succeeds(world, ['code-confirm', '--plan', world.planFile, '--result', '.ultimate-workflow/run/tests.result.json']);
  world.main.commit('the plan, with its tests confirmed by code');
  return world;
}

test('rule 4: N2 a run starts from a code-confirmed test plan and stops on a changed goal', async () => {
  const world = await codeConfirmedRun();
  const head = world.main.head();
  const done = await world.run(world.start(), h.standardModels({
    cards: { a: work('a') },
    override: (agent) => {
      if (agent.who !== 'v' || agent.role !== 'write-tests') return undefined;
      agent.edit({ 'test/v.test.js': testOf('a', 2) });
      return { filesWritten: ['test/v.test.js'], testsFailAsExpected: false, unexpectedlyPassing: ['test/v.test.js::a is 2'], testCommand: 'node --test', targetedCommand: 'node --test test/v.test.js', summary: 'the need holds' };
    },
  }), { maxCalls: 100 });
  assert.deepStrictEqual(statuses(done.result), { a: 'committed', v: 'committed' }, done.result.summary);
  assert.deepStrictEqual(cardCommits(world, head), ['a', 'v']);
  const report = finalReport(world, done.result);
  ready(world, done.result, report);

  const changed = await codeConfirmedRun();
  changed.main.write(changed.planFile, changed.main.read(changed.planFile).replace('The value is two.', 'The value is three.'));
  changed.main.commit('another goal');
  const before = { head: changed.main.head(), branch: changed.main.branch(), status: changed.main.status(), branches: changed.main.git('branch', '--list') };
  const refused = changed.start({ refused: true });
  assert.strictEqual(refused.answer.ok, false, said(refused));
  assert.strictEqual(refused.answer.needs, 'confirmation', refused.line);
  assert.match(refused.answer.reason, /goal/i);
  assert.strictEqual(refused.scriptPath, undefined, 'no run script is made');
  assert.deepStrictEqual({ head: changed.main.head(), branch: changed.main.branch(), status: changed.main.status(), branches: changed.main.git('branch', '--list') }, before);
});

// ---- N3 ----------------------------------------------------------------------------------------

/** Every file of a checkout outside git's own folder and the plugin's folder, with its bytes. */
function treeBytes(dir, rel = '') {
  return fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).flatMap((e) => {
    const at = rel ? `${rel}/${e.name}` : e.name;
    if (e.name === '.git' || e.name === '.ultimate-workflow') return [];
    return e.isDirectory() ? treeBytes(dir, at) : [[at, fs.readFileSync(path.join(dir, at)).toString('base64')]];
  }).sort();
}
const picture = (repo) => ({ head: repo.head(), branch: repo.branch(), status: repo.status(), bytes: treeBytes(repo.dir) });

test('rule 7: N3 an interrupted run restarts, saves the uncommitted work and finishes with no question', async () => {
  const cards = [card('a', { paths: ['src/a.js', 'test/a.test.js', 'test/a-loads.test.js', 'test/base.test.js'] }), card('b', { depends: ['a'] })];
  const world = h.createWorld({ files: { 'src/a.js': source(1), 'src/b.js': source(1), 'test/base.test.js': BASE_TEST }, plan: h.planText({ front: FRONT, cards }) });
  const origin = world.main;
  const made = succeeds(world, ['run-worktree', '--plan', world.planFile, '--feature', 'f']);
  const checkout = picture(origin);
  world.moveTo(made.folder);
  const head = world.main.head();

  const PARTIAL = 'module.exports = 1; // MARK-partial work of the interrupted round\n';
  const NOTES = 'MARK-untracked notes of the interrupted round\n';
  let interrupted = true;
  const models = h.standardModels({
    cards: { b: work('b') },
    override: (agent) => {
      if (agent.who === 'a') {
        if (agent.role === 'write-tests') return firstPassing('a', { 'test/a.test.js': testOf('a', 2) })(agent);
        if (agent.role === 'repair-tests') return agent.writesUnproven(stillPassing('a', 'MARK-unproven-reason'));
        if (agent.role !== 'attempt-1') return undefined;
        const changed = agent.edit({ 'src/a.js': 'const key = process.env.MARK_RESTART_KEY;\nmodule.exports = key ? 3 : 2;\n', 'test/base.test.js': "require('node:test')('the base', () => {});\n" });
        return h.built(agent.verify(), changed, { testEdits: [{ file: 'test/base.test.js', why: 'MARK-test-change-reason' }], decisions: [{ what: 'MARK-minor-decision: the key is read one time', major: false }] });
      }
      // The session dies in the code round of card b, with its work uncommitted.
      if (agent.who === 'b' && agent.role === 'attempt-1' && interrupted) {
        agent.edit({ 'src/b.js': PARTIAL, 'notes-b.txt': NOTES });
        throw new Error('MARK-the session ends here');
      }
      return undefined;
    },
  });
  await assert.rejects(world.run(world.start(), models, { maxCalls: 100 }), /MARK-the session ends here/);
  assert.deepStrictEqual(cardCommits(world, head), ['a']);
  assert.ok(world.main.status().some((l) => l.includes('notes-b.txt')), 'the work of card b is uncommitted');

  interrupted = false;
  const restarted = world.start({ resume: true });
  assert.strictEqual(restarted.answer.needs, undefined, restarted.line);
  assert.strictEqual(restarted.answer.saved && restarted.answer.saved.branch, 'uw/saved/f-1', restarted.line);
  const done = await world.run(restarted, models, { maxCalls: 100 });
  assert.deepStrictEqual(statuses(done.result), { b: 'committed' }, done.result.summary);
  assert.strictEqual(done.result.stopped, undefined, done.result.summary);
  assert.deepStrictEqual(cardCommits(world, head), ['a', 'b']);
  const report = finalReport(world, done.result);
  ready(world, done.result, report);

  const once = (...parts) => assert.strictEqual(notesOf(report).filter((l) => parts.every((p) => l.includes(p))).length, 1, `not exactly one note with ${parts.join(' and ')}:\n${report}`);
  once('MARK-minor-decision');
  once('MARK_RESTART_KEY');
  once(rowOf(12).user, 'test/base.test.js', 'MARK-test-change-reason');
  once(rowOf(10).user, passingId('a'), 'MARK-unproven-reason');
  once(rowOf(7).user, 'uw/saved/f-1');

  assert.strictEqual(world.main.show('uw/saved/f-1', 'src/b.js'), PARTIAL, 'the saved bytes are still on the side branch');
  assert.strictEqual(world.main.show('uw/saved/f-1', 'notes-b.txt'), NOTES);
  assert.deepStrictEqual(picture(origin), checkout, 'the main checkout did not change');
});

// ---- N4 ----------------------------------------------------------------------------------------

test('rule 11: N4 a card passes more than four distinct failures, a first-passing test and a test dispute, then commits', async () => {
  const world = h.createWorld({ files: { 'src/a.js': source(1), 'test/base.test.js': BASE_TEST }, plan: h.planText({ front: FRONT, cards: [card('a', { paths: ['src/a.js', 'test/a.test.js', 'test/a-loads.test.js'] })] }) });
  const head = world.main.head();
  // Each of the first five rounds is wrong in its own way, as the real test run says.
  const WRONG = ["'alpha'", "'beta'", "'gamma'", "'delta'", "'epsilon'"];
  const outputs = [];
  const done = await world.run(world.start(), h.standardModels({
    override: (agent) => {
      if (agent.who !== 'a') return undefined;
      // One test of the card asks for 3, against the plan.
      // The name of the test holds the value it got, so each wrong round has other failing tests (rule 11).
      if (agent.role === 'write-tests') return firstPassing('a', { 'test/a.test.js': testOf('a', 3).replace("test('a is 3', ", "test(`a is 3, got ${require('../src/a.js')}`, ") })(agent);
      if (agent.role === 'repair-tests') return agent.writesUnproven(stillPassing('a', 'MARK-unproven-reason'));
      const attempt = /^attempt-(\d+)$/.exec(agent.role);
      if (attempt) {
        const n = Number(attempt[1]);
        const changed = agent.edit({ 'src/a.js': source(WRONG[n - 1] || 2) });
        const verified = agent.verify();
        if (n <= WRONG.length) {
          assert.notStrictEqual(verified.status, 0, verified.stdout);
          outputs.push(verified.stdout);
        }
        return h.built(verified, changed);
      }
      const diagnose = /^diagnose-(\d+)$/.exec(agent.role);
      if (diagnose) {
        if (Number(diagnose[1]) < WRONG.length) return { cause: `the value is wrong in round ${diagnose[1]}`, signature: 'value', suggestedFix: 'return the value of the plan', confidence: 'low', kind: 'fix' };
        return { cause: 'MARK-dispute the test asks for 3', signature: 'value', suggestedFix: 'correct the test', confidence: 'high', kind: 'test-correction', testMayBeWrong: true, wrongTests: [{ test: 'test/a.test.js::a is 3', why: 'the plan means 2', planReference: 'card a works' }] };
      }
      if (agent.role === 'correct-tests') {
        agent.edit({ 'test/a.test.js': testOf('a', 2) });
        return { changed: true, tests: [{ test: 'test/a.test.js::a is 3', verdict: 'corrected', was: '3', now: '2', why: 'MARK-corrected the plan means 2' }], summary: 'corrected' };
      }
      return undefined;
    },
  }), { maxCalls: 100 });

  assert.strictEqual(outputs.length, 5, done.result.summary);
  assert.strictEqual(new Set(outputs.map((o) => WRONG.find((w) => o.includes(w)))).size, 5, 'five distinct failures of the real test run');
  assert.ok(done.labels().includes('a:attempt-6') && !done.labels().includes('a:attempt-7'), done.labels().join(' '));
  assert.deepStrictEqual(statuses(done.result), { a: 'committed' }, done.result.summary);
  assert.deepStrictEqual(cardCommits(world, head), ['a']);
  assert.strictEqual(world.main.show('HEAD', 'src/a.js'), source(2));
  const report = finalReport(world, done.result);
  ready(world, done.result, report);
  const notes = notesOf(report);
  const has = (...parts) => assert.ok(notes.some((l) => parts.every((p) => l.includes(p))), `no note with ${parts.join(' and ')}:\n${report}`);
  has(rowOf(10).user, passingId('a'), 'MARK-unproven-reason');
  has(rowOf(13).user, 'test/a.test.js::a is 3', 'MARK-dispute');
  has(rowOf(12).user, 'test/a.test.js', 'MARK-corrected');
});

// ---- N5 ----------------------------------------------------------------------------------------

test('rule 19: N5 an unplanned host holds one card, its dependent waits and an independent card commits', async () => {
  const world = h.createWorld({ files: { 'src/a.js': source(1), 'src/b.js': source(1), 'src/c.js': source(1), 'test/base.test.js': BASE_TEST }, plan: h.planText({ front: FRONT, cards: [card('a'), card('b', { depends: ['a'] }), card('c')] }) });
  const head = world.main.head();
  const HOSTED = "const url = 'https://api.unplanned.test/x';\nmodule.exports = url ? 2 : 1;\n";
  const done = await world.run(world.start(), h.standardModels({
    cards: { a: { tests: work('a').tests, code: { 'src/a.js': HOSTED } }, c: work('c') },
  }), { maxCalls: 100 });
  assert.deepStrictEqual(statuses(done.result), { a: 'needs-decision', b: 'blocked', c: 'committed' }, done.result.summary);
  assert.match(done.result.cards.find((x) => x.card === 'a').reason, /calls the external host api\.unplanned\.test in src\/a\.js/);
  assert.deepStrictEqual(cardCommits(world, head), ['c']);
  assert.strictEqual(world.main.show('HEAD', 'src/a.js'), source(1));
  assert.strictEqual(world.main.show('uw/parked/f/a', 'src/a.js'), HOSTED, 'the held work is kept');
  assert.strictEqual(notices(world).filter((n) => n.kind === 'needs-decision').length, 1, JSON.stringify(notices(world)));
  // Rules 23 and 26: neither the final review nor the harvest starts, and b does not start.
  assert.deepStrictEqual(done.labels().filter((l) => /^(review|harvest)/.test(l) || l.startsWith('b:write') || l.startsWith('b:attempt')), []);
  const report = finalReport(world, done.result);
  assert.ok(section(report, 'Needs you').some((l) => l.startsWith('- a (needs-decision): ') && l.includes('api.unplanned.test')), report);
  assert.ok(notesOf(report).some((l) => l.startsWith('- card a: ') && l.includes(rowOf(19).user) && l.includes('needs your decision')), report);
  assert.match(section(report, 'Review').join('\n'), /Not run: waiting for a\b/, report);
  assert.match(section(report, 'Harvest').join('\n'), /Not run: waiting for a\b/, report);
  assert.match(report, /NOT REVIEWED/);
  assert.doesNotMatch(lastFinished(world).action, /then merge/);
});

// ---- N6 ----------------------------------------------------------------------------------------

// Green before the run. When card a is built it fails until src/c.js says "agreed". It imports nothing, so no related
// run picks it: only a full run meets it.
const WHOLE = [
  "const fs = require('node:fs');",
  "require('node:test')('the whole branch agrees', () => {",
  "  if (fs.readFileSync('src/a.js', 'utf8').includes('2')) require('node:assert').match(fs.readFileSync('src/c.js', 'utf8'), /agreed/);",
  '});',
  '',
].join('\n');

test('rule 27: N6 the end of a run repairs a red full suite and one that stays red is not ready', async () => {
  for (const repairs of [true, false]) {
    const world = h.createWorld({ files: { 'src/a.js': source(1), 'src/c.js': source("'broken'"), 'test/whole.test.js': WHOLE }, plan: h.planText({ front: FRONT, cards: [card('a', { paths: ['src/a.js', 'src/c.js', 'test/a.test.js'] })] }) });
    const head = world.main.head();
    let fixes = 0;
    const done = await world.run(world.start(), h.standardModels({
      cards: { a: work('a') },
      override: (agent) => {
        if (/^full-suite.*:diagnose$/.test(agent.label)) return { cause: 'the branch does not agree with itself', signature: 'whole', suggestedFix: 'make c agree', confidence: 'high', kind: 'fix' };
        if (!/^full-suite:fix-\d+$/.test(agent.label)) return undefined;
        fixes += 1;
        assert.ok(fixes < 4, 'a fourth fix agent');
        if (!repairs) {
          h.failedRun(world, ['the whole branch agrees'], { sh: (c) => agent.sh(c) });
          return { green: false, filesChanged: [], summary: 'it stays red', failureOutput: 'not ok 1 - the whole branch agrees' };
        }
        const changed = agent.edit({ 'src/c.js': source("'agreed'") });
        return h.built(agent.verify({ targeted: 'node --test' }), changed);
      },
    }), { maxCalls: 120 });
    assert.deepStrictEqual(statuses(done.result), { a: 'committed' }, done.result.summary);
    const report = finalReport(world, done.result);
    if (repairs) {
      assert.strictEqual(done.result.stopped, undefined, done.result.summary);
      assert.strictEqual(world.main.show('HEAD', 'src/c.js'), source("'agreed'"));
      assert.match(done.result.fullSuite.text, /^Full suite: passed after 1 fix round/);
      assert.ok(notesOf(report).some((l) => l.includes('Full suite: passed after 1 fix round')), report);
      ready(world, done.result, report);
    } else {
      assert.strictEqual(world.main.show('HEAD', 'src/c.js'), source("'broken'"));
      assert.deepStrictEqual(cardCommits(world, head), ['a']);
      assert.match(done.result.summary, /NOT READY TO MERGE[^.]*full suite is not green/);
      assert.match(report, /^\*\*Do not merge this branch yet\.\*\*.*full suite is not green/m, report);
      assert.ok(notesOf(report).some((l) => l.includes('FULL SUITE NOT GREEN')), report);
      assert.match(lastFinished(world).action, /do not merge yet/);
      assert.doesNotMatch(lastFinished(world).action, /then merge/);
    }
  }
});

test('rule 24: N6 an old test result at a card commit is retried and the run finishes', async () => {
  const world = h.createWorld({ files: { 'src/a.js': source(1), 'test/base.test.js': BASE_TEST }, plan: h.planText({ front: FRONT, cards: [card('a')] }) });
  const head = world.main.head();
  const LATER = `${source(2)}// written after the tests ran\n`;
  let commits = 0;
  const done = await world.run(world.start(), h.standardModels({ cards: { a: work('a') } }), {
    before: ({ commands }) => {
      if (commands.some((c) => / card-(commit|close) /.test(c)) && ++commits === 1) world.main.write('src/a.js', LATER);
    },
    maxCalls: 100,
  });
  assert.deepStrictEqual(statuses(done.result), { a: 'committed' }, done.result.summary);
  assert.strictEqual(done.commands.filter((c) => c.label.startsWith('a:') && / card-(commit|close) /.test(c.command)).length, 2, 'the refused commit (inside the close step) and one retry');
  assert.deepStrictEqual(cardCommits(world, head), ['a']);
  assert.strictEqual(world.main.show('HEAD', 'src/a.js'), LATER);
  const report = finalReport(world, done.result);
  ready(world, done.result, report);
  assert.strictEqual(notesOf(report).filter((l) => l.includes(rowOf(24).user) && l.includes('tests ran again')).length, 1, report);
});
