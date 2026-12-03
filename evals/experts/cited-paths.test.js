'use strict';

// A real plan cited `commands/feature.md` for `.cursor-plugin/ultimate-workflow/commands/feature.md`. The run's preflight
// parks every card for a cited document it cannot find, and the check first ran when the tests were confirmed, so the
// fix touched goals the user had already confirmed. `present` now names such paths when the plan is written for the
// plan dialog (`missingCited`), and plan.md has the plan repaired before the user sees it.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./lib/run-harness.js');

const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const autopilot = require(path.join(PLUGIN, 'experts', 'autopilot.js'));

const PLAN = `---
phase: plan
plan_confirmed: false
tests_confirmed: false
test_command: node --test
---

# Plan: cited

## Goal

- G1. \`commands/feature.md\` routes the work; \`plugin/commands/feature.md\` is the real file.
- G2. The card writes \`docs/new-guide.md\`, following \`docs/style.md\`, which is there.

## Cards

- a: the change
  paths: plugin/commands/feature.md, docs/new-guide.md
`;

function world() {
  const w = h.createWorld({ files: { 'plugin/commands/feature.md': '# feature\n', 'docs/style.md': '# style\n' } });
  return w;
}

test('present names a cited document that does not exist and that no card writes', () => {
  const w = world();
  fs.writeFileSync(path.join(w.main.dir, 'draft.md'), PLAN);
  const ok = w.cli(['present', '--from', 'draft.md', '--out', '.ultimate-workflow/run/plan.draft.md']);
  assert.strictEqual(ok.status, 0, ok.stdout + ok.stderr);
  assert.deepStrictEqual(ok.json.missingCited, ['commands/feature.md']);
});

test('a plan whose cited documents all resolve gets no missingCited, and the run reads the same list', () => {
  const w = world();
  const fixed = PLAN.replace('`commands/feature.md` routes', '`plugin/commands/feature.md` routes');
  fs.writeFileSync(path.join(w.main.dir, 'draft.md'), fixed);
  const ok = w.cli(['present', '--from', 'draft.md', '--out', '.ultimate-workflow/run/plan.draft.md']);
  assert.strictEqual(ok.status, 0, ok.stdout + ok.stderr);
  assert.strictEqual(ok.json.missingCited, undefined);
  assert.deepStrictEqual(autopilot.unresolvedCitations(w.main.dir, PLAN), ['commands/feature.md']);
  assert.deepStrictEqual(autopilot.unresolvedCitations(w.main.dir, fixed), []);
});

test('plan.md has missingCited repaired before the user sees the plan, and the plan prompt asks for root paths', () => {
  const plan = fs.readFileSync(path.join(PLUGIN, 'commands', 'plan.md'), 'utf8');
  const at = plan.indexOf('missingCited');
  assert.ok(at > 0 && at < plan.indexOf('ExitPlanMode'), 'the repair comes before the plan dialog');
  assert.match(fs.readFileSync(path.join(PLUGIN, 'phases', 'plan.js'), 'utf8'), /Write every file path in the plan's text as a path from the project root/);
});

test('the tests prompt says a card changes an existing test outside its paths, with a plan line and no question', () => {
  // Run 4: the tests agent took card paths as a limit and raised a question to add five test files to a card.
  const text = fs.readFileSync(path.join(PLUGIN, 'phases', 'tests.js'), 'utf8');
  assert.match(text, /A card's paths guide its build and do not limit it/);
  assert.match(text, /Do not raise a question or add paths for that/);
});
