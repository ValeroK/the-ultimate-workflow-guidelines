'use strict';

// PLAN-lighter-flow.md, card loop: rule 11 of memory/holds.md and the repair step of rule 5. Rules 10, 12, 13 and 22
// are in holds-loop-cards.test.js; the shared world is lib/holds-loop-world.js.
//
// What is real: the run script, every command it runs (loop-step, card-commit, run-report, verify.js) and git, in
// temporary repositories (lib/run-harness.js). Only the model roles are fakes. A case that could loop for ever has a call
// limit in the harness (maxCalls) that fails the test.

const test = require('node:test');
const assert = require('node:assert');
const {
  h, rowOf, source, testOf, FRONT, FILES, card, work, worldOf, entryOf, promptOf, finishedReport, subjects, red, plainWorld, step, answerOf, rounds, A, B, fails, analysis, ANALYSED, ROOT_STEP, wrote, stepsOf, fakeRun,
} = require('./lib/holds-loop-world.js');

// ---- rule 11 ----------------------------------------------------------------------------------

test('rule 11: the first repeat of the failing tests brings a root-cause step, and the next attempt gets its analysis', async () => {
  assert.deepStrictEqual(rounds([A, A]), ['continue', 'analyse']);
  const world = worldOf(['a']);
  const done = await world.run(world.start(), h.standardModels({
    cards: { a: work('a') },
    override: (agent) => {
      const attempt = /^attempt-(\d+)$/.exec(agent.role);
      if (agent.who === 'a' && attempt) return Number(attempt[1]) < 3 ? fails(agent, A, `APPROACH-${attempt[1]}`) : undefined;
      if (agent.role === 'diagnose-1') return { cause: 'a first guess', signature: 's', suggestedFix: 'fix', confidence: 'low' };
      if (agent.role === 'diagnose-2') return analysis();
      return undefined;
    },
  }), { maxCalls: 60 });
  assert.doesNotMatch(promptOf(done, 'a:diagnose-1'), ROOT_STEP, 'the first failure brings no root-cause step');
  const asked = done.calls.find((c) => c.label === 'a:diagnose-2');
  assert.match(asked.prompt, ROOT_STEP);
  assert.match(asked.prompt, /the sum of two numbers/, 'it names the tests');
  assert.match(asked.prompt, /verify\.log/, 'it reads the real output');
  for (const part of ['evidence', 'whyNotFixed', 'plan']) assert.ok(asked.schema.required.includes(part), part);
  assert.doesNotMatch(promptOf(done, 'a:attempt-2'), /MARK-|APPROACH/);
  const next = promptOf(done, 'a:attempt-3');
  assert.match(next, ANALYSED);
  assert.match(next, /The approach that failed: APPROACH-2/);
  assert.match(next, /say in your summary why/);
  assert.ok(next.includes(rowOf(11).agent), 'the next agent reads the row of rule 11');
  assert.strictEqual(entryOf(done, 'a').status, 'committed', done.result.summary);
  assert.match(finishedReport(world, done.result), ANALYSED, 'the report shows the analysis');
});

test('rule 11: a list that was seen before and comes back after the analysis stops the card, and the stop shows the analysis', async () => {
  assert.deepStrictEqual(rounds([A, A, A]), ['continue', 'analyse', 'decision']);
  assert.deepStrictEqual(rounds([A, A, B, A]), ['continue', 'analyse', 'continue', 'decision']);
  assert.deepStrictEqual(rounds([A, A, B, B]), ['continue', 'analyse', 'continue', 'decision']);
  assert.deepStrictEqual(rounds([A, B, A, B]), ['continue', 'continue', 'analyse', 'decision']);

  const world = worldOf(['a']);
  const head = world.main.head();
  const done = await world.run(world.start(), h.standardModels({
    cards: { a: work('a') },
    override: (agent) => {
      if (agent.who === 'a' && /^attempt-/.test(agent.role)) return fails(agent, A);
      if (/^diagnose-/.test(agent.role)) return analysis();
      return undefined;
    },
  }), { maxCalls: 60 });
  assert.ok(done.labels().includes('a:attempt-3') && !done.labels().includes('a:attempt-4'), done.labels().join(' '));
  assert.strictEqual(entryOf(done, 'a').status, 'needs-decision', done.result.summary);
  assert.match(entryOf(done, 'a').reason, /failing tests that were seen before came back after the root-cause analysis/);
  assert.match(entryOf(done, 'a').reason, ANALYSED);
  assert.deepStrictEqual(subjects(world, head), []);
  assert.ok(world.main.git('branch', '--list', 'uw/parked/f/a').trim(), 'the work is held');
});

test('rule 11: code compares the names of the failing tests, not the text of an error or a copy of it', () => {
  // The same names in another order, with other timings and other error text, are the same list.
  const run = (t, error, ...names) => `${names.map((n, i) => `not ok ${i + 1} - ${n} (${t}ms)\n  error: ${error}`).join('\n')}\n# fail ${names.length}`;
  assert.deepStrictEqual(rounds([run(1, 'port 5432', 'one', 'two'), run(9, 'port 6379', 'two', 'one'), run(3, 'port 80', 'one', 'two')]), ['continue', 'analyse', 'decision']);
  // One name more or less is another list.
  assert.deepStrictEqual(rounds([['one', 'two'], ['one'], ['one', 'two', 'three']]), ['continue', 'continue', 'continue']);
  // The reported text changes nothing.
  const world = plainWorld();
  const same = [1, 2, 3].map((n) => answerOf(step(world, { round: n, ran: A, copied: `copy ${'abc'[n - 1]}` })));
  assert.deepStrictEqual(same, ['continue', 'analyse', 'decision']);
  const other = plainWorld();
  const moved = [['one'], ['two'], ['three']].map((ran, i) => answerOf(step(other, { round: i + 1, ran, copied: 'the same copy' })));
  assert.deepStrictEqual(moved, ['continue', 'continue', 'continue']);
});

test('rule 11: names that cannot be trusted are never a repeat or new progress, and such a loop stops after 5 rounds', () => {
  const FIVE = ['continue', 'analyse', 'continue', 'continue', 'decision'];
  // No failed run at all.
  assert.deepStrictEqual(rounds([null, null, null, null, null]), FIVE);
  // A run whose output names no test, with other text each time; and one whose summary counts more failures than names.
  assert.deepStrictEqual(rounds(['boom 1', 'boom 2', 'boom 3', 'boom 4', 'boom 5']), FIVE);
  const short = (n) => `not ok 1 - case ${n}\n# fail 2`;
  assert.deepStrictEqual(rounds([1, 2, 3, 4, 5].map(short)), FIVE);
  assert.deepStrictEqual(rounds([1, 1, 1, 1, 1].map(short)), FIVE, 'untrusted names that are equal are no repeat');
  // Rounds with new readable names between them do not start the count again.
  const mixed = rounds([null, ['one'], null, ['two'], null, ['three'], null, ['four'], null]);
  assert.deepStrictEqual(mixed, ['continue', 'continue', 'analyse', 'continue', 'continue', 'continue', 'continue', 'continue', 'decision']);
  // After the analysis of an unreadable round, a first repeat of readable names still gets its own analysis.
  assert.deepStrictEqual(rounds([null, null, A, A, A]), ['continue', 'analyse', 'continue', 'analyse', 'decision']);
  // The stop says why the names could not be read.
  const world = plainWorld();
  const got = [1, 2, 3, 4, 5].map((n) => step(world, { round: n }));
  assert.match(got[4].reason, /could not read the names of the failing tests in 5 failed rounds/);
  assert.ok(got.every((r) => r.unreadable && !r.hash), JSON.stringify(got));
});

test('rule 11: a failed run of an older tree is not the run of the round', () => {
  const world = plainWorld();
  h.failedRun(world, A);
  world.main.write('src/a.js', source(7));
  const r = step(world, { round: 1 });
  assert.match(String(r.unreadable), /the files changed after the failed run/, JSON.stringify(r));
  // The record is used one time.
  h.failedRun(world, A);
  assert.ok(step(world, { round: 2, unchanged: true }).hash);
  assert.ok(step(world, { round: 3, unchanged: true }).unreadable);
});

test('rule 11: verify.js records the names of each failed run, and a run that passes takes the record away', () => {
  const FAILED = '.ultimate-workflow/verify-failed.json';
  const world = h.createWorld({ files: { 'src/a.js': source(2), 'test/a.test.js': testOf('a', 2) }, plan: h.planText({ front: FRONT, cards: [card('a')] }) });
  const verify = (flags = '') => world.sh(`node "${h.fwd(h.VERIFY)}" --plan PLAN-f.md ${flags}`);
  world.main.write('src/a.js', source(3));
  for (const flags of ['', '--full']) {
    world.main.remove(FAILED);
    assert.notStrictEqual(verify(flags).status, 0, flags);
    const record = JSON.parse(world.main.read(FAILED));
    assert.deepStrictEqual([record.recognised, record.failures], [true, ['a is 2']], flags);
  }
  world.main.write('src/a.js', `${source(2)}// still right\n`);
  assert.strictEqual(verify().status, 0);
  assert.ok(!world.main.exists(FAILED));
});

const SLOW_FAIL = "const test = require('node:test');\nconst assert = require('node:assert');\ntest('adds', async () => {\n  const wait = 1 + Math.floor(Math.random() * 40);\n  await new Promise((r) => setTimeout(r, wait));\n  assert.strictEqual(require('../src/a.js') + wait, -1);\n});\n";

test('rule 11: two real runs of the same failing test are the same list, with each reporter', () => {
  for (const reporter of ['tap', 'spec']) {
    const world = h.createWorld({ files: { 'src/a.js': source(2), 'test/a.test.js': SLOW_FAIL }, plan: h.planText({ front: { test_command: `node --test --test-reporter=${reporter}` }, cards: [card('a')] }) });
    world.main.write('src/a.js', source(3));
    const answers = [1, 2, 3].map((n) => {
      world.main.write('src/a.js', `${source(3)}// attempt ${n}\n`);
      assert.notStrictEqual(world.sh(`node "${h.fwd(h.VERIFY)}" --plan PLAN-f.md --full`).status, 0);
      return answerOf(step(world, { round: n, unchanged: true }));
    });
    assert.deepStrictEqual(answers, ['continue', 'analyse', 'decision'], reporter);
  }
});

test('rule 11: failing tests that change have no round limit', async () => {
  // One whole run past the limit of 5 rounds that unreadable names have; 30 rounds of each kind through the real loop-step.
  const world = worldOf(['a']);
  const done = await world.run(world.start(), h.standardModels({
    cards: { a: work('a') },
    override: (agent) => {
      const attempt = /^attempt-(\d+)$/.exec(agent.role);
      if (agent.who === 'a' && attempt && Number(attempt[1]) <= 5) return fails(agent, [`the case ${attempt[1]}`]);
      if (/^diagnose-/.test(agent.role)) return { cause: 'wrong', signature: 'one-signature', suggestedFix: 'fix', confidence: 'low' };
      return undefined;
    },
  }), { maxCalls: 100 });
  assert.ok(done.labels().includes('a:attempt-6'), done.result.summary);
  assert.strictEqual(entryOf(done, 'a').status, 'committed', done.result.summary);
  assert.ok(!done.calls.some((c) => ROOT_STEP.test(c.prompt) && /diagnose-/.test(c.label)));
  for (const kind of ['task', 'verify']) {
    const answers = rounds(Array.from({ length: 30 }, (_, i) => [`the case ${i}`]), { kind });
    assert.deepStrictEqual([...new Set(answers)], ['continue'], kind);
  }
});

test('rule 11: a card whose names cannot be read ends after 5 rounds, with the analysis after the 2nd', async () => {
  for (const [label, ran] of [['no run', () => null], ['a run that names no test', (n) => `broken ${n}`]]) {
    const world = worldOf(['a']);
    const done = await world.run(world.start(), h.standardModels({
      cards: { a: work('a') },
      override: (agent) => {
        const attempt = /^attempt-(\d+)$/.exec(agent.role);
        if (agent.who === 'a' && attempt) return fails(agent, ran(attempt[1]));
        if (agent.role === 'diagnose-2') return analysis();
        if (/^diagnose-/.test(agent.role)) return { cause: 'wrong', signature: 's', suggestedFix: 'fix', confidence: 'low' };
        return undefined;
      },
    }), { maxCalls: 60 });
    assert.ok(done.labels().includes('a:attempt-5') && !done.labels().includes('a:attempt-6'), `${label}: ${done.labels().join(' ')}`);
    assert.match(promptOf(done, 'a:diagnose-2'), ROOT_STEP, label);
    assert.match(promptOf(done, 'a:attempt-3'), ANALYSED, label);
    assert.strictEqual(entryOf(done, 'a').status, 'needs-decision', label);
    assert.match(entryOf(done, 'a').reason, /could not read the names of the failing tests in 5 failed rounds/, label);
    assert.match(entryOf(done, 'a').reason, ANALYSED, label);
  }
});

test('rule 11: a root-cause step that returns nothing still ends the loop, and the stop says so', async () => {
  const world = worldOf(['a']);
  const done = await world.run(world.start(), h.standardModels({
    cards: { a: work('a') },
    override: (agent) => {
      if (agent.who === 'a' && /^attempt-/.test(agent.role)) return fails(agent, A, `APPROACH-${agent.role}`);
      if (/^diagnose-/.test(agent.role)) return null;
      return undefined;
    },
  }), { maxCalls: 60 });
  assert.match(promptOf(done, 'a:attempt-3'), /The approach that failed: APPROACH-attempt-2/);
  assert.match(promptOf(done, 'a:attempt-3'), /gave no analysis/);
  assert.ok(!done.labels().includes('a:attempt-4'), done.labels().join(' '));
  assert.strictEqual(entryOf(done, 'a').status, 'needs-decision', done.result.summary);
  assert.match(entryOf(done, 'a').reason, /gave no analysis/);
});

// (guard)
test('rule 11: a broken loop state, an empty failure or an unusable loop-step answer still stops', async () => {
  const world = plainWorld();
  assert.strictEqual(step(world, { round: 1, copied: '  \n ' }).outcome, 'decision', 'an empty failure');
  assert.strictEqual(step(world, { round: 2, ran: A }).outcome, 'decision', 'no state of round 1');
  step(world, { round: 1, ran: A });
  world.main.write('.ultimate-workflow/run/f/cards/a/loop.json', '{not json');
  assert.strictEqual(step(world, { round: 2, ran: B }).outcome, 'decision', 'a broken state');
  for (const answer of [{ ok: false, reason: 'boom' }, { ok: true, outcome: 'maybe' }]) {
    const r = await fakeRun(['a'], {}, (who, role) => {
      if (role === 'write-tests') return { filesWritten: ['test/x.test.js'], testsFailAsExpected: true, summary: 'red' };
      if (/^attempt-/.test(role)) return red('not ok 1 - the sum');
      if (/^loop-/.test(role)) return stepsOf(answer);
      return undefined;
    });
    assert.strictEqual(r.result.cards[0].status, 'needs-decision', JSON.stringify(answer));
    assert.ok(!r.labels().includes('a:attempt-2'), r.labels().join(' '));
  }
});

// (guard)
test('rule 11: an implementer that returns nothing still parks the card', async () => {
  const world = worldOf(['a']);
  const head = world.main.head();
  const done = await world.run(world.start(), h.standardModels({
    cards: { a: work('a') },
    override: (agent) => (agent.role === 'attempt-1' ? null : undefined),
  }), { maxCalls: 60 });
  assert.strictEqual(entryOf(done, 'a').status, 'parked', done.result.summary);
  assert.ok(!done.labels().includes('a:attempt-2'));
  assert.deepStrictEqual(subjects(world, head), []);
});

// ---- rule 5: the repair step of a card whose input is missing ---------------------------------

test('rule 5: a card whose input is missing gets one repair step before it is parked', async () => {
  // The missing input: the heading of card a's tests does not name the card. A missing cited document is only a note.
  const rename = (world, from, to) => world.main.write(world.planFile, world.main.read(world.planFile).replace(from, to));
  const rows = {
    'the agent repairs it': { repair: (agent, world) => (rename(world, '### the value', '### a: card a'), { repaired: true, summary: 'MARK-named the card in its test heading' }), status: 'committed' },
    'it stays missing': { repair: () => ({ repaired: false, summary: 'MARK-nothing to write it from' }), status: 'parked' },
    'the agent returns nothing': { repair: () => null, status: 'parked' },
  };
  for (const [label, row] of Object.entries(rows)) {
    // Each test cites the goal, so that code confirms the plan again after the repair renames a heading.
    const plan = h.planText({ front: FRONT, cards: [card('a'), card('b')], extra: '## Goal\n\n- G1. The value is two.' }).replace(/- card \w works/g, '$&\n  proves: G1');
    const world = h.createWorld({ files: FILES, plan: plan.replace('### a: card a', '### the value') });
    const head = world.main.head();
    const done = await world.run(world.start(), h.standardModels({
      cards: { a: work('a'), b: work('b') },
      override: (agent) => (agent.who === 'a' && agent.role === 'repair-input' ? row.repair(agent, world) : undefined),
    }), { maxCalls: 80 });
    assert.strictEqual(done.labels().filter((l) => l === 'a:repair-input').length, 1, `${label}: ${done.labels().join(' ')}`);
    assert.match(promptOf(done, 'a:repair-input'), /no test-plan section for card a/, label);
    assert.strictEqual(entryOf(done, 'a').status, row.status, `${label}: ${done.result.summary}`);
    const report = finishedReport(world, done.result);
    if (row.status === 'committed') {
      assert.match(report, new RegExp(`^- card a.*${rowOf(5).user}`, 'm'), report);
    } else {
      assert.match(entryOf(done, 'a').reason, /missing input: no test-plan section for card a/, label);
      assert.ok(!done.labels().includes('a:write-tests'), label);
      assert.deepStrictEqual(subjects(world, head).filter((s) => s.startsWith('card a')), [], label);
    }
  }
});

test('rule 12: loop-note takes the flag on a record of the written tests, and the report shows it', () => {
  const world = worldOf(['a']);
  const r = world.cli(['loop-note', '--feature', 'f', '--card', 'a', '--round', '1', '--kind', 'test-record', '--text', 'MARK-record was not taken']);
  assert.ok(r.json && r.json.ok === true, r.stdout + r.stderr);
  const state = world.cli(['run-state', '--feature', 'f']);
  assert.ok((state.json.flags || []).some((line) => line.includes('MARK-record')), JSON.stringify(state.json));
});
