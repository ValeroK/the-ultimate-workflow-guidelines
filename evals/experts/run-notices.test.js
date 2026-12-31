'use strict';

// PLAN-run-faults.md, card 10 (goals G3, G4 and G6): a held decision and each stop of a run reach the report, with the
// command that acts on it (5.7.0: the plugin sends no notice of its own; the host says when the session waits). Then the
// run's shell commands, which take names with shell syntax as literal text.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const h = require('./lib/run-harness.js');
const { loadWorkflow } = require('../security-expert/lib/run-workflow.js');

const RUN = path.join(h.PLUGIN, 'phases', 'run.js');

const source = (value) => `module.exports = ${value};\n`;
const testOf = (name, value) => `const test = require('node:test');\nconst assert = require('node:assert');\ntest('${name} is ${value}', () => assert.strictEqual(require('../src/${name}.js'), ${value}));\n`;
const typeTest = (name) => `const test = require('node:test');\nconst assert = require('node:assert');\ntest('${name} loads', () => assert.ok(require('../src/${name}.js')));\n`;
// Fails after card a until src/c.js says "agreed". It imports nothing, so only a full run meets it.
const WHOLE = "const test = require('node:test');\nconst assert = require('node:assert');\nconst fs = require('node:fs');\ntest('whole', () => {\n  if (fs.readFileSync('src/a.js', 'utf8').includes('2')) assert.match(fs.readFileSync('src/c.js', 'utf8'), /agreed/);\n});\n";
const FILES = { 'src/a.js': source(1), 'src/b.js': source(1), 'src/c.js': source("'broken'"), 'src/d.js': source(1), 'lib/out.js': source(1), 'test/b.test.js': typeTest('b'), 'test/c.test.js': typeTest('c'), 'test/whole.test.js': WHOLE };
const GREEN_FILES = { ...FILES, 'test/whole.test.js': "require('node:test')('whole', () => {});\n" };
const FRONT = { test_command: 'node --test', test_related_command: 'node --test {tests}' };
const CARD = { name: 'a', paths: ['src/a.js', 'src/b.js', 'src/c.js', 'test/a.test.js'] };
const SECOND = { name: 'b', paths: ['src/d.js', 'test/d.test.js'] };
const WORK = { tests: { 'test/a.test.js': testOf('a', 2) }, code: { 'src/a.js': source(2) } };
const WORK_B = { tests: { 'test/d.test.js': testOf('d', 2) }, code: { 'src/d.js': source(2) } };
const MAJOR = { decisions: [{ what: 'added a dependency', why: 'it is needed', major: true }] };
const finding = { file: 'src/b.js', line: 1, what: 'a fault', howItFails: 'it gives the wrong value', confidence: 'high', severity: 'high' };
const diagnosis = { cause: 'the branch does not agree with itself', signature: 'whole', suggestedFix: 'make c agree', confidence: 'high', kind: 'fix' };
const isReviewFix = (agent) => /^review-fix:\d+$/.test(agent.label);
const isFullFix = (agent) => /^full-suite:fix-\d+$/.test(agent.label);
const isDiagnose = (agent) => /^full-suite.*:diagnose$/.test(agent.label);
const fixes = (agent, files, extra = {}) => {
  const changed = agent.edit(files);
  return h.built(agent.verify({ targeted: 'node --test' }), changed, extra);
};
const refuseCommits = (agent) => fs.writeFileSync(path.join(agent.world.main.dir, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\necho refused by the hook >&2\nexit 1\n', { mode: 0o755 });

function setup({ files = FILES, cards = [CARD] } = {}) {
  const world = h.createWorld({ files });
  world.main.write(world.planFile, h.planText({ front: FRONT, cards }));
  world.confirm();
  world.main.commit('the confirmed plan');
  return world;
}

const models = ({ cards = { a: WORK }, findings = {}, override = null } = {}) => h.standardModels({
  cards,
  findings,
  override: async (agent) => {
    const own = override ? await override(agent) : undefined;
    if (own !== undefined) return own;
    return isDiagnose(agent) ? diagnosis : undefined;
  },
});

// ---- a held decision and each stop of the run ----

const TWO_HELD = { cards: { a: { ...WORK, answer: MAJOR }, b: { ...WORK_B, answer: MAJOR } } };

const STOPS = {
  'a stop in the card loop': { files: GREEN_FILES, plan: [CARD, SECOND], ...TWO_HELD, held: ['a', 'b'], card: 'b', reason: /two cards in a row/ },
  // A review fix that needs a decision stops the run only when it cannot be set aside: the ref `uw/held` blocks its branch.
  'a review-fix decision': { files: GREEN_FILES, findings: { correctness: [finding] }, reason: /needs a decision the plan does not state.*could not be set aside/, override: (agent) => (isReviewFix(agent) ? (agent.world.main.git('branch', 'uw/held', 'HEAD'), fixes(agent, { 'src/b.js': source(3) }, MAJOR)) : undefined) },
  'a refused commit of a review fix': { files: GREEN_FILES, findings: { correctness: [finding] }, reach: 'review-fix:commit', reason: /the fixes of the review could not be committed/, override: (agent) => (isReviewFix(agent) ? (refuseCommits(agent), fixes(agent, { 'src/b.js': source(3) })) : undefined) },
  // The one repair of the environment does not work here (rule 14), so the run stops.
  'an env diagnosis of the full suite': { reason: /nothing was changed to make it pass/, override: (agent) => {
    if (isDiagnose(agent)) return { ...diagnosis, kind: 'env' };
    return isFullFix(agent) ? { green: false, filesChanged: [], failureOutput: 'the service cannot be started', summary: 'cannot repair' } : undefined;
  } },
  // A new host that the plan does not name, which the fix agent does not declare (rule 27).
  'a sensitive change of a full-suite fix': { reason: /needs your decision/, override: (agent) => (isFullFix(agent) ? fixes(agent, { 'src/c.js': source("'agreed'"), 'src/b.js': source("'https://api.unplanned.test/x'") }) : undefined) },
  'a full-suite fix decision': { reason: /the fix needs a decision/, override: (agent) => (isFullFix(agent) ? fixes(agent, { 'src/c.js': source("'agreed'") }, MAJOR) : undefined) },
  'a refused commit of a full-suite fix': { reach: 'full-suite:commit', reason: /the fix of the full run could not be committed/, override: (agent) => (isFullFix(agent) ? (refuseCommits(agent), fixes(agent, { 'src/c.js': source("'agreed'") })) : undefined) },
};

for (const [name, row] of Object.entries(STOPS)) {
  test(`a held decision and each run stop reach the report with the command that acts on it: ${name}`, async () => {
    const world = setup({ files: row.files || FILES, cards: row.plan || [CARD] });
    const started = world.start();
    const done = await world.run(started, models({
      findings: row.findings || {},
      ...(row.cards ? { cards: row.cards } : {}),
      ...(row.override ? { override: row.override } : {}),
    }));
    const { result } = done;
    assert.match(String(result.stopped), row.reason, result.summary);
    if (row.reach) assert.ok(done.labels().includes(row.reach), done.labels().join(' '));
    assert.ok(!done.labels().some((l) => /notify/.test(l)), `no step sends a notice: ${done.labels().join(' ')}`);
    const report = world.main.read(world.finish(result).report);
    const stopped = report.split('\n').find((l) => l.startsWith('**The run stopped:**')) || '';
    assert.match(stopped, row.reason, report);
    for (const card of row.held || []) {
      assert.match(report, new RegExp(`^- ${card} \\(needs-decision\\): needs a decision the plan does not state`, 'm'), report);
      assert.ok(report.includes(`Run: \`/ultimate-workflow:feature --resume ${card} --accept`), `the command of card ${card} is in the report:\n${report}`);
    }
    assert.ok(!fs.existsSync(path.join(world.main.dir, '.ultimate-workflow', 'run', 'f', 'notifications.md')), 'no notice file');
  });
}

// ---- the run's shell commands ----

// Names that a shell would read. Windows does not allow a double quote in a file name.
const QUOTE = process.platform === 'win32' ? '' : ' "dq"';
// A plan file name with a character that a shell reads between double quotes is refused by run-start (the test after
// the next one); every other name goes into the commands as it is.
const PLAN_DIR = "plans a;touch PWNED1; 'sq' & (x) #1";
const REFUSED_PLAN_DIRS = ['plans $(touch PWNED2)', 'plans `touch PWNED3`', ...(QUOTE ? ['plans";touch PWNED4;"'] : [])];
const CODE = `src/code $(touch PWNED3) \`touch PWNED4\`; 'sq'${QUOTE}.js`;
const NAMED_TEST = `test/named $(touch PWNED5);'sq' \`touch PWNED6\`.test.js`;
const SAFE_TEST = 'test/safe.test.js';
// Runs each test file it is given as its own program, so no name is read as a pattern.
const REL = "const { spawnSync } = require('child_process');\nfor (const f of process.argv.slice(2)) if (spawnSync(process.execPath, [require('path').resolve(f)], { stdio: 'inherit' }).status !== 0) process.exit(1);\n";
const ALL = "const fs = require('fs');\nconst { spawnSync } = require('child_process');\nfor (const f of fs.readdirSync('test')) if (spawnSync(process.execPath, [require('path').resolve('test', f)], { stdio: 'inherit' }).status !== 0) process.exit(1);\n";
const valueTest = (value) => `const test = require('node:test');\nconst assert = require('node:assert');\ntest('code', () => assert.ok(require(${JSON.stringify(`../${CODE}`)}) >= ${value}));\n`;
const safeTest = (title) => `require('node:test')('${title}', () => require('node:assert').ok(true));\n`;

test('names with shell syntax reach the run commands as literal text and run nothing', async () => {
  const world = h.createWorld({ files: { 'rel.js': REL, 'all.js': ALL, [CODE]: source(1), 'test/keep.test.js': safeTest('keep') } });
  world.planFile = `${PLAN_DIR}/PLAN-f.md`;
  world.main.write(world.planFile, h.planText({ front: { test_command: 'node all.js', test_related_command: 'node rel.js {tests}' }, cards: [{ name: 'a', paths: ['src/**', 'test/**'] }] }));
  world.confirm();
  world.main.commit('the confirmed plan');
  const started = world.start();
  const args = JSON.parse(/^const EMBEDDED_ARGS = (.*)$/m.exec(fs.readFileSync(started.scriptPath, 'utf8'))[1]);
  const verified = (agent, files, command = args.verify) => h.built(agent.sh(command), files);
  const red = (files) => ({ green: false, filesChanged: files, failureOutput: 'still wrong', summary: 'red' });
  const done = await world.run(started, h.standardModels({
    findings: { correctness: [{ ...finding, file: CODE }] },
    override: (agent) => {
      if (agent.label === 'a:write-tests') {
        agent.edit({ [NAMED_TEST]: valueTest(2), [SAFE_TEST]: safeTest('first') });
        return { filesWritten: [NAMED_TEST, SAFE_TEST], testsFailAsExpected: true, testCommand: 'node rel.js', targetedCommand: 'node rel.js', summary: 'red' };
      }
      if (agent.label === 'a:attempt-1') return red([CODE]);
      if (agent.label === 'a:diagnose-1') return { ...diagnosis, signature: 'first' };
      if (agent.label === 'a:attempt-2') {
        agent.edit({ [CODE]: source(2), [SAFE_TEST]: safeTest('second') });
        return { ...verified(agent, [CODE, SAFE_TEST]), testEdits: [{ file: SAFE_TEST, planLine: 'card a works', why: 'the title' }] };
      }
      if (agent.label === 'review-fix:1') {
        agent.edit({ [CODE]: source(3) });
        return red([CODE]);
      }
      if (agent.label === 'review-fix:2') {
        agent.edit({ [CODE]: source(4) });
        return verified(agent, [CODE]);
      }
      return undefined;
    },
  }));
  const { result } = done;
  const made = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.name === '.git' ? [] : e.isDirectory() ? made(path.join(dir, e.name)) : [e.name]));
  assert.deepStrictEqual(made(world.root).filter((n) => n.startsWith('PWNED')), [], 'a name ran as a command');
  assert.deepStrictEqual(result.counts, { committed: 1 }, result.summary);
  assert.strictEqual(result.stopped, undefined, result.summary);
  assert.match(result.fullSuite.text, /^Full suite: passed/, result.summary);
  assert.deepStrictEqual(result.review.fixed.map((f) => f.file), [CODE], JSON.stringify(result.review));
  for (const label of ['a:tests-before', 'a:loop-1', 'a:close', 'review-fix:loop-1', 'review-fix:commit', 'full-suite:run']) assert.ok(done.commands.some((c) => c.label === label), `${label} did not run a command: ${done.commands.map((c) => c.label).join(' ')}`);
  for (const c of done.commands) assert.ok(c.status === 0 && (!c.json || c.json.ok !== false), `${c.label}: ${c.command}\n${c.stdout}${c.stderr}`);
  // Each name arrived whole, with no quote changed.
  const tracked = world.main.git('ls-files', '-z').split('\0').filter(Boolean);
  for (const name of [CODE, NAMED_TEST, SAFE_TEST, world.planFile]) assert.ok(tracked.includes(name), `${name} is not committed under its name: ${tracked.join(' | ')}`);
  assert.ok(Object.keys(JSON.parse(world.main.read('.ultimate-workflow/run/f/cards/a/tests-before.json'))).includes(NAMED_TEST), 'the guard read the test by its name');
  const changed = JSON.parse(world.main.read('.ultimate-workflow/run/f/test-changes.json')).filter((c) => c.file === SAFE_TEST);
  assert.deepStrictEqual(changed.map((c) => c.reason), ['the title'], 'the changed test and its reason are on record under its name');
});

test('a plan file name that a shell reads is refused by run-start, and nothing runs', () => {
  // (guard) The review fixes of part A made this refusal.
  for (const dir of REFUSED_PLAN_DIRS) {
    const world = h.createWorld({ files: { 'src/a.js': source(1) } });
    world.planFile = `${dir}/PLAN-f.md`;
    world.main.write(world.planFile, h.planText({ front: FRONT, cards: [{ name: 'a', paths: ['src/a.js'] }] }));
    world.confirm();
    world.main.commit('the confirmed plan');
    const refs = world.main.git('for-each-ref');
    const r = world.start({ refused: true });
    assert.strictEqual(r.answer.ok, false, dir);
    assert.match(r.answer.reason, /has a character that a shell reads/, dir);
    assert.strictEqual(world.main.git('for-each-ref'), refs, `${dir}: no branch is made`);
    assert.deepStrictEqual(fs.readdirSync(world.main.dir).filter((n) => n.startsWith('PWNED')), [], dir);
  }
});

test('a bad card name is refused before any command', async () => {
  for (const name of ['a;touch PWNED', '$(touch PWNED)', 'a b', "a'b", '-a']) {
    const args = { plan: 'PLAN-f.md', feature: 'f', cli: 'node experts.js', base: 'abc1234', cards: [{ name: 'ok', paths: ['a.js'] }, { name, paths: ['b.js'] }] };
    const { result, calls } = await loadWorkflow(RUN)(args, async () => null);
    assert.strictEqual(result.ok, false, `${name}: ${JSON.stringify(result)}`);
    assert.ok(result.error.includes(name), result.error);
    assert.deepStrictEqual(calls, [], name);
  }
});
