'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const P = '.cursor-plugin/ultimate-workflow/';

// 4.1.0: one command runs the workflow at a chosen tier, and the gates are on by default.
// These pin what the command promises and that no doc still tells the user the gates are opt-in.

const FEATURE = read(P + 'commands/feature.md');

test('the feature command names the three tiers and runs the phases through their own files', () => {
  for (const tier of ['Skip', 'Light', 'Full']) assert.match(FEATURE, new RegExp(`\\*\\*${tier}\\*\\*`));
  for (const phase of ['plan', 'tests', 'build', 'review', 'experts', 'harvest']) {
    assert.match(FEATURE, new RegExp('`' + phase + '\\.md`'), phase);
  }
  assert.match(FEATURE, /\$\{CLAUDE_PLUGIN_ROOT\}\/commands\//);
});

test('the feature command keeps the plan of larger work as a stop and never runs a script itself', () => {
  // Rule 1: only the full flow lists the confirmation of the plan as a stop.
  assert.equal((FEATURE.match(/Stop for the user's confirmation of the plan/g) || []).length, 1);
  // Rule 4: the tests are confirmed by code.
  assert.doesNotMatch(FEATURE, /Stop for the user's confirmation of the Tests section/);
  assert.match(FEATURE, /tests confirmed by code/);
  assert.match(FEATURE, /never yours/);
  assert.doesNotMatch(FEATURE, /script --phase/);
});

test('a PRD runs the bootstrap, then one full flow per roadmap milestone', () => {
  assert.match(FEATURE, /project-bootstrap-guidelines/);
  assert.match(FEATURE, /once per roadmap milestone/);
  assert.match(FEATURE, /never one plan for the whole PRD/);
});

test('a finished milestone is marked done, so the next session picks the next one', () => {
  assert.match(FEATURE, /mark it done in `ROADMAP\.md`/);
  assert.match(FEATURE, /`progress\.md`/);
});

test('HOW-TO-USE.md covers both flows and lists every command that ships', () => {
  const guide = read('HOW-TO-USE.md');
  assert.match(guide, /^## Flow A: a new project \(greenfield\)$/m);
  assert.match(guide, /^## Flow B: a feature in an existing project$/m);
  assert.match(guide, /\/ultimate-workflow:feature continue the roadmap/);
  const shipped = fs.readdirSync(path.join(ROOT, P, 'commands')).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3));
  for (const name of shipped) {
    const cmd = name === 'handoff' ? '/handoff' : `/ultimate-workflow:${name}`;
    assert.ok(guide.includes('`' + cmd + '`'), cmd);
  }
  assert.match(read('README.md'), /\[HOW-TO-USE\.md\]\(HOW-TO-USE\.md\)/);
});

test('the workflow docs point at the feature command and the tiers', () => {
  for (const rel of [P + 'skills/the-ultimate-workflow-guidelines/SKILL.md', P + 'rules/the-ultimate-workflow-guidelines.mdc', 'AGENTS.md', 'README.md']) {
    const doc = read(rel);
    assert.match(doc, /\/ultimate-workflow:feature/, rel);
    assert.match(doc, /\*\*Light\*\*/, rel);
  }
});

test('no doc still says the gates are opt-in or off by default', () => {
  const docs = ['README.md', 'AGENTS.md', 'docs/gates.md', 'docs/index.html', 'docs/adding-an-expert.md',
    P + 'skills/the-ultimate-workflow-guidelines/SKILL.md', P + 'memory/hooks-and-gates.md',
    '.claude-plugin/marketplace.json', '.cursor-plugin/marketplace.json',
    P + '.claude-plugin/plugin.json', P + '.cursor-plugin/plugin.json'];
  for (const rel of docs) {
    const doc = read(rel);
    assert.doesNotMatch(doc, /opt-in (lifecycle )?gates|gates?[^.\n]{0,40}\boff by default|GATES=on\b|off unless you turn the gates on|\bare \*\*opt-in\*\*/i, rel);
  }
  assert.match(read('docs/gates.md'), /\*\*on by default\*\*/);
});

// 4.1.1: related tests while working, the full suite at the end of a build and before a commit.
test('T26 the docs say related tests while working and a full run before a commit (G7)', () => {
  const gatesDoc = read('docs/gates.md');
  // 5.3.0 (rule 28): the full run warns by hand and is required for a commit of the run.
  assert.match(gatesDoc, /^\| G7 \| Tests: \*\*warns\*\* when no passing full run covers these changes[^\n]*\| \*\*Refuses\.\*\*/m);
  assert.match(gatesDoc, /related tests/); // 5.0.0: the G3 row is gone; the related-tests table is in "Which tests run when"
  assert.match(gatesDoc, /^### Which tests run when/m);
  assert.match(read(P + 'skills/the-ultimate-workflow-guidelines/SKILL.md'), /verify\.js --full/);
  assert.match(read(P + 'rules/the-ultimate-workflow-guidelines.mdc'), /only the tests related to the changed files; the full suite once/);
  assert.match(read('HOW-TO-USE.md'), /test_related_command/);
  assert.match(read(P + 'skills/the-ultimate-workflow-guidelines/references/plan-template.md'), /test_related_command/);
});
