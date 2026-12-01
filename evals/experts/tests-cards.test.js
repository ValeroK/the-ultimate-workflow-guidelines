'use strict';

// 5.2.0, from one real session (2026-11-16, a plan with seven cards). The tests phase wrote the test plan by test
// file, with each card only named in the text. The unattended run finds a card's tests by a heading that starts with
// the card's name, so it would have parked all seven cards as "missing input". The session asked the user how to
// lay the section out, the user chose to test at the end, and the build went to a general-purpose agent on the
// session model (Opus) and not to the build phase (Sonnet). The same session: `angles` given as a list stopped the
// tests script before any agent ran, and the confirm command was written for Git Bash in a PowerShell terminal.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { loadWorkflow } = require('../security-expert/lib/run-workflow.js');

const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const TESTS = path.join(PLUGIN, 'phases', 'tests.js');
const EXPERTS = path.join(PLUGIN, 'experts', 'experts.js');
const read = (rel) => fs.readFileSync(path.join(PLUGIN, rel), 'utf8');

const CARDS = [{ name: 'check-harness', title: 'the stub harness' }, { name: 'deploy-sh', title: 'deploy.sh keeps a slot' }, { name: '3', title: 'docs' }];
const BY_CARD = '## Tests\n\n### Verification command\n\nnpm test\n\n### check-harness: the stub harness\n\n- t1\n\n### deploy-sh: deploy.sh keeps a slot\n\n- t2\n\n### 3: docs\n\nNo test of its own: documentation only.\n';
const BY_FILE = '## Tests\n\n### Source-level tests\n\n**tests/test_harness.py** (card check-harness)\n\n- t1\n\n**tests/test_deploy_sh.py** (card deploy-sh)\n\n- t2\n';

/** Runs the tests phase with a drafter that returns `md`; `gaps` makes the critics find one, so the merge runs. */
async function phase(args, { md = BY_CARD, merged = md, gaps = false } = {}) {
  const calls = [];
  const out = await loadWorkflow(TESTS)({ plan: 'PLAN-x.md', available: [], skills: {}, ...args }, async (c) => {
    calls.push(c);
    if (c.label === 'draft') return { testsMarkdown: md, testCommand: 'npm test', expectedTestNames: ['t1'] };
    if (c.label === 'merge') return { testsMarkdown: merged, testCommand: 'npm test', expectedTestNames: ['t1'], changesMade: ['x'], gapsDeclined: [] };
    return { verdict: gaps ? 'gaps' : 'solid', gaps: gaps ? [{ what: 'g', wrongImplementation: 'w', suggestedTest: 's', severity: 'high' }] : [] };
  });
  return { ...out, calls, prompt: (label) => (calls.find((c) => c.label === label) || { prompt: '' }).prompt };
}

test('a plan with cards: the drafter is told to write one section for each card, with the exact headings, in order', async () => {
  const r = await phase({ cards: CARDS });
  const p = r.prompt('draft');
  assert.match(p, /The plan has 3 cards/);
  assert.match(p, /### check-harness: the stub harness\n### deploy-sh: deploy\.sh keeps a slot\n### 3: docs/);
  assert.match(p, /A card with no test of its own still gets its heading/);
  assert.equal(r.result.ok, true, JSON.stringify(r.result).slice(0, 300));
  assert.equal(r.result.missingCardSections, undefined, 'every card has its heading');
});

test('a plan with no cards, or one card: no card rule and no note', async () => {
  for (const cards of [undefined, [], [CARDS[0]]]) {
    const r = await phase({ cards }, { md: BY_FILE });
    assert.doesNotMatch(r.prompt('draft'), /The plan has \d+ cards/);
    assert.equal(r.result.missingCardSections, undefined);
  }
});

test('a test plan written by file, with the card only named in the text: the result names the cards with no heading and says what to do', async () => {
  const r = await phase({ cards: CARDS }, { md: BY_FILE });
  assert.deepStrictEqual(r.result.missingCardSections, ['check-harness', 'deploy-sh', '3']);
  assert.match(r.result.cardSectionsNote, /No heading for check-harness, deploy-sh, 3/);
  assert.match(r.result.cardSectionsNote, /move the text, do not rewrite it/);
});

test('a card name is matched whole at the start of a heading, as the run matches it', async () => {
  const md = '## Tests\n\n### 3a: other\n\n- t\n\n### Card check-harness\n\n- t\n\n#### deploy-sh\n\n- t\n';
  const r = await phase({ cards: CARDS }, { md });
  assert.deepStrictEqual(r.result.missingCardSections, ['3'], '"3a" is not card 3; "Card check-harness" and a deeper heading count');
});

test('the merge after the critics keeps the card headings, and the result is checked on the merged text', async () => {
  const r = await phase({ cards: CARDS }, { md: BY_CARD, merged: BY_FILE, gaps: true });
  const p = r.prompt('merge');
  assert.match(p, /### deploy-sh: deploy\.sh keeps a slot/);
  assert.match(p, /Keep these headings as they are/);
  assert.deepStrictEqual(r.result.missingCardSections, ['check-harness', 'deploy-sh', '3'], 'a merge that lost the headings is reported');
});

test('angles as a list or as one comma-separated text both add a critic for each', async () => {
  for (const angles of [['security', 'rollback'], 'security, rollback']) {
    const r = await phase({ angles });
    const labels = r.calls.map((c) => c.label).join(' ');
    assert.match(labels, /security/, `${JSON.stringify(angles)} -> ${labels}`);
    assert.match(labels, /rollback/);
    assert.equal(r.result.ok, true);
  }
});

test('experts.js script reads the cards from the plan for the tests phase, and a caller that gives cards keeps them', () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uw-tcards-')));
  try {
    fs.mkdirSync(path.join(dir, '.ultimate-workflow', 'run'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'PLAN-x.md'), '---\nplan_confirmed: true\n---\n\n# Plan\n\n## Cards\n\n- check-harness: the stub harness\n  paths: tests/**\n- deploy-sh: deploy.sh keeps a slot\n  paths: deploy/**\n  depends: check-harness\n');
    const args = path.join('.ultimate-workflow', 'run', 'tests.args.json');
    const script = () => fs.readFileSync(path.join(dir, '.ultimate-workflow', 'run', 'tests.js'), 'utf8');
    fs.writeFileSync(path.join(dir, args), JSON.stringify({ plan: 'PLAN-x.md', experts: [] }));
    const r = spawnSync(process.execPath, [EXPERTS, 'script', '--phase', 'tests', '--args-file', args], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(script(), /"cards":\s*\[\s*\{\s*"name":\s*"check-harness",\s*"title":\s*"the stub harness"\s*\},\s*\{\s*"name":\s*"deploy-sh"/);
    fs.writeFileSync(path.join(dir, args), JSON.stringify({ plan: 'PLAN-x.md', experts: [], cards: [] }));
    assert.equal(spawnSync(process.execPath, [EXPERTS, 'script', '--phase', 'tests', '--args-file', args], { cwd: dir, encoding: 'utf8' }).status, 0);
    assert.match(script(), /"cards":\s*\[\s*\]/, 'given cards are kept');
    // A plan that cannot be read is no reason to fail here: the phase says so itself.
    fs.writeFileSync(path.join(dir, args), JSON.stringify({ plan: 'PLAN-none.md', experts: [] }));
    assert.equal(spawnSync(process.execPath, [EXPERTS, 'script', '--phase', 'tests', '--args-file', args], { cwd: dir, encoding: 'utf8' }).status, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the tests command says what to do with missingCardSections, and never to ask the user for the layout', () => {
  const t = read('commands/tests.md');
  assert.match(t, /If the result has `missingCardSections`/);
  assert.match(t, /Do not ask the user how to lay the section out/);
});

test('the feature and build commands keep the build in the build phase: never a general-purpose agent, never an agent with no model', () => {
  const f = read('commands/feature.md');
  assert.match(f, /\*\*The build is always the build phase\.\*\*/);
  assert.match(f, /Never give the build to a general-purpose agent/);
  assert.match(f, /`uw-implementer` with the model `sonnet`/);
  assert.match(read('commands/build.md'), /\*\*One build for a plan with cards\.\*\*/);
});

test('the three commands say to write the confirm command for the shell of the user: PowerShell on Windows, never a Git Bash path', () => {
  for (const c of ['plan', 'tests', 'feature']) assert.match(read(`commands/${c}.md`), /PowerShell/, c);
  for (const c of ['plan', 'tests']) assert.match(read(`commands/${c}.md`), /never a Git Bash path such as `\/c\/\.\.\.`/, c);
});

// --- tests-check (PLAN-needs-driven-flow.md, card 1, goals G2 and G3) ----------------------------------------------
//
// `experts.js tests-check --plan <file>` reads the plan's `## Needs`, `## Cards` and `## Tests`, prints one JSON line
// `{ok, counts, reasons}` and exits 1 when not ok. In `## Tests` a card's section is a heading that starts with the
// card's name; each test is a bullet with a `proves:` line (a need id, a goal id `G<n>`, or a plan line `L<n>`) and an
// optional `file:` line (a test source, read from the project). Under a `#### Expert cases` heading in the section each
// case is a bullet with `proves:` and `risk:`. The tests of a verify card (a card a need names under `verify:`) are the
// verify level; every other card is the unit level. A plan line `waive-fake: <module>` waives one named fake.

const checkPlan = ({ tests, expert = {}, waive = '', goals = ['G1'] }) => {
  const section = (name, title) => {
    const own = tests[name] || [];
    const cases = expert[name] || [];
    const body = own.map((t) => `- ${t.title}\n${t.proves === undefined ? '' : `  proves: ${t.proves}\n`}${t.file ? `  file: ${t.file}\n` : ''}`).join('');
    const ex = cases.length ? `\n#### Expert cases (quality)\n\n${cases.map((c) => `- ${c.title}\n${c.proves === undefined ? '' : `  proves: ${c.proves}\n`}${c.risk === undefined ? '' : `  risk: ${c.risk}\n`}`).join('')}` : '';
    return `### ${name}: ${title}\n\n${body}${ex}\n`;
  };
  return `---
plan_confirmed: true
---

# Plan: demo

Goal text.

## Success criteria

${goals.map((g) => `- ${g}. a goal of the plan.`).join('\n')}
${waive ? `\n${waive}\n` : ''}
## Needs

- N1: a user sees the button
  tasks: 1, 2
  verify: v1
- N2: a user sees the answer
  tasks: 3
  verify: v2
- N10: a user sees the footer
  tasks: 3
  verify: v2

## Situation

new: nothing exists

## Cards

- 1: sender
  paths: src/sender.js
- 2: ask field
  paths: src/ask.js
- 3: answer
  paths: src/answer.js, lib/footer.js
- v1: verify N1
  depends: 1, 2
- v2: verify N2
  depends: 3

## Tests

${section('1', 'sender')}${section('2', 'ask field')}${section('3', 'answer')}${section('v1', 'verify N1')}${section('v2', 'verify N2')}`;
};

/** A project in a temp folder with the plan, and the files (path -> text) the tests name. */
function project(planText, files = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uw-tcheck-')));
  fs.writeFileSync(path.join(dir, 'PLAN-x.md'), planText);
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return dir;
}
/** Runs tests-check; returns the one stdout line parsed, and the exit status. */
function testsCheck(planText, files) {
  const dir = project(planText, files);
  try {
    const r = spawnSync(process.execPath, [EXPERTS, 'tests-check', '--plan', 'PLAN-x.md'], { cwd: dir, encoding: 'utf8' });
    const lines = r.stdout.split('\n').filter(Boolean);
    assert.strictEqual(lines.length, 1, `one JSON line, got: ${r.stdout} / ${r.stderr}`);
    return { ...JSON.parse(lines[0]), status: r.status };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const t = (title, proves, file) => ({ title, proves, file });
/** A complete set: every need has a unit test and a verify test. */
const GOOD = () => ({
  1: [t('sends the field', 'N1, G1')],
  2: [t('reads the field', 'N1')],
  3: [t('answers', 'N2, N10')],
  v1: [t('the button is shown', 'N1')],
  v2: [t('the answer and footer are shown', 'N2, N10')],
});
const why = (r) => (r.reasons || []).join('\n');

test('tests-check passes a complete plan and exits 0', () => {
  const r = testsCheck(checkPlan({ tests: GOOD() }));
  assert.strictEqual(r.ok, true, why(r));
  assert.strictEqual(r.status, 0);
});

test('tests-check fails when a test cites no existing need or plan line', () => {
  const rows = [
    ['no proves line', undefined, /"sends the field" cites no need or plan line/],
    ['an empty proves line', '', /"sends the field" cites no need or plan line/],
    ['a need id not in the plan', 'N99', /N99 is not a need, goal or line of the plan/],
    ['a goal id not in the plan', 'G7', /G7 is not a need, goal or line of the plan/],
    ['a plan line past the end', 'L99999', /L99999 is not a need, goal or line of the plan/],
  ];
  for (const [name, proves, want] of rows) {
    const tests = GOOD();
    tests[1] = [t('sends the field', proves), ...tests[1].slice(1)];
    const r = testsCheck(checkPlan({ tests }));
    assert.strictEqual(r.ok, false, name);
    assert.strictEqual(r.status, 1, name);
    assert.match(why(r), want, name);
  }
});

test('tests-check accepts a goal id and an existing plan line as a citation', () => {
  const tests = GOOD();
  tests[1] = [t('sends the field', 'N1'), t('cites a goal', 'G1'), t('cites a line', 'L7')];
  const r = testsCheck(checkPlan({ tests }));
  assert.strictEqual(r.ok, true, why(r));
});

test('tests-check matches a need id as a whole token', () => {
  // Only N10 is cited at the unit level of card 3: N2 has no unit test, and the text "N10" must not stand for "N1".
  const tests = GOOD();
  tests[1] = [t('sends the field', 'N10')];
  tests[2] = [t('reads the field', 'N10')];
  tests.v1 = [t('the button is shown', 'N10')];
  const r = testsCheck(checkPlan({ tests }));
  assert.strictEqual(r.ok, false);
  assert.match(why(r), /N1 has no unit test/);
  assert.match(why(r), /N1 has no verify test/);
});

test('tests-check fails when a need has no test at its level', () => {
  const noVerify = GOOD();
  noVerify.v1 = [];
  let r = testsCheck(checkPlan({ tests: noVerify }));
  assert.strictEqual(r.ok, false);
  assert.match(why(r), /N1 has no verify test/);
  assert.doesNotMatch(why(r), /N1 has no unit test/);
  const noUnit = GOOD();
  noUnit[1] = [];
  noUnit[2] = [];
  r = testsCheck(checkPlan({ tests: noUnit }));
  assert.strictEqual(r.ok, false);
  assert.match(why(r), /N1 has no unit test/);
  assert.doesNotMatch(why(r), /N1 has no verify test/);
});

test('tests-check fails an expert case that cites no existing need, goal or plan line', () => {
  const rows = [
    ['no proves line', undefined, /expert case "case A" cites no need, goal or plan line/],
    ['an id not in the plan', 'N42', /N42 is not a need, goal or line of the plan/],
  ];
  for (const [name, proves, want] of rows) {
    const r = testsCheck(checkPlan({ tests: GOOD(), expert: { 1: [{ title: 'case A', proves, risk: 'a wrong value' }] } }));
    assert.strictEqual(r.ok, false, name);
    assert.match(why(r), want, name);
  }
});

test('tests-check has no cap on expert cases: eight that each cite a need and name a risk pass', () => {
  const cases = Array.from({ length: 8 }, (_, i) => ({ title: `case ${i}`, proves: i % 2 ? 'N1' : 'G1', risk: `risk ${i}` }));
  const r = testsCheck(checkPlan({ tests: GOOD(), expert: { 1: cases } }));
  assert.strictEqual(r.ok, true, why(r));
});

test('tests-check fails when an expert case has no listed risk', () => {
  for (const risk of [undefined, '', '   ']) {
    const r = testsCheck(checkPlan({ tests: GOOD(), expert: { 1: [{ title: 'case A', proves: 'N1', risk }] } }));
    assert.strictEqual(r.ok, false, JSON.stringify(risk));
    assert.match(why(r), /expert case "case A" lists no risk/, JSON.stringify(risk));
  }
});

test('tests-check prints one JSON line with ok and the test count per card', () => {
  const tests = {
    1: [t('a1', 'N1, G1')],
    2: [t('b1', 'N1'), t('b2', 'N1')],
    3: [t('c1', 'N2, N10'), t('c2', 'N2'), t('c3', 'N10')],
    v1: [t('d1', 'N1'), t('d2', 'N1'), t('d3', 'N1'), t('d4', 'N1')],
    v2: [t('e1', 'N2, N10'), t('e2', 'N2'), t('e3', 'N10'), t('e4', 'N2'), t('e5', 'N10')],
  };
  // The expert cases are not tests: they must not change the count.
  const r = testsCheck(checkPlan({ tests, expert: { 1: [{ title: 'case', proves: 'N1', risk: 'x' }] } }));
  assert.strictEqual(r.ok, true, why(r));
  assert.deepStrictEqual(r.counts, { 1: 1, 2: 2, 3: 3, v1: 4, v2: 5 });
});

// --- the stub rule (G3) ----------------------------------------------------------------------------------------------

// A verify test of N1 (cards 1 and 2 own src/sender.js and src/ask.js) and one of N2 and N10 (card 3 owns src/answer.js
// and lib/footer.js). A source file sits in tests/ and names its modules relative to itself.
const verifyWith = (source, extra = {}) => {
  const tests = GOOD();
  tests.v1 = [t('the button is shown', 'N1', 'tests/button.test.js')];
  return { plan: checkPlan({ tests, ...extra }), files: { 'tests/button.test.js': source } };
};
const check = ({ plan, files }) => testsCheck(plan, files);

test('tests-check fails a verify test that fakes an in-repo module of its own need', () => {
  const rows = [
    ['a relative-path fake', "const { mock } = require('node:test');\nmock.module('../src/sender.js', { exports: {} });\n", /src\/sender/],
    ['a fake of a module with no extension', "mock.module('../src/ask', {});\n", /src\/ask/],
    ['an aliased import of the same module', "const s = require('../src/sender.js');\nmock.method(s, 'send', () => 1);\n", /src\/sender/],
    ['an aliased ES import of the same module', "import * as ask from '../src/ask.js';\nmock.method(ask, 'read', () => 1);\n", /src\/ask/],
    ['a CommonJS require cache override', "require.cache[require.resolve('../src/sender.js')] = { exports: { send() {} } };\n", /src\/sender/],
    ['a Windows path in the fake', String.raw`mock.module('..\src\sender.js', {});` + '\n', /src\/sender/],
  ];
  for (const [name, source, want] of rows) {
    const r = check(verifyWith(source));
    assert.strictEqual(r.ok, false, name);
    assert.match(why(r), want, name);
    assert.match(why(r), /fakes the module/, name);
  }
});

test('tests-check passes fakes of an external service, the clock and the store', () => {
  const source = [
    "mock.module('@scope/x', { exports: {} });",
    "mock.module('node:fs', { exports: {} });",
    "mock.module('telegram-bot', {});",
    "mock.timers.enable({ apis: ['Date'] });",
    "const store = new Map();",
    "mock.method(globalThis, 'fetch', async () => ({ ok: true }));",
    "const lib = require('../src/sender.js'); lib.send('x');",
  ].join('\n');
  const r = check(verifyWith(source));
  assert.strictEqual(r.ok, true, why(r));
});

test('tests-check passes a fake of an in-repo module that only another need owns', () => {
  // The verify test of N1 fakes lib/footer.js, which only card 3 (N2 and N10) owns.
  const source = "mock.module('../lib/footer.js', { exports: {} });\n";
  assert.strictEqual(check(verifyWith(source)).ok, true);
  const waived = check(verifyWith(source, { waive: 'waive-fake: lib/footer' }));
  assert.strictEqual(waived.ok, true, 'the same result with a waiver line');
});

test('tests-check accepts a plan line that waives one named fake', () => {
  const source = "mock.module('../src/sender.js', { exports: {} });\n";
  assert.strictEqual(check(verifyWith(source)).ok, false, 'without the waiver it fails');
  const r = check(verifyWith(source, { waive: 'waive-fake: src/sender.js' }));
  assert.strictEqual(r.ok, true, why(r));
});

test('tests-check waiver does not cover a second fake', () => {
  const source = "mock.module('../src/sender.js', {});\nmock.module('../src/ask.js', {});\n";
  const r = check(verifyWith(source, { waive: 'waive-fake: src/sender.js' }));
  assert.strictEqual(r.ok, false);
  assert.match(why(r), /src\/ask/);
  assert.doesNotMatch(why(r), /src\/sender/);
});

// --- goals (G11) -------------------------------------------------------------------------------------------------------
// After the tests phase the plan's goals are checked as the needs are: a goal of the plan that no test cites is a gap. A
// goal id is matched as a whole token, so G1 does not stand for G10.

test('tests-check reports a goal of the plan that no test cites', () => {
  const tests = GOOD();
  tests[2] = [t('reads the field', 'N1, G2')];
  const r = testsCheck(checkPlan({ tests, goals: ['G1', 'G2', 'G3'] }));
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.status, 1);
  assert.deepStrictEqual(r.reasons, ['G3 is cited by no test']);
  // A goal id is a whole token: a test that cites only G1 does not satisfy G10, and one that cites only G10 does not satisfy G1.
  const onlyG1 = testsCheck(checkPlan({ tests: GOOD(), goals: ['G1', 'G10'] }));
  assert.deepStrictEqual(onlyG1.reasons, ['G10 is cited by no test']);
  const onlyG10 = GOOD();
  onlyG10[1] = [t('sends the field', 'N1, G10')];
  assert.deepStrictEqual(testsCheck(checkPlan({ tests: onlyG10, goals: ['G1', 'G10'] })).reasons, ['G1 is cited by no test']);
});

test('tests-check passes only when every need and goal has a test and every test and expert case cites one', () => {
  const tests = GOOD();
  tests[2] = [t('reads the field', 'N1, G2')];
  tests[3] = [t('answers', 'N2, N10, G3')];
  const r = testsCheck(checkPlan({ tests, goals: ['G1', 'G2', 'G3'], expert: { 1: [{ title: 'case A', proves: 'G3', risk: 'a wrong value' }] } }));
  const { status, ...line } = r;
  assert.strictEqual(status, 0);
  assert.deepStrictEqual(line, { ok: true, counts: { 1: 1, 2: 1, 3: 1, v1: 1, v2: 1 }, reasons: [] });
});

test('the drafter and the merger are not told to write expert cases under a subheading: code places them', async () => {
  const r = await phase({ cards: CARDS }, { gaps: true });
  for (const label of ['draft', 'merge']) {
    assert.ok(r.prompt(label), `${label} ran`);
    assert.doesNotMatch(r.prompt(label), /subheading named "Expert cases"/, label);
  }
});
