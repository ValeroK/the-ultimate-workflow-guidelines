'use strict';

// card-add on the real, confirmed plan of Run 3 (fixtures/real-plans/run3-PLAN-swiss-franc-prices.md): the CLI adds a card with
// no experts line and leaves the hash of every existing card as at the confirmation. plan.md points at planNameOf.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./lib/run-harness.js');

const REAL = fs.readFileSync(path.join(__dirname, 'fixtures', 'real-plans', 'run3-PLAN-swiss-franc-prices.md'), 'utf8');
const experts = require(h.CLI);
const cardsLib = require(path.join(h.PLUGIN, 'experts', 'cards.js'));
const { planNameOf } = require(path.join(h.PLUGIN, 'hooks', 'lib', 'plan-confirm.js'));

let added;
function addExtra() {
  if (added) return added;
  const world = h.createWorld({ plan: REAL });
  const r = world.cli(['card-add', '--plan', world.planFile, '--name', 'extra', '--title', 'an extra card', '--paths', 'src/extra.py']);
  added = { r, text: fs.readFileSync(path.join(world.main.dir, world.planFile), 'utf8') };
  return added;
}

test('card-add on the real Run 3 plan exits 0 and the plan gains the card with no experts line', () => {
  const { r, text } = addExtra();
  assert.strictEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.strictEqual(r.json.ok, true);
  const card = cardsLib.findCard(text, 'extra');
  assert.deepStrictEqual(card.paths, ['src/extra.py']);
  assert.strictEqual(card.experts, undefined);
  const block = text.slice(text.indexOf('- extra:')).split(/\n(?=- |## )/)[0];
  assert.ok(/paths: src\/extra\.py/.test(block), `the new card block:\n${block}`);
  assert.ok(!/experts:/.test(block), `no experts line in the new card:\n${block}`);
});

test('after that card-add, only the new card is added and every existing card hashes as at its confirmation', () => {
  const { text } = addExtra();
  assert.deepStrictEqual(experts.cardsChanged(text), { added: ['extra'], changed: [] });
});

test('plan.md names planNameOf, and plan-confirm.js exports one that names the Run 3 title plan file', () => {
  const doc = fs.readFileSync(path.join(h.PLUGIN, 'commands', 'plan.md'), 'utf8');
  assert.ok(doc.includes('`planNameOf`'), 'plan.md names planNameOf');
  assert.strictEqual(typeof planNameOf, 'function');
  const title = /^# +(.+?)\s*$/m.exec(REAL)[1];
  assert.strictEqual(planNameOf(title), 'PLAN-swiss-franc-prices-in-parse-price.md');
});
