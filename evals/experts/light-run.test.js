'use strict';

// PLAN-light-runs-with-cards-and-real-run.md, card v1: a tier light plan with cards starts the run only through
// run-start (its refusals stay), and the tier text agrees across feature.md, README.md, AGENTS.md, SKILL.md and the rule.
//
// What is real: run-start runs as a process in a temporary repository (lib/run-harness.js), and the docs are the files
// of the plugin. That run-start accepts a confirmed tier light plan is pinned by holds-plan.test.js (rule 1) and
// holds-hand-e2e.test.js, so it is not proven again here.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./lib/run-harness.js');

const said = (r) => `${r.stdout}${r.stderr}`;
const ROOT = path.join(__dirname, '..', '..');
const readPlugin = (rel) => fs.readFileSync(path.join(h.PLUGIN, rel), 'utf8');
const readRoot = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const MARK_SETUP = "require('fs').writeFileSync('SETUP-RAN', 'x');\n";
const BASE_TEST = "const test = require('node:test');\ntest('base', () => {});\n";

const LIGHT_PLAN = `---
phase: plan
plan_confirmed: false
tests_confirmed: false
experts: []
tier: light
test_command: node --test
test_related_command: node --test {tests}
setup: node mark.js
---

# Plan: f

## Goal

- G1. The value is two.

## Needs

- N1: the user reads two
  tasks: a
  verify: v

## Situation

change: the value changes

## Cards

- a: the value
  paths: src/a.js, test/a.test.js
- v: the proof
  paths: test/v.test.js
  depends: a

## Tests

### a: the value

- a gives two
  proves: N1
- the goal holds
  proves: G1

### v: the proof

- two end to end
  proves: N1
`;

test('light-run: run-start on a tier light plan with cards and an unconfirmed setup is refused with needs confirmation and missing setup, and changes nothing', () => {
  const world = h.createWorld({ files: { 'src/a.js': 'module.exports = 1;\n', 'test/base.test.js': BASE_TEST, 'mark.js': MARK_SETUP } });
  world.main.write(world.planFile, LIGHT_PLAN);
  world.main.commit('the plan');
  // Code confirms the tests, and that never confirms a command.
  world.main.write('.ultimate-workflow/run/tests.result.json', JSON.stringify({ result: { ok: true, decisionGaps: [], askUser: false } }));
  const c = world.cli(['code-confirm', '--plan', world.planFile, '--result', '.ultimate-workflow/run/tests.result.json']);
  assert.ok(c.status === 0 && c.json && c.json.ok === true, said(c));
  world.main.commit('tests confirmed by code');

  const head = world.main.head();
  const status = world.main.status().join('\n');
  const branches = world.main.git('branch', '--list', 'uw/*');
  const plan = world.main.read(world.planFile);
  const r = world.start({ refused: true });
  assert.ok(r.answer && r.answer.ok === false, said(r));
  assert.strictEqual(r.answer.needs, 'confirmation', r.line);
  assert.strictEqual(r.answer.missing, 'setup', r.line);
  assert.strictEqual(world.main.head(), head, 'nothing is committed');
  assert.strictEqual(world.main.status().join('\n'), status, 'the tree is as it was');
  assert.strictEqual(world.main.git('branch', '--list', 'uw/*'), branches, 'no run branch is made');
  assert.strictEqual(world.main.read(world.planFile), plan, 'the plan is as it was');
  assert.strictEqual(world.main.exists('SETUP-RAN'), false, 'the setup command did not run');
});

/** The lines of `text` from the first one that starts with `start` to the next blank line. */
function paragraphOf(text, start) {
  const lines = text.split('\n');
  const from = lines.findIndex((l) => l.startsWith(start));
  assert.ok(from >= 0, `no line starts with ${start}`);
  const out = [];
  for (let i = from; i < lines.length && lines[i].trim() !== ''; i++) out.push(lines[i]);
  return out.join('\n');
}
const tierRow = (text, name) => {
  const row = text.split('\n').find((l) => l.startsWith(`| **${name}**`));
  assert.ok(row, `no ${name} row`);
  return row;
};
const whenOf = (row) => row.split('|')[2];

const feature = () => readPlugin('commands/feature.md');
const skill = () => readPlugin('skills/the-ultimate-workflow-guidelines/SKILL.md');
const rule = () => readPlugin('rules/the-ultimate-workflow-guidelines.mdc');
const readme = () => readRoot('README.md');
const agents = () => readRoot('AGENTS.md');

const names = (text) => /cards/i.test(text) && /unattended/i.test(text) && /Claude Code/.test(text);

test('light-run: each description of the Light tier names a plan with cards going to the unattended run and limits it to Claude Code', () => {
  const f = feature();
  const lightList = f.slice(f.indexOf('\n**Light**\n'), f.indexOf('\n## 3.'));
  const places = {
    'feature.md Light row': tierRow(f, 'Light'),
    'README.md Light row': tierRow(readme(), 'Light'),
    'README.md Full-tier paragraph': paragraphOf(readme(), 'For the Full tier'),
    'AGENTS.md Light line': paragraphOf(agents(), '- **Light**'),
    'SKILL.md Light row': tierRow(skill(), 'Light'),
    'rule Light line': paragraphOf(rule(), '- **Light**'),
  };
  for (const [where, text] of Object.entries(places)) {
    if (where === 'feature.md Light row') {
      // The command file limits the run to hosts with the Workflow tool, in its Light list below.
      assert.match(text, /cards/i, where);
      assert.match(text, /unattended/i, where);
    } else {
      assert.ok(names(text), `${where} does not name cards, the unattended run and Claude Code:\n${text}`);
    }
  }
  assert.ok(lightList.includes('## Cards'), 'the Light list of feature.md names the ## Cards section');
  assert.match(lightList, /Workflow tool/);
  assert.match(lightList, /phases\/run\.md/);
});

test('light-run: the Full row of each tier table keeps security and infrastructure and no longer says split into cards', () => {
  const tables = {
    'feature.md': feature(),
    'README.md': readme(),
    'SKILL.md': skill(),
  };
  for (const [where, text] of Object.entries(tables)) {
    const when = whenOf(tierRow(text, 'Full'));
    assert.match(when, /security/, `${where}: ${when}`);
    assert.match(when, /infrastructure/, `${where}: ${when}`);
    assert.doesNotMatch(when, /cards/i, `${where}: ${when}`);
  }
  // The rule has a list, not a table: its Full line must not give cards as a reason for Full either.
  assert.doesNotMatch(paragraphOf(rule(), '- **Full**'), /split into cards/i);
  assert.match(feature(), /Never write `tier: light` on a plan to get past a confirmation/);
});
