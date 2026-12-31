'use strict';

// 4.0.2: the Workflow tool refuses a scriptPath in the plugin's install folder, and a model
// that passes args retypes 30-300 KB of skill text. `experts.js script` writes the phase
// script into the project with its arguments built in; the command runs that by path.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { loadWorkflow } = require('../security-expert/lib/run-workflow.js');
const tmpDirs = require('./lib/tmp-dirs.js');
const h = require('./lib/run-harness.js');

const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const EXPERTS = path.join(PLUGIN, 'experts', 'experts.js');
const PHASES = ['plan', 'tests', 'build', 'review', 'harvest'];

const tmp = () => tmpDirs.make('uw-script-');
const cli = (cwd, ...argv) => spawnSync(process.execPath, [EXPERTS, ...argv], { cwd, encoding: 'utf8' });
const put = (dir, name, value) => {
  fs.mkdirSync(path.join(dir, '.ultimate-workflow', 'run'), { recursive: true });
  const p = path.join('.ultimate-workflow', 'run', name);
  fs.writeFileSync(path.join(dir, p), JSON.stringify(value));
  return p;
};

test('every phase gets a runnable copy that keeps the meta block first and parses', () => {
  const dir = tmp();
  const { stripMeta } = require('../security-expert/lib/run-workflow.js');
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  for (const phase of PHASES) {
    const r = cli(dir, 'script', '--phase', phase);
    assert.equal(r.status, 0, r.stderr);
    const { scriptPath } = JSON.parse(r.stdout);
    assert.equal(scriptPath, path.join(dir, '.ultimate-workflow', 'run', `${phase}.js`));
    const text = fs.readFileSync(scriptPath, 'utf8');
    assert.ok(text.startsWith('export const meta = {'), `${phase}: meta must stay the first statement`);
    assert.doesNotThrow(() => new AsyncFunction('args', 'agent', 'parallel', 'phase', 'log', stripMeta(text)), phase);
  }
});

test('the plan copy runs with no args passed: the experts get the skills from the files, untouched', async () => {
  const dir = tmp();
  const list = JSON.parse(cli(dir, 'list').stdout);
  const skills = JSON.parse(cli(dir, 'skills', '--stage', 'plan').stdout);
  const a = put(dir, 'available.json', list);
  const s = put(dir, 'skills.json', skills);
  const g = put(dir, 'plan.args.json', { feature: 'add a phone drawer' });
  const r = cli(dir, 'script', '--phase', 'plan', '--args-file', g, '--file', `available=${a}`, '--file', `skills=${s}`);
  assert.equal(r.status, 0, r.stderr);
  const printed = JSON.parse(r.stdout);
  assert.deepEqual(printed.keys, ['available', 'expertsDir', 'feature', 'gotchasFile', 'projectFiles', 'skills']);
  assert.ok(printed.skills.frontend.includes('semantics-and-aria'));

  const pointer = skills.frontend.find((x) => x.name === 'semantics-and-aria').path;
  const { result, calls } = await loadWorkflow(printed.scriptPath)(undefined, async (c) => {
    if (c.label.startsWith('plan:')) return { summary: 's', constraints: [], risks: [], questions: [] };
    if (c.label === 'synthesise') return { planMarkdown: '---\nplan_confirmed: false\n---\n# P\n', openQuestions: [], deviations: [], experts: [{ name: 'frontend', why: 'ui' }], skills: [{ expert: 'frontend', name: 'semantics-and-aria', why: 'x' }] };
    return { slice: 's', patterns: [], reusable: [], constraints: [], notCovered: 'n' };
  });
  assert.equal(result.expertLane.skipped, undefined);
  assert.deepEqual(result.expertLane.skillsLoaded.frontend, ['semantics-and-aria']);
  const consult = calls.find((c) => c.label === 'plan:frontend');
  assert.ok(consult.prompt.includes(pointer), 'the skill path reaches the expert');
  assert.ok(calls.find((c) => c.label === 'code').prompt.includes('add a phone drawer'));
});

test('review: --merge takes available, skills and diffFile from prepare; the args file wins on its own keys', () => {
  const dir = tmp();
  const p = put(dir, 'prepare.json', { hash: 'h', diffFile: '.ultimate-workflow/review.diff', files: ['a.ts'], available: [], skills: {}, skillProblems: ['frontend: x left out'] });
  const g = put(dir, 'review.args.json', { range: 'working', experts: [], expertsOnly: true });
  const r = cli(dir, 'script', '--phase', 'review', '--args-file', g, '--merge', p);
  assert.equal(r.status, 0, r.stderr);
  const printed = JSON.parse(r.stdout);
  assert.deepEqual(printed.skillProblems, ['frontend: x left out'], 'the command shows these to the user');
  const embedded = JSON.parse(/^const EMBEDDED_ARGS = (.*)$/m.exec(fs.readFileSync(printed.scriptPath, 'utf8'))[1]);
  assert.equal(embedded.diffFile, path.join(dir, '.ultimate-workflow', 'review.diff'));
  assert.equal(embedded.expertsOnly, true);
  assert.equal(embedded.expertsDir, path.join(PLUGIN, 'experts'));
});

test('refusals: an unknown phase, a missing file, and a file that is not JSON each exit 2 with the reason', () => {
  const dir = tmp();
  for (const [argv, why] of [
    [['script'], /needs --phase/],
    [['script', '--phase', '../x'], /no phase script/],
    [['script', '--phase', 'plan', '--file', 'available=nope.json'], /nope\.json is not readable JSON/],
    [['script', '--phase', 'plan', '--file', 'available'], /--file needs key=path/],
  ]) {
    const r = cli(dir, ...argv);
    assert.equal(r.status, 2, argv.join(' '));
    assert.match(r.stderr, why);
  }
  fs.writeFileSync(path.join(dir, 'bad.json'), 'not json');
  const r = cli(dir, 'script', '--phase', 'plan', '--args-file', 'bad.json');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /bad\.json is not readable JSON/);
});

test('plan: areas as a list or a comma-separated string both add a reader per area', async () => {
  const respond = async (c) => (c.label === 'synthesise' ? null : { slice: 's', patterns: [], reusable: [], constraints: [], notCovered: 'n' });
  const plan = path.join(PLUGIN, 'phases', 'plan.js');
  for (const areas of [['Sidebar.tsx', 'globals.css'], 'Sidebar.tsx, globals.css']) {
    const { calls } = await loadWorkflow(plan)({ feature: 'x', areas, available: [], skills: {} }, respond);
    const labels = calls.map((c) => c.label);
    assert.ok(labels.some((l) => /Sidebar\.tsx/.test(l)) && labels.some((l) => /globals\.css/.test(l)), `${JSON.stringify(areas)} -> ${labels.join(',')}`);
  }
});

// PLAN-a-smaller-plugin-with-fewer-stops, card folders (N3): the run files of a feature are in its own folder.

/** A committed and confirmed plan of one card, with a test command and no command for related tests. */
const runWorld = () => h.createWorld({
  files: { 'suite.js': '', 'src/a.js': 'module.exports = 1;\n' },
  plan: h.planText({ front: { test_command: 'node suite.js' }, cards: [{ name: 'a', paths: ['src/a.js'] }] }),
});
const runFile = (world, ...names) => path.join(world.main.dir, '.ultimate-workflow', 'run', ...names);
const noneDirectlyInRun = (world, when) => {
  for (const name of ['run.args.json', 'run.js', 'run.result.json']) assert.ok(!fs.existsSync(runFile(world, name)), `${when}: ${name} is directly in .ultimate-workflow/run/`);
};
const resultFile = (world, result) => {
  const file = path.join(world.root, 'output.json');
  fs.writeFileSync(file, JSON.stringify({ result }));
  return file;
};

test('the staged script, the arguments and the result go to the folder of the feature', async () => {
  // `script` alone, with arguments that name the feature.
  const alone = runWorld();
  const args = path.join(alone.root, 'args.json');
  fs.writeFileSync(args, JSON.stringify({ plan: alone.planFile, feature: 'f' }));
  const staged = alone.cli(['script', '--phase', 'run', '--args-file', args]);
  assert.equal(staged.status, 0, staged.stderr);
  assert.equal(staged.json.scriptPath, runFile(alone, 'f', 'run.js'));
  noneDirectlyInRun(alone, 'script');

  const world = runWorld();
  const started = world.start();
  assert.equal(started.scriptPath, runFile(world, 'f', 'run.js'));
  assert.equal(JSON.parse(fs.readFileSync(runFile(world, 'f', 'run.args.json'), 'utf8')).feature, 'f');
  noneDirectlyInRun(world, 'run-start');

  const done = await world.run(started, h.standardModels({
    cards: { a: { tests: { 'test/a.test.js': "require('node:test')('a', () => require('node:assert').strictEqual(require('../src/a.js'), 2));\n" }, code: { 'src/a.js': 'module.exports = 2;\n' } } },
    findings: { correctness: [{ file: 'src/a.js', line: 1, what: 'a fault in src/a.js', howItFails: 'it gives the wrong value', confidence: 'high', severity: 'high' }] },
    fix: { 'src/a.js': 'module.exports = 2; // fixed\n' },
  }));
  assert.equal(done.result.ok, true, JSON.stringify(done.result));

  // The build round and the review fix each ask for a targeted file, and each names it in the folder of the feature.
  const targetedIn = (prompt) => prompt.replace(/\\/g, '/').match(/[^\s`"']*targeted[\w-]*\.txt/g) || [];
  for (const label of [/^attempt-|:attempt-/, /^review-fix:/]) {
    assert.ok(done.calls.some((c) => label.test(c.label) && targetedIn(c.prompt).length > 0), `no prompt of ${label} asks for a targeted file: ${done.labels().join(', ')}`);
  }
  for (const call of done.calls) {
    for (const named of targetedIn(call.prompt)) assert.ok(named.includes('.ultimate-workflow/run/f/'), `the prompt of ${call.label} names ${named}`);
  }

  const output = resultFile(world, done.result);
  const finish = world.cli(['run-finish', '--output', output, '--plan', world.planFile]);
  assert.ok(finish.json && finish.json.ok === true, finish.stdout + finish.stderr);
  assert.equal(fs.readFileSync(runFile(world, 'f', 'run.result.json'), 'utf8'), fs.readFileSync(output, 'utf8'));
  noneDirectlyInRun(world, 'run-finish');
});

/** Every file and link under `dir` with its content, but for git's own folder and `.ultimate-workflow/run/`. */
function filesOutsideRun(dir, at = '', out = {}) {
  for (const entry of fs.readdirSync(path.join(dir, at), { withFileTypes: true })) {
    const rel = at ? `${at}/${entry.name}` : entry.name;
    if (entry.name === '.git' || rel === '.ultimate-workflow/run') continue;
    if (entry.isDirectory()) filesOutsideRun(dir, rel, out);
    else out[rel] = entry.isSymbolicLink() ? `link ${fs.readlinkSync(path.join(dir, rel))}` : fs.readFileSync(path.join(dir, rel), 'utf8');
  }
  return out;
}

/** `script`, `run-start` and `run-finish` with this feature: each is refused with a reason that matches, and writes nothing outside. */
function refusesFeature(world, feature, reason, after = () => {}) {
  const args = path.join(world.root, 'args.json');
  fs.writeFileSync(args, JSON.stringify({ plan: world.planFile, feature }));
  const output = resultFile(world, { ok: false, feature, error: 'stopped for the test' });
  const top = fs.readdirSync(world.root).sort();
  const before = filesOutsideRun(world.main.dir);
  for (const argv of [
    ['script', '--phase', 'run', '--args-file', args],
    ['run-start', '--plan', world.planFile, '--feature', feature],
    ['run-finish', '--output', output],
  ]) {
    const label = `${argv[0]} with the feature ${feature}`;
    const r = world.cli(argv);
    assert.notEqual(r.status, 0, `${label} is not refused:\n${r.stdout}${r.stderr}`);
    assert.match(`${r.stdout}${r.stderr}`, reason, label);
    assert.deepEqual(filesOutsideRun(world.main.dir), before, `${label}: a file outside .ultimate-workflow/run/ changed`);
    assert.deepEqual(fs.readdirSync(world.root).sort(), top, `${label}: something was made beside the repository`);
    after(label);
  }
}

test('a feature or path that leaves the run folder is refused', () => {
  const world = runWorld();
  for (const feature of ['..', 'a/../../x', path.join(world.root, 'absolute')]) refusesFeature(world, feature, /feature/i);

  // The folder of the feature is a link to another place.
  const linked = runWorld();
  const elsewhere = path.join(linked.root, 'elsewhere');
  fs.mkdirSync(elsewhere);
  fs.mkdirSync(runFile(linked), { recursive: true });
  fs.symlinkSync(elsewhere, runFile(linked, 'f'), 'junction');
  refusesFeature(linked, 'f', /\blink\b/i, (label) => assert.deepEqual(fs.readdirSync(elsewhere), [], `${label}: a file was written through the link`));
});

// PLAN-flow-fixes items 1 and 3 (2026-10-29).

// 4.1.1: related tests while iterating, the full suite once at green.
test('T24 build: with a test_command the rounds run verify.js and --full at green; green needs the full run', async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'PLAN-x.md'), '---\ntest_command: npm test\n---\n# plan\n');
  const g = put(dir, 'build.args.json', { plan: 'PLAN-x.md', verify: 'echo injected' });
  const r = cli(dir, 'script', '--phase', 'build', '--args-file', g, '--file', `briefs=${put(dir, 'briefs.json', [])}`);
  assert.equal(r.status, 0, r.stderr);
  const text = fs.readFileSync(JSON.parse(r.stdout).scriptPath, 'utf8');
  const embedded = JSON.parse(/const EMBEDDED_ARGS = (.*)/.exec(text)[1]);
  assert.match(embedded.verify, /^node ".*\/hooks\/verify\.js" --plan "PLAN-x\.md"$/, 'chosen in code, a typed one replaced');
  assert.ok(!embedded.verify.includes('\\'), 'forward slashes only');

  const build = path.join(PLUGIN, 'phases', 'build.js');
  const wrote = { filesWritten: ['a.test.js'], testsFailAsExpected: true, testCommand: 'npm test', summary: 's' };
  const run = async (attempt) => loadWorkflow(build)({ plan: 'PLAN-x.md', verify: embedded.verify, briefs: [] }, async (c) => {
    if (c.label === 'write-tests') return wrote;
    if (c.label.startsWith('attempt-')) return attempt;
    if (c.label.startsWith('diagnose-')) return { cause: 'c', signature: 'same', suggestedFix: 'f', confidence: 'high' };
    return null;
  });
  const ok = await run({ green: true, fullSuiteGreen: true, filesChanged: ['a.js'], summary: 's' });
  assert.equal(ok.result.green, true);
  assert.match(ok.calls.find((c) => c.label === 'attempt-1').prompt, /--full\` once/);
  const narrow = await run({ green: true, fullSuiteGreen: false, filesChanged: ['a.js'], summary: 's' });
  assert.notEqual(narrow.result.green, true, 'related-only green is not green');

  // no test_command in the plan: no verify, the old full command each round
  fs.writeFileSync(path.join(dir, 'PLAN-x.md'), '---\nplan_confirmed: true\n---\n');
  const r2 = cli(dir, 'script', '--phase', 'build', '--args-file', g, '--file', `briefs=${put(dir, 'briefs.json', [])}`);
  const e2 = JSON.parse(/const EMBEDDED_ARGS = (.*)/.exec(fs.readFileSync(JSON.parse(r2.stdout).scriptPath, 'utf8'))[1]);
  assert.equal(e2.verify, undefined);
});
