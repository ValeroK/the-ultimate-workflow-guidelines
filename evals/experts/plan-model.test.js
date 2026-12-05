'use strict';

// PLAN-host-practice-four-changes.md, card v1 (G1, G2, N1): every agent call of every phase keeps the model option
// it passes today, and the model it ends up on (the option, else the agent file's own `model:`) is an explicit table.
//
// PINNED is the model option of each call, recorded by running the phases of commit 4cd0f3d (the code before card 1)
// with the arguments below. It is not typed from the plan. Each row is [phase, label, default, inherit, opus]:
// the arguments are none, then readerModel, implementerModel and runnerModel all 'inherit', then all 'opus'.
// ABSENT means the run makes no such call with those arguments.
// The plan phases ('plan', 'plan-repair') run on a fake that makes the first plan fail its check, once, for 'plan-repair'.
// The run phase is the real staged script of run-start in a temporary repository (one card, one command step whose
// copied-back line has no JSON, so the ':again' retry happens), with the models from ULTIMATE_WORKFLOW_BUILD_MODEL and
// ULTIMATE_WORKFLOW_RUNNER_MODEL. Only the model roles are fakes.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { loadWorkflow } = require('../security-expert/lib/run-workflow.js');
const h = require('./lib/run-harness.js');

const PLUGIN = h.PLUGIN;
const AGENTS = path.join(PLUGIN, 'agents');
const { list } = require(path.join(PLUGIN, 'experts', 'experts.js'));
const { parseFrontMatter } = require(path.join(PLUGIN, 'hooks', 'lib', 'state.js'));

const ABSENT = Symbol('absent');
const SETS = ['default', 'inherit', 'opus'];
const ARGS = {
  default: {},
  inherit: { readerModel: 'inherit', implementerModel: 'inherit', runnerModel: 'inherit' },
  opus: { readerModel: 'opus', implementerModel: 'opus', runnerModel: 'opus' },
};
const RUN_ENV = {
  default: {},
  inherit: { ULTIMATE_WORKFLOW_BUILD_MODEL: 'inherit', ULTIMATE_WORKFLOW_RUNNER_MODEL: 'inherit' },
  opus: { ULTIMATE_WORKFLOW_BUILD_MODEL: 'opus', ULTIMATE_WORKFLOW_RUNNER_MODEL: 'opus' },
};

const PINNED = [
  ['plan', 'code', 'haiku', undefined, 'opus'],
  ['plan', 'memory', 'haiku', undefined, 'opus'],
  ['plan', 'project-docs', 'haiku', undefined, 'opus'],
  ['plan', 'synthesise', undefined, undefined, undefined],
  ['plan-repair', 'code', 'haiku', undefined, 'opus'],
  ['plan-repair', 'memory', 'haiku', undefined, 'opus'],
  ['plan-repair', 'project-docs', 'haiku', undefined, 'opus'],
  ['plan-repair', 'repair-plan', undefined, undefined, undefined],
  ['plan-repair', 'repair-plan-2', undefined, undefined, undefined],
  ['plan-repair', 'synthesise', undefined, undefined, undefined],
  ['tests', 'coverage', undefined, undefined, undefined],
  ['tests', 'draft', undefined, undefined, undefined],
  ['tests', 'edge-cases', undefined, undefined, undefined],
  ['tests', 'oracle-quality', undefined, undefined, undefined],
  ['tests', 'runnability', undefined, undefined, undefined],
  ['build', 'attempt-1', 'sonnet', undefined, 'opus'],
  ['build', 'attempt-2', 'sonnet', undefined, 'opus'],
  ['build', 'diagnose-1', undefined, undefined, undefined],
  ['build', 'write-tests', 'sonnet', undefined, 'opus'],
  ['review', 'correctness', undefined, undefined, undefined],
  ['review', 'quality', undefined, undefined, undefined],
  ['review', 'simplicity', undefined, undefined, undefined],
  ['review', 'surgical-scope', undefined, undefined, undefined],
  ['review', 'test-coverage', undefined, undefined, undefined],
  ['harvest', 'existing', 'haiku', undefined, 'opus'],
  ['harvest', 'history', 'haiku', undefined, 'opus'],
  ['harvest', 'plan', 'haiku', undefined, 'opus'],
  ['harvest', 'route', undefined, undefined, undefined],
  ['run', 'a:attempt-1', 'sonnet', undefined, 'opus'],
  ['run', 'a:close', 'sonnet', undefined, 'opus'],
  ['run', 'a:tests-before', 'haiku', undefined, 'opus'],
  ['run', 'a:tests-before:again', 'sonnet', ABSENT, ABSENT],
  ['run', 'a:write-tests', 'sonnet', undefined, 'opus'],
  ['run', 'full-suite:run', 'sonnet', undefined, 'opus'],
  ['run', 'harvest', 'sonnet', undefined, 'opus'],
  ['run', 'review:correctness', 'sonnet', undefined, 'opus'],
  ['run', 'review:developer', 'sonnet', undefined, 'opus'],
  ['run', 'review:quality', 'sonnet', undefined, 'opus'],
  ['run', 'review:record', 'sonnet', undefined, 'opus'],
  ['run', 'review:security', 'sonnet', undefined, 'opus'],
  ['run', 'review:softarch', 'sonnet', undefined, 'opus'],
  ['run', 'settle:state', 'haiku', undefined, 'opus'],
];

// The model each call is on after card 1: its option, else the `model:` line of its agent file (uw-explorer and
// uw-runner haiku, uw-implementer sonnet; no other agent has one).
const EFFECTIVE = [
  ['plan', 'code', 'haiku', 'haiku', 'opus'],
  ['plan', 'memory', 'haiku', 'haiku', 'opus'],
  ['plan', 'project-docs', 'haiku', 'haiku', 'opus'],
  ['plan', 'synthesise', undefined, undefined, undefined],
  ['plan-repair', 'code', 'haiku', 'haiku', 'opus'],
  ['plan-repair', 'memory', 'haiku', 'haiku', 'opus'],
  ['plan-repair', 'project-docs', 'haiku', 'haiku', 'opus'],
  ['plan-repair', 'repair-plan', undefined, undefined, undefined],
  ['plan-repair', 'repair-plan-2', undefined, undefined, undefined],
  ['plan-repair', 'synthesise', undefined, undefined, undefined],
  ['tests', 'coverage', undefined, undefined, undefined],
  ['tests', 'draft', undefined, undefined, undefined],
  ['tests', 'edge-cases', undefined, undefined, undefined],
  ['tests', 'oracle-quality', undefined, undefined, undefined],
  ['tests', 'runnability', undefined, undefined, undefined],
  ['build', 'attempt-1', 'sonnet', 'sonnet', 'opus'],
  ['build', 'attempt-2', 'sonnet', 'sonnet', 'opus'],
  ['build', 'diagnose-1', undefined, undefined, undefined],
  ['build', 'write-tests', 'sonnet', 'sonnet', 'opus'],
  ['review', 'correctness', undefined, undefined, undefined],
  ['review', 'quality', undefined, undefined, undefined],
  ['review', 'simplicity', undefined, undefined, undefined],
  ['review', 'surgical-scope', undefined, undefined, undefined],
  ['review', 'test-coverage', undefined, undefined, undefined],
  ['harvest', 'existing', 'haiku', undefined, 'opus'],
  ['harvest', 'history', 'haiku', undefined, 'opus'],
  ['harvest', 'plan', 'haiku', undefined, 'opus'],
  ['harvest', 'route', undefined, undefined, undefined],
  ['run', 'a:attempt-1', 'sonnet', 'sonnet', 'opus'],
  ['run', 'a:close', 'sonnet', 'haiku', 'opus'],
  ['run', 'a:tests-before', 'haiku', 'haiku', 'opus'],
  ['run', 'a:tests-before:again', 'sonnet', ABSENT, ABSENT],
  ['run', 'a:write-tests', 'sonnet', 'sonnet', 'opus'],
  ['run', 'full-suite:run', 'sonnet', 'haiku', 'opus'],
  ['run', 'harvest', 'sonnet', undefined, 'opus'],
  ['run', 'review:correctness', 'sonnet', undefined, 'opus'],
  ['run', 'review:developer', 'sonnet', undefined, 'opus'],
  ['run', 'review:quality', 'sonnet', undefined, 'opus'],
  ['run', 'review:record', 'sonnet', 'haiku', 'opus'],
  ['run', 'review:security', 'sonnet', undefined, 'opus'],
  ['run', 'review:softarch', 'sonnet', undefined, 'opus'],
  ['run', 'settle:state', 'haiku', 'haiku', 'opus'],
];

// Every row whose effective model differs from today's option, as [phase, label, arguments, today, now]. Plan line L29:
// a call with no model option that now gets the model of its agent file, under the argument 'inherit', which now means
// the agent's default. A row that changes and is not here fails the test; so does a row here that no longer changes.
const L29_CHANGES = [
  ['plan', 'code', 'inherit', undefined, 'haiku'],
  ['plan', 'memory', 'inherit', undefined, 'haiku'],
  ['plan', 'project-docs', 'inherit', undefined, 'haiku'],
  ['plan-repair', 'code', 'inherit', undefined, 'haiku'],
  ['plan-repair', 'memory', 'inherit', undefined, 'haiku'],
  ['plan-repair', 'project-docs', 'inherit', undefined, 'haiku'],
  ['build', 'attempt-1', 'inherit', undefined, 'sonnet'],
  ['build', 'attempt-2', 'inherit', undefined, 'sonnet'],
  ['build', 'write-tests', 'inherit', undefined, 'sonnet'],
  ['run', 'a:attempt-1', 'inherit', undefined, 'sonnet'],
  ['run', 'a:close', 'inherit', undefined, 'haiku'],
  ['run', 'a:tests-before', 'inherit', undefined, 'haiku'],
  ['run', 'a:write-tests', 'inherit', undefined, 'sonnet'],
  ['run', 'full-suite:run', 'inherit', undefined, 'haiku'],
  ['run', 'review:record', 'inherit', undefined, 'haiku'],
  ['run', 'settle:state', 'inherit', undefined, 'haiku'],
];

// ---- the helper: the model a call is on ----

/** The option the call passes, else the `model:` of the agent file its bare agentType names. It throws when no such file exists. */
function effectiveModel(call) {
  const file = path.join(AGENTS, `${call.agentType}.md`);
  if (!fs.existsSync(file)) throw new Error(`no agent file ${file} for agentType "${call.agentType}"`);
  if (call.model !== undefined) return call.model;
  const model = parseFrontMatter(fs.readFileSync(file, 'utf8'), { raw: true }).data.model;
  return model === undefined ? undefined : String(model);
}

// ---- what the phases call ----

const PLAN_MD = '---\nplan_confirmed: false\n---\n# Plan\n\nBody.\n';
const BROKEN_PLAN = '---\nphase: plan\n---\n\n## Needs\n\n- N1: x\n  tasks: zz\n  verify: zz\n';
const AVAILABLE = [{ name: 'quality', agent: 'uw-expert-quality', description: 'tests', stages: ['plan', 'tests', 'review'] }];
const SLICE = { slice: 's', patterns: [], reusable: [], constraints: [], notCovered: 'n' };
const PHASES = path.join(PLUGIN, 'phases');
const callsOf = (calls) => calls.map((c) => ({ label: c.label, agentType: String(c.agentType).replace(/^ultimate-workflow:/, ''), model: c.model }));

async function planCalls(args, broken) {
  const { calls } = await loadWorkflow(path.join(PHASES, 'plan.js'))({ feature: 'x', available: AVAILABLE, ...args }, (c) => {
    if (c.label === 'synthesise') return { planMarkdown: broken ? BROKEN_PLAN : PLAN_MD, openQuestions: [], deviations: [], experts: ['quality'] };
    if (/^repair-plan/.test(c.label)) return { planMarkdown: PLAN_MD };
    if (c.label.startsWith('plan:')) return { summary: 's', constraints: [], risks: [], questions: [] };
    return SLICE;
  });
  return calls;
}

async function testsCalls(args) {
  const { calls } = await loadWorkflow(path.join(PHASES, 'tests.js'))({ plan: 'PLAN-f.md', available: AVAILABLE, skills: {}, expertsDir: '/p/experts', ...args }, (c) => {
    if (c.label === 'draft') return { testsMarkdown: '## Tests\n', testCommand: 't', decisionGaps: [] };
    if (c.label.startsWith('tests:')) return { summary: 's', constraints: [], risks: [], questions: [] };
    return { angleVerdict: 'read', gaps: [] };
  });
  return calls;
}

async function buildCalls(args) {
  let attempts = 0;
  const { calls } = await loadWorkflow(path.join(PHASES, 'build.js'))({ plan: 'PLAN-x.md', briefs: [], ...args }, async (c) => {
    if (c.label === 'write-tests') return { filesWritten: ['a.test.js'], testsFailAsExpected: true, testCommand: 'npm test', summary: 's' };
    if (c.label.startsWith('attempt-')) {
      attempts += 1;
      return { green: attempts > 1, filesChanged: ['a.js'], failureOutput: attempts > 1 ? '' : 'red', summary: 's' };
    }
    if (c.label.startsWith('diagnose-')) return { cause: 'c', signature: 's', suggestedFix: 'f', confidence: 'high' };
    return null;
  });
  return calls;
}

async function reviewCalls(args) {
  const { calls } = await loadWorkflow(path.join(PHASES, 'review.js'))({ range: 'working', available: AVAILABLE, experts: ['quality'], diffFile: '.ultimate-workflow/review.diff', expertsDir: '/p/experts', skills: {}, ...args }, async () => ({ findings: [], lensVerdict: 'clean', diffMarker: '' }));
  return calls;
}

async function harvestCalls(args) {
  const { calls } = await loadWorkflow(path.join(PHASES, 'harvest.js'))({ scope: 'a feature', range: 'abc..HEAD', ...args }, async (c) => {
    if (c.label === 'existing') return { gotchas: [], topicals: [], notes: '' };
    if (c.label === 'route') return { proposals: [], discarded: [] };
    return { candidates: [{ text: 'x', kind: 'gotcha', evidence: 'e' }] };
  });
  return calls;
}

const BASE_TEST = "const test = require('node:test');\ntest('base', () => {});\n";
const testOf = (name, value) => `const test = require('node:test');\nconst assert = require('node:assert');\ntest('${name} is ${value}', () => assert.strictEqual(require('../src/${name}.js'), ${value}));\n`;
const source = (value) => `module.exports = ${value};\n`;

async function runCalls(env) {
  const world = h.createWorld({
    env,
    files: { 'src/a.js': source(1), 'test/base.test.js': BASE_TEST },
    plan: h.planText({ front: { test_command: 'node --test', test_related_command: 'node --test {tests}' }, cards: [{ name: 'a', paths: ['src/a.js', 'test/a.test.js'] }] }),
  });
  // The first copy-back of the safe step of the card has no JSON line: the run asks the step once more.
  let spoiled = false;
  const done = await world.run(world.start(), h.standardModels({ cards: { a: { tests: { 'test/a.test.js': testOf('a', 2) }, code: { 'src/a.js': source(2) } } } }), {
    relay: (step, outputs) => {
      if (spoiled || step.label !== 'a:tests-before') return outputs;
      spoiled = true;
      return outputs.map((o) => ({ ...o, output: 'no json here' }));
    },
  });
  assert.deepStrictEqual(done.result.counts, { committed: 1 }, done.result.summary);
  return done.calls;
}

let recorded = null;
/** { 'phase|set': [{ label, agentType, model }] } for every phase and argument set, made once. */
function record() {
  if (!recorded) {
    recorded = (async () => {
      const out = {};
      for (const set of SETS) {
        const a = ARGS[set];
        out[`plan|${set}`] = callsOf(await planCalls(a, false));
        out[`plan-repair|${set}`] = callsOf(await planCalls(a, true));
        out[`tests|${set}`] = callsOf(await testsCalls(a));
        out[`build|${set}`] = callsOf(await buildCalls(a));
        out[`review|${set}`] = callsOf(await reviewCalls(a));
        out[`harvest|${set}`] = callsOf(await harvestCalls(a));
        out[`run|${set}`] = callsOf(await runCalls(RUN_ENV[set]));
      }
      return out;
    })();
  }
  return recorded;
}

const PHASE_NAMES = [...new Set(PINNED.map((r) => r[0]))];
const rowsOf = (table, phase, set) => table.filter((r) => r[0] === phase && r[2 + SETS.indexOf(set)] !== ABSENT).map((r) => [r[1], r[2 + SETS.indexOf(set)]]);
const sorted = (labels) => [...labels].sort();

// ---- tests ----

test('the effective-model helper fails when agentType names no agent file, and reads the frontmatter otherwise', () => {
  assert.throws(() => effectiveModel({ agentType: 'uw-no-such-agent' }), /uw-no-such-agent\.md/);
  assert.throws(() => effectiveModel({ agentType: 'ultimate-workflow:uw-explorer' }), /ultimate-workflow:uw-explorer\.md/);
  assert.throws(() => effectiveModel({ agentType: 'uw-no-such-agent', model: 'opus' }), /uw-no-such-agent\.md/, 'a model option does not excuse a missing agent');
  assert.strictEqual(effectiveModel({ agentType: 'uw-explorer' }), 'haiku');
  assert.strictEqual(effectiveModel({ agentType: 'uw-explorer', model: 'opus' }), 'opus');
  assert.strictEqual(effectiveModel({ agentType: 'uw-reviewer' }), undefined);
});

test('the tables hold the calls the plan names: synthesise, repair-plan, a uw-runner step and its :again retry', () => {
  const has = (phase, label) => PINNED.some((r) => r[0] === phase && r[1] === label);
  for (const [phase, label] of [['plan', 'synthesise'], ['plan-repair', 'repair-plan'], ['run', 'a:tests-before'], ['run', 'a:tests-before:again']]) assert.ok(has(phase, label), `${phase} ${label}`);
  assert.deepStrictEqual(PINNED.map((r) => r.slice(0, 2)), EFFECTIVE.map((r) => r.slice(0, 2)), 'one table row for each row of the other');
});

test('every code model option is unchanged: each phase, with default, inherit and opus arguments, makes the pinned calls with the pinned model', async () => {
  const seen = await record();
  for (const phase of PHASE_NAMES) {
    for (const set of SETS) {
      const calls = seen[`${phase}|${set}`];
      const want = rowsOf(PINNED, phase, set);
      // The labels first, because parallel order is not promised; a dropped or renamed call is not hidden by a loop over the rest.
      assert.deepStrictEqual(sorted(calls.map((c) => c.label)), sorted(want.map((r) => r[0])), `${phase} ${set}: the calls`);
      for (const [label, model] of want) assert.strictEqual(calls.find((c) => c.label === label).model, model, `${phase} ${set} ${label}`);
    }
  }
});

test('effective models: synthesise and repair-plan stay on the session model through a planner agent, and each change is planned (L29)', async () => {
  const seen = await record();
  const changes = [];
  for (const phase of PHASE_NAMES) {
    for (const set of SETS) {
      const calls = seen[`${phase}|${set}`];
      for (const [label, model] of rowsOf(EFFECTIVE, phase, set)) {
        const call = calls.find((c) => c.label === label);
        assert.ok(call, `${phase} ${set} ${label} is not called`);
        assert.strictEqual(effectiveModel(call), model, `${phase} ${set} ${label}`);
        const today = rowsOf(PINNED, phase, set).find((r) => r[0] === label)[1];
        if (model !== today) changes.push([phase, label, set, today, model]);
      }
    }
  }
  assert.deepStrictEqual(changes, L29_CHANGES);
  for (const set of SETS) {
    for (const [phase, labels] of [['plan', ['synthesise']], ['plan-repair', ['synthesise', 'repair-plan', 'repair-plan-2']]]) {
      for (const label of labels) {
        const call = seen[`${phase}|${set}`].find((c) => c.label === label);
        assert.strictEqual(call.agentType, 'uw-planner', `${phase} ${set} ${label}`);
        assert.strictEqual(call.model, undefined, `${phase} ${set} ${label} passes no model`);
        assert.strictEqual(effectiveModel(call), undefined, `${phase} ${set} ${label} runs on the session model`);
      }
    }
  }
});

test('the shipped agent files: the parser reports no problem, discovery lists every expert, and the values match G1', () => {
  const found = list(PLUGIN);
  assert.deepStrictEqual(found.problems, []);
  const files = fs.readdirSync(AGENTS).filter((f) => f.endsWith('.md')).sort();
  assert.deepStrictEqual(found.experts.map((e) => `uw-expert-${e.name}.md`), files.filter((f) => f.startsWith('uw-expert-')));
  assert.strictEqual(found.experts.length, 9);
  const MODEL = { 'uw-runner': 'haiku', 'uw-explorer': 'haiku', 'uw-implementer': 'sonnet' };
  for (const f of files) {
    const name = f.replace(/\.md$/, '');
    const data = parseFrontMatter(fs.readFileSync(path.join(AGENTS, f), 'utf8'), { raw: true }).data;
    assert.strictEqual(data.name, name, f);
    assert.ok(/^\d+$/.test(String(data.maxTurns)), `${f} has a maxTurns number`);
    assert.strictEqual(data.model === undefined ? undefined : String(data.model), MODEL[name], `${f} model`);
  }
});
