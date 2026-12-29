'use strict';

// PLAN-a-smaller-plugin-with-fewer-stops.md, card v-lessons (G12): a finished run has its lessons as the last commits of
// the run branch, is still reported as reviewed and tested, and the user can drop one lesson.
//
// What is real: run-start, the run script, every command step, run-finish, verify.js, git, the report and the commit check,
// in temporary repositories (lib/run-harness.js). Only the model roles are fakes.

const test = require('node:test');
const assert = require('node:assert');
const h = require('./lib/run-harness.js');

const source = (value) => `module.exports = ${value};\n`;
const FILES = {
  'src/a.js': source(1),
  'test/base.test.js': "require('node:test')('base', () => {});\n",
  'AGENTS.md': '# Rules\n\n## Gotchas\n\n- Old one.\n',
};
const CARD = { name: 'a', paths: ['src/a.js', 'test/a.test.js'] };
const WORK = {
  tests: { 'test/a.test.js': "const test = require('node:test');\nconst assert = require('node:assert');\ntest('a is 2', () => assert.strictEqual(require('../src/a.js'), 2));\n" },
  code: { 'src/a.js': source(2) },
};
const FIXED = `// fixed by the review\n${source(2)}`;
const FINDING = { file: 'src/a.js', line: 1, what: 'a fault', howItFails: 'it gives the wrong value', confidence: 'high', severity: 'high' };
const LESSONS = [
  { destination: 'gotcha', path: 'AGENTS.md', text: '- L-GOTCHA beware.', source: 'card a', rationale: 'seen twice' },
  { destination: 'progress', path: 'progress.md', text: '- L-FAULT stays open.', source: 'card a', rationale: 'open fault' },
];
const MARKS = { 'AGENTS.md': 'L-GOTCHA', 'progress.md': 'L-FAULT' };

const lessons = (agent) => (agent.label === 'harvest' ? { proposals: LESSONS, discarded: [] } : undefined);

/** One run with one card, one review fix and two lessons, then `between` and run-finish. */
async function finishedRun(between = () => {}, finding = FINDING) {
  const world = h.createWorld({ files: FILES, plan: h.planText({ front: { test_command: 'node --test', test_related_command: 'node --test {tests}' }, cards: [CARD] }) });
  const done = await world.run(world.start(), h.standardModels({ cards: { a: WORK }, findings: { correctness: [finding] }, fix: { 'src/a.js': FIXED }, override: lessons }));
  between(world);
  const finished = world.finish(done.result);
  return { world, done, report: world.main.read(finished.report).replace(/\\/g, '') };
}

/** The commits of the run branch, newest first. */
const branchCommits = (world) => world.main.git('log', '--format=%H', 'main..uw/run/f').split('\n').filter(Boolean);
/** `[{ id, file }]`: the lesson commits as the report lists them. */
function listed(report) {
  return Object.entries(MARKS).map(([file, mark]) => {
    const line = report.split('\n').find((l) => l.includes(mark) && l.includes(file)) || '';
    const id = (/\b[0-9a-f]{7,40}\b/.exec(line) || [])[0];
    assert.ok(id, `the report lists no commit for ${mark} of ${file}:\n${report}`);
    return { id, file };
  });
}
const isStep = (call) => Boolean(call.schema && (call.schema.required || [])[0] === 'outputs');
const reviewers = (ran) => ran.calls.filter((c) => /^(review|review-fix|review-fixups(-\d+)?):/.test(c.label) && !isStep(c)).map((c) => c.label);
const fullRuns = (ran) => ran.labels().filter((l) => /^full-suite.*:run$/.test(l));

test('a finished run ends with its lesson commits', async () => {
  const { world, report } = await finishedRun();
  const commits = branchCommits(world);
  const newest = commits.slice(0, LESSONS.length);
  assert.deepStrictEqual(newest.map((c) => world.main.filesOf(c).join(' ')).sort(), Object.keys(MARKS).sort(), 'the newest commits each change one document');

  const earlier = commits.slice(LESSONS.length);
  const withA = earlier.filter((c) => world.main.filesOf(c).includes('src/a.js'));
  assert.strictEqual(withA.length, 2, 'the commit of the card and the commit of the fix are before the lessons');
  assert.strictEqual(world.main.show(withA[0], 'src/a.js'), FIXED, 'the fix');
  assert.strictEqual(world.main.show(withA[1], 'src/a.js'), source(2), 'the card');

  for (const { id, file } of listed(report)) {
    const full = world.main.git('rev-parse', '--verify', `${id}^{commit}`);
    assert.ok(newest.includes(full), `${id} is one of the newest commits of the run branch`);
    assert.deepStrictEqual(world.main.filesOf(full), [file], `${id} is the lesson of ${file}`);
  }
});

test('lesson commits keep the review and the full run valid', async () => {
  const { world, done, report } = await finishedRun();
  const head = world.main.head();
  assert.deepStrictEqual(world.main.filesOf(head).filter((f) => f in MARKS).length, 1, 'the branch ends on a lesson');
  assert.match(report, /Reviewed by the experts at [0-9a-f]+/);
  assert.match(report, /Full suite: passed/);
  assert.doesNotMatch(report, /NOT REVIEWED|NOT READY/);
  const check = world.cli(['check', '--range', `${done.result.base}..HEAD`]);
  assert.strictEqual(check.status, 0, check.stdout + check.stderr);
  assert.strictEqual(check.json.passedOver.filter((l) => / harvest: /.test(l)).length, 2, 'the check names the two lesson commits it passed over');

  const again = await world.run(world.start({ resume: true }), h.standardModels({ cards: { a: WORK }, override: lessons }));
  assert.deepStrictEqual(reviewers(again), [], 'no reviewer');
  assert.deepStrictEqual(fullRuns(again), [], 'no full run');
  assert.ok(!again.labels().includes('harvest'), `no second lessons step: ${again.labels().join(' ')}`);
  world.finish(again.result);
  assert.strictEqual(world.main.git('log', '--format=%H', `${head}..HEAD`, '--', ...Object.keys(MARKS)), '', 'no new lesson commit');
  assert.doesNotMatch(String(again.result.summary), /NOT REVIEWED|NOT READY/);
});

test('code committed between the review and run-finish is not recorded as reviewed', async () => {
  const { world, done, report } = await finishedRun((w) => {
    w.main.write('src/a.js', `// changed by hand\n${FIXED}`);
    w.main.commit('a change by hand');
  });
  assert.match(report, /NOT REVIEWED: work was committed after the review of [0-9a-f]+/);
  assert.doesNotMatch(report, /Reviewed by the experts at/);
  assert.notStrictEqual(world.cli(['check', '--range', `${done.result.base}..HEAD`]).status, 0);

  const again = await world.run(world.start({ resume: true }), h.standardModels({ cards: { a: WORK } }));
  assert.ok(reviewers(again).includes('review:correctness'), `the review runs again: ${again.labels().join(' ')}`);
  assert.notDeepStrictEqual(fullRuns(again), [], `the full run is made again: ${again.labels().join(' ')}`);
});

test('a review held by an open finding is not kept when work was committed after it', async () => {
  // The finding is outside the files of the run, so no agent fixes it and it stays open.
  const outside = { ...FINDING, file: 'other/x.js' };
  const heldOf = (world) => JSON.parse(world.main.read('.ultimate-workflow/run/f/run.json')).heldReview;
  const kept = await finishedRun(undefined, outside);
  assert.ok(heldOf(kept.world), 'with no other commit the review is kept for the resume');

  const { world, report } = await finishedRun((w) => {
    w.main.write('src/a.js', source(5));
    w.main.commit('a change by hand');
  }, outside);
  assert.strictEqual(heldOf(world), undefined);
  assert.match(report, /NOT REVIEWED: work was committed after the review of [0-9a-f]+\. NOT READY TO MERGE: .*other\/x\.js/);
});

test('a code commit after the lessons makes the review old', async () => {
  const { world } = await finishedRun();
  world.main.write('src/a.js', `// changed by hand\n${FIXED}`);
  world.main.commit('a change by hand');

  const again = await world.run(world.start({ resume: true }), h.standardModels({ cards: { a: WORK } }));
  assert.ok(reviewers(again).includes('review:correctness'), `the review runs again: ${again.labels().join(' ')}`);
  assert.notDeepStrictEqual(fullRuns(again), [], `the full run is made again: ${again.labels().join(' ')}`);
});

test('one lesson can be dropped', async () => {
  const { world, done, report } = await finishedRun();
  // The older of the two, so that the revert has a later lesson on top of it.
  const order = branchCommits(world);
  const at = (l) => order.indexOf(world.main.git('rev-parse', l.id));
  const [newer, older] = listed(report).sort((a, b) => at(a) - at(b));
  const otherText = world.main.read(newer.file);

  world.main.git('revert', '--no-edit', older.id);

  assert.ok(!world.main.exists(older.file) || !world.main.read(older.file).includes(MARKS[older.file]), 'the dropped lesson is gone');
  assert.strictEqual(world.main.read(newer.file), otherText, 'the other lesson stays');
  assert.ok(otherText.includes(MARKS[newer.file]));
  assert.strictEqual(world.main.read('src/a.js'), FIXED, 'the work of the card and its fix stays');
  assert.ok(world.main.exists('test/a.test.js'));
  const check = world.cli(['check', '--range', `${done.result.base}..HEAD`]);
  assert.strictEqual(check.status, 0, `the review still counts: ${check.stdout}${check.stderr}`);
});
