'use strict';

// The plan is confirmed by the user's answer in the plan dialog (PostToolUse of ExitPlanMode), through the real
// hooks/gate.js as a child process. A command that a session types confirms nothing here.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const h = require('./lib/run-harness.js');

const GATE = path.join(h.PLUGIN, 'hooks', 'gate.js');
const RECORDED = path.join(h.PLUGIN, 'fixtures', 'claude-code', 'plan-mode', 'PostToolUse.exit-plan-mode-approved.json');
const CARDS = [{ name: 'a', paths: ['src/a.js'] }];
const FRONT = { test_command: 'node suite.js' };
const TARGET = path.join('.ultimate-workflow', 'run', 'confirm-target.json');

function setup({ target = {}, writeTarget = true, noFrom = false } = {}) {
  const world = h.createWorld({ files: { 'suite.js': '', 'src/a.js': '' } });
  const shown = path.join(world.root, 'plans', 'draft.md');
  fs.mkdirSync(path.dirname(shown), { recursive: true });
  fs.writeFileSync(shown, h.planText({ feature: 'f', front: FRONT, cards: CARDS }));
  if (writeTarget) world.main.write(TARGET, JSON.stringify({ ...(noFrom ? {} : { from: shown }), out: 'PLAN-f.md', ...target }));
  return { world, shown };
}

/** The recorded shape of the dialog's event, for the plan file `shown` and the answer `response`. */
function dialog(world, shown, response) {
  const payload = JSON.parse(fs.readFileSync(RECORDED, 'utf8'));
  payload.cwd = world.main.dir;
  payload.tool_input = { ...payload.tool_input, planFilePath: shown };
  payload.tool_response = typeof response === 'function' ? response(shown) : response;
  const r = spawnSync(process.execPath, [GATE], { cwd: world.main.dir, env: world.env, input: JSON.stringify(payload), encoding: 'utf8', timeout: 60000 });
  assert.strictEqual(r.status, 0, r.stderr);
  const said = r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext : '';
  return { said, plan: path.join(world.main.dir, 'PLAN-f.md') };
}

const approved = (shown) => ({ plan: 'x', isAgent: false, filePath: shown });
const front = (file) => require(path.join(h.PLUGIN, 'hooks', 'lib', 'state.js')).parseFrontMatter(fs.readFileSync(file, 'utf8')).data;

test('an approved answer confirms the plan and writes it with the record of what the user confirmed', () => {
  const { world, shown } = setup({ target: { run_folder: 'new' } });
  const { said, plan } = dialog(world, shown, approved);
  assert.match(said, /confirmed by your answer; PLAN-f\.md written/);
  const data = front(plan);
  assert.strictEqual(data.plan_confirmed, true);
  assert.ok(String(data.confirmed_settings || '').length > 0, 'confirmed_settings');
  // Same bytes as the command: present --from --confirm plan_confirmed.
  const by = world.cli(['present', '--from', shown, '--out', 'PLAN-by-hand.md', '--confirm', 'plan_confirmed']);
  assert.strictEqual(by.status, 0, by.stderr);
  assert.strictEqual(fs.readFileSync(plan, 'utf8').replace(/^run_folder: new\n/m, ''), fs.readFileSync(path.join(world.main.dir, 'PLAN-by-hand.md'), 'utf8'));
  assert.strictEqual(data.run_folder, 'new');
  assert.ok(!fs.existsSync(path.join(world.main.dir, TARGET)), 'the target is used once');
});

test('the approval text of the tool result confirms as well', () => {
  const { world, shown } = setup();
  const { said, plan } = dialog(world, shown, 'User has approved your plan. You can now start coding.');
  assert.match(said, /confirmed by your answer/);
  assert.strictEqual(front(plan).plan_confirmed, true);
});

test('a rejected answer confirms nothing', () => {
  const { world, shown } = setup();
  for (const response of ["The user doesn't want to proceed with this tool use. The tool use was rejected.", { is_error: true, error: 'rejected' }, null]) {
    const { said, plan } = dialog(world, shown, response);
    assert.match(said, /no approval|not confirmed/);
    assert.ok(!fs.existsSync(plan), 'no plan written');
  }
});

test('a plan file that is not the target does not confirm', () => {
  const { world, shown } = setup();
  const { said, plan } = dialog(world, shown, () => ({ plan: 'x', isAgent: false, filePath: path.join(world.root, 'plans', 'other.md') }));
  assert.match(said, /not confirmed by your answer.*not the plan the target names/);
  assert.ok(!fs.existsSync(plan));
});

test('a target written before plan mode has no from: the plan the dialog shows is confirmed', () => {
  const { world, shown } = setup({ noFrom: true, target: { run_folder: 'here' } });
  const { said, plan } = dialog(world, shown, approved);
  assert.match(said, /confirmed by your answer; PLAN-f\.md written/);
  const data = front(plan);
  assert.strictEqual(data.plan_confirmed, true);
  assert.strictEqual(data.run_folder, 'here');
});

test('a target with no from and an answer with no file path uses the event plan file', () => {
  const { world, shown } = setup({ noFrom: true });
  const { said, plan } = dialog(world, shown, 'User has approved your plan. You can now start coding.');
  assert.match(said, /confirmed by your answer/);
  assert.strictEqual(front(plan).plan_confirmed, true);
});

test('a target with a from that is not the plan shown still confirms nothing', () => {
  const { world, shown } = setup({ target: { from: path.join(require('node:os').tmpdir(), 'uw-no-such-plan', 'elsewhere.md') } });
  const { said, plan } = dialog(world, shown, approved);
  assert.match(said, /not confirmed by your answer.*not the plan the target names/);
  assert.ok(!fs.existsSync(plan));
});

test('present --run-folder on the command line puts run_folder in the header', () => {
  const { world, shown } = setup({ writeTarget: false });
  const r = world.cli(['present', '--from', shown, '--out', 'PLAN-f.md', '--confirm', 'plan_confirmed', '--run-folder', 'here']);
  assert.strictEqual(r.status, 0, r.stderr);
  const data = front(path.join(world.main.dir, 'PLAN-f.md'));
  assert.strictEqual(data.run_folder, 'here');
  assert.strictEqual(data.plan_confirmed, true);
  const bad = world.cli(['present', '--from', shown, '--out', 'PLAN-g.md', '--run-folder', 'elsewhere']);
  assert.notStrictEqual(bad.status, 0);
});

test('no confirm target confirms nothing and says why', () => {
  const { world, shown } = setup({ writeTarget: false });
  const { said, plan } = dialog(world, shown, approved);
  assert.match(said, /not confirmed by your answer.*confirm-target\.json/);
  assert.ok(!fs.existsSync(plan));
});

test('a target with a bad out name or run_folder confirms nothing', () => {
  for (const target of [{ out: '../PLAN-f.md' }, { out: 'notes.md' }, { run_folder: 'elsewhere' }]) {
    const { world, shown } = setup({ target });
    const { said } = dialog(world, shown, approved);
    assert.match(said, /not confirmed by your answer/);
    assert.ok(!fs.existsSync(path.join(world.main.dir, 'PLAN-f.md')) && !fs.existsSync(path.join(world.root, 'PLAN-f.md')));
  }
});

test('a Bash present --confirm is still judged as before: the hook adds nothing to it', () => {
  const { world, shown } = setup();
  const payload = JSON.parse(fs.readFileSync(path.join(h.PLUGIN, 'fixtures', 'claude-code', 'workflow', 'PreToolUse.subagent-git-commit.json'), 'utf8'));
  payload.cwd = world.main.dir;
  payload.hook_event_name = 'PreToolUse';
  payload.tool_input = { ...payload.tool_input, command: `node experts.js present --from ${shown} --out PLAN-f.md --confirm plan_confirmed` };
  const r = spawnSync(process.execPath, [GATE], { cwd: world.main.dir, env: world.env, input: JSON.stringify(payload), encoding: 'utf8', timeout: 60000 });
  assert.strictEqual(r.status, 0);
  assert.strictEqual(r.stdout.trim(), '');
  assert.ok(!fs.existsSync(path.join(world.main.dir, 'PLAN-f.md')), 'the hook did not run the command');
});

test('hooks.json registers gate.js for PostToolUse of ExitPlanMode', () => {
  const config = JSON.parse(fs.readFileSync(path.join(h.PLUGIN, 'hooks', 'hooks.json'), 'utf8'));
  const group = config.hooks.PostToolUse.find((g) => g.matcher === 'ExitPlanMode');
  assert.ok(group && group.hooks.some((x) => x.command.includes('gate.js')));
});

test('plan.md writes the confirm target before EnterPlanMode, with no from, and the fallback keeps the run folder', () => {
  const text = fs.readFileSync(path.join(h.PLUGIN, 'commands', 'plan.md'), 'utf8');
  const place = text.indexOf('run-place --plan .ultimate-workflow/run/plan.draft.md');
  const target = text.indexOf('write `.ultimate-workflow/run/confirm-target.json`');
  const enter = text.indexOf('call `EnterPlanMode`');
  assert.ok(place !== -1 && target > place && enter > target, `order: run-place ${place}, target ${target}, EnterPlanMode ${enter}`);
  assert.match(text, /Nothing can be written in plan mode/);
  assert.match(text, /\{ "out": "PLAN-<feature>\.md", "run_folder": "here" \}/);
  assert.match(text, /present --from <the file shown> --out PLAN-<feature>\.md --confirm plan_confirmed --run-folder <here\|new>/);
});
