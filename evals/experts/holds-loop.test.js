'use strict';

// PLAN-lighter-flow.md, card loop: rules 10 to 13 and 22 of memory/holds.md, and the repair step of rule 5.
//
// What is real: the run script, every command it runs (loop-step, card-commit, run-report, verify.js) and git, in
// temporary repositories (lib/run-harness.js). Only the model roles are fakes. A case that could loop for ever has a call
// limit in the harness (maxCalls) that fails the test.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./lib/run-harness.js');
const { loadWorkflow } = require('../security-expert/lib/run-workflow.js');
const { rowOf } = require(path.join(h.PLUGIN, 'lib', 'holds.js'));

const RUN = path.join(h.PLUGIN, 'phases', 'run.js');

const source = (value) => `module.exports = ${value};\n`;
const testOf = (name, value) => `const test = require('node:test');\nconst assert = require('node:assert');\ntest('${name} is ${value}', () => assert.strictEqual(require('../src/${name}.js'), ${value}));\n`;
const BASE_TEST = "require('node:test')('base', () => {});\n";
const FRONT = { test_command: 'node --test', test_related_command: 'node --test {tests}' };
const FILES = { 'src/a.js': source(1), 'src/b.js': source(1), 'src/c.js': source(1), 'src/d.js': source(1), 'test/base.test.js': BASE_TEST };
const card = (name, extra = {}) => ({ name, paths: [`src/${name}.js`, `test/${name}.test.js`], ...extra });
const work = (name) => ({ tests: { [`test/${name}.test.js`]: testOf(name, 2) }, code: { [`src/${name}.js`]: source(2) } });
const worldOf = (names, { front = FRONT, files = {}, cards, extra = '' } = {}) => h.createWorld({ files: { ...FILES, ...files }, plan: h.planText({ front, cards: cards || names.map((n) => card(n)), extra }) });

const said = (r) => `${r.stdout}${r.stderr}`;
const entryOf = (done, name) => done.result.cards.find((c) => c.card === name);
const promptOf = (done, label) => {
  const call = done.calls.find((c) => c.label === label);
  assert.ok(call, `no agent "${label}": ${done.labels().join(' ')}`);
  return call.prompt;
};
/** The prompts the reviewers of the branch were given, the experts check of the fixes included. */
const reviewPrompts = (done, tag = 'review') => {
  const found = done.calls.filter((c) => new RegExp(`^${tag}:(correctness|simplicity|surgical-scope|test-coverage|quality|security|developer)$`).test(c.label));
  assert.ok(found.length > 0, `no reviewer of ${tag}: ${done.labels().join(' ')}`);
  return found.map((c) => c.prompt);
};

function finishedReport(world, result) {
  world.main.write('.ultimate-workflow/run/output.json', JSON.stringify({ result }));
  const r = world.cli(['run-finish', '--output', '.ultimate-workflow/run/output.json', '--plan', world.planFile]);
  assert.strictEqual(r.json && r.json.ok, true, said(r));
  return world.main.read(r.json.report);
}

const subjects = (world, from) => world.main.git('log', '--format=%s', `${from}..HEAD`).split('\n').filter((l) => /^card /.test(l));

/** A red answer of a code round that changed nothing it can be judged by: only the failure text it reports. */
const red = (failureOutput, summary = 'red', extra = {}) => ({ green: false, filesChanged: ['src/a.js'], summary, failureOutput, ...extra });

// ---- the real loop-step -----------------------------------------------------------------------

let inputs = 0;
const plainWorld = () => worldOf(['a']);
/**
 * One real `loop-step` command. `ran` is what the runner of a real failed verify.js run prints just before it: a list of
 * failing test names, or a text. With no `ran` there is no such run. `copied` is what the agent reports, as the phase
 * script sends it.
 */
function step(world, { card: name = 'a', round, kind = 'task', status = 'red', ran, copied }) {
  if (ran !== undefined) h.failedRun(world, ran);
  const args = ['loop-step', '--feature', 'f', '--card', name, '--round', String(round), '--kind', kind, '--status', status, '--plan', world.planFile];
  inputs += 1;
  if (status === 'red') {
    const file = `.ultimate-workflow/run/f/in-${inputs}.txt`;
    world.main.write(file, copied === undefined ? `the copy of round ${inputs}` : copied);
    args.push('--failure-file', file);
  }
  const r = world.cli(args);
  assert.ok(r.json, said(r));
  return r.json;
}
const answerOf = (r) => (r.outcome === 'continue' && r.analyse ? 'analyse' : r.outcome);
/** The rounds of one card, one run each (null: no run): what each round answered, as `continue`, `analyse` or `decision`. */
function rounds(runs, { kind = 'task' } = {}) {
  const world = plainWorld();
  return runs.map((ran, i) => answerOf(step(world, { round: i + 1, kind, ran: ran === null ? undefined : ran })));
}
// The failing tests of two different failed runs.
const A = ['the sum of two numbers'];
const B = ['the name of the page'];
/** A code round that fails as `ran` says (null: it makes no run), and reports a text of its own. */
function fails(agent, ran, summary = 'red', extra = {}) {
  if (ran !== null) h.failedRun(agent.world, ran, { sh: (c) => agent.sh(c) });
  inputs += 1;
  return { green: false, filesChanged: ['src/a.js'], summary, failureOutput: `what the agent copied, ${inputs}`, ...extra };
}
/** An answer of the step that analyses the root cause, with a mark in each of its parts. */
const analysis = (mark = '') => ({ cause: `MARK-cause${mark}`, signature: 's', suggestedFix: 'MARK-fix', confidence: 'low', kind: 'fix', evidence: `MARK-evidence${mark}`, whyNotFixed: `MARK-why${mark}`, plan: `MARK-plan${mark}` });
const ANALYSED = /MARK-cause[\s\S]*MARK-evidence[\s\S]*MARK-why[\s\S]*MARK-plan/;
const ROOT_STEP = /root-cause step/i;

// ---- rule 10 ----------------------------------------------------------------------------------

// It passes before the code and after it.
const PASSES = "require('node:test')('a is a number', () => require('node:assert').strictEqual(typeof require('../src/a.js'), 'number'));\n";
const PASSING_ID = 'test/a.test.js::a is a number';
const OTHER_ID = 'test/a2.test.js::a is 2';
/** The tester of the first pass: tests that already pass, with or without one that fails beside them. */
const wrote = (beside) => (agent) => {
  agent.edit({ 'test/a.test.js': PASSES, ...(beside ? { 'test/a2.test.js': testOf('a', 2) } : {}) });
  return { filesWritten: ['test/a.test.js', ...(beside ? ['test/a2.test.js'] : [])], testsFailAsExpected: beside, unexpectedlyPassing: [PASSING_ID], testCommand: 'node --test', targetedCommand: 'node --test test/a.test.js', summary: 'written' };
};
const A_CARD = () => [card('a', { paths: ['src/a.js', 'test/a.test.js', 'test/a2.test.js'] })];
const codeA = (agent) => {
  agent.edit({ 'src/a.js': source(2) });
  const verified = agent.verify();
  return h.built(verified, ['src/a.js']);
};

test('rule 10: a new test that passes first gets exactly one repair pass', async () => {
  for (const beside of [false, true]) {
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
    'all tests still pass': { beside: false, repair: still, reason: REASON },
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

// ---- a run with fake commands, for what is only about which agents are called ------------------

const stepsOf = (...lines) => ({ outputs: lines.map((l) => ({ command: '', output: JSON.stringify(l) })) });
// The commands of a step, as numbered in its prompt (the files it writes first are not commands).
const commandLines = (call) => String(call.prompt).split('\n').filter((l) => /^\d+\. (?!Write the file)/.test(l));
// The commands a step carries in front of its own (the queued notes, then the status of a card that has no tests-before step) answer first.
const withNotes = (call, r) => {
  if (!r || !Array.isArray(r.outputs)) return r;
  const lines = commandLines(call);
  const lead = [];
  if (lines[0] && /loop-note [^\n]*--notes-file/.test(lines[0])) lead.push({ command: '', output: '{"ok":true}' }) && lines.shift();
  if (lines[0] && /card-status /.test(lines[0]) && !/:(tests-before|status)$/.test(call.label)) lead.push({ command: '', output: '{"ok":true}' });
  return lead.length ? { outputs: [...lead, ...r.outputs] } : r;
};
function fakeRun(cards, extra, own) {
  const calls = [];
  const answer = async (call) => {
    calls.push(call);
    const at = String(call.label).indexOf(':');
    const [who, role] = at === -1 ? [call.label, ''] : [call.label.slice(0, at), call.label.slice(at + 1)];
    const said = own(who, role, call);
    if (said !== undefined) return said;
    if (/^loop-\d+$/.test(role)) return stepsOf({ ok: true, outcome: 'resolved' });
    if (role === 'commit') return stepsOf({ ok: true, commit: `c-${who}`, files: 1, handoff: 'h', missingClaims: [] });
    if (role === 'decisions') return stepsOf({ ok: true, major: [], minor: [] });
    if (call.schema && call.schema.required && call.schema.required[0] === 'outputs') return stepsOf(...commandLines(call).map(() => ({ ok: true })));
    if (/^review/.test(who)) return { lensVerdict: 'ok', findings: [], experts: [] };
    if (role === 'run') return { passed: true, summary: 'passed' };
    if (call.label === 'harvest') return { proposals: [], discarded: [] };
    throw new Error(`unexpected agent ${call.label}`);
  };
  const respond = async (call) => withNotes(call, await answer(call));
  const args = { plan: 'PLAN-f.md', feature: 'f', cli: 'node "/p/experts/experts.js"', base: 'abc1234', command: 'npm test', available: [], expertsDir: '/p/experts', protocol: 'rules', cards: cards.map((name) => ({ name, title: name, paths: [`src/${name}/**`], depends: [], carried: [], experts: [], briefs: [], reviewSkills: {}, preflight: { ok: true, contextFile: 'c.md' } })), ...extra };
  return loadWorkflow(RUN)(args, respond).then(({ result }) => ({ result, calls, labels: () => calls.map((c) => c.label) }));
}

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
  assert.ok(step(world, { round: 2 }).hash);
  assert.ok(step(world, { round: 3 }).unreadable);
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
      assert.notStrictEqual(world.sh(`node "${h.fwd(h.VERIFY)}" --plan PLAN-f.md --full`).status, 0);
      return answerOf(step(world, { round: n }));
    });
    assert.deepStrictEqual(answers, ['continue', 'analyse', 'decision'], reporter);
  }
});

test('rule 11: failing tests that change have no round limit', async () => {
  for (const name of ['a', 'v1']) {
    const cards = [card('a'), ...(name === 'v1' ? [{ name: 'v1', paths: ['test/v1.test.js'], depends: ['a'] }] : [])];
    const world = worldOf(['a'], { cards });
    const done = await world.run(world.start(), h.standardModels({
      cards: { a: work('a'), v1: { tests: { 'test/v1.test.js': testOf('b', 2) }, code: { 'src/b.js': source(2) } } },
      override: (agent) => {
        const attempt = /^attempt-(\d+)$/.exec(agent.role);
        if (agent.who === name && attempt && Number(attempt[1]) <= 12) return fails(agent, [`the case ${attempt[1]}`]);
        if (/^diagnose-/.test(agent.role)) return { cause: 'wrong', signature: 'one-signature', suggestedFix: 'fix', confidence: 'low' };
        return undefined;
      },
    }), { maxCalls: 200 });
    assert.ok(done.labels().includes(`${name}:attempt-13`), `${name}: ${done.result.summary}`);
    assert.strictEqual(entryOf(done, name).status, 'committed', `${name}: ${done.result.summary}`);
    assert.ok(!done.calls.some((c) => ROOT_STEP.test(c.prompt) && /diagnose-/.test(c.label)), name);
  }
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
  'demo:test/old.test.js': keeps(''),
  'demo:conftest.py': 'LIMIT = 99\n',
  'demo:test_x.py': 'def test_x():\n    pass\n',
  'demo:src/__snapshots__/y.snap': '\n',
};
const NAMED = [...Object.keys(WEAKEN).filter((f) => f !== 'test/ren.test.js'), 'test/ren.test.js', 'test/a.test.js'];

test('rule 12: a changed test does not stop the build and code finds each one', async () => {
  const world = h.createWorld({ files: { ...FILES, ...OLD_FILES } });
  world.addRepo('demo', DEMO_FILES);
  world.main.write(world.planFile, h.planText({ front: { test_command: 'node --test', 'test_command@demo': 'node --test', repos: 'demo=../demo' }, cards: [card('a', { paths: ['src/a.js', 'demo:src/d.js'] })] }));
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
        agent.edit({ 'src/a.js': source(2), 'demo:src/d.js': source(2) });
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
  assert.match(lines.find((l) => l.includes(': demo:conftest.py (')), /reason: missing/);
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
    ['no run in either card', { a: () => null, b: () => null }],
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

// ---- rule 5: the repair step of a card whose input is missing ---------------------------------

test('rule 5: a card whose input is missing gets one repair step before it is parked', async () => {
  const rows = {
    'the agent repairs it': { repair: (agent) => (agent.edit({ 'docs/spec.md': '# Spec\n\nThe value is two.\n' }), { repaired: true, summary: 'MARK-wrote docs/spec.md' }), status: 'committed' },
    'it stays missing': { repair: () => ({ repaired: false, summary: 'MARK-nothing to write it from' }), status: 'parked' },
    'the agent returns nothing': { repair: () => null, status: 'parked' },
  };
  for (const [label, row] of Object.entries(rows)) {
    const world = worldOf(['a'], { extra: '## Context\n\nSee `docs/spec.md`.' });
    const head = world.main.head();
    const done = await world.run(world.start(), h.standardModels({
      cards: { a: work('a') },
      override: (agent) => (agent.who === 'a' && agent.role === 'repair-input' ? row.repair(agent) : undefined),
    }), { maxCalls: 60 });
    assert.strictEqual(done.labels().filter((l) => l === 'a:repair-input').length, 1, `${label}: ${done.labels().join(' ')}`);
    assert.match(promptOf(done, 'a:repair-input'), /docs\/spec\.md, which does not exist/, label);
    assert.strictEqual(entryOf(done, 'a').status, row.status, `${label}: ${done.result.summary}`);
    const report = finishedReport(world, done.result);
    if (row.status === 'committed') {
      assert.match(report, new RegExp(`^- card a.*${rowOf(5).user}`, 'm'), report);
    } else {
      assert.match(entryOf(done, 'a').reason, /missing input: .*docs\/spec\.md/, label);
      assert.ok(!done.labels().includes('a:write-tests'), label);
      assert.deepStrictEqual(subjects(world, head), [], label);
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
