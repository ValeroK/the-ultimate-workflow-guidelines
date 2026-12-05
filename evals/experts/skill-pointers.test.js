'use strict';

// PLAN-host-practice-four-changes.md, card v2 (G3, N2): on the real skills, each phase prompt holds each chosen
// skill's pointer (the absolute forward-slash path of its skill.md, once) and its description, and no skill body.
// The selection names are those the code chose before skills became pointers: NAMES was recorded by running
// selectSkills, briefs, testsSkills and planSkills of commit 4cd0f3d on the same inputs, not typed from the code.
// Only the model roles are fakes; the skills, the selectors and (for run) the staged script are real.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { loadWorkflow } = require('../security-expert/lib/run-workflow.js');
const h = require('./lib/run-harness.js');

const PLUGIN = h.PLUGIN;
const PHASES = path.join(PLUGIN, 'phases');
const ex = require(path.join(PLUGIN, 'experts', 'experts.js'));

const ALWAYS = ['surgical-change', 'simplification', 'engineering-principles'];
const NAMES = {
  // `experts.js skills --stage plan`: what each plan expert is offered; the synthesis chooses among them.
  plan: { developer: ['engineering-principles', 'telemetry-in-code', 'web-performance', 'dependency-discipline', 'failure-handling'], security: ['personal-data-exposure'] },
  tests: { quality: ['test-craft'] },
  build: { developer: ['failure-handling', 'go-craft', ...ALWAYS], quality: ['test-craft'] },
  review: { developer: ['failure-handling', 'dependency-discipline'], quality: ['test-craft'] },
};

const PLAN_TEXT = 'Add a retry to `svc/client.go`.';
const DIFF = [
  ['svc/client.go', ['func retry() error {', '  if err != nil { return err }', '}']],
  ['svc/client.test.ts', ['expect(total).toBe(231.25);']],
  ['package-lock.json', ['x']],]
  .map(([f, lines]) => `diff --git a/${f} b/${f}\n--- a/${f}\n+++ b/${f}\n@@ -1,1 +1,${lines.length} @@\n${lines.map((l) => `+${l}`).join('\n')}`)
  .join('\n');

const fwd = (p) => String(p).replace(/\\/g, '/');
const skillFile = (name) => fwd(path.join(PLUGIN, 'experts', 'skills', name, 'skill.md'));
const count = (text, part) => text.split(part).length - 1;
const slices80 = (body) => {
  const out = [];
  for (let i = 0; i + 80 <= body.length; i += 80) out.push(body.slice(i, i + 80));
  return out;
};
const ALL_SKILLS = fs.readdirSync(path.join(PLUGIN, 'experts', 'skills')).filter((n) => fs.existsSync(skillFile(n)));

/**
 * One prompt that lists `names`. Each skill's absolute path is in it exactly once and is a file on disk; its
 * when-line is there; no 80-character slice of any skill's body (of the listed ones, and of every other skill) is.
 */
function assertPointers(prompt, names, label) {
  assert.ok(names.length > 0, `${label}: the selection is not empty`);
  for (const name of names) {
    const file = skillFile(name);
    assert.ok(path.isAbsolute(file) && fs.existsSync(file), `${label}: ${file} is a file on disk`);
    assert.strictEqual(count(prompt, file), 1, `${label}: ${file} appears once`);
    const when = ex.readSkill(PLUGIN, name).meta.description;
    assert.ok(when && prompt.includes(when), `${label}: the when-line of ${name}`);
  }
  for (const name of ALL_SKILLS) {
    for (const slice of slices80(ex.readSkill(PLUGIN, name).text)) assert.ok(!prompt.includes(slice), `${label}: a slice of the ${name} body is in the prompt`);
  }
  for (const other of ALL_SKILLS.filter((n) => !names.includes(n))) assert.ok(!prompt.includes(skillFile(other)), `${label}: ${other} was not chosen`);
}

const selected = (skills) => skills.map((s) => s.name);

test('plan: each expert prompt lists the pointers chosen for it, with the offered description, and no body', async () => {
  const offered = ex.planSkills(PLUGIN);
  assert.deepStrictEqual(offered.problems, []);
  for (const [expert, names] of Object.entries(NAMES.plan)) assert.deepStrictEqual(selected(offered.skills[expert]), names, `offer of ${expert}`);
  const chosen = Object.entries(NAMES.plan).flatMap(([expert, names]) => names.map((name) => ({ expert, name, why: 'x' })));
  const { result, calls } = await loadWorkflow(path.join(PHASES, 'plan.js'))(
    { feature: 'retry payments', available: ex.list(PLUGIN).experts, expertsDir: '/p/experts', skills: { developer: offered.skills.developer, security: offered.skills.security } },
    (c) => {
      if (c.label.startsWith('plan:')) return { summary: 's', constraints: [], risks: [], questions: [] };
      if (c.label === 'synthesise') return { planMarkdown: '---\nplan_confirmed: false\n---\n# Plan\n', openQuestions: [], deviations: [], experts: [{ name: 'developer', why: 'x' }, { name: 'security', why: 'x' }], skills: chosen };
      return { slice: 's', patterns: [], reusable: [], constraints: [], notCovered: 'n' };
    }
  );
  for (const [expert, names] of Object.entries(NAMES.plan)) {
    assertPointers(calls.find((c) => c.label === `plan:${expert}`).prompt, names, `plan:${expert}`);
    assert.deepStrictEqual(result.expertLane.skillsLoaded[expert], names);
  }
});

test('tests: the quality expert prompt lists test-craft by its pointer and description, and no body', async () => {
  const k = ex.testsSkills(PLUGIN, PLAN_TEXT);
  assert.deepStrictEqual(Object.fromEntries(Object.entries(k.skills).map(([e, v]) => [e, selected(v.skills)])), NAMES.tests);
  const { result, calls } = await loadWorkflow(path.join(PHASES, 'tests.js'))(
    { plan: 'PLAN-f.md', planText: PLAN_TEXT, available: ex.list(PLUGIN).experts, expertsDir: '/p/experts', skills: k.skills },
    (c) => {
      if (c.label === 'draft') return { testsMarkdown: '## Tests\n', testCommand: 't', decisionGaps: [] };
      if (c.label.startsWith('tests:')) return { summary: 's', constraints: [], risks: [], questions: [], cases: [] };
      return { angleVerdict: 'read', gaps: [] };
    }
  );
  assertPointers(calls.find((c) => c.label === 'tests:quality').prompt, NAMES.tests.quality, 'tests:quality');
  assert.deepStrictEqual(result.expertLane.skillsLoaded.quality, NAMES.tests.quality);
});

test('build: every prompt of the briefs route lists each skill of the two briefs once, and no body', async () => {
  const b = ex.briefs(PLUGIN, { planText: PLAN_TEXT }).briefs;
  assert.deepStrictEqual(Object.fromEntries(b.map((x) => [x.name, selected(x.skills)])), NAMES.build);
  const { result, calls } = await loadWorkflow(path.join(PHASES, 'build.js'))(
    { plan: 'PLAN-x.md', briefs: b },
    (c) => (c.label === 'write-tests' ? { filesWritten: ['t.test.js'], testsFailAsExpected: true, summary: 'w', testCommand: 'npm test' } : { green: true, filesChanged: ['a.go'], summary: 'done' })
  );
  const all = [...new Set(Object.values(NAMES.build).flat())];
  assert.deepStrictEqual(result.skillsLoaded.slice().sort(), all.slice().sort());
  const prompts = calls.filter((c) => c.label === 'write-tests' || /^attempt-/.test(c.label));
  assert.ok(prompts.length >= 2, 'the tests step and an attempt ran');
  for (const c of prompts) assertPointers(c.prompt, all, `build:${c.label}`);
});

test('review: each expert prompt lists the pointers chosen from the diff, and no body', async () => {
  const change = ex.parseDiff(DIFF);
  const skills = {};
  for (const e of Object.keys(NAMES.review)) skills[e] = { skills: ex.selectSkills(PLUGIN, e, 'review', change).skills };
  assert.deepStrictEqual(Object.fromEntries(Object.entries(skills).map(([e, v]) => [e, selected(v.skills)])), NAMES.review);
  const { result, calls } = await loadWorkflow(path.join(PHASES, 'review.js'))(
    { available: ex.list(PLUGIN).experts, experts: Object.keys(NAMES.review), diffFile: '.ultimate-workflow/review.diff', expertsDir: '/p/experts', skills },
    (c) => (c.label === 'recheck' ? { experts: [] } : { findings: [], lensVerdict: `clean through ${c.label}`, diffMarker: '' })
  );
  for (const [expert, names] of Object.entries(NAMES.review)) {
    assertPointers(calls.find((c) => c.label === expert).prompt, names, `review:${expert}`);
    assert.deepStrictEqual(result.expertLane.skillsLoaded[expert], names);
  }
});

test('run: runArgs holds one path and one description for each skill, and the card prompts list them once with no body', async () => {
  const world = h.createWorld({
    files: { 'src/a.js': 'module.exports = 1;\n', 'test/base.test.js': "const test = require('node:test');\ntest('base', () => {});\n" },
    plan: h.planText({ front: { test_command: 'node --test', test_related_command: 'node --test {tests}' }, cards: [{ name: 'a', title: PLAN_TEXT, paths: ['src/a.js', 'test/a.test.js'] }] }),
  });
  const started = world.start();
  // The arguments run-start built into the staged script (runArgs).
  const args = JSON.parse(/^const EMBEDDED_ARGS = (.*)$/m.exec(fs.readFileSync(started.scriptPath, 'utf8'))[1]);
  const card = args.cards[0];
  const briefNames = Object.fromEntries(card.briefs.map((b) => [b.name, b.skills]));
  assert.deepStrictEqual(briefNames.quality, NAMES.build.quality, 'the quality brief names test-craft');
  for (const name of NAMES.build.developer) assert.ok(briefNames.developer.includes(name), `the developer brief names ${name}`);
  assert.deepStrictEqual(Object.keys(args.skillPointers).sort(), Object.keys(args.skillWhen).sort());
  for (const [name, file] of Object.entries(args.skillPointers)) {
    assert.strictEqual(file, skillFile(name), `the pointer of ${name}`);
    assert.strictEqual(args.skillWhen[name], ex.readSkill(PLUGIN, name).meta.description, `the when-line of ${name}`);
  }
  const reviewed = Object.keys(card.reviewSkills);
  assert.ok(reviewed.includes('developer'), 'a review skill is chosen for the card');

  const done = await world.run(started, h.standardModels({ cards: { a: { tests: { 'test/a.test.js': "const test = require('node:test');\nconst assert = require('node:assert');\ntest('a is 2', () => assert.strictEqual(require('../src/a.js'), 2));\n" }, code: { 'src/a.js': 'module.exports = 2;\n' } } } }));
  assert.deepStrictEqual(done.result.counts, { committed: 1 }, done.result.summary);
  const asked = done.calls.filter((c) => /^a:(write-tests|attempt-1)$/.test(c.label));
  assert.strictEqual(asked.length, 2, 'the tests step and the first attempt');
  for (const c of asked) {
    // The test writer gets the brief and skills written for tests (quality), the code writer those for code (developer).
    assertPointers(c.prompt, c.label === 'a:write-tests' ? briefNames.quality : briefNames.developer, `run:${c.label}`);
  }
  for (const e of reviewed) {
    const c = done.calls.find((x) => x.label === `review:${e}`);
    assert.ok(c, `the review of ${e} ran`);
    assertPointers(c.prompt, card.reviewSkills[e], `run:review:${e}`);
  }
});
