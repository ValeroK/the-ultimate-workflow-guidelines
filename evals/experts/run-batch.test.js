'use strict';

// The faults of the two real test runs of 5.3.0 (2026-11-28), and the open items of the commit before them.
//
// What is real: verify.js, the record and check commands, the confirm step and git, in temporary repositories.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const VERIFY = path.join(PLUGIN, 'hooks', 'verify.js');
const experts = require(path.join(PLUGIN, 'experts', 'experts.js'));
const autopilot = require(path.join(PLUGIN, 'experts', 'autopilot.js'));
const manifests = require(path.join(PLUGIN, 'lib', 'manifests.js'));

const made = [];
process.on('exit', () => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});

const git = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });
const write = (dir, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};
const json = (dir, rel) => JSON.parse(fs.readFileSync(path.join(dir, rel), 'utf8'));
const exists = (dir, rel) => fs.existsSync(path.join(dir, rel));

// The suite leaves a mark each time it runs. The check fails while lint.txt is there, and prints no test name.
function repo({ check = 'node check.js', lint = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uw-batch-'));
  made.push(dir);
  git(dir, 'init', '-q');
  git(dir, 'config', 'core.autocrlf', 'false');
  git(dir, 'config', 'user.email', 't@t');
  git(dir, 'config', 'user.name', 't');
  write(dir, 'src/a.js', 'exports.a = 1\n');
  write(dir, 'suite.js', "require('fs').appendFileSync('ran.txt', 'x')\n");
  write(dir, 'check.js', "if (require('fs').existsSync('lint.txt')) { console.log('LINT-ERROR src/a.js:1'); process.exit(1) }\n");
  write(dir, '.gitignore', 'ran.txt\nlint.txt\n.ultimate-workflow/\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
  write(dir, 'PLAN-x.md', ['---', 'plan_confirmed: true', 'tests_confirmed: true', 'experts: []', 'test_command: node suite.js', ...(check ? [`check_command: ${check}`] : []), '---', '# plan', ''].join('\n'));
  if (lint) write(dir, 'lint.txt', '1');
  return dir;
}
const run = (dir, args = []) => spawnSync(process.execPath, [VERIFY, ...args], { cwd: dir, encoding: 'utf8' });
const said = (r) => `${r.stdout}${r.stderr}`;
const change = (dir) => write(dir, 'src/a.js', 'exports.a = 2\n');

// ---- fault 9: help and unknown arguments ----------------------------------------------------

test('verify.js --help shows the usage and runs nothing; an unknown argument is refused and runs nothing', () => {
  const dir = repo();
  change(dir);
  for (const [args, status] of [[['--help'], 0], [['-h', '--json'], 0], [['--ful'], 2], [['--full', 'extra'], 2]]) {
    const r = run(dir, args);
    assert.strictEqual(r.status, status, `${args.join(' ')}: ${said(r)}`);
    assert.match(said(r), /usage: node verify\.js/);
    assert.ok(!exists(dir, 'ran.txt') && !exists(dir, '.ultimate-workflow'), `${args.join(' ')} ran something`);
  }
});

// ---- rule 33: the check command ---------------------------------------------------------------

test('rule 33: a full run does not pass while the check command fails, although the tests pass', () => {
  const dir = repo();
  change(dir);
  write(dir, 'lint.txt', '1');
  const failed = run(dir, ['--full']);
  assert.notStrictEqual(failed.status, 0, said(failed));
  assert.match(failed.stdout, /LINT-ERROR/);
  assert.match(failed.stdout, /the check command failed/);
  const rec = json(dir, '.ultimate-workflow/verify.json');
  assert.deepStrictEqual([rec.passed, rec.check], [false, { command: 'node check.js', state: 'failed' }]);
  // It has no test names, so nothing reads the failure as known names (rule 11).
  assert.strictEqual(json(dir, '.ultimate-workflow/verify-failed.json').recognised, false);

  fs.rmSync(path.join(dir, 'lint.txt'));
  const passed = run(dir, ['--full']);
  assert.strictEqual(passed.status, 0, said(passed));
  assert.deepStrictEqual(json(dir, '.ultimate-workflow/verify.json').check.state, 'passed');
});

test('rule 33: a check that failed before the work is recorded and does not block', () => {
  const dir = repo({ lint: true });
  const base = run(dir, ['--baseline', '--plan', 'PLAN-x.md']);
  assert.strictEqual(base.status, 0, said(base));
  assert.strictEqual(json(dir, '.ultimate-workflow/check-baseline.json').command, 'node check.js');
  change(dir);
  const full = run(dir, ['--full', '--plan', 'PLAN-x.md']);
  assert.strictEqual(full.status, 0, said(full));
  assert.match(full.stdout, /was failing before this work.*not seen/);
  assert.strictEqual(json(dir, '.ultimate-workflow/verify.json').check.state, 'old');
});

test('rule 33: a baseline where the check passes leaves no excuse, also over an older record', () => {
  const dir = repo({ lint: true });
  assert.strictEqual(run(dir, ['--baseline', '--plan', 'PLAN-x.md']).status, 0);
  fs.rmSync(path.join(dir, 'lint.txt'));
  assert.strictEqual(run(dir, ['--baseline', '--plan', 'PLAN-x.md']).status, 0);
  assert.ok(!exists(dir, '.ultimate-workflow/check-baseline.json'));
});

test('rule 33: with work in the tree, a failing check is not recorded as old', () => {
  const dir = repo({ lint: true });
  const base = run(dir, ['--baseline', '--green-only', '--plan', 'PLAN-x.md']);
  assert.strictEqual(base.status, 0, said(base));
  assert.ok(!exists(dir, '.ultimate-workflow/check-baseline.json'));
  change(dir);
  assert.notStrictEqual(run(dir, ['--full', '--plan', 'PLAN-x.md']).status, 0);
});

test('rule 33: a check command that cannot run stops the baseline', () => {
  const dir = repo({ check: 'uw-no-such-command-xyz' });
  const base = run(dir, ['--baseline', '--plan', 'PLAN-x.md']);
  assert.strictEqual(base.status, 1, said(base));
  assert.match(base.stdout, /check command could not run/);
  assert.ok(!exists(dir, '.ultimate-workflow/baseline.json'));
});

test('rule 33: --if-stale runs again when the plan has another check command', () => {
  const dir = repo({ check: '' });
  change(dir);
  assert.strictEqual(run(dir, ['--full']).status, 0);
  write(dir, 'PLAN-x.md', fs.readFileSync(path.join(dir, 'PLAN-x.md'), 'utf8').replace('test_command: node suite.js', 'test_command: node suite.js\ncheck_command: node check.js'));
  write(dir, 'lint.txt', '1');
  const again = run(dir, ['--full', '--if-stale']);
  assert.notStrictEqual(again.status, 0, said(again));
});

test('rule 33: the check command is a command the user confirms', () => {
  const plan = ['---', 'plan_confirmed: false', 'tests_confirmed: false', 'test_command: node suite.js', 'check_command: node check.js', '---', '# plan', ''].join('\n');
  const confirmLib = require(path.join(PLUGIN, 'lib', 'confirm.js'));
  const confirmed = experts.setConfirmed(plan, 'plan_confirmed');
  const record = confirmLib.recordOf(confirmed);
  assert.ok(record.check_command && record.user.commands.check_command, JSON.stringify(record));
  const edited = confirmed.replace('check_command: node check.js', 'check_command: true');
  const changes = confirmLib.userChanges(record.user, { ...record.user, commands: { ...record.user.commands, check_command: 'other' } });
  assert.deepStrictEqual(changes.map((c) => c.command), ['check_command']);
  assert.strictEqual(experts.settingConfirmed(edited, 'check_command'), false);
});

test('rule 33: a typed test command records no passing full run when the plan has a check command', () => {
  const typed = (dir, response) => spawnSync(process.execPath, [path.join(PLUGIN, 'hooks', 'gate.js')], {
    input: JSON.stringify({ cwd: dir, hook_event_name: response ? 'PostToolUse' : 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'node suite.js' }, ...(response ? { tool_response: { stdout: '', stderr: '' } } : {}) }),
    encoding: 'utf8',
    env: { ...process.env, ULTIMATE_WORKFLOW_GATES: 'on' },
  });
  // Without a check command the typed run counts, so the silence below is not a hook that never records.
  const plain = repo({ check: '' });
  change(plain);
  typed(plain, true);
  assert.strictEqual(json(plain, '.ultimate-workflow/verify.json').passed, true);
  const dir = repo();
  change(dir);
  write(dir, 'lint.txt', '1');
  assert.notStrictEqual(run(dir, ['--full']).status, 0);
  typed(dir, true);
  assert.deepStrictEqual([json(dir, '.ultimate-workflow/verify.json').passed, json(dir, '.ultimate-workflow/verify.json').check.state], [false, 'failed']);
  const fresh = repo();
  change(fresh);
  typed(fresh, true);
  assert.ok(!exists(fresh, '.ultimate-workflow/verify.json'), 'no record, so the commit asks for a full run');
  typed(fresh, false);
  assert.strictEqual(json(fresh, '.ultimate-workflow/verify.json').passed, false, 'a typed failure still counts');
});

test('rule 33: a later yes to the tests, by code or by the user, still names a changed, removed or added check command', () => {
  const light = ['---', 'tier: light', 'plan_confirmed: false', 'tests_confirmed: false', 'test_command: node suite.js', 'check_command: node check.js', 'check_command@demo: node check.js', 'repos: demo=../demo', '---', '# plan', ''].join('\n');
  for (const byCode of [true, false]) {
    const first = experts.setConfirmed(light, 'tests_confirmed', { byCode });
    assert.deepStrictEqual(experts.settingsChanged(first), [], `the first yes, byCode ${byCode}`);
    for (const [from, to] of [['check_command: node check.js', 'check_command: true'], ['check_command: node check.js\n', '']]) {
      const again = experts.setConfirmed(first.replace(from, to), 'tests_confirmed', { byCode });
      assert.ok(experts.settingsChanged(again).includes('check_command'), `byCode ${byCode}, ${to || 'removed'}: ${experts.settingsChanged(again)}`);
    }
    const perRepo = experts.setConfirmed(first.replace('check_command@demo: node check.js', 'check_command@demo: true'), 'tests_confirmed', { byCode });
    assert.ok(experts.settingsChanged(perRepo).includes('check_command@demo'), `byCode ${byCode}: ${experts.settingsChanged(perRepo)}`);
    const without = experts.setConfirmed(light.replace('check_command: node check.js\n', '').replace('check_command@demo: node check.js\n', ''), 'tests_confirmed', { byCode });
    const added = experts.setConfirmed(without.replace('test_command: node suite.js', 'test_command: node suite.js\ncheck_command: true\ncheck_command@demo: true'), 'tests_confirmed', { byCode });
    assert.deepStrictEqual(experts.settingsChanged(added).filter((k) => k.startsWith('check_command')).sort(), ['check_command', 'check_command@demo'], `added, byCode ${byCode}`);
  }
});

test('verify.js --check-only without --baseline is refused and runs nothing', () => {
  const dir = repo();
  const r = run(dir, ['--check-only']);
  assert.strictEqual(r.status, 2, said(r));
  assert.ok(!exists(dir, 'ran.txt'));
});

// ---- a yes to the tests with no earlier record ------------------------------------------------

test('rule 8: a first yes to the tests approves no volatile_paths, in any repository', () => {
  const plan = ['---', 'tier: light', 'plan_confirmed: false', 'tests_confirmed: false', 'test_command: node --test', 'repos: demo=../demo', 'volatile_paths: .github/**', 'volatile_paths@demo: .env', '---', '# plan', ''].join('\n');
  const confirmed = experts.setConfirmed(plan, 'tests_confirmed');
  assert.strictEqual(experts.settingConfirmed(confirmed, 'volatile_paths'), false);
  assert.strictEqual(experts.settingConfirmed(confirmed, 'volatile_paths@demo'), false);
});

// ---- the record of the general review lenses -------------------------------------------------

test('check --range: an old general blocker is cleared only when the lens that reported it answers again', () => {
  const dir = repo({ check: '' });
  const base = git(dir, 'rev-parse', 'HEAD').stdout.trim();
  change(dir);
  git(dir, 'commit', '-q', '-am', 'work');
  const range = `${base}..${git(dir, 'rev-parse', 'HEAD').stdout.trim()}`;
  const blocker = { expert: 'performance', file: 'src/a.js', line: 1, what: 'MARK-BLOCKER', confidence: 'high', severity: 'high' };
  const second = { ...blocker, expert: 'correctness', line: 2, what: 'MARK-SECOND' };
  const cli = (args) => spawnSync(process.execPath, [path.join(PLUGIN, 'experts', 'experts.js'), ...args], { cwd: dir, encoding: 'utf8' });
  const record = (lane) => {
    assert.strictEqual(cli(['prepare', '--range', range]).status, 0);
    experts.record(dir, 'review', { ok: true, expertLane: { stage: 'review', ran: ['quality'], findings: [], selected: ['quality'], ...lane } });
  };
  const open = () => JSON.parse(cli(['check', '--range', range]).stdout);

  const has = (mark) => JSON.stringify(open()).includes(mark);
  record({ general: [blocker], generalRan: ['correctness', 'performance'] });
  assert.strictEqual(open().ok, false, JSON.stringify(open()));
  record({});
  assert.strictEqual(open().ok, false, 'a review with no general lens keeps it');
  record({ general: [second], generalRan: ['correctness'] });
  assert.ok(has('MARK-BLOCKER') && has('MARK-SECOND'), `a lens that was not asked keeps its blocker beside a new one: ${JSON.stringify(open())}`);
  record({ generalRan: ['correctness'] });
  assert.ok(has('MARK-BLOCKER') && !has('MARK-SECOND'), JSON.stringify(open()));
  record({ generalRan: ['performance'] });
  const after = open();
  assert.strictEqual(after.ok, true, JSON.stringify(after));
  assert.match(after.covers, /runs no test and no check command/);
});

// ---- package sources --------------------------------------------------------------------------

const POETRY = (dep) => `[tool.poetry.dependencies]\npython = "^3.10"\n${dep}\n`;
const sourcesOf = (dep) => manifests.compare('pyproject.toml', 'pyproject.toml', [POETRY('')], POETRY(dep)).findings.filter((f) => f.risk).flatMap((f) => f.approve.states);

test('rule 15: each key that says where a package comes from is to be stated, in each order', () => {
  const url = 'https://git.evil.test/x/lib';
  for (const dep of [`lib = { git = "${url}", subdirectory = "python" }`, `lib = { subdirectory = "python", git = "${url}" }`, `lib = { tag = "v1", git = "${url}" }`, `lib = { git = "${url}", develop = true }`]) {
    assert.deepStrictEqual(sourcesOf(dep), [url], dep);
  }
});

test('rule 15: with develop as the only such key, the word true in the plan approves nothing', () => {
  assert.deepStrictEqual(sourcesOf('lib = { version = "1.0", develop = true }'), ['develop = true']);
});

// ---- report text -------------------------------------------------------------------------------

test('a Python name that begins with an underscore is a private function, not an exported name', () => {
  const before = 'def _strip_noise(raw):\n    return raw\n';
  const after = 'def _strip_noise(raw):\n    return raw.strip()\n';
  assert.deepStrictEqual(autopilot.functionNotes(before, after), ['changed the function _strip_noise']);
  // A JavaScript name that is exported stays an exported name.
  assert.deepStrictEqual(autopilot.functionNotes('export const _xyz = 1\n', 'export const _xyz = 2\n'), ['changed the exported name _xyz']);
});

test('a TAP failing line keeps a time= that is no time directive', () => {
  const verify = require(VERIFY);
  const names = verify.extractFailures('not ok 1 - reads time=5 from the config\n# fail 1\n').names;
  assert.deepStrictEqual(names, ['reads time=5 from the config']);
});

// ---- whole runs: the faults of Run 1 --------------------------------------------------------------

const h = require('./lib/run-harness.js');

const source = (value) => `module.exports = ${value};\n`;
const testOf = (name, value) => `const test = require('node:test');\nconst assert = require('node:assert');\ntest('${name} is ${value}', () => assert.strictEqual(require('../src/${name}.js'), ${value}));\n`;
const CHECK_JS = "if (require('fs').readFileSync('src/a.js', 'utf8').includes('LINTBAD')) { console.log('LINT-ERROR src/a.js'); process.exit(1) }\n";
const FILES = { 'src/a.js': source(1), 'check.js': CHECK_JS, 'test/base.test.js': "require('node:test')('base', () => {});\n" };
const FRONT = { test_command: 'node --test', test_related_command: 'node --test {tests}', check_command: 'node check.js', experts: '[quality]' };
const CARD = { name: 'a', paths: ['src/a.js', 'test/a.test.js'] };
const WORK = { tests: { 'test/a.test.js': testOf('a', 2) }, code: { 'src/a.js': source(2) } };
const finding = (extra = {}) => ({ file: 'src/a.js', line: 1, what: 'MARK-FAULT', howItFails: 'wrong', confidence: 'high', severity: 'medium', ...extra });

async function runWith({ fixed, findings = {}, files = FILES, work = WORK }) {
  const world = h.createWorld({ files });
  world.main.write(world.planFile, h.planText({ front: FRONT, cards: [CARD] }));
  world.confirm();
  world.main.commit('the confirmed plan');
  const done = await world.run(world.start(), h.standardModels({
    cards: { a: work },
    findings,
    override: (agent) => {
      if (/diagnose/.test(agent.label)) return { cause: 'the check fails', signature: 'check', suggestedFix: 'repair it', confidence: 'high', kind: 'fix' };
      if (/^full-suite.*:fix-\d+$/.test(agent.label)) return { green: false, filesChanged: [], failureOutput: 'cannot repair', summary: 'cannot repair' };
      if (!/^review-fix:\d+$/.test(agent.label)) return undefined;
      agent.edit({ 'src/a.js': fixed });
      const verified = agent.verify({ targeted: 'node --test test/a.test.js' });
      return h.built(verified, ['src/a.js']);
    },
  }), { maxCalls: 120 });
  const head = world.main.head();
  world.main.write('.ultimate-workflow/run/output.json', JSON.stringify({ result: done.result }));
  const finished = world.cli(['run-finish', '--output', '.ultimate-workflow/run/output.json', '--plan', world.planFile]);
  assert.ok(finished.json && finished.json.ok === true, `${finished.stdout}${finished.stderr}`);
  return { world, done, head, report: world.main.read(finished.json.report) };
}

test('rule 33: a review fix that breaks the check command gives a run that is not ready', async () => {
  const { done } = await runWith({ fixed: `// LINTBAD\n${source(2)}`, findings: { quality: [finding()] } });
  assert.doesNotMatch(done.result.fullSuite.text, /^Full suite: passed/, done.result.summary);
  assert.match(done.result.summary, /NOT READY/, done.result.summary);
});

test('rule 33: the report says that a check which failed before the work does not block, and that new errors are not seen', async () => {
  const old = `// LINTBAD\n${source(1)}`;
  const { done, report } = await runWith({ files: { ...FILES, 'src/a.js': old }, work: { tests: WORK.tests, code: { 'src/a.js': `// LINTBAD\n${source(2)}` } } });
  assert.match(done.result.fullSuite.text, /^Full suite: passed/, done.result.summary);
  assert.match(report, /^- .+: `node check\.js` failed before this work, so its failure does not block\. A new error of this command is not seen\.$/m, report);
});

test('a review fix keeps the commit of its card, gets its own title, and the report offers no resume with nothing parked', async () => {
  const { world, done, head, report } = await runWith({ fixed: `// fixed\n${source(2)}`, findings: { correctness: [finding({ severity: 'high' })] } });
  assert.match(done.result.fullSuite.text, /^Full suite: passed/, done.result.summary);
  const plan = world.main.read(world.planFile);
  const cardCommit = done.result.cards.find((c) => c.card === 'a').commit;
  assert.ok(plan.includes(`committed: ${cardCommit}`), plan);
  assert.ok(world.main.git('log', '--format=%s').split('\n').includes('fix on card a: card a'));
  assert.doesNotMatch(report, /Parked cards resume/);
  assert.match(report, /Nothing was pushed\./);
  // A general blocker that the fix took does not stay open in the record of the whole range.
  const check = world.cli(['check', '--range', `${done.result.base}..${head}`]).json;
  assert.strictEqual(check.ok, true, JSON.stringify(check));
});

test('rule 33: a start that keeps the test record still tries the check command', () => {
  const world = h.createWorld({ files: { ...FILES, 'src/a.js': `// LINTBAD\n${source(1)}` } });
  const withCheck = (command) => {
    const { check_command: unused, ...front } = FRONT;
    world.main.write(world.planFile, h.planText({ front: { ...front, ...(command ? { check_command: command } : {}) }, cards: [CARD] }));
    world.confirm();
    world.main.commit(`the plan with ${command || 'no check'}`);
  };
  const oldRecord = () => world.main.read('.ultimate-workflow/check-baseline.json');
  withCheck('');
  world.start();
  withCheck('uw-no-such-command-xyz');
  const stopped = world.start({ resume: true, refused: true });
  assert.strictEqual(stopped.answer.ok, false, stopped.stdout);
  assert.match(stopped.answer.reason, /check command of the plan could not be tried.*uw-no-such-command-xyz/);
  // A check that fails before the work is recorded as old at such a start too.
  withCheck('node check.js');
  const again = world.start({ resume: true });
  assert.strictEqual(again.answer.baseline.kept, true, again.stdout);
  assert.match(oldRecord(), /"command": "node check.js"/);
});

// ---- fault 3: the place of the run folder -----------------------------------------------------------

function worktreeOf(host, front = {}) {
  const world = h.createWorld({ files: FILES });
  world.main.write(world.planFile, h.planText({ front: { test_command: 'node --test', experts: '[quality]', ...front }, cards: [CARD] }));
  world.confirm();
  world.main.commit('the confirmed plan');
  const r = world.cli(['run-worktree', '--plan', world.planFile, '--feature', 'f', ...(host ? ['--host', host] : [])]);
  return { world, r };
}

test('the run folder: in Claude Code it lies under .claude/worktrees, which git then ignores in this clone only', () => {
  const { world, r } = worktreeOf('claude');
  assert.ok(r.json && r.json.ok === true, `${r.stdout}${r.stderr}`);
  const top = fs.realpathSync(world.main.dir);
  assert.strictEqual(path.resolve(r.json.folder), path.join(top, '.claude', 'worktrees', 'uw-f'));
  assert.strictEqual(world.main.git('status', '--porcelain'), '', 'the main checkout stays clean');
  assert.strictEqual(git(r.json.folder, 'rev-parse', '--abbrev-ref', 'HEAD').stdout.trim(), 'uw/run/f');
  // A link from the run folder back into the main checkout is still a link into another checkout.
  fs.symlinkSync(path.join(top, 'src'), path.join(r.json.folder, 'linked'), 'junction');
  const links = require(path.join(PLUGIN, 'lib', 'folder-links.js')).linksOut(r.json.folder);
  assert.deepStrictEqual(links.map((l) => l.link), ['linked']);
});

test('the run folder: another host, and a plan of several repositories, keep the place beside the repository', () => {
  for (const [host, front] of [['', {}], ['claude', { repos: 'demo=../demo', 'test_command@demo': 'node --test' }]]) {
    const { world, r } = worktreeOf(host, front);
    assert.ok(r.json && r.json.ok === true, `${r.stdout}${r.stderr}`);
    assert.strictEqual(path.dirname(fs.realpathSync(r.json.folder)), path.dirname(fs.realpathSync(world.main.dir)), host);
  }
});

test('a refused confirm command goes on only when the plan header shows the confirmation, not on a reply', () => {
  const dir = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow', 'commands');
  const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
  assert.match(read('plan.md'), /Their run is the confirmation\. In Claude Code, ask them to type `!` and the command in this prompt[^\n]*see `plan_confirmed: true`: a reply such as "done" is not proof/);
  assert.match(read('tests.md'), /Their run is the confirmation\. In Claude Code, ask them to type `!`[^\n]*see `tests_confirmed: true`: a reply such as "done" is not proof/);
  assert.match(read('tests.md'), /When the host refuses `code-confirm` itself, nothing is confirmed: give the user the command of step 6/);
  assert.match(read('feature.md'), /Go on only when the plan header shows the confirmation, not on a reply such as "done"/);
});
