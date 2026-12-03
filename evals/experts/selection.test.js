'use strict';

// Which experts apply is asked of a model once, at plan, for the plan's input. The review's experts are chosen
// by code from the diff alone (each agent's `review-when`), and no recheck agent runs.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { loadWorkflow } = require('../security-expert/lib/run-workflow.js');
const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const experts = require(path.join(PLUGIN, 'experts', 'experts.js'));
const wf = (name) => loadWorkflow(path.join(PLUGIN, 'phases', `${name}.js`));
const AVAILABLE = experts.list(PLUGIN).experts;
const SELECT = /decide which domain experts should contribute/;

const reviewArgs = (over = {}) => ({ range: 'working', available: AVAILABLE, experts: ['security'], diffFile: 'd.diff', expertsDir: '/p/experts', plan: 'PLAN-x.md', skills: {}, expertsOnly: true, ...over });
const reviewer = (call) => ({ findings: [], lensVerdict: 'clean' });

const made = [];
process.on('exit', () => {
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});
const git = (cwd, ...a) => {
  const r = spawnSync('git', a, { cwd, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
};
/** prepare on a repository whose working tree adds these files: the check before a commit (`--delta`) by default, which
 * uses the selectors alone; `{ delta: false }` is a final review. */
function prepared(files, { delta = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uw-select-'));
  made.push(dir);
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 't');
  fs.writeFileSync(path.join(dir, 'README.md'), '# x\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
  }
  return experts.prepare(dir, 'working', PLUGIN, { delta });
}

test('selection: the selection question is asked once per feature, in plan; the review asks no question', async () => {
  const prompts = [];
  const record = (inner) => (call) => {
    prompts.push(call.prompt);
    return inner(call);
  };
  await wf('plan')({ feature: 'add a route', available: AVAILABLE, expertsDir: '/p/experts', skills: {} }, record((call) => {
    if (call.label === 'synthesise') return { planMarkdown: '---\nplan_confirmed: false\n---\n# P\n', openQuestions: [], deviations: [], experts: [{ name: 'security', why: 'x' }] };
    if (call.label.startsWith('plan:')) return { summary: 's', constraints: [], risks: [], suggestions: [] };
    return { slice: 's', patterns: [], reusable: [], constraints: [], notCovered: 'n' };
  }));
  await wf('review')(reviewArgs(), record(reviewer));
  assert.strictEqual(prompts.filter((p) => SELECT.test(p)).length, 1, 'only the plan asks which experts apply');
  assert.ok(!prompts.some((p) => /domain experts' areas this change touches/.test(p)), 'the review reports no areas');
});

test('selection: the review starts no recheck agent and runs exactly the experts passed in', async () => {
  const { result, calls } = await wf('review')(reviewArgs({ experts: ['security', 'data'] }), reviewer);
  assert.ok(!calls.some((c) => /recheck/.test(c.label)), calls.map((c) => c.label).join(','));
  assert.deepStrictEqual(calls.map((c) => c.label).sort(), ['data', 'security']);
  assert.deepStrictEqual(result.expertLane.ran.sort(), ['data', 'security']);
  assert.deepStrictEqual(result.expertLane.selected.sort(), ['data', 'security']);
});

test('selection: prepare on a diff of test files alone picks quality', () => {
  assert.deepStrictEqual(prepared({ 'tests/test_price.py': 'def test_x():\n    assert 1\n', 'src/a.test.js': "it('x', () => {})\n" }).experts, ['quality']);
});

test('selection: prepare on agent instruction files picks security', () => {
  for (const f of ['CLAUDE.md', 'AGENTS.md', '.claude/agents/x.md', '.claude/commands/y.md', '.claude/skills/z/SKILL.md', 'plugin/agents/a.md']) {
    assert.ok(prepared({ [f]: '# do this\n' }).experts.includes('security'), f);
  }
  assert.ok(!prepared({ 'docs/guide.md': '# a guide\n' }).experts.includes('security'), 'a plain document does not');
});

test('selection: prepare on a Dockerfile picks devops and security', () => {
  assert.deepStrictEqual(prepared({ Dockerfile: 'FROM node:22\n' }).experts, ['devops', 'security']);
});

test('selection: prepare on auth code picks security, beside developer', () => {
  const p = prepared({ 'src/auth/login.py': 'def login(user):\n    return user\n' });
  assert.ok(p.experts.includes('security') && p.experts.includes('developer'), JSON.stringify(p.experts));
  assert.ok(!p.experts.includes('quality'));
});

test('selection: a final review always has security; the check before a commit uses the selectors alone', () => {
  const files = { 'infra/main.tf': 'resource "aws_s3_bucket" "b" {}\n' };
  assert.deepStrictEqual(prepared(files).experts, ['architect', 'devops']);
  assert.deepStrictEqual(prepared(files, { delta: false }).experts, ['architect', 'devops', 'security']);
});

test('selection: security is picked for personal data in logs, action files, IAM and unsafe deserialization', () => {
  const cases = {
    'src/a.py': 'logger.info(req.body)\n',
    '.github/actions/x/action.yml': 'runs:\n  using: node20\n',
    'src/b.py': 'data = pickle.loads(blob)\n',
    'infra/stack.ts': 'new iam.Role(this, "r")\n',
    'src/c.rb': 'Marshal.load(input)\n',
  };
  for (const [f, text] of Object.entries(cases)) assert.ok(prepared({ [f]: text }).experts.includes('security'), f);
  assert.ok(!prepared({ 'src/d.py': 'log.info("started")\n' }).experts.includes('security'), 'a log line with no request or user data does not');
});

test('selection: a commit of agent instruction files alone still needs security; one of plain documents needs no expert', () => {
  const evidence = (files) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uw-select-'));
    made.push(dir);
    git(dir, 'init', '-q', '-b', 'main');
    git(dir, 'config', 'user.email', 't@example.com');
    git(dir, 'config', 'user.name', 't');
    fs.writeFileSync(path.join(dir, 'README.md'), '# x\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'base');
    for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), text);
    git(dir, 'add', '-A');
    return experts.commitEvidence(dir, undefined, PLUGIN);
  };
  const agents = evidence({ 'CLAUDE.md': '# always do this\n' });
  assert.ok(!agents.skip && agents.required.includes('security'), JSON.stringify(agents));
  assert.strictEqual(evidence({ 'GUIDE.md': '# a guide\n' }).skip, 'only documentation changed');
});
