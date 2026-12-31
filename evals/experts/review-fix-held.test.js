'use strict';

// PLAN-a-smaller-plugin-with-fewer-stops.md, card v-aside (G2, G3): a review fix that needs a decision is held on its own
// branch, the other fixes go on, and the run says what is still open, also after a resume.
//
// What is real: run-start, the run script, every command step, verify.js, git, record, the report and the commit check, in
// temporary repositories (lib/run-harness.js). Only the model roles are fakes.

const test = require('node:test');
const assert = require('node:assert');
const h = require('./lib/run-harness.js');

const source = (value) => `module.exports = ${value};\n`;
const pkg = (more = {}) => `${JSON.stringify({ name: 'x', version: '1.0.0', dependencies: {}, ...more }, null, 2)}\n`;
const FILES = {
  'src/a.js': source(1),
  'src/b.js': source(1),
  'src/c.js': source(1),
  'src/d.js': source(1),
  'package.json': pkg(),
  'test/base.test.js': "require('node:test')('base', () => {});\n",
};
const CARD = { name: 'a', paths: ['src/a.js', 'src/b.js', 'src/c.js', 'src/d.js', 'package.json', 'test/a.test.js'] };
const WORK = {
  tests: { 'test/a.test.js': "const test = require('node:test');\nconst assert = require('node:assert');\ntest('a is 2', () => assert.strictEqual(require('../src/a.js'), 2));\n" },
  code: { 'src/a.js': source(2) },
};

const finding = (file, extra = {}) => ({ file, line: 1, what: `a fault in ${file}`, howItFails: 'it gives the wrong value', confidence: 'high', severity: 'high', ...extra });
const needs = (mark) => ({ decisions: [{ what: `${mark} adds a cache`, major: true }] });
/** The edit of a fix: the file, with a comment on top. */
const changed = (file, mark) => ({ files: { [file]: `// ${mark}\n${source(1)}` } });

function setup() {
  const world = h.createWorld({ files: FILES });
  world.main.write(world.planFile, h.planText({ front: { test_command: 'node --test', test_related_command: 'node --test {tests}', experts: '[quality]' }, cards: [CARD] }));
  world.confirm();
  world.main.commit('the confirmed plan');
  return world;
}

/** One session with these review findings. `edits[file]` is what the fix of that file writes and answers. */
function session(world, findings, edits, start, more = {}) {
  return world.run(start || world.start(), h.standardModels({
    cards: { a: WORK },
    findings: { correctness: findings },
    override: (agent) => {
      if (!/^review-fix:\d+$/.test(agent.label)) return undefined;
      const file = Object.keys(edits).find((f) => agent.prompt.includes(`at ${f}:1`));
      assert.ok(file, `a fix of a file the test does not expect: ${agent.prompt}`);
      const written = agent.edit(edits[file].files);
      return h.built(agent.verify({ targeted: 'node --test' }), written, edits[file].answer);
    },
  }), { maxCalls: 120, ...more });
}

const reportOf = (world, done) => world.main.read(world.finish(done.result).report);
/** The one line of the report that holds `mark`, without the escapes of the report. */
function lineOf(report, mark) {
  const found = report.split('\n').filter((l) => l.includes(mark)).map((l) => l.replace(/\\/g, ''));
  assert.ok(found.length > 0, `the report does not name ${mark}:\n${report}`);
  return found.join('\n');
}
/** The report names the finding with file and line, the decision and the branch, together. */
function names(report, mark, where, branch) {
  const line = lineOf(report, mark);
  for (const part of [where, `${mark} adds a cache`, branch]) assert.ok(line.includes(part), `no "${part}" in: ${line}`);
}
/** The branches that hold work set aside: every uw/ branch but the run branch and the lessons. */
const sideBranches = (world) => world.main.git('for-each-ref', '--format=%(refname:short)', 'refs/heads/uw/').split('\n').filter((b) => b && b !== 'uw/run/f' && !b.startsWith('uw/harvest/'));
/** The side branch that holds `text` in `file`. */
function branchWith(world, file, text) {
  const found = sideBranches(world).filter((b) => world.main.show(b, file) === text);
  assert.strictEqual(found.length, 1, `one side branch holds the edit of ${file}: ${sideBranches(world).join(' ')}`);
  return found[0];
}
/** The run branch and the folder hold `text` in `file`. */
function holds(world, file, text) {
  assert.strictEqual(world.main.show('HEAD', file), text, `${file} on the run branch`);
  assert.strictEqual(world.main.read(file), text, `${file} in the folder`);
}
const fullRan = (done) => done.labels().some((l) => /^full-suite.*:run$/.test(l));

const B_HELD = changed('src/b.js', 'held');
const C_FIXED = changed('src/c.js', 'fixed');
const ONE_HELD = { 'src/b.js': { ...B_HELD, answer: needs('MARK-DECISION') }, 'src/c.js': C_FIXED };
const TWO = () => [finding('src/b.js'), finding('src/c.js')];

test('a declared decision in a review fix does not stop the run', async () => {
  const world = setup();
  const done = await session(world, TWO(), ONE_HELD);
  assert.strictEqual(done.result.stopped, undefined, done.result.summary);
  assert.ok(fullRan(done), `the full test run: ${done.labels().join(' ')}`);
  assert.ok(done.labels().includes('harvest'), `the lessons step: ${done.labels().join(' ')}`);
  assert.match(done.result.summary, /NOT READY TO MERGE/);
  holds(world, 'src/c.js', C_FIXED.files['src/c.js']);
  holds(world, 'src/b.js', source(1));
  const branch = branchWith(world, 'src/b.js', B_HELD.files['src/b.js']);
  names(reportOf(world, done), 'MARK-DECISION', 'src/b.js:1', branch);

  const again = await session(world, TWO(), ONE_HELD, world.start({ resume: true }));
  assert.match(again.result.summary, /NOT READY TO MERGE/);
  names(reportOf(world, again), 'MARK-DECISION', 'src/b.js:1', branch);
  assert.deepStrictEqual(sideBranches(world), [branch], 'no second side branch');
});

test('a lost answer of the command that sets a fix aside is read back, and the run goes on', async () => {
  const world = setup();
  const cut = (step, outputs) => outputs.map((o) => (/ fix-aside /.test(o.command) ? { ...o, output: '{"ok":tr' } : o));
  const done = await session(world, TWO(), ONE_HELD, undefined, { relay: cut });
  assert.strictEqual(done.result.stopped, undefined, done.result.summary);
  names(reportOf(world, done), 'MARK-DECISION', 'src/b.js:1', branchWith(world, 'src/b.js', B_HELD.files['src/b.js']));
});

test('a decision that only code finds in a review fix is held too', async () => {
  const world = setup();
  const added = pkg({ dependencies: { 'left-pad': '1.3.0' } });
  const done = await session(world, TWO(), { 'src/b.js': { files: { ...B_HELD.files, 'package.json': added } }, 'src/c.js': C_FIXED });
  assert.strictEqual(done.result.stopped, undefined, done.result.summary);
  branchWith(world, 'package.json', added);
  assert.strictEqual(world.main.git('log', '-S', 'left-pad', '--format=%H %s', 'HEAD', '--', 'package.json'), '', 'no commit of the run branch holds the package');
  holds(world, 'package.json', pkg());
  holds(world, 'src/b.js', source(1));
  holds(world, 'src/c.js', C_FIXED.files['src/c.js']);
});

test('two held fixes keep two branches', async () => {
  const world = setup();
  const c = changed('src/c.js', 'held too');
  const d = changed('src/d.js', 'fixed');
  const done = await session(world, [finding('src/b.js'), finding('src/c.js'), finding('src/d.js')], {
    'src/b.js': { ...B_HELD, answer: needs('MARK-DECISION-B') },
    'src/c.js': { ...c, answer: needs('MARK-DECISION-C') },
    'src/d.js': d,
  });
  assert.strictEqual(done.result.stopped, undefined, done.result.summary);
  const first = branchWith(world, 'src/b.js', B_HELD.files['src/b.js']);
  const second = branchWith(world, 'src/c.js', c.files['src/c.js']);
  assert.notStrictEqual(first, second);
  assert.strictEqual(sideBranches(world).length, 2, sideBranches(world).join(' '));
  holds(world, 'src/b.js', source(1));
  holds(world, 'src/c.js', source(1));
  holds(world, 'src/d.js', d.files['src/d.js']);
  const report = reportOf(world, done);
  names(report, 'MARK-DECISION-B', 'src/b.js:1', first);
  names(report, 'MARK-DECISION-C', 'src/c.js:1', second);
});

test('a fix held in a later session gets a new branch', async () => {
  const world = setup();
  const one = await session(world, [finding('src/b.js')], { 'src/b.js': ONE_HELD['src/b.js'] });
  const first = branchWith(world, 'src/b.js', B_HELD.files['src/b.js']);
  const firstAt = world.main.git('rev-parse', first);
  world.finish(one.result);
  world.main.write('src/e.js', source(3));
  world.main.commit('a change by hand');

  const later = changed('src/b.js', 'held again');
  const done = await session(world, TWO(), { 'src/b.js': { ...later, answer: needs('MARK-LATER') }, 'src/c.js': C_FIXED }, world.start({ resume: true }));
  assert.strictEqual(done.result.stopped, undefined, done.result.summary);
  assert.strictEqual(world.main.git('rev-parse', first), firstAt, 'the first side branch moved');
  const second = branchWith(world, 'src/b.js', later.files['src/b.js']);
  assert.notStrictEqual(second, first);
  holds(world, 'src/b.js', source(1));
  holds(world, 'src/c.js', C_FIXED.files['src/c.js']);
  names(reportOf(world, done), 'MARK-LATER', 'src/b.js:1', second);
});

test('a held fix of a finding that does not block leaves the run ready', async () => {
  const world = setup();
  const done = await session(world, [finding('src/b.js', { severity: 'medium' })], { 'src/b.js': ONE_HELD['src/b.js'] });
  assert.strictEqual(done.result.stopped, undefined, done.result.summary);
  assert.match(done.result.fullSuite.text, /^Full suite: passed/, done.result.summary);
  assert.doesNotMatch(done.result.summary, /NOT READY|NOT REVIEWED/);
  const branch = branchWith(world, 'src/b.js', B_HELD.files['src/b.js']);
  names(reportOf(world, done), 'MARK-DECISION', 'src/b.js:1', branch);
});

test('the commit check and a later resume still see the finding of a held fix as open', async () => {
  const world = setup();
  const done = await session(world, TWO(), ONE_HELD);
  // The head of the recorded review: run-finish commits the plan on top of it.
  const range = `${done.result.base}..${world.main.head()}`;
  world.finish(done.result);
  const check = world.cli(['check', '--range', range]);
  assert.strictEqual(check.status, 1, check.stdout + check.stderr);
  assert.deepStrictEqual(check.json.open.map((f) => `${f.file}:${f.line}`), ['src/b.js:1'], check.line);

  const again = await session(world, [], {}, world.start({ resume: true }));
  assert.match(again.result.summary, /NOT READY TO MERGE: 1 blocking finding[^\n]*src\/b\.js:1/);
  assert.doesNotMatch(again.result.summary, /src\/c\.js:1/);
});
