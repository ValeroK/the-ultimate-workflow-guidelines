'use strict';
// The shared expert protocol: one file, read first by every expert at every stage it is run,
// and kept small because every expert call pays for it.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const read = (...p) => fs.readFileSync(path.join(PLUGIN, ...p), 'utf8');

test('the protocol exists and is small: every expert call pays for it', () => {
  const p = read('experts', 'protocol.md');
  assert.ok(Buffer.byteLength(p) <= 2560, `protocol.md is ${Buffer.byteLength(p)} bytes`);
});

const { spawnSync } = require('node:child_process');
const { loadWorkflow } = require('../security-expert/lib/run-workflow.js');
const ex = require(path.join(PLUGIN, 'experts', 'experts.js'));

test('experts.js sends the protocol with the skills at plan and tests', () => {
  const cli = path.join(PLUGIN, 'experts', 'experts.js');
  const plan = spawnSync(process.execPath, [cli, 'skills', '--stage', 'plan'], { encoding: 'utf8' });
  assert.equal(plan.status, 0, plan.stderr);
  assert.equal(JSON.parse(plan.stdout)._protocol, read('experts', 'protocol.md').trim());
});

test('review.js: an expert gets the protocol text in its prompt; a plain lens does not', async () => {
  const available = ex.list(PLUGIN).experts;
  const args = { available, experts: ['developer'], diffFile: '.ultimate-workflow/review.diff', expertsDir: '/p/experts', skills: { _protocol: 'MARKER-PROTOCOL rules' } };
  const clean = (call) => (call.label === 'recheck' ? { experts: [] } : { findings: [], lensVerdict: `clean through ${call.label}` });
  const { calls } = await loadWorkflow(path.join(PLUGIN, 'phases', 'review.js'))(args, clean);
  const dev = calls.find((c) => c.label === 'developer');
  assert.match(dev.prompt, /THE PROTOCOL every expert follows:\nMARKER-PROTOCOL/);
  assert.ok(!dev.prompt.includes('protocol.md first'), 'pasted, so not also told to open it');
  assert.ok(!calls.find((c) => c.label === 'correctness').prompt.includes('MARKER-PROTOCOL'), 'the plain reviewer, the baseline arm, is unchanged');
});

test('plan.js: the protocol entry is not offered as an expert\'s skills', async () => {
  const available = ex.list(PLUGIN).experts;
  let asked = null;
  await loadWorkflow(path.join(PLUGIN, 'phases', 'plan.js'))({ feature: 'add a retry', available, expertsDir: '/p/experts', skills: { _protocol: 'MARKER-PROTOCOL' } }, (call) => {
    if (!asked) asked = call;
    return { experts: [], skills: [] };
  });
  assert.ok(asked && !asked.prompt.includes('MARKER-PROTOCOL'), 'the selection call is not offered the protocol');
});
