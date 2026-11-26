'use strict';

// PLAN-needs-driven-flow.md, card 5: run-start puts the plan's situation, its pinned tests and its verify cards into the
// arguments of the run (goals G1, G5, G9, G10, need N2). Until this card nothing set `args.situation`, `args.pinned` or
// `card.verify`, so run.js read three values nobody wrote.
//
// What is real: `experts.js run-start` (the command a user runs), a temp git repository, and `run.js` for the rounds test.
// What is a fake: the agents of that one test (they run the numbered commands of a step in a shell and script the rest).
//
// Contract under test (the plan names the behaviour; the key names are this card's choice):
//   - `.ultimate-workflow/run/run.args.json` gets `situation` (the plan's word), `pinned` (the ids of the plan's
//     `pinned:` lines) and `verifyCards` (the card names the plan's Needs list under `verify:`), only when the plan
//     has a Situation section.
//   - The cards in the script run-start embeds carry `verify: true` for each verify card.
//   - A plan whose map is broken (checkMap) is refused with `ok: false` and the reasons, before any branch is made.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { loadWorkflow } = require('../security-expert/lib/run-workflow.js');

const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const CLI = path.join(PLUGIN, 'experts', 'experts.js');
const RUN = path.join(PLUGIN, 'phases', 'run.js');

const made = [];
process.on('exit', () => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});
const git = (cwd, ...a) => spawnSync('git', a, { cwd, encoding: 'utf8' });
const write = (dir, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};
const read = (dir, rel) => fs.readFileSync(path.join(dir, rel), 'utf8');

const FRONT = '---\nphase: build\nplan_confirmed: false\ntests_confirmed: false\ntest_command: node t.test.js\nexperts: []\n---\n\n# PLAN: f\n\n## Goal\n\nG1: a small change.\n\n';
const CARDS = '## Cards\n\n- 1: the part\n  paths: src/**\n- flow: the flow\n  paths: test/flow.test.js\n';
const NEEDS = '## Needs\n\n- N1: a user sees the part\n  tasks: 1\n  verify: flow\n\n';
const TESTS = '## Tests\n\n### 1: the part\n\n- it works (proves: N1)\n\n### flow: the flow\n\n- the flow works (proves: N1)\n';

/** The confirmation lines written into a plan by hand: the confirm step refuses a broken map, and run start must too. */
function stamped(text) {
  const on = text.replace('plan_confirmed: false', 'plan_confirmed: true').replace('tests_confirmed: false', 'tests_confirmed: true');
  return on.replace('phase: build\n', `phase: build\nconfirmed_hash: ${require(CLI).confirmHash(on)}\n`);
}

/** A repository with a plan, confirmed the way a user confirms it (or, with `byHand`, stamped), committed on main. */
function project(planText, { byHand = false } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uw-wiring-')));
  made.push(dir);
  const box = fs.mkdtempSync(path.join(os.tmpdir(), 'uw-wiring-home-'));
  made.push(box);
  const env = { ...process.env, HOME: box, USERPROFILE: box, ULTIMATE_WORKFLOW_GATES: 'off', ULTIMATE_WORKFLOW_NOTIFY: 'off' };
  delete env.NODE_TEST_CONTEXT;
  const node = (...a) => spawnSync(process.execPath, [CLI, ...a], { cwd: dir, encoding: 'utf8', env });
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@localhost');
  git(dir, 'config', 'user.name', 't');
  git(dir, 'config', 'core.autocrlf', 'false');
  write(dir, '.gitignore', '.ultimate-workflow/\n');
  write(dir, 't.test.js', "console.log('# tests 1\\n# pass 1\\n# fail 0');\n");
  write(dir, 'PLAN-f.md', planText);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
  if (byHand) write(dir, 'PLAN-f.md', stamped(planText));
  else {
    node('present', '--confirm', 'plan_confirmed', '--plan', 'PLAN-f.md');
    node('present', '--confirm', 'tests_confirmed', '--plan', 'PLAN-f.md');
  }
  git(dir, 'commit', '-q', '-am', 'confirmed');
  const start = () => {
    const r = node('run-start', '--plan', 'PLAN-f.md', '--feature', 'f');
    const last = r.stdout.trim().split(/\r?\n/).pop();
    assert.ok(last && last.startsWith('{'), `no JSON line; stdout: ${r.stdout} stderr: ${r.stderr}`);
    return JSON.parse(last);
  };
  const argsFile = () => JSON.parse(read(dir, '.ultimate-workflow/run/run.args.json'));
  const embedded = () => JSON.parse(/^const EMBEDDED_ARGS = (.*)$/m.exec(read(dir, '.ultimate-workflow/run/run.js'))[1]);
  const hasBranch = () => git(dir, 'rev-parse', '--verify', '-q', 'refs/heads/uw/run/f').status === 0;
  return { dir, env, start, argsFile, embedded, hasBranch };
}

test('run-start writes situation, pinned test ids and verify card names from the plan into the run arguments', () => {
  const p = project(`${FRONT}${NEEDS}## Situation\n\nchange: the part exists and changes\npinned: test/pinned.test.js\n\n${CARDS}\n${TESTS}`);
  const r = p.start();
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  const a = p.argsFile();
  assert.deepStrictEqual({ situation: a.situation, pinned: a.pinned, verifyCards: a.verifyCards }, { situation: 'change', pinned: ['test/pinned.test.js'], verifyCards: ['flow'] });
  // The script the run executes carries the same, and its verify card is marked on the card, which is what run.js reads.
  const e = p.embedded();
  assert.strictEqual(e.situation, 'change');
  assert.deepStrictEqual(e.pinned, ['test/pinned.test.js']);
  assert.deepStrictEqual(e.cards.map((c) => [c.name, c.verify === true]), [['1', false], ['flow', true]]);
});

test('run-start stops on a plan whose needs map is broken, with the reason', () => {
  const rows = [
    ['a need with no task', `${FRONT}## Needs\n\n- N1: a user sees the part\n  verify: flow\n\n## Situation\n\nchange: r\n\n${CARDS}\n${TESTS}`, /N1 has no task/],
    ['an unknown situation word', `${FRONT}${NEEDS}## Situation\n\nrebuild: r\n\n${CARDS}\n${TESTS}`, /rebuild/],
  ];
  for (const [name, text, reason] of rows) {
    const p = project(text, { byHand: true });
    const r = p.start();
    assert.strictEqual(r.ok, false, `${name}: ${JSON.stringify(r)}`);
    assert.match(r.reason, reason, name);
    assert.strictEqual(p.hasBranch(), false, `${name}: no run branch was made`);
    assert.strictEqual(git(p.dir, 'rev-parse', '--abbrev-ref', 'HEAD').stdout.trim(), 'main', name);
  }
});

test('run-start on a plan with no Needs and no Situation behaves as before', () => {
  const p = project(`${FRONT}${CARDS}\n## Tests\n\n### 1: the part\n\n- it works\n\n### flow: the flow\n\n- it flows\n`);
  const r = p.start();
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.ok(!('situation' in p.argsFile()), 'no situation key');
  assert.deepStrictEqual(p.embedded().cards.map((c) => c.name), ['1', 'flow']);
});

// --- the rounds of a card named under verify -----------------------------------------------------------------------------

const STEP_SCHEMA = (call) => Boolean(call.schema && Array.isArray(call.schema.required) && call.schema.required[0] === 'outputs');

/** A step agent: writes the files its prompt names and runs each numbered command in a shell. Every code round is red, with a failure of its own. */
function agentsFor(p) {
  const seen = [];
  const attempts = {};
  const fn = async (call) => {
    seen.push(call);
    if (STEP_SCHEMA(call)) {
      for (const m of call.prompt.matchAll(/Write the file (\S+) with the Write tool[^\n]*\n<<<CONTENT\n([\s\S]*?)\nCONTENT>>>/g)) write(p.dir, m[1], m[2]);
      const commands = call.prompt.split('\n').map((l) => /^\d+\. (?!Write the file)(.+)$/.exec(l)).filter(Boolean).map((m) => m[1]);
      return { outputs: commands.map((command) => ({ command, output: (spawnSync('bash', ['-c', command], { cwd: p.dir, encoding: 'utf8', env: p.env }).stdout || '').trim() })) };
    }
    const [who, role] = String(call.label).split(':');
    if (role === 'write-tests') {
      const file = `test/${who}.test.js`;
      write(p.dir, file, `// test of ${who}\n`);
      return { filesWritten: [file], testsFailAsExpected: true, summary: 'tests written' };
    }
    if (/^attempt-/.test(role)) {
      attempts[who] = (attempts[who] || 0) + 1;
      return { green: false, filesChanged: [], failureOutput: `distinct failure ${who} ${attempts[who]} ${'x'.repeat(attempts[who])}`, summary: 'red' };
    }
    if (/^diagnose-/.test(role)) return { cause: 'unknown', signature: `sig-${who}-${role}`, suggestedFix: 'try again', confidence: 'low', kind: 'fix' };
    if (/^review/.test(who) || who === 'harvest') return role === 'recheck' ? { experts: [] } : role === 'refute' ? { verdicts: [] } : { lensVerdict: 'ok', findings: [] };
    throw new Error(`unexpected agent ${call.label}`);
  };
  fn.attempts = (name) => seen.filter((c) => new RegExp(`^${name}:attempt-\\d+$`).test(c.label)).length;
  return fn;
}

test('a card named under verify gets 4 loop rounds and a task card gets 3 in a run set up by run-start', async () => {
  // Neither card is named like a verify card (v, v1), so only what run-start wrote can make `flow` one.
  const p = project(`${FRONT}${NEEDS}## Situation\n\nnew: a new part\n\n${CARDS}\n${TESTS}`);
  assert.strictEqual(p.start().ok, true);
  const agents = agentsFor(p);
  await loadWorkflow(RUN)(p.embedded(), agents);
  assert.strictEqual(agents.attempts('1'), 3, 'a task card stops at its third round');
  assert.strictEqual(agents.attempts('flow'), 4, 'a verify card has one more round');
});
