'use strict';

// PLAN-lighter-flow.md, card finish: rule 25 (the full-suite fix and its review) and rule 27's final repairs under rule 11.
// The other finish rules are in holds-finish.test.js; the shared world is lib/holds-finish-world.js.
//
// What is real: run-start, the run script, every command step, verify.js, git and the commit check, in temporary
// repositories (lib/run-harness.js). Only the model roles are fakes. A host or a package source is only text.

const test = require('node:test');
const assert = require('node:assert');
const {
  h, holds, source, WHOLE, AGREED, FILES, PLAIN, setup, diagnosis, isDiagnose, isFullFix, isReviewFix, fullFixes, finding, go, fixes, red,
  reportOf, committed, notReady, ready, isCheck,
} = require('./lib/holds-finish-world.js');

// ---- rule 25 -----------------------------------------------------------------------------------

const EXTRA = Array.from({ length: 100 }, (_, i) => `lib/extra${String(i).padStart(3, '0')}.js`);
const manyFiles = { 'src/c.js': AGREED, ...Object.fromEntries(EXTRA.map((f, i) => [f, source(i)])) };

test('rule 25: a full-suite fix has no file limit and each extra file is listed with its reason', async () => {
  const world = setup();
  const base = world.main.head();
  const done = await go(world, {
    override: (agent) => (isFullFix(agent) ? fixes(agent, manyFiles, { extraFiles: [{ file: EXTRA[7], why: 'REASON-SEVEN it holds the shared value' }] }) : undefined),
  });
  assert.strictEqual(done.result.stopped, undefined, done.result.summary);
  assert.match(done.result.fullSuite.text, /^Full suite: passed after 1 fix round/);
  const held = committed(world, base);
  for (const f of EXTRA) assert.ok(held.includes(f), `${f} is not committed`);
  const prompt = done.calls.find((c) => c.label === 'full-suite:fix-1').prompt;
  assert.ok(prompt.includes(holds().rowOf(25).agent), 'the fix agent reads the row of rule 25');
  assert.doesNotMatch(prompt, /when the fix needs another file, change nothing/);
  ready(world, done.result);
  const report = reportOf(world, done.result);
  const lines = report.split('\n').filter((l) => l.includes(holds().rowOf(25).user));
  assert.strictEqual(lines.length, 100, `one entry for each extra file: ${lines.length}`);
  for (const f of EXTRA) assert.strictEqual(lines.filter((l) => l.includes(f)).length, 1, f);
  assert.match(lines.find((l) => l.includes(EXTRA[7])), /REASON-SEVEN/);
  assert.match(lines.find((l) => l.includes(EXTRA[8])), /no reason given/);
  assert.ok(!lines.some((l) => l.includes('src/c.js')), 'a file of the branch or a card is no extra file');
});

const CHECKS = {
  'a failed review': (agent) => (isCheck(agent) ? null : undefined),
  'an open blocking finding': (agent) => (isCheck(agent) ? { lensVerdict: 'read', diffMarker: h.echoedMarker(agent.prompt), findings: [finding('lib/extra001.js')] } : undefined),
};

test('rule 25: a review of the full-suite fix checks each extra file', async () => {
  const world = setup({ front: { experts: '[quality]' } });
  let diff = '';
  let prompt = '';
  const done = await go(world, {
    override: (agent) => {
      if (isCheck(agent) && !diff) {
        diff = world.main.read('.ultimate-workflow/review.diff');
        prompt = agent.prompt;
      }
      return isFullFix(agent) ? fixes(agent, manyFiles) : undefined;
    },
  });
  assert.ok(diff, `no review of the fix: ${done.labels().join(' ')}`);
  for (const f of EXTRA) {
    assert.ok(diff.includes(`b/${f}`), `the diff of the review does not hold ${f}`);
    assert.ok(prompt.includes(f), `the review is not told of ${f}`);
  }
  ready(world, done.result);

  for (const [name, answer] of Object.entries(CHECKS)) {
    const w = setup({ front: { experts: '[quality]' } });
    const bad = await go(w, {
      override: (agent) => {
        const own = answer(agent);
        if (own !== undefined) return own;
        return isFullFix(agent) ? fixes(agent, { 'src/c.js': AGREED, 'lib/extra001.js': source(1) }) : undefined;
      },
    });
    assert.ok(bad.labels().includes('full-suite:commit'), `${name}: ${bad.labels().join(' ')}`);
    notReady(w, bad.result, name);
  }
});

test('rule 25: the fix review runs when the extra files are only tests or non-code files', async () => {
  const reads = (file) => WHOLE.replace("fs.readFileSync('src/c.js', 'utf8')", `(fs.existsSync('${file}') ? fs.readFileSync('${file}', 'utf8') : 'not there')`);
  const rows = [
    ['only a test file', {}, { 'test/whole.test.js': "require('node:test')('the whole branch agrees', () => {});\n" }, 'test/whole.test.js'],
    ['only a configuration file', { 'test/whole.test.js': reads('data/settings.txt'), 'data/settings.txt': 'no\n' }, { 'data/settings.txt': 'agreed\n' }, 'data/settings.txt'],
  ];
  for (const [name, files, change, extra] of rows) {
    for (const answers of [true, false]) {
      const world = setup({ files: { ...FILES, ...files } });
      let diff = '';
      const done = await go(world, {
        override: (agent) => {
          if (isCheck(agent)) {
            diff = world.main.read('.ultimate-workflow/review.diff');
            if (!answers) return null;
          }
          return isFullFix(agent) ? fixes(agent, change) : undefined;
        },
      });
      assert.ok(diff.includes(`b/${extra}`), `${name}: the review of the fix does not get ${extra}: ${done.labels().join(' ')}`);
      assert.ok(reportOf(world, done.result).split('\n').some((l) => l.includes(holds().rowOf(25).user) && l.includes(extra)), name);
      if (answers) ready(world, done.result);
      else notReady(world, done.result, name);
    }
  }
});

// ---- rule 27: rule 11 and not a limit of tries -------------------------------------------------

const DISTINCT = ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta'];
/** A fix round that ends with a real failed run of verify.js: `ran` is what its runner prints (null: no run). */
// A fix round that tried something changes the file it fixes (rule 11 stops at once on a round that changed none).
let tried = 0;
const failsAs = (agent, ran, file) => {
  if (file) {
    tried += 1;
    agent.world.main.write(file, `${agent.world.main.read(file)}// try ${tried}\n`);
  }
  if (ran !== null) h.failedRun(agent.world, ran, { sh: (c) => agent.sh(c) });
  return red(`${ran === null ? 'nothing' : ran}`);
};
const analysis = () => ({ ...diagnosis(), cause: 'MARK-cause', evidence: 'MARK-evidence', whyNotFixed: 'MARK-why', plan: 'MARK-plan' });
const ANALYSED = /MARK-cause[\s\S]*MARK-evidence[\s\S]*MARK-why[\s\S]*MARK-plan/;
const isRootCause = (agent) => /:root-cause-\d+$/.test(agent.label);
const analysisPrompt = /The approach that failed: tried alpha[\s\S]*MARK-cause[\s\S]*MARK-plan[\s\S]*say in your summary why/;
const KINDS = {
  'the review fix': { is: isReviewFix, label: /^review-fix:\d+$/, findings: { correctness: [finding('src/a.js')] }, work: { 'src/a.js': `// fixed\n${source(2)}` }, first: {} },
  'the full-suite fix': { is: isFullFix, label: /^full-suite:fix-\d+$/, findings: {}, work: { 'src/c.js': AGREED }, first: {} },
};

test('rule 27: final repairs follow rule 11, not a try limit', async () => {
  for (const [name, kind] of Object.entries(KINDS)) {
    const files = kind.is === isReviewFix ? PLAIN : FILES;
    // More lists of failing tests than any limit of tries, each new, then green.
    const many = setup({ files });
    let n = 0;
    const done = await go(many, {
      findings: kind.findings,
      override: (agent) => {
        if (!kind.is(agent)) return undefined;
        n += 1;
        return n <= DISTINCT.length ? failsAs(agent, [DISTINCT[n - 1]]) : fixes(agent, kind.work);
      },
    });
    assert.strictEqual(done.calls.filter((c) => kind.label.test(c.label)).length, 7, `${name}: ${done.result.summary}`);
    assert.strictEqual(done.result.stopped, undefined, `${name}: ${done.result.summary}`);
    assert.ok(!done.calls.some(isRootCause), name);
    ready(many, done.result);

    // The same list each time. Names that cannot be read end the same loop (holds-loop.test.js proves that case).
    for (const [what, ran, agents, why] of [
      ['the same tests', () => [DISTINCT[0]], 3, /failing tests that were seen before came back after the root-cause analysis/],
    ]) {
      const label = `${name}, ${what}`;
      const same = setup({ files });
      let tries = 0;
      const stuck = await go(same, {
        findings: kind.findings,
        override: (agent) => {
          if (isRootCause(agent)) return analysis();
          if (!kind.is(agent)) return undefined;
          tries += 1;
          assert.ok(tries <= agents, `${label}: one fix agent too many`);
          return failsAs(agent, ran(tries), Object.keys(kind.work)[0]);
        },
        maxCalls: 80,
      });
      const asked = stuck.calls.filter((c) => kind.label.test(c.label)).map((c) => c.prompt);
      assert.strictEqual(asked.length, agents, `${label}: ${stuck.result.summary}`);
      const roots = stuck.calls.filter(isRootCause);
      assert.strictEqual(roots.length, 1, `${label}: ${stuck.labels().join(' ')}`);
      assert.match(roots[0].prompt, /root-cause step/, label);
      assert.ok(roots[0].schema.required.includes('whyNotFixed'), label);
      assert.doesNotMatch(asked[1], /MARK-cause/, `${label}: after the first failed round`);
      assert.match(asked[2], what === 'the same tests' ? analysisPrompt : ANALYSED, `${label}: after the second failed round`);
      assert.ok(asked[2].includes(holds().rowOf(11).agent), label);
      const told = `${stuck.result.fullSuite.text} ${JSON.stringify(stuck.result.review.decisions || [])}`;
      assert.match(told, why, label);
      assert.match(told, ANALYSED, `${label}: the stop shows the analysis`);
      // A finding that stays open is listed; a full suite that stays red is never ready.
      if (kind.is === isFullFix) assert.match(notReady(same, stuck.result, label).report, ANALYSED, label);
      else {
        assert.deepStrictEqual(stuck.result.review.fixed, [], label);
        assert.match(reportOf(same, stuck.result), ANALYSED, label);
      }
    }
  }
});

test('rule 27: a full run that stays red after a green fix follows rule 11', async () => {
  // A related run that always passes: each fix agent can report green while the real full run stays red.
  const episodes = () => setup({ files: { ...FILES, 'related.js': '\n' }, front: { test_related_command: 'node related.js {files}' } });
  const oneRoundEach = (done) => assert.deepStrictEqual(done.labels().filter((l) => /^full-suite:loop-\d+$/.test(l)).length, fullFixes(done).length, 'each fix is green in its own first round');
  // Other failing tests each time for 6 episodes, then green: the name of the test holds the text of src/c.js.
  const named = WHOLE.replace("test('the whole branch agrees', () => {", "test(`the whole branch agrees with ${fs.readFileSync('src/c.js', 'utf8').trim()}`, () => {");
  const many = setup({ files: { ...FILES, 'related.js': '\n', 'test/whole.test.js': named }, front: { test_related_command: 'node related.js {files}' } });
  let n = 0;
  const done = await go(many, {
    override: (agent) => {
      if (!isFullFix(agent)) return undefined;
      n += 1;
      return fixes(agent, { 'src/c.js': n <= 5 ? source(`'${DISTINCT[n - 1]}'`) : AGREED });
    },
    maxCalls: 300,
  });
  assert.strictEqual(fullFixes(done).length, 6, done.result.summary);
  assert.strictEqual(done.labels().filter((l) => /^full-run:loop-\d+$/.test(l)).length, 6, 'each failed full run is one round of one loop');
  oneRoundEach(done);
  assert.match(done.result.fullSuite.text, /^Full suite: passed after 6 fix rounds/, done.result.summary);
  ready(many, done.result);

  // The same failing test after each fix that reports green and changes an allowed file in another way. The whole-branch
  // test does not read that file, so the related run of the fix is green.
  const same = episodes();
  let tries = 0;
  const diagnoses = [];
  const stuck = await go(same, {
    override: (agent) => {
      if (isDiagnose(agent)) {
        diagnoses.push(agent.call);
        return analysis();
      }
      if (!isFullFix(agent)) return undefined;
      tries += 1;
      assert.ok(tries < 4, 'a fourth fix agent');
      return fixes(agent, { 'src/b.js': source(10 + tries) }, { summary: `ATTEMPT-${tries}` });
    },
    maxCalls: 300,
  });
  const asked = fullFixes(stuck).map((c) => c.prompt);
  assert.strictEqual(asked.length, 2, `the third failed full run stops: ${stuck.result.summary}`);
  assert.doesNotMatch(diagnoses[0].prompt, /root-cause step/);
  assert.match(diagnoses[1].prompt, /root-cause step[\s\S]*the whole branch agrees|the whole branch agrees[\s\S]*root-cause step/);
  assert.ok(diagnoses[1].schema.required.includes('whyNotFixed') && diagnoses[1].schema.required.includes('kind'));
  assert.doesNotMatch(asked[0], /The approach that failed/);
  assert.match(asked[1], /The approach that failed: ATTEMPT-1[\s\S]*MARK-cause[\s\S]*MARK-plan[\s\S]*say in your summary why/);
  oneRoundEach(stuck);
  assert.match(stuck.result.fullSuite.text, /^FULL SUITE NOT GREEN: failing tests that were seen before came back after the root-cause analysis/);
  assert.match(stuck.result.fullSuite.text, ANALYSED, 'the stop shows the analysis');
  assert.match(notReady(same, stuck.result, 'the same tests').report, ANALYSED);
});

