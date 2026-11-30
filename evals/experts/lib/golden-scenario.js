'use strict';

// One run that makes every kind of entry of the report: a note of each sort, a flag, a minor and a major decision, a commit,
// a parked card, a blocked card, a fix, a harvest, and the notices of the run. `run-same-output.test.js` compares its
// report with a committed file; the same scenario ran on the tree before batch 1 to check that file by hand.
// It takes the harness as an argument so that the old tree can run it too. It uses nothing that only the new tree has.

const BASE_TEST = "const test = require('node:test');\ntest('base', () => {});\n";
const testOf = (name, value) => `const test = require('node:test');\nconst assert = require('node:assert');\ntest('${name} is ${value}', () => assert.strictEqual(require('../src/${name}.js'), ${value}));\n`;
const source = (value) => `module.exports = ${value};\n`;
const FRONT = { test_command: 'node --test', test_related_command: 'node --test {tests}', pack_budget: 10 };
const NAMES = ['a', 'b', 'c', 'd', 'e', 'f'];
const FILES = { 'test/base.test.js': BASE_TEST, ...Object.fromEntries(NAMES.map((n) => [`src/${n}.js`, source(1)])) };
const work = (name) => ({ tests: { [`test/${name}.test.js`]: testOf(name, 2) }, code: { [`src/${name}.js`]: source(2) } });
const card = (name, depends = []) => ({ name, depends, paths: [`src/${name}.js`, `test/${name}.test.js`] });
const finding = { file: 'src/b.js', line: 1, what: 'MARK-FINDING a fault', howItFails: 'it gives the wrong value', confidence: 'high', severity: 'high' };
const PROPOSAL = { destination: 'gotcha', path: 'AGENTS.md', text: '- Beware: src files export one number.', source: 'card a', rationale: 'seen twice' };
const UNPROVEN = ['test/a.test.js::a is 1', 'test/a.test.js::a again'];
const DISPUTE = 'test/a.test.js::a again: MARK-DISPUTE the plan says one, the test says two';

/** One run of the scenario: report.md, the notices, the log of the agent's decisions and the runner count. */
async function runOf(h, { cards, plan, models }) {
  const world = h.createWorld({ files: FILES, plan: h.planText({ front: FRONT, cards: plan }) });
  const done = await world.run(world.start(), h.standardModels({ cards, ...models }));
  world.main.write('.ultimate-workflow/run/output.json', JSON.stringify({ result: done.result }));
  const finished = world.cli(['run-finish', '--output', '.ultimate-workflow/run/output.json', '--plan', world.planFile]);
  if (!finished.json || finished.json.ok !== true) throw new Error(`run-finish: ${finished.stdout}${finished.stderr}`);
  const read = (file) => (world.main.exists(file) ? world.main.read(file) : '');
  return { report: world.main.read(finished.json.report), summary: done.result.summary, notices: read('.ultimate-workflow/run/f/notifications.jsonl').split('\n').filter(Boolean), log: read('.ultimate-workflow/run/f/agent-decisions.json'), root: world.root, runners: done.calls.filter((c) => c.schema && Array.isArray(c.schema.required) && c.schema.required[0] === 'outputs').length };
}

/**
 * Two runs. The first holds a card back (parked, blocked, needs a decision) and has every sort of note. The second reviews,
 * fixes a finding, runs the full suite and harvests. `parts` is what each run gave, in order.
 */
async function scenario(h) {
  const held = await runOf(h, {
    plan: [card('a'), card('b'), card('c'), card('d', ['c']), card('e')],
    cards: {
      // Passes before any code: two flags of a test not proven, a minor decision and a dispute of the code round.
      a: {
        code: (agent) => {
          agent.world.main.write('.ultimate-workflow/run/f/cards/a/dispute-1-1.txt', DISPUTE);
          return agent.edit({ 'src/a.js': `${source(1)}// kept\n` });
        },
        tests: { 'test/a.test.js': testOf('a', 1) },
        answer: { decisions: [{ what: 'MARK-MINOR names a helper', why: 'the plan is silent', major: false }], testDisputes: [{ test: 'test/a.test.js::a again', why: 'MARK-DISPUTE the plan says one, the test says two' }] },
      },
      b: work('b'),
      c: work('c'),
      e: { ...work('e'), answer: { decisions: [{ what: 'MARK-MAJOR adds a cache layer', why: 'speed', major: true }] } },
    },
    models: {
      override: (agent) => {
        if (agent.label === 'a:write-tests') {
          const written = agent.edit({ 'test/a.test.js': testOf('a', 1) });
          return { filesWritten: written, testsFailAsExpected: false, unexpectedlyPassing: UNPROVEN, testCommand: 'node --test', targetedCommand: 'node --test test/a.test.js', summary: 'they pass' };
        }
        if (agent.label === 'a:repair-tests') {
          UNPROVEN.forEach((t, i) => agent.world.main.write(`.ultimate-workflow/run/f/cards/a/unproven-${i + 1}.txt`, `${t}: ${t} checks what exists already`));
          return { filesWritten: [], testsFailAsExpected: false, unexpectedlyPassing: UNPROVEN, passingReasons: UNPROVEN.map((t) => ({ test: t, why: `${t} checks what exists already` })), summary: 'nothing to repair' };
        }
        return agent.label === 'c:attempt-1' ? null : undefined;
      },
    },
  });
  const reviewed = await runOf(h, {
    plan: [card('a'), card('b')],
    cards: { a: work('a'), b: work('b') },
    models: {
      findings: { correctness: [finding] },
      fix: (agent) => agent.edit({ 'src/b.js': `// fixed\n${source(2)}` }),
      override: (agent) => (agent.label === 'harvest' ? { proposals: [PROPOSAL], discarded: [] } : undefined),
    },
  });
  return [held, reviewed];
}

/** What differs between two runs of the same scenario is the hashes, the times, the folder and the token numbers. */
function normalise(text, root) {
  return String(text)
    .split(root).join('<root>')
    .replace(/[^"\s`]*\/\.cursor-plugin\/ultimate-workflow\//g, '<plugin>/')
    .replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z?/g, '<time>')
    .replace(/\b[0-9a-f]{7,40}\b/g, '<hash>')
    .replace(/\b\d[\d,]* tokens\b/g, '<n> tokens')
    .replace(/\b(about )\d+ tokens/g, '$1<n> tokens');
}

/**
 * The text that is compared: for each run, its report and its notices (kind, card, reason, action; the order of sending and
 * the time are not part of it). It holds the notes, flags, decisions, commits and notices.
 */
function render(parts) {
  return parts.map((r, i) => {
    const notices = r.notices.map((l) => JSON.parse(l)).map((n) => normalise(`${n.kind} | ${n.card} | ${n.reason} | ${n.action}`, r.root)).sort();
    return `# run ${i + 1}\n\n${normalise(r.report, r.root)}\n\n## notices of run ${i + 1}\n\n${notices.map((n) => `- ${n}`).join('\n')}\n`;
  }).join('\n');
}

module.exports = { scenario, normalise, render };
