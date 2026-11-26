'use strict';

// PLAN-run-faults.md, card 4 (problems 6 and 9): the fix after a failed full run, and the fix of a review finding.
// What a fix changed comes from git, an edit the run may not commit stays in the tree and is named, and while such an edit
// is there the run never says that the branch is green or ready to merge. The commands, the failing suite and git are
// real; only the model roles are fakes.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./lib/run-harness.js');

const source = (value) => `module.exports = ${value};\n`;
const testOf = (name, value) => `const test = require('node:test');\nconst assert = require('node:assert');\ntest('${name} is ${value}', () => assert.strictEqual(require('../src/${name}.js'), ${value}));\n`;
const typeTest = (name) => `const test = require('node:test');\nconst assert = require('node:assert');\ntest('${name} loads', () => assert.ok(require('../src/${name}.js')));\n`;
// Green before the run. After card a (src/a.js is 2) it fails until src/c.js says "agreed". It imports nothing, so no
// related run picks it for the card: only a full run meets it.
const WHOLE = [
  "const test = require('node:test');",
  "const assert = require('node:assert');",
  "const fs = require('node:fs');",
  "test('the whole branch agrees', () => {",
  "  if (fs.readFileSync('src/a.js', 'utf8').includes('2')) assert.match(fs.readFileSync('src/c.js', 'utf8'), /agreed/);",
  '});',
  '',
].join('\n');
const BROKEN = source("'broken'");
const AGREED = source("'agreed'");
const OUTSIDE = ['lib/edit.js', 'lib/delete.js', 'lib/old.js', 'lib/dirty.js'];
const FILES = {
  'src/a.js': source(1),
  'src/b.js': source(1),
  'src/c.js': BROKEN,
  'test/b.test.js': typeTest('b'),
  'test/c.test.js': typeTest('c'),
  'test/whole.test.js': WHOLE,
  ...Object.fromEntries(OUTSIDE.map((f, i) => [f, `// ${f}\n${source(i + 10)}`])),
};
const FRONT = { test_command: 'node --test', test_related_command: 'node --test {tests}' };
const CARD = { name: 'a', paths: ['src/a.js', 'src/b.js', 'src/c.js', 'src/partial.js', 'src/shared.js', 'test/a.test.js'] };
const WORK = { tests: { 'test/a.test.js': testOf('a', 2) }, code: { 'src/a.js': source(2) } };

const finding = (file) => ({ file, line: 1, what: `a fault in ${file}`, howItFails: 'it gives the wrong value', confidence: 'high', severity: 'high' });
const diagnosis = (extra) => ({ cause: 'the branch does not agree with itself', signature: 'whole', suggestedFix: 'make c agree', confidence: 'high', ...extra });
const isDiagnose = (agent) => /^full-suite.*:diagnose$/.test(agent.label);
const isFullFix = (agent) => /^full-suite:fix-\d+$/.test(agent.label);
const isReviewFix = (agent) => /^review-fix:\d+$/.test(agent.label);
/** The file the prompt of a review fix is about. */
const fixesFile = (agent, file) => agent.prompt.includes(`a fault in ${file}`);

function setup({ files = {}, front = {}, cards = [CARD], demo = null } = {}) {
  const world = h.createWorld({ files: { ...FILES, ...files } });
  if (demo) world.addRepo('demo', demo);
  world.main.write(world.planFile, h.planText({ front: { ...FRONT, ...(demo ? { repos: 'demo=../demo', 'test_command@demo': 'node --test' } : {}), ...front }, cards }));
  world.confirm();
  world.main.commit('the confirmed plan');
  return { world, main: world.main, demo: world.repos.demo };
}

/** The real run. A test that gives no diagnosis of its own gets one that asks for a fix. */
const go = (s, { cards = { a: WORK }, findings = {}, override = null, start = null } = {}) => s.world.run(start || s.world.start(), h.standardModels({
  cards,
  findings,
  override: async (agent) => {
    const own = override ? await override(agent) : undefined;
    if (own !== undefined) return own;
    return isDiagnose(agent) ? diagnosis({ kind: 'fix' }) : undefined;
  },
}));

/** A fake fix that edits through `change` and then runs the real verify command. */
const fixes = (agent, change, extra = {}) => {
  const reported = change(agent) || [];
  const verified = agent.verify({ targeted: 'node --test' });
  return h.built(verified, reported, extra);
};
/** A fix that never turns green, whatever verify says. */
const staysRed = (agent, change) => {
  const reported = change(agent) || [];
  agent.verify({ targeted: 'node --test' });
  return { green: false, filesChanged: reported, failureOutput: 'still failing', summary: 'red' };
};

function reportOf(world, result) {
  world.main.write('.ultimate-workflow/run/output.json', JSON.stringify({ result }));
  const r = world.cli(['run-finish', '--output', '.ultimate-workflow/run/output.json', '--plan', world.planFile]);
  assert.ok(r.json && r.json.ok === true, r.stdout + r.stderr);
  return world.main.read(r.json.report);
}

/** The files every commit of a repository holds since `base`, with the content of each in each commit. */
function committedSince(repo, base) {
  return repo.git('rev-list', `${base}..HEAD`).split('\n').filter(Boolean).flatMap((sha) => repo.filesOf(sha).map((file) => ({ sha, file, text: repo.show(sha, file) })));
}
const filesIn = (repo, base) => [...new Set(committedSince(repo, base).map((c) => c.file))].filter((f) => !f.startsWith('PLAN-') && f !== '.gitignore').sort();
const noPlan = (lines) => lines.filter((l) => !/PLAN-f\.md$/.test(l));
/** Every path `git status` shows, the old and the new name of a rename included. */
const statusPaths = (repo) => noPlan(repo.status()).flatMap((l) => l.slice(3).split(' -> '));
const labelsLike = (done, re) => done.labels().filter((l) => re.test(l));
const includes = (text, name, why) => assert.ok(String(text).includes(name), `${why}: ${name} is not named in: ${text}`);
const neverGreen = (result) => {
  for (const text of [result.fullSuite.text, result.summary]) assert.doesNotMatch(text, /Full suite: passed/, text);
};

/** The four ways a fix can touch files outside the run. */
const editOutside = (agent) => {
  const { main } = agent.world;
  main.write('lib/edit.js', source('"edited by the fix"'));
  main.write('lib/new.js', 'new by the fix\u0007\n');
  main.remove('lib/delete.js');
  main.git('mv', 'lib/old.js', 'lib/moved.js');
};
const OUTSIDE_NAMES = ['lib/edit.js', 'lib/new.js', 'lib/delete.js', 'lib/moved.js', 'lib/old.js'];

for (const reported of [[], ['src/c.js']]) {
  test(`a fix outside the run that the agent does not report is found from git and is not committed (reported: ${JSON.stringify(reported)})`, async () => {
    const s = setup();
    const base = s.main.head();
    const done = await go(s, {
      override: (agent) => (isFullFix(agent) ? fixes(agent, () => {
        agent.edit({ 'src/c.js': AGREED });
        editOutside(agent);
        return reported;
      }) : undefined),
    });
    const { result } = done;
    assert.ok(!done.labels().includes('full-suite:commit'), done.labels().join(' '));
    assert.match(String(result.stopped), /changed files this run had not changed/, result.summary);
    const report = reportOf(s.world, result);
    for (const name of OUTSIDE_NAMES) {
      includes(result.stopped, name, 'the stop text');
      includes(report, name, 'the report');
    }
    assert.deepStrictEqual(filesIn(s.main, base), ['src/a.js', 'test/a.test.js']);
    assert.strictEqual(s.main.read('lib/edit.js'), source('"edited by the fix"'));
    assert.strictEqual(s.main.read('lib/new.js'), 'new by the fix\u0007\n');
    assert.strictEqual(s.main.exists('lib/delete.js'), false);
    assert.strictEqual(s.main.exists('lib/old.js'), false);
    assert.strictEqual(s.main.read('lib/moved.js'), FILES['lib/old.js']);
    neverGreen(result);
  });
}

test('an unreported outside edit in a second repository stops the run and is named with the repository', async () => {
  const s = setup({
    demo: { 'lib/x.js': source(1), 'src/d.js': source(1), 'test/base.test.js': "require('node:test')('base', () => {});\n" },
    cards: [{ ...CARD, paths: [...CARD.paths, 'demo:src/d.js'] }],
  });
  const base = s.demo.head();
  const done = await go(s, {
    override: (agent) => (isFullFix(agent) ? fixes(agent, () => {
      s.demo.write('lib/x.js', source(2));
      return agent.edit({ 'src/c.js': AGREED });
    }) : undefined),
  });
  includes(done.result.stopped, 'demo:lib/x.js', 'the stop text');
  assert.ok(!done.labels().includes('full-suite:commit'), done.labels().join(' '));
  assert.deepStrictEqual(filesIn(s.demo, base).filter((f) => f === 'lib/x.js'), []);
  assert.strictEqual(s.demo.read('lib/x.js'), source(2));
  includes(reportOf(s.world, done.result), 'demo:lib/x.js', 'the report');
});

for (const kind of ['full-suite', 'review']) {
  test(`a ${kind} fix agent that commits its own edit cannot hide it from the git check`, async () => {
    const s = setup();
    let theirs = '';
    const done = await go(s, {
      findings: kind === 'review' ? { correctness: [finding('src/a.js')] } : {},
      override: (agent) => {
        if (!(kind === 'review' ? isReviewFix(agent) : isFullFix(agent))) return undefined;
        return fixes(agent, () => {
          agent.edit({ 'src/c.js': AGREED, 'lib/edit.js': source('"committed by the agent"') });
          s.main.git('add', 'lib/edit.js', 'src/c.js');
          s.main.git('commit', '-q', '-m', 'the agent commits');
          theirs = s.main.head();
          return [];
        });
      },
    });
    const { result } = done;
    assert.deepStrictEqual(s.main.status().filter((l) => !/PLAN-f/.test(l)), [], 'git status is clean');
    includes(result.stopped, 'lib/edit.js', 'the stop text');
    includes(result.stopped, theirs.slice(0, 7), 'the stop text names the commit');
    assert.strictEqual(s.main.head(), theirs, 'no further commit, and the commit of the agent is not reset');
    neverGreen(result);
    assert.strictEqual(result.harvest.ran, false, 'nothing more is committed, on no branch');
    if (kind === 'review') {
      assert.strictEqual(result.reviewed, null, result.reviewedText);
      assert.match(result.reviewedText, /^NOT REVIEWED/);
    } else assert.match(result.reviewedText, /^NOT REVIEWED/, 'the commit of the agent was not reviewed');
  });
}

test('a commit by a fix agent on a resume cancels the review an earlier session saved', async () => {
  const s = setup();
  let kind = 'env';
  const models = {
    override: (agent) => {
      if (isDiagnose(agent)) return diagnosis({ kind });
      return isFullFix(agent) ? fixes(agent, () => {
        agent.edit({ 'src/c.js': AGREED });
        s.main.git('add', 'src/c.js');
        s.main.git('commit', '-q', '-m', 'the agent commits');
        return [];
      }) : undefined;
    },
  };
  const first = await go(s, models);
  assert.ok(first.result.reviewed, first.result.summary);
  reportOf(s.world, first.result);
  kind = 'fix';
  const second = await go(s, { ...models, start: s.world.start({ resume: true }) });
  assert.ok(second.labels().includes('full-suite:fix-1') && !second.labels().includes('review:prepare'), second.labels().join(' '));
  assert.strictEqual(second.result.reviewed, null, second.result.reviewedText);
  assert.match(second.result.reviewedText, /^NOT REVIEWED: the agent of the fix of the full run made a commit by itself/);
  neverGreen(second.result);
});

test('the files a full-suite fix may change do not come from agent reports', async () => {
  const s = setup();
  const base = s.main.head();
  const done = await go(s, {
    cards: { a: { tests: WORK.tests, code: (agent) => [...agent.edit(WORK.code), 'lib/edit.js'] } },
    override: (agent) => (isFullFix(agent) ? fixes(agent, () => agent.edit({ 'src/c.js': AGREED, 'lib/edit.js': source(99) })) : undefined),
  });
  includes(done.result.stopped, 'lib/edit.js', 'the stop text');
  assert.ok(!filesIn(s.main, base).includes('lib/edit.js'));
  assert.strictEqual(s.main.read('lib/edit.js'), source(99));
});

const WRITING = [
  "const test = require('node:test');",
  "const fs = require('node:fs');",
  "test('the suite writes its reports', () => {",
  "  const stamp = `${process.hrtime.bigint()}\\n`;",
  "  fs.mkdirSync('out', { recursive: true });",
  "  fs.writeFileSync('out/report.txt', stamp);",
  "  fs.writeFileSync('out/tracked.txt', stamp);",
  "  fs.writeFileSync('out/volatile.json', stamp);",
  '});',
  '',
].join('\n');

test('files that the suite wrote or that were dirty before the fix are not counted as the fix', async () => {
  const s = setup({ files: { 'test/writes.test.js': WRITING, 'out/tracked.txt': 'x\n', 'out/volatile.json': 'x\n' }, front: { volatile_paths: 'out/volatile.json' } });
  const base = s.main.head();
  const done = await go(s, {
    override: (agent) => {
      // Dirty before the fix agent starts, and the fix does not touch it.
      if (isDiagnose(agent)) {
        s.main.write('lib/dirty.js', source('"dirty before"'));
        return diagnosis({ kind: 'fix' });
      }
      return isFullFix(agent) ? fixes(agent, () => agent.edit({ 'src/c.js': AGREED })) : undefined;
    },
  });
  const { result } = done;
  assert.match(result.fullSuite.text, /^Full suite: passed after 1 fix round/, result.summary);
  assert.strictEqual(result.stopped, undefined, result.summary);
  assert.ok(done.labels().includes('full-suite:commit'));
  assert.deepStrictEqual(result.fullSuite.runs.find((r) => r.fix).fix.files, ['src/c.js']);
  const held = filesIn(s.main, base);
  assert.ok(held.includes('src/c.js'), held.join(' '));
  assert.ok(!held.includes('lib/dirty.js') && !held.includes('out/volatile.json') && !held.includes('out/report.txt'), held.join(' '));
  assert.strictEqual(s.main.read('lib/dirty.js'), source('"dirty before"'));
});

test('a fix inside the run commits what git shows, whatever the agent reported', async () => {
  const s = setup();
  const done = await go(s, {
    override: (agent) => (isFullFix(agent) ? fixes(agent, () => {
      agent.edit({ 'src/c.js': AGREED, 'src/b.js': source(3) });
      // Both changed files are left out, and two that did not change are named: a test file only.
      return ['test/c.test.js', 'test/b.test.js'];
    }) : undefined),
  });
  const { result } = done;
  assert.strictEqual(result.stopped, undefined, result.summary);
  assert.match(result.fullSuite.text, /^Full suite: passed after 1 fix round/, result.summary);
  const sha = s.main.git('log', '-1', '--format=%H', '--', 'src/c.js');
  assert.deepStrictEqual(s.main.filesOf(sha).filter((f) => !f.startsWith('PLAN-')), ['src/b.js', 'src/c.js']);
  assert.strictEqual(labelsLike(done, /^review-fixups[^:]*:prepare$/).length, 1, done.labels().join(' '));
});

test('a review fix that under-reports its changes still gets the experts check', async () => {
  for (const reported of [['test/b.test.js'], []]) {
    const s = setup();
    const done = await go(s, {
      findings: { correctness: [finding('src/b.js')] },
      override: (agent) => (isReviewFix(agent) ? fixes(agent, () => {
        agent.edit({ 'src/b.js': source(3), 'src/c.js': AGREED, 'test/b.test.js': testOf('b', 3) });
        return reported;
      }) : undefined),
    });
    assert.deepStrictEqual(done.result.review.fixed.map((f) => f.file), ['src/b.js'], done.result.summary);
    assert.strictEqual(labelsLike(done, /^review-fixups:prepare$/).length, 1, done.labels().join(' '));
  }
});

/** The finding files of one review that a fix agent was started for. */
async function fixedFor(s, files, strays) {
  const code = (agent) => {
    const changed = agent.edit({ ...WORK.code, 'src/c.js': AGREED, ...strays });
    // The other repository has its own tests, and the card commit asks for their record.
    if (changed.some((f) => f.startsWith('demo:'))) assert.strictEqual(agent.sh(`node "${h.fwd(h.VERIFY)}" --plan PLAN-f.md --repo demo --full`).status, 0);
    return changed;
  };
  const done = await go(s, {
    cards: { a: { tests: WORK.tests, code } },
    findings: { correctness: files.map(finding) },
    override: (agent) => (isReviewFix(agent) ? fixes(agent, () => agent.edit({ 'src/a.js': `${s.main.read('src/a.js')}// ${agent.label}\n` })) : undefined),
  });
  const started = done.calls.filter((c) => /^review-fix:\d+$/.test(c.label));
  return { done, taken: files.filter((f) => started.some((c) => c.prompt.includes(`a fault in ${f} `) || c.prompt.includes(`a fault in ${f}\n`) || c.prompt.includes(`a fault in ${f} (`))) };
}

test('two relative paths match only when they are equal', async () => {
  // The run changed lib/src/x.js and src/y.js, outside the card paths.
  const strays = { 'lib/src/x.js': source(2), 'src/y.js': source(2) };
  const existing = { 'lib/src/x.js': source(1), 'src/x.js': source(1), 'src/y.js': source(1), 'lib/src/y.js': source(1) };
  const s = setup({ files: existing });
  const files = ['./lib/src/x.js', 'src\\y.js', 'src/x.js', 'lib/src/y.js'];
  const { taken } = await fixedFor(s, files, strays);
  assert.deepStrictEqual(taken, ['./lib/src/x.js', 'src\\y.js']);

  // The full-suite fix: both directions of a suffix are outside.
  for (const [changed, other] of [['lib/src/x.js', 'src/x.js'], ['src/y.js', 'lib/src/y.js']]) {
    const w = setup({ files: existing });
    const done = await go(w, {
      cards: { a: { tests: WORK.tests, code: { ...WORK.code, [changed]: source(2) } } },
      override: (agent) => (isFullFix(agent) ? fixes(agent, () => agent.edit({ 'src/c.js': AGREED, [other]: source(5) })) : undefined),
    });
    includes(done.result.stopped, `(${other})`, `the run changed ${changed}`);
    assert.ok(!done.labels().includes('full-suite:commit'));
  }
});

test('an absolute path under the run folder, also through a link or in a second repository, matches its run file; another folder does not', async () => {
  const s = setup({
    files: { 'lib/src/x.js': source(1), 'src/y.js': source(1), 'src/z.js': source(1) },
    demo: { 'src/d.js': source(1), 'test/base.test.js': "require('node:test')('base', () => {});\n" },
    cards: [{ ...CARD, paths: [...CARD.paths, 'demo:src/d.js'] }],
  });
  const link = path.join(s.world.root, 'link');
  fs.symlinkSync(s.main.dir, link, 'dir');
  const elsewhere = path.join(s.world.root, 'elsewhere');
  fs.mkdirSync(path.join(elsewhere, 'src'), { recursive: true });
  fs.writeFileSync(path.join(elsewhere, 'src', 'z.js'), source(1));
  const real = `${h.fwd(s.main.dir)}/lib/src/x.js`;
  const linked = `${h.fwd(link)}/src/y.js`;
  const second = `${h.fwd(s.demo.dir)}/src/d.js`;
  const other = `${h.fwd(elsewhere)}/src/z.js`;
  const { taken } = await fixedFor(s, [real, linked, second, other], { 'lib/src/x.js': source(2), 'src/y.js': source(2), 'src/z.js': source(2), 'demo:src/d.js': source(2) });
  assert.deepStrictEqual(taken, [real, linked, second]);
});

// A suite that prints exactly as many characters as .ultimate-workflow/size says, with three markers.
const LOUD = [
  "const fs = require('fs');",
  "const size = Number(fs.existsSync('.ultimate-workflow/size') ? fs.readFileSync('.ultimate-workflow/size', 'utf8') : 0);",
  "const red = fs.readFileSync('src/a.js', 'utf8').includes('2');",
  'if (!red) process.exit(0);',
  "const head = 'MARK-START\\nnot ok 1 - the whole branch agrees\\n';",
  "const tail = '\\nMARK-END\\n';",
  "const fill = 'y'.repeat(size - head.length - tail.length - 'MARK-MIDDLE'.length);",
  "const half = Math.floor(fill.length / 2);",
  "process.stdout.write(`${head}${fill.slice(0, half)}MARK-MIDDLE${fill.slice(half)}${tail}`, () => process.exit(1));",
  '',
].join('\n');

test('the diagnosis gets the start and the end of a long output, states the cut and names the full log', async () => {
  for (const size of [20000, 6000, 900]) {
    const s = setup({ files: { 'loud.js': LOUD }, front: { test_command: 'node loud.js' } });
    let log = '';
    const done = await go(s, {
      override: (agent) => {
        if (/^full-suite.*:run$/.test(agent.label)) {
          s.main.write('.ultimate-workflow/size', String(size));
          const ran = agent.sh(/`([^`]*verify\.js[^`]* --full)`/.exec(agent.prompt)[1]);
          log = s.main.read('.ultimate-workflow/verify.log');
          return { passed: ran.status === 0, failures: ['the whole branch agrees'], output: log, summary: 'failed' };
        }
        return isDiagnose(agent) ? diagnosis({ kind: 'env' }) : undefined;
      },
    });
    assert.strictEqual(log.length, size);
    for (const mark of ['MARK-START', 'MARK-MIDDLE', 'MARK-END']) includes(log, mark, '.ultimate-workflow/verify.log');
    const prompt = done.calls.find((c) => /:diagnose$/.test(c.label)).prompt;
    includes(prompt, 'MARK-START', `size ${size}`);
    includes(prompt, 'MARK-END', `size ${size}`);
    if (size > 6000) {
      assert.ok(!prompt.includes('MARK-MIDDLE'), 'the middle is cut');
      assert.match(prompt, new RegExp(`\\(cut: ${size - 6000} characters were dropped from the middle`));
      includes(prompt, '.ultimate-workflow/verify.log', 'the prompt names the full log');
    } else {
      includes(prompt, log, `size ${size}: the output is whole`);
      assert.doesNotMatch(prompt, /\(cut:/);
    }
  }
});

for (const [name, extra] of [['missing', {}], ['empty', { kind: '' }], ['unknown', { kind: 'guess' }]]) {
  test(`a diagnosis with a ${name} kind changes nothing`, async () => {
    const s = setup();
    let head = '';
    let tree = null;
    const done = await go(s, {
      override: (agent) => {
        if (!isDiagnose(agent)) return undefined;
        head = s.main.head();
        tree = noPlan(s.main.status());
        return diagnosis(extra);
      },
    });
    assert.ok(done.calls.find((c) => /:diagnose$/.test(c.label)).schema.required.includes('kind'), 'the schema asks for a kind');
    assert.deepStrictEqual(labelsLike(done, /^full-suite[^:]*:(fix-\d+|commit)$/), []);
    assert.strictEqual(s.main.head(), head);
    assert.deepStrictEqual(noPlan(s.main.status()), tree);
    assert.match(String(done.result.stopped), /the diagnosis gave no usable kind/, done.result.summary);
    neverGreen(done.result);
  });
}

/** The edits every stop case makes: a tracked file of the run and a new file. */
const partial = (agent) => {
  agent.edit({ 'src/c.js': AGREED, 'src/partial.js': 'module.exports = "partial";\n' });
  return [];
};
const STOPS = {
  'an outside file': { override: (agent) => (isFullFix(agent) ? fixes(agent, () => { partial(agent); agent.edit({ 'lib/edit.js': source(7) }); }) : undefined), also: ['lib/edit.js'] },
  'a major decision': { override: (agent) => (isFullFix(agent) ? fixes(agent, partial, { decisions: [{ what: 'added a dependency', major: true }] }) : undefined) },
  'an unresolved full-suite fix': { override: (agent) => (isFullFix(agent) ? staysRed(agent, partial) : undefined) },
  'a refused commit': {
    reaches: 'full-suite:commit',
    override: (agent) => (isFullFix(agent) ? fixes(agent, (a) => {
      partial(a);
      const hook = path.join(a.world.main.dir, '.git', 'hooks', 'pre-commit');
      fs.writeFileSync(hook, '#!/bin/sh\necho refused by the hook >&2\nexit 1\n', { mode: 0o755 });
    }) : undefined),
  },
  'a refused commit of a review fix': {
    reaches: 'review-fix:commit',
    findings: { correctness: [finding('src/a.js')] },
    override: (agent) => (isReviewFix(agent) ? fixes(agent, (a) => {
      partial(a);
      const hook = path.join(a.world.main.dir, '.git', 'hooks', 'pre-commit');
      fs.writeFileSync(hook, '#!/bin/sh\necho refused by the hook >&2\nexit 1\n', { mode: 0o755 });
    }) : undefined),
  },
  'an unresolved review fix': { findings: { correctness: [finding('src/a.js')] }, override: (agent) => (isReviewFix(agent) ? staysRed(agent, partial) : undefined) },
  'a major decision of a review fix': { findings: { correctness: [finding('src/a.js')] }, override: (agent) => (isReviewFix(agent) ? fixes(agent, partial, { decisions: [{ what: 'added a dependency', major: true }] }) : undefined) },
  'a dead full-suite fix agent': { override: (agent) => (isFullFix(agent) ? (partial(agent), agent.edit({ 'lib/edit.js': source(7) }), null) : undefined), also: ['lib/edit.js'] },
};

for (const [name, row] of Object.entries(STOPS)) {
  test(`the stop message names every edit that stays uncommitted: ${name}`, async () => {
    const s = setup();
    const base = s.main.head();
    const done = await go(s, { findings: row.findings || {}, override: row.override });
    const { result } = done;
    if (row.reaches) assert.ok(done.labels().includes(row.reaches), `the case did not reach ${row.reaches}: ${result.stopped}`);
    const shown = statusPaths(s.main);
    for (const file of ['src/c.js', 'src/partial.js', ...(row.also || [])]) assert.ok(shown.includes(file), `git status does not show ${file}: ${shown.join(' ')}`);
    const report = reportOf(s.world, result);
    for (const file of shown) {
      includes(result.stopped, file, 'the stop text');
      includes(report, file, 'the report');
      assert.ok(!filesIn(s.main, base).includes(file), `${file} is in a commit of the run`);
    }
    assert.strictEqual(s.main.read('src/c.js'), AGREED, 'no tracked file is reverted');
    assert.strictEqual(s.main.read('src/partial.js'), 'module.exports = "partial";\n');
    assert.ok(!done.labels().includes('review-fix:revert'));
    neverGreen(result);
    assert.doesNotMatch(report, /Before merging/);
    assert.match(report, /Do not merge/i);
  });
}

const SHARED = { 'src/shared.js': 'const one = 1;\n\n\n\n\n\n\nconst two = 2;\nmodule.exports = one + two;\n', 'test/shared.test.js': typeTest('shared') };
const TWO = { correctness: [finding('src/a.js'), finding('src/b.js')] };
const failedEdit = (agent) => agent.edit({ 'src/c.js': AGREED, 'src/partial.js': 'module.exports = "partial";\n' });

for (const how of ['stays red', 'returns nothing']) {
  test(`an unresolved review fix (it ${how}) does not put its partial edits into the commit of a later fix`, async () => {
    const s = setup();
    const base = s.main.head();
    const done = await go(s, {
      findings: TWO,
      override: (agent) => {
        if (!isReviewFix(agent)) return undefined;
        if (fixesFile(agent, 'src/a.js')) return how === 'stays red' ? staysRed(agent, failedEdit) : (failedEdit(agent), null);
        return fixes(agent, () => agent.edit({ 'src/b.js': source(3) }));
      },
    });
    const { result } = done;
    assert.deepStrictEqual(result.review.fixed.map((f) => f.file), ['src/b.js'], result.summary);
    assert.ok(done.labels().includes('review-fix:commit'));
    assert.ok(filesIn(s.main, base).includes('src/b.js'));
    for (const file of ['src/c.js', 'src/partial.js']) {
      assert.ok(!filesIn(s.main, base).includes(file), `${file} is in a commit`);
      includes(result.stopped, file, 'the stop text');
    }
    assert.strictEqual(s.main.read('src/c.js'), AGREED);
    assert.strictEqual(s.main.read('src/partial.js'), 'module.exports = "partial";\n');
    neverGreen(result);
  });
}

test('a later review fix of a file that holds unresolved edits is not committed or marked fixed', async () => {
  const s = setup({ files: SHARED });
  const base = s.main.head();
  const first = SHARED['src/shared.js'].replace('one = 1', 'one = 100');
  const both = first.replace('two = 2', 'two = 200');
  const done = await go(s, {
    findings: TWO,
    override: (agent) => {
      if (!isReviewFix(agent)) return undefined;
      if (fixesFile(agent, 'src/a.js')) return staysRed(agent, () => agent.edit({ 'src/shared.js': first }));
      return fixes(agent, () => agent.edit({ 'src/shared.js': both, 'src/b.js': source(3), 'src/c.js': AGREED }));
    },
  });
  const { result } = done;
  assert.deepStrictEqual(result.review.fixed, [], result.summary);
  assert.ok(!done.labels().includes('review-fix:commit'), done.labels().join(' '));
  assert.deepStrictEqual(filesIn(s.main, base), ['src/a.js', 'test/a.test.js']);
  assert.match(String(result.stopped), /hold uncommitted edits[^.]*src\/shared\.js|src\/shared\.js[^.]*hold/, result.summary);
  assert.strictEqual(s.main.read('src/shared.js'), both);
  assert.strictEqual(s.main.read('src/b.js'), source(3));
  includes(result.stopped, 'src/b.js', 'the stop text');
});

test('a later fix that fails in a file of a resolved fix leaves that file out of every commit', async () => {
  const s = setup({ files: SHARED });
  const base = s.main.head();
  const first = SHARED['src/shared.js'].replace('one = 1', 'one = 100');
  const both = first.replace('two = 2', 'two = 200');
  const done = await go(s, {
    findings: TWO,
    override: (agent) => {
      if (!isReviewFix(agent)) return undefined;
      if (fixesFile(agent, 'src/a.js')) return fixes(agent, () => agent.edit({ 'src/shared.js': first, 'src/c.js': AGREED }));
      return staysRed(agent, () => agent.edit({ 'src/shared.js': both }));
    },
  });
  const { result } = done;
  assert.deepStrictEqual(result.review.fixed, [], result.summary);
  assert.ok(!done.labels().includes('review-fix:commit'), done.labels().join(' '));
  assert.deepStrictEqual(filesIn(s.main, base), ['src/a.js', 'test/a.test.js']);
  assert.strictEqual(s.main.read('src/shared.js'), both);
  for (const file of ['src/shared.js', 'src/c.js']) includes(result.stopped, file, 'the stop text');
});

test('a full-suite fix of an outside file that was already dirty is found by content, and stops the run', async () => {
  const s = setup();
  const base = s.main.head();
  const done = await go(s, {
    override: (agent) => {
      if (isDiagnose(agent)) {
        s.main.write('lib/dirty.js', source('"before"'));
        return diagnosis({ kind: 'fix' });
      }
      return isFullFix(agent) ? fixes(agent, () => {
        agent.edit({ 'src/c.js': AGREED, 'lib/dirty.js': source('"before, and the fix"') });
        return ['src/c.js'];
      }) : undefined;
    },
  });
  includes(done.result.stopped, 'lib/dirty.js', 'the stop text');
  assert.ok(!done.labels().includes('full-suite:commit'));
  assert.ok(!filesIn(s.main, base).includes('lib/dirty.js'));
  assert.strictEqual(s.main.read('lib/dirty.js'), source('"before, and the fix"'));
});

test('the run does not report the full suite as passed when it passes only with uncommitted fix edits', async () => {
  const s = setup();
  const done = await go(s, {
    findings: { correctness: [finding('src/a.js')] },
    // The suite is red at the committed HEAD, and this edit that does not resolve makes it green.
    override: (agent) => (isReviewFix(agent) ? staysRed(agent, () => agent.edit({ 'src/c.js': AGREED })) : undefined),
  });
  const { result } = done;
  const proof = s.world.cli(['full-record']);
  assert.strictEqual(proof.json.passed, true, 'the suite does pass on the tree');
  neverGreen(result);
  assert.match(result.fullSuite.text, /^FULL SUITE NOT GREEN: not proven for the branch/);
  includes(result.fullSuite.text, 'src/c.js', 'the full-suite text');
  assert.match(result.reviewedText, /NOT READY TO MERGE.*src\/c\.js/);
  const notice = s.main.read('.ultimate-workflow/run/f/notifications.jsonl').split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((n) => n.kind === 'finished');
  assert.match(notice.action, /do not merge yet/);
  assert.doesNotMatch(notice.action, /then merge/);
  const report = reportOf(s.world, result);
  assert.doesNotMatch(report, /Before merging|Full suite: passed/);
  includes(report, 'src/c.js', 'the report');
  assert.strictEqual(s.main.show('HEAD', 'src/c.js'), BROKEN);

  // A resume that commits nothing says the same, and the held edit does not stop it from starting.
  const again = await go(s, { start: s.world.start({ resume: true }) });
  neverGreen(again.result);
  includes(again.result.stopped, 'src/c.js', 'the stop text of the resume');
  includes(again.result.reviewedText, 'NOT READY TO MERGE', 'the review line of the resume');
  assert.strictEqual(s.main.read('src/c.js'), AGREED);
  assert.strictEqual(s.main.show('HEAD', 'src/c.js'), BROKEN);
});

test('edits of an unresolved fix stay out of every later commit and park, do not block a resume, and a first start still stops', async () => {
  const s = setup({ cards: [CARD, { name: 'z', paths: ['src/z.js'] }] });
  const done = await go(s, {
    cards: { a: WORK, z: { tests: { 'test/z.test.js': testOf('z', 1) }, code: { 'src/z.js': source(1) } } },
    findings: { correctness: [finding('src/a.js')] },
    override: (agent) => (isReviewFix(agent) ? staysRed(agent, failedEdit) : undefined),
  });
  includes(done.result.stopped, 'src/partial.js', 'the stop text');
  const { main, world } = s;
  const held = () => assert.deepStrictEqual(noPlan(main.status()).map((l) => l.slice(3)).filter((f) => /c\.js|partial\.js/.test(f)).sort(), ['src/c.js', 'src/partial.js']);
  const first = world.cli(['run-start', '--plan', world.planFile, '--feature', 'f']);
  assert.strictEqual(first.json.ok, false, first.stdout);
  includes(first.json.reason, 'src/partial.js', 'a first start');

  // A park of later work leaves the held edits where they are.
  main.write('src/z.js', `// five\n${source(1)}`);
  const park = world.cli(['park', '--plan', world.planFile, '--card', 'z', '--feature', 'f', '--reason', 'held for the test']);
  assert.strictEqual(park.json.ok, true, park.stdout + park.stderr);
  assert.strictEqual(main.show(park.json.branch, 'src/c.js'), BROKEN);
  assert.strictEqual(main.show(park.json.branch, 'src/partial.js'), null);
  held();
  // With no baseline on record the resume takes a new one, and the held source file does not stop that.
  main.remove('.ultimate-workflow/baseline.json');
  const resumed = world.cli(['run-start', '--plan', world.planFile, '--feature', 'f', '--resume-card', 'z']);
  assert.strictEqual(resumed.json && resumed.json.ok, true, resumed.stdout + resumed.stderr);
  held();

  // A later card commit leaves them too.
  assert.strictEqual(world.sh(`node "${h.fwd(h.VERIFY)}" --plan PLAN-f.md --full`).status, 0);
  const commit = world.cli(['card-commit', '--plan', world.planFile, '--card', 'z', '--feature', 'f']);
  assert.strictEqual(commit.json.ok, true, commit.stdout + commit.stderr);
  assert.strictEqual(main.show('HEAD', 'src/z.js'), `// five\n${source(1)}`);
  assert.strictEqual(main.show('HEAD', 'src/c.js'), BROKEN);
  assert.strictEqual(main.show('HEAD', 'src/partial.js'), null);
  assert.ok(commit.json.dropped.some((d) => d.startsWith('src/partial.js ')), JSON.stringify(commit.json));
  held();

  // Work that changes a held file cannot be committed with the old edit or without the new one: the commit is refused.
  main.write('src/z.js', `// six\n${source(1)}`);
  main.write('src/c.js', source("'agreed, and the work of a later card'"));
  assert.strictEqual(world.sh(`node "${h.fwd(h.VERIFY)}" --plan PLAN-f.md --full`).status, 0);
  const head = main.head();
  const refused = world.cli(['card-commit', '--plan', world.planFile, '--card', 'z', '--feature', 'f']);
  assert.strictEqual(refused.json.ok, false, refused.stdout);
  includes(refused.json.reason, 'src/c.js', 'the refusal');
  assert.strictEqual(main.head(), head);

  // Once the user has committed them, nothing is held any more.
  main.git('add', '-A');
  main.git('commit', '-q', '-m', 'the user keeps the edits');
  const state = world.cli(['run-state', '--feature', 'f']);
  assert.deepStrictEqual(state.json.held, [], state.stdout);
});
