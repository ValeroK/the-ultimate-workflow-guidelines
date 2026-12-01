'use strict';

// Batch 2, plan-readers: a plan reader starts only when it has something to read, and the choice of experts is part
// of the synthesis answer, not a step of its own.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { loadWorkflow } = require('../security-expert/lib/run-workflow.js');

const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const EXPERTS = path.join(PLUGIN, 'experts', 'experts.js');
const { list } = require(EXPERTS);
const tmpDirs = require('./lib/tmp-dirs.js');
const plan = loadWorkflow(path.join(PLUGIN, 'phases', 'plan.js'));

const SLICE = { slice: 's', patterns: [], reusable: [], constraints: [], notCovered: 'n' };
const PLAN_MD = '---\nplan_confirmed: false\n---\n# Plan\n\nBody of the plan.\n';
const AVAILABLE = list(PLUGIN).experts.map(({ always, ...e }) => e);
const responder = (synth = {}) => (call) => {
  if (call.label === 'synthesise') return { planMarkdown: PLAN_MD, openQuestions: [], deviations: [], ...synth };
  if (call.label.startsWith('plan:')) return { summary: 'Needs a check.', constraints: [], risks: [], questions: [] };
  return SLICE;
};
const labels = (calls) => calls.map((c) => c.label);

test('plan readers: with no memory.md or memory/ folder, no memory reader starts', async () => {
  const none = { docs: [], readme: false, memory: false };
  const { calls } = await plan({ feature: 'x', available: [], projectFiles: none }, responder());
  assert.ok(!labels(calls).includes('memory'), labels(calls).join(','));
  assert.ok(!labels(calls).includes('project-docs'), 'and no docs reader when there is no doc');
  assert.ok(labels(calls).includes('code'));

  const some = { docs: ['CLAUDE.md'], readme: true, memory: true };
  const again = await plan({ feature: 'x', available: [], projectFiles: some }, responder());
  assert.ok(labels(again.calls).includes('memory'));
  const docs = again.calls.find((c) => c.label === 'project-docs');
  assert.match(docs.prompt, /CLAUDE\.md/);
  assert.doesNotMatch(docs.prompt, /PRD\.md/, 'only the documents that exist are named');
});

test('plan readers: a README and no other doc is read by the code reader, with no docs reader', async () => {
  const { calls } = await plan({ feature: 'x', available: [], projectFiles: { docs: [], readme: true, memory: false } }, responder());
  assert.ok(!labels(calls).includes('project-docs'));
  assert.match(calls.find((c) => c.label === 'code').prompt, /README/);
});

test('plan readers: a direct call with no file list keeps every reader', async () => {
  const { calls } = await plan({ feature: 'x', available: [] }, responder());
  for (const l of ['code', 'project-docs', 'memory']) assert.ok(labels(calls).includes(l), l);
});

test('plan readers: script --phase plan embeds which project files exist', () => {
  const dir = tmpDirs.make('uw-readers-');
  const embedded = () => {
    const r = spawnSync(process.execPath, [EXPERTS, 'script', '--phase', 'plan'], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(/^const EMBEDDED_ARGS = (.*)$/m.exec(fs.readFileSync(JSON.parse(r.stdout).scriptPath, 'utf8'))[1]).projectFiles;
  };
  assert.deepStrictEqual(embedded(), { docs: [], readme: false, memory: false });
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# a\n');
  fs.writeFileSync(path.join(dir, 'README.md'), '# r\n');
  fs.mkdirSync(path.join(dir, 'memory'));
  fs.writeFileSync(path.join(dir, 'memory', 'a.md'), '# a\n');
  assert.deepStrictEqual(embedded(), { docs: ['AGENTS.md'], readme: true, memory: true });
});

test('plan experts: the synthesis answer names them, no select agent starts, and the lane records them as the select step did', async () => {
  const args = { feature: 'add an orders route', available: AVAILABLE, expertsDir: '/plugin/experts', skills: {} };
  const synth = { experts: [{ name: 'security', why: 'it touches input' }] };
  const { result, calls } = await plan(args, responder(synth));
  assert.ok(!labels(calls).includes('select-experts'), 'no separate select agent');
  assert.ok(labels(calls).includes('plan:security'), 'the named expert is consulted');
  assert.deepStrictEqual(result.expertLane.selected, ['security']);
  assert.deepStrictEqual(result.expertLane.reasons, synth.experts);
  assert.deepStrictEqual(result.expertLane.ran, ['security']);

  const synthesis = calls.find((c) => c.label === 'synthesise');
  for (const e of AVAILABLE) assert.ok(synthesis.prompt.includes(`- ${e.name}: ${e.description}`), `${e.name} is offered with its Applies when text`);
  assert.match(synthesis.prompt, /Applies when/);
  assert.ok(synthesis.schema.required.includes('experts'));
});

test('plan experts: a name the synthesis made up is ignored, and an already selected expert stays (add-only)', async () => {
  const args = { feature: 'x', available: AVAILABLE, experts: ['quality'], expertsDir: '/plugin/experts', skills: {} };
  const { result } = await plan(args, responder({ experts: [{ name: 'nobody', why: 'x' }] }));
  assert.deepStrictEqual(result.expertLane.selected, ['quality']);
  assert.deepStrictEqual(result.expertLane.ignoredUnknown, ['nobody']);
});

test('plan experts: with the lane skipped, the synthesis is not asked for experts', async () => {
  const { result, calls } = await plan({ feature: 'x' }, responder());
  assert.match(result.expertLane.skipped, /args\.available/);
  const synthesis = calls.find((c) => c.label === 'synthesise');
  assert.ok(!synthesis.schema.required.includes('experts'));
  assert.doesNotMatch(synthesis.prompt, /Available experts/);
});

test('plan experts: a synthesis answer with no experts field selects nobody and breaks nothing', async () => {
  const args = { feature: 'x', available: AVAILABLE, experts: ['quality'], expertsDir: '/plugin/experts', skills: {} };
  const { result, calls } = await plan(args, responder());
  assert.deepStrictEqual(result.expertLane.selected, ['quality']);
  assert.ok(!labels(calls).includes('select-experts'));
});
