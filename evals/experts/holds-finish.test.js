'use strict';

// PLAN-lighter-flow.md, card finish: rules 24, 25 and 27 of memory/holds.md, and the one repair of rule 14 at the end of
// a run. Rule 26 keeps its present tests.
//
// What is real: run-start, the run script, every command step, verify.js, git and the commit check, in temporary
// repositories (lib/run-harness.js). Only the model roles are fakes. A host or a package source is only text.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./lib/run-harness.js');

const holds = () => require(path.join(h.PLUGIN, 'lib', 'holds.js'));
const source = (value) => `module.exports = ${value};\n`;
const testOf = (name, value) => `const test = require('node:test');\nconst assert = require('node:assert');\ntest('${name} is ${value}', () => assert.strictEqual(require('../src/${name}.js'), ${value}));\n`;
const typeTest = (name) => `const test = require('node:test');\nconst assert = require('node:assert');\ntest('${name} loads', () => assert.ok(require('../src/${name}.js') !== undefined));\n`;
const BASE_TEST = "require('node:test')('base', () => {});\n";
// Green before the run. After card a (src/a.js is 2) it fails until src/c.js says "agreed". It imports nothing, so no
// related run picks it: only a full run meets it. Its failure shows the text of src/c.js.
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
const FILES = { 'src/a.js': source(1), 'src/b.js': source(1), 'src/c.js': BROKEN, 'test/c.test.js': typeTest('c'), 'test/whole.test.js': WHOLE };
const FRONT = { test_command: 'node --test', test_related_command: 'node --test {tests}' };
const CARD = { name: 'a', paths: ['src/a.js', 'src/b.js', 'src/c.js', 'test/a.test.js'] };
const WORK = { tests: { 'test/a.test.js': testOf('a', 2) }, code: { 'src/a.js': source(2) } };
// A project whose full run is green at every step.
const PLAIN = { 'src/a.js': source(1), 'src/b.js': source(1), 'test/base.test.js': BASE_TEST };

function setup({ files = FILES, front = {}, cards = [CARD], extra = '' } = {}) {
  const world = h.createWorld({ files });
  world.main.write(world.planFile, h.planText({ front: { ...FRONT, ...front }, cards, extra }));
  world.confirm();
  world.main.commit('the confirmed plan');
  return world;
}

const diagnosis = (extra = {}) => ({ cause: 'the branch does not agree with itself', signature: 'whole', suggestedFix: 'make c agree', confidence: 'high', kind: 'fix', ...extra });
const isDiagnose = (agent) => /^full-suite.*:diagnose$/.test(agent.label);
const isFullFix = (agent) => /^full-suite:fix-\d+$/.test(agent.label);
const isReviewFix = (agent) => /^review-fix:\d+$/.test(agent.label);
const fullFixes = (done) => done.calls.filter((c) => /^full-suite:fix-\d+$/.test(c.label));
const finding = (file, extra = {}) => ({ file, line: 1, what: `a fault in ${file}`, howItFails: 'it gives the wrong value', confidence: 'high', severity: 'high', ...extra });

/** The real run. A test that gives no diagnosis of its own gets one that asks for a fix. */
const go = (world, { cards = { a: WORK }, findings = {}, override = null, before, relay, maxCalls } = {}) => world.run(world.start(), h.standardModels({
  cards,
  findings,
  override: async (agent) => {
    const own = override ? await override(agent) : undefined;
    if (own !== undefined) return own;
    return isDiagnose(agent) ? diagnosis() : undefined;
  },
}), { before, relay, maxCalls });

/** A fake fix that edits through `change` and then runs the real verify command. */
const fixes = (agent, change, extra = {}) => {
  const changed = (typeof change === 'function' ? change(agent) : agent.edit(change)) || [];
  return h.built(agent.verify({ targeted: 'node --test' }), changed, extra);
};
const red = (failureOutput, changed = []) => ({ green: false, filesChanged: changed, failureOutput, summary: `tried ${failureOutput}` });

function reportOf(world, result) {
  return world.main.read(world.finish(result).report);
}
const finishedNotice = (world) => (world.finishLast(), world.main.read('.ultimate-workflow/run/f/notifications.jsonl').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((n) => n.kind === 'finished').pop());
const subjects = (world) => world.main.git('log', '--format=%s').split('\n');
const committed = (world, base) => world.main.git('log', '--format=', '--name-only', `${base}..HEAD`).split('\n').filter((f) => f && !f.startsWith('PLAN-') && f !== '.gitignore');

/** The report, the summary and the notice all say that the branch is not ready. */
function notReady(world, result, why = '') {
  const notice = finishedNotice(world);
  const report = reportOf(world, result);
  assert.match(result.summary, /NOT READY TO MERGE|NOT REVIEWED/, `${why}: ${result.summary}`);
  assert.match(notice.reason, /NOT READY TO MERGE|NOT REVIEWED/, `${why}: ${notice.reason}`);
  assert.match(notice.action, /do not merge/i, `${why}: ${notice.action}`);
  assert.doesNotMatch(notice.action, /then merge/, why);
  assert.match(report, /Do not merge/i, `${why}: ${report}`);
  assert.doesNotMatch(report, /Before merging/, why);
  return { notice, report };
}

/** The report, the summary and the notice of a run that is ready. */
function ready(world, result) {
  assert.doesNotMatch(result.summary, /NOT READY|NOT REVIEWED|NOT GREEN/, result.summary);
  assert.match(finishedNotice(world).action, /then merge uw\/run\/f/);
  assert.doesNotMatch(reportOf(world, result), /Do not merge/i);
}

// ---- rule 24 -----------------------------------------------------------------------------------

const isCommit = (c) => / card-(commit|close) /.test(c.command);
const commitsOf = (done) => done.commands.filter(isCommit);
/** The test runs that the run itself asked for after the card was first committed: not the ones of a model role. */
const testRunsOf = (done) => {
  const from = done.commands.findIndex(isCommit);
  return done.commands.slice(from < 0 ? done.commands.length : from).filter((c) => /^a:/.test(c.label) && /verify\.js"? /.test(c.command) && !isCommit(c));
};

/** A run of one card in which `change(world, n)` runs before the n-th command step that commits the card. */
async function commitRun(change, files = PLAIN) {
  const world = setup({ files, cards: [CARD] });
  let n = 0;
  const done = await go(world, { before: ({ commands }) => { if (commands.some((c) => / card-(commit|close) /.test(c))) change(world, ++n); } });
  return { world, done };
}
const touch = (world) => world.main.write('src/a.js', `${source(2)}// written after the tests ran\n`);

test('rule 24: a card commit with only an old test result runs the tests again and retries one time', async () => {
  const { world, done } = await commitRun((w, n) => { if (n === 1) touch(w); });
  assert.deepStrictEqual(done.result.cards.map((c) => [c.card, c.status]), [['a', 'committed']], done.result.summary);
  assert.strictEqual(commitsOf(done).length, 2, 'the refused commit and the one retry');
  assert.strictEqual(testRunsOf(done).length, 1, 'exactly one new test run');
  assert.strictEqual(subjects(world).filter((s) => s === 'card a: card a').length, 1, 'one commit');
  assert.match(world.main.show('HEAD', 'src/a.js'), /written after the tests ran/);
  ready(world, done.result);
  const report = reportOf(world, done.result);
  const lines = report.split('\n').filter((l) => l.includes(holds().rowOf(24).user));
  assert.strictEqual(lines.length, 1, report);
  assert.match(lines[0], /card a.*tests ran again/);
});

test('rule 24: a result that is old again after the retry stops the card', async () => {
  const { world, done } = await commitRun((w, n) => w.main.write('src/a.js', `${source(2)}// change ${n}\n`));
  assert.deepStrictEqual(done.result.cards.map((c) => [c.card, c.status]), [['a', 'parked']], done.result.summary);
  assert.strictEqual(commitsOf(done).length, 2, 'exactly two card-commit command steps');
  assert.strictEqual(testRunsOf(done).length, 1);
  assert.match(done.result.cards[0].reason, /the commit was refused/);
  assert.ok(!subjects(world).includes('card a: card a'));
});

const REFUSALS = {
  'a failed test': {
    commits: 1, runs: 0,
    change: (w) => {
      w.main.write('src/a.js', source(3));
      w.sh(`node "${h.fwd(h.VERIFY)}" --plan PLAN-f.md`);
    },
  },
  'a failed rerun': { commits: 1, runs: 1, change: (w) => w.main.write('src/a.js', source(3)), reason: /ran again and failed/ },
  'a second file that changed': {
    commits: 2, runs: 1,
    change: (w, n) => (n === 1 ? touch(w) : w.main.write('src/b.js', source(5))),
  },
  'a wrong branch': { commits: 1, runs: 0, change: (w) => { touch(w); w.main.git('switch', '-q', '-c', 'other'); } },
  'a git refusal': {
    commits: 1, runs: 0,
    change: (w) => fs.writeFileSync(path.join(w.main.dir, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\necho refused by the hook >&2\nexit 1\n', { mode: 0o755 }),
  },
  'mixed old edits': {
    commits: 1, runs: 0,
    change: (w) => {
      w.main.write('.ultimate-workflow/run/hold.json', '["src/a.js"]');
      assert.strictEqual(w.cli(['fix-hold', '--plan', w.planFile, '--from', '.ultimate-workflow/run/hold.json']).json.ok, true);
      touch(w);
    },
  },
  'an old result together with another missing item': {
    commits: 1, runs: 0,
    change: (w) => {
      touch(w);
      w.main.write(w.planFile, w.main.read(w.planFile).replace('tests_confirmed: true', 'tests_confirmed: false'));
    },
  },
};

test('rule 24: each other refusal stops the card with no retry', async () => {
  for (const [name, row] of Object.entries(REFUSALS)) {
    const { world, done } = await commitRun(row.change);
    assert.strictEqual(commitsOf(done).length, row.commits, `${name}: card-commit steps; ${done.result.summary}`);
    assert.strictEqual(testRunsOf(done).length, row.runs, `${name}: test runs of the run`);
    assert.notStrictEqual(done.result.cards[0].status, 'committed', `${name}: ${done.result.summary}`);
    assert.ok(!world.main.git('log', '--all', '--format=%H %s').split('\n').filter((l) => l.endsWith(' card a: card a')).length, `${name}: no commit of the card`);
    if (row.reason) assert.match(done.result.cards[0].reason, row.reason, name);
  }
});

test('rule 24: the retry runs again what covered each repository, and never the whole suite for a plan with no related command', async () => {
  // No command for related tests: the retry runs the named tests of the card again.
  const named = setup({ files: PLAIN, front: { test_related_command: '' } });
  const work = { tests: WORK.tests, code: (agent) => agent.edit({ 'src/a.js': source(2) }) };
  let n = 0;
  const done = await go(named, {
    cards: { a: work },
    before: ({ commands }) => { if (commands.some((c) => / card-(commit|close) /.test(c)) && ++n === 1) touch(named); },
    override: (agent) => {
      if (!/^a:attempt-1$/.test(agent.label)) return undefined;
      const changed = agent.edit({ 'src/a.js': source(2) });
      return h.built(agent.verify({ targeted: 'node --test test/a.test.js' }), changed);
    },
  });
  assert.deepStrictEqual(done.result.cards.map((c) => c.status), ['committed'], done.result.summary);
  assert.strictEqual(testRunsOf(done).length, 1);
  assert.match(testRunsOf(done)[0].command, /--targeted-file/);
  assert.match(testRunsOf(done)[0].stdout, /node --test test\/a\.test\.js/);

  // A second repository whose result is old: its own tests run again.
  const world = h.createWorld({ files: PLAIN });
  const demo = world.addRepo('demo', { 'src/d.js': source(1), 'test/base.test.js': BASE_TEST });
  const cards = [{ ...CARD, paths: [...CARD.paths, 'demo:src/d.js'] }];
  world.main.write(world.planFile, h.planText({ front: { ...FRONT, repos: 'demo=../demo', 'test_command@demo': 'node --test' }, cards }));
  world.confirm();
  world.main.commit('the confirmed plan');
  let m = 0;
  const both = await go(world, {
    before: ({ commands }) => { if (commands.some((c) => / card-(commit|close) /.test(c)) && ++m === 1) demo.write('src/d.js', `${source(2)}// later\n`); },
    override: (agent) => {
      if (!/^a:attempt-1$/.test(agent.label)) return undefined;
      const changed = agent.edit({ 'src/a.js': source(2), 'demo:src/d.js': source(2) });
      assert.strictEqual(agent.sh(`node "${h.fwd(h.VERIFY)}" --plan PLAN-f.md --repo demo --full`).status, 0);
      return h.built(agent.sh(`node "${h.fwd(h.VERIFY)}" --plan PLAN-f.md`), changed);
    },
  });
  assert.deepStrictEqual(both.result.cards.map((c) => c.status), ['committed'], both.result.summary);
  assert.strictEqual(commitsOf(both).filter((c) => c.label.startsWith('a:')).length, 2);
  assert.strictEqual(testRunsOf(both).length, 1);
  assert.match(testRunsOf(both)[0].command, /--repo demo/);
  assert.match(demo.show('HEAD', 'src/d.js'), /later/);
});

test('rule 24: a sensitive file that the tests of the retry write is judged again and is not committed', async () => {
  // The test of the card writes .npmrc only when it runs on the later content, so only the retry writes it.
  const writer = `${testOf('a', 2)}test('writes', () => { const fs = require('node:fs'); if (fs.readFileSync('src/a.js', 'utf8').includes('written after')) fs.writeFileSync('.npmrc', 'registry=other\\n'); });\n`;
  const work = { tests: { 'test/a.test.js': writer }, code: WORK.code };
  const rows = [
    ["a card commit", /^a:(commit|close)/, {}],
    ['the commit of a review fix', /^review-fix:commit/, { correctness: [finding('src/a.js')] }],
  ];
  for (const [name, label, findings] of rows) {
    const world = setup({ files: { ...PLAIN, '.npmrc': 'audit=false\n' }, cards: [CARD] });
    let n = 0;
    const done = await go(world, {
      cards: { a: work },
      findings,
      before: (step) => { if (label.test(step.label) && step.commands.some((c) => / card-(commit|close) /.test(c)) && ++n === 1) touch(world); },
      override: (agent) => (isReviewFix(agent) ? fixes(agent, { 'src/a.js': `${source(2)}// fixed\n` }) : undefined),
    });
    assert.ok(n >= 1, `${name}: the commit step ran: ${done.labels().join(' ')}`);
    // A held card is parked with its work; the file of a fix stays in the tree, not committed.
    const kept = name === 'a card commit' ? world.main.show('uw/parked/f/a', '.npmrc') : world.main.read('.npmrc');
    assert.strictEqual(kept.trim(), 'registry=other', `${name}: the retry wrote the file`);
    assert.strictEqual(world.main.show('HEAD', '.npmrc').trim(), 'audit=false', `${name}: the file is committed`);
    if (name === 'a card commit') {
      assert.deepStrictEqual(done.result.cards.map((c) => [c.card, c.status]), [['a', 'needs-decision']], done.result.summary);
      assert.match(done.result.cards[0].reason, /security: changed the security or permission configuration \.npmrc/);
    } else {
      assert.match(String(done.result.stopped), /needs your decision.*\.npmrc/, done.result.summary);
      notReady(world, done.result, name);
    }
  }
});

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

const isCheck = (agent) => /^review-fixups/.test(agent.who) && agent.role !== 'recheck' && agent.role !== 'refute';
const CHECKS = {
  'a failed review': (agent) => (isCheck(agent) ? null : undefined),
  'an empty review': (agent) => (/^review-fixups/.test(agent.who) ? null : undefined),
  'a partial review': (agent) => (isCheck(agent) && agent.role === 'quality' ? null : undefined),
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
const failsAs = (agent, ran) => {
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

    // The same list each time, and names that cannot be read.
    for (const [what, ran, agents, why] of [
      ['the same tests', () => [DISTINCT[0]], 3, /failing tests that were seen before came back after the root-cause analysis/],
      ['no run', () => null, 5, /could not read the names of the failing tests in 5 failed rounds/],
      ['a run that names no test', (t) => `broken ${t}`, 5, /could not read the names of the failing tests in 5 failed rounds/],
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
          return failsAs(agent, ran(tries));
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

  // A full run whose failure names no test: it ends after 5 failed full runs.
  const unread = setup({ files: { ...FILES, 'related.js': '\n', 'suite.js': "if (require('fs').readFileSync('src/a.js', 'utf8').includes('2')) { console.log('something broke'); process.exit(1); }\n" }, front: { test_command: 'node suite.js', test_related_command: 'node related.js {files}' } });
  let more = 0;
  const ended = await go(unread, {
    cards: { a: { tests: WORK.tests, code: WORK.code } },
    override: (agent) => {
      if (isDiagnose(agent)) return analysis();
      if (!isFullFix(agent)) return undefined;
      more += 1;
      assert.ok(more < 5, 'a fifth fix agent');
      return fixes(agent, { 'src/b.js': source(20 + more) });
    },
    maxCalls: 300,
  });
  assert.strictEqual(fullFixes(ended).length, 4, ended.result.summary);
  assert.match(ended.result.fullSuite.text, /could not read the names of the failing tests in 5 failed rounds/);
  notReady(unread, ended.result, 'unreadable full runs');
});

test('rule 14: an env diagnosis of the full run gets one repair of the folder of the run before the run stops', async () => {
  // The full run fails until a file that git ignores is there: no change of the code is the fix.
  const READY = "require('node:test')('the tool is there', () => { const fs = require('node:fs'); if (fs.readFileSync('src/a.js', 'utf8').includes('2')) require('node:assert').ok(fs.existsSync('.ultimate-workflow/tool'), 'the tool is missing'); });\n";
  for (const works of [true, false]) {
    const world = setup({ files: { ...PLAIN, 'test/tool.test.js': READY } });
    const base = world.main.head();
    const done = await go(world, {
      override: (agent) => {
        if (isDiagnose(agent)) return diagnosis({ kind: 'env', cause: 'the tool is missing', suggestedFix: 'install the tool' });
        if (!isFullFix(agent)) return undefined;
        if (works) agent.world.main.write('.ultimate-workflow/tool', 'installed\n');
        return works ? { green: true, filesChanged: [], summary: 'installed the tool' } : red('the tool cannot be installed');
      },
    });
    assert.strictEqual(fullFixes(done).length, 1, `exactly one repair: ${done.result.summary}`);
    assert.match(fullFixes(done)[0].prompt, /environment/);
    assert.ok(fullFixes(done)[0].prompt.includes(holds().rowOf(14).agent));
    assert.deepStrictEqual(committed(world, base).sort(), ['src/a.js', 'test/a.test.js'], 'the repair commits nothing');
    if (works) {
      assert.strictEqual(done.result.stopped, undefined, done.result.summary);
      assert.match(done.result.fullSuite.text, /^Full suite: passed/);
      ready(world, done.result);
    } else {
      assert.match(String(done.result.stopped), /nothing was changed to make it pass.*the tool is missing/, done.result.summary);
      notReady(world, done.result, 'the repair did not work');
    }
  }
});

// ---- rule 27: code checks each final repair ----------------------------------------------------

const pkg = (more = {}) => `${JSON.stringify({ name: 'x', version: '1.0.0', dependencies: {}, ...more }, null, 2)}\n`;
const MIGRATION = 'db/migrations/001_items.sql';
const TOUCHING = { name: 'a', paths: [...CARD.paths, 'package.json', 'db/migrations/**'] };
// The branch itself changes the migration, the manifest and a source file.
const TOUCHING_WORK = {
  tests: WORK.tests,
  code: { 'src/a.js': source(2), [MIGRATION]: 'CREATE TABLE items (id int);\nCREATE TABLE tags (id int);\n', 'package.json': pkg({ scripts: { check: 'node --test' } }), 'src/b.js': source(7) },
};
const RISKS = {
  'a workflow file outside the files of the run': { change: { '.github/workflows/ci.yml': 'on: push\n' }, names: '.github/workflows/ci.yml' },
  'an edit of an existing migration': { change: { [MIGRATION]: 'CREATE TABLE items (id bigint);\nCREATE TABLE tags (id int);\n' }, names: MIGRATION },
  'a new unplanned dependency': { change: { 'package.json': pkg({ scripts: { check: 'node --test' }, dependencies: { 'left-pad': '1.3.0' } }) }, names: 'package.json' },
  'a new unplanned host': { change: { 'src/b.js': "module.exports = 'https://api.unplanned.test/x';\n" }, names: 'api.unplanned.test' },
  'the review fix': { change: { '.github/workflows/ci.yml': 'on: push\n' }, names: '.github/workflows/ci.yml', review: true },
};

// A change of the manifest makes the related run of the card the whole suite: here the whole-branch test counts only
// once the full run of the end has begun.
const LATE = WHOLE.replace("fs.readFileSync('src/a.js', 'utf8').includes('2')", "fs.existsSync('.ultimate-workflow/full-now')");
const markFullRun = (world) => (step) => {
  if (/^full-suite.*:run$/.test(step.label)) world.main.write('.ultimate-workflow/full-now', '');
};

test('rule 27: an undeclared sensitive change of a final repair is found by code and not committed', async () => {
  // The card adds the migration (a note); the fix then edits a migration that a commit holds.
  const files = { ...FILES, 'test/whole.test.js': LATE, 'package.json': pkg() };
  for (const [name, row] of Object.entries(RISKS)) {
    const world = setup({ files, cards: [TOUCHING] });
    const isRepair = row.review ? isReviewFix : isFullFix;
    let before = '';
    const done = await go(world, {
      cards: { a: row.review ? { tests: WORK.tests, code: { ...TOUCHING_WORK.code, 'src/c.js': AGREED } } : TOUCHING_WORK },
      findings: row.review ? { correctness: [finding('src/a.js')] } : {},
      before: markFullRun(world),
      override: (agent) => {
        if (!isRepair(agent)) return undefined;
        before = world.main.head();
        return fixes(agent, { ...row.change, ...(row.review ? { 'src/a.js': `// fixed\n${source(2)}` } : { 'src/c.js': AGREED }) });
      },
    });
    const { result } = done;
    assert.ok(before, `${name}: no repair ran: ${result.summary}`);
    assert.deepStrictEqual(committed(world, before), [], `${name}: nothing of the fix is committed`);
    assert.ok(String(result.stopped).includes(row.names), `${name}: the reason names the file: ${result.stopped}`);
    assert.match(String(result.stopped), /needs your decision/, name);
    for (const [file, text] of Object.entries(row.change)) assert.strictEqual(world.main.read(file), text, `${name}: ${file} stays in the tree`);
    notReady(world, result, name);
  }

  // The same kind of change that the plan states is committed.
  const world = setup({ files, cards: [TOUCHING], extra: '## Decisions\n\n- The fix may call api.planned.test.' });
  const base = world.main.head();
  const done = await go(world, {
    cards: { a: TOUCHING_WORK },
    before: markFullRun(world),
    override: (agent) => {
      return isFullFix(agent) ? fixes(agent, { 'src/c.js': AGREED, 'src/b.js': "module.exports = 'https://api.planned.test/x';\n" }) : undefined;
    },
  });
  assert.strictEqual(done.result.stopped, undefined, done.result.summary);
  assert.ok(committed(world, base).includes('src/b.js'));
  assert.match(world.main.show('HEAD', 'src/b.js'), /api\.planned\.test/);
  ready(world, done.result);
});

// A test run can write a file that the commit takes: a tracked file, or a new file in the paths of a card. A repair that
// causes such a write declares nothing, so code has to judge the file like each other change of the repair.
const writer = (file, text) => `require('node:test')('writes', () => { const fs = require('node:fs'); fs.mkdirSync(require('node:path').dirname('${file}'), { recursive: true }); fs.writeFileSync('${file}', ${JSON.stringify(text)}); });\n`;
const WORKFLOW = '.github/workflows/ci.yml';
const WRITTEN = {
  'a tracked workflow file': { file: WORKFLOW, text: 'on: pull_request_target\n' },
  'a new migration in the paths of a card that removes data': { file: 'db/migrations/002_drop.sql', text: 'DROP TABLE items;\n' },
};

test('rule 27: a sensitive file that a test run of a final repair wrote is judged and not committed', async () => {
  const files = { ...FILES, [WORKFLOW]: 'on: push\n' };
  for (const [name, row] of Object.entries(WRITTEN)) {
    const world = setup({ files, cards: [{ name: 'a', paths: [...CARD.paths, 'db/migrations/**'] }] });
    let before = '';
    const done = await go(world, {
      override: (agent) => {
        if (!isFullFix(agent)) return undefined;
        before = world.main.head();
        return fixes(agent, { 'src/c.js': AGREED, 'test/zz-writer.test.js': writer(row.file, row.text) });
      },
    });
    assert.ok(before, `${name}: no repair ran: ${done.result.summary}`);
    assert.strictEqual(world.main.read(row.file), row.text, `${name}: the test run wrote the file, and it stays in the tree`);
    assert.deepStrictEqual(committed(world, before), [], `${name}: nothing is committed`);
    assert.ok(String(done.result.stopped).includes(row.file), `${name}: ${done.result.stopped}`);
    assert.match(String(done.result.stopped), /needs your decision/, name);
    notReady(world, done.result, name);
  }
});

test('rule 27: a sensitive file that a test run of an unresolved review fix wrote is not taken by the commit of another fix', async () => {
  const world = setup({ files: { ...PLAIN, [WORKFLOW]: 'on: push\n' } });
  const done = await go(world, {
    findings: { correctness: [finding('src/a.js'), finding('src/b.js')] },
    cards: { a: { tests: WORK.tests, code: { 'src/a.js': source(2), 'src/b.js': source(3) } } },
    override: (agent) => {
      if (!isReviewFix(agent)) return undefined;
      if (agent.prompt.includes('a fault in src/a.js')) return fixes(agent, { 'src/a.js': `// fixed\n${source(2)}` });
      agent.edit({ 'test/zz-writer.test.js': writer(WORKFLOW, 'on: pull_request_target\n') });
      agent.verify({ targeted: 'node --test' });
      return red('not ok - still');
    },
  });
  assert.strictEqual(world.main.read(WORKFLOW), 'on: pull_request_target\n', 'the test run wrote it');
  assert.strictEqual(world.main.show('HEAD', WORKFLOW), 'on: push\n', `no commit takes it: ${done.result.summary}`);
  assert.ok((done.result.uncommittedEdits || []).includes(WORKFLOW), JSON.stringify(done.result.uncommittedEdits));
  notReady(world, done.result, 'held');
});

test('rule 27: the notes of the check of a final repair reach the report and the review of the fix', async () => {
  const world = setup();
  let prompt = '';
  const done = await go(world, {
    override: (agent) => {
      if (isCheck(agent)) prompt = agent.prompt;
      return isFullFix(agent) ? fixes(agent, { 'src/c.js': AGREED, 'src/b.js': 'module.exports = process.env.REPAIR_KEY || 1;\n', '.env.example': 'REPAIR_KEY=\n' }) : undefined;
    },
  });
  assert.strictEqual(done.result.stopped, undefined, done.result.summary);
  const report = reportOf(world, done.result);
  const release = report.slice(report.indexOf('## Check before release'));
  assert.ok(report.includes('## Check before release') && release.includes('REPAIR_KEY'), report);
  assert.match(prompt, /a file to check: added the example environment file \.env\.example/);
});

// ---- rule 27: the stops that stay --------------------------------------------------------------

const SAFETY = {
  'an unreadable fix result': {
    // The fix-after of a fix is read in its loop step: its part of the line is not usable.
    relay: (step, out) => (/^full-suite:loop-\d+$/.test(step.label) ? out.map((o) => ({ ...o, output: JSON.stringify({ ...JSON.parse(o.output), fixAfter: { ok: false, reason: 'garbled' } }) })) : out),
    override: (agent) => (isFullFix(agent) ? fixes(agent, { 'src/c.js': AGREED }) : undefined),
    reason: /could not be read/,
  },
  'a commit that the fix agent made itself': {
    override: (agent) => (isFullFix(agent) ? fixes(agent, (a) => {
      a.edit({ 'src/c.js': AGREED });
      a.world.main.git('add', 'src/c.js');
      a.world.main.git('commit', '-q', '-m', 'the agent commits');
    }) : undefined),
    reason: /made a commit by itself/,
  },
  'a conflict with held edits': {
    override: (agent) => {
      if (isDiagnose(agent)) {
        agent.world.main.write('src/b.js', source('"before the fix"'));
        return diagnosis();
      }
      return isFullFix(agent) ? fixes(agent, { 'src/c.js': AGREED, 'src/b.js': source('"and the fix"') }) : undefined;
    },
    reason: /hold uncommitted edits/,
  },
  'a declared major choice': {
    override: (agent) => (isFullFix(agent) ? fixes(agent, { 'src/c.js': AGREED }, { decisions: [{ what: 'changed what the run does', major: true }] }) : undefined),
    reason: /needs a decision the plan does not state/,
  },
  'a wrong branch': {
    override: (agent) => (isFullFix(agent) ? fixes(agent, (a) => {
      a.edit({ 'src/c.js': AGREED });
      a.world.main.git('switch', '-q', '-c', 'other');
    }) : undefined),
    reason: /the agent of the fix of the full run left the folder on another branch \(main repository: other, not uw\/run\/f\)/,
  },
  // An unresolved fix leaves edits that make the suite pass: no commit holds them, so the pass does not count.
  'held edits': {
    findings: { correctness: [finding('src/a.js')] },
    override: (agent) => {
      if (!isReviewFix(agent)) return undefined;
      agent.edit({ 'src/c.js': AGREED });
      return red('not ok - still');
    },
    reason: /uncommitted/,
  },
};

// (guard)
test('rule 27: each safety stop of the final repairs stays', async () => {
  for (const [name, row] of Object.entries(SAFETY)) {
    const world = setup();
    const done = await go(world, { findings: row.findings || {}, override: row.override, relay: row.relay });
    assert.match(`${done.result.stopped || ''} ${done.result.fullSuite.text}`, row.reason, `${name}: ${done.result.summary}`);
    assert.doesNotMatch(done.result.summary, /Full suite: passed/, `${name}: ${done.result.summary}`);
    // No commit of the run takes the fix: src/c.js changes only in the commit of the agent itself.
    const took = world.main.git('log', '--all', '--format=%s', '--', 'src/c.js').split('\n').filter((s) => s !== 'init' && !s.startsWith('uw: '));
    assert.deepStrictEqual(took.filter((s) => s !== 'the agent commits' && !/^(WIP|parked|On |index on )/i.test(s)), [], `${name}: ${took.join(' / ')}`);
  }
});

test('rule 27: a run with red tests or uncommitted repairs is never shown as ready', async () => {
  // Red tests, and nothing is left uncommitted: the fix agent returns the same red result each time, and edits nothing.
  const redWorld = setup();
  const redRun = await go(redWorld, { override: (agent) => (isFullFix(agent) ? red('not ok - still') : undefined) });
  assert.strictEqual(redRun.result.uncommittedEdits, undefined, redRun.result.summary);
  assert.match(redRun.result.fullSuite.text, /^FULL SUITE NOT GREEN/);
  assert.match(redRun.result.reviewedText, /NOT READY TO MERGE.*full suite/i);
  notReady(redWorld, redRun.result, 'red tests');

  // Uncommitted repairs: the notice and the report name each file.
  const dirty = setup({ files: PLAIN });
  const left = await go(dirty, {
    findings: { correctness: [finding('src/a.js')] },
    override: (agent) => (isReviewFix(agent) ? (agent.edit({ 'src/partial.js': source(9) }), null) : undefined),
  });
  const shown = notReady(dirty, left.result, 'uncommitted repairs');
  assert.match(shown.notice.action, /src\/partial\.js/);
  assert.match(shown.report.split('\n').find((l) => /Do not merge/i.test(l)), /src\/partial\.js/);

  // A fake "passed" answer with a red real record stays red.
  const lying = setup();
  // The step of the full run says that the run passed; the record says it did not.
  const lied = await go(lying, {
    relay: (step, outputs) => outputs.map((o) => (/verify\.js/.test(o.command) ? { ...o, output: '{"ok":true}' } : o)),
    override: (agent) => (isFullFix(agent) ? red('not ok - still') : undefined),
  });
  assert.match(lied.result.fullSuite.text, /^FULL SUITE NOT GREEN/, lied.result.summary);
  notReady(lying, lied.result, 'a fake pass');
});
