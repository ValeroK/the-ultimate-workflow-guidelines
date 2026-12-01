'use strict';

// 5.2.0: the unattended run makes the full test run one time after all the cards, and one time after the review's
// fix-up cards. Until 5.1.0 every card ended with a full run: in two days of real runs the implementer agents ran a
// four-minute suite 27 times (108 minutes), ten of them failed runs that were followed by the whole suite again.
// What these tests hold: a card runs its related tests only and is committed on them; the full run happens where the
// run says; a full run that fails gets one card that ends with a full run of its own; by hand nothing changes.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { loadWorkflow } = require('../security-expert/lib/run-workflow.js');
const harness = require('./lib/run-harness.js');

const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const RUN = path.join(PLUGIN, 'phases', 'run.js');
const BUILD = path.join(PLUGIN, 'phases', 'build.js');
const VERIFY = path.join(PLUGIN, 'hooks', 'verify.js');
const gates = require(path.join(PLUGIN, 'hooks', 'lib', 'gates.js'));
const experts = require(path.join(PLUGIN, 'experts', 'experts.js'));
const tmpDirs = require('./lib/tmp-dirs.js');

const card = (name, extra = {}) => ({ name, title: `card ${name}`, paths: [`src/${name}/**`], depends: [], carried: [], experts: ['quality'], briefs: [], reviewSkills: {}, preflight: { ok: true, contextFile: `.ultimate-workflow/run/f/cards/${name}/context.md` }, ...extra });
const AVAILABLE = [{ name: 'quality', agent: 'uw-expert-quality', description: 'tests', stages: ['plan', 'tests', 'review'] }];
const baseArgs = (cards, extra = {}) => ({ plan: 'PLAN-f.md', feature: 'f', cli: 'node "/p/experts/experts.js"', base: 'abc1234', verify: 'node "/p/hooks/verify.js" --plan "PLAN-f.md"', command: 'npm test', available: AVAILABLE, expertsDir: '/p/experts', protocol: 'rules', cards, ...extra });
// The commands a step carries in front of its own (the queued notes, then the status of a card that has no tests-before step) answer first.
const withNotes = (call, r) => {
  if (!r || !Array.isArray(r.outputs)) return r;
  const lines = String(call.prompt).split('\n').filter((l) => /^\d+\. (?!Write the file)/.test(l));
  const lead = [];
  if (lines[0] && /loop-note [^\n]*--notes-file/.test(lines[0])) lead.push({ command: '', output: '{"ok":true}' }) && lines.shift();
  if (lines[0] && /card-status /.test(lines[0]) && !/:(tests-before|status)$/.test(call.label)) lead.push({ command: '', output: '{"ok":true}' });
  return lead.length ? { outputs: [...lead, ...r.outputs] } : r;
};

const steps = (...lines) => ({ outputs: lines.map((l) => ({ command: '', output: JSON.stringify(l) })) });

/** A healthy run of every role. `fullRun(who, n)` answers the full run; `red` lists cards whose attempts fail; `reviewFindings` come from the correctness lens. */
function responder(o = {}) {
  const calls = [];
  let fullRuns = 0;
  let said = true;
  let lastFull = null;
  let lastFix = [];
  const answer = async (call) => {
    calls.push(call);
    const [who, role] = String(call.label).includes(':') ? call.label.split(':') : [call.label, ''];
    if (o.on) {
      const own = o.on(call, who, role);
      if (own !== undefined) return own;
    }
    if (role === 'run' && /^full-suite/.test(who)) {
      // A failing run is made one more time (`<tag>-again`) before anything is changed: it answers as the run before it, unless `o.rerun` says otherwise.
      const again = /-again$/.test(who);
      const fr = again ? (o.rerun ? o.rerun(who, lastFull) : lastFull) : (o.fullRun && o.fullRun(who, ++fullRuns)) || { passed: true, failures: [], summary: 'full run passed' };
      lastFull = fr;
      said = Boolean(fr) && fr.passed === true;
      // One step: the full run of each repository, then its records, then (once) the record of the whole branch.
      const commands = String(call.prompt).split('\n').filter((l) => /^\d+\. (?!Write the file)/.test(l)).map((l) => l.replace(/^\d+\. /, ''));
      return steps(...commands.map((c) => {
        if (/verify\.js/.test(c)) return { ok: said };
        if (/full-record/.test(c)) return (o.proof && o.proof(who, c)) || { ok: true, current: true, passed: said, ...(said || !fr ? {} : { failures: fr.failures || [], output: fr.output || '' }) };
        if (/ record --stage/.test(c)) return { stage: 'review', recorded: ['quality'], findings: 0, open: [] };
        return { ok: true };
      }));
    }
    if (role === 'diagnose' && /^full-suite/.test(who)) return (o.fullWhy && o.fullWhy(who)) || { cause: 'the code of this branch', signature: 'full', suggestedFix: 'fix it', confidence: 'medium', kind: 'fix' };
    // PLAN-needs-driven-flow.md, card 4: a fix of a review finding (`review-fix:<n>`) or of the full run (`full-suite:fix-<n>`) is one agent, judged by a loop step.
    if ((who === 'review-fix' && /^\d+$/.test(role)) || (/^full-suite/.test(who) && /^fix-\d+$/.test(role))) {
      const said = o.fix ? o.fix(call, who) : { green: true, filesChanged: ['src/1/x.js'], summary: 'fixed' };
      lastFix = (said && said.filesChanged) || [];
      return said;
    }
    // PLAN-run-faults.md, card 4: the steps around a fix. These fake runs have no tree, so what changed is what the fake fix says it edited.
    // The fields are those of one real answer of each command; only the lists of files are these runs' own.
    if (role === 'tree-before') return steps({ ...harness.realTreeAnswers().before, runFiles: [], held: [] });
    if (role === 'tree-after') return steps({ ...harness.realTreeAnswers().after, changed: lastFix, commits: [], conflicts: [], outside: [], held: /--unresolved/.test(call.prompt) ? lastFix : [] });
    if (role === 'tree-hold') return steps({ ...harness.realTreeAnswers().hold, held: [] });
    // One answer for each command of the step: the guard's count, then ok for the rest (card-status, test-snapshot, a targeted run).
    if (role === 'tests-before') return steps(...String(call.prompt).split('\n').filter((l) => /^\d+\. (?!Write the file)(?!.*--notes-file)/.test(l)).map((l) => (/test-guard/.test(l) ? { ok: true, files: 1 } : { ok: true })));
    if (role === 'tests-kept') return steps({ ok: true, kept: true, problems: [], changed: [], before: {} });
    if (role === 'write-tests') return { filesWritten: [`test/${who}.test.js`], testsFailAsExpected: true, summary: 'red' };
    // No fullSuiteGreen: a card of the run never makes a full run.
    if (/^attempt-/.test(role)) return (o.red || []).includes(who) ? { green: false, filesChanged: [`src/${who}/x.js`], failureOutput: `fail ${role}`, summary: role } : { green: true, ...(o.fullGreen && o.fullGreen.includes(who) ? { fullSuiteGreen: true } : {}), filesChanged: [`src/${who}/x.js`], summary: 'done' };
    if (/^diagnose-/.test(role)) return { cause: 'wrong', signature: `sig-${role}`, suggestedFix: 'fix', confidence: 'medium' };
    // PLAN-needs-driven-flow.md, card 4: every loop command is a step `<card>:loop-<round>` or `<card>:note-<round>`; the run has no scope step.
    // As the real loop-step answers a failure that stays: the third red round of it ends the loop.
    if (/^loop-\d+$/.test(role)) return steps({ ok: true, outcome: !/--status red/.test(call.prompt) ? 'resolved' : Number(role.slice(5)) < 3 ? 'continue' : 'decision', round: Number(role.slice(5)), rounds: Number(role.slice(5)) });
    if (/^(note|dispute|unproven)-\d+(-\d+)?$/.test(role)) return steps({ ok: true, file: '.ultimate-workflow/run/f/agent-decisions.json' });
    if (role === 'prepare') return steps({ ok: true });
    if (role === 'recheck') return { experts: [] };
    if (role === 'commit') return steps({ ok: true, card: who, commit: `c-${who}`, files: 1, handoff: 'h', missingClaims: [] });
    if (role === 'record' && who !== 'settle') {
      const lane = JSON.parse(/<<<CONTENT\n([\s\S]*?)\nCONTENT>>>/.exec(call.prompt)[1]).expertLane;
      return steps({ stage: 'review', recorded: lane.ran, findings: lane.findings.length, open: [] });
    }
    if (role === 'park') return steps({ ok: true, card: who, branch: `uw/parked/f/${who}` }, { ok: true, desktop: 'sent' });
    if (role === 'notify' || role === 'journal' || role === 'carry') return steps({ ok: true, desktop: 'sent' });
    if (role === 'decisions') return steps({ ok: true, card: who, major: [], minor: [] });
    if (who === 'blocked' && role === 'status') return steps(...String(call.prompt).split('\n').filter((l) => /card-status/.test(l)).map(() => ({ ok: true })));
    if (role === 'setup') return steps({ ok: true, card: { name: who, paths: ['.'] } }, { ok: true });
    if (role === 'pack') return steps({ ok: true, contextFile: `.ultimate-workflow/run/f/cards/${who}/context.md` });
    // The state, and with one repository the prepare of the review in the same step.
    if (who === 'settle' && role === 'state') return steps({ ok: true, head: 'head1', reviewedHead: '', harvestBranch: '' }, ...(/ prepare --range /.test(call.prompt) ? [{ ok: true }] : []));
    if (who === 'settle' && role === 'record') return steps({ ok: true, head: 'head2', reviewed: { head: 'head2', at: 'now', open: 0 } });
    if (who === 'settle' && role === 'hold-review') return steps({ ok: true, head: 'head2' });
    if (role === 'note-test-record') return steps({ ok: true, file: '.ultimate-workflow/run/f/agent-decisions.json' });
    if (/^review/.test(who) && role === 'refute') return { verdicts: (o.reviewFindings || []).map((_, index) => ({ index, verdict: 'confirmed', reason: 'yes' })) };
    if (/^review/.test(who)) return { lensVerdict: 'ok', diffMarker: harness.echoedMarker(call.prompt), findings: role === 'correctness' && who === 'review' ? o.reviewFindings || [] : [] };
    if (call.label === 'harvest') return { proposals: [], discarded: [] };
    if (role === 'branch') return steps({ ok: true, branch: 'uw/harvest/f', commits: [] });
    throw new Error(`unexpected agent ${call.label}`);
  };
  const fn = async (call) => withNotes(call, await answer(call));
  fn.calls = calls;
  fn.labels = () => calls.map((c) => c.label);
  fn.prompt = (label) => (calls.find((c) => c.label === label) || { prompt: '' }).prompt;
  return fn;
}
const run = (args, respond) => loadWorkflow(RUN)(args, respond);

test('a card of the run runs its related tests only: the prompt forbids --full, and green needs no full run', async () => {
  const r = responder();
  const { result } = await run(baseArgs([card('1'), card('2')]), r);
  assert.deepStrictEqual(result.counts, { committed: 2 }, JSON.stringify(result.cards));
  for (const n of ['1', '2']) {
    const p = r.prompt(`${n}:attempt-1`);
    assert.match(p, /After each change run `node "\/p\/hooks\/verify\.js" --plan "PLAN-f\.md"`/);
    assert.match(p, /Never add --full/);
    assert.doesNotMatch(p, /--full` once/, 'the card is not told to make a full run');
  }
});

test('the card commit of the run asks for the related-tests rule', async () => {
  const r = responder();
  await run(baseArgs([card('1')]), r);
  assert.match(r.prompt('1:commit'), /card-close [^\n]*--full-at-end/);
});

test('the full suite runs one time, after the last card and after the review', async () => {
  const r = responder();
  const { result } = await run(baseArgs([card('1'), card('2'), card('3')]), r);
  const labels = r.labels();
  assert.deepStrictEqual(labels.filter((l) => /^full-suite/.test(l)), ['full-suite:run'], labels.join(' '));
  const at = labels.indexOf('full-suite:run');
  assert.ok(at > labels.indexOf('3:commit'), 'after the last card');
  assert.ok(at > labels.indexOf('review:record'), 'after the review, which is recorded first');
  const p = r.prompt('full-suite:run');
  assert.match(p, /\n1\. node "\/p\/hooks\/verify\.js" --plan "PLAN-f\.md" --full --json\n2\. node "\/p\/experts\/experts\.js" full-record --plan "PLAN-f\.md"\n?$/);
  assert.match(p, /can take many minutes[^\n]*wait for it to end/);
  assert.match(p, /do not fix anything they report/);
  assert.equal(result.fullSuite.text, 'Full suite: passed');
  assert.match(result.summary, /Full suite: passed/);
  assert.deepStrictEqual(result.fullSuite.runs.map((x) => [x.at, x.passed]), [['full-suite', true]]);
});

test('a full run that fails is fixed in the loop, with no card: the failures and the output are in the prompt, the commit is on related tests, and the suite runs again', async () => {
  let n = 0;
  const r = responder({ fullRun: () => (++n === 1 ? { passed: false, failures: ['tests/a.py::test_x', 'tests/b.py::test_y'], output: 'E assert 1 == 2', summary: 'two fail' } : { passed: true, failures: [], summary: 'full run passed' }) });
  const { result } = await run(baseArgs([card('1')]), r);
  const labels = r.labels();
  assert.ok(!labels.some((l) => /^full-suite[^:]*:(setup|write-tests|attempt-\d+)$/.test(l)), `no card for the failing run: ${labels.join(' ')}`);
  const p = r.prompt('full-suite:fix-1');
  assert.match(p, /fails in the full run after the cards: tests\/a\.py::test_x/);
  assert.match(p, /fails in the full run after the cards: tests\/b\.py::test_y/);
  assert.match(p, /Never add --full/);
  assert.match(p, /What the full run printed:\nE assert 1 == 2/);
  assert.ok(labels.indexOf('full-suite:loop-1') > labels.indexOf('full-suite:fix-1'), 'the fix is judged by the loop');
  assert.match(r.prompt('full-suite:commit'), /--full-at-end/, 'the fix is committed on related tests, and the suite runs again');
  assert.deepStrictEqual(result.fullSuite.runs.map((x) => [x.at, x.passed]), [['full-suite', false], ['full-suite-again', false], ['full-suite-2', true]]);
  assert.equal(result.fullSuite.text, 'Full suite: passed after 1 fix round');
  assert.ok(labels.findIndex((l) => /^review:/.test(l)) < labels.indexOf('full-suite:run'), 'the review ran before it');
});

test('a full suite that stays red is said in the result, and no card is parked for it', async () => {
  const r = responder({ fullRun: () => ({ passed: false, failures: ['t::x'], summary: 'fails' }), fix: () => ({ green: false, filesChanged: ['src/1/x.js'], failureOutput: 'still red', summary: 'red' }) });
  const { result } = await run(baseArgs([card('1')]), r);
  const labels = r.labels();
  assert.ok(!labels.includes('full-suite:park'), labels.join(' '));
  assert.ok(labels.findIndex((l) => /^review:/.test(l)) < labels.indexOf('full-suite:run'), 'the review ran first');
  assert.deepStrictEqual(result.cards.map((c) => [c.card, c.status]), [['1', 'committed']]);
  assert.match(result.fullSuite.text, /^FULL SUITE NOT GREEN: the fix of the full run did not resolve/);
  assert.match(result.summary, /FULL SUITE NOT GREEN/);
});

test('a step of the full run that returns nothing is said, never read as a pass', async () => {
  const r = responder();
  const fn = async (call) => (call.label === 'full-suite:run' ? null : r(call));
  const { result } = await run(baseArgs([card('1')]), fn);
  assert.match(result.fullSuite.text, /^FULL SUITE NOT GREEN: the full run is not proven: the record of the full run could not be read/);
});

test('no card committed in this run: no full run', async () => {
  const r = responder({ red: ['1'] });
  const { result } = await run(baseArgs([card('1')]), r);
  assert.ok(!r.labels().some((l) => /^full-suite/.test(l)));
  assert.match(result.fullSuite.text, /^Full suite: not run/);
});

test('a fix of a review finding is committed on related tests, and the one full run comes after the experts check of it', async () => {
  const r = responder({ reviewFindings: [{ file: 'src/1/x.js', line: 3, what: 'off by one', howItFails: 'n=0', confidence: 'high' }] });
  const { result } = await run(baseArgs([card('1')]), r);
  const labels = r.labels();
  assert.match(r.prompt('review-fix:commit'), /--full-at-end/);
  assert.match(r.prompt('review-fix:1'), /Never add --full/);
  const at = labels.indexOf('full-suite:run');
  assert.ok(at > labels.indexOf('review-fix:commit'), labels.join(' '));
  assert.ok(at > labels.findIndex((l) => /^review-fixups:/.test(l)), 'after the experts check of the fix');
  assert.deepStrictEqual(result.fullSuite.runs.map((x) => x.at), ['full-suite']);
});

test('a plan with no test command: no verify script, so no full run step and the old prompt', async () => {
  const r = responder();
  const { result } = await run(baseArgs([card('1')], { verify: '' }), r);
  assert.ok(!r.labels().some((l) => /^full-suite/.test(l)));
  assert.match(r.prompt('1:attempt-1'), /Run `npm test` and report whether it is green/);
  assert.doesNotMatch(r.prompt('1:commit'), /--full-at-end/);
  assert.match(result.fullSuite.text, /no test_command/);
});

test('the build by hand is not changed: green needs the full run, and a failed full run is followed by the failed tests first', async () => {
  const calls = [];
  const { result } = await loadWorkflow(BUILD)({ plan: 'PLAN-f.md', verify: 'node "/p/hooks/verify.js"', command: 'npm test' }, async (c) => {
    calls.push(c);
    if (c.label === 'write-tests') return { filesWritten: ['a.test.js'], testsFailAsExpected: true, testCommand: 'npm test', summary: 's' };
    if (/^attempt-/.test(c.label)) return { green: true, fullSuiteGreen: false, filesChanged: ['a.js'], summary: 's' };
    if (/^diagnose-/.test(c.label)) return { cause: 'c', signature: `s-${c.label}`, suggestedFix: 'f', confidence: 'low' };
    return null;
  });
  assert.notEqual(result.green, true);
  const p = calls.find((c) => c.label === 'attempt-1').prompt;
  assert.match(p, /--full` once/);
  assert.match(p, /run only the tests that failed/);
  assert.doesNotMatch(p, /Never add --full/);
});

// ---- the commit check ----

const ev = (tests) => ({ run: true, tests:{ command: 'npm test', script: 'verify.js', hash: 'h1', record: null, ...tests }, confirmation: { ok: true }, expertsDeferred: true, hash: 'h1', records: {}, planExperts: [], available: [], open: [] });

test('G7 for a card of the run: a passing related run on exactly these changes is enough', () => {
  const g = gates.commitGate(ev({ fullAtEnd: true, related: { mode: 'related', passed: true, fingerprint: 'h1' } }));
  assert.equal(g.allow, true, g.reason);
  assert.equal(g.outcome, 'deferred');
  assert.equal(g.why, "experts: deferred to the run's review; full suite: one run after all the cards");
});

test('G7 for a card of the run: a related run that failed, is older than the changes, or is missing refuses the commit', () => {
  for (const related of [{ mode: 'related', passed: false, fingerprint: 'h1' }, { mode: 'related', passed: true, fingerprint: 'h0' }, null, { mode: 'full', passed: true, fingerprint: 'h1' }]) {
    const g = gates.commitGate(ev({ fullAtEnd: true, related }));
    assert.equal(g.allow, false, JSON.stringify(related));
    assert.deepStrictEqual(g.missing.map((m) => m.kind), ['tests']);
    assert.match(g.reason, /^Gate G7: no passing test run covers these changes/);
    assert.match(g.reason, /Run `verify\.js` once/);
    assert.doesNotMatch(g.reason, /--full/);
  }
});

test('G7 for a card of the run: a passing full run on these changes counts too (verify chose the full suite)', () => {
  const g = gates.commitGate(ev({ fullAtEnd: true, related: null, record: { mode: 'full', passed: true, command: 'npm test', fingerprint: 'h1' } }));
  assert.equal(g.allow, true, g.reason);
});

test('by hand a related run never counts as the full run: the commit is warned, not refused', () => {
  const g = gates.commitGate({ ...ev({ related: { mode: 'related', passed: true, fingerprint: 'h1' } }), run: false, expertsDeferred: false });
  assert.doesNotMatch(String(g.reason), /Gate G7/);
  assert.match(g.warnings.join('\n'), /only the related tests ran/);
  assert.match(g.warnings.join('\n'), /verify\.js --full/);
});

// ---- verify.js and the evidence, in a real repository ----

const made = [];
process.on('exit', () => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});
const git = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });
function repo() {
  const dir = fs.realpathSync(tmpDirs.make('uw-atend-'));
  made.push(dir);
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.email', 't@t');
  git(dir, 'config', 'user.name', 't');
  fs.mkdirSync(path.join(dir, 'src'));
  fs.mkdirSync(path.join(dir, 'test'));
  fs.writeFileSync(path.join(dir, 'src', 'a.js'), 'exports.a = 1\n');
  fs.writeFileSync(path.join(dir, 'test', 'a.test.js'), "const { a } = require('../src/a.js'); if (typeof a !== 'number') process.exit(1)\n");
  fs.writeFileSync(path.join(dir, '.gitignore'), '.ultimate-workflow/\n');
  fs.writeFileSync(path.join(dir, 'PLAN-x.md'), '---\nplan_confirmed: true\ntests_confirmed: true\nexperts: []\ntest_command: node test/a.test.js\ntest_related_command: node test/a.test.js {files}\n---\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
  fs.writeFileSync(path.join(dir, 'src', 'a.js'), 'exports.a = 2\n');
  return dir;
}
const v = (cwd, ...args) => spawnSync(process.execPath, [VERIFY, '--plan', 'PLAN-x.md', ...args], { cwd, encoding: 'utf8' });
const json = (dir, name) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, '.ultimate-workflow', name), 'utf8'));
  } catch {
    return null;
  }
};
// The fixture's plan never went through the confirm step, so only the tests part of the decision is read here.
const needsTests = (dir, extra) => (gates.commitGate(evidence(dir, extra)).missing || []).some((m) => m.kind === 'tests');
const evidence = (dir, extra) => experts.commitEvidence(dir, 'PLAN-x.md', undefined, { stage: 'feature', script: 'verify.js', deferExperts: true, run: true, ...extra });
const warnedByHand = (dir) => (gates.commitGate(evidence(dir, { run: false, deferExperts: false })).warnings || []).some((w) => /Missing or old full test result/.test(w));

test('a run of the related tests is recorded in its own file and never replaces the record of a full run', () => {
  const dir = repo();
  assert.equal(v(dir, '--full').status, 0);
  const full = json(dir, 'verify.json');
  const r = v(dir);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /verify: related because/);
  const rel = json(dir, 'verify-related.json');
  assert.equal(rel.mode, 'related');
  assert.equal(rel.passed, true);
  assert.equal(rel.fingerprint, full.fingerprint, 'the same changes, the same fingerprint');
  assert.deepStrictEqual(json(dir, 'verify.json'), full, 'the full record is as it was');
});

test('in a repository: the related run lets the card commit of the run through, and not a commit by hand', () => {
  const dir = repo();
  assert.equal(v(dir).status, 0);
  assert.equal(json(dir, 'verify.json'), null, 'no full run was made');
  assert.equal(needsTests(dir, { fullAtEnd: true }), false, 'the card commit of the run asks for no more tests');
  assert.equal(needsTests(dir, {}), true, 'a run commit with no --full-at-end still needs the full run');
  assert.equal(warnedByHand(dir), true, 'by hand it is a warning');
});

test('in a repository: a change after the related run, or a related run that failed, refuses the card commit', () => {
  const dir = repo();
  assert.equal(v(dir).status, 0);
  fs.writeFileSync(path.join(dir, 'src', 'a.js'), 'exports.a = 3\n');
  assert.equal(needsTests(dir, { fullAtEnd: true }), true, 'changed since the run');
  fs.writeFileSync(path.join(dir, 'src', 'a.js'), "exports.a = 'x'\n");
  assert.notEqual(v(dir).status, 0);
  assert.equal(json(dir, 'verify-related.json').passed, false);
  assert.equal(needsTests(dir, { fullAtEnd: true }), true, 'the related tests fail');
});

// 5.2.0, from the journals: "tests were already in the tree, so the card was not red-first" 9 times in one run (the
// run writes the tests in an earlier step), and lines such as "ruff is not installed" that help no later card.
test('the lessons of the implementer are told how the run works, and not to report it or the tools of the machine', async () => {
  const r = responder();
  await run(baseArgs([card('1')]), r);
  assert.ok(!r.labels().includes('1:journal'), 'no agent writes the journal');
  const attempt = r.calls.find((c) => c.label === '1:attempt-1');
  // The implementer writes them to a file of the card; they are no field of its answer.
  assert.strictEqual(attempt.schema.properties.lessons, undefined);
  const lessons = attempt.prompt;
  assert.match(lessons, /cards\/1\/lessons\.txt/);
  assert.match(lessons, /At most 10 short lines/);
  assert.match(lessons, /what tripped you up, conventions found in the code, decisions later cards must respect/);
  assert.match(lessons, /wrote the tests of the card in a step before your round/);
  assert.match(lessons, /the full suite runs one time after all the cards/);
  assert.match(lessons, /tools of this machine/);
});

/** The decisions the run declared for a card: the file that its close step writes. */
const declaredOf = (prompt, name = '1') => JSON.parse(new RegExp(`Write the file \\.ultimate-workflow/run/f/cards/${name}/declared-decisions\\.json[^\\n]*\\n<<<CONTENT\\n([\\s\\S]*?)\\nCONTENT>>>`).exec(prompt)[1]);

// 5.2.0: "the full suite passed" is the record verify.js wrote, read by code, never the answer of the agent.
test('a pass the agent reports and the record does not show is not a pass, and no card is made for it', async () => {
  const r = responder({ proof: () => ({ ok: true, current: false, passed: false, reason: 'there is no record of a full run (.ultimate-workflow/verify.json)' }) });
  const { result } = await run(baseArgs([card('1')]), r);
  assert.match(r.prompt('full-suite:run'), /experts\.js" full-record/);
  assert.match(result.fullSuite.text, /^FULL SUITE NOT GREEN: the full run is not proven: there is no record of a full run/);
  assert.ok(!r.labels().includes('full-suite:setup'), 'nothing failed that a card could correct');
});

test('the record decides when the line of the full run and the record disagree', async () => {
  const pass = responder({ fullRun: () => ({ passed: false, failures: [], summary: 'I think it failed' }), proof: () => ({ ok: true, current: true, passed: true }) });
  const a = await run(baseArgs([card('1')]), pass);
  assert.equal(a.result.fullSuite.text, 'Full suite: passed');

  const fail = responder({ proof: () => ({ ok: true, current: true, passed: false }) });
  await run(baseArgs([card('1')]), fail);
  assert.ok(fail.labels().includes('full-suite:fix-1'), 'the record says failed: one fix agent corrects it');
});

// --- 5.2.0: the run corrects a wrong test one time ------------------------------------------------------------------
// In three runs, one hold in four was "the test is wrong, the code is right", and each time the user resumed and the
// test was changed to agree with the plan. The run does that itself when the diagnosis names the line of the plan.

const WRONG = {
  cause: 'the tests expect a reordered title',
  signature: 'sig-title',
  suggestedFix: 'fix the tests',
  confidence: 'high',
  testMayBeWrong: true,
  wrongTests: [
    { test: 'test/1.test.js::title', why: 'asserts a reordered title; the plan says a substring', planReference: 'PLAN-f.md:322 "a normalised substring of the stored title"' },
    { test: 'test/1.test.js::quotes', why: 'drops the quotes; the plan keeps them', planReference: 'PLAN-f.md:323 "double quotes are kept"' },
  ],
};
const FIXED = {
  changed: true,
  tests: [
    { test: 'test/1.test.js::title', verdict: 'corrected', was: 'a reordered title', now: 'a substring of the title', planReference: 'PLAN-f.md:322', why: 'the plan says substring' },
    { test: 'test/1.test.js::quotes', verdict: 'agrees with the plan' },
    { test: 'test/1.test.js::spaces', verdict: 'corrected', was: 'one space', now: 'two spaces', planReference: 'PLAN-f.md:324', why: 'the same fault, not named' },
  ],
  summary: 'Two tests now follow the plan; the quotes test was right.',
};
/** Card 1 fails round 1 and passes round 2. `diagnosis` answers diagnose-1; `fixed` is the test writer's answer; `kept` the guard's. */
const correcting = ({ diagnosis = WRONG, fixed = FIXED, kept = { ok: true, kept: true, problems: [] }, snapshot = { ok: true, files: 1 }, written = { ok: true } } = {}) =>
  responder({
    on: (call, who, role) => {
      if (who !== '1') return undefined;
      if (role === 'attempt-1') return { green: false, filesChanged: ['src/1/x.js'], failureOutput: 'title mismatch', summary: 'red' };
      if (role === 'diagnose-1') return diagnosis;
      if (role === 'tests-before') return /card-status/.test(call.prompt) ? steps({ ok: true }, snapshot, written) : steps(snapshot, written);
      if (role === 'correct-tests') return fixed;
      if (role === 'tests-kept') return steps(kept);
      return undefined;
    },
  });

test('rule 12: a record of the written tests that was not taken is flagged, and one that was taken is not', async () => {
  const flagged = async (written) => {
    const { result } = await run(baseArgs([card('1')]), correcting({ written }));
    return result.flags.filter((f) => f.kind === 'test-record');
  };
  assert.deepStrictEqual(await flagged({ ok: true }), []);
  const failed = await flagged({ ok: false, reason: 'the disk is full' });
  assert.deepStrictEqual([failed.length, failed[0] && failed[0].card], [1, '1']);
  assert.match(failed[0].text, /was not taken/);
  // It is written to the log of the run too, where a later session reads it.
  const calls = correcting({ written: { ok: false, reason: 'the disk is full' } });
  await run(baseArgs([card('1')]), calls);
  const noted = calls.calls.find((c) => /loop-note [^\n]*--notes-file/.test(c.prompt) && /"kind":"test-record"/.test(c.prompt));
  assert.ok(noted, 'a loop-note command with the flag in its notes file');
  assert.match(noted.prompt, /"card":"1","round":1,"kind":"test-record"/);
});

test('wrong tests: the diagnosis names every one, all go back to the tester in one pass, and the card goes on', async () => {
  const r = correcting();
  const { result } = await run(baseArgs([card('1')]), r);
  const labels = r.labels().filter((l) => /^1:/.test(l));
  // The tests are recorded before the first code round; after the tester's pass they are counted and recorded again.
  // The loop step judges every code round, and the dispute is flagged.
  assert.deepStrictEqual(labels.slice(1, 10), ['1:tests-before', '1:attempt-1', '1:loop-1', '1:diagnose-1', '1:correct-tests', '1:tests-kept', '1:tests-before', '1:attempt-2', '1:loop-2'], labels.join(' '));
  assert.doesNotMatch(r.calls.filter((c) => c.label === '1:tests-before')[1].prompt, /test-snapshot/, 'the record of the tests as written is not taken again after the tester');
  assert.equal(labels.filter((l) => l === '1:correct-tests').length, 1, 'one pass for all the tests');
  assert.match(r.prompt('1:tests-before'), /node "\/p\/lib\/test-guard\.js" snapshot "\.ultimate-workflow\/run\/f\/cards\/1\/tests-before\.json" "test\/1\.test\.js"/);
  assert.match(r.prompt('1:tests-kept'), /test-guard\.js" check /);
  const p = r.prompt('1:correct-tests');
  assert.match(p, /You are the tester of this change/);
  for (const named of ['test/1.test.js::title', 'test/1.test.js::quotes', 'PLAN-f.md:322', 'PLAN-f.md:323']) assert.ok(p.includes(named), named);
  assert.match(p, /Verify every one of these tests against the plan, all in this one pass/);
  assert.match(p, /verify their other tests in the same way/);
  assert.match(p, /A test that agrees with the plan: leave it, and say so/);
  assert.match(p, /A test the change does not need \(the plan does not ask for what it checks, or it repeats another test\): remove it/);
  assert.match(p, /hold the tests this change needs, and only those/);
  assert.match(p, /The plan decides, never the code: do not change or remove a test because the code fails it/);
  assert.doesNotMatch(p, /Do not delete a test|Do not remove an assertion/i, 'the tester is free to remove what the change does not need');
  assert.match(p, /Do not add a skip or an expected-failure mark/);
  assert.match(p, /The agent that writes the code next, and the user, read your report/);
  assert.deepStrictEqual(result.counts, { committed: 1 });
  assert.equal(result.testCorrections.length, 1);
  assert.deepStrictEqual(result.testCorrections[0].corrected.map((x) => x.test), ['test/1.test.js::title', 'test/1.test.js::spaces']);
  assert.match(result.summary, /TESTS CORRECTED BY THE RUN: card 1 \(test\/1\.test\.js::title, plan: PLAN-f\.md:322; test\/1\.test\.js::spaces, plan: PLAN-f\.md:324\)\. Read them before you merge\./);
});

test('the diagnoser is told to read every test of the change when one looks wrong, and to name them all', async () => {
  const r = correcting();
  await run(baseArgs([card('1')]), r);
  const p = r.prompt('1:diagnose-1');
  assert.match(p, /THE TESTS OF THIS CHANGE\n\[\n  "test\/1\.test\.js"\n\]/);
  assert.match(p, /do not stop at the test that failed: read every test in the test files of this change against the plan/);
  assert.match(p, /they all go back to the tester in one pass/);
  assert.match(p, /THE PLAN\nPLAN-f\.md/, 'the diagnosis is told which plan the tests are read against');
});

test('the code round after the tester gets the full account: each test sent, its verdict, and each change', async () => {
  const r = correcting();
  await run(baseArgs([card('1')]), r);
  const p = r.prompt('1:attempt-2');
  assert.match(p, /"testsWereWrong": true/);
  const account = JSON.parse(/diagnosed it:\n(\{[\s\S]*?\n\})\n\nUse that diagnosis/.exec(p)[1]);
  assert.deepStrictEqual(account.testsChangedByTheTester, FIXED.tests, 'every entry of the tester, the one it left also');
  assert.equal(account.testerSummary, FIXED.summary);
  assert.equal(account.cause, WRONG.cause);
  assert.match(account.suggestedFix, /Read each changed test before you touch the code/);
  assert.match(account.suggestedFix, /Do not change the tests back/);
});

test('each corrected test is recorded with the minor decisions of the card; a test the tester left is not', async () => {
  const r = correcting();
  await run(baseArgs([card('1')]), r);
  const declared = declaredOf(r.prompt('1:decisions'));
  assert.equal(declared.length, 2);
  assert.ok(declared.every((d) => d.major === false));
  assert.match(declared[0].what, /the tester corrected the test test\/1\.test\.js::title to agree with the plan \(PLAN-f\.md:322\): it asserted a reordered title, it now asserts a substring of the title/);
  assert.match(declared[1].what, /test\/1\.test\.js::spaces/);
  assert.ok(!declared.some((d) => /::quotes/.test(d.what)));
});

test('the tester removes a test the change does not need: the card goes on, and the user is shown what went away', async () => {
  const fixed = {
    changed: true,
    tests: [
      { test: 'test/1.test.js::title', verdict: 'corrected', was: 'a reordered title', now: 'a substring of the title', planReference: 'PLAN-f.md:322' },
      { test: 'test/1.test.js::quotes', verdict: 'removed', was: 'the quotes are dropped', planReference: 'PLAN-f.md:323', why: 'the plan does not ask for it' },
    ],
    summary: 'One test corrected, one removed.',
  };
  const r = correcting({ fixed, kept: { ok: true, kept: false, problems: ['test/1.test.js has 1 tests, and had 2', 'test/1.test.js has 2 assertions, and had 3'] } });
  const { result } = await run(baseArgs([card('1')]), r);
  assert.ok(r.labels().includes('1:attempt-2'), 'fewer tests is not a reason to stop');
  assert.deepStrictEqual(result.counts, { committed: 1 });
  assert.match(result.summary, /TESTS CORRECTED BY THE RUN: card 1 \(test\/1\.test\.js::title, plan: PLAN-f\.md:322; removed test\/1\.test\.js::quotes, plan: PLAN-f\.md:323; counted: test\/1\.test\.js has 1 tests, and had 2, test\/1\.test\.js has 2 assertions, and had 3\)/);
  const declared = declaredOf(r.prompt('1:decisions'));
  assert.match(declared[1].what, /^the tester removed the test test\/1\.test\.js::quotes \(PLAN-f\.md:323\): it asserted the quotes are dropped$/);
  assert.equal(declared[1].why, 'the plan does not ask for it');
  assert.match(r.prompt('1:attempt-2'), /"verdict": "removed"/);
});

test('the count that cannot run does not stop the card: the pass of the tester stands', async () => {
  const r = responder({
    on: (call, who, role) => {
      if (who !== '1') return undefined;
      if (role === 'attempt-1') return { green: false, filesChanged: ['src/1/x.js'], failureOutput: 'x', summary: 'red' };
      if (role === 'diagnose-1') return WRONG;
      if (role === 'tests-before') return steps({ ok: true, files: 1 });
      if (role === 'correct-tests') return FIXED;
      if (role === 'tests-kept') return steps({ ok: false, reason: 'no snapshot' });
      return undefined;
    },
  });
  const { result } = await run(baseArgs([card('1')]), r);
  assert.deepStrictEqual(result.counts, { committed: 1 });
  assert.deepStrictEqual(result.testCorrections[0].counted, []);
});

test('the test writer writes the tests the section names, and no others', async () => {
  const r = responder();
  await run(baseArgs([card('1')]), r);
  assert.match(r.prompt('1:write-tests'), /the tests it names, and no others/);
});

test('one correction for each build: a second "the test is wrong" gets no second pass of the tester', async () => {
  const r = responder({
    on: (call, who, role) => {
      if (who !== '1') return undefined;
      if (role === 'attempt-1' || role === 'attempt-2') return { green: false, filesChanged: ['src/1/x.js'], failureOutput: role, summary: 'red' };
      if (role === 'diagnose-1') return WRONG;
      if (role === 'diagnose-2') return { ...WRONG, signature: 'sig-other' };
      if (role === 'tests-before') return steps({ ok: true, files: 1 });
      if (role === 'correct-tests') return FIXED;
      if (role === 'tests-kept') return steps({ ok: true, kept: true, problems: [] });
      return undefined;
    },
  });
  const { result } = await run(baseArgs([card('1')]), r);
  assert.equal(r.labels().filter((l) => l === '1:correct-tests').length, 1);
  assert.equal(result.cards[0].status, 'committed', 'the dispute does not stop the build');
});

test('by hand the build still stops for the user on a wrong test: the build phase gives no guard', async () => {
  const calls = [];
  const { result } = await loadWorkflow(BUILD)({ plan: 'PLAN-f.md', command: 'npm test' }, (call) => {
    calls.push(call.label);
    if (call.label === 'write-tests') return { filesWritten: ['test/a.test.js'], testsFailAsExpected: true, summary: 'red' };
    if (/^attempt-/.test(call.label)) return { green: false, filesChanged: ['src/a.js'], failureOutput: 'x', summary: 'red' };
    if (/^diagnose-/.test(call.label)) return WRONG;
    return null;
  });
  assert.ok(!calls.includes('correct-tests'), calls.join(' '));
  assert.equal(result.green, false);
  assert.match(result.reason, /needs a decision, not another attempt/);
});

// --- the guard itself ---------------------------------------------------------------------------------------------

const guard = require(path.join(PLUGIN, 'lib', 'test-guard.js'));
const GUARD_CLI = path.join(PLUGIN, 'lib', 'test-guard.js');

test('test-guard: the counts of the common runners', () => {
  assert.deepStrictEqual(guard.count("test('a', () => { assert.equal(1, 1); expect(x).toBe(2); });\nit('b', () => {});\n"), { tests: 2, asserts: 2, skips: 0 });
  assert.deepStrictEqual(guard.count('def test_a():\n    assert f() == 1\n\nasync def test_b():\n    with pytest.raises(ValueError):\n        f()\n'), { tests: 2, asserts: 2, skips: 0 });
  assert.equal(guard.count('@pytest.mark.xfail\ndef test_a():\n    assert 1\n').skips, 1);
  // The mark is built from two parts: the repository's own guard counts skip sites in the test files.
  assert.equal(guard.count(`it.${'sk'}${'ip'}('a', () => {});\n`).skips, 1);
});

test('test-guard: the counts before and after say what went away: a test, an assertion, a file, or a new skip mark', () => {
  const dir = tmpDirs.make('uw-guard-');
  const file = path.join(dir, 't', 'a.test.js');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const cli = (...a) => JSON.parse(spawnSync(process.execPath, [GUARD_CLI, ...a], { cwd: dir, encoding: 'utf8' }).stdout.trim());
  const body = "test('a', () => { assert.equal(f(), 1); assert.ok(g()); });\ntest('b', () => { assert.equal(h(), 2); });\n";
  fs.writeFileSync(file, body);
  assert.deepStrictEqual(cli('snapshot', 'snap/before.json', 't/a.test.js', 't/none.test.js'), { ok: true, files: 1 });
  fs.writeFileSync(file, body.replace('f(), 1', 'f(), 7'));
  assert.deepStrictEqual(cli('check', 'snap/before.json'), { ok: true, kept: true, problems: [], changed: ['t/a.test.js'], before: { 't/a.test.js': 'snap/before.json.before/t__a.test.js' } }, 'a changed value: nothing went away, and the file is named as changed, with its copy');
  assert.equal(fs.readFileSync(path.join(dir, 'snap/before.json.before/t__a.test.js'), 'utf8'), body, 'the copy is the file as it was');
  fs.writeFileSync(file, body);
  assert.deepStrictEqual(cli('check', 'snap/before.json').changed, [], 'the same text is not a change');
  fs.writeFileSync(file, body.replace(' assert.ok(g());', ''));
  assert.match(cli('check', 'snap/before.json').problems.join(), /has 2 assertions, and had 3/);
  fs.writeFileSync(file, body.split('\n')[0] + '\n');
  assert.match(cli('check', 'snap/before.json').problems.join(), /has 1 tests, and had 2/);
  fs.writeFileSync(file, body.replace("test('b'", `test.${'sk'}${'ip'}('b'`));
  assert.equal(cli('check', 'snap/before.json').kept, false);
  fs.rmSync(file);
  assert.match(cli('check', 'snap/before.json').problems.join(), /is gone/);
  assert.equal(cli('snapshot', 'snap/none.json', 't/none.test.js').ok, false, 'no file to record is said');
});

// The first real run (2026-11-18): a test of the confirmed section contradicted the plan. The card left it out and
// said so in notDone, and nothing in the report showed it to the user.
test('a test of the section that was not written, and work a round left undone, are said in the result and recorded', async () => {
  const r = responder({
    on: (call, who, role) => {
      if (who !== '1') return undefined;
      if (role === 'write-tests') return { filesWritten: ['test/1.test.js'], testsFailAsExpected: true, notWritten: [{ test: 'plan test 4', why: 'it contradicts decision 2 and test 3' }], summary: 'red' };
      if (role === 'attempt-1') return { green: true, filesChanged: ['src/1/x.js'], notDone: ['plan test 4 is not implemented'], summary: 'done' };
      return undefined;
    },
  });
  const { result } = await run(baseArgs([card('1'), card('2')]), r);
  assert.match(r.prompt('1:write-tests'), /do not write it and do not write a changed form of it: list it in notWritten/);
  assert.deepStrictEqual(result.leftOut, [{ card: '1', items: ['did not write the test plan test 4: it contradicts decision 2 and test 3'] }], 'the result says the test that was not written; notDone is in the decisions only');
  assert.match(result.summary, /LEFT OUT BY A CARD: card 1: did not write the test plan test 4: it contradicts decision 2 and test 3\. Decide on each before you merge\./);
  const declared = declaredOf(r.prompt('1:decisions'));
  assert.deepStrictEqual(declared.map((d) => [d.what, d.major]), [['did not write the test plan test 4: it contradicts decision 2 and test 3', false], ['left undone: plan test 4 is not implemented', false]]);
});

test('a run where every card did all of its work says nothing about work left out', async () => {
  const r = responder();
  const { result } = await run(baseArgs([card('1')]), r);
  assert.deepStrictEqual(result.leftOut, []);
  assert.doesNotMatch(result.summary, /LEFT OUT/);
});

// The second real run (2026-11-18): the rounds' notDone held "no lint command was run" and "I did not stage or commit",
// and the result said LEFT OUT BY A CARD for them.
test('notDone alone is not said in the result: it is in the minor decisions of the card', async () => {
  const r = responder({
    on: (call, who, role) => (who === '1' && role === 'attempt-1' ? { green: true, filesChanged: ['src/1/x.js'], notDone: ['No lint command was run: the repository has none.'], summary: 'done' } : undefined),
  });
  const { result } = await run(baseArgs([card('1')]), r);
  assert.deepStrictEqual(result.leftOut, []);
  assert.doesNotMatch(result.summary, /LEFT OUT/);
  const declared = declaredOf(r.prompt('1:decisions'));
  assert.deepStrictEqual(declared.map((d) => d.what), ['left undone: No lint command was run: the repository has none.']);
});

// --- the third real run (2026-11-19): the code round changed two wrong tests itself -----------------------------------
// The round was green and nothing went back to the tester. The tests are the tester's: code sees that a code round
// changed a test file, and the tester verifies those tests against the plan before the round counts.

/** Card 1: the check after round 1 says the code round changed its test file. `edits` is what the code round reports in testEdits. */
const codeRoundEdits = (edits, extra = () => undefined) =>
  responder({
    on: (call, who, role) => {
      if (who !== '1') return undefined;
      const own = extra(call, role);
      if (own !== undefined) return own;
      if (role === 'attempt-1') return { green: true, filesChanged: ['src/1/x.js', 'test/1.test.js'], testEdits: edits, summary: 'done; a test was wrong' };
      if (role === 'tests-kept') return steps({ ok: true, kept: true, problems: [], changed: ['test/1.test.js'], before: { 'test/1.test.js': '.ultimate-workflow/run/f/cards/1/tests-before.json.before/test__1.test.js' } });
      return undefined;
    },
  });
const EDIT = { file: 'test/1.test.js', planLine: 'the title is matched as a substring', why: 'the test asserted an exact match' };

// 5.3.0: the code round of the run resolves a wrong test itself. The plan line it cites is checked by `loop-note`.
test('the code round of the run is told a test that disagrees with the plan is its to correct, with a plan line', async () => {
  const r = responder();
  await run(baseArgs([card('1')]), r);
  const p = r.prompt('1:attempt-1');
  assert.match(p, /A test that is wrong \(it does not agree with the plan, or it is wrong where the plan does not settle it\) is yours to repair, in any test file/);
  assert.match(p, /List each test file you change in testEdits with the reason/);
  assert.doesNotMatch(p, /The tests are not yours/);
});

test('a code round that corrects a test: no tester pass, the card commits, and the commit gets the reason', async () => {
  const r = codeRoundEdits([EDIT]);
  const { result } = await run(baseArgs([card('1')]), r);
  const labels = r.labels().filter((l) => /^1:/.test(l));
  assert.ok(!labels.includes('1:correct-tests'), 'the code round resolved it, so the tester has no pass');
  assert.ok(!labels.includes('1:attempt-2'), 'the round stands');
  const p = r.prompt('1:commit');
  assert.match(p, /card-close [^\n]*--test-reasons "\.ultimate-workflow\/run\/f\/cards\/1\/test-reasons\.json"/);
  assert.ok(p.includes(JSON.stringify([{ file: EDIT.file, why: EDIT.why }])), p);
  assert.deepStrictEqual(result.counts, { committed: 1 });
  assert.equal(result.testCorrections[0].byCodeRound, true);
  assert.equal(result.testCorrections[0].citedPlan, true);
});

test('a card whose code round changed no test file gets no pass of the tester', async () => {
  const r = responder();
  const { result } = await run(baseArgs([card('1')]), r);
  assert.ok(!r.labels().includes('1:correct-tests'));
  assert.deepStrictEqual(result.testCorrections, []);
});

// --- 5.2.0, card runner-model: the agents that only run commands run on Haiku ------------------------------------------
// The second real run: 35 of 55 agents ran one command each, at about 11,000 tokens each on the build model.

const modelOf = (r, label) => (r.calls.find((c) => c.label === label) || {}).model;
// A step whose commands may all run a second time. A step that changes state is not one of them (see below).
const COMMAND_STEPS = ['1:tests-before', 'settle:state'];
const STATE_STEPS = ['1:commit', 'review:record'];

test('runner-model 1-2: a step that only runs commands is on haiku; the tests and the code are on the build model', async () => {
  const r = responder();
  await run(baseArgs([card('1')]), r);
  for (const l of COMMAND_STEPS) assert.equal(modelOf(r, l), 'haiku', l);
  for (const l of ['1:write-tests', '1:attempt-1', 'full-suite:run']) assert.equal(modelOf(r, l), 'sonnet', l);
  // The experts check of this change: a step that commits, parks, records or notifies cannot run a second time, so a
  // line a cheaper model copied wrongly could not be recovered. Those steps stay on the build model.
  for (const l of STATE_STEPS) assert.equal(modelOf(r, l), 'sonnet', l);
  assert.notEqual(modelOf(r, 'review:correctness'), 'haiku', 'a review lens is not a command step');
});

test('runner-model 3: runnerModel inherit gives a step no model, and a named model is passed', async () => {
  const a = responder();
  await run(baseArgs([card('1')], { runnerModel: 'inherit' }), a);
  assert.equal(modelOf(a, '1:tests-before'), undefined);
  const b = responder();
  await run(baseArgs([card('1')], { runnerModel: 'sonnet' }), b);
  assert.equal(modelOf(b, '1:tests-before'), 'sonnet');
});

test('runner-model 4: a runner model that is not allowed is refused before anything starts, as the build model is', async () => {
  const r = responder();
  const { result } = await run(baseArgs([card('1')], { runnerModel: 'gpt-9' }), r);
  assert.equal(result.ok, false);
  assert.match(result.error, /args\.runnerModel is "gpt-9": expected inherit, sonnet, opus, haiku or a claude-\* model id\. Nothing was started\./);
  assert.deepStrictEqual(r.labels(), []);
});

test('runner-model 4: the variable and the option of run-start reach the arguments of the run', () => {
  const dir = tmpDirs.make('uw-runner-');
  const sh = (...a) => spawnSync('git', a, { cwd: dir, encoding: 'utf8' });
  sh('init', '-q', '-b', 'main');
  sh('config', 'user.email', 't@localhost');
  sh('config', 'user.name', 't');
  fs.writeFileSync(path.join(dir, '.gitignore'), '.ultimate-workflow/\n');
  fs.writeFileSync(path.join(dir, 'PLAN-f.md'), '---\nphase: build\nplan_confirmed: false\ntests_confirmed: false\ntest_command: node t.test.js\nexperts: []\n---\n\n# PLAN: f\n\n## Cards\n\n- 1: one\n  paths: src/**\n\n## Tests\n\n### 1: one\n\n- it works\n');
  fs.writeFileSync(path.join(dir, 't.test.js'), "console.log('# tests 1\\n# pass 1\\n# fail 0');\n");
  sh('add', '-A');
  sh('commit', '-q', '-m', 'init');
  const CLI = path.join(PLUGIN, 'experts', 'experts.js');
  const node = (args, env = {}) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, ULTIMATE_WORKFLOW_NOTIFY: 'off', ...env } });
  node(['present', '--confirm', 'plan_confirmed', '--plan', 'PLAN-f.md']);
  node(['present', '--confirm', 'tests_confirmed', '--plan', 'PLAN-f.md']);
  sh('commit', '-q', '-am', 'confirmed');
  const argsOf = () => JSON.parse(fs.readFileSync(path.join(dir, '.ultimate-workflow', 'run', 'run.args.json'), 'utf8'));
  const scriptArgs = () => JSON.parse(/^const EMBEDDED_ARGS = (.*)$/m.exec(fs.readFileSync(path.join(dir, '.ultimate-workflow', 'run', 'run.js'), 'utf8'))[1]);
  const a = node(['run-start', '--plan', 'PLAN-f.md', '--feature', 'f', '--runner-model', 'sonnet']);
  assert.match(a.stdout, /"ok":true/, a.stdout + a.stderr);
  assert.equal(argsOf().runnerModel, 'sonnet');
  assert.equal(scriptArgs().runnerModel, 'sonnet');
  const b = node(['run-start', '--plan', 'PLAN-f.md', '--feature', 'f'], { ULTIMATE_WORKFLOW_RUNNER_MODEL: 'inherit' });
  assert.match(b.stdout, /"ok":true/, b.stdout + b.stderr);
  assert.equal(scriptArgs().runnerModel, 'inherit', 'the variable is the default when the option is not given');
});

const garbled = { outputs: [{ command: '', output: 'the command ran fine, I think' }] };

test('runner-model 5-6: a step with no JSON line in its answer runs one more time, on the build model; a step that answered does not', async () => {
  // The second answer is the one used: the first state and prepare of the review answered nothing usable, so the review ran only because of the second.
  const r = responder({ on: (call) => (call.label === 'settle:state' ? garbled : undefined) });
  const { result } = await run(baseArgs([card('1')]), r);
  const labels = r.labels();
  assert.ok(labels.includes('settle:state:again'), labels.join(' '));
  assert.equal(result.review.ran, true, 'the answer of the second run is used');
  assert.equal(modelOf(r, 'settle:state:again'), 'sonnet');
  assert.equal(r.prompt('settle:state:again').split('Run each of these')[1], r.prompt('settle:state').split('Run each of these')[1], 'the same commands');
  assert.deepStrictEqual(result.stepsRunAgain, ['settle:state']);
  assert.deepStrictEqual(result.counts, { committed: 1 });
  assert.equal(labels.filter((l) => /:again$/.test(l)).length, 1, 'no other step was run again');
});

test('runner-model 5: a step that must not run twice (the commit, the park) is never run again; it fails as before', async () => {
  const r = responder({ on: (call) => (call.label === '1:commit' ? garbled : undefined) });
  const { result } = await run(baseArgs([card('1')]), r);
  assert.ok(!r.labels().includes('1:commit:again'));
  assert.equal(result.cards[0].status, 'parked');
  assert.deepStrictEqual(result.stepsRunAgain, []);
});

// A test that still passes after the repair pass is flagged: its note is queued, and the tests-before step carries it in a notes file.
const unprovenCard = (extra) => (call, who, role) => {
  if (role === 'write-tests') return { filesWritten: ['test/1.test.js'], testsFailAsExpected: false, unexpectedlyPassing: ['test/1.test.js::a'], summary: 'written' };
  if (role === 'repair-tests') return { filesWritten: [], testsFailAsExpected: false, unexpectedlyPassing: ['test/1.test.js::a'], passingReasons: [{ test: 'test/1.test.js::a', why: 'it checks what exists' }], summary: 'nothing to repair' };
  return extra ? extra(call, who, role) : undefined;
};

test('runner-model 7: a step that writes files and runs again writes the same files', async () => {
  const r = responder({ on: unprovenCard((call) => (call.label === '1:tests-before' ? garbled : undefined)) });
  await run(baseArgs([card('1')]), r);
  const files = (p) => (p.match(/<<<CONTENT\n[\s\S]*?\nCONTENT>>>/g) || []).join('|');
  assert.match(r.prompt('1:tests-before'), /loop-note [^\n]*--notes-file/);
  assert.ok(files(r.prompt('1:tests-before')).length > 0);
  assert.equal(files(r.prompt('1:tests-before:again')), files(r.prompt('1:tests-before')));
  assert.equal(modelOf(r, '1:tests-before:again'), 'sonnet');
});

test('runner-model 8: run.md and build.md name the option and the variable', () => {
  for (const f of [['phases', 'run.md'], ['commands', 'build.md']]) {
    const md = fs.readFileSync(path.join(PLUGIN, ...f), 'utf8');
    assert.match(md, /--runner-model/, f.join('/'));
    assert.match(md, /ULTIMATE_WORKFLOW_RUNNER_MODEL/, f.join('/'));
  }
});

test('runner-model 5: a second run that also gives no JSON line leaves the step failed, and is not run a third time', async () => {
  const r = responder({ on: unprovenCard((call) => (/^1:tests-before/.test(call.label) ? garbled : undefined)) });
  const { result } = await run(baseArgs([card('1')]), r);
  assert.equal(r.labels().filter((l) => /^1:tests-before/.test(l)).length, 2);
  // The flag stays in the result whatever the step did with its note.
  assert.ok(result.flags.some((f) => f.kind === 'unproven'), JSON.stringify(result.flags));
  assert.equal(result.cards[0].status, 'committed');
});

test('runner-model: the record of the run state is no step: run-finish writes it, and the state read stays a step that may run twice', async () => {
  const r = responder();
  await run(baseArgs([card('1')]), r);
  assert.equal(modelOf(r, 'settle:state'), 'haiku', 'a read');
  assert.ok(!r.calls.some((c) => /^(settle:record|settle:hold-review|harvest:branch|finished:notify)$/.test(c.label)), 'a write is not a step of the script');
});

// --- 5.2.0, card repos-end: the run script with more than one repository ----------------------------------------------

const DEMO = [{ name: 'demo', dir: 'C:/w/demo' }];
const twoRepoCard = () => card('1', { paths: ['src/1/**', 'demo:src/1/**'] });
/** Card 1 is committed in the two repositories; `proof` answers the two records of the full run. */
const inTwo = (o = {}) =>
  responder({
    ...o,
    on: (call, who, role) => {
      const own = o.on && o.on(call, who, role);
      if (own !== undefined) return own;
      if (who === '1' && role === 'commit') return steps({ ok: true, card: '1', commit: 'c-1', files: 2, handoff: 'h', missingClaims: [], repos: [{ repo: 'demo', commit: 'd-1' }] });
      return undefined;
    },
    proof: (who, command) => (o.records || [{ ok: true, current: true, passed: true }, { ok: true, current: true, passed: true, repo: 'demo' }])[/ --repo demo/.test(command) ? 1 : 0],
  });

test('repos-end 1: the full run is made in each repository that got a commit, and each record is read', async () => {
  const r = inTwo();
  const { result } = await run(baseArgs([twoRepoCard()], { repos: DEMO }), r);
  const p = r.prompt('full-suite:run');
  assert.match(p, /\n1\. node "\/p\/hooks\/verify\.js" --plan "PLAN-f\.md" --full --json\n2\. node "\/p\/hooks\/verify\.js" --plan "PLAN-f\.md" --repo demo --full --json\n/);
  assert.match(p, /Run every command one time, each also when an earlier one failed/);
  assert.match(p, /experts\.js" full-record --plan "PLAN-f\.md"\n/);
  assert.match(p, /experts\.js" full-record --plan "PLAN-f\.md" --repo demo/);
  assert.equal(result.fullSuite.text, 'Full suite: passed');
  assert.deepStrictEqual(result.fullSuite.runs[0].repos, [{ repo: '', passed: true }, { repo: 'demo', passed: true }]);
  assert.deepStrictEqual(result.cards[0].repos, [{ repo: 'demo', commit: 'd-1' }]);
});

test('repos-end 1: a record of another repository that is not of its commit means the full run is not proven', async () => {
  const r = inTwo({ records: [{ ok: true, current: true, passed: true }, { ok: true, current: false, passed: false, repo: 'demo', reason: 'there is no record of a full run (.ultimate-workflow/verify.json)' }] });
  const { result } = await run(baseArgs([twoRepoCard()], { repos: DEMO }), r);
  assert.match(result.fullSuite.text, /^FULL SUITE NOT GREEN: the full run is not proven: repository demo: there is no record of a full run/);
});

test('repos-end 2: a full run that fails in another repository is fixed in the loop, with the failing test of that repository in the prompt and no card', async () => {
  const r = inTwo({ records: [{ ok: true, current: true, passed: true }, { ok: true, current: true, passed: false, repo: 'demo', failures: ['t::x'], output: 'E' }] });
  await run(baseArgs([twoRepoCard()], { repos: DEMO }), r);
  assert.ok(!r.labels().includes('full-suite:setup'), 'no card is added');
  assert.match(r.prompt('full-suite:fix-1'), /fails in the full run after the cards: demo: t::x/);
});

test('repos-end 3: the review of a run with more than one repository is prepared for that run; one repository is prepared as before', async () => {
  const r = inTwo();
  await run(baseArgs([twoRepoCard()], { repos: DEMO }), r);
  assert.match(r.prompt('review:prepare'), /experts\.js" prepare --range "[^"]+" --feature f /);
  assert.doesNotMatch(r.prompt('settle:state'), / prepare /, 'with two repositories the prepare needs the heads the state gives');
  const one = responder();
  await run(baseArgs([card('1')]), one);
  assert.ok(!one.labels().includes('review:prepare'), 'with one repository the state step prepares');
  assert.match(one.prompt('settle:state'), /experts\.js" prepare --range "[^"]+" > [^\n]*review-prepare\.json/);
  assert.match(one.prompt('full-suite:run'), /1\. node "\/p\/hooks\/verify\.js" --plan "PLAN-f\.md" --full --json\n2\. /);
});

test('repos-end 7: the harvest is told the other repositories, and that the lessons go in this one only', async () => {
  const r = inTwo();
  await run(baseArgs([twoRepoCard()], { repos: DEMO }), r);
  const p = r.prompt('harvest');
  assert.match(p, /This run changed more than one repository: read the changes of each \(`demo` in C:\/w\/demo/);
  assert.match(p, /The lessons are written in this repository only/);
});

test('repos-end 5: a repository that moved since the last review makes the resume review again', async () => {
  const moved = (flag) => responder({ on: (call, who, role) => (who === 'settle' && role === 'state' ? steps({ ok: true, head: 'h1', reviewedHead: 'h1', harvestedHead: 'h1', harvestBranch: 'uw/harvest/f', ...(flag === undefined ? {} : { reposMoved: flag, repoHeads: { demo: 'd2' } }) }) : undefined) });
  const still = moved(false);
  const a = await run(baseArgs([card('1')], { repos: DEMO }), still);
  assert.equal(a.result.review.ran, false, 'nothing moved: no second review');
  const went = moved(true);
  const b = await run(baseArgs([card('1')], { repos: DEMO }), went);
  assert.equal(b.result.review.ran, true, JSON.stringify(b.result.review).slice(0, 200));
});

// The second experts check of the whole change: the park step is held too.
test('runner-model: the park step stays on the build model and never runs a second time', async () => {
  const r = responder({ red: ['1'], on: (call) => (call.label === '1:park' ? garbled : undefined) });
  await run(baseArgs([card('1')]), r);
  assert.equal(modelOf(r, '1:park'), 'sonnet');
  assert.ok(!r.labels().includes('1:park:again'));
});

// The fourth experts check of the whole change, plan case repos-end 4: a finding of the review in another repository.
test('repos-end 4: a review finding in a file of another repository is fixed in the loop, with no card', async () => {
  const finding = { file: 'demo:src/1/x.js', line: 3, what: 'the label is not trimmed', howItFails: 'a space stays in front', confidence: 'high', severity: 'medium' };
  const r = inTwo({ reviewFindings: [finding] });
  const { result } = await run(baseArgs([twoRepoCard()], { repos: DEMO }), r);
  const labels = r.labels();
  assert.equal(labels.filter((l) => /^review-fix:\d+$/.test(l)).length, 1, labels.join(' '));
  assert.match(r.prompt('review-fix:1'), /demo:src\/1\/x\.js:3: the label is not trimmed/);
  assert.deepStrictEqual(result.review.fixed.map((f) => f.file), ['demo:src/1/x.js']);
  assert.deepStrictEqual(result.cards.map((c) => c.card), ['1'], 'no fix-up card in the result');
});

// --- PLAN-5.2.1, card ledger-fixed: the result says which findings a committed fix took --------------------

test('ledger-fixed 1: the result lists the findings a committed fix took, with the card that owns the file and the commit', async () => {
  const r = responder({ reviewFindings: [
    { file: 'src/1/x.js', line: 3, what: 'off by one', howItFails: 'n=0', confidence: 'high' },
    { file: 'src/1/y.js', line: 9, what: 'the empty list is not handled', howItFails: '[]', confidence: 'medium' },
  ] });
  const { result } = await run(baseArgs([card('1')]), r);
  assert.deepStrictEqual(result.cards.map((c) => c.card), ['1'], 'no fix-up card');
  assert.deepStrictEqual(result.review.fixed.map((f) => [f.file, f.line, f.what, f.card]), [['src/1/x.js', 3, 'off by one', '1'], ['src/1/y.js', 9, 'the empty list is not handled', '1']]);
  for (const f of result.review.fixed) {
    assert.equal(f.commit, 'c-review-fix', 'the one commit of the fixes');
    assert.ok(f.lens || f.expert, 'who found it, for the ledger');
  }
});

test('ledger-fixed 2: a fix that never turns green fixed nothing', async () => {
  const r = responder({ reviewFindings: [{ file: 'src/1/x.js', line: 3, what: 'off by one', howItFails: 'n=0', confidence: 'high' }], fix: () => ({ green: false, filesChanged: ['src/1/x.js'], failureOutput: 'still red', summary: 'red' }) });
  const { result } = await run(baseArgs([card('1')]), r);
  assert.deepStrictEqual(result.review.fixed, []);
  assert.equal(result.review.decisions.length, 1, JSON.stringify(result.review.decisions));
  assert.match(result.review.decisions[0].what, /did not resolve/);
});

test('ledger-fixed 3: a low finding, and a finding outside the files of the run, are not in the list', async () => {
  const r = responder({ reviewFindings: [
    { file: 'src/1/x.js', line: 3, what: 'off by one', howItFails: 'n=0', confidence: 'high' },
    { file: 'src/1/x.js', line: 5, what: 'a name could be clearer', howItFails: 'none', confidence: 'low' },
    { file: 'elsewhere/z.js', line: 1, what: 'a fault in a file no card owns', howItFails: 'x', confidence: 'high' },
  ] });
  const { result } = await run(baseArgs([card('1')]), r);
  assert.deepStrictEqual(result.review.fixed.map((f) => f.what), ['off by one']);
});

// --- pinned tests count only in a plan that changes behaviour -----------------------------------------------------------

test('G10: a new-feature or bugfix plan has no pinned tests whatever the arguments say', async () => {
  for (const situation of ['new', 'bugfix']) {
    const r = responder({
      on: (call, who, role) => {
        if (role === 'write-tests') return { filesWritten: ['test/1.test.js'], testsFailAsExpected: false, unexpectedlyPassing: ['test/1.test.js'], summary: 'written' };
        if (role === 'repair-tests') return { filesWritten: ['test/1.test.js'], testsFailAsExpected: true, unexpectedlyPassing: [], summary: 'repaired' };
        return undefined;
      },
    });
    await run(baseArgs([card('1')], { situation, pinned: ['test/1.test.js'] }), r);
    assert.ok(r.labels().includes('1:repair-tests'), `${situation}: ${r.labels().join(' ')}`);
  }
});

// --- found by the first real run (2026-11-25): a verify card comes after its tasks, so its test can pass the first time -----------
const wroteGreen = (passing) => (call, who, role) => (who === 'v1' && role === 'write-tests' ? { filesWritten: ['test/v1.test.js'], testsFailAsExpected: false, unexpectedlyPassing: passing, summary: 'already green' } : undefined);

test('a verify card whose tests pass on their first run commits them, and the summary says nothing proved they can fail', async () => {
  const r = responder({ on: wroteGreen(['test/v1.test.js::the page shows all hours']) });
  const { result } = await run(baseArgs([card('1'), card('v1', { depends: ['1'] })], { situation: 'bugfix' }), r);
  assert.deepStrictEqual(result.counts, { committed: 2 }, JSON.stringify(result.cards));
  assert.deepStrictEqual(result.verifyPassedFirst, [{ card: 'v1', tests: ['test/v1.test.js::the page shows all hours'] }]);
  assert.match(result.summary, /VERIFY TESTS PASSED ON FIRST RUN \(nothing proved they can fail\): card v1 \(test\/v1\.test\.js::the page shows all hours\)/);
});

test('a verify card that ran no test (nothing failed and nothing passed) still stops at Tests', async () => {
  const r = responder({ on: wroteGreen([]) });
  const { result } = await run(baseArgs([card('v1')]), r);
  assert.notEqual(result.cards[0].status, 'committed');
  assert.match(result.cards[0].reason, /did not fail before implementation/);
});

test('a normal run says nothing about first-run passes', async () => {
  const ok = responder();
  const clean = await run(baseArgs([card('1')]), ok);
  assert.deepStrictEqual(clean.result.verifyPassedFirst, []);
  assert.doesNotMatch(clean.result.summary, /PASSED ON FIRST RUN/);
});

test('a verify card with pinned tests that pass first gets no first-run warning', async () => {
  const pinned = responder({ on: wroteGreen(['test/v1.test.js']) });
  const a = await run(baseArgs([card('v1')], { situation: 'change', pinned: ['test/v1.test.js'] }), pinned);
  assert.deepStrictEqual(a.result.counts, { committed: 1 }, JSON.stringify(a.result.cards));
  assert.deepStrictEqual(a.result.verifyPassedFirst, []);
});

test('a verify card that writes no test file and only runs tests that exist is committed, and the summary names its tests', async () => {
  // Run 1c (2026-11-29): such a card was parked as "tests did not fail first", and the run was never reviewed.
  const none = responder({ on: (call, who, role) => (who === 'v1' && role === 'write-tests' ? { filesWritten: [], testsFailAsExpected: false, unexpectedlyPassing: ['test/old.test.js::a'], summary: 'wrote nothing' } : undefined) });
  const { result } = await run(baseArgs([card('1'), card('v1', { depends: ['1'] })], { situation: 'bugfix' }), none);
  assert.deepStrictEqual(result.counts, { committed: 2 }, JSON.stringify(result.cards));
  assert.deepStrictEqual(result.verifyPassedFirst, [{ card: 'v1', tests: ['test/old.test.js::a'] }]);
  assert.match(result.summary, /VERIFY TESTS PASSED ON FIRST RUN \(nothing proved they can fail\): card v1 \(test\/old\.test\.js::a\)/);
  assert.ok(!none.labels().includes('v1:repair-tests'), 'a verify card gets no repair pass');
});

test('a task card that writes no test file and whose tests pass first still stops at Tests', async () => {
  const none = responder({ on: (call, who, role) => (role === 'write-tests' ? { filesWritten: [], testsFailAsExpected: false, unexpectedlyPassing: ['test/old.test.js::a'], summary: 'wrote nothing' } : undefined) });
  const { result } = await run(baseArgs([card('1')]), none);
  assert.notEqual(result.cards[0].status, 'committed');
  assert.match(result.cards[0].reason, /did not fail before implementation/);
});

test('a verify card that is parked keeps the first-run list in its record, and its decisions name the test', async () => {
  const green = wroteGreen(['test/v1.test.js::all hours']);
  const r = responder({ on: (call, who, role) => (role === 'commit' ? steps({ ok: false, reason: 'the commit check refused' }) : green(call, who, role)) });
  const { result } = await run(baseArgs([card('v1')]), r);
  assert.notEqual(result.cards[0].status, 'committed');
  assert.match(r.prompt('v1:park'), /cards\/v1\/verify-first\.json/);
  assert.match(r.prompt('v1:park'), /\["test\/v1\.test\.js::all hours"\]/);
  assert.match(r.prompt('v1:decisions'), /the verify test test\/v1\.test\.js::all hours passed on its first run/);
});

test('a resumed verify card says again that its tests passed on their first run', async () => {
  const r = responder();
  const resume = { card: 'v1', reason: 'resumed by the user', testFiles: ['test/v1.test.js'], verifyPassedFirst: ['test/v1.test.js::all hours'] };
  const { result } = await run(baseArgs([card('v1')], { resume }), r);
  assert.ok(!r.labels().includes('v1:write-tests'), 'a resume does not write the tests again');
  assert.deepStrictEqual(result.counts, { committed: 1 }, JSON.stringify(result.cards));
  assert.match(result.summary, /VERIFY TESTS PASSED ON FIRST RUN .*card v1 \(test\/v1\.test\.js::all hours\)/);
});

test('the resume arguments carry the first-run list that unpark read from the card record', () => {
  const { resumeObject } = require('../../.cursor-plugin/ultimate-workflow/lib/run-rules.js');
  const got = resumeObject({ flag: { card: 'v1', reason: 'r' }, back: { testFiles: ['t'], verifyPassedFirst: ['t::a'] } });
  assert.deepStrictEqual(got, { card: 'v1', reason: 'r', testFiles: ['t'], verifyPassedFirst: ['t::a'] });
});

test('a verify card whose build does not finish still keeps the first-run list when it is parked', async () => {
  const r = responder({ red: ['v1'], on: wroteGreen(['test/v1.test.js::all hours']) });
  const { result } = await run(baseArgs([card('v1')]), r);
  assert.notEqual(result.cards[0].status, 'committed');
  assert.match(r.prompt('v1:park'), /\["test\/v1\.test\.js::all hours"\]/);
});

test('a verify card with some tests failing and some passing names the ones that passed', async () => {
  const r = responder({ on: (call, who, role) => (role === 'write-tests' ? { filesWritten: ['test/v1.test.js'], testsFailAsExpected: true, unexpectedlyPassing: ['test/v1.test.js::the header stays'], summary: 'mixed' } : undefined) });
  const { result } = await run(baseArgs([card('v1')]), r);
  assert.deepStrictEqual(result.verifyPassedFirst, [{ card: 'v1', tests: ['test/v1.test.js::the header stays'] }]);
});

test('a parked verify card whose new tests all failed first writes an empty record, which clears an older one; a task card writes none', async () => {
  const v = responder({ red: ['v1'] });
  await run(baseArgs([card('v1')]), v);
  assert.match(v.prompt('v1:park'), /verify-first\.json/);
  assert.match(v.prompt('v1:park'), /<<<CONTENT\n\[\]\nCONTENT>>>/);
  const t = responder({ red: ['1'] });
  await run(baseArgs([card('1')]), t);
  assert.doesNotMatch(t.prompt('1:park'), /verify-first\.json/);
});


// --- the same real run: the diagnosis said the machine was at fault, and the run spent two more rounds on it ----------------
const envCause = { cause: 'dashboard/node_modules is not in this worktree.', signature: 'no-node-modules', suggestedFix: 'Add setup: npm ci to the plan header.', confidence: 'high', kind: 'env' };

// PLAN-lighter-flow.md, card start (rule 14): one round tries the repair before the stop.
test('a second diagnosis of kind env ends the card, names what is missing, asks no decision and stops the run', async () => {
  const r = responder({ red: ['1'], on: (call, who, role) => (/^diagnose-/.test(role) ? envCause : undefined) });
  const { result } = await run(baseArgs([card('1'), card('2')]), r);
  assert.ok(r.labels().includes('1:attempt-2'), r.labels().join(' '));
  assert.ok(!r.labels().includes('1:attempt-3'), r.labels().join(' '));
  assert.equal(result.cards[0].status, 'parked', JSON.stringify(result.cards[0]));
  assert.match(result.cards[0].reason, /the environment is not ready: dashboard\/node_modules is not in this worktree\. Fix: Add setup: npm ci/);
  assert.ok(!r.labels().includes('2:write-tests'), 'the next card meets the same machine, so it does not start');
  assert.match(String(result.stopped), /the environment is not ready/);
});

test('a diagnosis of another kind still gets its next round, and the code round is told the limits of a repair', async () => {
  const r = responder({ red: ['1'] });
  await run(baseArgs([card('1')]), r);
  assert.ok(r.labels().includes('1:attempt-2'), r.labels().join(' '));
  assert.match(r.prompt('1:attempt-1'), /create no link or copy to anything outside this working folder/);
  assert.doesNotMatch(r.prompt('1:attempt-2'), /the one round that repairs it/);
});

// --- the same real run: nine faults --------------------------------------------------------------------------------------
const failOnce = { passed: false, failures: ['t::docker'], output: 'AssertionError: still running', summary: 'one fails' };
const passRun = { passed: true, failures: [], summary: 'full run passed' };

test('real 1: a full run that fails and then passes by itself changes nothing and is reported as unstable', async () => {
  const r = responder({ fullRun: () => failOnce, rerun: () => passRun });
  const { result } = await run(baseArgs([card('1')]), r);
  assert.ok(!r.labels().some((l) => /full-suite[^:]*:(fix-\d+|diagnose)$/.test(l)), r.labels().join(' '));
  assert.match(result.fullSuite.text, /^Full suite: passed\. UNSTABLE: failed one time and passed the next, nothing was changed for it: t::docker$/);
});

const lineList = (n) => Array.from({ length: n }, (_, i) => `line ${i + 1}\n`).join('');

/**
 * The answer of the `settle:state` step (its state, then its prepare) from one real call of the prepare command, on a commit that adds `added` (file name to
 * number of lines). Only the plugin path and the base of these fake runs are replaced. No field is typed here.
 */
function realPrepare(prompt, added) {
  const world = harness.createWorld({ files: { 'README.md': 'x\n' } });
  const base = world.main.head();
  for (const [file, n] of Object.entries(added)) world.main.write(file, lineList(n));
  world.main.commit('the change under review');
  fs.mkdirSync(path.join(world.main.dir, '.ultimate-workflow', 'run', 'f'), { recursive: true });
  const all = harness.parseStep(prompt).commands;
  const command = all.find((c) => / prepare --range /.test(c));
  const real = command.replace('node "/p/experts/experts.js"', () => `node "${harness.fwd(harness.CLI)}"`).replace('abc1234..HEAD', `${base}..HEAD`);
  const ran = world.sh(real);
  assert.equal(ran.status, 0, ran.stdout + ran.stderr);
  return { outputs: all.map((c) => ({ command: c, output: c === command ? ran.line : JSON.stringify({ ok: true, head: 'head1', reviewedHead: '', harvestBranch: '' }) })) };
}

test('real 3 and 5: two findings in one file get one agent, and a file the diff holds is fixed also outside the card paths', async () => {
  const findings = [
    { file: 'reports/check.md', line: 1, what: 'a generated report is committed', howItFails: 'noise', confidence: 'high' },
    { file: 'reports/check.md', line: 2, what: 'the same report, a second reader', howItFails: 'noise', confidence: 'high' },
  ];
  const r = responder({ reviewFindings: findings, fix: () => ({ green: true, filesChanged: ['src/1/x.js'], summary: 'fixed', resolved: [1, 2] }), on: (call, who, role) => (who === 'settle' && role === 'state' ? realPrepare(call.prompt, { 'reports/check.md': 20, 'src/1/x.js': 20 }) : undefined) });
  const { result } = await run(baseArgs([card('1')]), r);
  const fixes = r.labels().filter((l) => /^review-fix:\d+$/.test(l));
  assert.equal(fixes.length, 1, r.labels().join(' '));
  const p = r.prompt('review-fix:1');
  assert.match(p, /a generated report is committed/);
  assert.match(p, /the same report, a second reader/);
  assert.equal(result.review.fixed.length, 2);
});

test('real 7: a small change is reviewed with the correctness and security lenses beside the experts; a large one with all', async () => {
  const sized = (n) => responder({ on: (call, who, role) => (who === 'settle' && role === 'state' ? realPrepare(call.prompt, { 'src/1/x.js': n }) : undefined) });
  const small = sized(120);
  await run(baseArgs([card('1')]), small);
  assert.deepStrictEqual(small.labels().filter((l) => /^review:(correctness|security|simplicity|surgical-scope|test-coverage)$/.test(l)).sort(), ['review:correctness', 'review:security']);
  const big = sized(2000);
  await run(baseArgs([card('1')]), big);
  assert.ok(big.labels().includes('review:simplicity') && big.labels().includes('review:test-coverage'), big.labels().join(' '));
});

test('real 4: with no related-tests command the agents are told to name their tests and never to run the suite', async () => {
  const r = responder();
  await run(baseArgs([card('1')], { related: false }), r);
  const p = r.prompt('1:attempt-1');
  assert.match(p, /The plan names no command for related tests/);
  assert.match(p, /--targeted-file \.ultimate-workflow\/run\/targeted\.txt/);
  assert.match(r.prompt('1:write-tests'), /Run only those: do not run the whole suite/);
  const has = responder();
  await run(baseArgs([card('1')], { related: true }), has);
  assert.doesNotMatch(has.prompt('1:attempt-1'), /names no command for related tests/);
});

test('real 6: when every verify test passes first, one command confirms it and no code agent runs; a refusal keeps the code round', async () => {
  const wrote = (call, who, role) => (who === 'v1' && role === 'write-tests' ? { filesWritten: ['test/v1.test.js'], testsFailAsExpected: false, unexpectedlyPassing: ['test/v1.test.js::all hours'], targetedCommand: 'node --test test/v1.test.js', summary: 'green' } : undefined);
  // The tests-before step runs the one targeted command, and its answer is the confirmation.
  const confirming = (ok) => (call, who, role) => (who === 'v1' && role === 'tests-before'
    ? steps(...String(call.prompt).split('\n').filter((l) => /^\d+\. (?!Write the file)(?!.*--notes-file)/.test(l)).map((l) => (/--targeted-file/.test(l) ? { ok } : /test-guard/.test(l) ? { ok: true, files: 1 } : { ok: true })))
    : wrote(call, who, role));
  const yes = responder({ on: confirming(true) });
  const a = await run(baseArgs([card('v1')]), yes);
  assert.ok(!yes.labels().includes('v1:attempt-1'), yes.labels().join(' '));
  assert.ok(!yes.labels().includes('v1:confirm-passed'), 'the same tests do not run again in a step of their own');
  assert.equal(yes.calls.filter((c) => /--targeted-file/.test(c.prompt)).length, 1, 'one targeted run');
  assert.deepStrictEqual(a.result.counts, { committed: 1 }, JSON.stringify(a.result.cards));
  assert.deepStrictEqual(a.result.verifyPassedFirst, [{ card: 'v1', tests: ['test/v1.test.js::all hours'] }]);
  const no = responder({ on: confirming(false) });
  await run(baseArgs([card('v1')]), no);
  assert.ok(no.labels().includes('v1:attempt-1'), no.labels().join(' '));
  assert.ok(!no.labels().includes('v1:confirm-passed'), 'a refusal is not run a second time');
});

test('real 9: the summary says first that a card needs your decision', async () => {
  const r = responder({ on: (call, who, role) => (role === 'decisions' ? steps({ ok: true, card: who, major: [{ kind: 'declared', what: 'a new dependency' }], minor: [] }) : undefined) });
  const { result } = await run(baseArgs([card('1')]), r);
  assert.match(result.summary, /^1 NEED YOUR DECISION, 0 committed/);
});

// --- Run 1c (2026-11-29): a resume that builds nothing still names the cards of the branch --------------------------------
test('a resume that builds no card names the cards an earlier session committed, in the summary and the result', async () => {
  const r = responder()
  const { result } = await run(baseArgs([card('1', { committed: '09eae65dd138' }), card('v1', { depends: ['1'], dropped: true })], { resume: { all: true } }), r)
  assert.match(result.summary, /^0 committed \(and 1 committed earlier\), 0 parked, 0 blocked, 1 dropped/)
  assert.deepStrictEqual(result.earlier.filter((e) => e.status === 'committed'), [{ card: '1', status: 'committed', earlierRun: true, title: 'card 1', commit: '09eae65dd138' }])
  assert.strictEqual(result.fullSuiteRan, false)
  const fresh = await run(baseArgs([card('1')]), responder())
  assert.doesNotMatch(fresh.result.summary, /committed earlier/)
})

test('a verify card that card-commit verifies with no commit settles the run: it is reviewed, and a later card can start', async () => {
  const r = responder({ on: (call, who, role) => (who === 'v1' && role === 'commit' ? steps({ ok: true, card: 'v1', verified: true, commit: '', files: [] }) : undefined) })
  const { result } = await run(baseArgs([card('1'), card('v1', { depends: ['1'] }), card('2', { depends: ['v1'] })], { situation: 'bugfix' }), r)
  const v1 = result.cards.find((c) => c.card === 'v1')
  assert.deepStrictEqual([v1.status, v1.commit], ['verified', ''])
  assert.match(v1.reason, /changed no file, so it has no commit/)
  assert.strictEqual(result.cards.find((c) => c.card === '2').status, 'committed', 'a card that depends on v1 starts')
  assert.match(result.summary, /^2 committed, 1 verified with no commit, 0 parked/)
  assert.doesNotMatch(result.summary, /waiting for/, result.summary)
  assert.match(result.summary, /Reviewed by the experts/, result.summary)
})

test('a resume names an earlier verified card as done, not as one to wait for', async () => {
  const { result } = await run(baseArgs([card('1', { committed: 'abc123abc123' }), card('v1', { depends: ['1'], committed: 'verified' })], { resume: { all: true } }), responder())
  assert.deepStrictEqual(result.earlier.map((e) => [e.card, e.status]), [['1', 'committed'], ['v1', 'verified']])
  assert.doesNotMatch(result.summary, /waiting for/, result.summary)
})
