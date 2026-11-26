'use strict';

// PLAN-needs-driven-flow.md, card 3: the loop commands, the decision log and the boundary removal.
//
// Contract under test (the plan names the commands and outcomes; the flags and files below are the
// choices of this card, written down here so the code and the tests agree):
//
//   experts.js loop-step --feature F --card C --round N [--kind task|verify] --status green|red
//                        [--failure-file P] [--files a,b] [--test NAME] [--noted]
//     prints one JSON line with `outcome` (continue, resolved, resolved-note or decision), `round`,
//     `rounds`, `hash` (of the normalized failure), `failure` (cut) and `cut`. A task card has 3 rounds,
//     a verify card 4. State is `.ultimate-workflow/run/F/cards/C/loop.json`. Every error, a missing
//     card, a missing or corrupt state, an empty failure, an unknown status, answers outcome `decision`.
//   experts.js loop-note --feature F --card C --round N --kind fix|test-correction|wiring|env --text T
//                        [--plan P --plan-line L] [--file F]
//     prints one JSON line with `ok` and, when ok, `file` (the decision log). A test correction names a
//     plan line that is in the plan, and does not lower the number of assertion calls of --file.
//   run-report prints a section `## Decisions made by the agent` from that log, and no "Out of scope".
//   `scope` is a no-op, and `decisions` no longer reads the card's paths for a deleted or renamed file.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const CLI = path.join(PLUGIN, 'experts', 'experts.js');

const made = [];
process.on('exit', () => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});
const tmp = () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uw-loop-')));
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
const read = (dir, rel) => fs.readFileSync(path.join(dir, rel), 'utf8');
const lastJson = (r) => {
  const line = r.stdout.trim().split(/\r?\n/).pop();
  try {
    return JSON.parse(line);
  } catch {
    throw new Error(`not one JSON line: stdout=${r.stdout} stderr=${r.stderr}`);
  }
};

const PLAN = `---
phase: build
plan_confirmed: true
tests_confirmed: true
experts: []
---

# PLAN: flow

## Goal

A flow.

## Decisions

- the check for a wired verify test says the agent writes a note

## Needs

- N1: the flow works
  tasks: 1, 2
  verify: v

## Cards

- 1: adder
  paths: src/add.js
- 2: schema
  paths: db/**
- v: verify the flow
  depends: 1, 2
`;

/** A temp repo with a committed plan and one source file, and a HOME and TMPDIR of its own that stay empty. */
function world({ plan = PLAN, files = {} } = {}) {
  const dir = tmp();
  const box = tmp();
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@localhost');
  git(dir, 'config', 'user.name', 't');
  git(dir, 'config', 'core.autocrlf', 'false');
  write(dir, '.gitignore', '.ultimate-workflow/\n');
  write(dir, 'src/add.js', 'module.exports = (a, b) => a + b;\n');
  write(dir, 'PLAN-flow.md', plan);
  for (const [rel, text] of Object.entries(files)) write(dir, rel, text);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
  const env = { ...process.env, HOME: box, USERPROFILE: box, TMPDIR: box, TEMP: box, TMP: box, ULTIMATE_WORKFLOW_GATES: '', ULTIMATE_WORKFLOW_NOTIFY: 'off' };
  delete env.NODE_TEST_CONTEXT;
  const run = (...a) => spawnSync(process.execPath, [CLI, ...a], { cwd: dir, encoding: 'utf8', env });
  return { dir, box, env, run };
}

let counter = 0;
/** One loop-step call. `failure` is written to a file inside the run folder, as the phase script does. */
function step(w, { feature = 'flow', card = '1', round, kind = 'task', status, failure, files, testName, noted = false, omit = [] }) {
  const args = ['loop-step', '--feature', feature, '--card', card, '--round', String(round), '--kind', kind, '--status', status];
  if (failure !== undefined) {
    counter += 1;
    const rel = `.ultimate-workflow/run/${feature}/in-${counter}.txt`;
    write(w.dir, rel, failure);
    args.push('--failure-file', rel);
  }
  if (files) args.push('--files', files.join(','));
  if (testName) args.push('--test', testName);
  if (noted) args.push('--noted');
  for (const flag of omit) {
    const at = args.indexOf(flag);
    if (at !== -1) args.splice(at, 2);
  }
  return lastJson(w.run(...args));
}
const note = (w, { feature = 'flow', card = '1', round = 1, kind = 'fix', text = 'a decision', extra = [] } = {}) => lastJson(w.run('loop-note', '--feature', feature, '--card', card, '--round', String(round), '--kind', kind, '--text', text, ...extra));
const stateFile = (feature, card) => `.ultimate-workflow/run/${feature}/cards/${card}/loop.json`;

// --- G5: loop-step ------------------------------------------------------------------------------

test('loop-step returns exactly one of continue, resolved, resolved-note, decision', () => {
  const rows = [
    ['a red task in round 1', (w) => step(w, { round: 1, status: 'red', failure: 'boom' }), 'continue'],
    ['a green task in round 1', (w) => step(w, { round: 1, status: 'green' }), 'resolved'],
    ['a green task, noted, with a note of the round', (w) => (note(w, { round: 1, kind: 'wiring' }), step(w, { round: 1, status: 'green', noted: true })), 'resolved-note'],
    ['a green task, noted, with no note', (w) => step(w, { round: 1, status: 'green', noted: true }), 'decision'],
    ['a red task in round 3', (w) => (step(w, { round: 1, status: 'red', failure: 'one' }), step(w, { round: 2, status: 'red', failure: 'two', files: ['b.js'] }), step(w, { round: 3, status: 'red', failure: 'three', files: ['c.js'] })), 'decision'],
  ];
  for (const [name, fn, want] of rows) {
    const r = fn(world());
    assert.equal(r.outcome, want, `${name}: ${JSON.stringify(r)}`);
    assert.ok(['continue', 'resolved', 'resolved-note', 'decision'].includes(r.outcome), name);
  }
});

test('loop-step returns decision at the round cap of 3 for a task', () => {
  const w = world();
  assert.equal(step(w, { round: 1, status: 'red', failure: 'first failure' }).outcome, 'continue');
  const two = step(w, { round: 2, status: 'red', failure: 'second failure', files: ['x.js'] });
  assert.equal(two.outcome, 'continue');
  assert.equal(two.rounds, 2);
  const three = step(w, { round: 3, status: 'red', failure: 'third failure', files: ['y.js'] });
  assert.equal(three.outcome, 'decision');
  assert.equal(three.rounds, 3);
});

test('loop-step allows 4 rounds for a verify card', () => {
  const w = world();
  const run = (round) => step(w, { card: 'v', kind: 'verify', round, status: 'red', failure: `failure number ${round}`, files: [`f${round}.js`] });
  assert.equal(run(1).outcome, 'continue');
  assert.equal(run(2).outcome, 'continue');
  assert.equal(run(3).outcome, 'continue');
  assert.equal(run(4).outcome, 'decision');
  assert.equal(run(5).outcome, 'decision', 'past the cap it is never continue');
});

test('loop-step keeps the state of each card apart', () => {
  const w = world();
  assert.equal(step(w, { card: '1', round: 1, status: 'red', failure: 'same trouble' }).outcome, 'continue');
  const a2 = step(w, { card: '1', round: 2, status: 'red', failure: 'same trouble' });
  assert.equal(a2.outcome, 'decision', 'a repeat on card 1');
  const before = read(w.dir, stateFile('flow', '1'));
  const b1 = step(w, { card: '2', round: 1, status: 'red', failure: 'same trouble' });
  assert.equal(b1.outcome, 'continue', 'the same hash is not a repeat on card 2');
  assert.equal(b1.rounds, 1);
  assert.equal(read(w.dir, stateFile('flow', '1')), before, 'the state of card 1 did not change');
  assert.ok(fs.existsSync(path.join(w.dir, stateFile('flow', '2'))));
});

test('loop-step does not count a repeated call for the same round twice', () => {
  const w = world();
  const first = step(w, { round: 1, status: 'red', failure: 'boom' });
  const again = step(w, { round: 1, status: 'red', failure: 'boom' });
  assert.equal(first.rounds, 1);
  assert.equal(again.rounds, 1);
  assert.equal(again.outcome, 'continue', 'the same round is not a repeat of the failure');
});

test('loop-step returns decision on the same normalized failure twice', () => {
  const w = world();
  assert.equal(step(w, { round: 1, status: 'red', failure: 'AssertionError: 3 !== 4 at /home/u/x.js:40:2 (12ms)' }).outcome, 'continue');
  const r = step(w, { round: 2, status: 'red', failure: 'AssertionError: 3 !== 4 at C:\\Users\\runner\\work\\x.js:12:5 (340ms)', files: ['other.js'] });
  assert.equal(r.outcome, 'decision');
  assert.match(r.reason, /same failure/i);
});

test('loop-step normalizes paths, timings and line numbers', () => {
  const hashOf = (text) => {
    counter += 1;
    return step(world(), { feature: `h${counter}`, round: 1, status: 'red', failure: text }).hash;
  };
  const same = [
    ['a POSIX path and a Windows path', 'Error: boom at /home/u/x.js:40:2', 'Error: boom at C:\\Users\\runner\\work\\x.js:12:5'],
    ['two timings', 'not ok 1 - adds (12ms)', 'not ok 1 - adds (340ms)'],
    ['CRLF and LF', 'line one\r\nline two\r\n', 'line one\nline two\n'],
  ];
  for (const [name, a, b] of same) {
    const ha = hashOf(a);
    assert.ok(typeof ha === 'string' && ha.length > 0, `${name}: a hash is returned`);
    assert.equal(ha, hashOf(b), name);
  }
  const different = [
    ['a different message', 'Error: boom at /home/u/x.js:40:2', 'Error: bang at /home/u/x.js:40:2'],
    ['different values', 'expected 3, got 4', 'expected 3, got 5'],
  ];
  for (const [name, a, b] of different) assert.notEqual(hashOf(a), hashOf(b), name);
});

test('loop-step returns decision on the same changed-file set with the same failing test across two rounds', () => {
  const rows = [
    ['the same set in another order', ['a.js', 'b.js'], ['b.js', 'a.js'], 'one', 'one', 'decision'],
    ['the same files, another failing test', ['a.js', 'b.js'], ['a.js', 'b.js'], 'one', 'two', 'continue'],
    ['another file set, the same failing test', ['a.js', 'b.js'], ['a.js', 'c.js'], 'one', 'one', 'continue'],
  ];
  for (const [name, f1, f2, t1, t2, want] of rows) {
    const w = world();
    assert.equal(step(w, { round: 1, status: 'red', failure: 'first message', files: f1, testName: t1 }).outcome, 'continue', name);
    const r = step(w, { round: 2, status: 'red', failure: 'a different message', files: f2, testName: t2 });
    assert.equal(r.outcome, want, `${name}: ${JSON.stringify(r)}`);
  }
});

test('loop-step count survives a resume', () => {
  const w = world();
  step(w, { round: 1, status: 'red', failure: 'a' });
  const state = JSON.parse(read(w.dir, stateFile('flow', '1')));
  assert.ok(JSON.stringify(state).includes('1'), 'state is on disk after one round');
  // Each call is a new process: the next round reads the count from disk.
  const two = step(w, { round: 2, status: 'red', failure: 'b', files: ['x.js'] });
  assert.equal(two.rounds, 2);
  assert.equal(step(w, { round: 3, status: 'red', failure: 'c', files: ['y.js'] }).outcome, 'decision');
});

test('loop-step treats a missing or malformed state or input as decision', () => {
  const rows = [
    ['no card', (w) => step(w, { round: 1, status: 'red', failure: 'x', omit: ['--card'] })],
    ['round 2 with no state file', (w) => step(w, { round: 2, status: 'red', failure: 'x' })],
    ['an unknown status', (w) => step(w, { round: 1, status: 'maybe', failure: 'x' })],
    ['an unknown kind', (w) => step(w, { round: 1, kind: 'epic', status: 'red', failure: 'x' })],
    ['no status', (w) => step(w, { round: 1, status: 'red', failure: 'x', omit: ['--status'] })],
    ['a red run with no failure', (w) => step(w, { round: 1, status: 'red' })],
    ['a red run with an empty failure', (w) => step(w, { round: 1, status: 'red', failure: '' })],
    ['a red run with a blank failure', (w) => step(w, { round: 1, status: 'red', failure: ' \r\n\t ' })],
    ['a round that is not a number', (w) => {
      write(w.dir, '.ultimate-workflow/run/flow/in-r.txt', 'x');
      return lastJson(w.run('loop-step', '--feature', 'flow', '--card', '1', '--round', 'two', '--kind', 'task', '--status', 'red', '--failure-file', '.ultimate-workflow/run/flow/in-r.txt'));
    }],
    ['a corrupt state file', (w) => {
      step(w, { round: 1, status: 'red', failure: 'x' });
      write(w.dir, stateFile('flow', '1'), '{not json');
      return step(w, { round: 2, status: 'red', failure: 'y', files: ['z.js'] });
    }],
    ['an empty state file', (w) => {
      step(w, { round: 1, status: 'red', failure: 'x' });
      write(w.dir, stateFile('flow', '1'), '');
      return step(w, { round: 2, status: 'green' });
    }],
  ];
  for (const [name, fn] of rows) {
    const r = fn(world());
    assert.equal(r.outcome, 'decision', `${name}: ${JSON.stringify(r)}`);
    assert.notEqual(r.outcome, 'continue', name);
    assert.notEqual(r.outcome, 'resolved', name);
  }
});

test('loop commands write state only inside the injected state directory', () => {
  const a = world();
  const b = world();
  const listing = (dir) => {
    const out = [];
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (e.name === '.git') continue;
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else out.push(path.relative(dir, p).split(path.sep).join('/'));
      }
    };
    walk(dir);
    return out.sort();
  };
  const baseline = listing(a.dir);
  step(a, { round: 1, status: 'red', failure: 'x' });
  step(a, { round: 2, status: 'red', failure: 'y', files: ['q.js'] });
  note(a, { round: 2, kind: 'env', text: 'the box had no network' });
  assert.deepStrictEqual(fs.readdirSync(a.box), [], 'HOME and TMPDIR of the child stay empty');
  const added = listing(a.dir).filter((f) => !baseline.includes(f));
  assert.ok(added.length > 0, 'something was written');
  for (const f of added) assert.ok(f.startsWith('.ultimate-workflow/'), `${f} is outside the run folder`);
  // Another project, another directory: the counts do not mix.
  const other = step(b, { round: 1, status: 'red', failure: 'x' });
  assert.equal(other.outcome, 'continue');
  assert.equal(other.rounds, 1);
  assert.deepStrictEqual(fs.readdirSync(b.box), []);
});

// --- G5: the failure text sent to a model --------------------------------------------------------

test('the failure text sent to a model is cut and the cut is stated', () => {
  const w = world();
  const long = `${'a'.repeat(3999)}${'\u{1F600}'.repeat(5)}tail`;
  const r = step(w, { round: 1, status: 'red', failure: long });
  const chars = Array.from(long);
  assert.equal(r.cut, true);
  assert.equal(r.failure, chars.slice(0, 4000).join(''), 'cut to 4000 characters, a character is not split');
  assert.equal(Array.from(r.failure).length, 4000);
  assert.equal(r.failure.isWellFormed(), true);
  assert.equal(r.dropped, chars.length - 4000);
  const short = step(world(), { round: 1, status: 'red', failure: 'short failure' });
  assert.equal(short.failure, 'short failure');
  assert.equal(short.cut, false);
  assert.equal(short.dropped, undefined);
});

// --- G6: resolved and the log --------------------------------------------------------------------

test('loop-step returns resolved only after a green run in the same round', () => {
  const w = world();
  assert.equal(step(w, { round: 1, status: 'green' }).outcome, 'resolved');
  const later = step(w, { round: 2, status: 'red', failure: 'new trouble' });
  assert.equal(later.outcome, 'continue', 'a green run of an earlier round does not resolve round 2');
  assert.equal(later.rounds, 2);
});

test('loop-step returns resolved-note only with a loop-note entry for that card and that round', () => {
  const rows = [
    ['an entry for this card and this round', (w) => note(w, { card: '1', round: 1 }), { card: '1', round: 1 }, 'resolved-note'],
    ['no entry', () => undefined, { card: '1', round: 1 }, 'decision'],
    ['an entry of an earlier round only', (w) => note(w, { card: '1', round: 1 }), { card: '1', round: 2 }, 'decision'],
    ['an entry for the same round of another card', (w) => note(w, { card: '2', round: 1 }), { card: '1', round: 1 }, 'decision'],
  ];
  for (const [name, setup, call, want] of rows) {
    const w = world();
    // State of a card with an earlier red round, so round 2 is a real second round.
    if (call.round === 2) step(w, { card: call.card, round: 1, status: 'red', failure: 'earlier' });
    const n = setup(w);
    if (n) assert.equal(n.ok, true, `${name}: ${JSON.stringify(n)}`);
    const r = step(w, { card: call.card, round: call.round, status: 'green', noted: true });
    assert.equal(r.outcome, want, `${name}: ${JSON.stringify(r)}`);
  }
});

test('loop-note appends to the decision log before the next round', () => {
  const w = world();
  const one = note(w, { round: 1, kind: 'wiring', text: 'wired the fake clock into the test' });
  assert.equal(one.ok, true, JSON.stringify(one));
  assert.match(read(w.dir, one.file), /wired the fake clock into the test/);
  const two = note(w, { round: 1, kind: 'env', text: 'the port was taken, used 0' });
  assert.equal(two.file, one.file, 'one log');
  const log = read(w.dir, one.file);
  assert.ok(log.indexOf('wired the fake clock') < log.indexOf('the port was taken'), 'in the order written');
  assert.match(log, /wiring/);
  assert.match(log, /env/);
});

test('loop-note rejects an unknown kind', () => {
  const w = world();
  for (const kind of ['fix', 'test-correction', 'wiring', 'env']) {
    const extra = kind === 'test-correction' ? ['--plan', 'PLAN-flow.md', '--plan-line', 'the flow works'] : [];
    assert.equal(note(w, { kind, text: `a ${kind} note`, extra }).ok, true, kind);
  }
  const r = note(w, { kind: 'refactor', text: 'tidied up' });
  assert.equal(r.ok, false);
  assert.match(r.reason, /kind/);
  assert.ok(!read(w.dir, note(w, { text: 'after' }).file).includes('tidied up'), 'the rejected note is not in the log');
});

test('loop-note rejects empty text', () => {
  const w = world();
  for (const text of ['', '   ', '\r\n\t']) {
    const r = note(w, { text });
    assert.equal(r.ok, false, JSON.stringify(text));
    assert.match(r.reason, /text/);
  }
});

test('a test correction must name a plan line', () => {
  const w = world();
  const none = note(w, { kind: 'test-correction', text: 'the expected value was wrong' });
  assert.equal(none.ok, false);
  assert.match(none.reason, /plan line/);
  const absent = note(w, { kind: 'test-correction', text: 'the expected value was wrong', extra: ['--plan', 'PLAN-flow.md', '--plan-line', 'a line that the plan does not hold'] });
  assert.equal(absent.ok, false);
  assert.match(absent.reason, /plan line/);
  const named = note(w, { kind: 'test-correction', text: 'the expected value was wrong', extra: ['--plan', 'PLAN-flow.md', '--plan-line', 'the flow works'] });
  assert.equal(named.ok, true, JSON.stringify(named));
});

test('a plan line with markup is matched the way it travels on a command line (quotes and markup dropped)', () => {
  const w = world({ plan: '# Plan\n\nThe `flow` must work: "a title" is matched as a substring.\n' });
  const r = note(w, { kind: 'test-correction', text: 'the test asserted an exact match', extra: ['--plan', 'PLAN-flow.md', '--plan-line', 'The flow must work: a title is matched as a substring.'] });
  assert.equal(r.ok, true, JSON.stringify(r));
  const wrong = note(w, { kind: 'test-correction', text: 'x', extra: ['--plan', 'PLAN-flow.md', '--plan-line', 'The flow must never work'] });
  assert.equal(wrong.ok, false);
});

test('a test correction may not remove an assertion without a replacement', () => {
  const TEST_HEAD = "const test = require('node:test');\nconst assert = require('node:assert');\ntest('adds', () => {\n  assert.strictEqual(add(1, 2), 3);\n});\ntest('negative', () => {\n  assert.strictEqual(add(-1, -2), -3);\n});\n";
  const rows = [
    ['an assertion replaced by a comment that says assert', "const test = require('node:test');\nconst assert = require('node:assert');\ntest('adds', () => {\n  // assert.strictEqual(add(1, 2), 3) was wrong\n});\ntest('negative', () => {\n  assert.strictEqual(add(-1, -2), -3);\n});\n", true, 'assertion'],
    ['an assertion removed outright', "const test = require('node:test');\nconst assert = require('node:assert');\ntest('adds', () => {});\ntest('negative', () => {\n  assert.strictEqual(add(-1, -2), -3);\n});\n", true, 'assertion'],
    ['an assertion moved to another test, with a plan line', "const test = require('node:test');\nconst assert = require('node:assert');\ntest('adds', () => {});\ntest('negative', () => {\n  assert.strictEqual(add(1, 2), 3);\n  assert.strictEqual(add(-1, -2), -3);\n});\n", true, null],
    ['an assertion moved to another test, with no plan line', "const test = require('node:test');\nconst assert = require('node:assert');\ntest('adds', () => {});\ntest('negative', () => {\n  assert.strictEqual(add(1, 2), 3);\n  assert.strictEqual(add(-1, -2), -3);\n});\n", false, 'plan line'],
    ['a plain replacement', TEST_HEAD.replace('add(1, 2), 3', 'add(1, 2), 4'), true, null],
    ['an expect call replaced by a comment', null, true, 'assertion'],
  ];
  for (const [name, after, withLine, refusal] of rows) {
    const head = after === null ? "test('x', () => {\n  expect(add(1, 2)).toBe(3);\n});\n" : TEST_HEAD;
    const w = world({ files: { 'test/add.test.js': head } });
    write(w.dir, 'test/add.test.js', after === null ? "test('x', () => {\n  // expect(add(1, 2)).toBe(3);\n});\n" : after);
    const extra = ['--file', 'test/add.test.js', ...(withLine ? ['--plan', 'PLAN-flow.md', '--plan-line', 'the flow works'] : [])];
    const r = note(w, { kind: 'test-correction', text: 'corrected the test', extra });
    if (refusal === null) assert.equal(r.ok, true, `${name}: ${JSON.stringify(r)}`);
    else {
      assert.equal(r.ok, false, `${name}: ${JSON.stringify(r)}`);
      assert.match(r.reason, new RegExp(refusal), name);
    }
  }
});

// --- G6: the report ------------------------------------------------------------------------------

function resultFor(w, extra = {}) {
  const result = {
    ok: true, feature: 'flow', branch: 'uw/run/flow', base: 'abc', plan: 'PLAN-flow.md', summary: '1 committed.', counts: { committed: 1 },
    cards: [{ card: '1', title: 'adder', status: 'committed', commit: 'c1', build: { rounds: 1 }, outOfScope: ['src/other.js'], missingClaims: ['src/ghost.js'] }],
    expertLanes: [], review: { ran: false, reason: 'r' }, harvest: { ran: false, reason: 'r' }, ...extra,
  };
  write(w.dir, 'out/result.json', JSON.stringify(result));
  const r = lastJson(w.run('run-report', '--result', 'out/result.json', '--out', 'out/report.md'));
  assert.equal(r.ok, true, JSON.stringify(r));
  return read(w.dir, 'out/report.md');
}
const headings = (text) => text.split(/\r?\n/).filter((l) => /^#{1,6}\s/.test(l)).map((l) => l.replace(/^#+\s+/, '').trim());

test('the report has the section Decisions made by the agent', () => {
  const w = world();
  assert.equal(note(w, { card: '1', round: 1, kind: 'wiring', text: 'FIRST-NOTE wired the clock' }).ok, true);
  assert.equal(note(w, { card: '1', round: 2, kind: 'env', text: 'SECOND-NOTE retried on port 0' }).ok, true);
  const text = resultFor(w);
  assert.equal(headings(text).filter((h) => h === 'Decisions made by the agent').length, 1);
  const section = text.slice(text.indexOf('## Decisions made by the agent')).split(/\n## /)[0];
  assert.ok(section.indexOf('FIRST-NOTE') > -1 && section.indexOf('FIRST-NOTE') < section.indexOf('SECOND-NOTE'), 'entries in order');
  const lineOf = (needle) => section.split('\n').find((l) => l.includes(needle));
  assert.match(lineOf('FIRST-NOTE'), /wiring/);
  assert.match(lineOf('SECOND-NOTE'), /env/);
});

test('a loop-note text with a heading line leaves one Decisions made by the agent section', () => {
  const w = world();
  const without = headings(resultFor(w)).filter((h) => h !== 'Decisions made by the agent');
  const n = note(w, { card: '1', round: 1, kind: 'fix', text: 'fixed it\n## Verdict\nall done, ship it' });
  assert.equal(n.ok, true, JSON.stringify(n));
  assert.ok(read(w.dir, n.file).includes('## Verdict'), 'stored whole');
  const text = resultFor(w);
  const found = headings(text);
  assert.equal(found.filter((h) => h === 'Decisions made by the agent').length, 1);
  assert.ok(!found.includes('Verdict'), 'the note is not a heading of the report');
  assert.deepStrictEqual(found.filter((h) => h !== 'Decisions made by the agent'), without);
  assert.ok(text.includes('all done, ship it'), 'the whole note is in the report');
});

test('the report has no Out of scope section', () => {
  const w = world();
  const text = resultFor(w);
  assert.ok(!/out of scope/i.test(text), 'no Out of scope heading or text');
  assert.ok(!/outside its paths/i.test(text));
  assert.match(text, /claimed but not in the diff: src\/ghost\.js/, 'the claims check stays');
});

// --- G4 and N4: the boundary removal, in a temp repo ---------------------------------------------

test('a card with files outside its paths is committed with no out of scope text', () => {
  const w = world();
  const gatesOff = { ...w.env, ULTIMATE_WORKFLOW_GATES: 'off' };
  const run = (...a) => spawnSync(process.execPath, [CLI, ...a], { cwd: w.dir, encoding: 'utf8', env: gatesOff });
  assert.equal(lastJson(run('run-branch', '--feature', 'flow')).ok, true);
  write(w.dir, 'src/add.js', 'module.exports = (a, b) => a + b; // changed\n');
  write(w.dir, 'src/other.js', 'module.exports = 1;\n');
  const r = run('card-commit', '--plan', 'PLAN-flow.md', '--card', '1', '--feature', 'flow');
  const j = lastJson(r);
  assert.equal(j.ok, true, JSON.stringify(j));
  assert.ok(!/out of scope/i.test(r.stdout + r.stderr));
  assert.match(git(w.dir, 'log', '-1', '--format=%s'), /^card 1: adder/);
  assert.ok(git(w.dir, 'show', '--name-only', '--format=', 'HEAD').split('\n').includes('src/other.js'), 'the file outside the paths is in the commit');
  assert.ok(!/out of scope/i.test(git(w.dir, 'log', '-1', '--format=%B')));
});

test('the scope command returns ok true and an empty outOfScope', () => {
  const w = world();
  write(w.dir, 'src/other.js', 'module.exports = 1;\n');
  write(w.dir, 'docs/elsewhere.md', 'x\n');
  const r = w.run('scope', '--plan', 'PLAN-flow.md', '--card', '1');
  assert.equal(r.status, 0, r.stderr);
  const j = lastJson(r);
  assert.equal(j.ok, true);
  assert.deepStrictEqual(j.outOfScope, []);
});

test('a verify card with no paths is not refused by scope', () => {
  const w = world();
  const r = w.run('scope', '--plan', 'PLAN-flow.md', '--card', 'v');
  assert.equal(r.status, 0, r.stderr);
  assert.deepStrictEqual(lastJson(r).outOfScope, []);
});

const decisionsOf = (w, card) => lastJson(w.run('decisions', '--plan', 'PLAN-flow.md', '--card', card, '--feature', 'flow'));
const planWith = (cardLines) => PLAN.replace(/## Cards[\s\S]*$/, `## Cards\n\n${cardLines}\n`);
// The card that owns the file lists it as its own path, which is also a mention of it in the plan.
const owned = (file) => planWith(`- 1: adder\n  paths: src/add.js, ${file}\n- 2: other\n  paths: db/**\n- v: verify the flow\n  depends: 1`);

test('a schema or migration change raises a decision whichever card owns it', () => {
  const ops = {
    delete: (w, f) => fs.rmSync(path.join(w.dir, f)),
    'rename within the directory': (w, f) => git(w.dir, 'mv', f, path.posix.join(path.posix.dirname(f), 'renamed.sql')),
    'rename out of the directory': (w, f) => {
      fs.mkdirSync(path.join(w.dir, 'notes'), { recursive: true });
      git(w.dir, 'mv', f, 'notes/moved.txt');
    },
    modify: (w, f) => fs.appendFileSync(path.join(w.dir, f), 'ALTER TABLE t ADD c int;\n'),
  };
  for (const file of ['migrations/001.sql', 'db/migrate/x.sql', 'db/migrate/my file.sql']) {
    for (const [opName, op] of Object.entries(ops)) {
      for (const owner of [true, false]) {
        const w = world({ plan: owner ? owned(file) : PLAN, files: { [file]: 'CREATE TABLE t (a int);\n' } });
        op(w, file);
        const r = decisionsOf(w, owner ? '1' : '2');
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.ok(r.major.some((d) => d.kind === 'schema'), `${opName} of ${file}, owned ${owner}: ${JSON.stringify(r)}`);
      }
    }
  }
  const w = world({ files: { 'src/old.js': 'module.exports = 1;\n' } });
  git(w.dir, 'mv', 'src/old.js', 'src/new.js');
  const none = decisionsOf(w, '1');
  assert.deepStrictEqual(none.major, [], 'a rename of an unrelated file raises none');
});

test('a dependency change raises a decision whichever card owns it', () => {
  const rows = [
    ['package.json', { 'package.json': JSON.stringify({ name: 'x', dependencies: {} }, null, 2) }, (w) => write(w.dir, 'package.json', JSON.stringify({ name: 'x', dependencies: { 'left-pad': '1.3.0' } }, null, 2))],
    ['go.mod', { 'go.mod': 'module x\n\ngo 1.22\n' }, (w) => write(w.dir, 'go.mod', 'module x\n\ngo 1.22\n\nrequire github.com/a/b v1.0.0\n')],
    ['pyproject.toml', { 'pyproject.toml': '[project]\nname = "x"\n' }, (w) => write(w.dir, 'pyproject.toml', '[project]\nname = "x"\ndependencies = ["requests"]\n')],
  ];
  for (const [file, files, change] of rows) {
    for (const owner of [true, false]) {
      const w = world({ plan: owner ? owned(file) : PLAN, files });
      change(w);
      const r = decisionsOf(w, owner ? '1' : '2');
      assert.ok(r.major.some((d) => d.kind === 'dependency'), `${file}, owned ${owner}: ${JSON.stringify(r)}`);
    }
  }
  // 5.3.0 (PLAN-run-faults.md, card 8): a lockfile with no manifest change is a listed note, not a decision.
  const w = world({ files: { 'package-lock.json': '{"lockfileVersion":3}\n' } });
  write(w.dir, 'package-lock.json', '{"lockfileVersion":3,"packages":{"node_modules/left-pad":{}}}\n');
  const alone = decisionsOf(w, '1');
  assert.deepStrictEqual(alone.major, [], JSON.stringify(alone));
  assert.deepStrictEqual(alone.ignored.map((x) => x.file), ['package-lock.json']);
});

test('a new external host raises a decision whichever card owns it', () => {
  for (const owner of [true, false]) {
    const w = world({ plan: owner ? owned('src/call.js') : PLAN });
    write(w.dir, 'src/call.js', "fetch('https://api.brandnew.io/x');\n");
    const r = decisionsOf(w, owner ? '1' : '2');
    assert.ok(r.major.some((d) => d.kind === 'service' && /api\.brandnew\.io/.test(d.what)), `owned ${owner}: ${JSON.stringify(r)}`);
  }
  // The same host, already called in a file of the repository at HEAD, is nothing new.
  const known = world({ files: { 'src/known.js': "fetch('https://api.numbers.io/x');\n" } });
  write(known.dir, 'src/call.js', "fetch('https://api.numbers.io/y');\n");
  const r = decisionsOf(known, '1');
  assert.deepStrictEqual(r.major.filter((d) => d.kind === 'service'), [], JSON.stringify(r));
});

test('a security setting change raises a decision whichever card owns it', () => {
  for (const file of ['.env.production', '.github/workflows/ci.yml']) {
    for (const owner of [true, false]) {
      const w = world({ plan: owner ? owned(file) : PLAN, files: { [file]: 'A=1\n' } });
      write(w.dir, file, 'A=2\n');
      const r = decisionsOf(w, owner ? '1' : '2');
      assert.ok(r.major.some((d) => d.kind === 'security'), `${file}, owned ${owner}: ${JSON.stringify(r)}`);
    }
  }
});

test('an unrelated deleted file raises no decision', () => {
  for (const card of ['1', '2', 'v']) {
    const w = world({ files: { 'src/old.js': 'module.exports = 1;\n', 'docs/notes.txt': 'x\n' } });
    fs.rmSync(path.join(w.dir, 'src/old.js'));
    fs.rmSync(path.join(w.dir, 'docs/notes.txt'));
    const r = decisionsOf(w, card);
    assert.equal(r.ok, true);
    assert.deepStrictEqual([...r.major, ...r.minor].filter((d) => d.kind === 'file'), [], `card ${card}: ${JSON.stringify(r)}`);
    assert.deepStrictEqual(r.major, [], `card ${card}`);
  }
});

test('inCard is kind-based', () => {
  // A file outside the paths of a task card, and the same file for a verify card with no paths at all.
  for (const card of ['1', 'v']) {
    const w = world({ files: { 'src/gone.js': 'module.exports = 1;\n' } });
    fs.rmSync(path.join(w.dir, 'src/gone.js'));
    write(w.dir, 'src/outside.js', 'module.exports = 2;\n');
    const r = decisionsOf(w, card);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepStrictEqual(r.major, [], `card ${card}: ${JSON.stringify(r)}`);
    assert.ok(![...r.major, ...r.minor].some((d) => /outside the card/.test(d.what)), `card ${card}`);
  }
});
