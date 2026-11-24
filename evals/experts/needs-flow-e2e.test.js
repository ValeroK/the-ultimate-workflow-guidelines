'use strict';

// PLAN-needs-driven-flow.md, card 4: the phase scripts, driven end to end (needs N2, N3, N4, N5; goals G5, G7).
//
// What is real here: the phase scripts (`build.js`, `run.js`, loaded with `loadWorkflow`, so the shared build loop block is
// the assembled one), every `experts.js` command a step runs (`card-commit`, `decisions`, `loop-step`, `loop-note`,
// `run-report` and the rest), and a temp git repository. What is a fake: the agents. A step agent (the ones that carry the
// STEPS schema) runs the numbered commands of its prompt in a shell in that repository, writes the files its prompt asks it to
// write, and returns what they printed, as the host's agent does. A role agent (tests, code, diagnosis, tester) is scripted:
// it writes the file a real one would write and says what it did. No model reads anything, so green here proves the script's
// decisions and the commands' answers fit together; it does not prove how a model reads a prompt.
//
// Contract of the phase scripts under test (the plan names the behaviour; the names below are this card's choice):
//   - A card named `v` or `v<N>` is a verify card. A card has a loop of its own: after every code round the script runs the
//     step `<card>:loop-<round>` (one `experts.js loop-step --feature F --card C --round N --kind task|verify --status
//     green|red [--failure-file P]` command) and reads the `outcome` of its JSON line. `continue` runs the next round,
//     `resolved` and `resolved-note` end it green, `decision` parks the card as needs-decision. Anything else, a line that is
//     not JSON, no line, `ok: false`, ends as `decision`: the script never reads a missing answer as `continue` or `resolved`.
//   - The entry of a card in the result has `loop: { outcome, rounds, failedStep }`; `failedStep` is `loop-step`, `loop-note` or
//     `git` when that command gave no usable answer, and is absent otherwise. `build.js` takes `args.feature` and `args.cli`
//     (as `run.js` does) and has the same `loop` object in its result. A step writes a file the way `run.js` does, with a
//     line `Write the file <path> with the Write tool` and the text between `<<<CONTENT` and `CONTENT>>>`, then numbered commands.
//   - A diagnosis carries `kind`: `fix`, `wiring`, `test-correction` or `env`. A diagnosis of kind `wiring` makes the script run
//     the step `<card>:note-<round>` (one `experts.js loop-note --kind wiring ...`) before the next round starts, and the
//     green step after it passes `--noted`, so the outcome is `resolved-note`.
//   - `args.situation` is `new`, `change` or `bugfix`. `args.pinned` lists the ids (the test file names) of tests that may pass
//     before the code in a `change` plan. A card whose tests passed before the code is parked, as before, unless every
//     such test is pinned.
//   - The run result has `totals: { rounds, tokens }`. `rounds` is the sum of the rounds of every card and fix. `tokens` is the
//     sum of the `tokens` number that each agent result reports (a result with none counts 0).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { loadWorkflow } = require('../security-expert/lib/run-workflow.js');

const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const CLI_FILE = path.join(PLUGIN, 'experts', 'experts.js');
const RUN = path.join(PLUGIN, 'phases', 'run.js');
const BUILD = path.join(PLUGIN, 'phases', 'build.js');
const FEATURE = 'f';

const made = [];
process.on('exit', () => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});
const tmp = () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uw-e2e-')));
  made.push(dir);
  return dir;
};
const git = (cwd, ...a) => {
  const r = spawnSync('git', a, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
const write = (dir, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};
const exists = (dir, rel) => fs.existsSync(path.join(dir, rel));
const read = (dir, rel) => fs.readFileSync(path.join(dir, rel), 'utf8');

const PLAN = (situation = 'new', harness = false) => `---
phase: build
plan_confirmed: true
tests_confirmed: true
experts: []
---

# PLAN: f

## Goal

A flow that adds two numbers and shows them.

## Needs

- N1: a user sees the sum of two numbers
  tasks: 1, 2
  verify: v1

## Situation

${situation}: the reason

## Cards

${harness ? '- h: harness\n  paths: test/harness.js\n' : ''}- 1: adder
  paths: src/add.js${harness ? '\n  depends: h' : ''}
- 2: view
  paths: src/view.js
  depends: 1
- v1: the flow
  paths: test/flow.test.js
  depends: 1, 2
`;

const card = (name, extra = {}) => ({
  name,
  title: `card ${name}`,
  paths: name === 'v1' ? ['test/flow.test.js'] : [`src/${name === '1' ? 'add' : 'view'}.js`],
  depends: name === 'v1' ? ['1', '2'] : name === '2' ? ['1'] : [],
  carried: [],
  experts: [],
  briefs: [],
  reviewSkills: {},
  preflight: { ok: true, contextFile: `.ultimate-workflow/run/${FEATURE}/cards/${name}/context.md` },
  ...extra,
});

/** A repository with a committed plan and two source files, on the run branch the run commits to. */
function world({ situation = 'new', cards = ['1', '2', 'v1'], harness = false } = {}) {
  const dir = tmp();
  const box = tmp();
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@localhost');
  git(dir, 'config', 'user.name', 't');
  git(dir, 'config', 'core.autocrlf', 'false');
  write(dir, '.gitignore', '.ultimate-workflow/\n');
  write(dir, 'src/add.js', 'module.exports = () => 0;\n');
  write(dir, 'PLAN-f.md', PLAN(situation, harness));
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
  const base = git(dir, 'rev-parse', 'HEAD');
  const env = { ...process.env, HOME: box, USERPROFILE: box, TMPDIR: box, TEMP: box, TMP: box, ULTIMATE_WORKFLOW_GATES: 'off', ULTIMATE_WORKFLOW_NOTIFY: 'off' };
  delete env.NODE_TEST_CONTEXT;
  const cli = (...a) => spawnSync(process.execPath, [CLI_FILE, ...a], { cwd: dir, encoding: 'utf8', env });
  const branch = cli('run-branch', '--feature', FEATURE);
  assert.strictEqual(branch.status, 0, branch.stdout + branch.stderr);
  const args = {
    plan: 'PLAN-f.md',
    feature: FEATURE,
    cli: `node "${CLI_FILE.replace(/\\/g, '/')}"`,
    base,
    command: 'node --test',
    situation,
    available: [],
    planExperts: [],
    expertsDir: path.join(PLUGIN, 'experts'),
    protocol: 'rules',
    cards: cards.map((n) => card(n)),
  };
  return { dir, env, cli, args, base };
}

const STEP_SCHEMA = (call) => Boolean(call.schema && Array.isArray(call.schema.required) && call.schema.required[0] === 'outputs');

/** What a step agent does with its prompt: write the files, run each numbered command in a shell, and report the output. */
function runStep(w, call) {
  for (const m of call.prompt.matchAll(/Write the file (\S+) with the Write tool[^\n]*\n<<<CONTENT\n([\s\S]*?)\nCONTENT>>>/g)) write(w.dir, m[1], m[2]);
  const commands = call.prompt.split('\n').map((l) => /^\d+\. (?!Write the file)(.+)$/.exec(l)).filter(Boolean).map((m) => m[1]);
  const outputs = commands.map((command) => {
    const r = spawnSync('bash', ['-c', command], { cwd: w.dir, encoding: 'utf8', env: w.env });
    return { command, output: r.stdout.trim() || r.stderr.trim() };
  });
  return { outputs };
}

const json = (r) => JSON.parse(r.stdout.trim().split(/\r?\n/).pop());

/**
 * The scripted agents. `rounds[card]` is a list of what each code round of that card does: `{ green, files, failure, diagnosis }`.
 * A test file is written in the round it is first named by `tests[card]` = { file, text, failsFirst }.
 */
function fakeAgents(w, o = {}) {
  const seen = [];
  const tests = o.tests || {};
  const rounds = o.rounds || {};
  const attempts = {};
  // Each call of a role agent reports a different token count (7, 14, 21, ...); `fn.tokens` is what they reported in all.
  let calls = 0;
  const tick = () => {
    calls += 1;
    fn.tokens += 7 * calls;
    return 7 * calls;
  };
  const fn = async (call) => {
    seen.push(call);
    if (o.on) {
      const own = await o.on(call, w);
      if (own !== undefined) return own;
    }
    if (STEP_SCHEMA(call)) return runStep(w, call);
    const [who, role] = String(call.label).split(':');
    if (role === 'write-tests') {
      const t = tests[who] || { file: `test/${who}.test.js`, text: `// test of ${who}\n`, failsFirst: true };
      write(w.dir, t.file, t.text);
      return { filesWritten: [t.file], testsFailAsExpected: t.failsFirst !== false, ...(t.failsFirst === false ? { unexpectedlyPassing: [t.file] } : {}), summary: 'tests written', tokens: tick() };
    }
    if (/^attempt-/.test(role)) {
      attempts[who] = (attempts[who] || 0) + 1;
      const plan = (rounds[who] || [{ green: true, files: { [`src/${who === '2' ? 'view' : 'add'}.js`]: `// ${who} done\n` } }])[attempts[who] - 1] || { green: true, files: {} };
      for (const [file, text] of Object.entries(plan.files || {})) write(w.dir, file, text);
      return plan.green
        ? { green: true, filesChanged: Object.keys(plan.files || {}), summary: 'green', tokens: tick() }
        : { green: false, filesChanged: Object.keys(plan.files || {}), failureOutput: plan.failure || `fail ${who} ${attempts[who]}`, summary: 'red', tokens: tick() };
    }
    if (/^diagnose-/.test(role)) {
      const n = Number(role.slice('diagnose-'.length));
      const plan = (rounds[who] || [])[n - 1] || {};
      return { cause: 'the pieces are not connected', signature: `sig-${who}-${n}`, suggestedFix: 'connect them', confidence: 'high', kind: 'fix', ...(plan.diagnosis || {}), tokens: tick() };
    }
    if (/^review/.test(who) || who === 'harvest') {
      if (role === 'recheck') return { experts: [] };
      if (role === 'refute') return { verdicts: [] };
      if (who === 'harvest') return { proposals: [], discarded: [] };
      return { lensVerdict: 'ok', findings: [] };
    }
    throw new Error(`unexpected agent ${call.label}`);
  };
  fn.tokens = 0;
  fn.seen = seen;
  fn.labels = () => seen.map((c) => c.label);
  return fn;
}

const runPhase = (w, args, agents) => loadWorkflow(RUN)(args || w.args, agents);

const byCard = (result, name) => result.cards.find((c) => c.card === name);
const commitFiles = (dir, rev) => git(dir, 'show', '--name-only', '--format=', rev).split('\n').filter(Boolean);
const loopState = (w, card) => {
  const file = `.ultimate-workflow/run/${FEATURE}/cards/${card}/loop.json`;
  assert.ok(exists(w.dir, file), `card ${card} has loop state (${file}): the script ran loop-step`);
  return JSON.parse(read(w.dir, file));
};
/** The loop object of a card of the result. */
const loopOf = (c) => {
  assert.ok(c && c.loop && typeof c.loop === 'object', `the entry of the card has a loop object: ${JSON.stringify(c)}`);
  return c.loop;
};

// A verify test is red until the pieces are wired. Round 1 finds that, round 2 writes the wiring.
const WIRED = {
  tests: { v1: { file: 'test/flow.test.js', text: "// the flow: the view shows the sum of the adder\n", failsFirst: true } },
  rounds: {
    v1: [
      { green: false, files: {}, failure: 'AssertionError: view shows undefined, the adder is not called by the view at /tmp/x/src/view.js:3:1' },
      { green: true, files: { 'src/wire.js': '// wires the view to the adder\n' } },
    ],
  },
};

test('end-to-end: a verify step red for unwired pieces ends resolved-note with the wiring written and the note in the report', async () => {
  const w = world();
  const agents = fakeAgents(w, { ...WIRED, rounds: { ...WIRED.rounds, v1: WIRED.rounds.v1.map((r, i) => (i === 0 ? { ...r, diagnosis: { kind: 'wiring', cause: 'the view never calls the adder' } } : r)) } });
  const { result } = await runPhase(w, undefined, agents);
  assert.strictEqual(result.ok, true, JSON.stringify(result));
  const v1 = byCard(result, 'v1');
  assert.strictEqual(v1.status, 'committed', JSON.stringify(v1));
  // The wiring is in the commit of the card, with the verify test, which is green there.
  assert.ok(commitFiles(w.dir, v1.commit).includes('src/wire.js'), `the wiring is committed: ${commitFiles(w.dir, v1.commit)}`);
  assert.ok(commitFiles(w.dir, v1.commit).includes('test/flow.test.js'));
  // The outcome is read from the command, not from the agent: the state of the card says resolved-note on round 2.
  const state = loopState(w, 'v1');
  assert.deepStrictEqual(Object.keys(state.rounds), ['1', '2'], JSON.stringify(state));
  assert.strictEqual(state.rounds['2'].status, 'green');
  assert.strictEqual(loopOf(v1).outcome, 'resolved-note');
  // The note is in the log before round 2 and in the report, in its section, for this card and this round.
  const log = fs.readFileSync(path.join(w.dir, `.ultimate-workflow/run/${FEATURE}/agent-decisions.json`), 'utf8');
  assert.match(log, /the view never calls the adder/);
  const out = 'out/result.json';
  write(w.dir, out, JSON.stringify(result));
  const rep = json(w.cli('run-report', '--result', out, '--out', 'out/report.md'));
  assert.strictEqual(rep.ok, true, JSON.stringify(rep));
  const section = read(w.dir, 'out/report.md').split('## Decisions made by the agent')[1].split(/\n## /)[0];
  assert.match(section, /- card v1, round 2, wiring: the view never calls the adder/);
  assert.ok(agents.labels().indexOf('v1:note-1') < agents.labels().indexOf('v1:attempt-2'), 'the note comes before the next round');
});

test('end-to-end: a verify step red with a plain fix ends resolved, with no note', async () => {
  const w = world();
  const agents = fakeAgents(w, WIRED);
  const { result } = await runPhase(w, undefined, agents);
  assert.strictEqual(loopOf(byCard(result, 'v1')).outcome, 'resolved');
  assert.ok(!agents.labels().some((l) => /:note-/.test(l)), 'no note was written');
  const log = exists(w.dir, `.ultimate-workflow/run/${FEATURE}/agent-decisions.json`) ? read(w.dir, `.ultimate-workflow/run/${FEATURE}/agent-decisions.json`) : '';
  assert.doesNotMatch(log, /wiring/);
});

test('end-to-end: a bugfix plan runs the reproduction before and after', async () => {
  const w = world({ situation: 'bugfix', cards: ['1'] });
  w.args.cards = [card('1')];
  const states = [];
  const agents = fakeAgents(w, {
    tests: { 1: { file: 'test/repro.test.js', text: "// reproduces the empty-file crash\n", failsFirst: true } },
    rounds: { 1: [{ green: true, files: { 'src/add.js': '// the fix\n' } }] },
    on: (call) => {
      // What is on disk when each agent starts: the reproduction exists before the fix, and the fix does not.
      if (/^1:(write-tests|attempt-1)$/.test(call.label)) states.push([call.label, exists(w.dir, 'test/repro.test.js'), read(w.dir, 'src/add.js').includes('the fix')]);
      return undefined;
    },
  });
  const { result } = await runPhase(w, undefined, agents);
  assert.deepStrictEqual(states, [['1:write-tests', false, false], ['1:attempt-1', true, false]]);
  const c = byCard(result, '1');
  assert.strictEqual(c.status, 'committed', JSON.stringify(c));
  assert.deepStrictEqual(commitFiles(w.dir, c.commit).filter((f) => !f.startsWith('PLAN')).sort(), ['src/add.js', 'test/repro.test.js']);
  // The round is counted by the command: green in round 1, one round, resolved.
  assert.deepStrictEqual(loopState(w, '1').rounds, { 1: { status: 'green' } });
  assert.strictEqual(loopOf(c).outcome, 'resolved');
});

test('end-to-end: a change plan with a pinned test runs', async () => {
  const w = world({ situation: 'change', cards: ['1'] });
  w.args.cards = [card('1')];
  w.args.pinned = ['test/pinned.test.js'];
  const agents = fakeAgents(w, {
    tests: { 1: { file: 'test/pinned.test.js', text: "// pins the old behaviour\n", failsFirst: false } },
    rounds: { 1: [{ green: true, files: { 'src/add.js': '// changed\n' } }] },
  });
  const { result } = await runPhase(w, undefined, agents);
  const c = byCard(result, '1');
  // The pinned test ran once before the code with a pass, was not refused, and the card commit exists.
  assert.strictEqual(agents.labels().filter((l) => l === '1:write-tests').length, 1);
  assert.strictEqual(c.status, 'committed', JSON.stringify(c));
  assert.ok(c.commit && /^[0-9a-f]{7,}$/.test(c.commit));
  assert.ok(commitFiles(w.dir, c.commit).includes('test/pinned.test.js'));
  assert.ok(!JSON.stringify(result.cards).includes('tests did not fail first'));
});

test('end-to-end: a change plan with a test that passes first and is not pinned is parked', async () => {
  const w = world({ situation: 'change', cards: ['1'] });
  w.args.cards = [card('1')];
  w.args.pinned = ['test/other.test.js'];
  const agents = fakeAgents(w, { tests: { 1: { file: 'test/new.test.js', text: '// passes at once\n', failsFirst: false } } });
  const { result } = await runPhase(w, undefined, agents);
  const c = byCard(result, '1');
  assert.strictEqual(c.status, 'parked');
  assert.match(c.reason, /tests did not fail first/);
  assert.ok(!agents.labels().includes('1:attempt-1'), 'no code was written against tests that already pass');
});

test('end-to-end: a new-feature plan runs harness, tasks, then verify, and the verify tests are written after the tasks are committed', async () => {
  const w = world({ situation: 'new', cards: ['h', '1', 'v1'], harness: true });
  w.args.cards = [card('h', { paths: ['test/harness.js'], depends: [] }), card('1', { depends: ['h'] }), card('v1', { depends: ['1'] })];
  const agents = fakeAgents(w, { rounds: { h: [{ green: true, files: { 'test/harness.js': '// fake store\n' } }] } });
  const { result } = await runPhase(w, undefined, agents);
  assert.deepStrictEqual(result.cards.map((c) => `${c.card} ${c.status}`), ['h committed', '1 committed', 'v1 committed'], JSON.stringify(result.cards.map((c) => c.reason)));
  // The exact order of the agents that write, in the plan's order, each card's tests, code, then its commit before the next card.
  const writers = agents.labels().filter((l) => /^(h|1|v1):(write-tests|attempt-\d+|commit)$/.test(l));
  assert.deepStrictEqual(writers, ['h:write-tests', 'h:attempt-1', 'h:commit', '1:write-tests', '1:attempt-1', '1:commit', 'v1:write-tests', 'v1:attempt-1', 'v1:commit']);
  // A verify card is given the verify kind in its loop command, a task card the task kind.
  const kinds = agents.seen.filter((c) => /:loop-\d+$/.test(c.label)).map((c) => [c.label, /--kind (\w+)/.exec(c.prompt)[1]]);
  assert.deepStrictEqual(kinds, [['h:loop-1', 'task'], ['1:loop-1', 'task'], ['v1:loop-1', 'verify']]);
});

// Each row breaks one loop command. The script must end the card as a decision, name the step that failed, and make no later agent call for the card.
const BREAKS = [
  { step: 'loop-step', label: /^1:loop-1$/, broken: (c, w) => ({ outputs: [{ command: 'loop-step', output: 'not a json line' }] }) },
  { step: 'loop-step', label: /^1:loop-1$/, broken: () => ({ outputs: [] }) },
  { step: 'loop-step', label: /^1:loop-1$/, broken: () => ({ outputs: [{ command: 'loop-step', output: JSON.stringify({ ok: false, reason: 'boom' }) }] }) },
  { step: 'loop-step', label: /^1:loop-1$/, broken: () => ({ outputs: [{ command: 'loop-step', output: JSON.stringify({ ok: true, outcome: 'maybe' }) }] }) },
  { step: 'loop-note', label: /^1:note-1$/, broken: () => ({ outputs: [{ command: 'loop-note', output: JSON.stringify({ ok: false, reason: 'no log' }) }] }), wiring: true },
  { step: 'loop-note', label: /^1:note-1$/, broken: () => ({ outputs: [] }), wiring: true },
  { step: 'git', label: /^1:commit$/, broken: () => ({ outputs: [{ command: 'card-commit', output: 'fatal: not a git repository' }] }) },
];

for (const row of BREAKS) {
  test(`a failing ${row.step} command ends the card as decision (${row.label}, ${JSON.stringify(row.broken().outputs.map((o) => o.output)).slice(0, 60)})`, async () => {
    const w = world({ cards: ['1'] });
    w.args.cards = [card('1')];
    const agents = fakeAgents(w, {
      rounds: { 1: [{ green: false, files: {}, failure: 'red', diagnosis: row.wiring ? { kind: 'wiring', cause: 'not wired' } : {} }, { green: true, files: { 'src/add.js': '// ok\n' } }] },
      on: (call) => (row.label.test(call.label) ? row.broken(call, w) : undefined),
    });
    const { result } = await runPhase(w, undefined, agents);
    const c = byCard(result, '1');
    const text = JSON.stringify(c);
    assert.strictEqual(c.status, 'needs-decision', text);
    assert.strictEqual(loopOf(c).outcome, 'decision', text);
    assert.strictEqual(loopOf(c).failedStep, row.step, text);
    const at = agents.labels().findIndex((l) => row.label.test(l));
    assert.ok(at !== -1);
    // No agent that works on the card runs after the failed step. The park and the journal are the end of the card, not later work.
    assert.ok(!agents.labels().slice(at + 1).some((l) => /^1:(write-tests|attempt|diagnose|correct-tests)/.test(l)), `no later work: ${agents.labels().slice(at + 1)}`);
    assert.ok(!read(w.dir, 'src/add.js').includes('// ok') || row.step === 'git', 'no later round wrote code');
  });
}

test('a decision keeps the card work on a named branch and resets the main tree', async () => {
  const w = world({ cards: ['1'] });
  w.args.cards = [card('1')];
  const decide = (n) => ({ outputs: [{ command: 'loop-step', output: JSON.stringify({ ok: true, outcome: 'decision', reason: `no progress ${n}` }) }] });
  let n = 0;
  const agents = fakeAgents(w, {
    rounds: { 1: [{ green: false, files: { 'src/add.js': '// half done\n' }, failure: 'red' }] },
    on: (call) => (/^1:loop-\d+$/.test(call.label) ? decide((n += 1)) : undefined),
  });
  const first = await runPhase(w, undefined, agents);
  const c = byCard(first.result, '1');
  assert.strictEqual(c.status, 'needs-decision', JSON.stringify(c));
  assert.match(c.branch, /^uw\/parked\/f\/1/);
  assert.match(git(w.dir, 'show', `${c.branch}:src/add.js`), /half done/, 'the work is on the named branch');
  assert.strictEqual(read(w.dir, 'src/add.js'), 'module.exports = () => 0;\n', 'the main tree is back at the last good commit');
  assert.strictEqual(git(w.dir, 'status', '--porcelain', '--', 'src'), '');
  // A second decision on the same card keeps both branches and does not crash.
  const second = await runPhase(w, undefined, fakeAgents(w, {
    rounds: { 1: [{ green: false, files: { 'src/add.js': '// half done again\n' }, failure: 'red' }] },
    on: (call) => (/^1:loop-\d+$/.test(call.label) ? decide((n += 1)) : undefined),
  }));
  const d = byCard(second.result, '1');
  assert.strictEqual(d.status, 'needs-decision', JSON.stringify(d));
  const branches = git(w.dir, 'branch', '--list', 'uw/parked/f/1*').split('\n').map((s) => s.trim());
  assert.strictEqual(branches.length, 2, branches.join(' | '));
  assert.notStrictEqual(c.branch, d.branch);
});

test('the report totals are the exact sums of rounds and tokens over every card', async () => {
  const w = world();
  // Card 1 needs one round, card 2 two, card v1 three: 6 rounds. Every call of a role agent reports a different token count.
  const agents = fakeAgents(w, {
    rounds: {
      2: [{ green: false, files: {}, failure: 'view fails at once' }, { green: true, files: { 'src/view.js': '// view\n' } }],
      v1: [{ green: false, files: {}, failure: 'flow fails: first' }, { green: false, files: {}, failure: 'flow fails: second, differently' }, { green: true, files: { 'src/wire.js': '// wire\n' } }],
    },
  });
  const { result } = await runPhase(w, undefined, agents);
  assert.deepStrictEqual(result.cards.map((c) => `${c.card} ${c.status}`), ['1 committed', '2 committed', 'v1 committed'], JSON.stringify(result.cards.map((c) => c.reason)));
  assert.strictEqual(agents.seen.filter((c) => /:attempt-\d+$/.test(c.label)).length, 6);
  assert.ok(result.totals && typeof result.totals === 'object', `the result has totals: ${Object.keys(result)}`);
  assert.strictEqual(result.totals.rounds, 6);
  assert.strictEqual(result.totals.tokens, agents.tokens);
  assert.ok(agents.tokens > 0);
});

test('end-to-end: two different failures in the same changed file are not the same failure', async () => {
  const w = world({ cards: ['1'] });
  const same = { 'src/add.js': '// try\n' };
  const agents = fakeAgents(w, {
    rounds: {
      1: [{ green: false, files: same, failure: 'AssertionError: alpha broke' }, { green: false, files: same, failure: 'AssertionError: beta broke' }, { green: true, files: same }],
    },
  });
  const { result } = await runPhase(w, undefined, agents);
  assert.strictEqual(byCard(result, '1').status, 'committed', JSON.stringify(byCard(result, '1')));
  assert.strictEqual(agents.seen.filter((c) => /:attempt-\d+$/.test(c.label)).length, 3);
});

// The scripts of the phases are the same ones a user runs: build.js has the loop too.
test('build.js: a red round is judged by loop-step, and the build ends as a decision on the same failure twice', async () => {
  const w = world();
  const seen = [];
  const { result } = await loadWorkflow(BUILD)({ plan: 'PLAN-f.md', command: 'node --test', feature: FEATURE, cli: w.args.cli }, async (call) => {
    seen.push(call);
    if (/write-tests/.test(call.label)) return { filesWritten: ['test/a.test.js'], testsFailAsExpected: true, summary: 'red' };
    if (/attempt-/.test(call.label)) return { green: false, filesChanged: ['src/add.js'], failureOutput: 'AssertionError: 3 !== 4 at /x/a.js:3:1', summary: 'red' };
    if (/diagnose-/.test(call.label)) return { cause: 'wrong', signature: `s${seen.length}`, suggestedFix: 'x', confidence: 'low' };
    if (STEP_SCHEMA(call)) return runStep(w, call);
    throw new Error(`unexpected agent ${call.label}`);
  });
  const loopCalls = seen.filter((c) => /loop-\d+$/.test(c.label));
  assert.ok(loopCalls.length >= 2, `build.js ran loop-step after each red round: ${seen.map((c) => c.label)}`);
  assert.ok(loopCalls.every((c) => /loop-step/.test(c.prompt)));
  assert.strictEqual(seen.filter((c) => /attempt-\d+$/.test(c.label)).length, 2, 'the same normalized failure twice stops the build in round 2, before the cap');
  assert.strictEqual(result.ok, false);
  assert.ok(result.loop && typeof result.loop === 'object', `the build result has a loop object: ${JSON.stringify(Object.keys(result))}`);
  assert.strictEqual(result.loop.outcome, 'decision');
});

// Card 1 left this test for this card: it needs the three files of cards 2 to 4.
test('new test files exist, with no skip, todo or only', () => {
  for (const f of ['needs-phases.test.js', 'loop.test.js', 'needs-flow-e2e.test.js']) {
    assert.ok(fs.existsSync(path.join(__dirname, f)), `${f} exists`);
    const text = fs.readFileSync(path.join(__dirname, f), 'utf8');
    assert.doesNotMatch(text, /\b(?:test|it)\.(?:skip|todo|only)\b|\{\s*(?:skip|todo|only)\s*:/, `${f} has no skip, todo or only`);
  }
});
