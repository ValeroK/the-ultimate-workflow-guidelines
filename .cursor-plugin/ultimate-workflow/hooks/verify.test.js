'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const VERIFY = path.join(__dirname, 'verify.js');
const GATE = path.join(__dirname, 'gate.js');

const made = [];
process.on('exit', () => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});

const git = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });

// A repository with one committed source file and its test, and a plan whose test commands are
// small node scripts that write what they were given to ran.json, so a test can see what ran.
function repo({ related = 'node rel.js {files}', full = 'node full.js', extra = '' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uw-verify-'));
  made.push(dir);
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.email', 't@t');
  git(dir, 'config', 'user.name', 't');
  fs.mkdirSync(path.join(dir, 'src'));
  fs.mkdirSync(path.join(dir, 'test'));
  fs.writeFileSync(path.join(dir, 'src', 'calc.js'), 'export function addUp(a, b) { return a + b }\n');
  fs.writeFileSync(path.join(dir, 'test', 'calc.test.js'), "import { addUp } from '../src/calc.js'\n");
  fs.writeFileSync(path.join(dir, 'test', 'other.test.js'), "import { x } from '../src/other.js'\n");
  const runner = (mode) => `require('fs').writeFileSync('ran.json', JSON.stringify({ mode: '${mode}', args: process.argv.slice(2) })); process.exit(process.env.FAIL ? 1 : 0)\n`;
  fs.writeFileSync(path.join(dir, 'rel.js'), runner('related'));
  fs.writeFileSync(path.join(dir, 'full.js'), runner('full'));
  fs.writeFileSync(path.join(dir, '.gitignore'), 'ran.json\n.ultimate-workflow/\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
  const lines = ['---', 'plan_confirmed: true', 'tests_confirmed: true', 'experts: []', `test_command: ${full}`];
  if (related) lines.push(`test_related_command: ${related}`);
  if (extra) lines.push(extra);
  fs.writeFileSync(path.join(dir, 'PLAN-x.md'), `${lines.join('\n')}\n---\n# plan\n`);
  return dir;
}

const run = (dir, args = [], env = {}) => spawnSync(process.execPath, [VERIFY, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, ...env } });
const ran = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'ran.json'), 'utf8'));
const record = (dir) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, '.ultimate-workflow', 'verify.json'), 'utf8'));
  } catch {
    return null;
  }
};
const edit = (dir, f = 'src/calc.js') => fs.appendFileSync(path.join(dir, f), '// changed\n');

test('T10 a small change runs the related command with the changed files, prints why, and exits with its code', () => {
  const dir = repo();
  edit(dir);
  const r = run(dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /verify: related because 1 changed file/);
  assert.deepEqual(ran(dir), { mode: 'related', args: ['src/calc.js'] });
  assert.equal(run(dir, [], { FAIL: '1' }).status, 1);
});

test('T7 on disk: {tests} finds the test that imports the changed file, not the unrelated one', () => {
  const dir = repo({ related: 'node rel.js {tests}' });
  edit(dir);
  const r = run(dir);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(ran(dir).args, ['test/calc.test.js']);
});

test('T11 --full runs test_command and records the outcome against the current changes', () => {
  const dir = repo();
  edit(dir);
  assert.equal(run(dir, ['--full']).status, 0);
  assert.equal(ran(dir).mode, 'full');
  const rec = record(dir);
  assert.equal(rec.mode, 'full');
  assert.equal(rec.passed, true);
  assert.match(rec.fingerprint, /^[0-9a-f]{64}$/);
  assert.equal(run(dir, ['--full'], { FAIL: '1' }).status, 1);
  assert.equal(record(dir).passed, false);
});

test('T12 a related run never writes a full record', () => {
  const dir = repo();
  edit(dir);
  run(dir);
  assert.equal(record(dir), null);
});

test('a config change makes the default run full, and that run is recorded', () => {
  const dir = repo();
  fs.writeFileSync(path.join(dir, 'package.json'), '{}\n');
  const r = run(dir);
  assert.match(r.stdout, /verify: full because package\.json changed/);
  assert.equal(ran(dir).mode, 'full');
  assert.equal(record(dir).passed, true);
});

test('T13 not a git repository: the full suite, saying why', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uw-verify-nogit-'));
  made.push(dir);
  fs.writeFileSync(path.join(dir, 'full.js'), "require('fs').writeFileSync('ran.json', '{\"mode\":\"full\"}')\n");
  fs.writeFileSync(path.join(dir, 'PLAN-x.md'), '---\ntest_command: node full.js\ntest_related_command: node full.js {files}\n---\n');
  const r = run(dir);
  assert.match(r.stdout, /verify: full because the changed files could not be read from git/);
  assert.equal(ran(dir).mode, 'full');
});

test('T14 no plan, or no test_command: a clear error and nothing runs', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uw-verify-noplan-'));
  made.push(dir);
  const r = run(dir);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /no test_command/);
  assert.equal(fs.existsSync(path.join(dir, 'ran.json')), false);
});

// --- through gate.js: the commit check end to end ---------------------------------------

function hook(dir, payload) {
  const r = spawnSync(process.execPath, [GATE], { input: JSON.stringify({ cwd: dir, ...payload }), encoding: 'utf8', env: { ...process.env, ULTIMATE_WORKFLOW_GATES: 'on' } });
  return r.stdout ? JSON.parse(r.stdout) : null;
}
// All the hook says on a commit: the reason of a refusal, or the context of an allow.
const commitSaid = (dir) => {
  const out = hook(dir, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'git commit -m x' } });
  const own = (out && out.hookSpecificOutput) || {};
  return own.permissionDecisionReason || own.additionalContext || '';
};
const TESTS_WARNING = /Commit check warning, Missing or old full test result/;

test('end to end: related runs leave the warning by hand; a full run ends it; an edit after it brings it back', () => {
  const dir = repo();
  edit(dir);
  run(dir);
  assert.match(commitSaid(dir), /only the related tests ran/);
  assert.match(commitSaid(dir), /verify\.js" --full/);
  run(dir, ['--full']);
  assert.doesNotMatch(commitSaid(dir), TESTS_WARNING);
  edit(dir);
  assert.match(commitSaid(dir), /the last passing full test run is old/);
});

test('end to end: the configured command typed directly is recorded as a full run; a narrowed one is not', () => {
  const dir = repo();
  edit(dir);
  hook(dir, { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'node full.js -- one' }, tool_response: { success: true } });
  assert.equal(record(dir), null);
  hook(dir, { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'node full.js' }, tool_response: { success: true } });
  assert.equal(record(dir).passed, true);
  assert.doesNotMatch(commitSaid(dir), TESTS_WARNING);
});

test('a commit that changes only requirements.txt is not docs-only: it asks for the full run', () => {
  const dir = repo();
  fs.writeFileSync(path.join(dir, 'requirements.txt'), 'requests==2.0\n');
  assert.match(commitSaid(dir), TESTS_WARNING);
  const docs = repo();
  fs.writeFileSync(path.join(docs, 'NOTES.md'), 'note\n');
  assert.doesNotMatch(commitSaid(docs), TESTS_WARNING);
});

// A runner that prints a long node:test style report and exits with FAIL.
const NOISY = `const n = 300; for (let i = 0; i < n; i++) { console.log('✔ case ' + i + ' (1ms)'); if (process.env.FAIL && i === 7) console.log('✖ case 7 failed: assertion error') } console.log('ℹ tests ' + n); console.log('ℹ pass ' + (process.env.FAIL ? n - 1 : n)); console.log('ℹ fail ' + (process.env.FAIL ? 1 : 0)); console.log('ℹ duration_ms 12'); process.exitCode = process.env.FAIL ? 1 : 0\n`;

test('H6 a passing run prints the counts and the last lines, not the whole output; the log holds it all', () => {
  for (const [name, args] of [['related', []], ['full', ['--full']]]) {
    const dir = repo({ related: 'node noisy.js {files}', full: 'node noisy.js' });
    fs.writeFileSync(path.join(dir, 'noisy.js'), NOISY);
    edit(dir);
    const r = run(dir, args);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.split('\n').length < 40, `${name}: ${r.stdout.split('\n').length} lines`);
    assert.doesNotMatch(r.stdout, /case 2[0-8]\d/, name);
    assert.match(r.stdout, /ℹ tests 300/, name);
    assert.match(r.stdout, /ℹ pass 300/, name);
    assert.match(r.stdout, /ℹ duration_ms 12/, name);
    assert.match(r.stdout, /verify: (related|full) run passed/, name);
    assert.match(fs.readFileSync(path.join(dir, '.ultimate-workflow', 'verify.log'), 'utf8'), /case 150/, name);
  }
});

test('H6 a passing run prints count lines that sit before the last 5 lines', () => {
  const dir = repo({ related: 'node early.js {files}', full: 'node early.js' });
  fs.writeFileSync(path.join(dir, 'early.js'), "console.log('ℹ tests 41'); console.log('ℹ pass 41'); console.log('ℹ fail 0'); for (let i = 0; i < 60; i++) console.log('trailing chatter ' + i)\n");
  edit(dir);
  const r = run(dir, []);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /verify: counts:\nℹ tests 41\nℹ pass 41\nℹ fail 0\nverify: last lines:/);
  assert.doesNotMatch(r.stdout, /trailing chatter 3\b/);
  assert.match(r.stdout, /trailing chatter 59/);
});

test('H6 a targeted passing run prints the short summary and the --json line stays last', () => {
  const dir = repo();
  fs.writeFileSync(path.join(dir, 'noisy.js'), NOISY);
  fs.writeFileSync(path.join(dir, 'targeted.txt'), 'node noisy.js\n');
  const r = run(dir, ['--targeted-file', 'targeted.txt', '--json']);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /case 2[0-8]\d/);
  assert.match(r.stdout, /ℹ pass 300/);
  assert.strictEqual(r.stdout.trim().split('\n').pop(), '{"ok":true}');
});

test('H6 a failing run keeps its failure lines and a long tail', () => {
  const dir = repo({ related: 'node noisy.js {files}', full: 'node noisy.js' });
  fs.writeFileSync(path.join(dir, 'noisy.js'), NOISY);
  edit(dir);
  const r = run(dir, [], { FAIL: '1' });
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stdout, /verify: lines that look like failures:/);
  assert.match(r.stdout, /✖ case 7 failed/);
  assert.match(r.stdout, /case 299/);
  assert.match(r.stdout, /case 250/, 'the failing tail is the last 80 lines');
});

// ---- G8: a related run and the accepted list of old failures --------------------------------------

// Both runners print one TAP line for each name in FAILS. EXIT fails a run that names no test.
const NAMED = "const names = (process.env.FAILS || '').split('|').filter(Boolean); names.forEach((n, i) => console.log('not ok ' + (i + 1) + ' - ' + n)); process.exit(Number(process.env.EXIT || (names.length ? 1 : 0)))\n";

function namedRepo({ related = 'node rel.js {files}' } = {}) {
  const dir = repo({ related, full: 'node full.js' });
  fs.writeFileSync(path.join(dir, 'rel.js'), NAMED);
  fs.writeFileSync(path.join(dir, 'full.js'), NAMED);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'named runners');
  return dir;
}
/** The list of old failures, taken and accepted with the plan's full command, on a tree with none of the work. */
function accept(dir, names) {
  for (const flag of ['--baseline', '--accept-baseline']) {
    const r = run(dir, [flag, '--plan', 'PLAN-x.md'], { FAILS: names.join('|') });
    assert.equal(r.status, 0, `${flag}: ${r.stdout}${r.stderr}`);
  }
}
const relatedRun = (dir, env, plan = 'PLAN-x.md') => run(dir, ['--plan', plan], env);
const relatedRecord = (dir) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, '.ultimate-workflow', 'verify-related.json'), 'utf8'));
  } catch {
    return null;
  }
};
const baselineFile = (dir) => path.join(dir, '.ultimate-workflow', 'baseline.json');

test('a related run passes when only known tests fail', () => {
  const dir = namedRepo();
  accept(dir, ['old price']);
  edit(dir);
  const r = relatedRun(dir, { FAILS: 'old price' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /verify: related because/);
  assert.match(r.stdout, /verify: .*known failure/);
  assert.match(r.stdout, /^ {2}- old price$/m);
  assert.equal(relatedRecord(dir).passed, true);
});

test('a related run with one new failure fails', () => {
  const dir = namedRepo();
  accept(dir, ['old price']);
  edit(dir);
  const r = relatedRun(dir, { FAILS: 'old price|brand new' });
  assert.notEqual(r.status, 0, r.stdout);
  const listed = /not in the accepted baseline:\r?\n((?: {2}- .*\r?\n?)+)/.exec(r.stdout);
  assert.ok(listed, r.stdout);
  assert.deepEqual(listed[1].trim().split(/\r?\n/).map((l) => l.trim()), ['- brand new']);
  assert.equal(relatedRecord(dir).passed, false);
});

test('a related run is not excused by a list that does not apply', () => {
  const listed = () => {
    const dir = namedRepo();
    accept(dir, ['old price']);
    edit(dir);
    return dir;
  };
  // The control: with a list that applies, the same failing run passes. Without it the four cases prove nothing.
  const control = relatedRun(listed(), { FAILS: 'old price' });
  assert.equal(control.status, 0, control.stdout + control.stderr);
  const refused = (name, dir, env, plan) => {
    const r = relatedRun(dir, env, plan);
    assert.notEqual(r.status, 0, `${name}: ${r.stdout}`);
    assert.match(r.stdout, /verify: related because/, name);
    assert.equal(relatedRecord(dir).passed, false, name);
  };

  const otherPlan = listed();
  fs.copyFileSync(path.join(otherPlan, 'PLAN-x.md'), path.join(otherPlan, 'PLAN-y.md'));
  refused('another plan', otherPlan, { FAILS: 'old price' }, 'PLAN-y.md');

  const otherCommand = listed();
  const plan = path.join(otherCommand, 'PLAN-x.md');
  fs.writeFileSync(plan, fs.readFileSync(plan, 'utf8').replace('test_command: node full.js', 'test_command: node full.js --all'));
  refused('another full test command', otherCommand, { FAILS: 'old price' });

  const otherLine = namedRepo();
  const start = git(otherLine, 'rev-parse', 'HEAD').stdout.trim();
  git(otherLine, 'commit', '-q', '--allow-empty', '-m', 'a commit that is left behind');
  accept(otherLine, ['old price']);
  assert.equal(git(otherLine, 'reset', '-q', '--soft', start).status, 0);
  edit(otherLine);
  refused('a commit that is not on this line of work', otherLine, { FAILS: 'old price' });

  refused('no failing test named', listed(), { EXIT: '1' });
});

test('a related run never records a failure as old', () => {
  const dir = namedRepo();
  edit(dir);
  const r = relatedRun(dir, { FAILS: 'old price', EXIT: '3' });
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.match(r.stdout, /verify: related because/);
  assert.equal(fs.existsSync(baselineFile(dir)), false);
  assert.equal(relatedRecord(dir).passed, false);
});

test('a related run that was cut short does not pass on known failures', { skip: process.platform === 'win32' && 'no POSIX shell' }, () => {
  // `kill -KILL $$` ends the shell that verify.js started, so the run has no exit status.
  const dir = namedRepo({ related: "echo 'not ok 1 - old'; test -z \"$CUT\" || kill -KILL $$; exit 1; : {files}" });
  accept(dir, ['old']);
  edit(dir);
  // The control: the same output from a run that ended is excused.
  const ended = relatedRun(dir, {});
  assert.equal(ended.status, 0, ended.stdout + ended.stderr);
  fs.rmSync(path.join(dir, '.ultimate-workflow', 'verify-related.json'), { force: true });
  const cut = relatedRun(dir, { CUT: '1' });
  assert.notEqual(cut.status, 0, cut.stdout);
  assert.match(cut.stdout, /not ok 1 - old/);
  assert.doesNotMatch(cut.stdout, /verify: .*run passed/);
  assert.notEqual((relatedRecord(dir) || {}).passed, true);
});

test('a related run does not say that a known test it did not run is repaired', () => {
  const dir = namedRepo();
  accept(dir, ['old one', 'old two']);
  edit(dir);
  const before = [fs.readFileSync(baselineFile(dir)), fs.readFileSync(path.join(dir, 'PLAN-x.md'))];
  const r = relatedRun(dir, { FAILS: 'old one' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /verify: .*known failure/);
  assert.match(r.stdout, /^ {2}- old one$/m);
  assert.doesNotMatch(r.stdout, /old two/);
  assert.doesNotMatch(r.stdout, /now pass/);
  assert.deepEqual(fs.readFileSync(baselineFile(dir)), before[0]);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'PLAN-x.md')), before[1]);
});

test('in a folder of the unattended run, a change under full_suite_paths runs the related command; outside it, the full suite', () => {
  const dir = repo({ extra: 'full_suite_paths: src/**' });
  edit(dir);
  const outside = run(dir, ['--plan', 'PLAN-x.md']);
  assert.equal(outside.status, 0, outside.stderr);
  assert.equal(ran(dir).mode, 'full');
  fs.mkdirSync(path.join(dir, '.ultimate-workflow', 'run'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.ultimate-workflow', 'run', 'active.json'), JSON.stringify({ feature: 'x' }));
  const inside = run(dir, ['--plan', 'PLAN-x.md']);
  assert.equal(inside.status, 0, inside.stderr);
  assert.equal(ran(dir).mode, 'related');
  assert.match(inside.stdout, /verify: related because 1 changed file; src\/calc\.js matches full_suite_paths, and the run makes the full run after all the cards/);
});
