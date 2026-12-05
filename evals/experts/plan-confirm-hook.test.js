'use strict';

// The plan is confirmed by the user's approval in the plan dialog (PostToolUse of ExitPlanMode), through the real
// hooks/gate.js as a child process, fed the payload Claude Code 2.1.323 really sent (evals/host/). A command that a
// session types confirms nothing here.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const h = require('./lib/run-harness.js');

const GATE = path.join(h.PLUGIN, 'hooks', 'gate.js');
const HOST = path.join(__dirname, '..', 'host', 'claude-code-2.1.323');
const REAL = JSON.parse(fs.readFileSync(path.join(HOST, 'post-tool-use.exit-plan-mode.json'), 'utf8'));
const OUT = 'PLAN-fix-carttotal-ignoring-line-qty.md';
const { approved } = require(path.join(h.PLUGIN, 'hooks', 'lib', 'plan-confirm.js'));

/** The text the model got for the approved dialog, from the recorded transcript. */
const approvalText = () => JSON.parse(fs.readFileSync(path.join(HOST, 'exit-plan-mode.transcript.json'), 'utf8'))
  .flatMap((m) => (m.message && Array.isArray(m.message.content) ? m.message.content : []))
  .find((c) => c.type === 'tool_result').content;

const world = () => h.createWorld({ files: { 'src/price.js': '', 'test/price.test.js': '' } });

/** Send the recorded event, in this world, with `change` applied to a copy of its tool_response. */
function dialog(w, change = (r) => r) {
  const payload = JSON.parse(JSON.stringify(REAL));
  payload.cwd = w.main.dir;
  payload.tool_response = change(payload.tool_response);
  const r = spawnSync(process.execPath, [GATE], { cwd: w.main.dir, env: w.env, input: JSON.stringify(payload), encoding: 'utf8', timeout: 60000 });
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext : '';
}

const front = (file) => require(path.join(h.PLUGIN, 'hooks', 'lib', 'state.js')).parseFrontMatter(fs.readFileSync(file, 'utf8')).data;
const without = (text) => text.replace(/^(plan_confirmed|confirmed_settings):.*\n/gm, '');

test('the recorded approval writes PLAN-<title>.md from the dialog plan, confirmed', () => {
  const w = world();
  // The recorded filePath is a sanitized home path that does not exist here, so the answer's plan is used.
  const said = dialog(w);
  assert.match(said, new RegExp(`confirmed by your answer; ${OUT.replace(/\./g, '\\.')} written`), said);
  const plan = path.join(w.main.dir, OUT);
  assert.strictEqual(front(plan).plan_confirmed, true);
  assert.strictEqual(without(fs.readFileSync(plan, 'utf8')), without(REAL.tool_response.plan));
});

test('the dialog plan file wins over the answer\'s text, so an edit in the plan view is kept', () => {
  const w = world();
  const file = path.join(w.root, 'plans', 'staged-tickling-treehouse.md');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, REAL.tool_response.plan.replace('## Needs', '## Needs\n\nEdited in the plan view.\n'));
  dialog(w, (r) => ({ ...r, filePath: file }));
  assert.match(fs.readFileSync(path.join(w.main.dir, OUT), 'utf8'), /Edited in the plan view\./);
});

test('the recorded approval text is an approval; a rejection, an error or no answer is not', () => {
  assert.strictEqual(approved(approvalText()), true);
  assert.strictEqual(approved(REAL.tool_response), true);
  for (const no of ["The user doesn't want to proceed with this tool use. The tool use was rejected.", { is_error: true, error: 'rejected' }, null]) assert.strictEqual(approved(no), false);
  const w = world();
  assert.match(dialog(w, () => ({ is_error: true, error: 'rejected' })), /no approval/);
  assert.ok(!fs.existsSync(path.join(w.main.dir, OUT)));
});

test('a PLAN file of that name that holds another plan is left alone, and the hook says so', () => {
  const w = world();
  w.main.write(OUT, '---\nplan_confirmed: false\n---\n\n# Something else\n');
  const said = dialog(w);
  assert.match(said, /not confirmed by your answer: .*already exists and holds another plan \("Something else"\)\. Nothing was written\./);
  assert.match(w.main.read(OUT), /# Something else/);
});

test('a second approval of the same feature replaces its plan', () => {
  const w = world();
  w.main.write(OUT, REAL.tool_response.plan.replace(/\n## Cards[\s\S]*$/, '\n'));
  assert.match(dialog(w), /confirmed by your answer/);
  assert.match(w.main.read(OUT), /^## Cards/m);
});

test('a plan with no # title confirms nothing', () => {
  const w = world();
  assert.match(dialog(w, (r) => ({ ...r, plan: r.plan.replace(/^# .*$/m, '') })), /not confirmed by your answer: the plan has no `# ` title/);
  assert.deepStrictEqual(fs.readdirSync(w.main.dir).filter((f) => f.startsWith('PLAN-')), []);
});

test('a Bash present --confirm is not judged by the hook: it adds nothing to it', () => {
  const w = world();
  const payload = JSON.parse(fs.readFileSync(path.join(HOST, 'pre-tool-use.bash.json'), 'utf8'));
  payload.cwd = w.main.dir;
  payload.tool_input = { ...payload.tool_input, command: `node experts.js present --from x.md --out ${OUT} --confirm plan_confirmed` };
  const r = spawnSync(process.execPath, [GATE], { cwd: w.main.dir, env: w.env, input: JSON.stringify(payload), encoding: 'utf8', timeout: 60000 });
  assert.strictEqual(r.status, 0);
  assert.strictEqual(r.stdout.trim(), '');
  assert.ok(!fs.existsSync(path.join(w.main.dir, OUT)), 'the hook did not run the command');
});

test('plan name: the real Run 3 title loses its "PLAN:" and its brackets, and a long title stops at a whole word', () => {
  const { planNameOf } = require(path.join(h.PLUGIN, 'hooks', 'lib', 'plan-confirm.js'));
  assert.strictEqual(planNameOf('PLAN: Swiss franc prices in parse_price (Fr. 19.90, Fr. 19.-)'), 'PLAN-swiss-franc-prices-in-parse-price.md');
  assert.strictEqual(planNameOf('Fix cartTotal ignoring line qty'), 'PLAN-fix-carttotal-ignoring-line-qty.md');
  assert.strictEqual(planNameOf('Planning poker'), 'PLAN-planning-poker.md');
  const long = planNameOf('Plan - Update all dependencies and tools to the latest versions everywhere');
  assert.strictEqual(long, 'PLAN-update-all-dependencies-and-tools-to-the.md');
  assert.ok(long.length - 'PLAN-.md'.length <= 40);
  assert.strictEqual(planNameOf('(only brackets)'), 'PLAN-only-brackets.md');
  assert.strictEqual(planNameOf('Plan:'), '');
});

test('plan name: a first word longer than 40 characters is cut at 40', () => {
  const { planNameOf } = require(path.join(h.PLUGIN, 'hooks', 'lib', 'plan-confirm.js'));
  const name = planNameOf(`${'a'.repeat(45)} b`);
  assert.strictEqual(name, `PLAN-${'a'.repeat(40)}.md`);
});

test('docs: plan.md and the plan-confirm.js header name planNameOf, not the "PLAN-<kebab-case" rule', () => {
  const lib = fs.readFileSync(path.join(h.PLUGIN, 'hooks', 'lib', 'plan-confirm.js'), 'utf8');
  const header = lib.split('\n').slice(0, 5).join('\n');
  const planMd = fs.readFileSync(path.join(h.PLUGIN, 'commands', 'plan.md'), 'utf8');
  for (const [what, text] of [['plan.md', planMd], ['the plan-confirm.js header', header]]) {
    assert.ok(!/PLAN-<kebab-case/.test(text), `${what} still spells the name rule as PLAN-<kebab-case`);
    assert.ok(/planNameOf/.test(text), `${what} does not name planNameOf`);
  }
  assert.ok(/hooks\/lib\/plan-confirm\.js/.test(planMd), 'plan.md does not name hooks/lib/plan-confirm.js');
});

test('docs: the verify.js baseline comment names the run folder and a branch with commits the default branch lacks', () => {
  const src = fs.readFileSync(path.join(h.PLUGIN, 'hooks', 'verify.js'), 'utf8');
  const start = src.indexOf('// ---- failures that were there before the change (the baseline) ----');
  const end = src.indexOf('const BASELINE =', start);
  assert.ok(start >= 0 && end > start, 'the baseline comment block was not found');
  const block = src.slice(start, end).replace(/\n\/\/ ?/g, ' ');
  assert.match(block, /folder of the unattended run/);
  assert.match(block, /branch[^.]*commits[^.]*default branch/);
});
