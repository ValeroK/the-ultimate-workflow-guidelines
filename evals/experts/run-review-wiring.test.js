'use strict';

// PLAN-run-faults.md, card 3 (findings F1, F3, F9 and F26 of the review): the review changes of the unattended run work in
// a real run. The prepare step prints the files and the changed line count of its range, and the check of a review fix
// takes its experts from the lens of each fixed finding. R2 and R3 (run-harness.test.js) are the first two reds; these
// tests hold the exact values. The commands are real; only the model roles are fakes.

const test = require('node:test');
const assert = require('node:assert');
const h = require('./lib/run-harness.js');

const BASE_TEST = "const test = require('node:test');\ntest('base', () => {});\n";
const testOf = (name, value) => `const test = require('node:test');\nconst assert = require('node:assert');\ntest('${name} is ${value}', () => assert.strictEqual(require('../src/${name}.js'), ${value}));\n`;
const source = (value) => `module.exports = ${value};\n`;
const CARD = { name: 'a', paths: ['src/a.js', 'test/a.test.js'] };
// By hand: src/a.js is one line removed and one added (2), and test/a.test.js is a new file of 3 lines.
const CARD_LINES = 2 + 3;
const WORK = { tests: { 'test/a.test.js': testOf('a', 2) }, code: { 'src/a.js': source(2) } };
const FRONT = { test_command: 'node --test', test_related_command: 'node --test {tests}' };
const FILES = { 'src/a.js': source(1), 'test/base.test.js': BASE_TEST };

const lines = (n, word = 'line') => Array.from({ length: n }, (_, i) => `${word} ${i + 1}\n`).join('');

/** The lines git counts as added or removed in a range, for one path or all of it. A binary file has none. */
const numstat = (repo, range, ...paths) => repo.git('diff', '--numstat', range, ...(paths.length ? ['--', ...paths] : []))
  .split('\n').filter(Boolean)
  .reduce((sum, l) => sum + l.split('\t').slice(0, 2).reduce((n, x) => n + (x === '-' ? 0 : Number(x)), 0), 0);

/** The prepare command of a step: with one repository the state step carries it, with two the review step has it alone. */
const prepareOf = (step) => step.commands.find((c) => / prepare --range /.test(c));
const isPrepareStep = (step) => (step.label === 'settle:state' || step.label === 'review:prepare') && Boolean(prepareOf(step));
/** The range the prepare command of the run names. */
const rangeOf = (command) => {
  const m = /prepare --range "([^"]+)"/.exec(command);
  assert.ok(m, `no range in ${command}`);
  return m[1];
};

const coreLensesOf = (done) => [...new Set(done.calls.filter((c) => c.agentType.endsWith(':uw-reviewer') && /^review:/.test(c.label)).map((c) => c.label.replace(/^review:|:retry$/g, '')))]
  .filter((n) => n !== 'refute')
  .sort();

test('the real prepare step prints the files and the changed line count of its range', async () => {
  const world = h.createWorld({ files: FILES, plan: h.planText({ front: FRONT, cards: [CARD] }) });
  const seen = {};
  const done = await world.run(world.start(), h.standardModels({
    cards: { a: { tests: WORK.tests, code: { ...WORK.code, 'docs/stray.js': 'module.exports = 1;\n// two\n' } } },
  }), {
    before(step) {
      if (!isPrepareStep(step)) return;
      // Not committed, so not part of the range.
      world.main.write('notes/outside.txt', lines(9));
      const range = rangeOf(prepareOf(step));
      // The command alone, asked on its own, exactly as the script built it.
      seen.first = world.sh(prepareOf(step));
      seen.saved = JSON.parse(world.main.read('.ultimate-workflow/run/f/review-prepare.json'));
      // The plan's own lines are the run's bookkeeping: git counts them, and every other number here is by hand.
      seen.expected = CARD_LINES + 2 + numstat(world.main, range, 'PLAN-f.md');
      // The same files with much longer content: the line the runner model copies grows by the digits only.
      const stray = world.main.read('docs/stray.js');
      world.main.write('docs/stray.js', `${stray}${lines(400, '// a much longer line of the same file, number')}`);
      world.main.git('add', 'docs/stray.js');
      world.main.git('commit', '-q', '-m', 'longer');
      seen.longer = world.sh(prepareOf(step));
      world.main.git('rm', '-q', 'notes/outside.txt', '--ignore-unmatch');
      world.main.remove('notes/outside.txt');
    },
  });
  assert.deepStrictEqual(done.result.counts, { committed: 1 }, done.result.summary);

  const files = ['PLAN-f.md', 'docs/stray.js', 'src/a.js', 'test/a.test.js'];
  assert.strictEqual(seen.first.status, 0, seen.first.stdout + seen.first.stderr);
  assert.deepStrictEqual(Object.keys(seen.first.json).sort(), ['changedLines', 'diffFile', 'experts', 'files', 'marker', 'ok', 'selected'], seen.first.line);
  // The experts that review come from the changed files, and the run's review is a final review, so security is added.
  assert.deepStrictEqual(seen.first.json.experts, ['developer', 'quality', 'softarch', 'security']);
  assert.deepStrictEqual(seen.first.json.selected, ['developer', 'quality', 'softarch'], 'without the security add');
  assert.strictEqual(seen.first.json.ok, true);
  assert.deepStrictEqual([...seen.first.json.files].sort(), files);
  assert.strictEqual(seen.first.json.changedLines, seen.expected);

  assert.deepStrictEqual([...seen.longer.json.files].sort(), files);
  assert.strictEqual(seen.longer.json.changedLines, seen.expected + 400);
  assert.strictEqual(seen.longer.line.length - seen.first.line.length, String(seen.expected + 400).length - String(seen.expected).length);
  assert.ok(Buffer.byteLength(seen.first.line) <= 300, `${Buffer.byteLength(seen.first.line)} bytes: ${seen.first.line}`);
  // The whole answer stays in the saved file.
  for (const key of ['hash', 'range', 'diffFile', 'files', 'available', 'experts', 'skills', 'changedLines']) assert.ok(key in seen.saved, `the saved prepare result has no ${key}`);
  assert.ok(seen.saved.skills._protocol.length > 0);
});

test('the changed line count is exact for lines that look like diff headers, and across two repositories', async () => {
  const look = ['top', '-- x', ...Array.from({ length: 20 }, (_, i) => `keep ${i}`), 'end', ''].join('\n');
  // `-- x` becomes `++ x` (git writes `--- x` and `+++ x`), and two empty lines are added far below it: two hunks.
  const lookAfter = ['top', '++ x', ...Array.from({ length: 20 }, (_, i) => `keep ${i}`), '', '', 'end', ''].join('\n');
  const world = h.createWorld({
    files: { ...FILES, 'lookalike.txt': look, 'old.txt': lines(12), 'blob.bin': 'a\u0000b\n' },
  });
  const demo = world.addRepo('demo', { 'lib.txt': '-- y\nkeep\n', 'test/base.test.js': BASE_TEST });
  // run-start takes a second repository into the run when a card path names it.
  world.main.write(world.planFile, h.planText({ front: { ...FRONT, 'test_command@demo': 'node --test' }, cards: [{ ...CARD, paths: [...CARD.paths, 'demo/lib.txt'] }] }));
  world.confirm();
  world.main.commit('the confirmed plan');

  const seen = {};
  const done = await world.run(world.start(), h.standardModels({ cards: { a: WORK } }), {
    before(step) {
      if (!isPrepareStep(step)) return;
      world.main.write('lookalike.txt', lookAfter);
      world.main.git('mv', 'old.txt', 'moved.txt');
      world.main.write('moved.txt', lines(12).replace('line 5\n', 'line five\n'));
      world.main.write('blob.bin', 'a\u0000c\nd\n');
      world.main.git('add', 'lookalike.txt', 'moved.txt', 'blob.bin');
      world.main.git('commit', '-q', '-m', 'lines that look like headers');
      demo.write('lib.txt', '++ y\nkeep\nnew\n');
      demo.git('add', 'lib.txt');
      demo.git('commit', '-q', '-m', 'the other repository');
      seen.answer = world.sh(prepareOf(step));
      seen.plan = numstat(world.main, rangeOf(prepareOf(step)), 'PLAN-f.md');
    },
  });
  assert.deepStrictEqual(done.result.counts, { committed: 1 }, done.result.summary);

  assert.strictEqual(seen.answer.status, 0, seen.answer.stdout + seen.answer.stderr);
  assert.deepStrictEqual([...seen.answer.json.files].sort(), ['PLAN-f.md', 'blob.bin', 'demo/lib.txt', 'lookalike.txt', 'moved.txt', 'src/a.js', 'test/a.test.js']);
  // By hand. lookalike.txt: 1 removed, 1 added, 2 empty added = 4. The rename: 1 removed, 1 added = 2. The binary: 0.
  // demo/lib.txt: 1 removed, 2 added = 3.
  assert.strictEqual(seen.answer.json.changedLines, CARD_LINES + 4 + 2 + 0 + 3 + seen.plan);
});

/** A run whose review range has exactly `total` changed lines: a filler commit makes up what the card did not. */
async function sizedRun(total, { extra = {}, relay } = {}) {
  const world = h.createWorld({ files: FILES, plan: h.planText({ front: FRONT, cards: [CARD] }) });
  let counted = null;
  const done = await world.run(world.start(), h.standardModels({ cards: { a: WORK } }), {
    before(step) {
      if (!isPrepareStep(step)) return;
      const range = rangeOf(prepareOf(step));
      for (const [f, text] of Object.entries(extra)) world.main.write(f, text);
      if (Object.keys(extra).length) {
        world.main.git('add', ...Object.keys(extra));
        world.main.git('commit', '-q', '-m', 'extra');
      }
      world.main.write('docs/filler.txt', lines(total - numstat(world.main, range)));
      world.main.git('add', 'docs/filler.txt');
      world.main.git('commit', '-q', '-m', 'filler');
      counted = numstat(world.main, range);
    },
    relay,
  });
  assert.strictEqual(counted, total, 'the range of the review has the size the test asked for');
  assert.strictEqual(done.result.review.ran, true, JSON.stringify(done.result.review));
  return done;
}

// The run's review is a final review, which always has the security expert: the small set is then correctness only.
const SMALL = ['correctness'];
const FULL = ['correctness', 'simplicity', 'surgical-scope', 'test-coverage'];

test('600 changed lines get the smaller review and 601 get the full one', async () => {
  const small = await sizedRun(600);
  assert.deepStrictEqual(coreLensesOf(small), SMALL);
  assert.deepStrictEqual(small.labels().filter((l) => l === 'review:security'), ['review:security'], 'the security expert reviews once, with no general security lens');
  const over = coreLensesOf(await sizedRun(601));
  for (const lens of FULL) assert.ok(over.includes(lens), `601 lines: no ${lens} lens in ${over.join(', ')}`);
  // When the diff itself calls for the security expert, the small set is correctness only as well.
  const planned = await sizedRun(600, { extra: { 'src/auth/token.js': 'module.exports = 1;\n' } });
  assert.deepStrictEqual(coreLensesOf(planned), ['correctness']);
  // A general security lens beside the expert would dispatch the expert a second time under the same label.
  assert.strictEqual(planned.labels().filter((l) => l === 'review:security').length, 1, planned.labels().join(' '));
});

test('(guard) a prepare answer with no count gives the full review', async () => {
  // The real line of the real command, with the count taken out of it.
  let taken = false;
  const done = await sizedRun(600, {
    relay(step, outputs) {
      if (!isPrepareStep(step)) return outputs;
      taken = true;
      return outputs.map((o) => {
        if (!/ prepare --range /.test(o.command)) return o;
        const { changedLines, ...rest } = JSON.parse(o.output);
        return { command: o.command, output: JSON.stringify(rest) };
      });
    },
  });
  assert.ok(taken);
  const core = coreLensesOf(done);
  for (const lens of FULL) assert.ok(core.includes(lens), `no ${lens} lens in ${core.join(', ')}`);
});

const finding = (what, extra = {}) => ({ file: 'src/a.js', line: 1, what, howItFails: 'the value it returns is wrong', confidence: 'high', severity: 'high', ...extra });
const TABLE = [
  {
    row: 'two expert lenses give exactly those two, with no repeat',
    findings: { developer: [finding('the export is not named'), finding('a second gap of the same reader')], quality: [finding('no test holds the value')] },
    asked: ['developer', 'quality'],
  },
  {
    row: 'an expert and a core lens give the expert only',
    findings: { developer: [finding('the export is not named')], correctness: [finding('the value is off by one')] },
    asked: ['developer'],
  },
  {
    // Run 4: a fix of a lens finding alone was re-reviewed by every expert (355k tokens, no finding). The lens looks again.
    row: 'a core lens alone asks that lens, and no expert',
    findings: { correctness: [finding('the value is off by one')] },
    asked: ['correctness'],
  },
  {
    row: 'a finding that no fix took adds no expert',
    findings: { quality: [finding('no test holds the value')], softarch: [finding('the export moved', { confidence: 'low' })] },
    asked: ['quality'],
  },
];

for (const { row, findings, asked } of TABLE) {
  test(`the check of fixes takes experts from the lens, and a core lens alone asks itself: ${row}`, async () => {
    const world = h.createWorld({ files: FILES, plan: h.planText({ front: FRONT, cards: [CARD] }) });
    const done = await world.run(world.start(), h.standardModels({ cards: { a: WORK }, findings, fix: { 'src/a.js': `// fixed\n${source(2)}` } }));
    assert.deepStrictEqual(done.result.counts, { committed: 1 }, done.result.summary);
    const taken = Object.values(findings).flat().filter((f) => f.confidence !== 'low').length;
    assert.strictEqual((done.result.review.fixed || []).length, taken, JSON.stringify(done.result.review));
    const ran = done.calls.filter((c) => /^review-fixups:/.test(c.label)).map((c) => c.label.replace(/^review-fixups:|:retry$/g, ''))
      .filter((n) => !['prepare', 'record', 'refute'].includes(n));
    assert.deepStrictEqual([...ran].sort(), asked);
  });
}

test('a review lane of a run that echoes another marker than the saved diff holds counts as failed', async () => {
  const world = h.createWorld({ files: FILES, plan: h.planText({ front: FRONT, cards: [CARD] }) });
  const done = await world.run(world.start(), h.standardModels({
    cards: { a: WORK },
    override: (agent) => (agent.label === 'review:correctness' || agent.label === 'review:correctness:retry'
      ? { lensVerdict: 'read', diffMarker: 'not-the-marker', findings: [] }
      : undefined),
  }));
  assert.deepStrictEqual(done.result.counts, { committed: 1 }, done.result.summary);
  assert.deepStrictEqual(done.result.review.failedLenses, ['correctness'], JSON.stringify(done.result.review));
});

test('a reviewer of a run that ends without its answer is asked one more time', async () => {
  const world = h.createWorld({ files: FILES, plan: h.planText({ front: FRONT, cards: [CARD] }) });
  const done = await world.run(world.start(), h.standardModels({
    cards: { a: WORK },
    override: (agent) => {
      if (agent.label === 'review:correctness') throw h.HOST_NO_ANSWER;
      return undefined;
    },
  }));
  assert.ok(done.labels().includes('review:correctness:retry'), done.labels().join(' '));
  assert.deepStrictEqual(done.result.review.failedLenses, [], JSON.stringify(done.result.review));
});

test('a review fix whose commit answer is lost is committed and checked', async () => {
  const world = h.createWorld({ files: FILES, plan: h.planText({ front: FRONT, cards: [CARD] }) });
  const finding = { file: 'src/a.js', line: 1, what: 'the value is wrong', howItFails: 'it returns 2', confidence: 'high', severity: 'medium', category: 'bug', evidence: ['src/a.js:1'], fix: 'a comment' };
  const done = await world.run(world.start(), h.standardModels({
    cards: { a: WORK },
    findings: { correctness: [finding] },
    override: (agent) => {
      if (!/^review-fix(:|$)/.test(agent.label) || !agent.prompt.includes(finding.what) || !agent.verify) return undefined;
      agent.edit({ 'src/a.js': `${source(2)}// fixed\n` });
      return h.built(agent.verify(), ['src/a.js']);
    },
  }), {
    relay(step, outputs) {
      if (step.label === 'review-fix:commit') throw h.HOST_NO_ANSWER;
      return outputs;
    },
  });
  const labels = done.labels().join(' ');
  assert.ok(done.labels().includes('review-fix:commit'), labels);
  assert.strictEqual(done.result.stopped, undefined, done.result.summary);
  assert.match(world.main.show('HEAD', 'src/a.js'), /fixed/);
  assert.match(labels, /review-fixups/, 'the fix is checked');
});
