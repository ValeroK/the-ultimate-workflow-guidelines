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

test('the per-section and per-card comparison is gone: no partsOf, partChanges or cardsChanged export', () => {
  const confirmLib = require(path.join(h.PLUGIN, 'lib', 'confirm.js'));
  for (const name of ['partsOf', 'partChanges']) assert.strictEqual(confirmLib[name], undefined, `confirm.js exports ${name}`);
  assert.strictEqual(experts.cardsChanged, undefined, 'experts.js exports cardsChanged');
});

test('rule 8 in holds.js and in holds.md names no cards notice and no changed-since report', () => {
  const { rowOf } = require(path.join(h.PLUGIN, 'lib', 'holds.js'));
  const md = fs.readFileSync(path.join(h.PLUGIN, 'memory', 'holds.md'), 'utf8');
  const cell = md.split('\n').filter((l) => /^\| 8 \|/.test(l));
  assert.strictEqual(cell.length, 1, 'one rule 8 row in holds.md');
  const fromMd = cell[0].replace(/^\| 8 \| /, '').replace(/ \|$/, '');
  const row = rowOf(8);
  const banned = /\bcards?\b|changed since|lists other plan changes|The report lists/i;
  assert.doesNotMatch(row.agent, banned, 'holds.js agent text');
  assert.doesNotMatch(row.user, banned, 'holds.js user text');
  assert.doesNotMatch(fromMd, banned, 'holds.md rule 8 text');
  // Both still say what stops: goals, needs, a command the run executes, or a big question.
  for (const text of [row.agent, fromMd]) assert.match(text, /goals/);
  for (const text of [row.agent, fromMd]) assert.match(text, /needs/);
  for (const text of [row.agent, fromMd]) assert.match(text, /big question/);
});

test('plan.md names planNameOf, and plan-confirm.js exports one that names the Run 3 title plan file', () => {
  const doc = fs.readFileSync(path.join(h.PLUGIN, 'commands', 'plan.md'), 'utf8');
  assert.ok(doc.includes('`planNameOf`'), 'plan.md names planNameOf');
  assert.strictEqual(typeof planNameOf, 'function');
  const title = /^# +(.+?)\s*$/m.exec(REAL)[1];
  assert.strictEqual(planNameOf(title), 'PLAN-swiss-franc-prices-in-parse-price.md');
});
