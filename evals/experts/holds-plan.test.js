'use strict';

// PLAN-lighter-flow.md, card plan: rules 1 to 6 and 8 of memory/holds.md.
//
// What is real: every command (present, code-confirm, run-start, run-report, decisions) runs as a process in a temporary
// repository, the plan and tests phase scripts run as the user runs them, and a whole run goes through the real run
// script (lib/run-harness.js). Only the model roles are fakes.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./lib/run-harness.js');
const { loadWorkflow } = require('../security-expert/lib/run-workflow.js');

const experts = require(path.join(h.PLUGIN, 'experts', 'experts.js'));
const cardsLib = require(path.join(h.PLUGIN, 'experts', 'cards.js'));
const stateLib = require(path.join(h.PLUGIN, 'hooks', 'lib', 'state.js'));
const { rowOf } = require(path.join(h.PLUGIN, 'lib', 'holds.js'));
const PLAN_PHASE = path.join(h.PLUGIN, 'phases', 'plan.js');
const TESTS_PHASE = path.join(h.PLUGIN, 'phases', 'tests.js');

const read = (rel) => fs.readFileSync(path.join(h.PLUGIN, rel), 'utf8');
const said = (r) => `${r.stdout}${r.stderr}`;
const source = (value) => `module.exports = ${value};\n`;
const BASE_TEST = "const test = require('node:test');\ntest('base', () => {});\n";
const FILES = { 'src/a.js': source(1), 'test/base.test.js': BASE_TEST };
const FRONT = { test_command: 'node --test', test_related_command: 'node --test {tests}' };
const BIG = ['behaviour', 'dependency', 'schema', 'external-service', 'security', 'contradiction'];

const CARDS = `## Cards

- a: the value
  paths: src/a.js, test/a.test.js
- v: the proof
  paths: test/v.test.js
  depends: a`;
const NEEDS = `## Needs

- N1: the user reads two
  tasks: a
  verify: v

## Situation

change: the value changes`;
const TESTS = `## Tests

### a: the value

- a gives two
  proves: N1
- the goal holds
  proves: G1

### v: the proof

- two end to end
  proves: N1`;

/** The text of a plan that passes the structure check and the tests check, not confirmed. */
function planOf({ front = {}, tests = TESTS, extra = '' } = {}) {
  const head = Object.entries({ phase: 'plan', plan_confirmed: false, tests_confirmed: false, experts: '[]', ...FRONT, ...front }).map(([k, v]) => `${k}: ${v}`);
  return `---\n${head.join('\n')}\n---\n\n# Plan: f\n\n## Goal\n\n- G1. The value is two.\n\n${NEEDS}\n\n${extra ? `${extra}\n\n` : ''}${CARDS}\n${tests ? `\n${tests}\n` : ''}`;
}

const planOfWorld = (world) => world.main.read(world.planFile);
const frontOf = (world) => stateLib.parseFrontMatter(planOfWorld(world)).data;
const recordOf = (world) => JSON.parse(frontOf(world).confirmed_settings);
const change = (world, from, to) => {
  const text = planOfWorld(world);
  assert.ok(text.includes(from), `the plan holds no "${from}":\n${text}`);
  world.main.write(world.planFile, text.replace(from, to));
};
const setFront = (world, key, value) => world.main.write(world.planFile, stateLib.setFrontLine(planOfWorld(world), key, value));

/** A world with the plan on disk, not confirmed. */
function worldWith(text, { files = {} } = {}) {
  const world = h.createWorld({ files: { ...FILES, ...files } });
  world.main.write(world.planFile, text);
  world.main.commit('the plan');
  return world;
}
/** The user's two confirmations, then a commit. */
function userConfirmed(opts = {}) {
  const world = worldWith(planOf(opts), opts);
  world.confirm();
  world.main.commit('confirmed');
  return world;
}
const userConfirmsPlan = (world) => {
  const r = world.cli(['present', '--confirm', 'plan_confirmed', '--plan', world.planFile]);
  assert.strictEqual(r.status, 0, said(r));
};

const GOOD_RESULT = { ok: true, decisionGaps: [], askUser: false };
/** The step that code confirmation runs, with the result of a tests phase. */
function codeConfirm(world, result = GOOD_RESULT) {
  world.main.write('.ultimate-workflow/run/tests.result.json', JSON.stringify({ result }));
  return world.cli(['code-confirm', '--plan', world.planFile, '--result', '.ultimate-workflow/run/tests.result.json']);
}
const codeConfirmed = (world, result) => {
  const r = codeConfirm(world, result);
  assert.ok(r.status === 0 && r.json && r.json.ok === true, said(r));
  return r.json;
};
/** A refusal of code-confirm: one JSON line, a non-zero exit, and the plan file as it was. */
function codeRefused(world, result) {
  const before = planOfWorld(world);
  const r = codeConfirm(world, result);
  assert.ok(r.json && r.json.ok === false && r.status !== 0, `code-confirm did not refuse: ${said(r)}`);
  assert.strictEqual(planOfWorld(world), before, 'a refusal writes nothing');
  return r.json;
}
const assertCurrent = (world) => {
  const data = frontOf(world);
  assert.strictEqual(data.tests_confirmed, true);
  assert.strictEqual(String(data.confirmed_hash), experts.confirmHash(planOfWorld(world)), 'confirmed_hash is current');
};

/** Run start refuses, and nothing is made or committed. */
function startRefused(world, { needs = 'confirmation', missing, reason } = {}) {
  // A run of two repositories starts in its run folder, which run-worktree made with its branches.
  if (Object.keys(world.repos).length > 0) world.enterRunFolder();
  const branches = world.main.git('branch', '--list', 'uw/*');
  const head = world.main.head();
  const text = planOfWorld(world);
  const r = world.start({ refused: true });
  assert.ok(r.answer && r.answer.ok === false, said(r));
  assert.strictEqual(r.answer.needs, needs, r.line);
  if (missing) assert.strictEqual(r.answer.missing, missing, r.line);
  if (reason) assert.match(r.answer.reason, reason);
  assert.strictEqual(world.main.head(), head, 'nothing is committed');
  assert.strictEqual(world.main.git('branch', '--list', 'uw/*'), branches, 'no run branch is made');
  assert.strictEqual(planOfWorld(world), text, 'the plan is as it was');
  return r.answer;
}

/** The report of a run that built nothing, for what the report says about the plan. */
function reportNow(world) {
  world.main.write('.ultimate-workflow/run/result.json', JSON.stringify({ ok: true, feature: 'f', branch: 'uw/run/f', base: 'abc', cards: [], review: { ran: false }, harvest: { ran: false } }));
  const r = world.cli(['run-report', '--result', '.ultimate-workflow/run/result.json']);
  assert.strictEqual(r.json && r.json.ok, true, said(r));
  return world.main.read(r.json.report);
}
const noteLines = (report, words) => report.split('\n').filter((l) => l.startsWith(`- ${words}`));

// ---- rule 1 ------------------------------------------------------------------------------------

const LIGHT_PLAN = `---
phase: plan
plan_confirmed: false
tests_confirmed: false
experts: []
tier: light
test_command: node --test
test_related_command: node --test {tests}
---

# Plan: f

## Goal

- G1. The value is two.

## Cards

- a: the value
  paths: src/a.js, test/a.test.js

## Tests

- a gives two
  proves: G1
`;

test('rule 1: run start lets an unconfirmed light plan go on and the report names tier light', async () => {
  const world = worldWith(LIGHT_PLAN);
  codeConfirmed(world);
  assert.strictEqual(frontOf(world).plan_confirmed, false);
  assertCurrent(world);
  world.main.commit('tests confirmed by code');
  const testText = "const test = require('node:test');\nconst assert = require('node:assert');\ntest('a is 2', () => assert.strictEqual(require('../src/a.js'), 2));\n";
  const done = await world.run(world.start(), h.standardModels({ cards: { a: { tests: { 'test/a.test.js': testText }, code: { 'src/a.js': source(2) } } } }));
  assert.deepStrictEqual(done.result.counts, { committed: 1 }, done.result.summary);
  world.main.write('.ultimate-workflow/run/output.json', JSON.stringify({ result: done.result }));
  const finished = world.cli(['run-finish', '--output', '.ultimate-workflow/run/output.json', '--plan', world.planFile]);
  assert.strictEqual(finished.json && finished.json.ok, true, said(finished));
  const report = world.main.read(finished.json.report);
  const lines = noteLines(report, rowOf(1).user);
  assert.strictEqual(lines.length, 1, report);
  assert.match(lines[0], /tier: light/);
});

test('rule 1: a plan that is not exactly tier light waits for the confirmation', () => {
  const rows = {
    'no tier': planOf(),
    'tier full': planOf({ front: { tier: 'full' } }),
    'an unknown value': planOf({ front: { tier: 'lightweight' } }),
    'an empty value': planOf({ front: { tier: '' } }),
    'tier light only in the body': planOf({ extra: 'tier: light' }),
  };
  for (const [name, text] of Object.entries(rows)) {
    const world = worldWith(text);
    assert.strictEqual(codeRefused(world).needs, 'plan', name);
    // The tests are confirmed, the plan is not.
    const r = world.cli(['present', '--confirm', 'tests_confirmed', '--plan', world.planFile]);
    assert.strictEqual(r.status, 0, said(r));
    startRefused(world, { missing: 'plan' });
  }
});

const MARK_SETUP = "require('fs').writeFileSync('SETUP-RAN', 'x');\n";

/** A light plan whose `key` runs a script that makes a marker file. */
function lightWithSetup(key) {
  const demo = key.includes('@');
  const front = { tier: 'light', [key]: 'node mark.js', ...(demo ? { 'test_command@demo': 'node --test' } : {}) };
  const world = h.createWorld({ files: { ...FILES, 'mark.js': MARK_SETUP } });
  const other = demo ? world.addRepo('demo', { 'mark.js': MARK_SETUP, 'src/d.js': source(1), 'test/base.test.js': BASE_TEST }) : null;
  const text = planOf({ front });
  world.main.write(world.planFile, demo ? text.replace('paths: src/a.js, test/a.test.js', 'paths: src/a.js, test/a.test.js, demo/src/d.js') : text);
  world.main.commit('the plan');
  return { world, repos: [world.main, ...(other ? [other] : [])] };
}

test('rule 1: a light plan with an unconfirmed setup command or an open big question waits', () => {
  for (const key of ['setup', 'setup@demo']) {
    const { world, repos } = lightWithSetup(key);
    const r = world.cli(['present', '--confirm', 'tests_confirmed', '--plan', world.planFile]);
    assert.strictEqual(r.status, 0, said(r));
    const answer = startRefused(world, { missing: 'setup' });
    assert.ok(answer.reason.includes(`\`${key}:\``), answer.reason);
    for (const repo of repos) assert.strictEqual(repo.exists('SETUP-RAN'), false, `${key} ran`);
  }
  const world = worldWith(planOf({ front: { tier: 'light' }, extra: '## Open questions\n\n- Should the value be shown to the user?' }));
  assert.strictEqual(codeRefused(world).needs, 'questions');
  const r = world.cli(['present', '--confirm', 'tests_confirmed', '--plan', world.planFile]);
  assert.strictEqual(r.status, 0, said(r));
  startRefused(world, { missing: 'question', reason: /Should the value be shown to the user\?/ });
});

test('rule 1: an unconfirmed light plan does not run a setup command the user never confirmed', () => {
  for (const key of ['setup', 'setup@demo']) {
    const { world, repos } = lightWithSetup(key);
    // Code confirms the tests, and that never confirms a command.
    codeConfirmed(world);
    const trees = repos.map((repo) => [repo.head(), repo.status().join('\n')]);
    startRefused(world, { missing: 'setup' });
    assert.deepStrictEqual(repos.map((repo) => [repo.head(), repo.status().join('\n')]), trees, 'no tree changes');
    for (const repo of repos) assert.strictEqual(repo.exists('SETUP-RAN'), false, `${key} ran`);
  }
});

// ---- rule 2 ------------------------------------------------------------------------------------

const PLAN_MD = `---\nphase: plan\nplan_confirmed: false\ntests_confirmed: false\n---\n\n# Plan: x\n\n## Goal\n\n- G1. x works.\n\n${NEEDS}\n\n${CARDS}\n`;
const AVAILABLE = experts.list(h.PLUGIN).experts.filter((e) => e.name === 'security');
const SLICE = { slice: 's', patterns: [], reusable: [], constraints: [], notCovered: 'n' };

/** The real plan phase with fake roles. `planMarkdown`, the questions of the draft and of one expert, and the repairs. */
async function planPhase({ planMarkdown = PLAN_MD, questions = [], expert = null, repairs = [], args = {} } = {}) {
  let repair = 0;
  return loadWorkflow(PLAN_PHASE)({ feature: 'add x', available: expert ? AVAILABLE : [], expertsDir: path.join(h.PLUGIN, 'experts'), skills: {}, ...args }, (call) => {
    if (call.label === 'synthesise') return { planMarkdown, openQuestions: questions, deviations: [], experts: [{ name: 'security', why: 'it touches input' }] };
    if (/^repair-plan/.test(call.label)) return { planMarkdown: repairs[Math.min(repair++, repairs.length - 1)] };
    if (call.label === 'plan:security') return { summary: 's', constraints: [], risks: [], questions: expert };
    return SLICE;
  });
}
const sectionOf = (md, title) => {
  const lines = md.split('\n');
  const at = lines.indexOf(`## ${title}`);
  if (at === -1) return '';
  const end = lines.findIndex((l, i) => i > at && /^## /.test(l));
  return lines.slice(at + 1, end === -1 ? lines.length : end).join('\n');
};

test('rule 2: a small question is decided by the agent and listed in the plan, not asked', async () => {
  const out = await planPhase({
    questions: [{ question: 'MARK-name of the flag?', class: 'small', decision: 'MARK-use --json' }],
    expert: [{ question: 'MARK-log level?', class: 'small', decision: 'MARK-use info' }],
  });
  const r = out.result;
  assert.strictEqual(r.ok, true, JSON.stringify(r).slice(0, 500));
  assert.deepStrictEqual(r.openQuestions, [], 'nothing is asked');
  const decided = sectionOf(r.planMarkdown, 'Decided by the agent');
  for (const mark of ['MARK-name of the flag?', 'MARK-use --json', 'MARK-log level?', 'MARK-use info']) assert.ok(decided.includes(mark), `${mark}:\n${r.planMarkdown}`);
  assert.strictEqual(sectionOf(r.planMarkdown, 'Open questions').trim(), '');
  assert.doesNotMatch(r.planMarkdown, /Questions for you/);
  assert.ok(out.calls.find((c) => c.label === 'synthesise').prompt.includes(rowOf(2).agent));
});

test('rule 2: each kind of big question reaches the user', async () => {
  const big = BIG.map((kind) => ({ question: `MARK-${kind}?`, class: kind, decision: 'a recommendation' }));
  const out = await planPhase({ questions: [...big, { question: 'MARK-small?', class: 'small', decision: 'yes' }], expert: [{ question: 'MARK-expert-big?', class: 'security', decision: '' }] });
  const r = out.result;
  for (const kind of [...BIG, 'expert-big']) {
    assert.strictEqual(r.openQuestions.filter((q) => q.includes(`MARK-${kind}?`)).length, 1, `${kind}: ${r.openQuestions.join(' | ')}`);
    assert.ok(sectionOf(r.planMarkdown, 'Open questions').includes(`MARK-${kind}?`), kind);
    assert.ok(!sectionOf(r.planMarkdown, 'Decided by the agent').includes(`MARK-${kind}?`), kind);
  }
  assert.strictEqual(r.openQuestions.length, BIG.length + 1, 'only the big ones are asked');
  assert.match(r.planMarkdown, /^plan_confirmed: false$/m);
});

const UNCLEAR = {
  'no class': { question: 'MARK-q?', decision: 'd' },
  'an empty class': { question: 'MARK-q?', class: '', decision: 'd' },
  'an unknown class': { question: 'MARK-q?', class: 'naming', decision: 'd' },
  'a class of the wrong type': { question: 'MARK-q?', class: ['small'], decision: 'd' },
  'a flag for the class': { question: 'MARK-q?', class: false, decision: 'd' },
  'small with no decision': { question: 'MARK-q?', class: 'small' },
  'small with a blank decision': { question: 'MARK-q?', class: 'small', decision: '  ' },
  'small with a decision of the wrong type': { question: 'MARK-q?', class: 'small', decision: true },
  'a bare text': 'MARK-q?',
};

test('rule 2: a question that is not clearly marked small counts as big', async () => {
  for (const [name, question] of Object.entries(UNCLEAR)) {
    const planned = (await planPhase({ questions: [question] })).result;
    assert.ok(planned.openQuestions.some((q) => q.includes('MARK-q?')), `${name}: ${JSON.stringify(planned.openQuestions)}`);
    assert.ok(!sectionOf(planned.planMarkdown, 'Decided by the agent').includes('MARK-q?'), name);

    const gap = typeof question === 'string' ? question : { gap: question.question, kind: question.class, decision: question.decision };
    const tested = (await testsPhase({ draft: { decisionGaps: [gap] } })).result;
    assert.strictEqual(tested.askUser, true, name);
    const world = worldWith(planOf());
    userConfirmsPlan(world);
    assert.strictEqual(codeRefused(world, tested).needs, 'questions', name);
    // Also when the answer of the phase says that nothing is to be asked.
    assert.strictEqual(codeRefused(world, { ...tested, askUser: false }).needs, 'questions', name);
  }
});

// ---- rule 3 ------------------------------------------------------------------------------------

const BROKEN_MD = PLAN_MD.replace('  tasks: a\n', '  tasks: zz\n');

test('rule 3: a broken plan is repaired by the agent before the user sees it', async () => {
  const reasons = cardsLib.checkMap(BROKEN_MD).reasons;
  assert.ok(reasons.length > 0);
  const out = await planPhase({ planMarkdown: BROKEN_MD, repairs: [PLAN_MD] });
  const repairs = out.calls.filter((c) => /^repair-plan/.test(c.label));
  assert.strictEqual(repairs.length, 1, out.calls.map((c) => c.label).join(' '));
  for (const reason of reasons) assert.ok(repairs[0].prompt.includes(reason), reason);
  assert.ok(repairs[0].prompt.includes(rowOf(3).agent));
  assert.strictEqual(out.result.ok, true);
  assert.deepStrictEqual(cardsLib.checkMap(out.result.planMarkdown), { ok: true, reasons: [] });
});

const STRUCTURE_RULES = {
  'two cards with one name': [PLAN_MD.replace('- v: the proof', '- A: again\n  paths: x.js\n- v: the proof'), /two cards are named/],
  'a depends that names no card': [PLAN_MD.replace('depends: a', 'depends: q'), /depends on q, which is not a card/],
  'a cycle of depends': [PLAN_MD.replace('paths: src/a.js, test/a.test.js', 'paths: src/a.js\n  depends: v'), /make a cycle/],
  'a need listed twice': [PLAN_MD.replace('## Situation', '- N1: again\n  tasks: a\n  verify: v\n\n## Situation'), /N1 is listed twice/],
  'a need with no task': [PLAN_MD.replace('  tasks: a\n', ''), /N1 has no task/],
  'a need with no verify card': [PLAN_MD.replace('  verify: v\n', ''), /N1 has no verify card/],
  'a name that is no card': [BROKEN_MD, /zz is not a card of the plan/],
  'a task that delivers no need': [PLAN_MD.replace('- v: the proof', '- b: extra\n  paths: x.js\n- v: the proof'), /task b delivers no need/],
  'no situation': [PLAN_MD.replace('## Situation\n\nchange: the value changes\n', ''), /the plan has no situation/],
  'an unknown situation': [PLAN_MD.replace('change: the value changes', 'other: x'), /situation "other" is not one of/],
};

test('rule 3: a plan that stays broken is never shown as ready', async () => {
  for (const [name, [broken, wanted]] of Object.entries(STRUCTURE_RULES)) {
    const out = await planPhase({ planMarkdown: broken, repairs: [broken] });
    const r = out.result;
    assert.strictEqual(r.ok, false, name);
    assert.strictEqual(r.needs, 'map', name);
    const reasons = cardsLib.checkMap(broken).reasons;
    assert.match(reasons.join('; '), wanted, name);
    for (const reason of reasons) {
      assert.ok(r.reasons.includes(reason), `${name}: ${reason}`);
      assert.ok(r.error.includes(reason), `${name}: ${reason}`);
    }
    const repairs = out.calls.filter((c) => /^repair-plan/.test(c.label)).length;
    assert.ok(repairs >= 1 && repairs <= 3, `${name}: the repair ends (${repairs})`);
  }
  // Code does not write the plan of a result that is not ready, and confirms nothing.
  const world = h.createWorld({ files: FILES });
  const stays = (await planPhase({ planMarkdown: BROKEN_MD, repairs: [BROKEN_MD] })).result;
  world.main.write('.ultimate-workflow/run/plan.result.json', JSON.stringify({ result: stays }));
  const r = world.cli(['present', '--result', '.ultimate-workflow/run/plan.result.json', '--field', 'planMarkdown', '--out', 'PLAN-f.md', '--confirm', 'plan_confirmed']);
  assert.notStrictEqual(r.status, 0, said(r));
  assert.strictEqual(world.main.exists('PLAN-f.md'), false);
});

test('rule 3: each structure rule still refuses the confirmation of the plan (guard)', () => {
  const world = h.createWorld({ files: FILES });
  for (const [name, [broken, wanted]] of Object.entries(STRUCTURE_RULES)) {
    world.main.write('PLAN-f.md', broken);
    const r = world.cli(['present', '--confirm', 'plan_confirmed', '--out', 'PLAN-f.md']);
    assert.strictEqual(r.json && r.json.needs, 'map', `${name}: ${said(r)}`);
    assert.match(r.json.reason, wanted, name);
    assert.strictEqual(world.main.read('PLAN-f.md'), broken, name);
  }
});

// ---- rule 4 ------------------------------------------------------------------------------------

/** The real tests phase with fake roles. `draft` and `merge` go over the answers of those roles; `gaps` makes it merge. */
async function testsPhase({ draft = {}, merge = null, section = TESTS } = {}) {
  return loadWorkflow(TESTS_PHASE)({ plan: 'PLAN-f.md', available: [], skills: {} }, (call) => {
    if (call.label === 'draft') return draft === null ? null : { testsMarkdown: section, testCommand: 'node --test', expectedTestNames: [], decisionGaps: [], ...draft };
    if (call.label === 'merge') return { testsMarkdown: section, testCommand: 'node --test', expectedTestNames: [], changesMade: [], gapsDeclined: [], ...(merge || {}) };
    return { angleVerdict: 'read', gaps: merge ? [{ gap: 'g', passingImplementation: 'p' }] : [] };
  });
}

test('rule 4: code confirms the tests when there is no big question', async () => {
  const world = worldWith(planOf({ tests: '', front: { setup: 'node -v' } }));
  userConfirmsPlan(world);
  const setupBefore = recordOf(world).setup;
  assert.ok(setupBefore);
  const out = await testsPhase();
  world.main.write('.ultimate-workflow/run/out.json', JSON.stringify({ result: out.result }));
  const added = world.cli(['present', '--result', '.ultimate-workflow/run/out.json', '--field', 'testsMarkdown', '--out', world.planFile, '--append']);
  assert.strictEqual(added.status, 0, said(added));
  codeConfirmed(world, out.result);
  assertCurrent(world);
  assert.strictEqual(recordOf(world).setup, setupBefore, 'the recorded setup hash does not change');
  assert.deepStrictEqual(Object.keys(recordOf(world).perRepo || {}).filter((k) => k.startsWith('setup@')), []);
  world.main.commit('confirmed by code');
  world.start();
  assert.ok(out.calls.find((c) => c.label === 'draft').prompt.includes(rowOf(4).agent));
});

/** The command that code confirmation runs, as the tests command names it. */
function namedConfirmStep() {
  const m = /experts\.js" ([a-z-]+) --plan <plan file> --result <the output file>`/.exec(read('commands/tests.md').split('\n').filter((l) => /^4a\./.test(l)).join('\n'));
  assert.ok(m, 'step 4a of commands/tests.md names the command that confirms by code');
  return m[1];
}

test('rule 4: a failing tests-check is never code-confirmed', () => {
  assert.strictEqual(namedConfirmStep(), 'code-confirm');
  const rows = {
    'a need with no test at its level': [TESTS.replace('- two end to end\n  proves: N1', 'No test.'), /N1 has no verify test/],
    'a test that cites nothing': [TESTS.replace('- a gives two\n  proves: N1', '- a gives two'), /cites no need or plan line/],
    'no Tests section': ['', /no Tests section/],
  };
  for (const [name, [tests, wanted]] of Object.entries(rows)) {
    const world = worldWith(planOf({ tests }));
    userConfirmsPlan(world);
    const refused = codeRefused(world);
    assert.strictEqual(refused.needs, 'tests-check', name);
    assert.match(refused.reasons.join('; '), wanted, name);
    assert.strictEqual(refused.repair, rowOf(4).agent, 'the agent is told to repair');
    assert.strictEqual(frontOf(world).tests_confirmed, false);
    assert.strictEqual(frontOf(world).confirmed_hash, undefined);
    startRefused(world, { missing: 'tests' });
  }
});

test('rule 4: a big question of the tests phase goes to the user and code does not confirm', async () => {
  for (const kind of BIG) {
    for (const through of ['draft', 'merge', 'draft that the merge drops']) {
      const gap = { gap: `MARK-${kind}`, kind, decision: 'a recommendation' };
      const out = await testsPhase(through === 'draft' ? { draft: { decisionGaps: [gap] } } : through === 'merge' ? { merge: { decisionGaps: [gap] } } : { draft: { decisionGaps: [gap] }, merge: { decisionGaps: [] } });
      assert.strictEqual(out.result.askUser, true, `${kind} (${through})`);
      assert.deepStrictEqual(out.result.openQuestions, [`MARK-${kind}`], `${kind} (${through})`);
      const world = worldWith(planOf());
      userConfirmsPlan(world);
      const refused = codeRefused(world, out.result);
      assert.strictEqual(refused.needs, 'questions', kind);
      assert.ok(refused.reason.includes(`MARK-${kind}`), refused.reason);
      assert.strictEqual(frontOf(world).tests_confirmed, false);
    }
  }
  const small = await testsPhase({ draft: { decisionGaps: [{ gap: 'MARK-title style', kind: 'small', decision: 'MARK-sentence case' }] } });
  assert.strictEqual(small.result.askUser, false);
  assert.deepStrictEqual(small.result.openQuestions, []);
  assert.ok(small.result.testsMarkdown.includes('MARK-title style') && small.result.testsMarkdown.includes('MARK-sentence case'), small.result.testsMarkdown);
  const world = worldWith(planOf({ tests: small.result.testsMarkdown }));
  userConfirmsPlan(world);
  codeConfirmed(world, small.result);
  assertCurrent(world);
});

test('rule 4: a missing or unusable tests answer is not a pass', async () => {
  const unusable = {
    'the drafter returns nothing': await testsPhase({ draft: null }),
    'the draft has no question list': await testsPhase({ draft: { decisionGaps: undefined } }),
    'the merge has no question list': await testsPhase({ merge: {} }),
    'the question list is not a list': await testsPhase({ draft: { decisionGaps: 'none' } }),
  };
  const world = worldWith(planOf());
  userConfirmsPlan(world);
  for (const [name, out] of Object.entries(unusable)) {
    if (out.result.ok) assert.strictEqual(out.result.askUser, true, name);
    codeRefused(world, out.result);
    assert.strictEqual(frontOf(world).tests_confirmed, false, name);
    assert.strictEqual(frontOf(world).confirmed_hash, undefined, name);
  }
  for (const answer of [null, { ok: true }, { ok: true, askUser: false }]) codeRefused(world, answer);
  const unclassed = await testsPhase({ draft: { decisionGaps: [{ gap: 'MARK-no class' }] } });
  assert.deepStrictEqual(unclassed.result.openQuestions, ['MARK-no class']);
  // An empty list is a pass.
  const empty = await testsPhase();
  assert.strictEqual(empty.result.askUser, false);
  codeConfirmed(world, empty.result);
});

test('rule 4: code never confirms the tests of an unconfirmed larger plan', () => {
  const world = worldWith(planOf());
  assert.strictEqual(codeRefused(world).needs, 'plan');
  assert.strictEqual(frontOf(world).tests_confirmed, false);
});

// ---- rule 5 ------------------------------------------------------------------------------------

test('rule 5: a measure line over its limit does not block the confirmation or the run', async () => {
  const measure = ['- measure:', 'bytes src/a.js <= 1'].join(' ');
  const world = worldWith(planOf({ extra: measure }));
  userConfirmsPlan(world);
  const confirmed = codeConfirmed(world);
  assert.strictEqual(confirmed.packWarnings, undefined, JSON.stringify(confirmed));
  assertCurrent(world);
  world.main.commit('confirmed');
  world.start();
  const out = await testsPhase({ section: `${TESTS}\n\n${measure}` });
  assert.strictEqual('claims' in out.result, false, 'the phase result has no claims');
  assert.ok(out.calls.find((c) => c.label === 'draft').prompt.includes(rowOf(5).agent));
});

test('rule 5: missing build input is repaired by the agent and does not stop', () => {
  // Card c has no section under Tests, so its build has no test-plan section.
  const world = worldWith(planOf().replace('tasks: a\n', 'tasks: a, c\n').replace('\n## Tests\n', '- c: more\n  paths: src/c.js\n\n## Tests\n'));
  userConfirmsPlan(world);
  const first = codeConfirmed(world);
  assertCurrent(world);
  assert.ok(Array.isArray(first.missingInput) && first.missingInput.some((m) => m.card === 'c' && m.problem.includes('no test-plan section')), JSON.stringify(first));
  assert.strictEqual(first.repair, rowOf(5).agent);
  change(world, '- two end to end', '- two end to end\n  proves: N1\n\n### c: more\n\n- c works');
  const second = codeConfirmed(world);
  assert.strictEqual(second.missingInput, undefined, JSON.stringify(second));
  world.main.commit('the repaired input');
  assert.deepStrictEqual(world.start().answer.preflightFailed, []);
});

// ---- rule 8 ------------------------------------------------------------------------------------

const REPO_FRONT = { setup: 'node -v', 'test_command@demo': 'node --test', 'test_related_command@demo': 'node --test {tests}', 'setup@demo': 'node -v' };

test('rule 8: a changed goal, need or run command asks for a new confirmation', () => {
  const rows = {
    goal: [(w) => change(w, 'The value is two.', 'The value is three.'), /goal/i],
    'a need added': [(w) => change(w, '## Situation', '- N2: a second thing\n  tasks: a\n  verify: v\n\n## Situation'), /\bN2\b/],
    'a need removed': [(w) => change(w, '- N1: the user reads two\n  tasks: a\n  verify: v\n', ''), /\bN1\b/],
    'a need reworded': [(w) => change(w, 'the user reads two', 'the user reads the number two'), /\bN1\b/],
    test_command: [(w) => setFront(w, 'test_command', 'node --test test/'), /\btest_command\b/],
    test_related_command: [(w) => setFront(w, 'test_related_command', 'node --test {files}'), /test_related_command/],
    setup: [(w) => setFront(w, 'setup', 'node -p 1'), /\bsetup\b/],
    'test_command@demo': [(w) => setFront(w, 'test_command@demo', 'node --test test/'), /test_command@demo/],
    'test_related_command@demo': [(w) => setFront(w, 'test_related_command@demo', 'node --test {files}'), /test_related_command@demo/],
    'setup@demo': [(w) => setFront(w, 'setup@demo', 'node -p 1'), /setup@demo/],
    'a command of another repository added': [(w) => setFront(w, 'test_command@more', 'node --test'), /test_command@more/],
  };
  for (const [name, [edit, wanted]] of Object.entries(rows)) {
    const world = userConfirmed({ front: REPO_FRONT });
    edit(world);
    const answer = startRefused(world, { reason: wanted });
    assert.strictEqual(answer.missing, /setup/.test(name) ? 'setup' : 'unchanged', `${name}: ${answer.reason}`);
    const refused = codeRefused(world);
    assert.strictEqual(refused.needs, 'user', name);
    assert.match(refused.reason, wanted, name);
    startRefused(world, { reason: wanted });
  }
});

test('rule 8: a changed plan with no usable confirmation record asks again', () => {
  const OLD = JSON.stringify({ test_command: 'x', volatile_paths: 'x', known_failures: 'x', full_suite_paths: 'x', experts: '', cards: {} });
  const records = { missing: null, 'not JSON': '{not json', 'not an object': '7', 'a 5.2.x record': OLD };
  const damage = (world, value) => {
    const text = planOfWorld(world);
    world.main.write(world.planFile, value === null ? text.replace(/^confirmed_settings:.*\n/m, '') : stateLib.setFrontLine(text, 'confirmed_settings', value));
  };
  for (const [name, value] of Object.entries(records)) {
    for (const [what, edit] of Object.entries({ goal: (w) => change(w, 'The value is two.', 'The value is three.'), test_command: (w) => { setFront(w, 'test_command', 'node --test test/'); change(w, 'the value changes', 'the value moves'); } })) {
      const world = userConfirmed();
      damage(world, value);
      edit(world);
      startRefused(world, { missing: 'unchanged' });
      assert.strictEqual(codeRefused(world).needs, 'user', `${name}, ${what}`);
      startRefused(world, { missing: 'unchanged' });
    }
  }
  // An unchanged old plan with a matching hash goes on (guard case).
  for (const value of Object.values(records)) {
    const world = userConfirmed();
    damage(world, value);
    world.main.commit('an old record');
    world.start();
  }
});

test('rule 8: a changed test is confirmed again by code and the run goes on', () => {
  const world = userConfirmed();
  const record = recordOf(world);
  change(world, '- a gives two', '- a gives the number two');
  world.start();
  assertCurrent(world);
  assert.deepStrictEqual(recordOf(world).user, record.user, 'what the user confirmed stays on record');
  assert.deepStrictEqual(noteLines(reportNow(world), rowOf(8).user), [], 'the report lists no test plan change');

  const broken = userConfirmed();
  change(broken, '- a gives two\n  proves: N1', '- a gives two');
  startRefused(broken, { missing: 'tests', reason: /cites no need or plan line/ });
});

test('rule 8: another plan change goes on and the report lists nothing of it', () => {
  const rows = {
    'card paths': [(w) => change(w, 'paths: src/a.js, test/a.test.js', 'paths: src/a.js, src/b.js, test/a.test.js')],
    'card prose': [(w) => change(w, '- a: the value', '- a: the value, in one file')],
    'a new card': [(w) => { change(w, '- v: the proof', '- c: more\n  paths: src/c.js\n- v: the proof'); change(w, 'tasks: a\n', 'tasks: a, c\n'); }],
    'a Decisions line': [(w) => change(w, '## Cards', '## Decisions\n\n- keep the file small\n\n## Cards')],
  };
  for (const [name, [edit]] of Object.entries(rows)) {
    const world = userConfirmed();
    assert.deepStrictEqual(noteLines(reportNow(world), rowOf(8).user), [], 'an unchanged plan lists nothing');
    edit(world);
    world.start();
    assertCurrent(world);
    const report = reportNow(world);
    assert.deepStrictEqual(noteLines(report, rowOf(8).user), [], `${name}: ${report}`);
  }
});

test('rule 8: a big question in a changed plan asks the user again', () => {
  const world = userConfirmed();
  change(world, '## Cards', '## Open questions\n\n- May the value be negative?\n\n## Cards');
  startRefused(world, { missing: 'question', reason: /May the value be negative\?/ });
  assert.strictEqual(codeRefused(world).needs, 'questions');
  // The user confirms the plan with it, so it is seen.
  world.confirm();
  world.main.commit('seen');
  world.start();
});

test('rule 8: the structure check still runs on a changed plan', () => {
  const world = userConfirmed();
  change(world, '- v: the proof', '- c: more\n  paths: src/c.js\n- v: the proof');
  startRefused(world, { needs: 'map', reason: /task c delivers no need/ });
  assert.strictEqual(codeRefused(world).needs, 'map');
});

// ---- rule 8: code confirmation never approves a volatile_paths the user never saw -------------

/** What the real decisions check says for a card that changed `files`. */
function decisions(world, files) {
  for (const [rel, text] of Object.entries(files)) world.main.write(rel, text);
  const r = world.cli(['decisions', '--plan', world.planFile, '--card', 'a', '--feature', 'f']);
  assert.strictEqual(r.json && r.json.ok, true, said(r));
  return r.json;
}
const WORKFLOW = { '.github/workflows/x.yml': 'name: x\n', '.env': 'KEY=1\n' };
const majorAbout = (decided, file) => decided.major.filter((d) => d.what.includes(file));
const volatileRecord = (world, key = 'volatile_paths') => (key.includes('@') ? (recordOf(world).perRepo || {})[key] : recordOf(world)[key]);

test('rule 8: code confirmation does not approve a volatile_paths line that the user never saw', () => {
  for (const key of ['volatile_paths', 'volatile_paths@demo']) {
    const demo = key.includes('@');
    const text = planOf({ front: demo ? { 'test_command@demo': 'node --test' } : {} });
    const world = worldWith(demo ? text.replace('paths: src/a.js, test/a.test.js', 'paths: src/a.js, test/a.test.js, demo/src/d.js') : text);
    if (demo) world.addRepo('demo', { 'src/d.js': source(1) });
    world.confirm();
    world.main.commit('confirmed');
    setFront(world, key, '.github/**, .env');
    change(world, '- a gives two', '- a gives the number two');
    codeConfirmed(world);
    assertCurrent(world);
    assert.strictEqual(experts.settingConfirmed(planOfWorld(world), key), false, key);
    const lines = noteLines(reportNow(world), rowOf(8).user);
    assert.ok(lines.some((l) => l.includes(key)), `${key}: ${lines.join(' / ')}`);
    if (demo) for (const [rel, text] of Object.entries(WORKFLOW)) world.repos.demo.write(rel, text);
    const decided = decisions(world, demo ? {} : WORKFLOW);
    for (const file of Object.keys(WORKFLOW)) assert.ok(majorAbout(decided, file).length > 0, `${key}, ${file}: ${JSON.stringify(decided)}`);
  }
});

test('rule 8: code confirmation never approves a changed volatile_paths', () => {
  for (const planOnly of [false, true]) {
    for (const changed of [true, false]) {
      const world = planOnly ? worldWith(planOf({ front: { volatile_paths: 'data/**' } })) : userConfirmed({ front: { volatile_paths: 'data/**' } });
      if (planOnly) userConfirmsPlan(world);
      const before = volatileRecord(world);
      assert.ok(before, 'the confirmation of the plan records volatile_paths');
      if (changed) setFront(world, 'volatile_paths', 'data/**,.github/**');
      codeConfirmed(world);
      assert.strictEqual(volatileRecord(world), before, `planOnly ${planOnly}, changed ${changed}`);
      const decided = decisions(world, { ...WORKFLOW, 'data/a.json': '{}\n' });
      const ignored = decided.ignored.map((i) => i.file);
      if (changed) {
        assert.ok(majorAbout(decided, '.github/workflows/x.yml').some((d) => d.kind === 'security'), JSON.stringify(decided));
        assert.ok(!ignored.includes('.github/workflows/x.yml'));
        world.main.commit('the changed plan');
        world.start();
        assert.strictEqual(experts.settingConfirmed(planOfWorld(world), 'volatile_paths'), false, 'run start does not confirm it');
      } else assert.ok(ignored.includes('data/a.json'), `the value the user saw is obeyed: ${JSON.stringify(decided)}`);
    }
  }
});

// ---- the test files that a card names are added to its paths ----

const pathsOf = (world, name) => cardsLib.findCard(planOfWorld(world), name).paths;
const stringsOf = (value) => (typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(stringsOf) : []);
/** Whether one text of the answer names both the file and that card. */
const noted = (answer, file, card) => stringsOf(answer).some((s) => s.includes(file) && new RegExp(`\\b${card}\\b`).test(s.split(file).join(' ')));

/** A world with the user's confirmation of the plan, and these tests; `b` is a second task card with these paths. */
function namedWorld({ tests, b = '' }) {
  let text = planOf({ tests });
  if (b) text = text.replace('  tasks: a\n', '  tasks: a, b\n').replace('- v: the proof', `- b: the other value\n  paths: ${b}\n- v: the proof`);
  const world = worldWith(text);
  userConfirmsPlan(world);
  return world;
}

test('code-confirm adds the named test files to the paths of the card', () => {
  const task = namedWorld({ tests: TESTS.replace('- a gives two\n  proves: N1', '- a gives two\n  proves: N1\n  file: test/new.test.js') });
  codeConfirmed(task);
  assert.ok(pathsOf(task, 'a').includes('test/new.test.js'), planOfWorld(task));
  assertCurrent(task);
  const once = planOfWorld(task);
  codeConfirmed(task);
  assert.strictEqual(planOfWorld(task), once, 'a second code-confirm adds nothing');
  task.main.commit('tests confirmed by code');
  task.start();

  const verify = namedWorld({ tests: TESTS.replace('- two end to end\n  proves: N1', '- two end to end\n  proves: N1\n  file: test/new-v.test.js') });
  codeConfirmed(verify);
  assert.ok(pathsOf(verify, 'v').includes('test/new-v.test.js'), planOfWorld(verify));
  assertCurrent(verify);
});

test('code-confirm adds only test files that no other card lists', () => {
  const named = (file) => `- a gives two\n  proves: N1\n  file: ${file}`;
  const source_ = namedWorld({ tests: TESTS.replace('- a gives two\n  proves: N1', named('src/x.js, test/new.test.js')) });
  codeConfirmed(source_);
  assert.ok(pathsOf(source_, 'a').includes('test/new.test.js'), planOfWorld(source_));
  assert.ok(!pathsOf(source_, 'a').includes('src/x.js'), 'a source file is not added');

  const withB = (file) => TESTS.replace('- a gives two\n  proves: N1', named(file)).replace('### v: the proof', '### b: the other value\n\n- b holds\n  proves: N1\n\n### v: the proof');
  for (const [label, listed] of [['the exact path', 'test/shared.test.js'], ['a glob', 'test/*.test.js']]) {
    const world = namedWorld({ tests: withB('test/shared.test.js'), b: `src/b.js, ${listed}` });
    const answer = codeConfirmed(world);
    assert.ok(!pathsOf(world, 'a').includes('test/shared.test.js'), `${label}: ${planOfWorld(world)}`);
    assert.ok(noted(answer, 'test/shared.test.js', 'b'), `${label}: no note names the file and card b: ${JSON.stringify(answer)}`);
  }

  const both = withB('test/both.test.js').replace('- b holds\n  proves: N1', '- b holds\n  proves: N1\n  file: test/both.test.js');
  const world = namedWorld({ tests: both, b: 'src/b.js' });
  const answer = codeConfirmed(world);
  const got = ['a', 'b'].filter((name) => pathsOf(world, name).includes('test/both.test.js'));
  assert.strictEqual(got.length, 1, planOfWorld(world));
  assert.ok(noted(answer, 'test/both.test.js', got[0] === 'a' ? 'b' : 'a'), `no note names the file and the other card: ${JSON.stringify(answer)}`);
});
