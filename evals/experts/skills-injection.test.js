'use strict';

// Skills are chosen in code and pasted into the prompt. A model told to open the skill whose cue
// matched did not open it, in two runs out of two, so these tests pin the choice and the pasting.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
// Every temporary directory this file creates is removed when it exits (node --test runs each
// file in its own process); without this, each run left hundreds behind in the system temp folder.
{
  const made = [];
  const mkdtemp = fs.mkdtempSync;
  fs.mkdtempSync = (...args) => {
    const dir = mkdtemp(...args);
    made.push(dir);
    return dir;
  };
  process.on('exit', () => {
    for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
  });
}
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { loadWorkflow } = require('../security-expert/lib/run-workflow.js');

const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const ex = require(path.join(PLUGIN, 'experts', 'experts.js'));

const ALWAYS = ['surgical-change', 'simplification', 'engineering-principles'];
const names = (sel) => sel.skills.map((s) => s.name);

/** A unified diff that adds the given lines to each path. */
const diffOf = (files) =>
  Object.entries(files)
    .map(([f, lines]) => `diff --git a/${f} b/${f}\n--- a/${f}\n+++ b/${f}\n@@ -1,1 +1,${lines.length} @@\n${lines.map((l) => `+${l}`).join('\n')}`)
    .join('\n');
const select = (stage, files) => ex.selectSkills(PLUGIN, 'developer', stage, ex.parseDiff(diffOf(files)));
const review = (files) => select('review', files);
const build = (files) => select('build', files);
const CRAFT = ['python-craft', 'typescript-craft', 'react-craft', 'go-craft', 'rust-craft', 'java-craft'];

// ---- selection at review ----------------------------------------------------------

test('review: a TS or Python diff loads no craft and no always skill; build still loads them', () => {
  for (const f of ['web/src/Cart.tsx', 'app/pay.py']) {
    const r = names(review({ [f]: ['x = 1'] }));
    for (const s of [...CRAFT, ...ALWAYS]) assert.ok(!r.includes(s), `${f}: ${s}`);
  }
  assert.deepEqual(names(build({ 'app/pay.py': ['x = 1'] })), ['python-craft', ...ALWAYS]);
  assert.deepEqual(names(build({ 'web/src/Cart.tsx': ['x'] })), ['typescript-craft', 'react-craft', ...ALWAYS]);
});

test('build: a Go diff selects go-craft and the always skills, and no other language', () => {
  const n = names(build({ 'cmd/server/main.go': ['func main() {}'] }));
  assert.ok(n.includes('go-craft'));
  for (const a of ALWAYS) assert.ok(n.includes(a), a);
  for (const other of CRAFT.filter((c) => c !== 'go-craft')) assert.ok(!n.includes(other), other);
});

test('review: a docs-only diff selects no developer skill', () => {
  assert.deepEqual(names(review({ 'README.md': ['More words.'] })), []);
});

test('review: a changed lockfile or manifest selects dependency-discipline', () => {
  for (const f of ['package-lock.json', 'svc/go.sum', 'requirements-dev.txt', 'Cargo.toml']) {
    assert.ok(names(review({ [f]: ['x'] })).includes('dependency-discipline'), f);
  }
});

test('review: an added except line selects failure-handling; the same word in a removed line does not', () => {
  assert.ok(names(review({ 'app/pay.py': ['    except Exception:', '        pass'] })).includes('failure-handling'));
  const removedOnly = ex.parseDiff('diff --git a/app/pay.py b/app/pay.py\n--- a/app/pay.py\n+++ b/app/pay.py\n@@ -1,2 +1,1 @@\n-    except Exception:\n     x = 1\n');
  assert.ok(!names(ex.selectSkills(PLUGIN, 'developer', 'review', removedOnly)).includes('failure-handling'));
});

test('build: skills come in list order', () => {
  const change = ex.parseDiff(diffOf({ 'a.py': ['try:', 'except ValueError:'], 'b.go': ['x'] }));
  const all = ex.selectSkills(PLUGIN, 'developer', 'build', change);
  assert.deepEqual(names(all), ['failure-handling', 'python-craft', 'go-craft', ...ALWAYS]);
});

test('build: the pointer names the skill file itself, and readSkill still reads its body for the quote check', () => {
  const go = build({ 'x.go': ['x'] }).skills.find((s) => s.name === 'go-craft');
  const file = path.join(PLUGIN, 'experts', 'skills', 'go-craft', 'skill.md');
  assert.equal(path.resolve(go.path), path.resolve(file));
  const body = ex.readSkill(PLUGIN, 'go-craft').text;
  assert.equal(body, fs.readFileSync(file, 'utf8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim(), 'the body, without the frontmatter that only code reads');
  assert.ok(!body.startsWith('---') && body.startsWith('# '));
});

test('review: an expert with no skills list gets none, and no problem', () => {
  const sel = ex.selectSkills(PLUGIN, 'security', 'review', ex.parseDiff(diffOf({ 'a.go': ['x'] })));
  assert.deepEqual(sel, { skills: [], problems: [] });
});

// ---- prepare reads the saved diff, so a committed range selects too ---------------

function git(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
}

test('prepare: a main..HEAD review with nothing uncommitted still selects skills from the range', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uw-skills-'));
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 't');
  fs.writeFileSync(path.join(dir, 'README.md'), '# x\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  git(dir, 'checkout', '-q', '-b', 'feature');
  fs.writeFileSync(path.join(dir, 'main.go'), 'package main\n\nfunc main() { if err != nil { return } }\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'feature');
  const p = ex.prepare(dir, 'main..HEAD', PLUGIN);
  assert.deepEqual(p.files, ['main.go'], 'the files of the range (fault 20)');
  assert.ok(p.skills.developer.skills.some((s) => s.name === 'failure-handling'));
  assert.equal(p.skills.security, undefined, 'an expert with no skills is left out');
});

// ---- selection at build, from the plan -------------------------------------------

test('planPaths: backticked file names and slashed paths count; prose such as Node.js does not', () => {
  const found = ex.planPaths('Edit `go.mod` and `api/handler.go`, then src/web/Cart.tsx. Runs on Node.js, e.g. version 22.');
  assert.deepEqual(found.sort(), ['api/handler.go', 'go.mod', 'src/web/Cart.tsx'].sort());
});

test('brief --plan: the developer brief carries the skills its build.md selects, and loses its Skills section', () => {
  const b = ex.briefs(PLUGIN, { planText: 'Add a retry to `svc/client.go`.' });
  const dev = b.briefs.find((x) => x.name === 'developer');
  assert.ok(!/^## Skills/m.test(dev.text) && !dev.text.includes('experts/skills/'));
  assert.ok(dev.text.length < ex.BRIEF_BYTES);
  assert.deepEqual(dev.skills.map((s) => s.name), ['failure-handling', 'go-craft', ...ALWAYS]);
  assert.equal(b.note, '');
});

test('brief --plan: a plan that names no file selects only the always skills, and says so', () => {
  const b = ex.briefs(PLUGIN, { planText: 'Make the thing better.' });
  assert.deepEqual(b.briefs.find((x) => x.name === 'developer').skills.map((s) => s.name), ALWAYS);
  assert.match(b.note, /names no file/);
});

test('brief without a plan: no skills are attached, and the note says why', () => {
  const b = ex.briefs(PLUGIN);
  assert.equal(b.briefs.find((x) => x.name === 'developer').skills, undefined);
  assert.match(b.note, /no plan given/);
});

test('parseSkillsFile: stages in order, selectors parsed, plan lines bare, problems named', () => {
  const r = ex.parseSkillsFile('# Skills\n\n## plan\n\n- a\n\n## review\n\n- a (files: *.go)\n- b (always)\n- c\n\n## nonsense\n\n- d (always)\n');
  assert.deepEqual(r.stages.plan.map((x) => x.name), ['a']);
  assert.deepEqual(r.stages.review.map((x) => [x.name, x.selector.kind]), [['a', 'files'], ['b', 'always']]);
  assert.ok(r.problems.some((p) => /review: c has no/.test(p)) && r.problems.some((p) => /"## nonsense" is not a stage/.test(p)));
});

// ---- the workflows list the pointers they were given ------------------------------------

const SKILL = { name: 'go-craft', path: '/p/experts/skills/go-craft/skill.md', when: 'MARKER-GO-WHEN' };

test('build.js: skills on a brief reach the prompts after the brief, and the result names them', async () => {
  const responder = (call) =>
    call.label === 'write-tests' ? { filesWritten: ['t.test.js'], testsFailAsExpected: true, summary: 'w', testCommand: 'npm test' } : { green: true, filesChanged: ['a.go'], summary: 'done' };
  const { result, calls } = await loadWorkflow(path.join(PLUGIN, 'phases', 'build.js'))({ plan: 'PLAN-x.md', briefs: [{ name: 'developer', text: 'Brief body.', skills: [SKILL, { name: 'bad' }] }] }, responder);
  assert.deepEqual(result.skillsLoaded, ['go-craft']);
  for (const c of calls) {
    assert.ok(c.prompt.indexOf(SKILL.path) > c.prompt.indexOf('Brief body.'), c.label);
    assert.ok(c.prompt.includes('MARKER-GO-WHEN'), c.label);
    assert.match(c.prompt, /SKILLS for this change \(go-craft\)/);
  }
  const none = await loadWorkflow(path.join(PLUGIN, 'phases', 'build.js'))({ plan: 'PLAN-x.md', briefs: [{ name: 'developer', text: 'Brief body.' }] }, responder);
  assert.deepEqual(none.result.skillsLoaded, []);
  for (const c of none.calls) assert.ok(!c.prompt.includes('SKILLS for this change'));
});

test('review.js: the expert gets its own skill pointers listed, the lane records them, and an expert without any is told not to look', async () => {
  const available = ex.list(PLUGIN).experts;
  const args = { available, experts: ['developer', 'security'], diffFile: '.ultimate-workflow/review.diff', expertsDir: '/p/experts', skills: { developer: { skills: [SKILL] } } };
  const clean = (call) => (call.label === 'recheck' ? { experts: [] } : { findings: [], lensVerdict: `clean through ${call.label}` });
  const { result, calls } = await loadWorkflow(path.join(PLUGIN, 'phases', 'review.js'))(args, clean);
  const dev = calls.find((c) => c.label === 'developer');
  const sec = calls.find((c) => c.label === 'security');
  assert.match(dev.prompt, /SKILLS for this change \(go-craft\)[\s\S]*\/p\/experts\/skills\/go-craft\/skill\.md/);
  assert.ok(!sec.prompt.includes(SKILL.path));
  assert.match(sec.prompt, /No skill applies to this change/);
  assert.ok(!calls.find((c) => c.label === 'correctness').prompt.includes('SKILLS for this change'), 'core lenses get no skills');
  assert.deepEqual(result.expertLane.skillsLoaded, { developer: ['go-craft'], security: [] });
});

test('prepare: a user git config with no diff prefixes or forced colour still selects skills', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uw-skills-'));
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 't');
  git(dir, 'config', 'diff.noprefix', 'true');
  git(dir, 'config', 'color.diff', 'always');
  fs.writeFileSync(path.join(dir, 'README.md'), '# x\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  fs.writeFileSync(path.join(dir, 'lib.rs'), 'fn main() { x.unwrap_or(0); }\n');
  git(dir, 'add', '-A');
  for (const range of ['working', 'HEAD']) {
    const p = ex.prepare(dir, range === 'HEAD' ? 'HEAD' : 'working', PLUGIN);
    assert.ok(p.skills.developer.skills.some((s) => s.name === 'failure-handling'), range);
  }
});

test('review: a change that matches every developer skill gets all of them', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uw-skills-'));
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 't');
  fs.writeFileSync(path.join(dir, 'README.md'), '# x\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  // Every language at once, with error handling and a manifest.
  for (const f of ['a.py', 'b.tsx', 'c.go', 'd.rs', 'e.java']) fs.writeFileSync(path.join(dir, f), 'try { x } catch (e) {}\n');
  fs.writeFileSync(path.join(dir, 'package.json'), '{}\n');
  const p = ex.prepare(dir, 'working', PLUGIN);
  assert.ok(!(p.skillProblems || []).some((m) => /left out/.test(m)), JSON.stringify(p.skillProblems));
  const names = p.skills.developer.skills.map((s) => s.name);
  for (const n of ['failure-handling', 'dependency-discipline']) assert.ok(names.includes(n), n);
  const clean = (call) => (call.label === 'recheck' ? { experts: [] } : { findings: [], lensVerdict: 'clean' });
  const { result } = await loadWorkflow(path.join(PLUGIN, 'phases', 'review.js'))(
    { available: ex.list(PLUGIN).experts, experts: ['developer'], diffFile: 'd', expertsDir: '/p', skills: p.skills },
    clean
  );
  assert.deepEqual(result.expertLane.skillsLoaded.developer, names);
});

// ---- plan: a selection question, because no code can see the draft --------------

test('skills --stage plan: each planning expert offers the skills its plan.md lists, with a headline and the path', () => {
  const k = ex.planSkills(PLUGIN);
  assert.deepEqual(k.problems, []);
  assert.deepEqual(k.skills.developer.map((s) => s.name), ['engineering-principles', 'telemetry-in-code', 'web-performance', 'dependency-discipline', 'failure-handling']);
  for (const s of k.skills.developer) {
    assert.equal(s.headline, ex.readSkill(PLUGIN, s.name).meta.description, 'the headline is the skill\'s own description');
    assert.equal(s.path, path.join(PLUGIN, 'experts', 'skills', s.name, 'skill.md').replace(/\\/g, '/'));
    assert.equal('text' in s, false);
  }
  assert.deepEqual(k.skills.security.map((s) => s.name), ['personal-data-exposure']);
});

const PLAN_MD = '---\nplan_confirmed: false\n---\n# Plan\n\nAdd a retry around the payment call.\n';
const OFFER = { developer: [{ name: 'failure-handling', headline: 'load when the plan adds retries', path: '/p/experts/skills/failure-handling/skill.md' }, { name: 'dependency-discipline', headline: 'load when deps change', path: '/p/experts/skills/dependency-discipline/skill.md' }] };
const planRun = (args, select) =>
  loadWorkflow(path.join(PLUGIN, 'phases', 'plan.js'))(
    { feature: 'retry payments', available: ex.list(PLUGIN).experts, expertsDir: '/p/experts', ...args },
    (call) => {
      if (call.label.startsWith('plan:')) return { summary: 's', constraints: [], risks: [], questions: [] };
      if (call.label === 'synthesise') return { planMarkdown: PLAN_MD, openQuestions: [], deviations: [], ...select(call) };
      return { slice: 's', patterns: [], reusable: [], constraints: [], notCovered: 'n' };
    }
  );

test('plan: the synthesis call is offered the skills with headlines, and only the chosen path reaches the expert', async () => {
  let asked = null;
  const { result, calls } = await planRun({ skills: OFFER }, (call) => {
    asked = call;
    return { experts: [{ name: 'developer', why: 'new retry' }], skills: [{ expert: 'developer', name: 'failure-handling', why: 'adds a retry' }] };
  });
  assert.match(asked.prompt, /expert developer, skill failure-handling: load when the plan adds retries/);
  assert.ok(asked.schema.required.includes('skills'));
  const dev = calls.find((c) => c.label === 'plan:developer');
  assert.match(dev.prompt, /SKILLS for this plan \(failure-handling\)[\s\S]*\/p\/experts\/skills\/failure-handling\/skill\.md/);
  assert.ok(!dev.prompt.includes('dependency-discipline/skill.md'));
  assert.deepEqual(result.expertLane.skillsLoaded.developer, ['failure-handling']);
  assert.equal(result.expertLane.skillReasons.length, 1);
});

test('plan: a skill not on offer, or for an expert that does not take part, is reported and never listed', async () => {
  const { result, calls } = await planRun({ skills: OFFER }, () => ({
    experts: [{ name: 'developer', why: 'x' }],
    skills: [{ expert: 'developer', name: 'go-craft', why: 'x' }, { expert: 'security', name: 'failure-handling', why: 'x' }],
  }));
  assert.deepEqual(result.expertLane.ignoredSkills.sort(), ['developer/go-craft', 'security/failure-handling']);
  const dev = calls.find((c) => c.label === 'plan:developer');
  assert.match(dev.prompt, /No skill was chosen for this draft\. Do not open skill files\./);
  assert.deepEqual(result.expertLane.skillsLoaded.developer, []);
});

// 4.0.1: a run that forgot `skills` used to consult the experts with none, and nothing said so.
test('plan: with no skills passed, no expert is consulted and the lane says skills were missing', async () => {
  const { result, calls } = await planRun({}, () => ({ experts: [{ name: 'developer', why: 'x' }] }));
  assert.match(result.expertLane.skipped, /args\.skills was not passed/);
  assert.ok(!calls.some((c) => c.label.startsWith('plan:')));
});

test('plan: with an empty skills object, the question and the schema are what they were', async () => {
  let asked = null;
  const { result } = await planRun({ skills: {} }, (call) => {
    asked = call;
    return { experts: [{ name: 'developer', why: 'x' }] };
  });
  assert.ok(!/skill/i.test(asked.prompt));
  assert.ok(asked.schema.required.includes('experts') && !asked.schema.required.includes('skills'));
  assert.equal(result.expertLane.skillReasons, undefined);
});

// ---- quality: a build brief and test-craft at build and at tests ---------------------------

test('build: the quality brief joins the developer brief, and test-craft rides with it on every plan', () => {
  const b = ex.briefs(PLUGIN, { planText: 'Change `svc/pay.py`.' });
  const q = b.briefs.find((x) => x.name === 'quality');
  assert.ok(q, 'quality declares build');
  assert.ok(!q.text.includes('experts/skills/') && q.text.length < ex.BRIEF_BYTES);
  assert.deepEqual(q.skills.map((s) => s.name), ['test-craft']);
  const none = ex.briefs(PLUGIN, { planText: 'Make it better.' });
  assert.deepEqual(none.briefs.find((x) => x.name === 'quality').skills.map((s) => s.name), ['test-craft']);
});

test('skills --stage tests: test-craft is chosen for the quality expert from any plan', () => {
  const k = ex.testsSkills(PLUGIN, 'Add a refund endpoint in `api/refund.ts`.');
  assert.deepEqual(k.problems, []);
  assert.deepEqual(k.skills.quality.skills.map((s) => s.name), ['test-craft']);
  assert.equal(k.skills.security, undefined);
});

test('build.js: test-craft reaches the test-writing prompt once, with both briefs', async () => {
  const b = ex.briefs(PLUGIN, { planText: 'Change `svc/pay.py`.' }).briefs;
  const responder = (call) =>
    call.label === 'write-tests' ? { filesWritten: ['t.py'], testsFailAsExpected: true, summary: 'w', testCommand: 'pytest' } : { green: true, filesChanged: ['a.py'], summary: 'done' };
  const { result, calls } = await loadWorkflow(path.join(PLUGIN, 'phases', 'build.js'))({ plan: 'PLAN-x.md', briefs: b }, responder);
  const w = calls.find((c) => c.label === 'write-tests');
  assert.match(w.prompt, /STANDING BRIEF, from developer, quality/);
  const craft = b.flatMap((x) => x.skills).find((x) => x.name === 'test-craft');
  assert.equal(w.prompt.split(craft.path).length - 1, 1, 'the test-craft pointer is listed once');
  assert.ok(result.skillsLoaded.includes('test-craft') && result.skillsLoaded.includes('python-craft'));
});

test('record --stage tests: the plan file is left as it was', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uw-always-'));
  const plan = path.join(dir, 'PLAN-x.md');
  const text = '---\nplan_confirmed: true\n---\nbody\n';
  fs.writeFileSync(plan, text);
  const lane = { stage: 'tests', available: ex.list(PLUGIN).experts.map((e) => e.name), selected: ['quality'], ran: ['quality'], failed: [] };
  assert.deepEqual(ex.record(dir, 'tests', { ok: true, expertLane: lane }, { pluginRoot: PLUGIN }).recorded, ['quality']);
  assert.equal(fs.readFileSync(plan, 'utf8'), text);
});

test('selector: "!<glob>" leaves a file out of a files selector, and a selector of exclusions alone is refused', () => {
  const s = ex.parseSelector('files: *.py, !test_*.py');
  assert.equal(ex.matches(s, { files: ['app/pay.py'], text: '' }), true);
  assert.equal(ex.matches(s, { files: ['tests/test_pay.py'], text: '' }), false);
  assert.ok(ex.parseSelector('files: !*.py').error);
});

// ---- architect: aws-well-architected, chosen by file type or by AWS code in the added lines ----

const arch = (files) => names(ex.selectSkills(PLUGIN, 'architect', 'review', ex.parseDiff(diffOf(files))));

test('selector: "files: ...; added: ..." matches when either part does, and a bad part is reported', () => {
  const s = ex.parseSelector('files: *.tf; added: AWS::');
  assert.equal(s.kind, 'any');
  assert.equal(ex.parseSelector('files: *.tf; added: [unclosed').error !== undefined, true);
  assert.equal(ex.parseSelector('files: /a/b.tf; added: x').error !== undefined, true);
});

test('selector: a glob with a directory matches the whole path, * stays in one segment, **/ spans any depth', () => {
  const m = (sel, f) => ex.matches(ex.parseSelector(sel), { files: [f], text: '' });
  assert.equal(m('files: .github/workflows/*.yml', '.github/workflows/ci.yml'), true);
  assert.equal(m('files: .github/workflows/*.yml', './.github/workflows/ci.yml'), true);
  assert.equal(m('files: .github/workflows/*.yml', '.github/workflows/sub/ci.yml'), false);
  assert.equal(m('files: .github/workflows/*.yml', 'docs/.github/workflows/ci.yml'), false);
  assert.equal(m('files: .github/workflows/*.yml', 'ci.yml'), false);
  assert.equal(m('files: **/templates/*.yaml', 'charts/api/templates/deploy.yaml'), true);
  assert.equal(m('files: **/templates/*.yaml', 'templates/deploy.yaml'), true);
  assert.equal(m('files: *.yml', 'deep/dir/ci.yml'), true, 'a base-name glob still matches at any depth');
});

test('architect review: Terraform, CloudFormation and SAM files select aws-well-architected', () => {
  for (const f of ['infra/main.tf', 'envs/prod.tfvars', 'template.yaml', 'serverless.yml']) assert.deepEqual(arch({ [f]: ['x = 1'] }), ['aws-well-architected'], f);
});

test('architect review: AWS code in the added lines selects it in any file; other code does not', () => {
  assert.deepEqual(arch({ 'stack/app.ts': ["import * as sqs from 'aws-cdk-lib/aws-sqs';"] }), ['aws-messaging', 'aws-well-architected']);
  assert.deepEqual(arch({ 'svc/store.py': ['import boto3'] }), ['aws-well-architected']);
  assert.deepEqual(arch({ 'cfn/queue.yml': ['  Type: AWS::SQS::Queue'] }), ['aws-messaging', 'aws-well-architected']);
  assert.deepEqual(arch({ 'svc/handler.py': ['def handle(event):', '    return 1'] }), []);
  assert.deepEqual(arch({ 'README.md': ['Deployed on AWS.'] }), []);
});

test('architect plan: aws-well-architected is offered with its headline; the developer offers are unchanged', () => {
  const k = ex.planSkills(PLUGIN);
  const offered = k.skills.architect.map((s) => s.name);
  for (const n of ['lambda-event-sources', 'step-functions', 'caching-and-latency', 'aws-well-architected']) assert.ok(offered.includes(n), n);
  assert.match(k.skills.architect.find((s) => s.name === 'aws-well-architected').headline, /AWS infrastructure/);
  assert.equal(k.skills.developer.length, 5);
  assert.ok(offered.includes('alarms-and-slos'));
});

// ---- architect: the serverless skills load only on their own constructs ---------------------

test('architect review: an SQS event source mapping selects lambda-event-sources first, then aws-well-architected', () => {
  const n = arch({ 'infra/queue.tf': ['resource "aws_lambda_event_source_mapping" "orders" {', '  batch_size = 10'] });
  assert.deepEqual(n, ['lambda-event-sources', 'aws-well-architected']);
});

test('architect review: a Terraform change with no queue or workflow does not pull in the serverless skills', () => {
  assert.deepEqual(arch({ 'infra/bucket.tf': ['resource "aws_s3_bucket" "logs" {'] }), ['aws-well-architected']);
});

test('architect review: a state machine file or a saga selects step-functions', () => {
  assert.ok(arch({ 'flows/order.asl.json': ['{"StartAt": "Charge"}'] }).includes('step-functions'));
  assert.ok(arch({ 'svc/saga.py': ['    def compensate_charge(self):'] }).includes('step-functions'));
  assert.ok(arch({ 'flows/def.json': ['  "ErrorEquals": ["States.ALL"]'] }).includes('step-functions'));
});

test('architect review: a cache or CDN change selects caching-and-latency; a plain handler does not', () => {
  assert.ok(arch({ 'svc/cache.py': ['import redis', 'r = redis.Redis()'] }).includes('caching-and-latency'));
  assert.ok(arch({ 'infra/cdn.tf': ['resource "aws_cloudfront_distribution" "site" {'] }).includes('caching-and-latency'));
  assert.ok(!arch({ 'svc/handler.py': ['def handle(event):', '    return {"statusCode": 200}'] }).includes('caching-and-latency'));
});

test('architect review: tenant ids and row-level security select multi-tenancy; ordinary code does not', () => {
  assert.ok(arch({ 'svc/orders.py': ['    rows = db.query(Order).filter_by(tenant_id=ctx.tenant_id)'] }).includes('multi-tenancy'));
  assert.ok(arch({ 'db/001.sql': ['ALTER TABLE orders ENABLE ROW LEVEL SECURITY;'] }).includes('multi-tenancy'));
  assert.ok(arch({ 'db/002.sql': ["CREATE POLICY p ON orders USING (tenant = current_setting('app.tenant'));"] }).includes('multi-tenancy'));
  assert.ok(!arch({ 'svc/orders.py': ['    rows = db.query(Order).all()'] }).includes('multi-tenancy'));
});

test('architect review: queues, topics and buses select aws-messaging; API Gateway selects api-gateway', () => {
  assert.ok(arch({ 'infra/q.tf': ['resource "aws_sqs_queue" "orders" {'] }).includes('aws-messaging'));
  assert.ok(arch({ 'svc/pub.ts': ['await sns.send(new PublishCommand({ TopicArn, Message }));'] }).includes('aws-messaging'));
  assert.ok(arch({ 'infra/api.tf': ['resource "aws_apigatewayv2_api" "http" {'] }).includes('api-gateway'));
  assert.ok(!arch({ 'infra/bucket.tf': ['resource "aws_s3_bucket" "logs" {'] }).includes('aws-messaging'));
  assert.ok(!arch({ 'infra/bucket.tf': ['resource "aws_s3_bucket" "logs" {'] }).includes('api-gateway'));
});

test('architect review: a change touching many AWS areas gets every matching skill, most specific first', () => {
  const sel = ex.selectSkills(PLUGIN, 'architect', 'review', ex.parseDiff(diffOf({ 'a.tf': [
    'resource "aws_lambda_event_source_mapping" "x" {', 'resource "aws_sqs_queue" "q" {', 'resource "aws_sfn_state_machine" "y" {',
    'resource "aws_apigatewayv2_api" "z" {', 'tenant_id = var.t', 'resource "aws_elasticache_cluster" "c" {'] })));
  const total = sel.skills.reduce((n, s) => n + Buffer.byteLength(ex.readSkill(PLUGIN, s.name).text), 0);
  assert.ok(total > 40 * 1024, `${total} bytes: past the old 40 KB cap`);
  assert.equal(sel.skills[0].name, 'lambda-event-sources', 'the most specific first');
  assert.equal('dropped' in sel, false, 'there is no cap, so nothing is left out');
});

// ---- devops: skills by file type and construct; the build brief only for infrastructure work ----

const dev = (files) => names(ex.selectSkills(PLUGIN, 'devops', 'review', ex.parseDiff(diffOf(files))));

test('devops review: each skill is selected by its own files or constructs', () => {
  assert.deepEqual(dev({ 'infra/db.tf': ['resource "aws_db_instance" "main" {'] }), ['terraform-change-safety']);
  assert.deepEqual(dev({ 'template.yaml': ['  Type: AWS::Serverless::Function'] }), ['cloudformation-and-cdk']);
  assert.deepEqual(dev({ 'lib/app-stack.ts': ["import * as s3 from 'aws-cdk-lib/aws-s3';"] }), ['cloudformation-and-cdk']);
  assert.deepEqual(dev({ 'k8s/api.yaml': ['kind: Deployment', '        readinessProbe:'] }), ['kubernetes-manifests']);
  assert.deepEqual(dev({ 'charts/api/values.yaml': ['replicaCount: 2'] }), ['kubernetes-manifests']);
  assert.deepEqual(dev({ '.github/workflows/deploy.yml': ['    runs-on: ubuntu-latest'] }), ['pipelines-and-deploys']);
  assert.deepEqual(dev({ 'svc/flags.ts': ["import { OpenFeature } from '@openfeature/server-sdk';"] }), ['release-safety']);
  assert.deepEqual(dev({ 'Dockerfile': ['CMD node server.js'] }), ['containers']);
  assert.deepEqual(dev({ 'deploy/docker-compose.prod.yml': ['services:'] }), ['containers']);
});

test('devops review: near misses select nothing', () => {
  assert.deepEqual(dev({ 'svc/handler.py': ['def handle(event):', '    return 1'] }), [], 'plain application code');
  assert.deepEqual(dev({ 'config/app.yaml': ['timeout: 30', 'enabled: true'] }), [], 'a plain YAML config');
  assert.deepEqual(dev({ 'docs/ci.yml': ['runs-on: ubuntu-latest'] }), [], 'a workflow-looking file outside .github/workflows');
  assert.deepEqual(dev({ 'svc/store.py': ["table = boto3.resource('dynamodb').Table('orders')"] }), [], 'an AWS SDK call is the architect\'s, not a stack');
  assert.deepEqual(dev({ 'svc/log.ts': ['if (logger.isEnabled("debug")) {'] }), [], 'a boolean named enabled is not a feature flag');
  assert.deepEqual(dev({ 'db/q.sql': ['SELECT id FROM orders'] }), [], 'SQL FROM is not a Dockerfile');
});

test('devops build: the brief joins only when the plan names infrastructure; the developer brief is always there', () => {
  const app = ex.briefs(PLUGIN, { planText: 'Add a retry to `svc/client.go`.' });
  assert.ok(!app.briefs.some((b) => b.name === 'devops'), 'an application-only plan does not pay for the DevOps brief');
  assert.ok(app.skipped.includes('devops'));
  assert.ok(app.briefs.some((b) => b.name === 'developer'));
  const infra = ex.briefs(PLUGIN, { planText: 'Rename the queue in `infra/queue.tf` and add a deploy job in `.github/workflows/deploy.yml`.' });
  const d = infra.briefs.find((b) => b.name === 'devops');
  assert.ok(d, 'an infrastructure plan gets the DevOps brief');
  assert.deepEqual(d.skills.map((s) => s.name), ['terraform-change-safety', 'pipelines-and-deploys']);
  assert.ok(!d.text.includes('experts/skills/') && Buffer.byteLength(d.text) < ex.BRIEF_BYTES);
  assert.ok(infra.briefs.some((b) => b.name === 'developer'), 'the developer brief stays for mixed and CDK changes');
  const prose = ex.briefs(PLUGIN, { planText: 'Move the service into a Docker container image and ship it with GitHub Actions.' });
  assert.ok(prose.briefs.some((b) => b.name === 'devops'), 'a plan that describes the change without file names still selects it');
  assert.ok(!ex.briefs(PLUGIN).briefs.some((b) => b.name === 'devops'), 'with no plan there is nothing to select from');
});

test('devops review: a deleted or renamed infrastructure file still selects its skill', () => {
  const del = 'diff --git a/infra/db.tf b/infra/db.tf\ndeleted file mode 100644\n--- a/infra/db.tf\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-resource "aws_db_instance" "main" {\n-}\n';
  const ren = 'diff --git a/infra/old.tf b/infra/new.tf\nsimilarity index 100%\nrename from infra/old.tf\nrename to infra/new.tf\n';
  for (const d of [del, ren]) assert.deepEqual(names(ex.selectSkills(PLUGIN, 'devops', 'review', ex.parseDiff(d))), ['terraform-change-safety']);
});

test('devops build: the plan template and the repository plans for non-infrastructure work do not pull in the brief', () => {
  const template = fs.readFileSync(path.join(PLUGIN, 'skills', 'the-ultimate-workflow-guidelines', 'references', 'plan-template.md'), 'utf8');
  const appPlan = [
    '---', 'plan_confirmed: true', 'experts: [developer]', '---', '# Plan: retry the billing client',
    '## Files', '- `svc/billing/client.py`: add a bounded retry on 503.', '- `tests/test_client.py`: cases for 503 then 200, and 503 four times.',
    '## Verification', 'Run the unit tests; CI runs the same suite on every push. Deploy as usual after merge; rollback is the previous release.',
  ].join('\n');
  for (const [name, planText] of [['plan template', template], ['an application plan', appPlan]]) {
    assert.ok(ex.briefs(PLUGIN, { planText }).skipped.includes('devops'), name);
  }
});

// ---- softarch: contract compatibility and boundary tools ----

const sa = (files) => names(ex.selectSkills(PLUGIN, 'softarch', 'review', ex.parseDiff(diffOf(files))));

test('softarch review: each skill is selected by its own files or constructs', () => {
  assert.deepEqual(sa({ 'api/v1/orders.proto': ['  string id = 1;'] }), ['protobuf-compat']);
  assert.deepEqual(sa({ 'buf.yaml': ['breaking:'] }), ['protobuf-compat']);
  assert.deepEqual(sa({ 'api/openapi.yaml': ['      required: [id]'] }), ['schema-evolution']);
  assert.deepEqual(sa({ 'schema/app.graphql': ['type Order {'] }), ['schema-evolution']);
  assert.deepEqual(sa({ 'spec/api.yml': ['openapi: 3.1.0'] }), ['schema-evolution'], 'an OpenAPI file under another name, by its first line');
  assert.deepEqual(sa({ 'src/server.ts': ['const typeDefs = `type Query {'] }), ['schema-evolution'], 'a GraphQL schema in code');
  assert.deepEqual(sa({ '.importlinter': ['[importlinter:contract:layers]'] }), ['module-boundaries']);
  assert.deepEqual(sa({ 'libs/a/project.json': ['  "tags": ["scope:shared"]'] }), ['module-boundaries']);
  assert.deepEqual(sa({ 'pkg/a/main.go': ['import "example.com/app/internal/store"'] }), ['module-boundaries']);
  assert.deepEqual(sa({ 'src/main/java/module-info.java': ['    exports com.example.impl;'] }), ['module-boundaries']);
});

test('softarch review: near misses select nothing', () => {
  assert.deepEqual(sa({ 'src/types.ts': ['type Query = { id: string };'] }), [], 'a TypeScript type named Query');
  assert.deepEqual(sa({ 'package.json': ['  "version": "1.2.4",', '  "lodash": "^4.17.21"'] }), [], 'a dependency bump');
  assert.deepEqual(sa({ 'renovate.json': ['  "$schema": "https://docs.renovatebot.com/renovate-schema.json"'] }), [], 'a config file with a $schema');
  assert.deepEqual(sa({ 'svc/handler.py': ['def handle(event):', '    return 1'] }), [], 'plain application code');
});

test('softarch review: event schemas and the round-2 boundary keys select their skill', () => {
  assert.deepEqual(sa({ 'schemas/order.avsc': ['{"type": "record", "name": "Order"}'] }), ['event-schema-evolution']);
  assert.deepEqual(sa({ 'asyncapi.yaml': ['asyncapi: 3.0.0'] }), ['event-schema-evolution'], 'AsyncAPI moved from schema-evolution');
  assert.deepEqual(sa({ 'infra/registry.tf': ['  compatibility = "BACKWARD_TRANSITIVE"'] }), ['event-schema-evolution']);
  assert.deepEqual(sa({ 'pkg/x/hack.go': ['//go:linkname now runtime.nanotime'] }), ['module-boundaries']);
  assert.deepEqual(sa({ 'archunit.properties': ['freeze.refreeze=true'] }), ['module-boundaries']);
});

// ---- quality: tests, gates and evals ----

const qa = (files) => names(ex.selectSkills(PLUGIN, 'quality', 'review', ex.parseDiff(diffOf(files))));

test('quality review: test files select test-craft, runner configs and workflow test settings select test-gates', () => {
  assert.deepEqual(qa({ 'src/orders.test.ts': ['expect(total).toBe(231.25);'] }), ['test-craft']);
  assert.deepEqual(qa({ 'jest.config.js': ['  testMatch: ["**/*.spec.ts"],'] }), ['test-gates']);
  assert.deepEqual(qa({ '.github/workflows/ci.yml': ['      - run: pytest | tee out.txt'] }), ['test-gates']);
  assert.deepEqual(qa({ 'package.json': ['    "test": "jest --passWithNoTests"'] }), ['test-gates'], 'a zero-tests flag in a script');
  assert.deepEqual(qa({ 'evals/judge.py': ['JUDGE_PROMPT = "Compare A and B"'] }), ['test-craft', 'eval-integrity']);
});

test('quality review: near misses select nothing', () => {
  assert.deepEqual(qa({ 'src/handler.py': ['def handle(event):', '    return 1'] }), [], 'production code with no test words');
  assert.deepEqual(qa({ 'README.md': ['Run the tests with npm test.'] }), [], 'prose about tests');
});

// ---- security: CI workflows ----

const se = (files) => names(ex.selectSkills(PLUGIN, 'security', 'review', ex.parseDiff(diffOf(files))));

test('security review: workflows, composite actions and the actions lockfile select ci-workflow-security', () => {
  assert.deepEqual(se({ '.github/workflows/ci.yml': ['on: pull_request_target'] }), ['ci-workflow-security']);
  assert.deepEqual(se({ '.github/workflows/release.yaml': ['permissions: write-all'] }), ['ci-workflow-security']);
  assert.deepEqual(se({ '.github/actions/setup/action.yml': ['    - run: echo "${{ inputs.ref }}"'] }), ['ci-workflow-security']);
  assert.deepEqual(se({ '.github/workflows/actions.lock': ['actions/checkout: 0123abcd'] }), ['ci-workflow-security']);
});

test('security review: near misses select nothing', () => {
  assert.deepEqual(se({ 'src/auth.py': ['token = request.headers["Authorization"]'] }), [], 'source code is the review reference, not this skill');
  assert.deepEqual(se({ 'docs/ci.md': ['We use pull_request_target for labels.'] }), [], 'prose about CI');
  assert.deepEqual(se({ '.gitlab-ci.yml': ['script: make test'] }), [], 'GitLab is not covered by this skill');
});

test('architect review: Temporal workflow code selects step-functions', () => {
  const ar = (files) => names(ex.selectSkills(PLUGIN, 'architect', 'review', ex.parseDiff(diffOf(files))));
  assert.ok(ar({ 'worker/workflows.py': ['from temporalio import workflow'] }).includes('step-functions'));
  assert.ok(ar({ 'src/workflows.ts': ["import { proxyActivities } from '@temporalio/workflow';"] }).includes('step-functions'));
  assert.ok(ar({ 'worker/main.go': ['\t"go.temporal.io/sdk/workflow"'] }).includes('step-functions'));
});

// ---- frontend --------------------------------------------------------------------------

const fe = (files) => ex.selectSkills(PLUGIN, 'frontend', 'review', ex.parseDiff(diffOf(files)));

test('frontend review: a change that matches every review skill gets all six, with nothing dropped', () => {
  const sel = fe({
    'web/src/Composer.tsx': ['export const Composer = () => <button onClick={send}><SendIcon /></button>'],
    'web/src/composer.css': [
      '.bar { position: fixed; bottom: 0; height: 100vh; margin-left: 8px; transition: opacity 200ms; }',
      '.bar:hover { outline: none; }',
      '[dir="rtl"] .bar { margin-right: 8px; }',
    ],
  });
  assert.deepEqual(names(sel), ['semantics-and-aria', 'visual-accessibility', 'ui-on-real-data', 'responsive-and-devices', 'rtl-and-direction', 'motion']);
  assert.equal('dropped' in sel, false);
});

test('frontend review: a Go or Python change with words like "shortly", "transition" or "fixed" selects no frontend skill', () => {
  assert.deepEqual(names(fe({ 'svc/state.go': ['// the order will transition shortly; fixed in the next release', 'func (o *Order) Transition(to State) error {'] })), []);
  assert.deepEqual(names(fe({ 'svc/flow.py': ['# fixed: startle the worker shortly after the transition', 'def left_pad(s): return s', "token = os.getenv('TOKEN')"] })), []);
});

// 2026-10-29, by decision: physical sides alone no longer select it (ml-4 and left-2 loaded it on
// nearly every Tailwind diff of an app with no RTL support); a direction signal does.
test('frontend review: rtl-and-direction needs a direction signal, not physical sides alone', () => {
  assert.ok(!names(fe({ 'web/a.scss': ['.x { padding-right: 4px; }'] })).includes('rtl-and-direction'));
  assert.ok(!names(fe({ 'web/A.tsx': ['<div className="ml-4 left-2 text-left" />'] })).includes('rtl-and-direction'));
  for (const line of ['<html dir={dir}>', '[dir="rtl"] .x { padding-right: 4px; }', '.x { direction: rtl; }', '.x:dir(rtl) { left: 0; }', '<bdi>{name}</bdi>', '.x { unicode-bidi: isolate; }']) {
    assert.ok(names(fe({ 'web/a.tsx': [line] })).includes('rtl-and-direction'), line);
  }
});

test('frontend review: keyframes or a motion library select motion; a plain component does not', () => {
  assert.ok(names(fe({ 'web/a.css': ['@keyframes fade { from { opacity: 0 } }'] })).includes('motion'));
  assert.ok(names(fe({ 'web/A.tsx': ["import { AnimatePresence } from 'motion/react';"] })).includes('motion'));
  assert.ok(!names(fe({ 'web/A.tsx': ['export const A = () => <p>{name}</p>'] })).includes('motion'));
});

test('frontend: the taste skills are offered at plan and never selected at review or tests', () => {
  const offered = (ex.planSkills(PLUGIN).skills.frontend || []).map((s) => s.name);
  for (const s of ['motion-craft', 'interface-design', 'semantics-and-aria', 'rtl-and-direction']) assert.ok(offered.includes(s), s);
  const text = fs.readFileSync(path.join(PLUGIN, 'experts', 'frontend', 'skills.md'), 'utf8');
  const after = text.slice(text.indexOf('## tests'));
  for (const s of ['motion-craft', 'interface-design']) assert.ok(!after.includes(`- ${s}`), s);
  assert.ok(!/^## build/m.test(text), 'no build section, by decision');
});

// ---- genai -----------------------------------------------------------------------------

const gen = (files) => names(ex.selectSkills(PLUGIN, 'genai', 'review', ex.parseDiff(diffOf(files))));

test('genai review: each skill is chosen by its own code, and all four together fit the cap', () => {
  assert.deepEqual(gen({ 'agent/loop.py': ['from anthropic import Anthropic', 'resp = client.messages.create(model=m, max_tokens=1024, messages=msgs)'] }), ['model-calls']);
  assert.deepEqual(gen({ 'agent/loop.ts': ["  tool_choice: { type: 'auto' },", '  if (block.type === "tool_use") {'] }), ['agent-loops-and-tools']);
  assert.deepEqual(gen({ 'rag/index.py': ['vectors = embeddings.embed_documents(chunks)'] }), ['rag-retrieval']);
  assert.deepEqual(gen({ 'svc/ask.py': ["rt = boto3.client('bedrock-runtime')", 'rt.converse(modelId=mid, messages=m)'] }), ['bedrock-and-agentcore']);
  const all = ex.selectSkills(PLUGIN, 'genai', 'review', ex.parseDiff(diffOf({
    'agent/run.py': ['from anthropic import Anthropic', 'if block.type == "tool_use":', 'q = embed_query(text)', "rt = boto3.client('bedrock-runtime')"],
  })));
  assert.deepEqual(names(all), ['agent-loops-and-tools', 'model-calls', 'bedrock-and-agentcore', 'rag-retrieval']);
  assert.equal('dropped' in all, false);
});

test('genai review: ordinary application code, and a link to the vendor docs, select no genai skill', () => {
  assert.deepEqual(gen({ 'svc/orders.go': ['func (s *Server) Tools() []string { return s.tools }', '// see https://docs.anthropic.com for the API'] }), []);
  assert.deepEqual(gen({ 'README.md': ['Read more at docs.anthropic.com and in the Bedrock console.'] }), []);
});

// ---- observability and web performance (2026-10-22) -------------------------------------

test('architect review: alarm definitions select alarms-and-slos; a queue with no alarm does not', () => {
  assert.ok(arch({ 'infra/alarms.tf': ['resource "aws_cloudwatch_metric_alarm" "p99" {', '  treat_missing_data = "notBreaching"'] }).includes('alarms-and-slos'));
  assert.ok(arch({ 'ops/api.rules.yml': ['- alert: HighErrorRate'] }).includes('alarms-and-slos'));
  assert.ok(!arch({ 'infra/q.tf': ['resource "aws_sqs_queue" "jobs" {'] }).includes('alarms-and-slos'));
});

test('developer review: telemetry setup selects telemetry-in-code; ordinary logging calls and Counter do not', () => {
  assert.ok(names(review({ 'svc/app.py': ['logger = logging.getLogger(__name__)'] })).includes('telemetry-in-code'));
  assert.ok(names(review({ 'svc/trace.ts': ["import { trace } from '@opentelemetry/api';"] })).includes('telemetry-in-code'));
  const plain = names(review({ 'svc/count.py': ['from collections import Counter', 'seen = Counter(words)', 'logger.info("done")'] }));
  assert.ok(!plain.includes('telemetry-in-code'), plain.join(','));
});

test('developer review: a lazy main image selects web-performance; a backend file does not', () => {
  assert.ok(names(review({ 'app/page.tsx': ['<img src={hero} loading="lazy" />'] })).includes('web-performance'));
  assert.ok(!names(review({ 'svc/orders.go': ['func handle() {}'] })).includes('web-performance'));
});

test('developer review: a React diff with a catch, an image and telemetry setup gets every matching skill', () => {
  const sel = review({ 'app/page.tsx': ['try { load() } catch (e) { throw e }', '<img src={hero} loading="lazy" />', "import { trace } from '@opentelemetry/api';"] });
  assert.equal('dropped' in sel, false);
  assert.ok(names(sel).includes('web-performance') && names(sel).includes('telemetry-in-code'));
  assert.ok(names(sel).includes('failure-handling'));
});

// ---- privacy (2026-10-22) -----------------------------------------------------------

const sec = (files) => names(ex.selectSkills(PLUGIN, 'security', 'review', ex.parseDiff(diffOf(files))));
const dat = (files) => names(ex.selectSkills(PLUGIN, 'data', 'review', ex.parseDiff(diffOf(files))));

test('security review: a personal value reaching a sink selects personal-data-exposure; plain logging does not', () => {
  assert.ok(sec({ 'api/signup.ts': ['analytics.identify(user.email, { plan })'] }).includes('personal-data-exposure'));
  assert.ok(sec({ 'api/log.py': ['logger.info("signup", req.body)'] }).includes('personal-data-exposure'));
  assert.ok(sec({ 'web/sentry.ts': ['Sentry.init({ dsn, sendDefaultPii: true })'] }).includes('personal-data-exposure'));
  assert.deepEqual(sec({ 'svc/jobs.py': ['logger.info("job finished in %s", elapsed)'] }), []);
});

test('data review: soft deletes, lifecycle rules and a new personal column select erasure-and-retention; a plain column does not', () => {
  assert.ok(dat({ 'db/migrate/1.sql': ['ALTER TABLE users ADD COLUMN deleted_at timestamptz;'] }).includes('erasure-and-retention'));
  assert.ok(dat({ 'infra/bucket.tf': ['    noncurrent_version_expiration {'] }).includes('erasure-and-retention'));
  assert.ok(dat({ 'db/migrate/2.sql': ['ALTER TABLE users ADD COLUMN phone text;'] }).includes('erasure-and-retention'));
  assert.deepEqual(dat({ 'db/migrate/3.sql': ['ALTER TABLE orders ADD COLUMN total_cents integer;'] }), []);
});

test('architect review: on a mixed serverless change, alarms-and-slos loads after the serverless skills and aws-well-architected is no longer left out', () => {
  const sel = ex.selectSkills(PLUGIN, 'architect', 'review', ex.parseDiff(diffOf({ 'infra/main.tf': ['resource "aws_cloudwatch_metric_alarm" "x" {', 'resource "aws_sqs_queue" "q" {', 'resource "aws_lambda_event_source_mapping" "m" {', 'resource "aws_sfn_state_machine" "s" {'] })));
  assert.deepEqual(names(sel), ['lambda-event-sources', 'aws-messaging', 'step-functions', 'alarms-and-slos', 'aws-well-architected']);
  assert.equal('dropped' in sel, false);
});

test('review workflow: an expert finding keeps its basis and quote in the lane, and the prompt asks for them', async () => {
  const prompts = [];
  const call = (c) => {
    prompts.push(c);
    if (c.label === 'recheck') return { experts: [] };
    if (c.label === 'developer') return { lensVerdict: 'one', findings: [{ file: 'a.py', line: 1, what: 'x', howItFails: 'y', confidence: 'medium', basis: 'skill:failure-handling', basisQuote: 'quoted words' }] };
    if (Array.isArray(c.schema && c.schema.required) && c.schema.required.includes('verdicts')) return { verdicts: [{ index: 0, verdict: 'confirmed', reason: 'r' }] };
    return { findings: [], lensVerdict: 'clean' };
  };
  const { result } = await loadWorkflow(path.join(PLUGIN, 'phases', 'review.js'))(
    { available: ex.list(PLUGIN).experts, experts: ['developer'], diffFile: 'd', expertsDir: '/p', skills: {} },
    call
  );
  const f = result.expertLane.findings.find((x) => x.expert === 'developer');
  assert.ok(f, JSON.stringify(result.expertLane.findings));
  assert.strictEqual(f.basis, 'skill:failure-handling');
  assert.strictEqual(f.basisQuote, 'quoted words');
  const asked = prompts.find((c) => c.label === 'developer');
  assert.match(JSON.stringify(asked), /basisQuote/, 'the expert is told to give the basis and quote');
});

// ---- skills are pointers: { name, path, when } and a Read, never the text ------------------------

const SKILLS_DIR = path.join(PLUGIN, 'experts', 'skills');
const sentences = (text) => String(text).replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/);
const slices80 = (body) => {
  const out = [];
  for (let i = 0; i + 80 <= body.length; i += 80) out.push(body.slice(i, i + 80));
  return out;
};

test('selectSkills returns exactly { name, path, when }: an absolute forward-slash path that exists, and the skill\'s own description', () => {
  const sel = build({ 'cmd/server/main.go': ['func main() {}'] });
  assert.ok(sel.skills.length > 0, 'the change matches real selectors');
  for (const s of sel.skills) {
    assert.deepEqual(Object.keys(s).sort(), ['name', 'path', 'when'], s.name);
    assert.ok(path.isAbsolute(s.path) && !s.path.includes('\\'), `${s.name}: ${s.path}`);
    assert.ok(s.path.endsWith(`experts/skills/${s.name}/skill.md`), s.path);
    assert.ok(fs.existsSync(s.path), `${s.path} exists`);
    assert.equal(s.when, ex.readSkill(PLUGIN, s.name).meta.description);
  }
});

test('selectSkills names are those of today for a files: change, an added: change and an always-only change', () => {
  const table = {
    files: [{ 'cmd/main.go': ['x'] }, ['go-craft', ...ALWAYS]],
    added: [{ 'a.py': ['try:', 'except ValueError:'] }, ['failure-handling', 'python-craft', ...ALWAYS]],
    always: [{ 'README.md': ['x'] }, [...ALWAYS]],
  };
  for (const [kind, [files, expected]] of Object.entries(table)) assert.deepEqual(names(build(files)), expected, kind);
});

test('selectSkills: an unreadable skill stays in problems; there is no dropped field and no byte cap', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'uw-skills-root-'));
  fs.mkdirSync(path.join(root, 'experts', 'developer'), { recursive: true });
  fs.mkdirSync(path.join(root, 'experts', 'skills', 'go-craft'), { recursive: true });
  fs.copyFileSync(path.join(SKILLS_DIR, 'go-craft', 'skill.md'), path.join(root, 'experts', 'skills', 'go-craft', 'skill.md'));
  fs.writeFileSync(path.join(root, 'experts', 'developer', 'skills.md'), '# Skills: developer\n\n## build\n\n- missing-skill (files: *.go)\n- go-craft (files: *.go)\n');
  const change = ex.parseDiff(diffOf({ 'a.go': ['x'] }));
  const sel = ex.selectSkills(root, 'developer', 'build', change, 1);
  assert.deepEqual(sel.skills.map((s) => s.name), ['go-craft'], 'a cap of one byte drops nothing');
  assert.equal('dropped' in sel, false);
  assert.deepEqual(sel.problems, ['developer/skills.md names missing-skill, which cannot be read']);
});

test('skillBlock: the review prompt lists each pointer once with its when-line, tells the agent to Read them, and holds no skill text', async () => {
  const sel = ex.selectSkills(PLUGIN, 'developer', 'review', ex.parseDiff(diffOf({ 'package-lock.json': ['x'] })));
  assert.ok(sel.skills.length > 0);
  const args = { available: ex.list(PLUGIN).experts, experts: ['developer'], diffFile: '.ultimate-workflow/review.diff', expertsDir: '/p/experts', skills: { developer: { skills: sel.skills } } };
  const clean = (call) => (call.label === 'recheck' ? { experts: [] } : { findings: [], lensVerdict: `clean through ${call.label}` });
  const { result, calls } = await loadWorkflow(path.join(PLUGIN, 'phases', 'review.js'))(args, clean);
  const prompt = calls.find((c) => c.label === 'developer').prompt;
  assert.deepEqual(result.expertLane.skillsLoaded.developer, sel.skills.map((s) => s.name), 'the pointers are not dropped');
  for (const s of sel.skills) {
    assert.equal(prompt.split(s.path).length - 1, 1, `${s.path} appears once`);
    assert.ok(prompt.includes(s.when), `${s.name} has its when-line`);
    for (const slice of slices80(ex.readSkill(PLUGIN, s.name).text)) assert.ok(!prompt.includes(slice), `${s.name} body is not in the prompt`);
  }
  assert.ok(sentences(prompt).some((t) => /\bRead\b/.test(t) && /before/i.test(t) && /finding/i.test(t)), 'a sentence tells the agent to Read the paths before it looks for findings');
  assert.ok(!/do not open other skill files/i.test(prompt), 'the prompt does not ban opening the listed files');
});

test('plan.js: the expert prompt holds each chosen path and no ban on opening skill files', async () => {
  const picked = ['failure-handling', 'dependency-discipline'].map((name) => ({ name, headline: ex.readSkill(PLUGIN, name).meta.description, when: ex.readSkill(PLUGIN, name).meta.description, path: path.join(SKILLS_DIR, name, 'skill.md').replace(/\\/g, '/') }));
  const { calls } = await loadWorkflow(path.join(PLUGIN, 'phases', 'plan.js'))(
    { feature: 'retry payments', available: ex.list(PLUGIN).experts, expertsDir: '/p/experts', skills: { developer: picked } },
    (call) => {
      if (call.label.startsWith('plan:')) return { summary: 's', constraints: [], risks: [], questions: [] };
      if (call.label === 'synthesise') {
        return { planMarkdown: '---\nplan_confirmed: false\n---\n# Plan\n', openQuestions: [], deviations: [], experts: [{ name: 'developer', why: 'new retry' }], skills: picked.map((p) => ({ expert: 'developer', name: p.name, why: 'x' })) };
      }
      return { slice: 's', patterns: [], reusable: [], constraints: [], notCovered: 'n' };
    }
  );
  const dev = calls.find((c) => c.label === 'plan:developer');
  for (const p of picked) {
    assert.ok(dev.prompt.includes(p.path), `${p.name} path is in the prompt`);
    for (const slice of slices80(ex.readSkill(PLUGIN, p.name).text)) assert.ok(!dev.prompt.includes(slice), `${p.name} body is not in the prompt`);
  }
  assert.ok(!/do not open other skill files/i.test(dev.prompt), 'the prompt does not ban opening the listed files');
});

test('the eval harness still pastes: an expert arm task holds the body of each selected skill, and never undefined', () => {
  const run = require('./eval/lib/run.js');
  const diff = diffOf({ 'package-lock.json': ['x'] });
  const sel = ex.selectSkills(PLUGIN, 'developer', 'review', ex.parseDiff(diff));
  assert.ok(sel.skills.length > 0);
  const task = run.reviewerTask({ arm: { kind: 'expert', expert: 'developer', label: 'dev' }, run: 1, cases: [{ id: 'c1', summary: 's', diff }], diffDir: '/d', resultFile: '/r.json', ctx: { plugin: PLUGIN } });
  for (const s of sel.skills) assert.ok(task.includes(ex.readSkill(PLUGIN, s.name).text), `${s.name} body is pasted`);
  assert.ok(!task.includes('undefined'));
});
