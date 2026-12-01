'use strict';

// PLAN-lighter-flow.md, card verify-hand: the work by hand through the real commit check, for the need N7.
//
// What is real: a temporary repository, the tests phase script, the steps of the experts check as commands/experts.md and
// commands/review.md name them (prepare, the review phase script, record), the hook (hooks/gate.js as a child process,
// lib/hand-harness.js, with its checks of the exit code and the commit stamp) and git. A fake answers only for a model
// role: the drafter and critics of the tests, and the reviewers of the change.

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const h = require('./lib/run-harness.js');
const { handCommit } = require('./lib/hand-harness.js');

const { rowOf } = require(path.join(h.PLUGIN, 'lib', 'holds.js'));
const stateLib = require(path.join(h.PLUGIN, 'hooks', 'lib', 'state.js'));

const source = (value) => `module.exports = ${value};\n`;
const BASE_TEST = "require('node:test')('base', () => {});\n";
const said = (r) => `${r.stdout}${r.stderr}`;
const succeeds = (world, args) => {
  const r = world.cli(args);
  assert.strictEqual(r.status, 0, `${args.join(' ')}: ${said(r)}`);
  return r;
};

const SECTION = '## Tests\n\n### a: the value\n\n- a gives two\n  proves: G1';
const LIGHT = '---\nphase: plan\nplan_confirmed: false\ntests_confirmed: false\nexperts: [security]\ntier: light\ntest_command: node --test\ntest_related_command: node --test {tests}\n---\n\n# Plan: f\n\n## Goal\n\n- G1. The value is two.\n\n## Cards\n\n- a: the value\n  paths: src/a.js, test/a.test.js\n';

/** A staged phase script, run with fake model roles; its result, written as the output file of the Workflow tool. */
async function runPhase(world, phase, args, models, extra = []) {
  world.main.write(`.ultimate-workflow/run/${phase}.args.json`, JSON.stringify(args));
  const staged = succeeds(world, ['script', '--phase', phase, '--args-file', `.ultimate-workflow/run/${phase}.args.json`, ...extra]);
  const done = await world.run({ scriptPath: staged.json.scriptPath }, models);
  assert.strictEqual(done.result.ok, true, JSON.stringify(done.result));
  const output = `.ultimate-workflow/run/${phase}.result.json`;
  world.main.write(output, JSON.stringify({ result: done.result }));
  return { ...done, output };
}

/** Light work: no confirmation of the plan by the user. The tests phase drafts its tests, and code confirms them. */
async function lightWork() {
  const world = h.createWorld({ files: { 'src/a.js': source(1), 'test/base.test.js': BASE_TEST } });
  world.main.write(world.planFile, LIGHT);
  const tests = await runPhase(world, 'tests', { plan: world.planFile, experts: [] }, (agent) => {
    if (agent.label === 'draft') return { testsMarkdown: SECTION, testCommand: 'node --test', expectedTestNames: [], decisionGaps: [] };
    if (agent.call.schema.required.includes('angleVerdict')) return { angleVerdict: 'read', gaps: [] };
    return undefined;
  });
  succeeds(world, ['present', '--result', tests.output, '--field', 'testsMarkdown', '--out', world.planFile, '--append']);
  succeeds(world, ['code-confirm', '--plan', world.planFile, '--result', tests.output]);
  const front = stateLib.parseFrontMatter(world.main.read(world.planFile)).data;
  assert.deepStrictEqual([front.plan_confirmed, front.tests_confirmed], [false, true]);
  world.main.commit('the plan');
  return world;
}

/**
 * The experts check of the uncommitted changes: prepare with --delta, the plan's experts, the review script with experts
 * only, and record from its output file; nothing when prepare says the changes are reviewed already (upToDate). `findings` are
 * what the fake security reviewer reports.
 */
async function expertsCheck(world, findings = []) {
  const prepared = world.sh(`node "${h.fwd(h.CLI)}" prepare --range working --delta --plan ${world.planFile} > .ultimate-workflow/run/prepare.json`);
  assert.strictEqual(prepared.status, 0, said(prepared));
  // A review of these exact changes is on record: commands/experts.md skips the workflow and the record, and runs check.
  const answer = JSON.parse(world.main.read('.ultimate-workflow/run/prepare.json'));
  if (answer.upToDate) return answer;
  const experts = succeeds(world, ['read', '--plan', world.planFile]).json.effective.experts;
  const review = await runPhase(world, 'review', { range: 'working', experts, plan: world.planFile, expertsOnly: true }, (agent) => {
    const required = agent.call.schema.required;
    if (required.includes('lensVerdict')) return { lensVerdict: 'read', diffMarker: JSON.parse(world.main.read('.ultimate-workflow/run/prepare.json')).marker, findings: /(^|:)security$/.test(agent.label) ? findings : [] };
    if (required.includes('verdicts')) return { verdicts: [...agent.prompt.matchAll(/^\s*"index": (\d+),?$/gm)].map((m) => ({ index: Number(m[1]), verdict: 'confirmed', reason: 'the failure is reachable' })) };
    if (required.includes('experts')) return { experts: [] };
    return undefined;
  }, ['--merge', '.ultimate-workflow/run/prepare.json']);
  assert.ok(review.labels().some((l) => /(^|:)security$/.test(l)), `no reviewer ran: ${review.labels().join(' ')}`);
  return succeeds(world, ['record', '--stage', 'review', '--plan', world.planFile, '--result', review.output]).json;
}

const finding = (what, confidence, severity) => ({ file: 'src/a.js', line: 1, what, howItFails: 'it gives the wrong value', confidence, severity });

function refused(world, ...patterns) {
  const head = world.main.head();
  const r = handCommit(world);
  assert.strictEqual(r.allow, false, r.text);
  assert.strictEqual(world.main.head(), head, 'nothing is committed');
  for (const p of patterns) assert.match(r.text, p);
  return r;
}

function allowed(world) {
  const head = world.main.head();
  const value = world.main.read('src/a.js');
  const r = handCommit(world);
  assert.strictEqual(r.allow, true, r.text);
  assert.notStrictEqual(r.commit, head, 'git made the commit');
  assert.strictEqual(world.main.show(r.commit, 'src/a.js'), value);
  return r;
}

test('rule 28: N7 light work with no test result commits after the expert review, with warnings', async () => {
  const world = await lightWork();
  world.main.write('src/a.js', source(2));
  refused(world, /Gate G6/);
  const recorded = await expertsCheck(world, [finding('MARK-minor-finding the name is unclear', 'high', 'low')]);
  assert.deepStrictEqual(recorded.open, []);
  assert.ok(!world.main.exists('.ultimate-workflow/verify.json') && !world.main.exists('.ultimate-workflow/verify-related.json'), 'no test result is on record');
  const r = allowed(world);
  const lines = r.text.split('\n');
  const one = (...parts) => assert.strictEqual(lines.filter((l) => parts.every((p) => l.includes(p))).length, 1, `not one warning with ${parts.join(' and ')}:\n${r.text}`);
  one(rowOf(1).user, 'tier: light');
  one(`Commit check warning, ${rowOf(28).user}: no full test run is on record`);
  one('Review finding that does not block', 'MARK-minor-finding');
});

test('rule 29: N7 a change after the review blocks the commit until a new review', async () => {
  const world = await lightWork();
  world.main.write('src/a.js', source(2));
  await expertsCheck(world);
  world.main.write('src/a.js', source(3));
  refused(world, /Gate G6/, /have not been re-checked against these changes/);
  await expertsCheck(world);
  allowed(world);
});

test('rule 30: N7 a high and high finding blocks until the repaired change is reviewed', async () => {
  const world = await lightWork();
  world.main.write('src/a.js', source("'wrong'"));
  const blocking = finding('MARK-blocking-finding the value is text', 'high', 'high');
  const first = await expertsCheck(world, [blocking]);
  assert.strictEqual(first.open.length, 1, JSON.stringify(first.open));
  refused(world, /1 blocking finding/, /MARK-blocking-finding/);
  // The same change, checked again, runs no review (it is on record) and is still blocked.
  assert.strictEqual((await expertsCheck(world, [blocking])).upToDate, true);
  refused(world, /1 blocking finding/);
  // The repair alone is not enough: the repaired change has to be reviewed.
  world.main.write('src/a.js', source(2));
  refused(world, /have not been re-checked against these changes/);
  const repaired = await expertsCheck(world);
  assert.deepStrictEqual(repaired.open, []);
  const r = allowed(world);
  assert.doesNotMatch(r.text, /MARK-blocking-finding/);
});
