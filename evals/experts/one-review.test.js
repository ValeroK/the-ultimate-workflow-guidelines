'use strict';

// PLAN-simplify, card one-review (the parts built in this branch). Fault 20: `prepare --range` listed the files of
// the working tree, not the files of the range it saved.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const CLI = path.join(PLUGIN, 'experts', 'experts.js');
const made = [];
process.on('exit', () => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});
const git = (cwd, ...a) => {
  const r = spawnSync('git', a, { cwd, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout;
};

test('fault 20: prepare --range lists files from the saved diff, not the working tree', () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uw-range-')));
  made.push(dir);
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@t');
  git(dir, 'config', 'user.name', 't');
  fs.writeFileSync(path.join(dir, 'base.js'), '1\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  fs.writeFileSync(path.join(dir, 'in-range.js'), '2\n');
  fs.writeFileSync(path.join(dir, 'gone.js'), '3\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'range');
  fs.rmSync(path.join(dir, 'gone.js')); // in the diff, deleted from the tree
  fs.writeFileSync(path.join(dir, 'only-in-tree.js'), '4\n'); // in the tree, not in the diff
  const r = spawnSync(process.execPath, [CLI, 'prepare', '--range', 'HEAD~1..HEAD'], { cwd: dir, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepStrictEqual([...out.files].sort(), ['gone.js', 'in-range.js']);
  assert.ok(fs.existsSync(out.diffFile), 'one saved diff location, which is the one named');
});

test('one review: the by-hand review and the run use one list of core lenses', () => {
  const experts = require(path.join(PLUGIN, 'experts', 'experts.js'));
  for (const name of ['review', 'run']) {
    const text = experts.assemblePhase(PLUGIN, name);
    assert.ok(text.includes('const CORE = CORE_LENSES'), name);
    assert.strictEqual(text.split("const CORE_LENSES = ['correctness', 'simplicity', 'surgical-scope', 'test-coverage']").length - 1, 1, name);
  }
});

// ---- review bounds, cost and labels (the run's per-card experts check, which is the shared section) ----

const { loadWorkflow } = require('../security-expert/lib/run-workflow.js');
const experts = require(path.join(PLUGIN, 'experts', 'experts.js'));
const AVAILABLE = experts.list(PLUGIN).experts;

function reviewArgs(over = {}) {
  return { range: 'working', available: AVAILABLE, experts: ['security'], diffFile: 'd.diff', expertsDir: '/p/experts', plan: 'PLAN-x.md', skills: {}, expertsOnly: true, ...over };
}

test('review cost: by hand with one expert the agent calls are the expert alone, with no recheck and no refuter', async () => {
  const labels = [];
  await loadWorkflow(path.join(PLUGIN, 'phases', 'review.js'))(reviewArgs(), (c) => {
    labels.push(c.label);
    return { findings: [], lensVerdict: 'clean' };
  });
  assert.deepStrictEqual(labels, ['security'], 'no lens in an experts-only review, no refuter with no findings');
  const baseline = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', '4.8.0', 'recorded', 'review-call-counts.json'), 'utf8'));
  const full = [];
  await loadWorkflow(path.join(PLUGIN, 'phases', 'review.js'))(reviewArgs({ expertsOnly: false }), (c) => {
    full.push(c.label);
    return { findings: [], lensVerdict: 'clean' };
  });
  assert.strictEqual(full.length, baseline.oneExpert.count - 1, 'the calls recorded in card baseline, less the recheck');
});

test('review model: the by-hand review passes no model, and the run passes its model setting', async () => {
  const calls = [];
  await loadWorkflow(path.join(PLUGIN, 'phases', 'review.js'))(reviewArgs(), (c) => {
    calls.push(c);
    return { findings: [], lensVerdict: 'clean' };
  });
  assert.ok(calls.every((c) => c.model === undefined), 'no call pins a model by hand');
  const run = experts.assemblePhase(PLUGIN, 'run');
  assert.match(run, /\.\.\.modelOpt\(IMPLEMENTER_MODEL\)/, 'the run pins its model setting on the experts check');
});

test('concern 11: a finding the refuter could not rule on is named unverified, never confirmed', async () => {
  const high = { file: 'src/a.js', line: 1, what: 'The check is skipped for admins', howItFails: 'an admin reads any order', confidence: 'high', basis: 'general' };
  const { result } = await loadWorkflow(path.join(PLUGIN, 'phases', 'review.js'))(reviewArgs(), (c) => {
    if (c.label === 'security') return { findings: [high], lensVerdict: 'found one' };
    return null; // the refuter answers nothing
  });
  const f = result.expertLane.findings.find((x) => x.expert === 'security');
  assert.ok(f, JSON.stringify(result.expertLane.findings));
  assert.strictEqual(f.status, 'unverified');
});

// ---- the experts check: one set of functions the by-hand review and the run's card check both call ----

test('one experts check: the by-hand review and the run call the same concern and lane-finding functions, and neither writes its own', () => {
  const experts = require(path.join(PLUGIN, 'experts', 'experts.js'));
  const raw = (name) => fs.readFileSync(path.join(PLUGIN, 'phases', `${name}.js`), 'utf8');
  for (const name of ['review', 'run']) {
    const staged = experts.assemblePhase(PLUGIN, name);
    for (const fn of ['collectConcerns', 'laneFinding']) {
      assert.strictEqual(staged.split(`function ${fn}(`).length - 1 + staged.split(`const ${fn} = `).length - 1, 1, `${name}: ${fn} is declared once (the shared one)`);
      assert.ok(staged.includes(`${fn}(`), `${name} calls ${fn}`);
      assert.ok(!raw(name).includes(`function ${fn}(`) && !raw(name).includes(`const ${fn} = `), `${name}.js declares no ${fn} of its own`);
    }
    // The pieces those functions replace are gone from the scripts themselves.
    assert.ok(!/basisQuote: f\.basisQuote/.test(raw(name)), `${name}.js does not map a finding into the lane itself`);
    assert.ok(!/\.slice\(0, 3\)|CONCERN_CAP/.test(raw(name)), `${name}.js does not cap concerns itself`);
  }
  for (const name of ['review', 'run']) assert.ok(!/recheck/i.test(experts.assemblePhase(PLUGIN, name)), `${name} holds no recheck`);
});

// ---- reviewRange: the one review of a range, used by the by-hand review and by the run ----

test('one review: reviewRange is declared once in the shared file and review.js holds no lens, verify or lane code of its own', () => {
  const exp = require(path.join(PLUGIN, 'experts', 'experts.js'));
  const raw = fs.readFileSync(path.join(PLUGIN, 'phases', 'review.js'), 'utf8');
  const staged = exp.assemblePhase(PLUGIN, 'review');
  assert.strictEqual(staged.split('async function reviewRange(').length - 1, 1);
  assert.ok(!raw.includes('async function reviewRange(') && raw.includes('reviewRange({'), 'review.js calls it');
  for (const own of ['Try to REFUTE', 'through the ${lens} lens ONLY', 'const lane = (', 'recheckPrompt(']) assert.ok(!raw.includes(own), `review.js does not hold: ${own}`);
  // The run calls the same function, for its one review and for the check of its fix-up cards, and holds no copy.
  const runRaw = fs.readFileSync(path.join(PLUGIN, 'phases', 'run.js'), 'utf8');
  const runStaged = exp.assemblePhase(PLUGIN, 'run');
  assert.strictEqual(runStaged.split('async function reviewRange(').length - 1, 1);
  assert.ok(!runRaw.includes('async function reviewRange(') && runRaw.includes('reviewRange({'));
  for (const own of ['Try to REFUTE', 'lens ONLY', 'recheckPrompt(', 'expertsCheck', 'fixFindings']) assert.ok(!runRaw.includes(own), `run.js does not hold: ${own}`);
});

test('one review: with retry, an agent that returns nothing is asked once more under the same label; without it, not at all', async () => {
  const withRetry = (src) => src.replace('return await reviewRange({', 'return await reviewRange({ retry: true,');
  const run = async (transform) => {
    const seen = [];
    let nulls = 0;
    await loadWorkflow(path.join(PLUGIN, 'phases', 'review.js'), { transform })(reviewArgs({ expertsOnly: false }), (c) => {
      seen.push(c.label);
      if (c.label === 'correctness' && nulls++ === 0) return null; // fact: the first ask returns nothing
      return { findings: [], lensVerdict: 'clean' };
    });
    return seen;
  };
  assert.deepStrictEqual((await run(withRetry)).filter((l) => l.startsWith('correctness')), ['correctness', 'correctness:retry']);
  assert.deepStrictEqual((await run(undefined)).filter((l) => l.startsWith('correctness')), ['correctness']);
});

// PLAN-host-practice-four-changes, card 5: prepare says whether the review-when selection was empty before the
// security add, and review.md names /code-review only from that field.
function prepared(files) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uw-pointer-')));
  made.push(dir);
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@t');
  git(dir, 'config', 'user.name', 't');
  fs.writeFileSync(path.join(dir, 'base.txt'), 'base\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  git(dir, 'add', '-A');
  const r = spawnSync(process.execPath, [CLI, 'prepare', '--range', 'working'], { cwd: dir, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

test('code-review pointer: with no plan and no review-when match, reviewSelected is empty, the pointer is true and security still reviews', () => {
  const out = prepared({ 'notes.txt': 'a plain line of text\n' });
  assert.deepStrictEqual(out.reviewSelected, []);
  assert.strictEqual(out.codeReviewPointer, true);
  assert.ok(out.experts.includes('security'), 'a final review always has security');
});

test('code-review pointer: a change only security selects gives reviewSelected [security] and no pointer', () => {
  const out = prepared({ 'cert.pem': 'x\n' });
  assert.deepStrictEqual(out.reviewSelected, ['security']);
  assert.strictEqual(out.codeReviewPointer, false);
});

test('code-review pointer: every line of review.md that names /code-review also names codeReviewPointer', () => {
  const lines = fs.readFileSync(path.join(PLUGIN, 'commands', 'review.md'), 'utf8').split(/\r?\n/).filter((l) => l.includes('/code-review'));
  assert.ok(lines.length >= 1, 'review.md names /code-review');
  for (const l of lines) assert.ok(l.includes('codeReviewPointer'), `line without codeReviewPointer: ${l}`);
});
