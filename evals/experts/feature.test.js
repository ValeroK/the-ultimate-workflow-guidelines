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

// 4.1.1: related tests while working, the full suite at the end of a build and before a commit.
