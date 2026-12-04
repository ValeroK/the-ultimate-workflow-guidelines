'use strict';

// The shared world of holds-loop.test.js (rule 11 and rule 5) and holds-loop-cards.test.js (rules 10, 12, 13 and 22):
// the real loop-step, the code rounds and the run with fake commands. Split so the two files run side by side.

const assert = require('node:assert');
const path = require('node:path');
const h = require('./run-harness.js');
const { loadWorkflow } = require('../../security-expert/lib/run-workflow.js');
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
 * A code round that tried something changes a file of its card, as a real attempt does: rule 11 stops at once on a red
 * round that leaves the tree as the round before left it. The file stays red (its test wants 2).
 */
let touches = 0;
const touch = (world, name) => {
  touches += 1;
  world.main.write(`src/${name}.js`, `${source(1)}// round ${touches}\n`);
};
/**
 * One real `loop-step` command. `ran` is what the runner of a real failed verify.js run prints just before it: a list of
 * failing test names, or a text. With no `ran` there is no such run. `copied` is what the agent reports, as the phase
 * script sends it.
 */
function step(world, { card: name = 'a', round, kind = 'task', status = 'red', ran, copied, unchanged = false }) {
  if (!unchanged) touch(world, name);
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
function rounds(runs, { kind = 'task', unchanged = false } = {}) {
  const world = plainWorld();
  return runs.map((ran, i) => answerOf(step(world, { round: i + 1, kind, ran: ran === null ? undefined : ran, unchanged })));
}
// The failing tests of two different failed runs.
const A = ['the sum of two numbers'];
const B = ['the name of the page'];
/** A code round that fails as `ran` says (null: it makes no run), and reports a text of its own. */
function fails(agent, ran, summary = 'red', { unchanged = false, ...extra } = {}) {
  if (!unchanged) touch(agent.world, agent.who);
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

module.exports = {
  h, rowOf, source, testOf, BASE_TEST, FRONT, FILES, card, work, worldOf, said, entryOf, promptOf, reviewPrompts, finishedReport, subjects, red,
  plainWorld, step, answerOf, rounds, A, B, fails, analysis, ANALYSED, ROOT_STEP,
  PASSES, PASSING_ID, OTHER_ID, wrote, A_CARD, codeA, stepsOf, commandLines, withNotes, fakeRun,
};
