'use strict';
// PLAN-host-practice-four-changes, card v5: prepare reports an empty review-when selection (codeReviewPointer) and
// the final review still has security; the pointer never stands in for the review.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const CLI = path.resolve(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow', 'experts', 'experts.js');
const made = [];
test.after(() => made.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

function git(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout;
}

// A temp repo with one commit and the given files added, staged, not committed.
function repoWith(files) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uw-pointer-')));
  made.push(dir);
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@localhost');
  git(dir, 'config', 'user.name', 't');
  git(dir, 'config', 'core.autocrlf', 'false');
  fs.writeFileSync(path.join(dir, 'base.txt'), 'base\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  git(dir, 'add', '-A');
  return dir;
}

function cli(dir, ...args) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8' });
  return r;
}

function prepared(dir, ...extra) {
  const r = cli(dir, 'prepare', '--range', 'working', ...extra);
  assert.strictEqual(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

test('prepare: no plan and a docs-only change gives an empty selection, the pointer, and security in the final review', () => {
  const out = prepared(repoWith({ 'docs/notes.md': '# Notes\n\nplain words\n' }));
  assert.deepStrictEqual(out.reviewSelected, []);
  assert.strictEqual(out.codeReviewPointer, true);
  assert.ok(out.experts.includes('security'), `experts: ${out.experts}`);
});

test('prepare: no plan and a change that matches a review-when gives no pointer, and security is in the list', () => {
  const out = prepared(repoWith({ 'cert.pem': 'x\n' }));
  assert.deepStrictEqual(out.reviewSelected, ['security']);
  assert.strictEqual(out.codeReviewPointer, false);
  assert.ok(out.experts.includes('security'), `experts: ${out.experts}`);
});

// prepare does not read the plan: the plan condition lives in commands/review.md, so the field stays true here.
test('prepare: --plan with the same docs-only change leaves the pointer to the review text, and security is in the list', () => {
  const dir = repoWith({ 'docs/notes.md': '# Notes\n\nplain words\n', 'PLAN-x.md': '# Plan\n' });
  const out = prepared(dir, '--plan', 'PLAN-x.md');
  assert.deepStrictEqual(out.reviewSelected, []);
  const review = fs.readFileSync(path.resolve(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow', 'commands', 'review.md'), 'utf8');
  assert.match(review, /no plan and `reviewSelected` in `prepare.json` is empty \(`codeReviewPointer` is true\)/);
  assert.match(review, /With a plan, or any name in `reviewSelected`, say nothing of it/);
  assert.ok(out.experts.includes('security'), `experts: ${out.experts}`);
});

test('the pointer is not the review: with the pointer true, the final review still has security and the commit check keeps the selectors', () => {
  const dir = repoWith({ 'data/rows.csv': 'a,b\n' });
  const final = prepared(dir);
  assert.strictEqual(final.codeReviewPointer, true);
  assert.ok(final.experts.includes('security'), `experts: ${final.experts}`);
  const delta = prepared(dir, '--delta');
  assert.deepStrictEqual(delta.reviewSelected, []);
  assert.deepStrictEqual(delta.experts, []);
});
