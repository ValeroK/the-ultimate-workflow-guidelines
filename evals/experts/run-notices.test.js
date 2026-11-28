'use strict';

// PLAN-run-faults.md, card 10 (goals G3, G4 and G6): the notices of a run. In-process tests give notify a recording
// sender or spawn function. The tests that start the product as separate processes remove ULTIMATE_WORKFLOW_NOTIFY and
// load lib/notify-recorder.js into every child process, so no call reaches a real notifier. They count the calls in the
// recorder's log; the `desktop` field of notifications.jsonl is not proof of a send.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const h = require('./lib/run-harness.js');
const { loadWorkflow } = require('../security-expert/lib/run-workflow.js');
const autopilot = require('../../.cursor-plugin/ultimate-workflow/experts/autopilot.js');

const RECORDER = path.join(__dirname, 'lib', 'notify-recorder.js');
const RUN = path.join(h.PLUGIN, 'phases', 'run.js');
const STOP_NEXT = 'Next: read the report, then /ultimate-workflow:feature --resume';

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

/** From here on every child process of the world has the recorder, and notices are on. Proven before the product runs. */
function record(world, mode = '') {
  const log = path.join(world.root, 'notifier.log');
  Object.assign(world.env, { NODE_OPTIONS: `--require "${h.fwd(RECORDER)}"`, UW_NOTIFY_LOG: log, UW_NOTIFY_MODE: mode });
  delete world.env.ULTIMATE_WORKFLOW_NOTIFY;
  const probe = world.sh('node -p "require(\'child_process\').uwNotifyRecorder === true"');
  assert.strictEqual(probe.stdout.trim(), 'true', `the recorder is not loaded in a child process: ${probe.stdout}${probe.stderr}`);
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
    .map((c) => ({ ...c, title: c.title !== undefined ? c.title : c.args[c.args.length - 2], body: c.body !== undefined ? c.body : c.args[c.args.length - 1] }));
  const of = (kind) => calls().filter((c) => c.title.endsWith(kind === 'finished' ? ' run finished' : ` ${kind}`));
  return { calls, of };
}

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
  'a review-fix decision': { files: GREEN_FILES, findings: { correctness: [finding] }, reason: /a fix of a review finding needs a decision/, override: (agent) => (isReviewFix(agent) ? fixes(agent, { 'src/b.js': source(3) }, MAJOR) : undefined) },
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
  test(`a held decision and each run stop send one desktop notice when they happen: ${name}`, async () => {
    const world = setup({ files: row.files || FILES, cards: row.plan || [CARD] });
    const notices = record(world);
    const started = world.start();
    const seen = [];
    const mark = (label) => seen.push({ label, stops: notices.of('stopped').length, held: notices.of('needs-decision').length });
    const done = await world.run(started, models({
      findings: row.findings || {},
      ...(row.cards ? { cards: row.cards } : {}),
      override: async (agent) => {
        if (agent.label === 'harvest') mark('harvest');
        return row.override ? row.override(agent) : undefined;
      },
    }), { before: (step) => mark(step.label) });
    const { result } = done;
    assert.match(String(result.stopped), row.reason, result.summary);
    if (row.reach) assert.ok(done.labels().includes(row.reach), done.labels().join(' '));
    // Every later step of the run already has the one stop call.
    const later = seen.filter((s) => s.label === 'harvest' || s.label === 'finished:notify');
    assert.ok(later.some((s) => s.label === 'finished:notify'), JSON.stringify(seen.map((s) => s.label)));
    if (!row.held) assert.ok(later.some((s) => s.label === 'harvest'), JSON.stringify(seen.map((s) => s.label)));
    for (const s of later) assert.strictEqual(s.stops, 1, `at ${s.label}: ${JSON.stringify(notices.calls())}`);
    const stops = notices.of('stopped');
    assert.strictEqual(stops.length, 1, JSON.stringify(notices.calls()));
    assert.match(stops[0].body, row.reason);
    assert.ok(stops[0].body.includes(STOP_NEXT), `the next command is whole: ${stops[0].body}`);
    assert.strictEqual(stops[0].title, `ultimate-workflow f: ${row.card ? `card ${row.card} ` : ''}stopped`);
    const held = notices.of('needs-decision');
    assert.deepStrictEqual(held.map((c) => c.title), (row.held || []).map((c) => `ultimate-workflow f: card ${c} needs-decision`), JSON.stringify(held));
    for (const [i, c] of held.entries()) {
      assert.match(c.body, /needs a decision the plan does not state/);
      assert.ok(c.body.includes(`Next: /ultimate-workflow:feature --resume ${row.held[i]} --accept`), `the next command is there: ${c.body}`);
    }
    if (row.held) assert.strictEqual(seen.find((s) => s.label === 'b:start').held, 1, 'the held notice comes before the next card');
    assert.strictEqual(notices.of('finished').length, 1, 'the end notice stays');
    assert.strictEqual(notices.calls().length, stops.length + held.length + 1, JSON.stringify(notices.calls()));
  });
}

// ---- which kinds, how often ----

/** In-process: notices on, with a recording sender in place of the operating system program. */
function inProcess(fn) {
  const world = h.createWorld({ files: { 'x.txt': 'x\n' } });
  const saved = process.env.ULTIMATE_WORKFLOW_NOTIFY;
  delete process.env.ULTIMATE_WORKFLOW_NOTIFY;
  const sent = [];
  const send = (kind, extra = {}) => autopilot.notify(world.main.dir, { feature: 'f', kind, reason: `a ${kind} notice`, desktop: (title) => (sent.push(title), 'sent'), ...extra });
  try {
    fn({ world, sent, send });
  } finally {
    if (saved === undefined) delete process.env.ULTIMATE_WORKFLOW_NOTIFY;
    else process.env.ULTIMATE_WORKFLOW_NOTIFY = saved;
  }
}
const linesOf = (world, name) => world.main.read(`.ultimate-workflow/run/f/${name}`).split('\n').filter(Boolean);

test('only a held decision, a stop and the end reach the desktop', () => {
  inProcess(({ sent, send }) => {
    const DESKTOP = ['needs-decision', 'stopped', 'finished'];
    const files = autopilot.NOTIFY_KINDS.filter((k) => !DESKTOP.includes(k));
    // Many file-only events, each of another card, do not use the limit.
    for (let i = 0; i < 40; i++) for (const kind of files) assert.strictEqual(send(kind, { card: `c${i}` }).desktop, 'file-only', kind);
    assert.deepStrictEqual(sent, []);
    for (const kind of DESKTOP) assert.strictEqual(send(kind, { card: kind === 'finished' ? '' : 'late' }).desktop, 'sent', kind);
    assert.strictEqual(sent.length, 3);
  });
});

test('one desktop notice is sent per card and kind across separate processes', () => {
  const world = setup({ files: GREEN_FILES });
  const notices = record(world);
  world.start();
  const notify = (kind, card) => {
    const r = world.cli(['notify', '--feature', 'f', '--kind', kind, '--card', card, '--reason', `${kind} of ${card}`]);
    assert.ok(r.json && r.json.ok === true, `${r.stdout}${r.stderr}`);
  };
  notify('needs-decision', 'a');
  notify('needs-decision', 'a');
  assert.strictEqual(notices.calls().length, 1, JSON.stringify(notices.calls()));
  notify('needs-decision', 'b');
  assert.strictEqual(notices.calls().length, 2);
  notify('stopped', 'a');
  assert.strictEqual(notices.calls().length, 3);
  assert.strictEqual(linesOf(world, 'notifications.md').length, 4, 'every notice is in the file');
  // A new run can send again.
  world.start({ resume: true });
  notify('needs-decision', 'a');
  assert.strictEqual(notices.calls().length, 4, JSON.stringify(notices.calls()));
});

test('the limit per run holds and the end notice is still sent', () => {
  inProcess(({ world, sent, send }) => {
    const limit = autopilot.NOTIFY_LIMIT;
    assert.ok(Number.isInteger(limit) && limit > 0, `NOTIFY_LIMIT is exported: ${limit}`);
    const results = [];
    for (let i = 0; i < limit + 2; i++) results.push(send(i % 2 ? 'stopped' : 'needs-decision', { card: `c${i}` }).desktop);
    assert.strictEqual(sent.length, limit);
    assert.deepStrictEqual(results.slice(limit), ['file-only', 'file-only']);
    assert.strictEqual(send('finished').desktop, 'sent');
    assert.strictEqual(sent.length, limit + 1);
    assert.strictEqual(linesOf(world, 'notifications.md').length, limit + 3);
  });
});

test('the off setting silences the new notices and keeps the file', () => {
  const world = setup({ files: GREEN_FILES });
  const notices = record(world);
  world.env.ULTIMATE_WORKFLOW_NOTIFY = 'off';
  for (const kind of ['needs-decision', 'stopped', 'finished']) {
    const r = world.cli(['notify', '--feature', 'f', '--kind', kind, '--reason', 'x']);
    assert.strictEqual(r.json.desktop, 'off', r.stdout);
  }
  assert.deepStrictEqual(notices.calls(), []);
  assert.strictEqual(linesOf(world, 'notifications.md').length, 3);
});

// ---- a notice that fails ----

test('a notice that fails never changes or hides the stop: notify stays ok and records the failure', () => {
  inProcess(({ world, send }) => {
    const spawned = (answer) => (title, body) => autopilot.desktopNotify(title, body, { platform: 'linux', spawn: answer });
    const rows = [
      ['the sender throws', () => { throw new Error('no bus'); }, /^failed: no bus/],
      ['the program is missing', spawned(() => ({ error: { code: 'ENOENT' }, status: null })), /^failed: ENOENT/],
      ['it exits non-zero', spawned(() => ({ status: 1, stderr: 'no service\n' })), /^failed: exit 1/],
      ['it times out', spawned(() => ({ error: { code: 'ETIMEDOUT' }, status: null })), /^failed: ETIMEDOUT/],
    ];
    for (const [i, [name, desktop, says]] of rows.entries()) {
      const r = send('needs-decision', { card: `c${i}`, desktop });
      assert.strictEqual(r.ok, true, name);
      assert.match(r.desktop, says, name);
      assert.match(JSON.parse(linesOf(world, 'notifications.jsonl').pop()).desktop, says, name);
    }
  });
});

/** The run of two held cards, and what the user sees of it, with the ids, times and folders taken out. */
async function heldRun({ mode = '', broken = false } = {}) {
  const world = setup({ files: GREEN_FILES, cards: [CARD, SECOND] });
  const notices = record(world, mode);
  const started = world.start();
  // A folder in the place of a notice file: it cannot be appended to, also by root.
  if (broken) for (const name of ['notifications.md', 'notifications.jsonl']) fs.mkdirSync(path.join(world.main.dir, '.ultimate-workflow', 'run', 'f', name), { recursive: true });
  const done = await world.run(started, models(TWO_HELD));
  world.main.write('.ultimate-workflow/run/output.json', JSON.stringify({ result: done.result }));
  const finish = world.cli(['run-finish', '--output', '.ultimate-workflow/run/output.json', '--plan', world.planFile]);
  assert.ok(finish.json && finish.json.ok === true, `${finish.stdout}${finish.stderr}`);
  const normal = (text) => String(text).split(world.root).join('ROOT').replace(/\b[0-9a-f]{7,40}\b/g, 'ID').replace(/\d{4}-\d\d-\d\d(T[\d:.]+Z)?/g, 'DAY');
  const seen = {
    cards: done.result.cards.map((c) => [c.card, c.status, c.branch, c.parkOk, normal(c.reason)]),
    stopped: normal(done.result.stopped),
    summary: normal(done.result.summary),
    report: normal(world.main.read(finish.json.report)).replace(/^.*\b(tokens|duration|agents)\b.*$/gim, ''),
    parked: world.main.git('for-each-ref', '--format=%(refname)', 'refs/heads/uw/parked').split('\n').filter(Boolean),
  };
  return { world, done, notices, seen };
}

test('a notice that fails never changes or hides the stop: the run ends as with a notice that works', async () => {
  const good = await heldRun();
  assert.match(good.seen.stopped, /two cards in a row/);
  assert.strictEqual(good.seen.parked.length, 2, JSON.stringify(good.seen.parked));
  assert.strictEqual(good.notices.calls().length, 4, JSON.stringify(good.notices.calls()));
  for (const mode of ['throw', 'missing', 'exit', 'timeout']) {
    const bad = await heldRun({ mode });
    assert.deepStrictEqual(bad.seen, good.seen, mode);
    assert.strictEqual(bad.notices.calls().length, 4, mode);
    const answers = bad.done.commands.filter((c) => / notify /.test(c.command)).map((c) => c.json);
    assert.ok(answers.length >= 4 && answers.every((a) => a && a.ok === true), `${mode}: ${JSON.stringify(answers)}`);
    const kept = linesOf(bad.world, 'notifications.jsonl').map((l) => JSON.parse(l));
    assert.strictEqual(kept.filter((n) => /^failed: /.test(n.desktop)).length, 4, `${mode}: ${JSON.stringify(kept)}`);
  }
});

test('a notice that fails never changes or hides the stop: a notice file that cannot be written', async () => {
  const good = await heldRun();
  const bad = await heldRun({ broken: true });
  assert.deepStrictEqual(bad.seen.cards, good.seen.cards);
  assert.strictEqual(bad.seen.stopped, good.seen.stopped);
  assert.deepStrictEqual(bad.seen.parked, good.seen.parked);
  assert.strictEqual(bad.notices.calls().length, 4, 'the user still gets each notice');
  const answers = bad.done.commands.filter((c) => / notify /.test(c.command)).map((c) => c.json);
  assert.ok(answers.length >= 4 && answers.every((a) => a && a.ok === true && /notifications\.md/.test(a.fileError)), JSON.stringify(answers));
});

// ---- the text of a notice is data ----

test('notice title and body are passed as data on every platform', () => {
  const HOSTILE = [
    '-t "q" $(touch PWNED) `touch PWNED` \';calc;# <b a="1">&amp;</b>\nsecond line',
    '--help another text with \' and $HOME and </text>',
  ];
  for (const platform of ['win32', 'darwin', 'linux']) {
    const calls = HOSTILE.map((text) => {
      let call = null;
      const spawn = (command, args, options) => ((call = { command, args, options }), { status: 0 });
      assert.strictEqual(autopilot.desktopNotify(`title ${text}`, text, { platform, spawn }), 'sent');
      assert.ok(!call.options.shell, `${platform}: no shell`);
      return call;
    });
    // What arrives is the text with the characters of a line break, a quote, a backtick and a dollar made spaces.
    const arrives = (text) => text.replace(/[\r\n"`$]/g, ' ').slice(0, 300);
    for (const [i, call] of calls.entries()) {
      const [title, body] = [`title ${HOSTILE[i]}`, HOSTILE[i]].map(arrives);
      if (platform === 'win32') {
        assert.deepStrictEqual([call.options.env.UW_NOTIFY_TITLE, call.options.env.UW_NOTIFY_BODY].map((t) => t.trim()), [title.slice(0, 120), body].map((t) => t.trim()));
        for (const a of call.args) assert.ok(!/PWNED|calc|another text/.test(a), a);
      } else if (platform === 'darwin') {
        assert.deepStrictEqual(call.args.slice(-2).map((t) => t.trim()), [title.slice(0, 120), body].map((t) => t.trim()));
        const scripts = call.args.filter((a, n) => call.args[n - 1] === '-e');
        for (const a of scripts) assert.ok(!/PWNED|calc|another text/.test(a), a);
        // No argument after the script can be read as an option of osascript.
        for (const a of call.args.slice(-2)) assert.ok(!a.startsWith('-'), a);
      } else {
        assert.strictEqual(call.args[0], '--', JSON.stringify(call.args));
        assert.deepStrictEqual(call.args.slice(1), [title.slice(0, 120), body]);
      }
    }
    // A text with a leading dash too, as a title of its own.
    let dashed = null;
    autopilot.desktopNotify('-e', '-e do shell script', { platform, spawn: (command, args) => ((dashed = args), { status: 0 }) });
    if (platform === 'darwin') assert.ok(dashed.slice(-2).every((a) => !a.startsWith('-')), JSON.stringify(dashed));
    if (platform !== 'darwin') assert.strictEqual(calls[0].command, platform === 'win32' ? 'powershell.exe' : 'notify-send');
    if (platform !== 'linux') {
      const script = (call) => (platform === 'win32' ? call.args : call.args.slice(0, -2));
      assert.deepStrictEqual(script(calls[0]), script(calls[1]), `${platform}: the script is the same for two texts`);
    }
  }
});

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
      if (/^full-suite(-again)?:run$/.test(agent.label)) {
        const r = agent.sh(`${args.verify} --full`);
        return { passed: r.status === 0, failures: [], summary: 'ran', output: r.stdout };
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
  for (const label of ['a:tests-before', 'a:loop-1', 'a:commit','review-fix:loop-1', 'review-fix:commit', 'full-suite:run']) assert.ok(done.commands.some((c) => c.label === label), `${label} did not run a command: ${done.commands.map((c) => c.label).join(' ')}`);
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
