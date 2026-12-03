'use strict';

// The context pack of a card: a list of the files to read, each with its reason. It estimates its size, lists a
// cited document as a pointer unless the card names it, never pastes a large file, and ends with what not to load.
// The pack is built by lib/pack.js through `pack` in autopilot.js; these tests drive the real command in a
// scratch git repo, and the run (phases/run.js) against a stub agent.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { loadWorkflow } = require('../security-expert/lib/run-workflow.js');

const REPO = path.join(__dirname, '..', '..');
const PLUGIN = path.join(REPO, '.cursor-plugin', 'ultimate-workflow');
const CLI = path.join(PLUGIN, 'experts', 'experts.js');
const RUN = path.join(PLUGIN, 'phases', 'run.js');
const expertsLib = require(path.join(PLUGIN, 'experts', 'experts.js'));

const made = [];
process.on('exit', () => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});
const tmp = () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uw-pack-')));
  made.push(dir);
  return dir;
};
const git = (cwd, ...a) => {
  const r = spawnSync('git', a, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
const env = { ...process.env, ULTIMATE_WORKFLOW_GATES: '' };
delete env.NODE_TEST_CONTEXT;
const cli = (cwd, ...a) => spawnSync(process.execPath, [CLI, ...a], { cwd, encoding: 'utf8', env });
const json = (r) => {
  const line = r.stdout.trim().split(/\r?\n/).pop();
  try {
    return JSON.parse(line);
  } catch {
    throw new Error(`not one JSON line: ${r.stdout} ${r.stderr}`);
  }
};
const write = (dir, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};
const read = (dir, rel) => fs.readFileSync(path.join(dir, rel), 'utf8');

// ---- a scratch project --------------------------------------------------------------------------

const CARD_SECTIONS = `
### Card 1

Reads \`docs/design.md\` before it starts.

### Card 2

Nothing but the parser.
`;

const planText = ({ front = '', cardSections = true, goal = 'See `docs/design.md`.' } = {}) =>
  `---
phase: build
plan_confirmed: true
tests_confirmed: true
test_command: node --test
experts: []
${front}---

# PLAN: calc

## Goal

${goal}

## Decisions

- integers only

## Cards

- 1: adder
  paths: src/add.js, src/more.js
- 2: parser
  paths: src/parse.js
  depends: 1
- 3: shell
  paths: docs/design.md
${cardSections ? CARD_SECTIONS : ''}
## Tests

### 1: adder

- add(1, 2) is 3

### 2: parser

- parse("1+2") is 3

### 3: shell

- the shell runs

## Notes

nothing
`;

const topical = (name, header) => `---\ndescription: ${name}.\nread_when:\n${header}\n---\n\n# ${name}\n\n${'x'.repeat(4000 - 12 - name.length)}\n`;
const TOPICALS = {
  // Names are chosen so that alphabetical order (a2, m1, zk) is not the drop order (zk, m1, a2), and
  // so that dropping keyword-only first with ties alphabetical (zk, a2, m1) is not either.
  'memory/zk.md': topical('zk', '  keywords:\n    - adder'),
  'memory/m1.md': topical('m1', '  paths:\n    - src/add.js'),
  'memory/a2.md': topical('a2', '  paths:\n    - src/**'),
};

function project({ plan = planText(), design = '# Design\n\nbody\n', topicals = false, agents = '# Agent conventions\n' } = {}) {
  const dir = tmp();
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@localhost');
  git(dir, 'config', 'user.name', 't');
  git(dir, 'config', 'core.autocrlf', 'false');
  write(dir, '.gitignore', '.ultimate-workflow/\n');
  write(dir, 'src/add.js', 'module.exports = 1;\n');
  write(dir, 'docs/design.md', design);
  write(dir, 'AGENTS.md', agents);
  write(dir, 'CLAUDE.md', '@AGENTS.md\n');
  write(dir, 'PLAN-calc.md', /tests_confirmed: true/.test(plan) ? expertsLib.setFrontLine(plan, 'confirmed_hash', expertsLib.confirmHash(plan)) : plan);
  if (topicals) {
    write(dir, 'memory.md', '# Memory\n');
    for (const [f, text] of Object.entries(TOPICALS)) write(dir, f, text);
  }
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
  return dir;
}

const pack = (dir, card) => {
  const r = json(cli(dir, 'pack', '--plan', 'PLAN-calc.md', '--card', card, '--feature', 'calc'));
  assert.equal(r.ok, true, JSON.stringify(r));
  return { r, text: read(dir, r.contextFile) };
};
const entry = (text, start) => text.split('\n').find((l) => l.startsWith(`- ${start}`));
const BIG = `# Design\n\n${'y'.repeat(40000)}\n`; // 10,000 tokens
const POINTER = /cited by the plan, read only if your work touches it/;

// ---- size ---------------------------------------------------------------------------------------

test('the size counts characters divided by 4 over the listed line ranges only', () => {
  const dir = project({ plan: planText({ cardSections: false }) });
  const { r, text } = pack(dir, '1');
  const plan = read(dir, 'PLAN-calc.md').split('\n');
  let chars = 0;
  for (const m of text.matchAll(/^- PLAN-calc\.md lines (\d+)-(\d+)/gm)) chars += plan.slice(Number(m[1]) - 1, Number(m[2])).join('\n').length;
  chars += read(dir, 'docs/design.md').length;
  // A newline or rounding convention may move each entry by a token; a whole-file count could not.
  assert.ok(Math.abs(r.tokens - chars / 4) <= 8, `tokens ${r.tokens}, listed ranges and documents hold ${chars / 4}`);
  assert.ok(r.tokens < read(dir, 'PLAN-calc.md').length / 4 + read(dir, 'docs/design.md').length / 4, 'the part of the plan outside the ranges is not counted');
  assert.doesNotMatch(text, /Pack size|budget/i, 'the pack body states no size and no budget');
  assert.equal('budget' in r || 'overBudget' in r || 'dropped' in r, false, JSON.stringify(r));
});

test('a card\'s own section lies inside the Cards range: no plan line is listed twice, so none is counted twice', () => {
  const dir = project();
  const { text } = pack(dir, '1');
  const ranges = [...text.matchAll(/^- PLAN-calc\.md lines (\d+)-(\d+)/gm)].map((m) => [Number(m[1]), Number(m[2])]);
  const planLines = read(dir, 'PLAN-calc.md').split('\n');
  const own = planLines.findIndex((l) => l === '### Card 1') + 1;
  assert.ok(own > 0);
  const listing = ranges.filter(([a, b]) => a <= own && own <= b);
  assert.equal(listing.length, 1, `the line "### Card 1" is in ${listing.length} listed ranges: ${JSON.stringify(ranges)}`);
  for (const [i, [a, b]] of ranges.entries()) for (const [c, d] of ranges.slice(i + 1)) assert.ok(b < c || d < a, `ranges ${a}-${b} and ${c}-${d} overlap`);
});

test('every listed topical is kept, however many and however large', () => {
  const dir = project({ topicals: true });
  const { text } = pack(dir, '1');
  assert.doesNotMatch(text, /not loaded/);
  for (const f of Object.keys(TOPICALS)) assert.ok(entry(text, f), `${f} is listed`);
});

// ---- one entry per file, AGENTS.md and CLAUDE.md --------------------------------------------------

test('a file listed for two reasons appears once, with both reasons', () => {
  const dir = project({ plan: planText({ goal: 'See `AGENTS.md`.' }) });
  const { text } = pack(dir, '2');
  const lines = text.split('\n').filter((l) => l.startsWith('- AGENTS.md'));
  assert.equal(lines.length, 1, lines.join('\n'));
  assert.match(lines[0], /Agent conventions/, 'the reason it was cited');
  assert.match(lines[0], /project rules/, 'the reason it is the project rules');
});

test('AGENTS.md and CLAUDE.md are read only if not already in context, and their size is not counted', () => {
  const small = pack(project(), '2');
  const large = pack(project({ agents: `# Agent conventions\n\n${'z'.repeat(40000)}\n` }), '2');
  for (const f of ['AGENTS.md', 'CLAUDE.md']) assert.match(entry(large.text, f), /read only if not already in your context/, f);
  assert.equal(large.r.tokens, small.r.tokens, 'a 10,000 token AGENTS.md changes nothing');
});

// ---- cited documents: required or pointer ---------------------------------------------------------

test('a cited document is required for the card whose section names it and a pointer for the others', () => {
  const dir = project({ design: BIG });
  const named = pack(dir, '1');
  const other = pack(dir, '2');
  assert.doesNotMatch(entry(named.text, 'docs/design.md'), POINTER);
  assert.ok(named.r.tokens >= 10000, `required and counted: ${named.r.tokens}`);
  const pointer = entry(other.text, 'docs/design.md');
  assert.match(pointer, POINTER);
  assert.match(pointer, /Design/, 'the pointer carries the summary');
  assert.ok(other.r.tokens < 3000, `a pointer is not counted: ${other.r.tokens}`);
});

test('a cited document the card\'s paths name is required', () => {
  const dir = project({ design: BIG });
  const { r, text } = pack(dir, '3');
  assert.doesNotMatch(entry(text, 'docs/design.md'), POINTER);
  assert.ok(r.tokens >= 10000, `counted: ${r.tokens}`);
});

test('a plan with no per-card section: a cited document no card names is a pointer with the plan\'s line hint, one a card\'s paths name stays required', () => {
  const plan = planText({ cardSections: false, goal: 'See `docs/design.md` (~120-180).' });
  const dir = project({ plan, design: BIG });
  for (const card of ['1', '2']) {
    const { r, text } = pack(dir, card);
    const line = entry(text, 'docs/design.md');
    assert.match(line, POINTER, `card ${card}`);
    assert.match(line, /the plan points at ~120-180/, `card ${card}`);
    assert.ok(r.tokens < 3000, `card ${card}: ${r.tokens}`);
  }
  const named = pack(dir, '3');
  assert.doesNotMatch(entry(named.text, 'docs/design.md'), POINTER);
  assert.ok(named.r.tokens >= 10000, `required: ${named.r.tokens}`);
});

test('a plan with no per-card section: a card whose tests section names the document keeps it required', () => {
  const plan = planText({ cardSections: false }).replace('- add(1, 2) is 3', '- add(1, 2) is 3, as `docs/design.md` says');
  const dir = project({ plan, design: BIG });
  assert.doesNotMatch(entry(pack(dir, '1').text, 'docs/design.md'), POINTER);
  assert.match(entry(pack(dir, '2').text, 'docs/design.md'), POINTER);
});

// ---- a large file is not pasted ---------------------------------------------------------------------

test('a large required cited file is not pasted into the pack: its entry carries the plan\'s line hint and says to read that part', () => {
  const lines = Array.from({ length: 3000 }, (_, i) => `line ${i + 1} ${'w'.repeat(40)}`).join('\n');
  const design = `# Design\n\n${lines}\n`;
  assert.ok(design.length > 150000);
  const dir = project({ design, plan: planText({ goal: 'See `docs/design.md` (lines 2900-2950).' }) });
  const { text } = pack(dir, '3');
  assert.doesNotMatch(text, /line 1 w/, 'no part of the file is in the pack');
  assert.doesNotMatch(text, /line 3000 w/);
  assert.ok(text.length < 10000, `the pack text is ${text.length} chars`);
  const line = entry(text, 'docs/design.md');
  assert.doesNotMatch(line, POINTER, 'the card names it: required');
  assert.match(line, /\(the plan points at lines 2900-2950: read that part\)$/);
});

// ---- the do-not-load list ----------------------------------------------------------------------------

// ---- this plan, measured ---------------------------------------------------------------------------

test('on this plan no card but docs carries the workflow skill as required, and every other pack is under the 22,500 tokens measured before', () => {
  const feature = 'pack-budget-measure';
  const planFile = 'internal/plans/PLAN-memory-index.md';
  const names = ['index', 'links', 'match', 'budget', 'harvest', 'gate', 'docs'];
  const parsed = require(path.join(PLUGIN, 'experts', 'cards.js')).parseCards(fs.readFileSync(path.join(REPO, planFile), 'utf8')).map((c) => c.name);
  for (const name of names) assert.ok(parsed.includes(name), `${name} in ${parsed.join(',')}`);
  try {
    for (const name of names) {
      const r = json(cli(REPO, 'pack', '--plan', planFile, '--card', name, '--feature', feature));
      assert.equal(r.ok, true, `${name}: ${JSON.stringify(r)}`);
      assert.equal('budget' in r, false, `${name}: the result has no budget`);
      // The docs card names the workflow skill itself as a required file, and that file is live: it grows
      // when the skill grows (it did on 2026-11-14), so no old measure bounds it.
      if (name === 'docs') continue;
      assert.ok(r.tokens < 22500, `${name}: ${r.tokens}`);
      const skill = entry(read(REPO, r.contextFile), '.cursor-plugin/ultimate-workflow/skills/the-ultimate-workflow-guidelines/SKILL.md');
      assert.match(skill, POINTER, `${name}: the workflow skill is a pointer`);
    }
  } finally {
    fs.rmSync(path.join(REPO, '.ultimate-workflow', 'run', feature), { recursive: true, force: true });
  }
});

// ---- the run: one notice, and the report ---------------------------------------------------------------

const card = (name, extra = {}) => ({ name, title: `card ${name}`, paths: [`src/${name}/**`], depends: [], carried: [], experts: ['quality'], briefs: [], reviewSkills: {}, preflight: { ok: true, contextFile: `.ultimate-workflow/run/f/cards/${name}/context.md` }, ...extra });
const args = (cards) => ({ plan: 'PLAN-f.md', feature: 'f', cli: 'node "/p/experts/experts.js"', base: 'abc1234', verify: 'node "/p/hooks/verify.js" --plan "PLAN-f.md"', command: 'npm test', available: [{ name: 'quality', agent: 'uw-expert-quality', description: 'tests', stages: ['plan', 'tests', 'review'] }], expertsDir: '/p/experts', protocol: 'rules', cards, });
const steps = (...lines) => ({ outputs: lines.map((l) => ({ command: '', output: typeof l === 'string' ? l : JSON.stringify(l) })) });

// A healthy run of every role; each call is recorded.
function agent(calls) {
  return async (call) => {
    calls.push(call);
    const [who, role] = String(call.label).includes(':') ? call.label.split(':') : [call.label, ''];
    // The full run and its records in one step: a passing run.
    if (role === 'run' && /^full-suite/.test(who)) return steps(...String(call.prompt).split('\n').filter((l) => /^\d+\. /.test(l)).map((l) => (/full-record/.test(l) ? { ok: true, current: true, passed: true } : { ok: true })));
    // One answer for each command of the step: the guard's count, then ok for the rest (card-status, test-snapshot, a targeted run).
    if (role === 'tests-before') return steps(...String(call.prompt).split('\n').filter((l) => /^\d+\. (?!Write the file)(?!.*--notes-file)/.test(l)).map((l) => (/test-guard/.test(l) ? { ok: true, files: 1 } : { ok: true })));
    if (role === 'tests-kept') return steps({ ok: true, kept: true, problems: [], changed: [], before: {} });
    if (role === 'write-tests') return { filesWritten: [`test/${who}.test.js`], testsFailAsExpected: true, summary: 'red' };
    if (/^attempt-/.test(role)) return { green: true, fullSuiteGreen: true, filesChanged: [`src/${who}/x.js`], summary: 'done' };
    // PLAN-needs-driven-flow.md, card 4: every loop command is a step `<card>:loop-<round>` or `<card>:note-<round>`; the run has no scope step.
    if (/^loop-\d+$/.test(role)) return steps({ ok: true, outcome: /--status red/.test(call.prompt) ? 'continue' : 'resolved', round: Number(role.slice(5)), rounds: Number(role.slice(5)) });
    if (/^note-\d+$/.test(role)) return steps({ ok: true, file: '.ultimate-workflow/run/f/agent-decisions.json' });
    if (role === 'prepare') return steps({ ok: true });
    if (role === 'record' && who !== 'settle') return steps({ stage: 'review', recorded: [], findings: 0, open: [] });
    if (role === 'recheck') return { experts: [] };
    if (role === 'commit') return steps({ ok: true, card: who, commit: `c-${who}`, files: 1, handoff: 'h', missingClaims: [] });
    if (role === 'decisions') return steps({ ok: true, card: who, major: [], minor: [] });
    if (role === 'journal' || role === 'carry') return steps({ ok: true });
    if (who === 'settle') return steps({ ok: true, head: 'head1', reviewedHead: '', harvestBranch: '' });
    if (who === 'review') return { lensVerdict: 'ok', findings: [] };
    if (call.label === 'harvest') return { proposals: [], discarded: [] };
    if (role === 'branch') return steps({ ok: true, branch: 'uw/harvest/f', commits: [] });
    if (/ notify /.test(call.prompt)) return steps({ ok: true, desktop: 'sent' });
    throw new Error(`unexpected agent ${call.label}`);
  };
}
const run = (a, respond) => loadWorkflow(RUN)(a, respond);

test('each card entry of the run carries its pack size, and nothing of a budget', async () => {
  const calls = [];
  const fine = { ok: true, contextFile: '.ultimate-workflow/run/f/cards/1/context.md', tokens: 16000 };
  const { result } = await run(args([card('1', { preflight: fine }), card('2')]), agent(calls));
  const by = Object.fromEntries(result.cards.map((c) => [c.card, c]));
  assert.equal(by['1'].status, 'committed', 'no park for the size');
  assert.equal(by['2'].status, 'committed');
  assert.deepStrictEqual(by['1'].pack, { tokens: 16000 });
  assert.equal(calls.filter((c) => /--kind over-budget/.test(c.prompt)).length, 0);
});
