'use strict';
// Found by the first real run (2026-11-25). The commit and park tests use a real repository; the run tests drive the real
// run script with a scripted agent.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const auto = require(path.join(PLUGIN, 'experts', 'autopilot.js'));
const needs = require(path.join(PLUGIN, 'experts', 'needs.js'));
const VERIFY = path.join(PLUGIN, 'hooks', 'verify.js');
const CLI = path.join(PLUGIN, 'experts', 'experts.js');

const git = (cwd, ...args) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
};
const write = (dir, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};

// The suite writes a report and rewrites its timing file, as the real project's suite did.
const SUITE = "const fs = require('fs'); fs.mkdirSync('reports', { recursive: true }); fs.writeFileSync('reports/check.md', 'report'); fs.writeFileSync('times.json', String(Math.random())); fs.writeFileSync('src/new.snap', 'snap'); fs.mkdirSync('test/__snapshots__', { recursive: true }); fs.writeFileSync('test/__snapshots__/a.snap', 'snap');\n";
const PLAN = '---\nphase: plan\nplan_confirmed: true\ntests_confirmed: true\ntest_command: node suite.js\nvolatile_paths: times.json\n---\n\n# Plan: x\n\n## Cards\n\n- 1: change a\n  paths: src/**\n\n## Tests\n\n### 1: change a\n- a works\n';

function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uw-stray-'));
  git(dir, 'init', '-q', '-b', 'uw/run/x');
  git(dir, 'config', 'user.email', 't@localhost');
  git(dir, 'config', 'user.name', 't');
  write(dir, '.gitignore', '.ultimate-workflow/\n');
  write(dir, 'suite.js', SUITE);
  write(dir, 'times.json', '0');
  write(dir, 'src/a.js', '1\n');
  write(dir, 'PLAN-x.md', PLAN);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
  write(dir, 'src/a.js', '2\n');
  const r = spawnSync(process.execPath, [VERIFY, '--plan', 'PLAN-x.md', '--full'], { cwd: dir, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return dir;
}
const committedFiles = (dir, ref) => git(dir, 'diff', '--name-only', `${ref}^`, ref).split(/\r?\n/).filter(Boolean).sort();

test('a card commit leaves out the volatile file and the report the test run wrote, and keeps the snapshot in the card paths', () => {
  const dir = repo();
  const r = spawnSync(process.execPath, [CLI, 'card-commit', '--plan', 'PLAN-x.md', '--card', '1', '--feature', 'x'], { cwd: dir, encoding: 'utf8', env: { ...process.env, ULTIMATE_WORKFLOW_GATES: 'off' } });
  const out = JSON.parse(r.stdout.trim().split(/\r?\n/).pop());
  assert.equal(out.ok, true, r.stdout + r.stderr);
  const all = git(dir, 'show', '--name-only', '--format=', out.commit).split(/\r?\n/).filter(Boolean).sort();
  assert.ok(all.includes('src/a.js') && all.includes('src/new.snap'), all.join(' '));
  // Outside the card's paths only the snapshot rule keeps it (the one inside src/ is kept by the paths).
  assert.ok(all.includes('test/__snapshots__/a.snap') && fs.existsSync(path.join(dir, 'test/__snapshots__/a.snap')), all.join(' '));
  assert.ok(!all.includes('times.json') && !all.includes('reports/check.md'), all.join(' '));
  assert.ok(!fs.existsSync(path.join(dir, 'reports/check.md')), 'the report the suite wrote is removed');
  assert.deepStrictEqual(out.dropped.sort(), ['reports/check.md (written by a test run)', 'times.json (volatile)']);
});

test('a parked branch holds neither the volatile file nor the report', () => {
  const dir = repo();
  const out = auto.park(dir, { plan: 'PLAN-x.md', card: '1', feature: 'x', reason: 'held for the test' });
  assert.equal(out.ok, true, JSON.stringify(out));
  const files = committedFiles(dir, out.branch);
  assert.ok(files.includes('src/a.js'), files.join(' '));
  assert.ok(!files.includes('times.json') && !files.includes('reports/check.md'), files.join(' '));
});

test('verify --targeted-file runs the named tests alone and records a related run, never a full one', () => {
  const dir = repo();
  fs.rmSync(path.join(dir, '.ultimate-workflow', 'verify.json'), { force: true });
  write(dir, '.ultimate-workflow/run/targeted.txt', 'node -e "process.exit(0)"\n');
  const r = spawnSync(process.execPath, [VERIFY, '--plan', 'PLAN-x.md', '--targeted-file', '.ultimate-workflow/run/targeted.txt', '--json'], { cwd: dir, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepStrictEqual(JSON.parse(r.stdout.trim().split(/\r?\n/).pop()), { ok: true });
  assert.ok(fs.existsSync(path.join(dir, '.ultimate-workflow', 'verify-related.json')));
  assert.ok(!fs.existsSync(path.join(dir, '.ultimate-workflow', 'verify.json')), 'no full-run record');
});

test('tests-check accepts a citation of a numbered success criterion and refuses a number the goal section does not have', () => {
  const plan = (id) => `# P\n\n## Goal / success criteria\n\n1. one\n2. two\n\n## Cards\n\n- 1: a\n  paths: src/**\n\n## Tests\n\n### 1: a\n- a works\n  proves: ${id}\n`;
  const check = (id) => needs.testsCheck(plan(id), { readFile: () => null, makeRegExp: (g) => new RegExp(g) });
  assert.deepStrictEqual(check('G2').reasons, []);
  assert.match(check('G3').reasons.join(' '), /G3 is not a need, goal or line of the plan/);
});
