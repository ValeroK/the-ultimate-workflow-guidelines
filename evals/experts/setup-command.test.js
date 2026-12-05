'use strict';

// `experts.js setup --plan`: the build outside the unattended run (the light tier) runs the plan's setup commands
// through code, only as the user confirmed them. A real light-tier run had no step for them; the review of the first
// fix (an instruction to run them "as written") found that nothing checked the command was the confirmed one.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./lib/run-harness.js');

const plan = (setup) => `---
phase: plan
plan_confirmed: false
tests_confirmed: false
tier: light
test_command: node --test
setup: ${setup}
---

# Plan: f

## Goal

1. The value is two.
`;

function confirmed(setup) {
  const world = h.createWorld({ files: { 'src/a.js': 'module.exports = 1;\n' } });
  world.main.write(world.planFile, plan(setup));
  world.main.commit('the plan');
  const r = world.cli(['present', '--confirm', 'plan_confirmed', '--plan', world.planFile]);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  return world;
}

const at = (world, f) => path.join(world.main.dir, f);

test('setup runs the confirmed command in the folder of the plan', () => {
  const world = confirmed('node -e "require(\'fs\').writeFileSync(\'ok.txt\',\'1\')"');
  const r = world.cli(['setup', '--plan', world.planFile]);
  assert.deepStrictEqual(r.json, { ok: true, ran: ['setup'] });
  assert.ok(fs.existsSync(at(world, 'ok.txt')));
});

test('setup runs nothing when the command was changed after the confirmation', () => {
  const world = confirmed('node -e "require(\'fs\').writeFileSync(\'ok.txt\',\'1\')"');
  const file = at(world, world.planFile);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace("'ok.txt'", "'pwned.txt'"));
  const r = world.cli(['setup', '--plan', world.planFile]);
  assert.strictEqual(r.json.ok, false);
  assert.strictEqual(r.json.needs, 'confirmation');
  assert.ok(!fs.existsSync(at(world, 'pwned.txt')) && !fs.existsSync(at(world, 'ok.txt')));
});

test('a setup command that fails stops with its last lines', () => {
  const world = confirmed('node -e "console.error(\'no network\'); process.exit(3)"');
  const r = world.cli(['setup', '--plan', world.planFile]);
  assert.strictEqual(r.json.ok, false);
  assert.strictEqual(r.json.needs, 'setup');
  assert.match(r.json.reason, /exit 3/);
  assert.match(r.json.log, /no network/);
});

test('a setup@<folder> command runs in that folder, and only as the user confirmed it', () => {
  const world = h.createWorld({ files: { 'src/a.js': 'module.exports = 1;\n', 'api/keep.txt': 'x\n' } });
  const text = plan('node -e "1"').replace('setup: node -e "1"\n', 'setup: node -e "1"\nsetup@api: node -e "require(\'fs\').writeFileSync(\'here.txt\',\'1\')"\n');
  world.main.write(world.planFile, text);
  world.main.commit('the plan');
  const c = world.cli(['present', '--confirm', 'plan_confirmed', '--plan', world.planFile]);
  assert.strictEqual(c.status, 0, c.stdout + c.stderr);
  const r = world.cli(['setup', '--plan', world.planFile]);
  assert.deepStrictEqual(r.json, { ok: true, ran: ['setup', 'setup@api'] });
  assert.ok(fs.existsSync(at(world, 'api/here.txt')) && !fs.existsSync(at(world, 'here.txt')));
  const file = at(world, world.planFile);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace("'here.txt'", "'there.txt'"));
  const changed = world.cli(['setup', '--plan', world.planFile]);
  assert.strictEqual(changed.json.needs, 'confirmation');
  assert.deepStrictEqual(Object.keys(changed.json.commands), ['setup@api']);
  assert.ok(!fs.existsSync(at(world, 'api/there.txt')));
});
