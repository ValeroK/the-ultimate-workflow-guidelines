'use strict';

// PLAN-autopilot.md, W1: phases/run.js, the card loop of the Full tier of /ultimate-workflow:feature, against a stub agent
// function (as the other phase scripts are tested). What it must decide in code: which card is next,
// when a card is parked and the run goes on, which cards are blocked by a parked one, where a
// non-blocking expert finding goes, when the review's fixes run, and when the run
// stops. Agents only report; their reports are one JSON line per command.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { loadWorkflow } = require('../security-expert/lib/run-workflow.js');
const { realTreeAnswers } = require('./lib/run-harness.js');

/** What the run writes into a file of a command step: the whole text between the markers. */
const written = (prompt, file) => (new RegExp(`Write the file \\.ultimate-workflow/run/f/${file} with the Write tool\\.[^\\n]*\\n<<<CONTENT\\n([\\s\\S]*?)\\nCONTENT>>>`).exec(prompt) || [])[1];

const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const RUN = path.join(PLUGIN, 'phases', 'run.js');
const BUILD = path.join(PLUGIN, 'phases', 'build.js');

const card = (name, extra = {}) => ({ name, title: `card ${name}`, paths: [`src/${name}/**`], depends: [], carried: [], experts: ['quality'], briefs: [], reviewSkills: {}, preflight: { ok: true, contextFile: `.ultimate-workflow/run/f/cards/${name}/context.md` }, ...extra });
const AVAILABLE = [{ name: 'quality', agent: 'uw-expert-quality', description: 'tests', stages: ['plan', 'tests', 'review'] }];
const baseArgs = (cards, extra = {}) => ({ plan: 'PLAN-f.md', feature: 'f', cli: 'node "/p/experts/experts.js"', base: 'abc1234', verify: 'node "/p/hooks/verify.js" --plan "PLAN-f.md"', command: 'npm test', available: AVAILABLE, expertsDir: '/p/experts', protocol: 'rules', cards, ...extra });

const steps = (...lines) => ({ outputs: lines.map((l) => ({ command: '', output: typeof l === 'string' ? l : JSON.stringify(l) })) });

/**
 * A responder that plays every role of a healthy run, with per-card overrides:
 *   red: cards whose attempts fail until the implementer returns nothing, in round 3, so that the card is parked;
 *   findings: { card: [finding] } from the quality expert;
 *   stillPresent: { card: [index] };  reviewFindings: [finding] from the correctness lens;
 *   commitFails: { card: reason }.
 */
function responder(o = {}) {
  const seen = [];
  let lastFix = [];
  const fn = async (call) => {
    seen.push(call.label);
    const [who, role] = String(call.label).includes(':') ? call.label.split(':') : [call.label, ''];
    // A failing run is made one more time (`<tag>-again`) before anything is changed: it answers as the run before it.
    const base = who.replace(/-again$/, '');
    if (role === 'run' && /^full-suite/.test(who)) return (o.fullRun && o.fullRun(base)) || { passed: true, failures: [], summary: 'full run passed' };
    if (role === 'proof' && /^full-suite/.test(who)) return steps({ ok: true, current: true, passed: !(o.fullRun && o.fullRun(base).passed === false) });
    if (role === 'diagnose' && /^full-suite/.test(who)) return { cause: 'the code of this branch', signature: 'full', suggestedFix: 'fix it', confidence: 'medium', kind: 'fix' };
    // PLAN-run-faults.md, card 4: the steps around a fix. These fake runs have no tree, so what changed is what the fake fix says it edited.
    if (role === 'tree-before') return steps({ ...realTreeAnswers().before, runFiles: [], held: [] });
    if (role === 'tree-after') return steps({ ...realTreeAnswers().after, changed: lastFix, commits: [], conflicts: [], outside: [], held: /--unresolved/.test(call.prompt) ? lastFix : [] });
    if (role === 'tree-hold') return steps({ ...realTreeAnswers().hold, held: [] });
    if (role === 'tests-before') return steps({ ok: true, files: 1 }, { ok: true });
    if (role === 'repair-input') return { repaired: false, summary: 'nothing to write it from' };
    if (role === 'attempt-3' && (o.red || []).includes(who)) return null;
    if (role === 'tests-kept') return steps({ ok: true, kept: true, problems: [], changed: [], before: {} });
    if (role === 'write-tests') return { filesWritten: [`test/${who}.test.js`], testsFailAsExpected: true, summary: 'red' };
    if (/^attempt-/.test(role)) return (o.red || []).includes(who) ? { green: false, filesChanged: [`src/${who}/x.js`], failureOutput: `fail ${role}`, summary: role } : { green: true, fullSuiteGreen: true, filesChanged: [`src/${who}/x.js`], summary: 'done' };
    if (/^diagnose-/.test(role)) return { cause: 'wrong', signature: `sig-${role}`, suggestedFix: 'fix', confidence: 'medium' };
    // PLAN-needs-driven-flow.md, card 4: every loop command is a step `<card>:loop-<round>` or `<card>:note-<round>`; the run has no scope step.
    // As the real loop-step answers a failure that stays: the third red round of it ends the loop.
    if (/^loop-\d+$/.test(role)) return steps({ ok: true, outcome: !/--status red/.test(call.prompt) ? 'resolved' : Number(role.slice(5)) < 3 ? 'continue' : 'decision', round: Number(role.slice(5)), rounds: Number(role.slice(5)) });
    if (/^note-\d+$/.test(role)) return steps({ ok: true, file: '.ultimate-workflow/run/f/agent-decisions.json' });
    if (role === 'prepare') return steps({ ok: true }); // the review's prepare of a range
    if (role === 'fix-round') return (o.fixRound && o.fixRound[who]) || { green: true, fullSuiteGreen: true, filesChanged: [`test/${who}.test.js`], testFiles: [`test/${who}.test.js`], newTests: [{ name: 'b guard', failedFirst: false, why: 'the code was right' }], summary: 'wrote the missing test' };
    if (role === 'recheck') return { experts: [] };
    if (role === 'commit') {
      const reason = o.commitFails && o.commitFails[who];
      return steps(reason ? { ok: false, reason } : { ok: true, card: who, commit: `c-${who}`, files: 1, handoff: 'h', missingClaims: [] });
    }
    if (role === 'record' && who !== 'settle') {
      const lane = JSON.parse(/<<<CONTENT\n([\s\S]*?)\nCONTENT>>>/.exec(call.prompt)[1]).expertLane;
      return steps({ stage: 'review', recorded: lane.ran, findings: lane.findings.length, open: [] });
    }
    if (role === 'park') return steps({ ok: true, card: who, branch: `uw/parked/f/${who}` }, { ok: true, desktop: 'sent' });
    if (role === 'notify') return steps({ ok: true, desktop: 'sent' });
    if (role === 'decisions') return steps((o.decisions && o.decisions[who]) || { ok: true, card: who, major: [], minor: [] });
    if (role === 'journal') return steps({ ok: true });
    if (role === 'carry') return steps({ ok: true });
    if (role === 'start' || (who === 'blocked' && role === 'status')) return steps(...String(call.prompt).split('\n').filter((l) => /card-status/.test(l)).map(() => ({ ok: true })));
    if (role === 'setup') return steps({ ok: true }, { ok: true, contextFile: `.ultimate-workflow/run/f/cards/${who}/context.md` });
    if (role === 'pack') return steps({ ok: true, contextFile: `.ultimate-workflow/run/f/cards/${who}/context.md` });
    if (who === 'settle' && role === 'state') return steps({ ok: true, head: 'head1', reviewedHead: '', harvestBranch: '', ...(o.state || {}) });
    if (who === 'settle' && role === 'head') return steps({ ok: true, head: 'head1', ...(o.head || {}) });
    if (who === 'settle' && role === 'record') return steps({ ok: true, head: 'head2', reviewed: { head: 'head2', at: 'now', open: 0 } });
    if (who === 'settle' && role === 'hold-review') return steps({ ok: true, head: 'head2' });
    if (/^review/.test(who) && role === 'refute') return { verdicts: (o.reviewFindings || []).map((_, index) => ({ index, verdict: 'confirmed', reason: 'yes' })) };
    if (/^review/.test(who)) return { lensVerdict: 'ok', findings: role === 'correctness' ? o.reviewFindings || [] : role === 'quality' ? (o.expertFindings || []) : [] };
    if (call.label === 'harvest') return { proposals: [{ destination: 'gotcha', path: 'AGENTS.md', text: '- Beware x.', source: 'card 1', rationale: 'r' }], discarded: [] };
    if (role === 'branch') return steps({ ok: true, branch: 'uw/harvest/f', commits: ['h1'] });
    throw new Error(`unexpected agent ${call.label}`);
  };
  fn.seen = seen;
  fn.fixed = (answer) => {
    lastFix = (answer && answer.filesChanged) || [];
    return answer;
  };
  return fn;
}

const run = (args, respond) => loadWorkflow(RUN)(args, respond);

test('a card that stays red is parked, an independent card after it is committed, and a card that depends on it is blocked', async () => {
  const cards = [card('1'), card('2'), card('3'), card('4', { depends: ['2'] })];
  const r = responder({ red: ['2'] });
  const { result } = await run(baseArgs(cards), r);
  assert.equal(result.ok, true, JSON.stringify(result));
  const by = Object.fromEntries(result.cards.map((c) => [c.card, c]));
  assert.equal(by['1'].status, 'committed');
  assert.equal(by['2'].status, 'parked');
  assert.equal(by['2'].branch, 'uw/parked/f/2');
  assert.match(by['2'].reason, /^not green: Verification failed 3 times/);
  assert.equal(by['3'].status, 'committed');
  assert.equal(by['4'].status, 'blocked');
  assert.match(by['4'].reason, /depends on 2, which is parked/);
  assert.deepStrictEqual(result.counts, { committed: 2, parked: 1, blocked: 1 });
  assert.ok(!r.seen.some((l) => l.startsWith('4:')), 'no agent ran for the blocked card');
  assert.ok(r.seen.indexOf('2:park') < r.seen.indexOf('3:write-tests'), 'card 3 started after card 2 was parked');
  assert.ok(r.seen.includes('2:journal'), 'a parked card writes its journal lines too');
});

test('a card waits for its dependency even when the plan lists it first', async () => {
  const cards = [card('b', { depends: ['a'] }), card('a')];
  const r = responder();
  const { result } = await run(baseArgs(cards), r);
  assert.deepStrictEqual(result.cards.map((c) => c.card), ['a', 'b']);
  assert.ok(r.seen.indexOf('a:commit') < r.seen.indexOf('b:write-tests'));
});

// Decision 2 applied to the review (2026-11-09): run 4 ended with two confirmed medium review findings
// in its own files, reported and left. A confirmed finding is now fixed, not only reported.
test('a confirmed medium review finding in the run\'s files is fixed in the loop; a low one and one outside the run stay in the report', async () => {
  const r = reviewRun({ on: (c) => (c.label === 'review:paths' ? steps({ ok: true, names: ['src/1/x.js'] }) : undefined), reviewFindings: [
    { file: 'C:/proj/src/1/x.js', line: 3, what: 'unsafe integers rounded', howItFails: '2^53+1', confidence: 'medium' },
    { file: 'src/1/y.js', line: 1, what: 'style', howItFails: 'n/a', confidence: 'low' },
    { file: 'vendor/z.js', line: 1, what: 'not ours', howItFails: 'h', confidence: 'medium' },
  ] });
  const { result } = await run(baseArgs([card('1')]), r);
  assert.equal(result.review.findings.length, 3);
  assert.equal(r.fixCalls().length, 1, 'one fix agent, for the one finding that is medium and in the run');
  assert.match(r.fixCalls()[0].prompt, /unsafe integers rounded/);
  assert.deepStrictEqual(result.review.fixed.map((x) => x.what), ['unsafe integers rounded']);
  assert.equal(result.review.leftInReport, 2, 'the low one and the one outside the run are left in the report');
  assert.ok(at(r.labels(), /^review-fix:1$/) > at(r.labels(), /^review:refute/));
});

test('only low review findings: no fix agent runs and no card is made', async () => {
  const r = reviewRun({ reviewFindings: [{ file: 'src/1/y.js', line: 1, what: 'style', howItFails: 'n/a', confidence: 'low' }] });
  const { result } = await run(baseArgs([card('1')]), r);
  assert.equal(r.fixCalls().length, 0);
  assert.ok(!r.labels().some((l) => /^review-fix/.test(l)), r.labels().join(' '));
  assert.deepStrictEqual(result.cards.map((c) => c.card), ['1']);
});

// The plan's own status for every card (2026-11-09): written by commands the run issues, never by an
// agent's edit. These hold which command the script issues at each transition.
const statusOf = (calls, label) => {
  const c = calls.find((x) => x.label === label);
  return c ? (/card-status [^\n]*--status "([^"]+)"/.exec(c.prompt) || [])[1] : undefined;
};

test('the plan shows each card running before any work, then committed, parked or blocked', async () => {
  const calls = [];
  const base = responder({ red: ['2'] });
  const r = async (c) => { calls.push(c); return base(c); };
  const { result } = await run(baseArgs([card('1'), card('2'), card('3', { depends: ['2'] })]), r);
  assert.equal(statusOf(calls, '1:start'), 'running');
  assert.ok(base.seen.indexOf('1:start') < base.seen.indexOf('1:write-tests'), 'running is written before the tests');
  assert.doesNotMatch(calls.find((c) => c.label === '1:commit').prompt, /--fixed-round/, 'there is no fix round any more');
  assert.equal(result.cards.find((c) => c.card === '2').status, 'parked');
  assert.match(calls.find((c) => c.label === '2:park').prompt, /experts\.js" park /, 'parked is written by the park command');
  assert.equal(statusOf(calls, 'blocked:status'), 'blocked by 2');
});

test('a run that dies inside a card leaves it at running: nothing after the start step', async () => {
  const calls = [];
  const base = responder();
  const r = async (c) => {
    calls.push(c);
    if (c.label === '1:write-tests') throw new Error('the session ended');
    return base(c);
  };
  await assert.rejects(run(baseArgs([card('1')]), r));
  assert.equal(statusOf(calls, '1:start'), 'running');
  assert.ok(!calls.some((c) => /card-status|card-commit|park /.test(c.prompt) && c.label !== '1:start'), 'no later status overwrote running');
});

test('a resumed card shows running (resumed)', async () => {
  const calls = [];
  const base = responder();
  const r = async (c) => { calls.push(c); return base(c); };
  await run(baseArgs([card('1')], { resume: { card: '1', reason: 'try again', testFiles: ['test/1.test.js'] } }), r);
  assert.equal(statusOf(calls, '1:start'), 'running (resumed)');
});

// Major decisions the plan does not state, and the notices (2026-11-09).
test('an unplanned dependency holds the card as needs-decision, tells the user, and the independent cards go on', async () => {
  const calls = [];
  const base = responder({ decisions: { 1: { ok: true, card: '1', major: [{ kind: 'dependency', what: 'added dependency left-pad@1.3.0 in package.json' }], minor: [] } } });
  const r = async (c) => { calls.push(c); return base(c); };
  const { result } = await run(baseArgs([card('1'), card('2'), card('3', { depends: ['1'] })]), r);
  const one = result.cards.find((c) => c.card === '1');
  assert.equal(one.status, 'needs-decision');
  assert.match(one.reason, /needs a decision the plan does not state: - dependency: added dependency left-pad/);
  assert.match(one.action, /--resume 1 --accept/);
  const park = calls.find((c) => c.label === '1:park').prompt;
  assert.match(park, /experts\.js" park [^\n]*--needs-decision/, 'parked with its work, as needs-decision');
  assert.match(park, /experts\.js" notify [^\n]*--kind needs-decision --card 1/, 'the user is told from the same step');
  assert.ok(!base.seen.includes('1:commit'), 'nothing is committed silently');
  assert.equal(result.cards.find((c) => c.card === '2').status, 'committed', 'an independent card goes on');
  assert.equal(result.cards.find((c) => c.card === '3').status, 'blocked');
  assert.match(calls.find((c) => c.label === 'blocked:status').prompt, /notify [^\n]*--kind blocked --reason "1 card is blocked: 3 behind 1" --action "settle 1 first: [^\n]*--resume 1 --accept/);
  assert.match(calls.find((c) => c.label === 'finished:notify').prompt, /--kind finished/);
});

test('a planned dependency (or a minor choice) is committed, the minor choice on record', async () => {
  const r = responder({ decisions: { 1: { ok: true, card: '1', major: [], minor: [{ kind: 'declared', what: 'named the helper toInt' }] } } });
  const { result } = await run(baseArgs([card('1')]), r);
  assert.equal(result.cards[0].status, 'committed');
  assert.deepStrictEqual(result.cards[0].decisions.minor.map((d) => d.what), ['named the helper toInt']);
});

test('the implementer\'s declared decisions reach the decisions check', async () => {
  const calls = [];
  const base = responder();
  const r = async (c) => {
    calls.push(c);
    if (/^1:attempt-/.test(c.label)) return { green: true, fullSuiteGreen: true, filesChanged: ['src/1/x.js'], summary: 'done', decisions: [{ what: 'added a cache', major: false }] };
    return base(c);
  };
  await run(baseArgs([card('1')]), r);
  assert.match(calls.find((c) => c.label === '1:decisions').prompt, /added a cache/);
});

test('a parked card and a stopped run each notify, naming the card and the command', async () => {
  const calls = [];
  const base = responder({ red: ['1', '2'] });
  const r = async (c) => { calls.push(c); return base(c); };
  const { result } = await run(baseArgs([card('1'), card('2'), card('3')]), r);
  assert.match(calls.find((c) => c.label === '1:park').prompt, /notify [^\n]*--kind parked --card 1 [^\n]*--resume 1/);
  assert.ok(result.stopped, 'two parks for the same reason stop the run');
  assert.match(calls.find((c) => c.label === 'stopped:notify').prompt, /--kind stopped/);
});

test('--resume without --accept runs the held card again from its tests, told to stay within the plan', async () => {
  const calls = [];
  const base = responder();
  const r = async (c) => { calls.push(c); return base(c); };
  await run(baseArgs([card('1')], { resume: { card: '1', rerun: true, reason: 'stay within the plan', avoid: 'added dependency left-pad' } }), r);
  const tests = calls.find((c) => c.label === '1:write-tests');
  assert.ok(tests, 'it starts again from the tests');
  assert.match(tests.prompt, /did not accept it: added dependency left-pad\. Stay within the plan/);
});

test('a held card run again within the plan that commits says its held branch is superseded', async () => {
  const { result } = await run(baseArgs([card('1')], { resume: { card: '1', rerun: true, reason: 'r', avoid: 'PORT', heldBranch: 'uw/parked/f/1' } }), responder());
  assert.equal(result.cards[0].status, 'committed');
  assert.equal(result.cards[0].superseded, 'uw/parked/f/1');
});

// The edge case: the card cannot be done within the plan, and the rerun takes the decision again.
// 2026-11-09, live: the rerun stayed within the plan, could not go green (the plan's tests need the
// decision), and was parked as "not green" with its decision hidden.
test('a held card run again that cannot go green within the plan goes back to needs-decision, with both reasons', async () => {
  const calls = [];
  const base = responder({ red: ['1'] });
  const r = async (c) => { calls.push(c); return base(c); };
  const { result } = await run(baseArgs([card('1'), card('2', { depends: ['1'] })], { resume: { card: '1', rerun: true, reason: 'stay within the plan', avoid: '- env: reads PORT', heldBranch: 'uw/parked/f/1' } }), r);
  const one = result.cards.find((c) => c.card === '1');
  assert.equal(one.status, 'needs-decision');
  // Said plainly, with the way out, and the cause kept as a detail.
  assert.match(one.reason, /^cannot be done within the plan: needs decision - env: reads PORT; run --resume 1 --accept to allow it, or change the plan\. - detail, from the run within the plan: not green/);
  assert.match(calls.find((c) => c.label === '1:park').prompt, /park [^\n]*--needs-decision/);
  assert.match(calls.find((c) => c.label === '1:park').prompt, /notify [^\n]*--kind needs-decision/);
  assert.ok(!base.seen.includes('1:commit'));
  assert.equal(result.cards.find((c) => c.card === '2').status, 'blocked');
});

test('a held card run again that needs the same decision is held again, notified, and never committed', async () => {
  const calls = [];
  const base = responder({ decisions: { 1: { ok: true, card: '1', major: [{ kind: 'env', what: 'reads the environment variable PORT in src/1/x.js' }], minor: [] } } });
  const r = async (c) => { calls.push(c); return base(c); };
  const { result } = await run(baseArgs([card('1'), card('2', { depends: ['1'] })], { resume: { card: '1', rerun: true, reason: 'stay within the plan', avoid: 'reads PORT', heldBranch: 'uw/parked/f/1' } }), r);
  assert.equal(result.cards.find((c) => c.card === '1').status, 'needs-decision');
  assert.ok(!base.seen.includes('1:commit'));
  assert.equal(base.seen.filter((l) => l === '1:write-tests').length, 1, 'one attempt, no loop');
  assert.match(calls.find((c) => c.label === '1:park').prompt, /notify [^\n]*--kind needs-decision --card 1/);
  assert.equal(result.cards.find((c) => c.card === '2').status, 'blocked');
});

test('a card whose preflight failed is parked without building, and two parks in a row for the same reason stop the run', async () => {
  const cards = [card('1', { preflight: { ok: false, reason: 'missing input: the plan cites docs/a.md, which does not exist' } }), card('2', { preflight: { ok: false, reason: 'missing input: the plan cites docs/a.md, which does not exist' } }), card('3')];
  const r = responder();
  const { result } = await run(baseArgs(cards), r);
  assert.ok(!r.seen.includes('1:write-tests'));
  assert.match(result.stopped, /two cards in a row were parked for the same reason/);
  assert.equal(result.cards.find((c) => c.card === '3').status, 'not started');
  assert.ok(!r.seen.includes('review:correctness'), 'a stopped run does not review');
});

test('a refused commit parks the card with the gate\'s reason; earlier committed and parked cards are left alone', async () => {
  const cards = [card('0', { committed: 'abc' }), card('p', { parked: { branch: 'uw/parked/f/p', reason: 'x' } }), card('1'), card('2', { depends: ['p'] })];
  const r = responder({ commitFails: { 1: 'Gate G7: no passing full test suite run covers these changes' } });
  const { result } = await run(baseArgs(cards), r);
  assert.deepStrictEqual(result.earlier.map((e) => [e.card, e.status]), [['0', 'committed'], ['p', 'parked']]);
  const one = result.cards.find((c) => c.card === '1');
  assert.equal(one.status, 'parked');
  assert.match(one.reason, /commit was refused: Gate G7/);
  assert.equal(result.cards.find((c) => c.card === '2').status, 'blocked');
  assert.ok(!r.seen.some((l) => l.startsWith('0:') || l.startsWith('p:')));
});

test('resume continues the parked card at the implementation with its tests, and runs nothing for committed cards', async () => {
  const cards = [card('1', { committed: 'c1' }), card('2', { parked: { branch: 'uw/parked/f/2', reason: 'red' } })];
  const r = responder();
  const { result } = await run(baseArgs(cards, { resume: { card: '2', testFiles: ['test/2.test.js'], reason: 'resumed by the user' } }), r);
  assert.ok(!r.seen.includes('2:write-tests'), 'tests are not rewritten');
  assert.ok(r.seen.includes('2:attempt-1'));
  assert.equal(result.cards.find((c) => c.card === '2').status, 'committed');
});

test('every command a run agent is given carries the user\'s authority and the one-command rule; skills come by name from one table', async () => {
  const calls = [];
  const r = responder();
  const skillTexts = { 'test-craft': 'TEST CRAFT BODY' };
  await run(baseArgs([card('1', { reviewSkills: { quality: ['test-craft'] }, briefs: [{ name: 'quality', text: 'BRIEF', skills: ['test-craft'] }] })], { skillTexts, planExperts: ['quality'] }), async (c) => {
    calls.push(c);
    return r(c);
  });
  for (const c of calls.filter((x) => /:(scope|commit|park|journal)$/.test(x.label))) {
    assert.match(c.prompt, /the user started \/ultimate-workflow:feature for PLAN-f\.md/, c.label);
  }
  assert.match(calls.find((c) => c.label === '1:commit').prompt, /card-commit --plan "PLAN-f\.md" --card 1 --feature f/);
  assert.match(calls.find((c) => c.label === 'review:quality').prompt, /SKILLS for this change \(test-craft\)[\s\S]*TEST CRAFT BODY/);
  assert.match(calls.find((c) => c.label === '1:attempt-1').prompt, /STANDING BRIEF[\s\S]*TEST CRAFT BODY/);
  assert.match(calls.find((c) => c.label === '1:attempt-1').prompt, /context pack \.ultimate-workflow\/run\/f\/cards\/1\/context\.md/);
});

test('the result names the harvest branch and the counts, and missing inputs stop before any agent', async () => {
  const { result } = await run(baseArgs([card('1')]), responder());
  assert.equal(result.harvest.branch, 'uw/harvest/f');
  assert.equal(result.branch, 'uw/run/f');
  assert.match(result.summary, /^1 committed, 0 parked, 0 blocked/);
  const none = responder();
  const bad = await run({ cards: [card('1')] }, none);
  assert.equal(bad.result.ok, false);
  assert.match(bad.result.error, /plan, feature, cli, base/);
  assert.equal(none.seen.length, 0);
});

// --- the shared blocks ------------------------------------------------------------------------

const block = (file, start, end) => {
  const s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const a = s.indexOf(start);
  const b = s.indexOf(end);
  return a === -1 || b === -1 ? null : s.slice(a, b);
};

// ---- 4.7.1: what the first memory-index runs hit ----

test('bare --resume runs a parked card again from its tests, and the cards behind it; committed cards are left alone', async () => {
  const cards = [card('0', { committed: 'c0' }), card('1', { parked: { branch: 'uw/parked/f/1', reason: 'red' } }), card('2', { depends: ['1'] })];
  const r = responder();
  const { result } = await run(baseArgs(cards, { resume: { all: true } }), r);
  assert.ok(r.seen.includes('1:write-tests'), 'the parked card starts again at its tests');
  assert.equal(result.cards.find((c) => c.card === '1').status, 'committed');
  assert.equal(result.cards.find((c) => c.card === '2').status, 'committed');
  assert.ok(!r.seen.some((l) => l.startsWith('0:')), 'nothing runs for a committed card');
  assert.deepStrictEqual(result.earlier.map((e) => [e.card, e.status]), [['0', 'committed']]);
});

test('without a resume a parked card stays parked', async () => {
  const cards = [card('1', { parked: { branch: 'uw/parked/f/1', reason: 'red' } }), card('2')];
  const r = responder();
  const { result } = await run(baseArgs(cards), r);
  assert.ok(!r.seen.some((l) => l.startsWith('1:')));
  assert.deepStrictEqual(result.earlier.map((e) => [e.card, e.status]), [['1', 'parked']]);
});

test('a refused commit whose output is not a JSON line still gives its text as the reason', async () => {
  const r = responder();
  const said = async (c) => {
    if (c.label !== '1:commit') return r(c);
    return steps('Gate G7: no passing full test suite run covers these changes');
  };
  const { result } = await run(baseArgs([card('1')]), said);
  const got = result.cards.find((c) => c.card === '1');
  assert.equal(got.status, 'parked');
  assert.match(got.reason, /commit was refused: card-commit printed no JSON line; it printed: Gate G7: no passing full test suite run covers these changes/);
});

test('the commit step asks for the JSON line of each command, not just its last line', async () => {
  const calls = [];
  const base = responder();
  await run(baseArgs([card('1')]), async (c) => { calls.push(c); return base(c); });
  assert.match(calls.find((c) => c.label === '1:commit').prompt, /the last line of its output that is a JSON object/);
});

test('the cards blocked behind one parked card make one notice, not one each', async () => {
  const cards = [card('1'), card('2', { depends: ['1'] }), card('3', { depends: ['1'] }), card('4', { depends: ['2'] })];
  const calls = [];
  const base = responder({ red: ['1'] });
  const { result } = await run(baseArgs(cards), async (c) => { calls.push(c); return base(c); });
  assert.deepStrictEqual(result.counts, { parked: 1, blocked: 3 });
  const prompt = calls.find((c) => c.label === 'blocked:status').prompt;
  assert.equal(prompt.split('\n').filter((l) => / notify /.test(l)).length, 1);
  assert.equal(prompt.split('\n').filter((l) => / card-status /.test(l)).length, 3, 'each card still gets its status line in the plan');
  assert.match(prompt, /--kind blocked --reason "3 cards are blocked: 2, 3 behind 1; 4 behind 2" --action "settle 1 first: [^\n"]*--resume 1"/);
});

// --- card-add (PLAN-run-fixes.md, card card-add, tests 20 and 30 to 33) ---------------------------

const labelsOf = (calls) => calls.map((c) => c.label);
const TWO_EXPERTS = [...AVAILABLE, { name: 'security', agent: 'uw-expert-security', description: 's', stages: ['plan', 'tests', 'review'] }];
const finding = (file, confidence = 'high') => ({ file, line: 3, what: `defect in ${file}`, howItFails: 'n=0', confidence });

test('33: findings with no file are not fixed, are not dropped, and stay in the report', async () => {
  const loose = [{ ...finding(''), file: '' }, (({ file, ...rest }) => rest)(finding('x'))];
  const r = reviewRun({ reviewFindings: loose });
  const { result } = await run(baseArgs([card('a'), card('b')]), r);
  assert.equal(r.fixCalls().length, 0, 'there is no file to fix');
  assert.equal(result.review.findings.length, 2);
  assert.equal(result.review.leftInReport, 2, 'the two without a file stay in the report');
});

test('49: agent text of a finding never reaches a command line of a step; it reaches the fix agent as text', async () => {
  const hostile = { ...finding('src/1/x.js'), what: '$(touch PWNED) and `touch PWNED`' };
  const r = reviewRun({ reviewFindings: [hostile] });
  await run(baseArgs([card('1')]), r);
  assert.equal(r.fixCalls().length, 1);
  assert.ok(r.fixCalls()[0].prompt.includes('PWNED'), 'the text is not lost: the fix agent is given it');
  const stepCalls = r.calls.filter((c) => c.schema && Array.isArray(c.schema.required) && c.schema.required[0] === 'outputs');
  assert.ok(stepCalls.length > 0);
  const commandLines = stepCalls.flatMap((c) => c.prompt.split('\n').filter((l) => /^\d+\. /.test(l)));
  assert.ok(commandLines.length > 0, 'the steps have command lines');
  assert.deepStrictEqual(commandLines.filter((l) => l.includes('PWNED')), []);
});

// --- expert-retry (PLAN-run-fixes.md, card expert-retry, tests 38 to 41) -----------------------------
// A responder keyed by call count: the shared responder splits a label on ':' and keeps two parts, so
// '<card>:<expert>:retry' would look like a first call. This one counts the calls per full label.

function nullThen(base, nulls) {
  const calls = [];
  const count = {};
  const asked = {};
  const fn = async (c) => {
    calls.push(c);
    count[c.label] = (count[c.label] || 0) + 1;
    // 'nulls' counts the calls of one expert across its first call and its retry: {x: 2} fails both.
    const family = c.label.replace(/:retry$/, '');
    asked[family] = (asked[family] || 0) + 1;
    const wanted = nulls[family];
    if (wanted !== undefined && asked[family] <= wanted) return null;
    if (/:security$|:security:retry$/.test(c.label)) return { lensVerdict: 'ok', findings: [], stillPresent: [] };
    return base(c);
  };
  fn.calls = calls;
  fn.count = (label) => count[label] || 0;
  fn.retries = () => calls.filter((c) => /:retry$/.test(c.label)).map((c) => c.label);
  return fn;
}

// --- fixup card (PLAN-run-fixes.md, confirmed review findings) --------------------------------------

const os = require('node:os');
const { spawnSync } = require('node:child_process');
const experts = require(path.join(PLUGIN, 'experts', 'experts.js'));

const tmpPlan = (text) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uw-fixup-')));
  process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'PLAN-x.md'), text);
  return dir;
};

test('50: card-add --carried-file takes the carried text from the file, as written', () => {
  const dir = tmpPlan('---\nplan_confirmed: true\n---\n\n# PLAN: x\n\nBody.\n');
  fs.writeFileSync(path.join(dir, 'carried.txt'), 'quality at a.js:1: $(touch PWNED); second item');
  const r = spawnSync(process.execPath, [path.join(PLUGIN, 'experts', 'experts.js'), 'card-add', '--plan', 'PLAN-x.md', '--name', 'findings', '--title', 'x', '--paths', 'a.js', '--carried-file', 'carried.txt'], { cwd: dir, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const added = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.deepStrictEqual(added.card.carried, ['quality at a.js:1: $(touch PWNED)', 'second item']);
});

test('50b: card-add --title-file and --paths-file take the title and the paths from the files', () => {
  const dir = tmpPlan('---\nplan_confirmed: true\n---\n\n# PLAN: x\n\nBody.\n');
  fs.writeFileSync(path.join(dir, 'title.txt'), 'confirmed review findings\n');
  fs.writeFileSync(path.join(dir, 'paths.txt'), 'src/a/x.js,src/b/y.js\n');
  const r = spawnSync(process.execPath, [path.join(PLUGIN, 'experts', 'experts.js'), 'card-add', '--plan', 'PLAN-x.md', '--name', 'fixup', '--title-file', 'title.txt', '--paths-file', 'paths.txt'], { cwd: dir, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const added = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.equal(added.card.title, 'confirmed review findings');
  assert.deepStrictEqual(added.card.paths, ['src/a/x.js', 'src/b/y.js']);
});

test('51: a card-commit whose diff holds only test files is still judged by the named card\'s experts', () => {
  const dir = tmpPlan(`---
experts: [quality, security]
---

# PLAN: x

## Cards

- A: first
  paths: src/a/**
  experts: quality
- B: second
  paths: src/b/**
  experts: security
`);
  const got = experts.effectiveExperts(dir, path.join(dir, 'PLAN-x.md'), PLUGIN, ['test/a.test.js'], { card: 'A' });
  assert.equal(got.source, 'card', JSON.stringify(got));
  assert.deepStrictEqual(got.experts, ['quality']);
  const byHand = experts.effectiveExperts(dir, path.join(dir, 'PLAN-x.md'), PLUGIN, ['test/a.test.js']);
  assert.deepStrictEqual(byHand.experts, ['quality', 'security'], 'no card named: the plan\'s line, as before');
});

// --- settle-first (PLAN-run-fixes.md, card settle-first, tests 46 to 50) -----------------------------
// The review, the fix-up cards, the findings card and the harvest wait until no card is parked,
// needs-decision, blocked or not started. The recorded state of the run (the HEAD the review covered
// and the harvest branch) is read by the step settle:state and written by settle:record.

const WAITING = /waiting for [^;]*; they run once, on the resume that settles them/;
const waitingLabels = (labels) => labels.filter((l) => /^(review:|harvest|fixup|findings)/.test(l));
const recordCalls = (calls) => calls.filter((c) => c.label === 'settle:record');
const LENS_LABEL = /^review:(correctness|simplicity|surgical-scope|test-coverage)$/;

test('46: with one card parked there is no review, no fix-up card and no harvest', async () => {
  const calls = [];
  const base = responder({
    red: ['1'],
    reviewFindings: [{ file: 'src/2/x.js', line: 3, what: 'off by one', howItFails: 'n=0', confidence: 'high' }],
  });
  const r = async (c) => { calls.push(c); return base(c); };
  const { result } = await run(baseArgs([card('1'), card('2')]), r);
  assert.equal(result.cards.find((c) => c.card === '1').status, 'parked');
  assert.equal(result.cards.find((c) => c.card === '2').status, 'committed');
  assert.deepStrictEqual(waitingLabels(labelsOf(calls)), [], labelsOf(calls).join(' '));
  assert.equal(result.review.ran, false);
  assert.match(result.review.reason, WAITING);
  assert.match(result.review.reason, /waiting for 1(?![\w-])/);
  assert.match(result.harvest.reason, /waiting for 1(?![\w-])/);
  const text = JSON.stringify(result);
  assert.ok(text.includes('/ultimate-workflow:review') && text.includes('/ultimate-workflow:harvest'), 'the commands to run them by hand');
  assert.equal(recordCalls(calls).length, 0, 'nothing ran, so run.json records no review and no harvest branch');
  assert.equal(result.reviewed, null, 'a parked card means the branch was not reviewed');
  assert.match(result.reviewedText, /^NOT REVIEWED: waiting for 1(?![\w-])/);
  assert.match(result.summary, /NOT REVIEWED/);
});

test('47: a card that is blocked, needs a decision, was not started, holds the review or the harvest back', async () => {
  const major = { ok: true, card: '1', major: [{ kind: 'dependency', what: 'added dependency left-pad@1.3.0 in package.json' }], minor: [] };
  const table = [
    { name: 'blocked on a card the plan does not have', cards: [card('1'), card('2', { depends: ['ghost'] })], o: {}, waits: ['2'] },
    { name: 'needs-decision', cards: [card('1'), card('2')], o: { decisions: { 1: major } }, waits: ['1'] },
    { name: 'not started because the run stopped', cards: [card('0'), card('1'), card('2'), card('3')], o: { red: ['1', '2'] }, waits: ['3'] },
  ];
  for (const t of table) {
    const r = responder(t.o);
    const calls = [];
    const { result } = await run(baseArgs(t.cards, t.args || {}), async (c) => { calls.push(c); return r(c); });
    const labels = labelsOf(calls);
    assert.ok(!labels.some((l) => /^harvest/.test(l)), `${t.name}: no harvest: ${labels.join(' ')}`);
    assert.equal(result.harvest.ran, false, t.name);
    for (const w of t.waits) assert.match(result.harvest.reason, new RegExp(`waiting for [^;]*(?<![\\w-])${w}(?![\\w-])`), `${t.name}: ${result.harvest.reason}`);
    assert.ok(recordCalls(calls).every((c) => !/--harvest-branch/.test(c.prompt)), `${t.name}: run.json records no harvest branch`);
    assert.deepStrictEqual(waitingLabels(labels), [], t.name);
  }
});

test('48: with every card committed each review lens and the harvest run exactly once, and run.json records both', async () => {
  const r = responder();
  const calls = [];
  const { result } = await run(baseArgs([card('1'), card('2')]), async (c) => { calls.push(c); return r(c); });
  const labels = labelsOf(calls);
  for (const lens of ['correctness', 'simplicity', 'surgical-scope', 'test-coverage']) assert.equal(labels.filter((l) => l === `review:${lens}`).length, 1, lens);
  assert.equal(labels.filter((l) => l === 'harvest').length, 1);
  assert.equal(labels.filter((l) => l === 'settle:state').length, 1);
  const rec = recordCalls(calls);
  assert.equal(rec.length, 1, 'one record step');
  assert.match(rec[0].prompt, /run-state [^\n]*--record/);
  assert.match(rec[0].prompt, /--harvest-branch uw\/harvest\/f/);
  assert.ok(labels.indexOf('harvest:branch') < labels.indexOf('settle:record'), 'recorded after the harvest branch was made');
  assert.equal(result.harvest.ran, true);
});

test('49: the review range starts at the base the run was given, never at the resume HEAD', async () => {
  const calls = [];
  const r = responder();
  const { result } = await run(baseArgs([card('1')], { base: 'feedbee0123', resume: { all: true } }), async (c) => { calls.push(c); return r(c); });
  const lenses = calls.filter((c) => LENS_LABEL.test(c.label));
  assert.equal(lenses.length, 4);
  for (const c of lenses) assert.ok(c.prompt.includes('feedbee0123..HEAD'), c.label);
  assert.ok(!calls.some((c) => /run-branch/.test(c.prompt)), 'the script never asks runBranch for a base');
  assert.equal(result.review.range, 'feedbee0123..HEAD');
});

test('50: a later settling resume reviews the whole branch again only when a card was committed since the recorded head', async () => {
  // (a) nothing was committed since the review and the harvest
  const a = responder({ state: { head: 'h2', reviewedHead: 'h2', harvestedHead: 'h2', harvestBranch: 'uw/harvest/f' } });
  const callsA = [];
  const outA = await run(baseArgs([card('1', { committed: true })]), async (c) => { callsA.push(c); return a(c); });
  assert.deepStrictEqual(waitingLabels(labelsOf(callsA)), [], 'no review, no harvest: ' + labelsOf(callsA).join(' '));
  assert.equal(recordCalls(callsA).length, 0);
  assert.equal(outA.result.review.ran, false);
  assert.equal(outA.result.harvest.ran, false);
  // (b) a card was committed on this resume
  const b = responder({ state: { head: 'h3', reviewedHead: 'r1', harvestedHead: 'r1', harvestBranch: 'uw/harvest/f' } });
  const callsB = [];
  const outB = await run(baseArgs([card('1', { committed: true }), card('2')]), async (c) => { callsB.push(c); return b(c); });
  const lenses = callsB.filter((c) => LENS_LABEL.test(c.label));
  assert.equal(lenses.length, 4, 'one review per lens');
  for (const c of lenses) {
    assert.ok(c.prompt.includes('abc1234..HEAD'), `${c.label} reviews the whole branch from the base`);
    assert.ok(!c.prompt.includes('r1..HEAD'), `${c.label} does not start at the earlier review`);
  }
  assert.equal(labelsOf(callsB).filter((l) => l === 'harvest').length, 1);
  const rec = recordCalls(callsB);
  assert.equal(rec.length, 1);
  assert.match(rec[0].prompt, /run-state [^\n]*--record/);
  assert.equal(outB.result.review.range, 'abc1234..HEAD');
});

test('55: a review that ran is recorded even when a fix of it needs a decision', async () => {
  const r = reviewRun({
    reviewFindings: [finding('src/a/x.js')],
    fix: () => ({ green: true, filesChanged: ['src/a/x.js'], decisions: [{ what: 'added the dependency left-pad', major: true }], summary: 'fixed', tokens: 1 }),
  });
  const { result } = await run(baseArgs([card('a')]), r);
  assert.equal(result.review.ran, true);
  assert.equal(result.review.fixed.length, 0, 'a fix that needs a decision is not counted as fixed');
  const rec = recordCalls(r.calls);
  assert.equal(rec.length, 1, 'the review is on record');
  assert.match(rec[0].prompt, /run-state [^\n]*--record/);
});

test('57: the review and the harvest are recorded apart, so the half that failed is run again and the other is not', async () => {
  // (a) the review ran, the harvest agent returned nothing: only the review is recorded
  const a = responder();
  const callsA = [];
  const outA = await run(baseArgs([card('1')]), async (c) => { callsA.push(c); return c.label === 'harvest' ? null : a(c); });
  assert.equal(outA.result.review.ran, true);
  assert.equal(outA.result.harvest.ran, false);
  const recA = recordCalls(callsA);
  assert.equal(recA.length, 1);
  assert.match(recA[0].prompt, /run-state [^\n]*--record[^\n]*--review/);
  assert.ok(!/--harvest(?!-branch)/.test(recA[0].prompt), 'a harvest that did not run is not recorded: ' + recA[0].prompt);
  // (b) the resume after it: the review covered this HEAD, the harvest did not
  const b = responder({ state: { head: 'h2', reviewedHead: 'h2', harvestedHead: '' } });
  const callsB = [];
  const outB = await run(baseArgs([card('1', { committed: true })]), async (c) => { callsB.push(c); return b(c); });
  assert.equal(callsB.filter((c) => LENS_LABEL.test(c.label)).length, 0, 'no second review');
  assert.equal(labelsOf(callsB).filter((l) => l === 'harvest').length, 1, 'the harvest is run again');
  assert.equal(outB.result.review.ran, false);
  assert.equal(outB.result.harvest.ran, true);
  const recB = recordCalls(callsB);
  assert.equal(recB.length, 1);
  assert.match(recB[0].prompt, /run-state [^\n]*--record[^\n]*--harvest(?!-branch)/);
  assert.ok(!/--review/.test(recB[0].prompt), 'the review did not run, so its head is not moved: ' + recB[0].prompt);
  // (c) the other way round: the harvest covered this HEAD, the review did not
  const c3 = responder({ state: { head: 'h2', reviewedHead: 'r1', harvestedHead: 'h2' } });
  const callsC = [];
  const outC = await run(baseArgs([card('1', { committed: true })]), async (c) => { callsC.push(c); return c3(c); });
  assert.equal(callsC.filter((c) => LENS_LABEL.test(c.label)).length, 4, 'the review is run again');
  assert.equal(labelsOf(callsC).filter((l) => l === 'harvest').length, 0, 'no second harvest');
  assert.equal(outC.result.review.range, 'abc1234..HEAD');
  const recC = recordCalls(callsC);
  assert.equal(recC.length, 1);
  assert.match(recC[0].prompt, /--review/);
  assert.ok(!/--harvest(?!-branch)/.test(recC[0].prompt), recC[0].prompt);
});

test('57b: a harvest whose branch step failed is not recorded as done', async () => {
  const base = responder();
  const calls = [];
  const { result } = await run(baseArgs([card('1')]), async (c) => { calls.push(c); return c.label === 'harvest:branch' ? steps({ ok: false, reason: 'boom' }) : base(c); });
  assert.equal(result.harvest.error, 'boom');
  const rec = recordCalls(calls);
  assert.equal(rec.length, 1, 'the review is still recorded');
  assert.match(rec[0].prompt, /--review/);
  assert.ok(!/--harvest(?!-branch)/.test(rec[0].prompt), rec[0].prompt);
});

test('harvest-name 53: a second harvest is told the open uw/harvest/<f>* branches and to drop what they hold', async () => {
  const open = ['uw/harvest/f', 'uw/harvest/f-2'];
  const second = responder({ state: { head: 'h3', reviewedHead: 'r1', harvestedHead: 'r1', openHarvests: open } });
  const calls = [];
  await run(baseArgs([card('1', { committed: true }), card('2')]), async (c) => { calls.push(c); return second(c); });
  const prompt = calls.find((c) => c.label === 'harvest').prompt;
  for (const b of open) assert.ok(prompt.includes(b), `${b} is named: ${prompt.slice(0, 400)}`);
  assert.match(prompt, /drop what they already hold/);
  // A first harvest has no open branch to read.
  const first = responder();
  const firstCalls = [];
  await run(baseArgs([card('1')]), async (c) => { firstCalls.push(c); return first(c); });
  assert.doesNotMatch(firstCalls.find((c) => c.label === 'harvest').prompt, /drop what they already hold/);
});

test('58: a fix of this run\'s review is harvested, though the harvest covered the head read before it', async () => {
  const two = [card('a', { experts: ['quality'], committed: true }), card('b', { experts: ['security'], committed: true })];
  const state = { head: 'h2', reviewedHead: 'r1', harvestedHead: 'h2' };
  const r = reviewRun({ state, reviewFindings: [finding('src/a/x.js'), finding('src/b/y.js')] });
  const { result } = await run(baseArgs(two, { available: TWO_EXPERTS, planExperts: ['quality', 'security'] }), r);
  assert.deepStrictEqual(result.review.fixed.map((x) => x.file), ['src/a/x.js', 'src/b/y.js']);
  assert.ok(!result.cards.some((c) => /^fixup/.test(c.card)), 'no fix-up card');
  assert.equal(labelsOf(r.calls).filter((l) => l === 'harvest').length, 1, 'the fix commit is harvested');
  assert.equal(result.harvest.ran, true);
  const rec = recordCalls(r.calls);
  assert.equal(rec.length, 1);
  assert.match(rec[0].prompt, /--review/);
  assert.match(rec[0].prompt, /--harvest(?!-branch)/);
});

test('59: a review with a lens that returned nothing is not recorded as covering the head, so the next resume reviews the range again', async () => {
  const base = responder();
  const calls = [];
  const { result } = await run(baseArgs([card('1')]), async (c) => { calls.push(c); return c.label.startsWith('review:simplicity') ? null : base(c); });
  assert.deepStrictEqual(result.review.failedLenses, ['simplicity'], 'asked once more, and still nothing');
  assert.ok(calls.some((c) => c.label === 'review:simplicity:retry'));
  assert.equal(result.reviewed, null);
  assert.match(result.reviewedText, /^NOT REVIEWED: simplicity returned nothing, also on the retry/);
  assert.equal(result.harvest.ran, true);
  const rec = recordCalls(calls);
  assert.equal(rec.length, 1, 'the harvest is still recorded');
  assert.match(rec[0].prompt, /--harvest(?!-branch)/);
  assert.ok(!/--review/.test(rec[0].prompt), 'an incomplete review does not move the reviewed head: ' + rec[0].prompt);
});

// --- reasons (PLAN-run-fixes.md, card reasons, test 58 and the expert case) -------------------------

const commandLinesOf = (calls) => calls.flatMap((c) => String(c.prompt).split('\n').filter((l) => /^\d+\. node "\/p\/experts\/experts\.js" /.test(l)));
const LONG = `${Array.from({ length: 200 }, (_, i) => `part${i}`).join(' ')} THE-END`;

test('reasons 58: a long park reason reaches the report whole', async () => {
  assert.ok(LONG.length > 700);
  const { result } = await run(baseArgs([card('1')]), responder({ commitFails: { 1: LONG } }));
  const entry = result.cards.find((c) => c.card === '1');
  assert.equal(entry.status, 'parked');
  assert.ok(entry.reason.includes('THE-END'), `the reason is not cut: ...${entry.reason.slice(-60)}`);
  assert.ok(!entry.reason.includes('\n'), 'one line');
});

test('reasons 58: a held card run again within the plan keeps the whole detail of why it failed', async () => {
  const calls = [];
  const base = responder({ commitFails: { 1: LONG } });
  const args = baseArgs([card('1', { parked: { branch: 'uw/parked/f/1' } })], { resume: { card: '1', rerun: true, avoid: 'needs a decision the plan does not state: a new dependency' } });
  const { result } = await run(args, async (c) => { calls.push(c); return base(c); });
  const entry = result.cards.find((c) => c.card === '1');
  assert.equal(entry.status, 'needs-decision', JSON.stringify(entry).slice(0, 300));
  assert.ok(entry.reason.includes('THE-END'), `...${entry.reason.slice(-80)}`);
  assert.ok(calls.find((c) => c.label === '1:park').prompt.includes('THE-END'), 'the park reason file holds it whole');
});

test('reasons 58: a refused commit that printed text and no JSON keeps all of that text', async () => {
  const base = responder();
  const { result } = await run(baseArgs([card('1')]), async (c) => (c.label === '1:commit' ? steps(`refused ${LONG}`) : base(c)));
  const entry = result.cards.find((c) => c.card === '1');
  assert.equal(entry.status, 'parked');
  assert.ok(entry.reason.includes('THE-END'), `...${entry.reason.slice(-80)}`);
});

test('reasons 58 and the expert case: the stop text goes to the stopped notice through a file, whole, and never on a command line', async () => {
  const hostile = `the same failure $(touch PWNED) and \`touch PWNED\` and $HOME ${LONG}`;
  const calls = [];
  const base = responder({ commitFails: { 1: hostile, 2: hostile } });
  const { result } = await run(baseArgs([card('1'), card('2'), card('3')]), async (c) => { calls.push(c); return base(c); });
  assert.match(result.stopped, /two cards in a row were parked for the same reason/);
  assert.ok(result.stopped.includes('THE-END'), 'the stop text is whole');
  const stop = calls.find((c) => c.label === 'stopped:notify');
  assert.ok(stop, 'the stopped notice is sent');
  assert.match(stop.prompt, /notify [^\n]*--kind stopped[^\n]*--reason-file/);
  assert.ok(stop.prompt.includes('THE-END'), 'the whole stop text is in the file the step writes');
  for (const line of commandLinesOf(calls)) assert.ok(!/PWNED|\$\(|`|\$HOME/.test(line), line.slice(0, 300));
});

// --- one-notice (PLAN-run-fixes.md, card one-notice, test 63) ---------------------------------------

test('one-notice 63: a run with two parked cards, blocked cards and a stop sends one finished notice that names every blocker', async () => {
  const calls = [];
  const base = responder({ commitFails: { p1: 'the same failure', p2: 'the same failure' } });
  const cards = [card('p1'), card('p2'), card('b1', { depends: ['p1'] }), card('b2', { depends: ['p2'] }), card('later')];
  const { result } = await run(baseArgs(cards), async (c) => { calls.push(c); return base(c); });
  assert.ok(result.stopped, 'the run stopped');
  const finished = calls.filter((c) => /notify [^\n]*--kind finished/.test(c.prompt));
  assert.equal(finished.length, 1, 'exactly one step sends the finished notice');
  assert.equal(commandLinesOf(calls).filter((l) => /--kind finished/.test(l)).length, 1, 'exactly one command line');
  const line = commandLinesOf(finished).find((l) => /--kind finished/.test(l));
  assert.match(line, /--reason-file/);
  const text = /<<<CONTENT\n([\s\S]*?)\nCONTENT>>>/.exec(finished[0].prompt)[1];
  for (const name of ['p1', 'p2']) assert.match(text, new RegExp(`parked: [^;]*\\b${name}\\b`), `${name} is named as parked: ${text}`);
  for (const name of ['b1', 'b2']) assert.match(text, new RegExp(`blocked: [^;]*\\b${name}\\b`), `${name} is named as blocked: ${text}`);
  assert.match(text, /stopped/);
});

// --- review of the whole branch (2026-11-13) --------------------------------------------------------

test('a run-state read that fails stops the settle step: no findings card, review or harvest, nothing written, and the result says why', async () => {
  const stuck = { file: 'docs/x.md', line: 2, what: 'stale doc', howItFails: 'misleads', confidence: 'low' };
  for (const [name, answer] of [['ok: false', steps({ ok: false, reason: 'run.json is not JSON' })], ['nothing', null]]) {
    const calls = [];
    const base = responder({ findings: { 1: [stuck] } });
    const { result } = await run(baseArgs([card('1')]), async (c) => { calls.push(c); return /^settle:state(:again)?$/.test(c.label) ? answer : base(c); });
    const labels = labelsOf(calls);
    // 5.2.0: a read that gave no JSON line runs one more time on the build model; the step fails when that one fails too.
    assert.equal(labels.includes('settle:state:again'), name === 'nothing', name);
    assert.deepStrictEqual(waitingLabels(labels), [], `${name}: ${labels.join(' ')}`);
    assert.ok(!labels.includes('settle:findings'), `${name}: the saved findings are not overwritten`);
    assert.equal(recordCalls(calls).length, 0, `${name}: nothing is recorded`);
    assert.equal(result.review.ran, false);
    assert.match(result.review.reason, /the run state could not be read/, name);
    assert.match(result.harvest.reason, /the run state could not be read/, name);
    assert.match(result.stateError, /could not be read/, name);
    assert.match(result.summary, /the run state could not be read/, name);
    assert.equal(result.cards.find((c) => c.card === '1').status, 'committed', 'the card itself is not undone');
  }
});

// ---- PLAN-simplify, card one-resume: a resume repeats no step that is already recorded as done ----

test('resume: a run stopped after the review was recorded and before the harvest makes no lens or expert call on resume, and the harvest runs once', async () => {
  const r = responder({ state: { head: 'h2', reviewedHead: 'h2', harvestedHead: '', harvestBranch: '' } });
  const calls = [];
  await run(baseArgs([card('1', { committed: true })]), async (c) => { calls.push(c); return r(c); });
  assert.equal(calls.filter((c) => LENS_LABEL.test(c.label)).length, 0, 'no lens: ' + labelsOf(calls).join(' '));
  assert.equal(calls.filter((c) => /^[0-9a-z-]+:(recheck|refute)/.test(c.label)).length, 0, 'no experts check');
  assert.equal(labelsOf(calls).filter((l) => l === 'harvest').length, 1);
});

test('resume: a committed card is never rebuilt, and the remaining card makes exactly the calls a fresh run of it makes', async () => {
  const fresh = [];
  const f = responder();
  await run(baseArgs([card('2')]), async (c) => { fresh.push(c); return f(c); });
  const resumed = [];
  const g = responder({ state: { head: 'h3', reviewedHead: '', harvestedHead: '', harvestBranch: '' } });
  await run(baseArgs([card('1', { committed: true }), card('2')]), async (c) => { resumed.push(c); return g(c); });
  const mine = (calls) => labelsOf(calls).filter((l) => l.startsWith('2:'));
  assert.deepStrictEqual(mine(resumed), mine(fresh), 'card 2 makes the calls of a fresh run, no more and no fewer');
  assert.deepStrictEqual(labelsOf(resumed).filter((l) => l.startsWith('1:')), [], 'card 1 is not touched: ' + labelsOf(resumed).filter((l) => l.startsWith('1:')).join(' '));
});

test('resume: a parked 4.8.0 run resumes from its fixture run.json, and the old flags build the same object', async () => {
  const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', '4.8.0', 'run', 'run-harvest-2.json'), 'utf8'));
  const r = responder({ state: { head: fixture.reviewedHead, reviewedHead: fixture.reviewedHead, harvestedHead: fixture.harvestedHead, harvestBranch: fixture.harvestBranch } });
  const calls = [];
  const out = await run(baseArgs([card('1', { committed: true })]), async (c) => { calls.push(c); return r(c); });
  assert.deepStrictEqual(waitingLabels(labelsOf(calls)), [], 'nothing recorded is repeated: ' + labelsOf(calls).join(' '));
  assert.equal(out.result.harvest.ran, false);
  const rules = require(path.join(PLUGIN, 'lib', 'run-rules.js'));
  assert.deepStrictEqual(rules.resumeObject({ flag: { card: '1', reason: 'resumed by the user', accept: false }, held: { name: '1', parked: { branch: 'uw/parked/calc/1' } }, back: { testFiles: [] }, feature: 'calc' }), { card: '1', reason: 'resumed by the user', testFiles: [] });
});

// ---- the run reviews once (owner choice C, 2026-11-14) ----

test('one review: a card makes no recheck, expert, refute or record call; its steps end with the loop step, decisions and the commit', async () => {
  const r = responder();
  const { result } = await run(baseArgs([card('1'), card('2')], { planExperts: ['quality'] }), r);
  const perCard = r.seen.filter((l) => /^[12]:/.test(l));
  for (const l of perCard) assert.ok(!/:(recheck|quality|refute|record|prepare|fix-round|carry)/.test(l), `no per-card experts step: ${l}`);
  assert.deepStrictEqual(perCard.filter((l) => /^1:/.test(l)), ['1:start', '1:write-tests', '1:tests-before', '1:attempt-1', '1:loop-1', '1:decisions', '1:commit', '1:journal']);
  assert.equal(result.counts.committed, 2);
});

test('one review: after the last card the whole branch is reviewed once, experts included, then harvested', async () => {
  const r = responder();
  const { result } = await run(baseArgs([card('1'), card('2')], { planExperts: ['quality'] }), r);
  const seen = r.seen;
  const lenses = ['review:correctness', 'review:simplicity', 'review:surgical-scope', 'review:test-coverage'];
  for (const l of [...lenses, 'review:recheck', 'review:quality']) assert.equal(seen.filter((x) => x === l).length, 1, l);
  assert.ok(seen.indexOf('2:commit') < seen.indexOf('review:prepare') && seen.indexOf('review:prepare') < seen.indexOf('review:recheck'));
  assert.ok(seen.indexOf('review:quality') < seen.indexOf('review:record') && seen.indexOf('review:record') < seen.indexOf('harvest'));
  assert.equal(result.review.range, 'abc1234..HEAD');
  assert.equal(result.expertLanes.length, 1, "one lane, the review's, for the ledger");
  assert.deepStrictEqual(result.expertLanes[0].lane.ran, ['quality']);
});

test('one review: the review is recorded with run.json, and the result, the notice and the report line say reviewed with the open count', async () => {
  const calls = [];
  const base = responder({ reviewFindings: [{ file: 'src/1/y.js', line: 1, what: 'style', howItFails: 'n/a', confidence: 'low' }] });
  const { result } = await run(baseArgs([card('1')]), async (c) => { calls.push(c); return base(c); });
  assert.match(calls.find((c) => c.label === 'settle:record').prompt, /run-state [^\n]*--record --review --open 1/, 'one low finding is open');
  assert.deepStrictEqual(result.reviewed, { head: 'head2', open: 1, ranges: ['abc1234..head1'] });
  assert.equal(result.reviewedText, 'Reviewed by the experts at head2: 1 finding open');
  assert.match(result.summary, /Reviewed by the experts at head2: 1 finding open/);
  const finished = calls.find((c) => c.label === 'finished:notify');
  assert.match(finished.prompt, /Reviewed by the experts at head2: 1 finding open/);
  assert.match(finished.prompt, /--action-file "\.ultimate-workflow\/run\/f\/finished-action\.txt"/);
  assert.equal(written(finished.prompt, 'finished-action.txt'), 'read the report (1 finding open), then merge uw/run/f; before merging: node "/p/experts/experts.js" check --range abc1234..head1');
});

test('one review: a confirmed finding is fixed in the loop, then ONE experts-only check covers the fix, with no second fix round', async () => {
  const r = reviewRun({ reviewFindings: [{ file: 'src/1/x.js', line: 3, what: 'off by one', howItFails: 'n=0', confidence: 'high' }] });
  const { result } = await run(baseArgs([card('1')], { planExperts: ['quality'] }), r);
  const seen = r.labels();
  assert.equal(r.fixCalls().length, 1, 'no second fix round');
  assert.ok(seen.indexOf('review-fix:commit') < seen.indexOf('review-fixups:prepare'), 'the check of the fix comes after it');
  assert.ok(seen.includes('review-fixups:quality'));
  assert.ok(!seen.includes('review-fixups:recheck'), 'the check of the fix asks no recheck');
  assert.ok(!seen.some((l) => /^review-fixups:(correctness|simplicity|surgical-scope|test-coverage)$/.test(l)), 'only the experts');
  assert.equal(result.fixupReview.ran, true);
  assert.equal(result.fixupReview.range, 'head1..HEAD');
  assert.deepStrictEqual(result.reviewed, { head: 'head2', open: 0, ranges: ['abc1234..head2'] }, 'the one finding was fixed in the loop; one range covers the whole branch');
  assert.ok(seen.indexOf('review-fixups:record') < seen.indexOf('review-final:prepare') && seen.indexOf('review-final:prepare') < seen.indexOf('review-final:record'), 'then one record of the whole branch');
  assert.deepStrictEqual(result.expertLanes.map((l) => l.card), ['review', 'review-fixups']);
});

test('one review: an expert that returns nothing is asked once more; after two nothings the run says NOT REVIEWED and never says to merge', async () => {
  const once = responder();
  let n = 0;
  const calls1 = [];
  const a = await run(baseArgs([card('1')], { planExperts: ['quality'] }), async (c) => { calls1.push(c); return c.label === 'review:quality' && n++ === 0 ? null : once(c); });
  assert.ok(labelsOf(calls1).includes('review:quality:retry'));
  assert.equal(a.result.reviewedText, 'Reviewed by the experts at head2: 0 findings open');
  const twice = responder();
  const calls2 = [];
  const b = await run(baseArgs([card('1')], { planExperts: ['quality'] }), async (c) => { calls2.push(c); return c.label.startsWith('review:quality') ? null : twice(c); });
  assert.equal(b.result.reviewed, null);
  assert.match(b.result.reviewedText, /^NOT REVIEWED: quality returned nothing, also on the retry/);
  assert.equal(recordCalls(calls2).filter((c) => /--review/.test(c.prompt)).length, 0, 'an incomplete review does not move the reviewed head');
  const finished = calls2.find((c) => c.label === 'finished:notify');
  assert.match(written(finished.prompt, 'finished-action.txt'), /^do not merge yet: NOT REVIEWED/);
  assert.doesNotMatch(finished.prompt, /then merge uw\/run/);
});

test('one review: a parked card means NOT REVIEWED with its reason and the card as the action; a settling resume runs the review then', async () => {
  const calls = [];
  const base = responder({ red: ['1'] });
  const { result } = await run(baseArgs([card('1'), card('2')]), async (c) => { calls.push(c); return base(c); });
  assert.equal(result.review.ran, false);
  assert.match(result.reviewedText, /^NOT REVIEWED: waiting for 1/);
  assert.equal(written(calls.find((c) => c.label === 'finished:notify').prompt, 'finished-action.txt'), 'settle 1: the report lists the command for each', 'a held card is the action; no merge advice');
  const b2 = responder();
  const out = await run(baseArgs([card('1', { committed: true }), card('2', { committed: true })]), b2);
  assert.equal(out.result.reviewed.head, 'head2');
  assert.ok(b2.seen.includes('review:correctness'), 'the review runs on the resume that settles the cards');
});

test('one review: a review already recorded for this head is not run again, and its recorded line is shown', async () => {
  const base = responder({ state: { head: 'h2', reviewedHead: 'h2', harvestedHead: 'h2', harvestBranch: 'uw/harvest/f', reviewed: { head: 'h2', at: 'x', open: 2 } } });
  const { result } = await run(baseArgs([card('1', { committed: true })]), base);
  assert.equal(result.review.ran, false);
  assert.deepStrictEqual(result.reviewed, { head: 'h2', open: 2 });
  assert.equal(result.reviewedText, 'Reviewed by the experts at h2: 2 findings open');
});

test('one review: a finding the verifier returned no verdict for counts as open, and a review that could not be recorded is NOT REVIEWED', async () => {
  const high = { file: 'src/9/z.js', line: 1, what: 'unchecked', howItFails: 'x', confidence: 'low' };
  const base = responder({ reviewFindings: [high] });
  const a = await run(baseArgs([card('1')]), async (c) => (c.label.startsWith('review:refute') ? null : base(c)));
  assert.equal(a.result.reviewed.open, 1, 'one finding, not ruled on, is open');
  assert.equal(a.result.review.unverified.length, 1);
  const base2 = responder();
  const b = await run(baseArgs([card('1')]), async (c) => (c.label === 'review:record' ? steps('no JSON here') : base2(c)));
  assert.equal(b.result.reviewed, null);
  assert.match(b.result.reviewedText, /^NOT REVIEWED: the review was not recorded as evidence/);
});

// --- PLAN-needs-driven-flow.md, card 4 (G8, N5): the review and its corrections come before the one full suite --------------
//
// Contract of the run script under test: a confirmed finding of high or medium confidence in a file of the run is fixed by one
// `uw-implementer` agent labelled `review-fix:<n>` (n from 1) whose prompt holds the finding's text; its result is judged by
// the step `review-fix:loop-<n>`. No card is added. After the fixes, the changed-only experts check runs as `review-fixups:*`
// (the same function as before). The full suite runs after it, as `full-suite*:run`, and a failing one is fixed by an agent
// labelled `full-suite:fix-<n>` whose prompt holds "fails in the full run" and the failing test, judged by `full-suite:loop-<n>`.

const isFixAgent = (c) => c.agentType === 'uw-implementer' && /^(review-fix:\d+|full-suite[^:]*:fix-\d+)$/.test(c.label);
const FIXED = (files = ['src/1/x.js']) => ({ green: true, filesChanged: files, summary: 'fixed', tokens: 1 });

/** The healthy responder, a fix agent that returns `fix(call)`, and the calls seen in order. */
function reviewRun(o = {}) {
  const base = responder(o);
  const calls = [];
  const fn = async (c) => {
    calls.push(c);
    if (isFixAgent(c)) return base.fixed(o.fix ? o.fix(c) : FIXED());
    if (o.on) {
      const own = await o.on(c);
      if (own !== undefined) return own;
    }
    return base(c);
  };
  fn.calls = calls;
  fn.labels = () => calls.map((c) => c.label);
  fn.fixCalls = () => calls.filter(isFixAgent);
  return fn;
}
const at = (labels, re) => labels.findIndex((l) => re.test(l));
const fullRuns = (labels) => labels.filter((l) => /^full-suite[^:]*:run$/.test(l));

test('run.js runs the review before the full suite', async () => {
  const r = reviewRun();
  await run(baseArgs([card('1')]), r);
  const labels = r.labels();
  assert.ok(at(labels, /^review:correctness$/) !== -1, 'the review ran');
  assert.ok(at(labels, /^full-suite[^:]*:run$/) !== -1, 'the full suite ran');
  assert.ok(at(labels, /^review:correctness$/) < at(labels, /^full-suite[^:]*:run$/), `the review comes first: ${labels.join(' ')}`);
  assert.ok(at(labels, /^review:record$/) < at(labels, /^full-suite[^:]*:run$/), 'the review is recorded for the commit gate before the full suite');
});

test('run.js fixes confirmed findings in the same loop and creates no fix-up card', async () => {
  const f = { file: 'src/1/x.js', line: 3, what: 'off by one', howItFails: 'n=0', confidence: 'high' };
  const r = reviewRun({ reviewFindings: [f] });
  const { result } = await run(baseArgs([card('1')]), r);
  assert.strictEqual(r.fixCalls().length, 1, 'one fix agent for one confirmed finding');
  assert.match(r.fixCalls()[0].prompt, /off by one/);
  assert.ok(at(r.labels(), /^review-fix:loop-1$/) > at(r.labels(), /^review:refute/), 'the fix is judged by the loop command, after the verify pass');
  // No new card: nothing asked card-add, no label of a fix-up card, the cards of the result are the cards of the plan.
  assert.ok(!r.calls.some((c) => /card-add/.test(c.prompt)), 'no step added a card');
  assert.ok(!r.labels().some((l) => /^fixup/.test(l)), r.labels().join(' '));
  assert.deepStrictEqual(result.cards.map((c) => c.card), ['1']);
  assert.ok(!result.fixupCard, 'no fix-up card in the result');
  assert.deepStrictEqual(result.review.fixed.map((x) => [x.file, x.line, x.what]), [['src/1/x.js', 3, 'off by one']]);
});

test('run.js numbers the rounds of each review fix from 1: the third finding is not in round 3', async () => {
  const f = (n, what) => ({ file: `src/1/f${n}.js`, line: n, what, howItFails: 'x', confidence: 'high' });
  const r = reviewRun({ reviewFindings: [f(1, 'first flaw'), f(2, 'second flaw'), f(3, 'third flaw')] });
  await run(baseArgs([card('1')]), r);
  const steps = r.calls.filter((c) => /^review-fix:loop-\d+$/.test(c.label));
  assert.strictEqual(steps.length, 3, r.labels().join(' '));
  for (const c of steps) assert.match(c.prompt, /--round 1 /, `the first attempt of a finding is round 1: ${c.prompt}`);
  const cards = steps.map((c) => /--card (\S+)/.exec(c.prompt)[1]);
  assert.strictEqual(new Set(cards).size, 3, `each finding has a loop of its own: ${cards}`);
});

test('run.js runs no second fix round and does not fix a fixed finding twice', async () => {
  const a = { file: 'src/1/x.js', line: 3, what: 'off by one', howItFails: 'n=0', confidence: 'high' };
  const b = { file: 'src/1/y.js', line: 4, what: 'unchecked null', howItFails: 'x=null', confidence: 'medium' };
  // The experts check of the fixes sees the first finding again: it is open in the report, and not fixed again.
  const r = reviewRun({ reviewFindings: [a, b], planExperts: ['quality'] });
  const { result } = await run(baseArgs([card('1')], { planExperts: ['quality'] }), r);
  const fixes = r.fixCalls();
  assert.strictEqual(fixes.length, 2, 'exactly one fix agent for each of the two confirmed findings');
  assert.strictEqual(fixes.filter((c) => /off by one/.test(c.prompt)).length, 1);
  assert.strictEqual(fixes.filter((c) => /unchecked null/.test(c.prompt)).length, 1);
  const labels = r.labels();
  assert.strictEqual(labels.filter((l) => l === 'review:correctness').length, 1, 'the review is not run a second time');
  const check = at(labels, /^review-fixups:prepare$/);
  assert.ok(check > -1, 'the changed-only experts check of the fixes ran');
  assert.ok(!r.calls.slice(check).some(isFixAgent), 'no fix agent after the check of the fixes: one fix round');
  assert.deepStrictEqual(result.reviewed && result.reviewed.open, 0);
});

test('run.js runs the full suite once after the changed-only experts check', async () => {
  const f = { file: 'src/1/x.js', line: 3, what: 'off by one', howItFails: 'n=0', confidence: 'high' };
  const r = reviewRun({ reviewFindings: [f] });
  const { result } = await run(baseArgs([card('1')], { planExperts: ['quality'] }), r);
  const labels = r.labels();
  assert.deepStrictEqual(fullRuns(labels), ['full-suite:run'], 'one full run on the green path');
  assert.ok(at(labels, /^review-fixups:quality$/) > -1 && at(labels, /^review-fixups:quality$/) < at(labels, /^full-suite:run$/), 'after the experts-only check of the fixes');
  assert.ok(!r.calls.some((c) => /^review-fixups:(correctness|simplicity|surgical-scope|test-coverage)$/.test(c.label)), 'the check is changed-only: no lenses');
  assert.deepStrictEqual(result.fullSuite.runs.map((x) => x.at), ['full-suite']);
  assert.strictEqual(result.fullSuite.runs[0].passed, true);
  assert.ok(at(labels, /^review-fixups:record$/) > -1, 'the review of the fixes is recorded');
});

// Both rows: the first full run fails, an agent fixes it in the loop (no card), then the suite runs again.
for (const row of [
  { name: 'a fix that changes code', files: ['src/1/x.js'], checkAgain: true },
  // Rule 25: a review of the fix of the full run checks it, also when it changed only a test.
  { name: 'a fix that changes only a test', files: ['test/1.test.js'], checkAgain: true },
]) {
  test(`a full-suite failure goes to the same loop; ${row.name} runs the changed-only experts check again`, async () => {
    // The responder calls fullRun for both the ':run' and the ':proof' step of one label, so a call counter is used up
    // twice by the first full run and the proof then reads a pass. The label decides instead: the first full run
    // ('full-suite') fails in both steps, and the run after the fix ('full-suite-2') passes in both.
    const r = reviewRun({
      fullRun: (who) => (who === 'full-suite' ? { passed: false, failures: ['t > broken'], output: 'not ok t > broken', summary: 'failed' } : { passed: true, failures: [], summary: 'full run passed' }),
      fix: () => FIXED(row.files),
    });
    const { result } = await run(baseArgs([card('1')], { planExperts: ['quality'] }), r);
    const labels = r.labels();
    const fixes = r.fixCalls();
    assert.strictEqual(fixes.length, 1, 'one fix agent for the failing run');
    assert.match(fixes[0].prompt, /fails in the full run/);
    assert.match(fixes[0].prompt, /t > broken/);
    assert.ok(!r.calls.some((c) => /card-add/.test(c.prompt)) && !labels.some((l) => /^full-suite[^:]*:(setup|write-tests)$/.test(l)), 'no card for the failing run');
    assert.strictEqual(fullRuns(labels).length, 3, `the failing run, its rerun, and the run after the fix: ${labels.join(' ')}`);
    const firstFull = at(labels, /^full-suite[^:]*:run$/);
    const checks = labels.slice(firstFull).filter((l) => /^review-fixups:prepare$/.test(l));
    assert.strictEqual(checks.length, row.checkAgain ? 1 : 0, `${row.name}: ${labels.slice(firstFull).join(' ')}`);
    assert.strictEqual(result.fullSuite.runs.length, 3);
    assert.strictEqual(result.fullSuite.runs[2].passed, true);
  });
}

test('a confirmed security-class finding is fixed in the loop and listed at the top of the report', async () => {
  const sec = { file: 'src/1/x.js', line: 7, what: 'the token is compared with ==', howItFails: 'timing', confidence: 'high' };
  const r = reviewRun({
    on: (c) => (c.label === 'review:security' ? { lensVerdict: 'ok', findings: [sec] } : c.label === 'review:refute' ? { verdicts: [0, 1, 2, 3].map((index) => ({ index, verdict: 'confirmed', reason: 'yes' })) } : undefined),
  });
  const { result } = await run(baseArgs([card('1', { experts: ['quality', 'security'] })], { available: TWO_EXPERTS, planExperts: ['quality', 'security'] }), r);
  assert.strictEqual(result.review.findings.length, 1, JSON.stringify(result.review.findings));
  assert.strictEqual(r.fixCalls().length, 1);
  assert.match(r.fixCalls()[0].prompt, /compared with ==/);
  assert.ok(Array.isArray(result.securityFindings), `the result lists the security findings: ${Object.keys(result)}`);
  assert.deepStrictEqual(result.securityFindings.map((x) => [x.file, x.line, x.what, x.fixed]), [['src/1/x.js', 7, 'the token is compared with ==', true]]);
});

test('a security-class fix that changes security settings is a decision, and the finding stays open', async () => {
  const sec = { file: 'src/1/x.js', line: 7, what: 'the token is compared with ==', howItFails: 'timing', confidence: 'high' };
  const r = reviewRun({
    on: (c) => (c.label === 'review:security' ? { lensVerdict: 'ok', findings: [sec] } : c.label === 'review:refute' ? { verdicts: [0, 1, 2, 3].map((index) => ({ index, verdict: 'confirmed', reason: 'yes' })) } : undefined),
    fix: () => ({ green: true, filesChanged: ['src/1/x.js', 'config/permissions.json'], decisions: [{ what: 'changed the permission settings in config/permissions.json', major: true }], summary: 'fixed', tokens: 1 }),
  });
  const { result } = await run(baseArgs([card('1', { experts: ['quality', 'security'] })], { available: TWO_EXPERTS, planExperts: ['quality', 'security'] }), r);
  assert.deepStrictEqual(result.review.fixed, [], 'a fix that needs a decision is not counted as fixed');
  assert.ok(Array.isArray(result.review.decisions), `the review lists the decisions: ${JSON.stringify(Object.keys(result.review))}`);
  assert.strictEqual(result.review.decisions.length, 1, JSON.stringify(result.review));
  assert.match(result.review.decisions[0].what, /permission settings/);
  assert.strictEqual(result.reviewed.open, 1, 'the finding is open');
});

// --- PLAN-run-faults.md, card 4: a review-finding fix that does not resolve is not reverted, and its edits are not committed ------

const RED = (files) => ({ green: false, filesChanged: files, failureOutput: 'still failing', summary: 'red', tokens: 1 });

test('a review-finding fix that stays red is not reverted, and its edits are named and not committed', async () => {
  const r = reviewRun({ reviewFindings: [finding('src/1/x.js')], fix: () => RED(['src/1/x.js', 'src/1/new.js']) });
  const { result } = await run(baseArgs([card('1')]), r);
  assert.strictEqual(result.review.fixed.length, 0);
  assert.ok(!r.labels().some((l) => /revert/.test(l)), r.labels().join(' '));
  assert.deepStrictEqual(result.uncommittedEdits, ['src/1/x.js', 'src/1/new.js']);
  assert.match(result.stopped, /src\/1\/x\.js, src\/1\/new\.js/);
  assert.ok(!r.labels().includes('review-fix:commit'), 'nothing was fixed, so nothing is committed');
});

test('a review-finding fix that resolves is committed and leaves nothing uncommitted', async () => {
  const r = reviewRun({ reviewFindings: [finding('src/1/x.js')] });
  const { result } = await run(baseArgs([card('1')]), r);
  assert.strictEqual(result.uncommittedEdits, undefined);
  assert.ok(r.labels().includes('review-fix:commit'));
});

test('no usable answer about the tree after a fix: nothing is committed, and the run stops', async () => {
  const r = reviewRun({
    reviewFindings: [finding('src/1/x.js')],
    on: (c) => (c.label === 'review-fix:tree-after' ? steps({ ok: false, reason: 'git failed' }) : undefined),
  });
  const { result } = await run(baseArgs([card('1')]), r);
  assert.ok(!r.labels().includes('review-fix:commit'), r.labels().join(' '));
  assert.deepStrictEqual(result.review.fixed, []);
  assert.match(String(result.stopped), /changed could not be read/);
});

// --- PLAN-needs-driven-flow.md, fixup-5: confirmed review findings ------------------------------------------------------------

const failsOnce = (output) => (who) => (who === 'full-suite' ? { passed: false, failures: ['t > broken'], output, summary: 'failed' } : { passed: true, failures: [], summary: 'full run passed' });

test('a full-suite fix committed after a review that fixed nothing is recorded in the whole-branch review record', async () => {
  const r = reviewRun({ fullRun: failsOnce('not ok t > broken'), fix: () => FIXED(['src/1/x.js']) });
  const { result } = await run(baseArgs([card('1')]), r);
  assert.strictEqual(r.fixCalls().length, 1, 'only the full-suite fix ran');
  assert.ok(r.labels().includes('full-suite:commit'), r.labels().join(' '));
  assert.ok(r.labels().includes('review-final:record'), `the committed fix is in a whole-branch record: ${r.labels().join(' ')}`);
  assert.ok(result.reviewed && result.reviewed.ranges.length === 1, JSON.stringify(result.reviewed));
});

test('a cut of the full-suite failure output sent to the fix agent is stated, with the count of dropped characters', async () => {
  const long = `${'x'.repeat(3000)}${'y'.repeat(1000)}${'z'.repeat(3000)}`;
  const r = reviewRun({ fullRun: failsOnce(long), fix: () => FIXED(['src/1/x.js']) });
  await run(baseArgs([card('1')]), r);
  const prompt = r.fixCalls()[0].prompt;
  assert.ok(!prompt.includes('y'.repeat(50)), 'the middle past 6000 characters is not sent');
  assert.ok(prompt.includes('x'.repeat(3000)) && prompt.includes('z'.repeat(3000)), 'the start and the end are sent');
  assert.match(prompt, /\(cut: 1000 characters were dropped from the middle/);
});
