'use strict';

// Batch 2, texts: one Gotchas file. Code resolves it (AGENTS.md if it exists, else CLAUDE.md) and the plan reader, the harvest
// and the run's harvest are told that file, so a project whose CLAUDE.md is the `@AGENTS.md` stub is read right.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { loadWorkflow } = require('../security-expert/lib/run-workflow.js');
const tmpDirs = require('./lib/tmp-dirs.js');
const h = require('./lib/run-harness.js');

const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const EXPERTS = path.join(PLUGIN, 'experts', 'experts.js');
const plan = loadWorkflow(path.join(PLUGIN, 'phases', 'plan.js'));
const harvest = loadWorkflow(path.join(PLUGIN, 'phases', 'harvest.js'));

const embedded = (dir, phase, argsFile) => {
  const r = spawnSync(process.execPath, [EXPERTS, 'script', '--phase', phase, ...(argsFile ? ['--args-file', argsFile] : [])], { cwd: dir, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(/^const EMBEDDED_ARGS = (.*)$/m.exec(fs.readFileSync(JSON.parse(r.stdout).scriptPath, 'utf8'))[1]);
};

test('gotchas file: code resolves AGENTS.md first, then CLAUDE.md, and embeds it for plan and harvest', () => {
  const dir = tmpDirs.make('uw-gotchas-');
  fs.writeFileSync(path.join(dir, 'CLAUDE.md'), '@AGENTS.md\n');
  assert.equal(embedded(dir, 'plan').gotchasFile, 'CLAUDE.md', 'only CLAUDE.md exists');
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# Rules\n');
  assert.equal(embedded(dir, 'plan').gotchasFile, 'AGENTS.md');
  assert.equal(embedded(dir, 'harvest').gotchasFile, 'AGENTS.md');
});

test('gotchas file: the plan docs reader and both harvest prompts name the resolved file, not CLAUDE.md', async () => {
  const slice = { slice: 's', patterns: [], reusable: [], constraints: [], notCovered: 'n' };
  const { calls } = await plan({ feature: 'x', available: [], gotchasFile: 'AGENTS.md', projectFiles: { docs: ['CLAUDE.md', 'AGENTS.md'], readme: false, memory: false } }, (c) => (c.label === 'synthesise' ? { planMarkdown: '---\nplan_confirmed: false\n---\n# P\n', openQuestions: [], deviations: [] } : slice));
  assert.match(calls.find((c) => c.label === 'project-docs').prompt, /"## Gotchas" section of AGENTS\.md/);

  const got = await harvest({ scope: 'a feature', gotchasFile: 'AGENTS.md' }, (c) => (c.label === 'existing' ? { gotchas: [], topicals: [], notes: '' } : { candidates: [{ lesson: 'Beware x', source: 's', evidence: 'e' }], proposals: [], discarded: [] }));
  const prompts = got.calls.map((c) => c.prompt).join('\n');
  assert.match(got.calls.find((c) => c.label === 'existing').prompt, /"## Gotchas" section of AGENTS\.md/);
  assert.match(prompts, /a Gotcha in AGENTS\.md/);
  assert.doesNotMatch(prompts, /Gotcha in CLAUDE\.md|section of CLAUDE\.md/);
});

test('gotchas file: the run harvest prompt names the resolved file', async () => {
  const world = h.createWorld({ files: { 'src/a.js': 'module.exports = 1;\n', 'CLAUDE.md': '@AGENTS.md\n', 'AGENTS.md': '# Rules\n\n## Gotchas\n' }, plan: h.planText({ front: { test_command: 'node --test', test_related_command: 'node --test {tests}' }, cards: [{ name: 'a', paths: ['src/a.js', 'test/a.test.js'] }] }) });
  const done = await world.run(world.start(), h.standardModels({ cards: { a: { tests: { 'test/a.test.js': "const test = require('node:test');\nconst assert = require('node:assert');\ntest('a is 2', () => assert.strictEqual(require('../src/a.js'), 2));\n" }, code: { 'src/a.js': 'module.exports = 2;\n' } } } }));
  const call = done.calls.find((c) => c.label === 'harvest');
  assert.ok(call, 'the run harvests');
  assert.match(call.prompt, /"## Gotchas" of AGENTS\.md/);
  assert.match(call.prompt, /Gotcha \(path AGENTS\.md\)/);
  assert.doesNotMatch(call.prompt, /or CLAUDE\.md/);
});
