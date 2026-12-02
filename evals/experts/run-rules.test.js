'use strict';

// PLAN-run-fixes.md, card gate-card (criterion 3), test 19: the pure side.
//   19: lib/run-rules.js and lib/claims.js do not load experts/ at the top level, so experts.js can
//       require run-rules.js without a load cycle (a cycle hands back a half-built exports object).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const expertsLib = require(path.join(PLUGIN, 'experts', 'experts.js'));

const made = [];
process.on('exit', () => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});
const git = (cwd, ...a) => {
  const r = spawnSync('git', a, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
const write = (dir, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};

const PLAN = `---
phase: build
plan_confirmed: true
tests_confirmed: true
---

# PLAN: gate

## Cards

- A: first
  paths: src/a/**, src/shared/s.js
`;

function repo(plan) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uw-rules-')));
  made.push(dir);
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@localhost');
  git(dir, 'config', 'user.name', 't');
  git(dir, 'config', 'core.autocrlf', 'false');
  write(dir, '.gitignore', '.ultimate-workflow/\n');
  for (const f of ['src/a/a.js', 'src/b/b.js', 'src/c/c.js', 'src/shared/s.js', 'src/z/z.js']) write(dir, f, 'module.exports = 0;\n');
  write(dir, 'PLAN-gate.md', plan);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
  return dir;
}
const change = (dir, ...files) => files.forEach((f) => write(dir, f, `module.exports = '${f}';\n`));

// --- 19 -----------------------------------------------------------------------------------------

test('19b: run-rules.js loaded first, then experts.js: commitEvidence still gives the full answer, not a partial export', () => {
  const dir = repo(PLAN);
  change(dir, 'src/shared/s.js');
  // Outside the repository: inside it, the script would be one more changed file that no card covers.
  const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uw-rules-child-')));
  made.push(outside);
  const script = path.join(outside, 'child.js');
  write(outside, 'child.js', [
    "'use strict';",
    'const [plugin, cwd, plan] = process.argv.slice(2);',
    "const path = require('node:path');",
    "require(path.join(plugin, 'lib', 'run-rules.js'));",
    "const experts = require(path.join(plugin, 'experts', 'experts.js'));",
    'const ev = experts.commitEvidence(cwd, plan, plugin);',
    'process.stdout.write(JSON.stringify(ev.required));',
    '',
  ].join('\n'));
  const r = spawnSync(process.execPath, [script, PLUGIN, dir, path.join(dir, 'PLAN-gate.md')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepStrictEqual(JSON.parse(r.stdout), ['developer', 'softarch']);
});

// --- card-add (PLAN-run-fixes.md, card card-add, tests 27 and 28) --------------------------------

// 28: inside ## Cards the hash drops fixup, fixup-2, findings-12 and nothing that merely looks like them.
test('28: confirmHash drops the run-added names with a number, and only those, and only inside ## Cards', () => {
  const plan = ({ cards = '', notes = '' } = {}) => `---
phase: build
plan_confirmed: true
tests_confirmed: true
experts: [quality]
---

# PLAN: names

## Cards

- A: first
  paths: src/a/**
${cards}
## Notes

- note: kept
${notes}`;
  const bullet = (n) => `- ${n}: x\n  paths: src/a/**\n`;
  const base = expertsLib.confirmHash(plan());
  for (const n of ['fixup', 'fixup-2', 'findings-12']) assert.equal(expertsLib.confirmHash(plan({ cards: bullet(n) })), base, `${n} is dropped`);
  for (const n of ['fixups', 'fixup-x', 'myfixup']) assert.notEqual(expertsLib.confirmHash(plan({ cards: bullet(n) })), base, `${n} is kept`);
  assert.notEqual(expertsLib.confirmHash(plan({ notes: bullet('fixup') })), base, 'a fixup bullet outside ## Cards is kept');
});

// --- reasons (PLAN-run-fixes.md, card reasons, tests 57 and 60): the pure side --------------------

const reasonRules = require(path.join(PLUGIN, 'lib', 'run-rules.js'));
const TAIL = 'whole text: .ultimate-workflow/run/f/cards/A/parked.md';
const loneSurrogate = (s) => /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);

test('reasons 57: a plan line keeps the reason up to the last word end under the cap and names parked.md', () => {
  const keep = reasonRules.REASON_KEEP;
  assert.equal(keep, 240);
  // (a) the cap falls inside a word: cut at the last space before it
  const words = Array.from({ length: 900 }, (_, i) => `word${i}`).join(' ');
  assert.notEqual(words[keep], ' ');
  assert.notEqual(words[keep - 1], ' ');
  const a = reasonRules.shortReason(words, TAIL);
  const kept = words.slice(0, words.lastIndexOf(' ', keep)).trim();
  assert.ok(a.startsWith(`${kept} `), a);
  assert.ok(!a.startsWith(`${kept} word`), 'nothing of the next word is kept');
  assert.ok(a.endsWith(`(${TAIL})`), a);
  assert.ok(a.length <= keep + TAIL.length + 10, `at most the cap: ${a.length}`);
  // (b) no whitespace at all: a hard cut at the cap, never an empty line and never an endless search
  const solid = 'x'.repeat(600);
  const b = reasonRules.shortReason(solid, TAIL);
  assert.ok(b.startsWith('x'.repeat(keep)), b.slice(0, 20));
  assert.ok(!b.startsWith('x'.repeat(keep + 1)), 'cut at the cap, not one short of the end');
  assert.ok(b.endsWith(`(${TAIL})`), b);
  // (c) a short reason is kept whole, followed by the path
  const short = 'not green: the sum is wrong in src/a/a.js, twice over';
  assert.equal(reasonRules.shortReason(short, TAIL), `${short} (${TAIL})`);
});

test('reasons 57 (expert case): a cut never splits a surrogate pair and never returns an empty prefix', () => {
  const keep = reasonRules.REASON_KEEP;
  const face = String.fromCodePoint(0x1f600);
  const atCap = `${'a'.repeat(keep - 1)}${face} and then more text that goes on and on ${'b'.repeat(400)}`;
  const out = reasonRules.shortReason(atCap, TAIL);
  assert.ok(!loneSurrogate(out), 'no lone surrogate');
  assert.ok(out.startsWith('a'.repeat(keep - 1)), 'the prefix is kept');
  assert.ok(out.endsWith(`(${TAIL})`));
  const five = reasonRules.shortReason('x'.repeat(5000), TAIL);
  assert.ok(five.length > TAIL.length + 10 && five.length <= keep + TAIL.length + 10, String(five.length));
  // A reason is one line in the plan, and a semicolon would end the field.
  assert.equal(reasonRules.shortReason('first line\n  second; third', TAIL), `first line second, third (${TAIL})`);
});

test('reasons 60: the conflict reader names the files in conflict, and gives the last lines when it finds none', () => {
  const conflict = [
    "Applied patch to 'src/a/a.js' cleanly.",
    "Applied patch to 'src/b/b.js' with conflicts.",
    'U src/b/b.js',
    "error: patch failed: src/c/c.js:3",
    "error: src/c/c.js: patch does not apply",
  ].join('\n');
  assert.deepStrictEqual(reasonRules.conflictOf(conflict), { files: ['src/b/b.js', 'src/c/c.js'], text: 'conflict in src/b/b.js, src/c/c.js' });
  const other = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join('\n');
  const got = reasonRules.conflictOf(other);
  assert.deepStrictEqual(got.files, []);
  assert.deepStrictEqual(got.text.split(' / '), other.split('\n').slice(-reasonRules.CONFLICT_TAIL));
  assert.ok(!got.text.includes('line 1 '), 'not the first lines');
  assert.equal(reasonRules.conflictOf('').text, 'git apply printed nothing');
});
