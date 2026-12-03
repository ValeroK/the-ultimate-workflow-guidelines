'use strict';

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const { loadWorkflow } = require('./lib/run-workflow.js');

const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const REVIEW = path.join(PLUGIN, 'phases', 'review.js');
const { list } = require(path.join(PLUGIN, 'experts', 'experts.js'));
const CORE = ['correctness', 'simplicity', 'surgical-scope', 'test-coverage'];

const clean = (call) => ({ findings: [], lensVerdict: `clean through ${call.label}` });
const answer = (...names) => ({ experts: names.map((name) => ({ name, why: `because of ${name}` })) });

const finding = (over = {}) => ({
  file: 'src/run.js',
  line: 12,
  what: 'user input reaches a shell command',
  howItFails: 'a branch name containing ; runs arbitrary commands',
  confidence: 'high',
  ...over,
});

const lensCalls = (calls) => calls.filter((c) => c.phase === 'Lenses');
const recheckCalls = (calls) => calls.filter((c) => c.label === 'recheck');

// What `node experts/experts.js list` prints, taken from the real discovery.
const AVAILABLE = list(PLUGIN).experts;
const devops = { name: 'devops', agent: 'uw-expert-devops', description: 'DevOps expert. Applies when the pipeline or deployment changes.', stages: ['plan', 'review'] };
const planOnly = { name: 'planonlyfixture', agent: 'uw-expert-planonlyfixture', description: 'A fixture expert that joins only the plan stage. Applies when module boundaries change.', stages: ['plan'] };

const EXP = { diffFile: '.ultimate-workflow/review.diff', expertsDir: '/plugin/experts', skills: {} };
const base = (over = {}) => ({ available: AVAILABLE, experts: [], ...EXP, ...over });
const DEPS = { tier1: [{ name: 'lodash', version: '4.17.15', advisory: 'GHSA-p6mc-m468-83gw' }] };

// The recheck answers with `names`; every other agent is clean.
const rechecking = (...names) => (call) => (call.label === 'recheck' ? answer(...names) : clean(call));

// ---- what the review must be told ------------------------------------------

test('a review that was not told which experts exist stops before anything is spawned, and says how to fix it', async () => {
  const { result, calls } = await loadWorkflow(REVIEW)({ range: 'main..HEAD' }, clean);
  assert.strictEqual(result.ok, false);
  assert.match(result.error, /available/);
  assert.match(result.error, /experts\.js list/);
  assert.match(result.error, /noExperts/);
  assert.strictEqual(calls.length, 0, 'a silent skip of discovery must become a loud failure');
});

test('a list that is not the discovery output is rejected, not guessed at', async () => {
  for (const available of ['security', 42, { name: 'security' }, [{ name: 'security' }], [null], [{ name: 'a', agent: 'b', stages: 'plan' }]]) {
    const { result, calls } = await loadWorkflow(REVIEW)({ available, ...EXP }, clean);
    assert.strictEqual(result.ok, false, JSON.stringify(available));
    assert.match(result.error, /experts\.js list/);
    assert.strictEqual(calls.length, 0);
  }
});

test('noExperts is an explicit, visible choice: the core lenses run and the result says experts were not considered', async () => {
  const { result, calls } = await loadWorkflow(REVIEW)({ noExperts: true }, clean);
  assert.strictEqual(result.ok, true);
  assert.deepStrictEqual(lensCalls(calls).map((c) => c.label), CORE);
  assert.strictEqual(recheckCalls(calls).length, 0);
  assert.match(result.expertLane.skipped, /not considered/);
});

test('noExperts with expertsOnly is contradictory and refused; with prepare\'s experts merged in, no expert runs', async () => {
  const refused = await loadWorkflow(REVIEW)({ noExperts: true, expertsOnly: true }, clean);
  assert.strictEqual(refused.result.ok, false);
  assert.match(refused.result.error, /noExperts/);
  assert.strictEqual(refused.calls.length, 0);
  const { result, calls } = await loadWorkflow(REVIEW)({ noExperts: true, experts: ['security'], available: AVAILABLE }, clean);
  assert.strictEqual(result.ok, true);
  assert.ok(!calls.some((c) => c.label === 'security'), 'the expert is left out by request');
});

test('an empty list of experts is valid: nothing is installed, so only the core lenses run', async () => {
  const { result, calls } = await loadWorkflow(REVIEW)({ available: [] }, clean);
  assert.strictEqual(result.ok, true);
  assert.deepStrictEqual(lensCalls(calls).map((c) => c.label), CORE);
  assert.strictEqual(recheckCalls(calls).length, 0);
  assert.deepStrictEqual(result.expertLane.available, []);
});

test('an experts list that names an expert that is not installed stops the run, naming it', async () => {
  const { result, calls } = await loadWorkflow(REVIEW)(base({ experts: ['security', 'frobnicator'] }), clean);
  assert.strictEqual(result.ok, false);
  assert.match(result.error, /frobnicator/);
  assert.ok(!/security,/.test(result.error), 'only the unknown name is blamed');
  assert.strictEqual(calls.length, 0, 'a bad plan must not half-run');
});

test('experts need a diff file and a references directory, so the run stops before anything is spawned without them', async () => {
  for (const extra of [{ diffFile: undefined }, { expertsDir: undefined }, { skills: undefined }]) {
    const { result, calls } = await loadWorkflow(REVIEW)({ ...base(), ...extra }, clean);
    assert.strictEqual(result.ok, false, JSON.stringify(extra));
    assert.match(result.error, /diffFile|expertsDir|skills/);
    assert.strictEqual(calls.length, 0, 'an expert that cannot see the diff must not run blind');
  }
});

// ---- no recheck: the experts given are the ones that review ---------------

test('no recheck agent is started: the experts prepare chose review, and no agent is asked who else applies', async () => {
  const { result, calls } = await loadWorkflow(REVIEW)(base({ available: [...AVAILABLE, devops], experts: ['security'] }), rechecking('devops'));
  assert.deepStrictEqual(calls.filter((c) => c.phase !== 'Lenses').map((c) => c.label), []);
  assert.strictEqual(recheckCalls(calls).length, 0);
  assert.deepStrictEqual(lensCalls(calls).map((c) => c.label), [...CORE, 'security']);
  assert.deepStrictEqual(result.expertLane.selected, ['security']);
});

// ---- fan-out -----------------------------------------------------------------

test('baseline: with nothing selected, exactly the core lenses run, all as uw-reviewer', async () => {
  const { calls, result } = await loadWorkflow(REVIEW)(base(), rechecking());
  assert.deepStrictEqual(lensCalls(calls).map((c) => c.label), CORE);
  assert.ok(lensCalls(calls).every((c) => c.agentType === 'uw-reviewer'));
  assert.strictEqual(result.ok, true);
});

test('no expert material reaches any core lens prompt, whether or not an expert runs', async () => {
  for (const args of [base(), base({ deps: DEPS }), base({ experts: ['security'], deps: DEPS })]) {
    const { calls } = await loadWorkflow(REVIEW)(args, rechecking());
    for (const c of lensCalls(calls).filter((x) => x.agentType === 'uw-reviewer')) {
      assert.ok(!/experts\/security|references\/review|GHSA-/.test(c.prompt), `prompt for ${c.label} mentions expert material`);
    }
  }
});

test('the expert is the only lens that receives the dependency audit, and is told where its references and the diff are', async () => {
  const { calls } = await loadWorkflow(REVIEW)(base({ experts: ['security'], range: 'main..HEAD', deps: DEPS }), rechecking());
  const sec = lensCalls(calls).find((c) => c.label === 'security');
  assert.ok(sec.prompt.includes('GHSA-p6mc-m468-83gw'), 'expert receives the dependency audit JSON');
  assert.ok(sec.prompt.includes('main..HEAD'), 'expert is told which range to review');
  assert.ok(sec.prompt.includes('.ultimate-workflow/review.diff'), 'tells the expert where the diff is');
  assert.ok(sec.prompt.includes('/plugin/experts/security/references/review.md'), 'and which reference to read first for this stage');
  assert.match(sec.prompt, /Stage: review/);
  assert.ok(!/git diff/.test(sec.prompt), 'the expert is handed the diff as a file, not told to run git');
  for (const c of lensCalls(calls).filter((x) => x.label !== 'security')) {
    assert.ok(!c.prompt.includes('GHSA-'), `${c.label} must not receive the dependency audit`);
    assert.ok(c.prompt.includes('git diff main..HEAD'), `${c.label} still reads the diff with git`);
  }
});

test('with a plan file the expert is told to hold the diff to what it required at planning time', async () => {
  const withPlan = await loadWorkflow(REVIEW)(base({ experts: ['security'], plan: 'PLAN-x.md' }), rechecking());
  const sec = lensCalls(withPlan.calls).find((c) => c.label === 'security');
  assert.ok(sec.prompt.includes('PLAN-x.md') && /Expert input/.test(sec.prompt));
  const without = await loadWorkflow(REVIEW)(base({ experts: ['security'] }), rechecking());
  assert.ok(!/Expert input/.test(lensCalls(without.calls).find((c) => c.label === 'security').prompt));
});

test('experts are not hardcoded: a second expert from the list runs under the agent name the list gives, in list order', async () => {
  const { calls, result } = await loadWorkflow(REVIEW)(base({ available: [...AVAILABLE, devops], experts: ['devops', 'security'] }), clean);
  assert.deepStrictEqual(lensCalls(calls).slice(CORE.length).map((c) => [c.label, c.agentType]), [
    ['devops', 'uw-expert-devops'],
    ['security', 'uw-expert-security'],
  ]);
  assert.deepStrictEqual(result.expertLane.ran, ['devops', 'security']);
});

test('an expert that does not take part at review is selected but does not review', async () => {
  const { calls, result } = await loadWorkflow(REVIEW)(base({ available: [...AVAILABLE, planOnly], experts: ['planonlyfixture'] }), clean);
  assert.deepStrictEqual(lensCalls(calls).map((c) => c.label), CORE);
  assert.deepStrictEqual(result.expertLane.selected, ['planonlyfixture']);
  assert.deepStrictEqual(result.expertLane.ran, []);
});

test('duplicates in the plan collapse to one run', async () => {
  const { calls } = await loadWorkflow(REVIEW)(base({ experts: ['security', 'security'] }), rechecking());
  assert.strictEqual(lensCalls(calls).filter((c) => c.label === 'security').length, 1);
});

test('a comma-separated plan list is read the same way as an array', async () => {
  const { calls } = await loadWorkflow(REVIEW)(base({ experts: 'security' }), rechecking());
  assert.deepStrictEqual(lensCalls(calls).map((c) => c.label), [...CORE, 'security']);
});

test('expertsOnly runs just the experts: no core lens, and a clean "nothing applies" when none are selected', async () => {
  const only = await loadWorkflow(REVIEW)(base({ expertsOnly: true, experts: ['security'] }), clean);
  assert.deepStrictEqual(lensCalls(only.calls).map((c) => c.label), ['security']);

  const none = await loadWorkflow(REVIEW)(base({ expertsOnly: true }), rechecking());
  assert.strictEqual(none.result.ok, true, 'no expert applying is a result, not "every lens failed"');
  assert.strictEqual(none.calls.filter((c) => c.phase === 'Lenses').length, 0);
  assert.match(none.result.summary, /no expert applies/i);
});

// ---- findings and failures -------------------------------------------------

test('expert findings flow through the same verify and merge path as other lenses', async () => {
  const respond = (call) => {
    if (call.label === 'recheck') return answer();
    if (call.phase === 'Lenses') {
      return call.label === 'security' ? { lensVerdict: 'one injection', findings: [finding()] } : clean(call);
    }
    return { verdicts: [{ index: 0, verdict: 'confirmed', reason: 'reachable from the CLI' }] };
  };
  const { result, calls } = await loadWorkflow(REVIEW)(base({ experts: ['security'] }), respond);
  const verify = calls.filter((c) => c.phase === 'Verify');
  assert.strictEqual(verify.length, 1);
  assert.ok(verify[0].prompt.includes('user input reaches a shell command'), 'skeptic is shown the expert finding');
  assert.strictEqual(result.findings.length, 1);
  assert.strictEqual(result.findings[0].lens, 'security');
});

test('an expert that fails is reported as not run, never as a clean review', async () => {
  const respond = (call) => {
    if (call.label === 'recheck') return answer();
    if (call.label === 'security') throw new Error('agent type uw-expert-security not found');
    return clean(call);
  };
  const { result } = await loadWorkflow(REVIEW)(base({ experts: ['security'] }), respond);
  assert.deepStrictEqual(result.failedLenses, ['security']);
  assert.deepStrictEqual(result.expertLane.failed, ['security']);
  assert.deepStrictEqual(result.expertLane.ran, [], 'a failed expert leaves no evidence of having reviewed');
  assert.match(result.summary, /security did not run/);
  assert.doesNotMatch(result.summary, /Every lens ran/);
});

test('the pre-existing optional security LENS still works when no expert is selected: a plain reviewer reading the diff with git', async () => {
  const { calls, result } = await loadWorkflow(REVIEW)(base({ lenses: 'security', range: 'main..HEAD' }), rechecking());
  assert.strictEqual(result.ok, true);
  const sec = lensCalls(calls).find((c) => c.label === 'security');
  assert.ok(sec, 'the security lens ran');
  assert.strictEqual(sec.agentType, 'uw-reviewer');
  assert.ok(sec.prompt.includes('git diff main..HEAD'));
  assert.ok(!/undefined|references|domain expert/.test(sec.prompt), 'no expert text and no unset values in a plain lens prompt');
});

test('asking for the lens and the expert of the same name runs only the expert', async () => {
  const { calls } = await loadWorkflow(REVIEW)(base({ lenses: 'security', experts: ['security'] }), rechecking());
  const secs = lensCalls(calls).filter((c) => c.label === 'security');
  assert.strictEqual(secs.length, 1);
  assert.strictEqual(secs[0].agentType, 'uw-expert-security');
});

test('the result carries everything `experts.js record` needs, and nothing the model wrote', async () => {
  const { result } = await loadWorkflow(REVIEW)(base({ experts: ['security'] }), rechecking());
  assert.deepStrictEqual(Object.keys(result.expertLane).sort(), ['available', 'concerns', 'concernsDropped', 'failed', 'findings', 'generalRan', 'ran', 'selected', 'skillsDropped', 'skillsLoaded', 'stage'].sort());
  assert.strictEqual(result.expertLane.stage, 'review');
  assert.deepStrictEqual(result.experts, result.expertLane.selected);
});

// `record` clears the earlier blockers of these lenses, so a lens that returned nothing must not be among them.
test('the lane names the general lenses that answered, and no other', async () => {
  const failing = (label) => (call) => {
    if (call.label === 'recheck') return answer();
    if (call.label.split(':').includes(label)) throw new Error('no answer');
    return clean(call);
  };
  for (const lens of ['correctness', 'security']) {
    const { result } = await loadWorkflow(REVIEW)(base({ experts: ['security'] }), failing(lens));
    assert.deepStrictEqual(result.failedLenses, [lens]);
    assert.deepStrictEqual(result.expertLane.generalRan, CORE.filter((n) => n !== lens), `with ${lens} not answering`);
  }
});

// ---- what the lane carries for the commit gate: the expert's open findings ----------------

const verdictFor = (map) => (call) => {
  if (call.label === 'recheck') return answer();
  if (call.phase === 'Lenses') {
    if (call.label === 'security') return { lensVerdict: 'two issues', findings: [finding({ what: 'admin bypass' }), finding({ what: 'order logged', line: 21, confidence: 'medium' })] };
    if (call.label === 'correctness') return { lensVerdict: 'one', findings: [finding({ what: 'off by one', file: 'src/other.js' })] };
    return clean(call);
  }
  // the skeptic: the verdicts are given by finding text, in the order the findings were numbered
  const numbered = JSON.parse(call.prompt.slice(call.prompt.indexOf('[\n'), call.prompt.lastIndexOf(']') + 1));
  return { verdicts: numbered.filter((f) => map[f.what]).map((f) => ({ index: f.index, verdict: map[f.what], reason: 'because' })) };
};

test('the lane carries the expert\'s confirmed findings, with their confidence and status, and none from the core lenses', async () => {
  const { result } = await loadWorkflow(REVIEW)(base({ experts: ['security'] }), verdictFor({ 'admin bypass': 'confirmed', 'order logged': 'confirmed', 'off by one': 'confirmed' }));
  assert.deepStrictEqual(result.expertLane.findings.map((f) => [f.expert, f.what, f.confidence, f.status]), [
    ['security', 'admin bypass', 'high', 'confirmed'],
    ['security', 'order logged', 'medium', 'confirmed'],
  ]);
  assert.ok(result.findings.some((f) => f.lens === 'correctness'), 'the core finding is still reported, just not carried as the expert\'s');
});

test('a finding the skeptic refuted is not carried: it is not open', async () => {
  const { result } = await loadWorkflow(REVIEW)(base({ experts: ['security'] }), verdictFor({ 'admin bypass': 'refuted', 'order logged': 'confirmed' }));
  assert.deepStrictEqual(result.expertLane.findings.map((f) => f.what), ['order logged']);
  assert.strictEqual(result.refuted.length, 1);
});

test('a finding the skeptic never ruled on is carried as unverified, so it cannot slip through silently', async () => {
  const { result } = await loadWorkflow(REVIEW)(base({ experts: ['security'] }), verdictFor({ 'order logged': 'confirmed' }));
  const admin = result.expertLane.findings.find((f) => f.what === 'admin bypass');
  assert.strictEqual(admin.status, 'unverified');
});

test('a review with no findings carries an empty list, which is a recordable "nothing open"', async () => {
  const { result } = await loadWorkflow(REVIEW)(base({ experts: ['security'] }), rechecking());
  assert.deepStrictEqual(result.expertLane.findings, []);
});

// ---- which changes call the security expert at review (its review-when) ------------------

const ex = require(path.join(PLUGIN, 'experts', 'experts.js'));
const diffAdding = (file, ...lines) => `diff --git a/${file} b/${file}\nnew file mode 100644\n--- /dev/null\n+++ b/${file}\n@@ -0,0 +1,${lines.length} @@\n${lines.map((l) => `+${l}`).join('\n')}\n`;
const picked = (file, ...lines) => ex.reviewExperts(list(PLUGIN).experts, ex.parseDiff(diffAdding(file, ...lines)));

test('review-when picks security for a changed Dockerfile or GitLab CI file, one case per glob', () => {
  for (const file of ['Dockerfile', 'docker/Dockerfile', 'Dockerfile.prod', 'api.dockerfile', '.gitlab-ci.yml', '.gitlab-ci.yaml']) {
    assert.ok(picked(file, 'FROM node:22').includes('security'), file);
  }
});

test('review-when picks security for an added IAM resource of AWS, Google or Azure, one case each', () => {
  for (const line of ['resource "aws_iam_role" "r" {', 'resource "google_project_iam_member" "m" {', 'resource "azurerm_role_assignment" "a" {']) {
    assert.ok(picked('infra/main.tf', line).includes('security'), line);
  }
});

test('review-when picks security for every alternative in the IAM group, Google iam_binding included', () => {
  for (const line of ['resource "aws_iam_policy" "p" {', 'resource "aws_iam_user" "u" {', 'resource "aws_iam_group" "g" {', 'resource "aws_iam_instance_profile" "i" {', 'resource "google_storage_bucket_iam_binding" "b" {']) {
    assert.ok(picked('infra/main.tf', line).includes('security'), line);
  }
});

test('review-when picks no security for a non-IAM .tf resource, or for documents about IAM or Docker', () => {
  assert.ok(!picked('infra/main.tf', 'resource "aws_s3_bucket" "b" {').includes('security'));
  assert.ok(!picked('docs/notes.md', 'resource "aws_iam_role" "r" {').includes('security'));
  assert.ok(!picked('docs/Dockerfile.md', 'How to build the image.').includes('security'));
});

test('Docker files that are not a Dockerfile still pick no security, but still pick devops', () => {
  for (const [file, line] of [['.dockerignore', 'node_modules'], ['docker-compose.yml', 'services:']]) {
    const got = picked(file, line);
    assert.ok(!got.includes('security'), file);
    assert.ok(got.includes('devops'), file);
  }
});
