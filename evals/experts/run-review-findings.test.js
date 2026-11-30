'use strict';

// The confirmed findings of the review of PLAN-run-faults.md part A. The commands, git and the suites are real; only
// the model roles are fakes. A relay changes what the command runner copies back, for the answers that cannot be used.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const h = require('./lib/run-harness.js');
const cardsLib = require('../../.cursor-plugin/ultimate-workflow/experts/cards.js');
const experts = require('../../.cursor-plugin/ultimate-workflow/experts/experts.js');
const autopilot = require('../../.cursor-plugin/ultimate-workflow/experts/autopilot.js');

const source = (value) => `module.exports = ${value};\n`;
const testOf = (name, value) => `const test = require('node:test');\nconst assert = require('node:assert');\ntest('${name} is ${value}', () => assert.strictEqual(require('../src/${name}.js'), ${value}));\n`;
const typeTest = (name) => `const test = require('node:test');\nconst assert = require('node:assert');\ntest('${name} loads', () => assert.ok(require('../src/${name}.js')));\n`;
// Fails after card a until src/c.js says "agreed". It imports nothing, so only a full run meets it.
const WHOLE = "const test = require('node:test');\nconst assert = require('node:assert');\nconst fs = require('node:fs');\ntest('whole', () => {\n  if (fs.readFileSync('src/a.js', 'utf8').includes('2')) assert.match(fs.readFileSync('src/c.js', 'utf8'), /agreed/);\n});\n";
const FILES = { 'src/a.js': source(1), 'src/b.js': source(1), 'src/c.js': source("'broken'"), 'test/b.test.js': typeTest('b'), 'test/c.test.js': typeTest('c'), 'test/whole.test.js': WHOLE };
const GREEN_FILES = { ...FILES, 'test/whole.test.js': "require('node:test')('whole', () => {});\n" };
const FRONT = { test_command: 'node --test', test_related_command: 'node --test {tests}' };
const CARD = { name: 'a', paths: ['src/a.js', 'src/b.js', 'src/c.js', 'src/partial.js', 'test/**'] };
const WORK = { tests: { 'test/a.test.js': testOf('a', 2) }, code: { 'src/a.js': source(2) } };
const AGREED = source("'agreed'");
const finding = (what, extra = {}) => ({ file: 'src/b.js', line: 1, what, howItFails: 'it gives the wrong value', confidence: 'high', severity: 'high', ...extra });
const said = (r) => `${r.stdout}${r.stderr}`;

function setup({ files = FILES, front = {}, cards = [CARD] } = {}) {
  const world = h.createWorld({ files });
  world.main.write(world.planFile, h.planText({ front: { ...FRONT, ...front }, cards }));
  world.confirm();
  world.main.commit('the confirmed plan');
  return { world, main: world.main };
}
const isReviewFix = (agent) => /^review-fix:\d+$/.test(agent.label);
const isFullFix = (agent) => /^full-suite:fix-\d+$/.test(agent.label);
const diagnosis = { cause: 'the branch does not agree with itself', signature: 'whole', suggestedFix: 'make c agree', confidence: 'high', kind: 'fix' };
const models = ({ cards = { a: WORK }, findings = {}, override = null } = {}) => h.standardModels({
  cards,
  findings,
  override: async (agent) => {
    const own = override ? await override(agent) : undefined;
    if (own !== undefined) return own;
    return /^full-suite.*:diagnose$/.test(agent.label) ? diagnosis : undefined;
  },
});
const go = (s, options = {}) => s.world.run(options.start || s.world.start(), models(options), options.run || {});
const fixes = (agent, files, extra = {}) => {
  const changed = agent.edit(files);
  return h.built(agent.verify({ targeted: 'node --test' }), changed, extra);
};
const staysRed = (agent, files) => {
  const changed = agent.edit(files);
  return { green: false, filesChanged: changed, failureOutput: 'still failing', summary: 'red' };
};
const finishedNotice = (s) => (s.world.finishLast(), s.main.read('.ultimate-workflow/run/f/notifications.jsonl').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((n) => n.kind === 'finished').pop());
function finishRun(world, result) {
  world.main.write('.ultimate-workflow/run/output.json', JSON.stringify({ result }));
  const r = world.cli(['run-finish', '--output', '.ultimate-workflow/run/output.json', '--plan', world.planFile]);
  assert.ok(r.json && r.json.ok === true, said(r));
  return world.main.read(r.json.report);
}
/** Every file below a folder, `.git` left out. */
const allFiles = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.name === '.git' ? [] : e.isDirectory() ? allFiles(path.join(dir, e.name)) : [path.join(dir, e.name)]));

// ---- the review on a resume ----

test('a resume that builds one more card reviews again: the earlier review does not stand for new code', async () => {
  const s = setup({ files: GREEN_FILES });
  const first = await go(s);
  assert.match(first.result.reviewedText, /^Reviewed by the experts/, first.result.reviewedText);
  finishRun(s.world, first.result);
  // The user adds a card, and confirms the plan again.
  const added = s.world.cli(['card-add', '--plan', 'PLAN-f.md', '--name', 'b', '--title', 'card b', '--paths', 'src/b.js, test/b2.test.js']);
  assert.strictEqual(added.status, 0, said(added));
  s.main.write('PLAN-f.md', s.main.read('PLAN-f.md').replace('## Tests\n', '## Tests\n\n### b: card b\n- card b works\n'));
  s.world.confirm();
  s.main.commit('one more card');
  const second = await go(s, { start: s.world.start({ resume: true }), cards: { b: { tests: { 'test/b2.test.js': testOf('b', 2) }, code: { 'src/b.js': source(2) } } } });
  assert.deepStrictEqual(second.result.counts, { committed: 1 }, second.result.summary);
  assert.ok(second.labels().includes('review:prepare'), second.labels().join(' '));
  assert.ok(second.result.review.runFiles.includes('src/b.js'), JSON.stringify(second.result.review.runFiles));
});

// ---- the fixes of the review ----

test('in a group, only the findings that the fix lists as resolved are fixed', async () => {
  const s = setup({ files: GREEN_FILES });
  const done = await go(s, {
    findings: { correctness: [finding('the first fault'), finding('the second fault')] },
    override: (agent) => (isReviewFix(agent) ? fixes(agent, { 'src/b.js': source(3) }, { resolved: [2] }) : undefined),
  });
  const call = done.calls.find((c) => c.label === 'review-fix:1');
  assert.ok(call.schema.required.includes('resolved'), 'the schema asks which findings are resolved');
  assert.match(call.prompt, /^1\. correctness at src\/b\.js:1: the first fault/m);
  assert.deepStrictEqual(done.result.review.fixed.map((f) => f.what), ['the second fault']);
  assert.strictEqual(done.result.reviewed.open, 1, done.result.reviewedText);
  assert.ok(done.labels().includes('review-fix:commit'), 'what was changed is committed');
  assert.strictEqual(s.main.show('HEAD', 'src/b.js'), source(3));
});

for (const [name, answer] of [
  ['names work in notDone', (agent) => fixes(agent, { 'src/b.js': source(3) }, { notDone: ['the second fault is left'], resolved: [1, 2] })],
  ['changed no file', (agent) => fixes(agent, {}, { resolved: [1, 2] })],
]) {
  test(`a green fix that ${name} leaves its findings open`, async () => {
    const s = setup({ files: GREEN_FILES });
    const done = await go(s, {
      findings: { correctness: [finding('the first fault'), finding('the second fault')] },
      override: (agent) => (isReviewFix(agent) ? answer(agent) : undefined),
    });
    assert.deepStrictEqual(done.result.review.fixed, [], JSON.stringify(done.result.review));
    assert.strictEqual(done.result.reviewed.open, 2, done.result.reviewedText);
    assert.strictEqual(done.result.stopped, undefined, done.result.summary);
    assert.deepStrictEqual(s.main.status().filter((l) => !/PLAN-f/.test(l)), [], 'nothing stays uncommitted');
  });
}

test('with held edits, a failing full run starts no diagnosis and no fix agent, and names the held files', async () => {
  const s = setup();
  const base = s.main.head();
  const done = await go(s, {
    findings: { correctness: [finding('a fault')] },
    override: (agent) => (isReviewFix(agent) ? staysRed(agent, { 'src/partial.js': source(0) }) : undefined),
  });
  assert.deepStrictEqual(done.labels().filter((l) => /^full-suite.*:(diagnose|fix-\d+|commit)$/.test(l)), [], done.labels().join(' '));
  assert.match(done.result.fullSuite.text, /^FULL SUITE NOT GREEN: the full run fails, and edits of a fix are uncommitted in the tree \(src\/partial\.js\)/, done.result.fullSuite.text);
  assert.ok(!s.main.git('log', '--name-only', '--format=', `${base}..HEAD`).includes('src/partial.js'));
});

test('a file name that holds shell text runs nothing in any command of the run', async () => {
  const evil = 'test/a $(touch CLAIMED) `touch TICKED`.test.js';
  const held = 'src/$(touch HELD).js';
  const dependency = 'z$(touch${IFS}BLOCKED)';
  const s = setup({ files: GREEN_FILES, cards: [CARD, { name: 'b', paths: ['src/other.js'], depends: ['a'] }] });
  // Run start refuses a depends that names no card, so the name goes into the staged script after it: the run's own
  // command for a blocked card must still take it as text.
  const started = s.world.start();
  const staged = fs.readFileSync(started.scriptPath, 'utf8');
  assert.ok(staged.includes('"depends":["a"]'), 'the staged script holds the depends of card b');
  fs.writeFileSync(started.scriptPath, staged.replace('"depends":["a"]', () => `"depends":${JSON.stringify([dependency])}`));
  const done = await go(s, {
    start: started,
    findings: { correctness: [finding('a fault')] },
    override: (agent) => {
      if (agent.label === 'a:write-tests') return { filesWritten: agent.edit({ [evil]: testOf('a', 2) }), testsFailAsExpected: true, testCommand: 'node --test', summary: 'red' };
      if (/^a:attempt-/.test(agent.label)) return fixes(agent, { 'src/a.js': source(2) });
      return undefined;
    },
  });
  const claimed = done.commands.find((c) => c.label === 'a:close');
  assert.ok(claimed.command.includes('CLAIMED'), `the name is in the command: ${claimed.command}`);
  assert.ok(done.commands.some((c) => c.label === 'blocked:status' && c.command.includes('BLOCKED')), 'the dependency is in the command of the blocked card');
  const markers = () => allFiles(s.world.root).map((f) => path.basename(f)).filter((f) => /^(CLAIMED|TICKED|HELD|BLOCKED)$/.test(f));
  assert.deepStrictEqual(markers(), []);

  // The finished notice with a held edit of such a name.
  const t = setup({ files: GREEN_FILES });
  const stopped = await go(t, {
    findings: { correctness: [finding('a fault')] },
    override: (agent) => (isReviewFix(agent) ? staysRed(agent, { [held]: source(0) }) : undefined),
  });
  assert.deepStrictEqual(stopped.result.uncommittedEdits, [held], stopped.result.summary);
  assert.deepStrictEqual(allFiles(t.world.root).map((f) => path.basename(f)).filter((f) => f === 'HELD'), []);
  assert.ok(finishedNotice(t).action.includes(held), finishedNotice(t).action);
});

test('the desktop notice passes its title and body as data, never inside a script text', () => {
  const title = 'ultimate-workflow f: run finished';
  const body = 'held x’);calc;#.js and y\'); do shell script "id';
  for (const platform of ['win32', 'darwin', 'linux']) {
    const calls = [];
    const spawn = (command, args, options) => {
      calls.push({ command, args, options });
      return { status: 0 };
    };
    assert.strictEqual(autopilot.desktopNotify(title, body, { platform, spawn }), 'sent');
    const [{ args, options }] = calls;
    const sent = body.replace(/"/g, ' ');
    if (platform === 'win32') {
      assert.ok(args.every((a) => !a.includes('calc') && !a.includes('run finished')), args.join('\n'));
      assert.deepStrictEqual([options.env.UW_NOTIFY_TITLE, options.env.UW_NOTIFY_BODY], [title, sent]);
      assert.match(args[args.length - 1], /CreateTextNode\(\$env:UW_NOTIFY_TITLE\)[\s\S]*CreateTextNode\(\$env:UW_NOTIFY_BODY\)/);
    } else if (platform === 'darwin') {
      const scripts = args.filter((a, i) => args[i - 1] === '-e');
      assert.ok(scripts.length > 0 && scripts.every((a) => !a.includes('calc') && !a.includes('run finished')), scripts.join('\n'));
      assert.deepStrictEqual(args.slice(-2), [title, sent]);
    // PLAN-run-faults.md, card 10: for notify-send the text comes after `--`, so it is never read as an option.
    } else assert.deepStrictEqual(args, ['--', title, sent]);
  }
});

// ---- an answer around a fix that cannot be used ----

// The answer of the first command of the step (or of the one `which` picks) is no JSON line; `change` makes another bad line of a good one.
const unusable = (label, which = () => true, change = () => 'the command printed no JSON') => (step, outputs) => {
  if (step.label !== label) return outputs;
  const at = outputs.findIndex((o) => which(o.command));
  return outputs.map((o, i) => (i === at ? { command: o.command, output: change(o.output) } : o));
};
const reviewCase = { findings: { correctness: [finding('a fault')] }, override: (agent) => (isReviewFix(agent) ? fixes(agent, { 'src/b.js': source(3) }) : undefined) };
const fullCase = { override: (agent) => (isFullFix(agent) ? fixes(agent, { 'src/c.js': AGREED }) : undefined) };
// A fix-before of the first review fix is read in the step of the review record, and the fix-after of every fix in its loop step.
const badAfter = (line) => JSON.stringify({ ...JSON.parse(line), fixAfter: { ok: false, reason: 'git failed' } });
for (const [name, files, options, label, relay, stops, startsNoAgent] of [
  ['tree-before of the full fix', FILES, fullCase, 'full-suite:tree-before', unusable('full-suite:tree-before'), /the tree could not be read before the fix \(fix-before gave no usable answer\)/, /^full-suite:fix-/],
  ['tree-before of a review fix', GREEN_FILES, reviewCase, 'review:record', unusable('review:record', (c) => /fix-before/.test(c)), /the tree could not be read before the fix of src\/b\.js:1/, /^review-fix:\d+$/],
  ['tree-after of the full fix', FILES, fullCase, 'full-suite:loop-1', unusable('full-suite:loop-1', () => true, badAfter), /what the fix of the full run changed could not be read/, null],
  ['tree-after of a review fix', GREEN_FILES, reviewCase, 'review-fix:loop-1', unusable('review-fix:loop-1', () => true, badAfter), /what the fix of src\/b\.js:1 changed could not be read/, null],
]) {
  test(`an unusable answer of ${name} stops the run and commits nothing of the fix`, async () => {
    const s = setup({ files });
    const done = await go(s, { ...options, run: { relay } });
    assert.ok(done.labels().includes(label), done.labels().join(' '));
    assert.match(String(done.result.stopped), stops, done.result.summary);
    assert.deepStrictEqual(done.labels().filter((l) => /^(review-fix|full-suite):commit$/.test(l)), []);
    if (startsNoAgent) assert.deepStrictEqual(done.labels().filter((l) => startsNoAgent.test(l)), []);
    assert.doesNotMatch(done.result.summary, /Full suite: passed after/);
  });
}

const refuseCommits = (agent) => fs.writeFileSync(path.join(agent.world.main.dir, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\necho refused by the hook >&2\nexit 1\n', { mode: 0o755 });

for (const [name, files, options, edited] of [
  ['review-fix', GREEN_FILES, { findings: { correctness: [finding('a fault')] }, override: (agent) => {
    if (!isReviewFix(agent)) return undefined;
    const answer = fixes(agent, { 'src/b.js': source(3) });
    refuseCommits(agent);
    return answer;
  } }, 'src/b.js'],
  ['full-suite', FILES, { override: (agent) => {
    if (!isFullFix(agent)) return undefined;
    const answer = fixes(agent, { 'src/c.js': AGREED });
    refuseCommits(agent);
    return answer;
  } }, 'src/c.js'],
]) {
  test(`a refused commit of a ${name} fix names its edits as uncommitted, also when they cannot be recorded`, async () => {
    for (const fails of [false, true]) {
      const s = setup({ files });
      const done = await go(s, { ...options, run: fails ? { relay: unusable(`${name}:tree-hold`) } : {} });
      assert.ok(done.labels().includes(`${name}:commit`) && done.labels().includes(`${name}:tree-hold`), done.labels().join(' '));
      assert.deepStrictEqual(done.result.uncommittedEdits, [edited], done.result.summary);
      assert.match(done.result.reviewedText, new RegExp(`NOT READY TO MERGE[^)]*${edited}`), done.result.reviewedText);
      assert.match(finishedNotice(s).action, /^do not merge yet/);
      if (fails && name === 'full-suite') assert.match(String(done.result.stopped), /could not be (recorded as uncommitted|committed)/);
    }
  });
}

// ---- held edits and the file record ----

test('a record of held edits that cannot be read stops card-commit and park, and nothing is committed', async () => {
  for (const broken of ['{ "files": {', '{}']) {
    const s = setup();
    await go(s, { findings: { correctness: [finding('a fault')] }, override: (agent) => (isReviewFix(agent) ? staysRed(agent, { 'src/partial.js': source(0) }) : undefined) });
    s.main.write('.ultimate-workflow/held-edits.json', broken);
    s.main.write('src/b.js', source(7));
    const head = s.main.head();
    const refs = s.main.git('for-each-ref', '--format=%(refname)');
    for (const args of [['card-commit', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f'], ['park', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f', '--reason', 'held for the test']]) {
      const r = s.world.cli(args);
      assert.ok(r.status !== 0 && r.json && r.json.ok === false, `${broken} ${args[0]}: ${said(r)}`);
      assert.match(r.json.reason, /held-edits\.json cannot be read/, `${broken} ${args[0]}`);
    }
    assert.strictEqual(s.main.head(), head, broken);
    assert.strictEqual(s.main.git('for-each-ref', '--format=%(refname)'), refs, broken);
    assert.deepStrictEqual([s.main.read('src/partial.js'), s.main.read('src/b.js')], [source(0), source(7)], broken);
  }
});

test('a file record that cannot be read is never replaced: park and card-commit stop, and the report says so', async () => {
  const s = setup({ files: GREEN_FILES });
  const done = await go(s);
  const log = '.ultimate-workflow/run/f/files.json';
  for (const broken of ['[ { "card": "a"', '{}']) {
    s.main.write(log, broken);
    s.main.write('src/b.js', source(7));
    const head = s.main.head();
    // A volatile or held file is not needed: the record is read before anything is deleted or committed.
    for (const args of [['park', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f', '--reason', 'held for the test']]) {
      const r = s.world.cli(args);
      assert.ok(r.json && r.json.ok === false, said(r));
      assert.match(r.json.reason, /file record .*files\.json could not be read/);
    }
    assert.deepStrictEqual([s.main.head(), s.main.read(log), s.main.read('src/b.js')], [head, broken, source(7)]);
    s.main.git('checkout', '-q', 'HEAD', '--', 'src/b.js');
    const report = finishRun(s.world, done.result);
    assert.match(report, /The file record could not be read/);
    assert.doesNotMatch(report, /### Deleted by the run/);
    assert.strictEqual(s.main.read(log), broken);
  }
});

// ---- volatile_paths ----

const NAMES = ['local/db/state.json', 'local/a.json', 'local.json', 'localx/a', 'a/local/b', 'logs/a.log', 'logs/deep/b.log', 'a.log', 'x/y/db/state.json', 'db/state.json', 'dir [1]/f', 'lo[1]'];

test('the one volatile_paths matcher agrees with the pathspec git is given, for the files git knows', () => {
  const world = h.createWorld({ files: Object.fromEntries(NAMES.map((n) => [n, 'x\n'])) });
  const names = NAMES;
  const patterns = ['local/**', 'local/', 'local', 'local/*', 'local**', '**/db/state.json', 'local/**/state.json', 'local/db/*.json', '*.json', '*.log', '**.log', 'logs/**/*.log', 'lo?al/db/state.json', 'logs/[ab].log', 'logs/[!a].log', 'logs', 'lo*', 'lo*/', 'dir [1]/', 'lo[1]', '**'];
  for (const pattern of patterns) {
    const r = spawnSync('git', ['ls-files', '-z', '--', '.', `:(exclude,glob)${pattern}`], { cwd: world.main.dir, env: world.env, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    const left = new Set(r.stdout.split('\0').filter(Boolean));
    const matches = experts.volatileMatcher(pattern);
    assert.deepStrictEqual(names.filter(matches), names.filter((n) => !left.has(n)), pattern);
  }
});

test('the review changes and the matcher agree on the files git does not know', () => {
  for (const pattern of ['local/*', 'local/**', 'local', 'lo*']) {
    const world = h.createWorld({ files: {} });
    for (const name of NAMES) world.main.write(name, 'x\n');
    world.main.write('PLAN-f.md', h.planText({ front: { volatile_paths: pattern }, cards: [CARD] }));
    const matches = experts.volatileMatcher(pattern);
    assert.deepStrictEqual(experts.workingChanges(world.main.dir, 'PLAN-f.md').files.sort(), NAMES.filter((n) => !matches(n)).sort(), pattern);
  }
});

test('a folder entry of volatile_paths covers a file two levels down: start, commit and park leave it where it is', () => {
  for (const entry of ['local/**', 'local/', 'local']) {
    for (const how of ['commit', 'park']) {
      const s = setup({ files: { ...GREEN_FILES, 'local/db/state.json': '0\n' }, front: { volatile_paths: entry } });
      s.main.write('local/db/state.json', '1\n');
      s.main.write('local/db/deep/new.json', 'new\n');
      // A first start, with its baseline, takes a tree with only volatile changes.
      s.world.start();
      s.main.write('src/b.js', source(2));
      const verified = s.world.sh(`node "${h.fwd(h.VERIFY)}" --plan PLAN-f.md --full`);
      assert.strictEqual(verified.status, 0, said(verified));
      const r = s.world.cli(how === 'commit' ? ['card-commit', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f'] : ['park', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f', '--reason', 'held for the test']);
      assert.ok(r.json && r.json.ok === true, `${entry} ${how}: ${said(r)}`);
      const ref = how === 'commit' ? 'HEAD' : r.json.branch;
      assert.deepStrictEqual([s.main.show(ref, 'local/db/state.json'), s.main.show(ref, 'local/db/deep/new.json'), s.main.show(ref, 'src/b.js')], ['0\n', null, source(2)], `${entry} ${how}`);
      assert.deepStrictEqual([s.main.read('local/db/state.json'), s.main.read('local/db/deep/new.json')], ['1\n', 'new\n'], `${entry} ${how}`);
    }
  }
});

// ---- resume, drop and parks ----

const TWO_CARDS = [{ name: 'a', paths: ['src/a.js', 'src/held.js', 'demo:src/**'] }, { name: 'b', paths: ['src/b.js'] }];
function parked({ demo = false } = {}) {
  const world = h.createWorld({ files: GREEN_FILES });
  if (demo) world.addRepo('demo', { 'src/d.js': source(1), 'test/base.test.js': "require('node:test')('base', () => {});\n" });
  const cards = demo ? TWO_CARDS : [{ name: 'a', paths: ['src/a.js', 'src/held.js'] }, TWO_CARDS[1]];
  world.main.write(world.planFile, h.planText({ front: { ...FRONT, ...(demo ? { repos: 'demo=../demo', 'test_command@demo': 'node --test' } : {}) }, cards }));
  world.confirm();
  world.main.commit('the confirmed plan');
  world.start();
  const s = { world, main: world.main, demo: world.repos.demo };
  s.main.write('src/held.js', source(2));
  if (demo) s.demo.write('src/held.js', source(2));
  const r = world.cli(['park', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f', '--reason', 'held for the test']);
  assert.ok(r.json && r.json.ok === true, said(r));
  return s;
}
const unpark = (s) => s.world.cli(['unpark', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f']);

// These sessions work in the main checkout, which is not proven to be the run's own folder (rule 7).
test('every resume in the main checkout refuses uncommitted work and names the files', () => {
  for (const flags of [{ resume: true }, { resumeCard: 'a' }]) {
    const s = parked({ demo: true });
    s.main.write('src/b.js', source('"the edit of a fix whose answer never came"'));
    s.demo.write('src/d.js', source(9));
    const plan = s.main.read('PLAN-f.md');
    const r = s.world.start({ ...flags, refused: true });
    assert.deepStrictEqual([r.json.ok, r.json.needs, r.json.files], [false, 'uncommitted', ['src/b.js', 'demo:src/d.js']], said(r));
    assert.strictEqual(s.main.read('PLAN-f.md'), plan);
    s.main.git('checkout', '-q', 'HEAD', '--', 'src/b.js');
    s.demo.git('checkout', '-q', 'HEAD', '--', 'src/d.js');
    s.world.start(flags);
  }
});

test('drop-card refuses a resumed card whose work is still uncommitted, and changes nothing', () => {
  const s = parked();
  assert.strictEqual(unpark(s).json.ok, true);
  assert.strictEqual(cardsLib.findCard(s.main.read('PLAN-f.md'), 'a').status, 'resumed');
  const was = [s.main.read('PLAN-f.md'), s.main.head(), s.main.status(), s.main.read('src/held.js')];
  const r = s.world.cli(['drop-card', '--plan', 'PLAN-f.md', '--card', 'a', '--feature', 'f']);
  assert.deepStrictEqual([r.json.ok, r.json.needs, r.json.files], [false, 'uncommitted', ['src/held.js']], said(r));
  assert.match(r.json.reason, /src\/held\.js/);
  assert.deepStrictEqual([s.main.read('PLAN-f.md'), s.main.head(), s.main.status(), s.main.read('src/held.js')], was);
});

/** Rewrite the message of a held commit, as an earlier version of the plugin wrote it. */
function rewritePark(repo, change) {
  const branch = 'uw/parked/f/a';
  const message = repo.git('log', '-1', '--format=%B', branch);
  repo.git('update-ref', `refs/heads/${branch}`, repo.git('commit-tree', `${branch}^{tree}`, '-p', `${branch}^`, '-m', change(message)));
}
const withoutRecord = (m) => m.split('\n').filter((l) => !/^Parked-/.test(l)).join('\n');

test('a park that 5.2.x made in two repositories comes back: the same card and the same reason', () => {
  const s = parked({ demo: true });
  rewritePark(s.main, withoutRecord);
  const r = unpark(s);
  assert.ok(r.json && r.json.ok === true, said(r));
  assert.deepStrictEqual([r.json.repos, s.main.read('src/held.js'), s.demo.read('src/held.js')], [['demo'], source(2), source(2)]);
});

test('a park with no record is refused when the other branch holds another reason or another card, with the manual steps', () => {
  for (const change of [(m) => m.replace('held for the test', 'an older reason'), (m) => m.replace('card a (', 'card a-2 (')]) {
    const s = parked({ demo: true });
    rewritePark(s.main, withoutRecord);
    rewritePark(s.demo, change);
    const r = unpark(s);
    assert.deepStrictEqual([r.json.ok, r.json.needs], [false, 'held-branch'], said(r));
    for (const part of [/records no repositories/, /demo/, /git diff --binary uw\/parked\/f\/a\^ uw\/parked\/f\/a \| git apply --3way/, /drop-card/]) assert.match(r.json.reason, part);
    assert.ok(!s.main.exists('src/held.js') && !s.demo.exists('src/held.js'), 'nothing came back');
  }
});

// ---- the setup command ----

test('only the confirmation of the plan trusts a setup command: the tests confirmation keeps the recorded one', () => {
  const MARK = "require('node:fs').writeFileSync('.ultimate-workflow/setup-ran', '');\n";
  const confirm = (world, key) => {
    const r = world.cli(['present', '--confirm', key, '--plan', world.planFile]);
    assert.strictEqual(r.status, 0, said(r));
  };
  for (const [label, confirmed, later] of [['added', '', 'node setup.js'], ['changed', 'node other.js', 'node setup.js']]) {
    const world = h.createWorld({ files: { ...GREEN_FILES, 'setup.js': MARK, 'other.js': '' } });
    const text = h.planText({ front: { ...FRONT, ...(confirmed ? { setup: confirmed } : {}) }, cards: [CARD] });
    world.main.write(world.planFile, text);
    confirm(world, 'plan_confirmed');
    // After the user confirmed the plan, the tests phase writes the command, and code confirms the tests.
    const now = world.main.read(world.planFile);
    world.main.write(world.planFile, confirmed ? now.replace(`setup: ${confirmed}`, `setup: ${later}`) : now.replace('phase: plan\n', `phase: plan\nsetup: ${later}\n`));
    for (let time = 0; time < 2; time++) {
      confirm(world, 'tests_confirmed');
      if (world.main.status().length > 0) world.main.commit(`confirmed ${time}`);
      assert.ok(experts.settingsChanged(world.main.read(world.planFile)).includes('setup') || time > 0, label);
      const r = world.start({ refused: true });
      assert.deepStrictEqual([r.json.ok, r.json.needs, r.json.missing], [false, 'confirmation', 'setup'], `${label} ${time}: ${said(r)}`);
      assert.match(r.json.reason, /present --confirm plan_confirmed/);
      assert.ok(!world.main.exists('.ultimate-workflow/setup-ran'), label);
    }
    // The user confirms the plan with the command in it.
    confirm(world, 'plan_confirmed');
    confirm(world, 'tests_confirmed');
    world.main.commit('the user confirmed the command');
    world.start();
    assert.ok(world.main.exists('.ultimate-workflow/setup-ran'), label);
  }
});
