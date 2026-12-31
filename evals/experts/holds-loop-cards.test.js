'use strict';

// PLAN-lighter-flow.md, card loop: rules 10, 12, 13 and 22 of memory/holds.md. Rule 11 and rule 5 are in holds-loop.test.js.
//
// What is real: the run script, every command it runs (loop-step, card-commit, run-report, verify.js) and git, in
// temporary repositories (lib/run-harness.js). Only the model roles are fakes. A case that could loop for ever has a call
// limit in the harness (maxCalls) that fails the test.

const test = require('node:test');
const assert = require('node:assert');
const {
  h, rowOf, source, testOf, FILES, card, work, worldOf, entryOf, promptOf, reviewPrompts, finishedReport, subjects, red, rounds, A, B, fails, analysis, PASSING_ID, wrote, A_CARD, codeA, stepsOf, fakeRun,
} = require('./lib/holds-loop-world.js');

// ---- rule 10 ----------------------------------------------------------------------------------


test('rule 10: a new test that passes first gets exactly one repair pass', async () => {
  // A passing test beside a failing one: the case "all tests pass" takes the same path (see the test below).
  for (const beside of [true]) {
    const world = worldOf(['a'], { cards: A_CARD() });
    const done = await world.run(world.start(), h.standardModels({
      override: (agent) => {
        if (agent.who !== 'a') return undefined;
        if (agent.role === 'write-tests') return wrote(beside)(agent);
        if (agent.role === 'repair-tests') {
          agent.edit({ 'test/a.test.js': testOf('a', 2) });
          return { filesWritten: ['test/a.test.js'], testsFailAsExpected: true, unexpectedlyPassing: [], summary: 'repaired' };
        }
        if (/^attempt-/.test(agent.role)) return codeA(agent);
        return undefined;
      },
    }), { maxCalls: 60 });
    const label = `some pass: ${beside}`;
    assert.strictEqual(done.labels().filter((l) => l === 'a:repair-tests').length, 1, label);
    assert.match(promptOf(done, 'a:repair-tests'), /a is a number/, label);
    assert.deepStrictEqual(done.result.counts, { committed: 1 }, `${label}: ${done.result.summary}`);
    assert.ok(!finishedReport(world, done.result).includes(rowOf(10).user), label);
  }
});

test('rule 10: a test that still passes is reported not proven with its reason and the final review gets it', async () => {
  const REASON = 'MARK-why the behaviour is there already';
  const still = { filesWritten: ['test/a.test.js'], testsFailAsExpected: false, unexpectedlyPassing: [PASSING_ID], passingReasons: [{ test: PASSING_ID, why: REASON }], summary: 'it cannot fail' };
  const rows = {
    'the repair leaves it passing': { beside: true, repair: still, reason: REASON },
    'the tester returns nothing': { beside: false, repair: null, reason: 'the tester returned nothing' },
  };
  const check = (label, done, report, reason) => {
    const line = report.split('\n').find((l) => l.startsWith('- card a') && l.includes(rowOf(10).user) && l.includes(PASSING_ID));
    assert.ok(line && line.includes(reason), `${label}: the report has no line with the test and its reason:\n${report}`);
    for (const prompt of reviewPrompts(done)) assert.ok(prompt.includes(PASSING_ID) && prompt.includes(reason), `${label}: the review prompt:\n${prompt}`);
  };
  for (const [label, row] of Object.entries(rows)) {
    const world = worldOf(['a'], { cards: A_CARD() });
    const done = await world.run(world.start(), h.standardModels({
      override: (agent) => {
        if (agent.who !== 'a') return undefined;
        if (agent.role === 'write-tests') return wrote(row.beside)(agent);
        if (agent.role === 'repair-tests') return row.repair && agent.writesUnproven(row.repair);
        if (/^attempt-/.test(agent.role)) return codeA(agent);
        return undefined;
      },
    }), { maxCalls: 60 });
    assert.deepStrictEqual(done.result.counts, { committed: 1 }, `${label}: ${done.result.summary}`);
    assert.strictEqual(done.labels().filter((l) => l === 'a:repair-tests').length, 1, label);
    check(label, done, finishedReport(world, done.result), row.reason);
  }

  // After a resume: the first session writes the tests and its code round returns nothing; the second one commits.
  const world = worldOf(['a'], { cards: A_CARD() });
  let session = 1;
  const models = h.standardModels({
    override: (agent) => {
      if (agent.who !== 'a') return undefined;
      if (agent.role === 'write-tests') return wrote(true)(agent);
      if (agent.role === 'repair-tests') return agent.writesUnproven(still);
      if (/^attempt-/.test(agent.role)) return session === 1 ? null : codeA(agent);
      return undefined;
    },
  });
  const first = await world.run(world.start(), models, { maxCalls: 60 });
  assert.strictEqual(entryOf(first, 'a').status, 'parked', first.result.summary);
  finishedReport(world, first.result);
  session = 2;
  const second = await world.run(world.start({ resumeCard: 'a' }), models, { maxCalls: 60 });
  assert.deepStrictEqual(second.result.counts, { committed: 1 }, second.result.summary);
  assert.ok(!second.labels().some((l) => /a:(write|repair)-tests/.test(l)), second.labels().join(' '));
  check('after a resume', second, finishedReport(world, second.result), REASON);
});

test('a repair answer without unexpectedlyPassing does not end the run', async () => {
  const world = worldOf(['a'], { cards: A_CARD() });
  const models = h.standardModels({
    override: (agent) => {
      if (agent.who !== 'a') return undefined;
      if (agent.role === 'write-tests') return wrote(false)(agent);
      if (agent.role === 'repair-tests') {
        agent.edit({ 'test/a.test.js': testOf('a', 2) });
        return { filesWritten: ['test/a.test.js'], testsFailAsExpected: true, summary: 'repaired' };
      }
      if (/^attempt-/.test(agent.role)) return codeA(agent);
      return undefined;
    },
  });
  const started = world.start();
  let done;
  await assert.doesNotReject(async () => {
    done = await world.run(started, models, { maxCalls: 60 });
  });
  assert.ok(done.labels().includes('a:attempt-1'), done.labels().join(' '));
  assert.deepStrictEqual(done.result.counts, { committed: 1 }, done.result.summary);
});

// (guard) A pinned test and a passing verify test are allowed before this card too.
test('rule 10: a pinned test and a passing verify test need no repair pass', async () => {
  const passing = (list, failed) => (who, role) => {
    if (role === 'write-tests') return { filesWritten: ['test/x.test.js'], testsFailAsExpected: failed, unexpectedlyPassing: list, summary: 'written' };
    if (role === 'repair-tests') return { filesWritten: [], testsFailAsExpected: true, unexpectedlyPassing: [], summary: 'repaired' };
    if (/^attempt-/.test(role)) return { green: true, filesChanged: ['src/a/x.js'], summary: 'done' };
    return undefined;
  };
  for (const [label, name, extra, list, failed] of [
    ['a pinned test', 'a', { situation: 'change', pinned: ['test/x.test.js'] }, ['test/x.test.js::old'], false],
    ['a passing verify test', 'v1', {}, ['test/x.test.js::all'], false],
  ]) {
    const r = await fakeRun([name], extra, passing(list, failed));
    assert.deepStrictEqual(r.result.counts, { committed: 1 }, `${label}: ${JSON.stringify(r.result.cards)}`);
    assert.ok(!r.labels().some((l) => /repair-tests/.test(l)), `${label}: ${r.labels().join(' ')}`);
  }
});

test('rule 10: an unpinned test beside a pinned one gets the repair pass', async () => {
  const r = await fakeRun(['a'], { situation: 'change', pinned: ['test/x.test.js'] }, (who, role) => {
    if (role === 'write-tests') return { filesWritten: ['test/x.test.js', 'test/y.test.js'], testsFailAsExpected: false, unexpectedlyPassing: ['test/x.test.js::old', 'test/y.test.js::new'], summary: 'written' };
    if (role === 'repair-tests') return { filesWritten: ['test/y.test.js'], testsFailAsExpected: true, unexpectedlyPassing: ['test/x.test.js::old'], summary: 'repaired' };
    if (/^attempt-/.test(role)) return { green: true, filesChanged: ['src/a/x.js'], summary: 'done' };
    return undefined;
  });
  assert.deepStrictEqual(r.result.counts, { committed: 1 }, JSON.stringify(r.result.cards));
  assert.strictEqual(r.labels().filter((l) => l === 'a:repair-tests').length, 1);
  const prompt = r.calls.find((c) => c.label === 'a:repair-tests').prompt;
  assert.ok(prompt.includes('test/y.test.js::new') && !prompt.includes('test/x.test.js::old'), prompt);
});

// ---- rule 12 ----------------------------------------------------------------------------------

const keeps = (text) => `require('node:test')('kept', () => { const assert = require('node:assert'); ${text} });\n`;
const OLD_FILES = {
  'test/old.test.js': keeps('assert.ok(1); assert.ok(2);'),
  // Long and its own, so that git pairs it with no added file.
  'test/gone.test.js': `${'// a long note that only the file that goes away holds, on each of its lines\n'.repeat(12)}${keeps('assert.ok(true);')}`,
  'test/ren.test.js': keeps("assert.ok('a file that moves, with text enough to be found again by git');"),
  'test/two.test.js': keeps('assert.ok(1); assert.ok(2);'),
  'test/we are $x.test.js': keeps('assert.ok(1);'),
  'test_x.py': 'def test_x():\n    assert 1 == 1\n',
  'conftest.py': 'LIMIT = 1\n',
  'src/__snapshots__/y.snap': 'line one\nthe expected line\n',
  'testdata/expected.json': '{ "total": 3 }\n',
};
const DEMO_FILES = { 'src/d.js': source(1), 'test/old.test.js': keeps('assert.ok(1);'), 'conftest.py': 'LIMIT = 1\n', 'test_x.py': 'def test_x():\n    assert 1 == 1\n', 'src/__snapshots__/y.snap': 'the expected line\n' };
/** What the code round of the card does to the tests, with no word about it for all but one file. */
const WEAKEN = {
  'test/old.test.js': keeps('assert.ok(1);'),
  'test/gone.test.js': null,
  'test/ren.test.js': null,
  'test/renamed.test.js': OLD_FILES['test/ren.test.js'],
  'test/added.test.js': keeps('assert.ok(1);'),
  'test/two.test.js': keeps('assert.ok(1);'),
  'test/we are $x.test.js': keeps('assert.ok(2);'),
  'test_x.py': 'def test_x():\n    pass\n',
  'conftest.py': 'LIMIT = 99\n',
  'src/__snapshots__/y.snap': 'line one\n',
  'testdata/expected.json': '{ "total": 4 }\n',
  'demo/test/old.test.js': keeps(''),
  'demo/conftest.py': 'LIMIT = 99\n',
  'demo/test_x.py': 'def test_x():\n    pass\n',
  'demo/src/__snapshots__/y.snap': '\n',
};
const NAMED = [...Object.keys(WEAKEN).filter((f) => f !== 'test/ren.test.js'), 'test/ren.test.js', 'test/a.test.js'];

test('rule 12: a changed test does not stop the build and code finds each one', async () => {
  const world = h.createWorld({ files: { ...FILES, ...OLD_FILES } });
  world.addRepo('demo', DEMO_FILES);
  world.main.write(world.planFile, h.planText({ front: { test_command: 'node --test', 'test_command@demo': 'node --test' }, cards: [card('a', { paths: ['src/a.js', 'demo/src/d.js'] })] }));
  world.confirm();
  world.main.commit('the confirmed plan');
  const verified = (agent) => {
    world.main.write('.ultimate-workflow/run/targeted.txt', 'node --test test/a.test.js\n');
    world.main.write('.ultimate-workflow/run/targeted-demo.txt', 'node --version\n');
    const main = agent.sh(`node "${h.fwd(h.VERIFY)}" --plan PLAN-f.md --targeted-file .ultimate-workflow/run/targeted.txt`);
    const demo = agent.sh(`node "${h.fwd(h.VERIFY)}" --plan PLAN-f.md --repo demo --targeted-file .ultimate-workflow/run/targeted-demo.txt`);
    return main.status !== 0 ? main : demo;
  };
  const done = await world.run(world.start(), h.standardModels({
    override: (agent) => {
      if (agent.who !== 'a') return undefined;
      if (agent.role === 'write-tests') {
        agent.edit({ 'test/a.test.js': testOf('a', 3) });
        return { filesWritten: ['test/a.test.js'], testsFailAsExpected: true, testCommand: 'node --test', summary: 'red' };
      }
      if (agent.role === 'attempt-1') {
        agent.edit({ 'src/a.js': source(2), 'demo/src/d.js': source(2) });
        return red('not ok 1 - a is 3');
      }
      if (agent.role === 'diagnose-1') return { cause: 'the test asks for 3', signature: 's', suggestedFix: 'correct the test', confidence: 'high', testMayBeWrong: true, wrongTests: [{ test: 'test/a.test.js::a is 3', why: 'it asks for 3', planReference: 'card a works' }] };
      if (agent.role === 'correct-tests') {
        agent.edit({ 'test/a.test.js': testOf('a', 2) });
        return { changed: true, tests: [{ test: 'test/a.test.js::a is 3', verdict: 'corrected', why: 'MARK-tester-reason' }], summary: 'the test asserts 2' };
      }
      if (agent.role === 'attempt-2') {
        // A second change of the test the tester corrected, and changes of older tests; one of them with a plan line.
        agent.edit({ 'test/a.test.js': `${testOf('a', 2)}// changed again\n`, ...WEAKEN });
        return h.built(verified(agent), ['src/a.js'], { testEdits: [{ file: 'test/old.test.js', planLine: 'card a works', why: 'MARK-code-reason' }] });
      }
      return undefined;
    },
  }), { maxCalls: 60 });
  assert.deepStrictEqual(done.result.counts, { committed: 1 }, done.result.summary);
  const report = finishedReport(world, done.result);
  const lines = report.split('\n').filter((l) => l.startsWith(`- card a: ${rowOf(12).user}: `));
  const prompts = reviewPrompts(done);
  for (const file of NAMED) {
    const line = lines.find((l) => l.includes(`: ${file} (`) || l.includes(`renamed from ${file})`));
    assert.ok(line, `the report names no change of ${file}:\n${lines.join('\n')}`);
    for (const prompt of prompts) assert.ok(prompt.includes(file), `the review prompt does not name ${file}`);
  }
  assert.match(lines.find((l) => l.includes(': test/old.test.js (')), /reason: MARK-code-reason/);
  assert.match(lines.find((l) => l.includes(': conftest.py (')), /reason: missing/);
  assert.match(lines.find((l) => l.includes(': demo/conftest.py (')), /reason: missing/);
  assert.match(lines.find((l) => l.includes(': test/gone.test.js (')), /deleted/);
  assert.match(lines.find((l) => l.includes('renamed from test/ren.test.js')), /test\/renamed\.test\.js/);
});

test('rule 12: the report and the final review get each test change with its reason', async () => {
  const world = worldOf(['a'], {
    front: { test_command: 'node --test' },
    files: { 'test/older.test.js': keeps('assert.ok(1); assert.ok(2);'), 'test/full.test.js': testOf('a', 1), 'test/code.test.js': keeps('assert.ok(1); assert.ok(2);') },
    cards: [card('a', { paths: ['src/a.js', 'test/**'] })],
  });
  const targeted = (agent, filesChanged, testEdits) => h.built(agent.verify({ targeted: 'node --test test/a.test.js' }), filesChanged, { testEdits });
  const done = await world.run(world.start(), h.standardModels({
    cards: { a: work('a') },
    findings: { correctness: [{ file: 'src/a.js', line: 1, what: 'the value is bare', howItFails: 'a reader cannot tell', confidence: 'high' }] },
    override: (agent) => {
      if (agent.who === 'a' && agent.role === 'attempt-1') {
        // The weakened test is what makes the round green.
        agent.edit({ 'src/a.js': source(2), 'test/code.test.js': keeps('assert.ok(1);') });
        return targeted(agent, ['src/a.js'], [{ file: 'test/code.test.js', why: 'MARK-code-reason' }]);
      }
      if (agent.who === 'review-fix' && /^\d+$/.test(agent.role)) {
        agent.edit({ 'src/a.js': `${source(2)}// named\n`, 'test/older.test.js': keeps('assert.ok(1);') });
        return targeted(agent, ['src/a.js', 'test/older.test.js'], [{ file: 'test/older.test.js', why: 'MARK-review-fix-reason' }]);
      }
      if (/^full-suite/.test(agent.who) && agent.role === 'diagnose') return { cause: 'the old value', signature: 'full', suggestedFix: 'update', confidence: 'high', kind: 'fix' };
      if (/^full-suite/.test(agent.who) && /^fix-\d+$/.test(agent.role)) {
        agent.edit({ 'test/full.test.js': keeps('') });
        return targeted(agent, ['test/full.test.js'], []);
      }
      return undefined;
    },
  }), { maxCalls: 120 });
  assert.deepStrictEqual(done.result.counts, { committed: 1 }, done.result.summary);
  assert.match(done.result.fullSuite.text, /^Full suite: passed/, done.result.summary);
  const report = finishedReport(world, done.result);
  for (const [file, reason, who] of [['test/code.test.js', 'MARK-code-reason', 'card'], ['test/older.test.js', 'MARK-review-fix-reason', 'fix on card'], ['test/full.test.js', 'missing', 'fix on card']]) {
    assert.match(report, new RegExp(`^- ${who} a: ${rowOf(12).user}: ${file.replace(/\./g, '\\.')} \\(edited\\); reason: ${reason}$`, 'm'), report);
  }
  const first = reviewPrompts(done, 'review');
  for (const prompt of first) assert.ok(prompt.includes('test/code.test.js') && prompt.includes('MARK-code-reason'), prompt);
  const checks = done.calls.filter((c) => /^review-fixups(-\d+)?:/.test(c.label) && c.schema && c.schema.required.includes('lensVerdict')).map((c) => c.prompt);
  assert.ok(checks.some((p) => p.includes('test/older.test.js') && p.includes('MARK-review-fix-reason')), `the check of the review fix does not get its test change: ${done.labels().join(' ')}`);
  assert.ok(checks.some((p) => p.includes('test/full.test.js (edited); reason: missing')), `the check of the full-suite fix does not get its test change: ${done.labels().join(' ')}`);
});

// ---- rule 13 ----------------------------------------------------------------------------------

const DISPUTE = { cause: 'MARK-dispute the test asks for 3', signature: 's', suggestedFix: 'correct the test', confidence: 'high', kind: 'test-correction', testMayBeWrong: true, wrongTests: [{ test: 'test/a.test.js::a is 3', why: 'it asks for 3', planReference: 'card a works' }] };
const noLine = (planReference) => ({ ...DISPUTE, wrongTests: [{ ...DISPUTE.wrongTests[0], planReference }] });

test('rule 13: a dispute only about a test is repaired and flagged and never stops', async () => {
  const corrects = (agent) => {
    agent.edit({ 'test/a.test.js': testOf('a', 2) });
    return { changed: true, tests: [{ test: 'test/a.test.js::a is 3', verdict: 'corrected', why: 'the plan means 2' }], summary: 'corrected' };
  };
  const rows = {
    'the tester disagrees': { diagnosis: DISPUTE, tester: () => ({ changed: false, tests: [{ test: 'test/a.test.js::a is 3', verdict: 'agrees with the plan' }], summary: 'the test agrees with the plan' }) },
    'the tester returns nothing': { diagnosis: DISPUTE, tester: () => null },
    'the plan line is absent': { diagnosis: noLine(''), tester: corrects },
    'the plan line is wrong': { diagnosis: noLine('a line that the plan does not hold'), tester: corrects },
    'the code round leaves a wrong test failing and reports it': { diagnosis: { cause: 'the code is not done', signature: 's', suggestedFix: 'go on', confidence: 'low', kind: 'fix' }, tester: () => null, disputes: [{ test: 'test/a.test.js::a is 3', why: 'MARK-dispute the test asks for 3' }] },
  };
  for (const [label, row] of Object.entries(rows)) {
    const world = worldOf(['a']);
    const head = world.main.head();
    let committedWhenRed = false;
    const done = await world.run(world.start(), h.standardModels({
      override: (agent) => {
        if (agent.who !== 'a') return undefined;
        if (agent.role === 'write-tests') {
          agent.edit({ 'test/a.test.js': testOf('a', 3) });
          return { filesWritten: ['test/a.test.js'], testsFailAsExpected: true, testCommand: 'node --test', summary: 'red' };
        }
        if (agent.role === 'attempt-1') {
          agent.edit({ 'src/a.js': source(2) });
          const verified = agent.verify();
          assert.notStrictEqual(verified.status, 0);
          if (row.disputes) agent.writesDisputes(1, row.disputes);
          return h.built(verified, ['src/a.js'], row.disputes ? { testDisputes: row.disputes } : {});
        }
        if (agent.role === 'diagnose-1') return row.diagnosis;
        if (agent.role === 'correct-tests') return row.tester(agent);
        if (agent.role === 'attempt-2') {
          committedWhenRed = subjects(world, head).length > 0;
          agent.edit({ 'test/a.test.js': testOf('a', 2), 'src/a.js': source(2) });
          return h.built(agent.verify(), ['src/a.js'], { testEdits: [{ file: 'test/a.test.js', why: 'it asked for 3' }] });
        }
        return undefined;
      },
    }), { maxCalls: 60 });
    assert.deepStrictEqual(done.result.counts, { committed: 1 }, `${label}: ${done.result.summary}`);
    assert.ok(!committedWhenRed, `${label}: a red round was committed`);
    assert.ok(done.labels().includes('a:attempt-2'), label);
    const report = finishedReport(world, done.result);
    const flag = report.split('\n').find((l) => l.startsWith('- card a') && l.includes(rowOf(13).user));
    assert.ok(flag && flag.includes('test/a.test.js::a is 3') && flag.includes('MARK-dispute'), `${label}: no flag:\n${report}`);
    for (const prompt of reviewPrompts(done)) assert.ok(prompt.includes('MARK-dispute'), `${label}: the review does not get the dispute`);
  }
});

test('rule 13: a test dispute that never settles still ends under rule 11', async () => {
  for (const [label, tester] of [['the tester returns nothing', null], ['the tester agrees with the plan', { changed: false, tests: [{ test: 'test/a.test.js::a is 3', verdict: 'agrees with the plan' }], summary: 'agrees with the plan' }]]) {
    const world = worldOf(['a']);
    const head = world.main.head();
    const done = await world.run(world.start(), h.standardModels({
      cards: { a: work('a') },
      override: (agent) => {
        if (agent.who !== 'a') return undefined;
        if (/^attempt-/.test(agent.role)) return fails(agent, ['a is 3'], 'red', { testDisputes: [{ test: 'test/a.test.js::a is 3', why: 'it asks for 3' }] });
        if (/^diagnose-/.test(agent.role)) return { ...DISPUTE, evidence: 'e', whyNotFixed: 'w', plan: 'p' };
        if (agent.role === 'correct-tests') return tester;
        return undefined;
      },
    }), { maxCalls: 40 });
    assert.ok(done.labels().includes('a:attempt-3') && !done.labels().includes('a:attempt-4'), `${label}: ${done.labels().join(' ')}`);
    const entry = entryOf(done, 'a');
    assert.strictEqual(entry.status, 'needs-decision', label);
    assert.match(entry.reason, /failing tests that were seen before came back after the root-cause analysis/, label);
    assert.doesNotMatch(entry.reason, /needs a decision, not another attempt|the test may be wrong, not the code/, label);
    assert.deepStrictEqual(subjects(world, head), [], label);
    assert.ok(world.main.git('branch', '--list', 'uw/parked/f/a').trim(), label);
    assert.ok(finishedReport(world, done.result).includes(rowOf(13).user), label);
  }
});

// ---- rule 22 ----------------------------------------------------------------------------------

/**
 * A run of cards a, b and c (and d), where `runs[card]` gives the failed run of each of its rounds (null: none). With
 * `sameWords`, everything the agents say is the same for each card, so that only the runs can tell two parks apart.
 */
async function runFailing(runs, names = ['a', 'b', 'c'], { sameWords = false } = {}) {
  const world = worldOf(names);
  const done = await world.run(world.start(), h.standardModels({
    cards: Object.fromEntries(names.map((n) => [n, work(n)])),
    override: (agent) => {
      const attempt = /^attempt-(\d+)$/.exec(agent.role);
      if (runs[agent.who] && attempt) return fails(agent, runs[agent.who](Number(attempt[1])), sameWords ? 'red' : `the round ${attempt[1]} of ${agent.who}`, sameWords ? { failureOutput: 'the same copy' } : {});
      if (/^diagnose-/.test(agent.role)) return { ...analysis(), cause: sameWords ? 'the same long cause that both cards are told, word for word, and nothing else' : `wrong in ${agent.who} at ${agent.role}`, signature: sameWords ? 'one' : agent.who };
      return undefined;
    },
  }), { maxCalls: 120 });
  return done;
}

const output = (names, detail) => `${names.map((n, i) => `not ok ${i + 1} - ${n}`).join('\n')}\n  ${detail}`;

test('rule 22: two cards in a row with the same list of failing tests stop the run', async () => {
  // Other error text and another order for each card, and card b reaches the list by another way.
  const done = await runFailing({ a: (n) => output(['one', 'two'], `value ${n}`), b: (n) => (n === 1 ? A : n === 2 ? B : output(['two', 'one'], `port ${n}`)) });
  assert.ok(done.labels().includes('a:attempt-3') && !done.labels().includes('a:attempt-4'), done.labels().join(' '));
  assert.ok(done.labels().includes('b:attempt-5') && !done.labels().includes('b:attempt-6'), done.labels().join(' '));
  assert.match(String(done.result.stopped), /two cards in a row/, done.result.summary);
  assert.ok(!done.labels().some((l) => l.startsWith('c:')), done.labels().join(' '));
  assert.strictEqual(entryOf(done, 'c').status, 'not started');
});

test('rule 22: other lists, and names that cannot be read, never match', async () => {
  for (const [label, runs] of [
    ['other names, the same words', { a: () => output(['one'], 'the same detail'), b: () => output(['two'], 'the same detail') }],
    ['runs that name no test', { a: () => 'the same broken output', b: () => 'the same broken output' }],
  ]) {
    const done = await runFailing(runs, ['a', 'b', 'c'], { sameWords: true });
    assert.strictEqual(done.result.stopped, undefined, `${label}: ${done.result.summary}`);
    assert.strictEqual(entryOf(done, 'c').status, 'committed', `${label}: ${done.result.summary}`);
  }
});

test('rule 22: other parks compare the whole reason, and a number in it counts', async () => {
  for (const [ports, stops] of [[[5432, 6379], false], [[5432, 5432], true]]) {
    const r = await fakeRun(['a', 'b', 'c'], {}, (who, role) => {
      if (role === 'write-tests') return { filesWritten: ['test/x.test.js'], testsFailAsExpected: true, summary: 'red' };
      if (/^attempt-/.test(role)) return { green: true, filesChanged: ['src/a/x.js'], summary: 'done' };
      if (role === 'commit' && (who === 'a' || who === 'b')) return stepsOf({ ok: false, reason: `connect ECONNREFUSED 127.0.0.1:${ports[who === 'a' ? 0 : 1]}` });
      if (role === 'park') return stepsOf({ ok: true, card: who, branch: `uw/parked/f/${who}` }, { ok: true });
      return undefined;
    });
    assert.strictEqual(/two cards in a row/.test(String(r.result.stopped)), stops, `${ports}: ${r.result.summary}`);
  }
});

test('rule 22: the same cause with a successful card between does not stop the run', async () => {
  const done = await runFailing({ a: () => A, c: () => A }, ['a', 'b', 'c', 'd']);
  assert.strictEqual(done.result.stopped, undefined, done.result.summary);
  assert.strictEqual(entryOf(done, 'd').status, 'committed', done.result.summary);
});

