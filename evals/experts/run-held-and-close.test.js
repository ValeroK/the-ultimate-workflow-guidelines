'use strict';

// Two faults of the Cortex M0b run (2026-12-11): a card-close that ran a second time after the card was committed parked
// the committed card, and a bare --resume ran a card that was held for the user's decision again from its tests, before
// the user had decided. The run script and every command are real, in temporary repositories; only the model roles are fakes.

const test = require('node:test');
const assert = require('node:assert');
const { h, work, worldOf, entryOf } = require('./lib/holds-loop-world.js');
const cardsLib = require('../../.cursor-plugin/ultimate-workflow/experts/cards.js');

test('card-close that runs a second time in the same session gives the answer of the first, and commits and parks nothing', async () => {
  const world = worldOf(['a']);
  const done = await world.run(world.start(), h.standardModels({ cards: { a: work('a') } }));
  assert.deepStrictEqual(done.result.counts, { committed: 1 }, done.result.summary);
  const close = done.commands.find((c) => c.label === 'a:close' && / card-close /.test(c.command));
  assert.ok(close, done.commands.map((c) => c.label).join(' '));
  const first = JSON.parse(close.line);
  const head = world.main.head();
  const plan = world.main.read(world.planFile);
  const again = world.sh(close.command);
  assert.ok(again.json, again.stdout + again.stderr);
  assert.strictEqual(again.json.ok, true, again.line);
  assert.deepStrictEqual(again.json.commit, first.commit, 'the same commit');
  assert.strictEqual(world.main.head(), head, 'no second commit');
  assert.strictEqual(world.main.read(world.planFile), plan, 'the plan is as the first close left it');
});

const MAJOR = 'MARK-moved the cache to another service';

test('a bare --resume keeps a card held for the user\'s decision held, and runs the other open cards', async () => {
  const world = worldOf(['a', 'b']);
  const first = await world.run(world.start(), h.standardModels({
    cards: { a: work('a'), b: work('b') },
    override: (agent) => {
      if (agent.who !== 'a' || agent.role !== 'attempt-1') return undefined;
      agent.edit(work('a').code);
      return h.built(agent.verify(), ['src/a.js'], { decisions: [{ what: MAJOR, major: true }] });
    },
  }));
  assert.strictEqual(entryOf(first, 'a').status, 'needs-decision', first.result.summary);
  const held = () => cardsLib.findCard(world.main.read(world.planFile), 'a');
  assert.match(String(held().decision), /MARK-moved the cache/);
  const branch = held().parked.branch;

  const done = await world.run(world.start({ resume: true }), h.standardModels({ cards: { b: work('b') } }));
  assert.deepStrictEqual(done.labels().filter((l) => /^a:/.test(l)), [], 'card a is not built again');
  const a = done.result.cards.find((c) => c.card === 'a');
  assert.strictEqual(a.status, 'needs-decision', done.result.summary);
  assert.strictEqual(done.result.cards.filter((c) => c.card === 'a').length, 1, 'listed once');
  assert.ok(!(done.result.earlier || []).some((e) => e.card === 'a'), 'and not again as a card of an earlier run');
  assert.match(done.result.summary, /NEED YOUR DECISION/);
  assert.match(String(held().decision), /MARK-moved the cache/, 'the decision waits for the user');
  assert.strictEqual(held().parked.branch, branch, 'the held work stays on its branch');
  assert.match(held().status, /^needs-decision /);
});
