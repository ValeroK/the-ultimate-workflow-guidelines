'use strict';

// PLAN-a-smaller-plugin-with-fewer-stops.md, card lessons (G12). The lessons of a run are committed once for one result,
// on the run branch; a later session of the same feature commits its own new lessons; no lesson branch is made.
//
// What is real: run-start, the run script, every command step, run-finish, verify.js and git in temporary repositories
// (lib/run-harness.js). Only the model roles are fakes.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const h = require('./lib/run-harness.js');

const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const CLI = path.join(PLUGIN, 'experts', 'experts.js');
const made = [];
process.on('exit', () => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});
const git = (cwd, ...a) => {
  const r = spawnSync('git', a, { cwd, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
const write = (dir, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};
const cli = (cwd, ...a) => spawnSync(process.execPath, [CLI, ...a], { cwd, encoding: 'utf8', env: { ...process.env } });
const last = (r) => JSON.parse(r.stdout.trim().split(/\r?\n/).pop());

function repo() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uw-harv-')));
  made.push(dir);
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@t');
  git(dir, 'config', 'user.name', 't');
  write(dir, '.gitignore', '.ultimate-workflow/\n');
  write(dir, 'AGENTS.md', '# Rules\n\n## Gotchas\n\n- Old one.\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  write(dir, '.ultimate-workflow/run/calc/harvest.json', JSON.stringify([{ destination: 'gotcha', path: 'AGENTS.md', text: '- A new lesson.', source: 'card 1', rationale: 'r' }]));
  return dir;
}
const harvest = (dir, feature = 'calc') => cli(dir, 'harvest-branch', '--feature', feature, '--from', `.ultimate-workflow/run/${feature}/harvest.json`);

test('harvest: the last output line keeps ok, commits and reason', () => {
  const dir = repo();
  const r = last(harvest(dir));
  for (const k of ['ok', 'commits']) assert.ok(k in r, k);
  assert.ok(Array.isArray(r.commits));
  const bad = last(cli(dir, 'harvest-branch', '--feature', 'other', '--from', 'nope.json'));
  assert.strictEqual(bad.ok, false);
});

test('run.json has one writer: a harvest write keeps reviewedHead and pendingFindings', () => {
  const dir = repo();
  write(dir, '.ultimate-workflow/run/calc/run.json', JSON.stringify({ feature: 'calc', reviewedHead: 'abc123', pendingFindings: [{ what: 'x' }] }));
  assert.strictEqual(last(harvest(dir)).ok, true);
  const state = JSON.parse(fs.readFileSync(path.join(dir, '.ultimate-workflow', 'run', 'calc', 'run.json'), 'utf8'));
  assert.strictEqual(state.reviewedHead, 'abc123');
  assert.deepStrictEqual(state.pendingFindings, [{ what: 'x' }]);
});

// ---- a whole run, then run-finish ----

const source = (value) => `module.exports = ${value};\n`;
const testOf = (name) => `const test = require('node:test');\nconst assert = require('node:assert');\ntest('${name} is 2', () => assert.strictEqual(require('../src/${name}.js'), 2));\n`;
const FILES = {
  'src/a.js': source(1),
  'src/b.js': source(1),
  'test/base.test.js': "require('node:test')('base', () => {});\n",
  'AGENTS.md': '# Rules\n\n## Gotchas\n\n- Old one.\n',
};
const FRONT = { test_command: 'node --test', test_related_command: 'node --test {tests}' };
const card = (name) => ({ name, paths: [`src/${name}.js`, `test/${name}.test.js`] });
const work = (name) => ({ tests: { [`test/${name}.test.js`]: testOf(name) }, code: { [`src/${name}.js`]: source(2) } });

const gotcha = (mark) => ({ destination: 'gotcha', path: 'AGENTS.md', text: `- ${mark} beware.`, source: 'card a', rationale: 'seen twice' });
const fault = (mark) => ({ destination: 'progress', path: 'progress.md', text: `- ${mark} stays open.`, source: 'card a', rationale: 'open fault' });
const lessons = (...proposals) => (agent) => (agent.label === 'harvest' ? { proposals, discarded: [] } : undefined);

const newWorld = () => h.createWorld({ files: FILES, plan: h.planText({ front: FRONT, cards: [card('a')] }) });
const runOf = (world, { override, findings } = {}) => world.run(world.start(), h.standardModels({ cards: { a: work('a') }, override, findings }));

/** run-finish of one result, as often as a test asks. */
function finish(world, result) {
  world.main.write('.ultimate-workflow/run/output.json', JSON.stringify({ result }));
  return world.cli(['run-finish', '--output', '.ultimate-workflow/run/output.json', '--plan', world.planFile]);
}
/** The commits of the run branch that change `file`, newest first. */
const commitsOf = (world, file) => world.main.git('log', '--format=%H', 'main..uw/run/f', '--', file).split('\n').filter(Boolean);
const times = (world, file, mark) => (world.main.exists(file) ? world.main.read(file).split(mark).length - 1 : 0);
const stateOf = (world) => JSON.parse(world.main.read('.ultimate-workflow/run/f/run.json'));
/** A git hook that refuses each commit of `file`; returns what removes it. */
function refuse(world, file) {
  const hook = path.join(world.main.dir, '.git', 'hooks', 'pre-commit');
  fs.mkdirSync(path.dirname(hook), { recursive: true });
  fs.writeFileSync(hook, `#!/bin/sh\nif git diff --cached --name-only | grep -qx '${file}'; then echo 'refused by the test hook' >&2; exit 1; fi\n`, { mode: 0o755 });
  return () => fs.rmSync(hook);
}

test('lessons are committed once for one result', async () => {
  const two = lessons(gotcha('L-AGENTS'), fault('L-PROGRESS'));
  const once = (world) => {
    for (const [file, mark] of [['AGENTS.md', 'L-AGENTS'], ['progress.md', 'L-PROGRESS']]) {
      assert.strictEqual(commitsOf(world, file).length, 1, `one commit of ${file} on the run branch`);
      assert.strictEqual(times(world, file, mark), 1, `${mark} is one time in ${file}`);
    }
  };

  const world = newWorld();
  const done = await runOf(world, { override: two });
  finish(world, done.result);
  finish(world, done.result);
  once(world);

  const second = newWorld();
  const ran = await runOf(second, { override: two });
  const allow = refuse(second, 'progress.md');
  finish(second, ran.result);
  assert.strictEqual(commitsOf(second, 'AGENTS.md').length, 1, 'the first destination is committed');
  assert.strictEqual(commitsOf(second, 'progress.md').length, 0, 'the hook refused the second one');
  assert.ok(!stateOf(second).harvestedHead, 'the lessons are not recorded as done');
  allow();
  finish(second, ran.result);
  once(second);
  const report = second.main.read('.ultimate-workflow/run/f/report.md');
  for (const file of ['AGENTS.md', 'progress.md']) assert.ok(report.includes(commitsOf(second, file)[0].slice(0, 12)), `the report names the lesson commit of ${file}`);
});

test('old lesson branches are left alone', async () => {
  const world = newWorld();
  const branches = ['uw/harvest/f', 'uw/harvest/g'];
  for (const b of branches) world.main.git('branch', b);
  const shas = () => branches.map((b) => world.main.git('rev-parse', b));
  const before = shas();
  const done = await runOf(world, { override: lessons(gotcha('L-AGENTS')) });
  const report = world.main.read(world.finish(done.result).report);
  assert.deepStrictEqual(shas(), before, 'both branches still point at the same commits');
  assert.doesNotMatch(report.replace(/\\/g, ''), /uw\/harvest\/|Open harvest branches/i, 'the report lists no open lesson branch');
  assert.strictEqual(commitsOf(world, 'AGENTS.md').length, 1, 'the lesson is on the run branch');
});

test('a second run-finish after a lessons failure keeps the saved review valid', async () => {
  const world = newWorld();
  const finding = { file: 'src/b.js', line: 1, what: 'a fault', howItFails: 'it gives the wrong value', confidence: 'high', severity: 'high' };
  const override = (agent) => (/^review-fix:\d+$/.test(agent.label) ? null : lessons(gotcha('L-AGENTS'))(agent));
  const done = await runOf(world, { override, findings: { correctness: [finding] } });
  assert.match(done.result.summary, /NOT READY TO MERGE: 1 blocking finding/, done.result.summary);
  const allow = refuse(world, 'AGENTS.md');
  finish(world, done.result);
  assert.strictEqual(commitsOf(world, 'AGENTS.md').length, 0, 'the lesson commit failed');
  assert.ok(stateOf(world).heldReview, 'the review is saved');
  allow();
  const finished = finish(world, done.result).json;
  assert.strictEqual(commitsOf(world, 'AGENTS.md').length, 1, 'the second call commits the lesson');
  const id = (/resolve --id ([0-9a-f]{10})/.exec(world.main.read(finished.report)) || [])[1];
  assert.ok(id, 'the report names the id of the finding');
  assert.strictEqual(world.cli(['resolve', '--id', id, '--reason', 'the user leaves it open']).status, 0);
  const again = await world.run(world.start({ resume: true }), h.standardModels({ cards: { a: work('a') }, override: lessons() }));
  const reviewers = again.calls.filter((c) => /^(review|review-fix):/.test(c.label) && !(c.schema && (c.schema.required || [])[0] === 'outputs'));
  assert.deepStrictEqual(reviewers.map((c) => c.label), [], 'no reviewer is asked');
  assert.doesNotMatch(String(again.result.summary), /NOT READY|NOT REVIEWED/, again.result.summary);
});

test('a later session of the same feature commits its new lessons', async () => {
  const world = newWorld();
  const first = await runOf(world, { override: lessons(gotcha('L-ONE')) });
  world.finish(first.result);
  assert.strictEqual(commitsOf(world, 'AGENTS.md').length, 1, 'session one committed its lesson');

  // One more card in the same plan, confirmed by the user.
  const plan = world.main.read(world.planFile)
    .replace('\n## Tests\n\n', '- b: card b\n  paths: src/b.js, test/b.test.js\n\n## Tests\n\n### b: card b\n- card b works\n\n');
  world.main.write(world.planFile, plan);
  world.confirm();
  world.main.commit('one more card');
  const second = await world.run(world.start({ resume: true }), h.standardModels({ cards: { a: work('a'), b: work('b') }, override: lessons(gotcha('L-TWO')) }));
  world.finish(second.result);

  const now = commitsOf(world, 'AGENTS.md');
  assert.strictEqual(now.length, 2, 'one new lesson commit');
  assert.strictEqual(times(world, 'AGENTS.md', 'L-ONE'), 1);
  assert.strictEqual(times(world, 'AGENTS.md', 'L-TWO'), 1);
  const cardCommit = commitsOf(world, 'src/b.js')[0];
  assert.ok(cardCommit, 'the new card is committed');
  world.main.git('merge-base', '--is-ancestor', cardCommit, now[0]);
});
