'use strict';

// A lost or cut answer of card-close and of park (card v-answers). The run script and every command are real, in temporary
// repositories; only the model roles are fakes. The fault is made where it happens: in what the command runner copies back,
// and in the saved answer in the card folder.

const test = require('node:test');
const assert = require('node:assert');
const { h, work, worldOf, entryOf, source } = require('./lib/holds-loop-world.js');
const cardsLib = require('../../.cursor-plugin/ultimate-workflow/experts/cards.js');

const CARD_A = '.ultimate-workflow/run/f/cards/a';
const garbled = '{"ok":tr';
const cut = (outputs, re) => outputs.map((o) => (re.test(o.command) ? { ...o, output: garbled } : o));

/** A relay that loses the answer of the first command that `re` matches: its line is cut and its saved file is gone. */
const loseFirst = (world, re, savedFile) => {
  let lost = false;
  return (step, outputs) => {
    if (lost || !outputs.some((o) => re.test(o.command))) return outputs;
    lost = true;
    assert.ok(world.main.exists(savedFile), `the command saved ${savedFile}, so removing it loses something`);
    world.main.remove(savedFile);
    return cut(outputs, re);
  };
};

/** The implementer of card a writes its code and returns nothing, so the card is parked with its work in the tree. */
const unfinishedA = (agent) => {
  if (agent.who !== 'a' || agent.role !== 'attempt-1') return undefined;
  agent.edit(work('a').code);
  return null;
};
const bothCards = () => h.standardModels({ cards: { a: work('a'), b: work('b') }, override: unfinishedA });

const sent = (done, re) => done.commands.filter((c) => re.test(c.command));
const parkedBranches = (world) => world.main.git('for-each-ref', '--format=%(refname:short)', 'refs/heads/uw/parked/f/').split('\n').filter(Boolean);
const reportOf = (world, done) => world.main.read(world.finish(done.result).report);

test('a lost close of finished work ends as committed', async () => {
  const world = worldOf(['a', 'b']);
  const started = world.start();
  const base = world.main.head();
  const done = await world.run(started, h.standardModels({ cards: { a: work('a'), b: work('b') } }), { relay: loseFirst(world, / card-close .*--card a /, `${CARD_A}/close.json`) });

  assert.strictEqual(sent(done, / card-close .*--card a /).length, 2, 'the answer was lost, so card-close was asked one more time');
  const a = entryOf(done, 'a');
  assert.strictEqual(a.status, 'committed', done.result.summary);
  const made = world.main.git('log', '--format=%H %s', `${base}..uw/run/f`).split('\n').filter((l) => / card a: /.test(l));
  assert.strictEqual(made.length, 1, `one commit for card a on the run branch: ${made.join(' | ')}`);
  const sha = made[0].split(' ')[0];
  assert.ok(a.commit && sha.startsWith(a.commit), `the card has the commit that git has: ${a.commit} and ${sha}`);
  assert.strictEqual(world.main.show(sha, 'src/a.js'), source(2));
  assert.deepStrictEqual(parkedBranches(world), [], 'nothing is parked');
  assert.strictEqual(sent(done, / park --plan /).length, 0);
  assert.strictEqual(entryOf(done, 'b').status, 'committed', done.result.summary);
});

test('an agent that ends without its answer parks its card and the run goes on', async () => {
  const world = worldOf(['a', 'b']);
  const stopped = (agent) => {
    if (agent.who !== 'a' || agent.role !== 'attempt-1') return undefined;
    agent.edit(work('a').code);
    throw h.HOST_NO_ANSWER;
  };
  const done = await world.run(world.start(), h.standardModels({ cards: { a: work('a'), b: work('b') }, override: stopped }));

  const a = entryOf(done, 'a');
  assert.strictEqual(a.status, 'parked', done.result.summary);
  assert.strictEqual(world.main.show(a.branch, 'src/a.js'), source(2), `the branch ${a.branch} holds the code of card a`);
  assert.strictEqual(entryOf(done, 'b').status, 'committed', done.result.summary);
});

test('a lost park is asked one more time and the run goes on', async () => {
  const world = worldOf(['a', 'b']);
  const done = await world.run(world.start(), bothCards(), { relay: loseFirst(world, / park --plan /, `${CARD_A}/park.json`) });

  assert.strictEqual(sent(done, / park --plan /).length, 2, 'the park was asked one more time');
  const a = entryOf(done, 'a');
  assert.strictEqual(a.status, 'parked', done.result.summary);
  assert.strictEqual(a.parkOk, true, a.parkError);
  assert.ok(parkedBranches(world).includes(a.branch), `the branch ${a.branch} exists`);
  assert.strictEqual(world.main.show(a.branch, 'src/a.js'), source(2), `the branch ${a.branch} holds the code of card a`);
  assert.strictEqual(world.main.show(a.branch, 'test/a.test.js'), work('a').tests['test/a.test.js'], `the branch ${a.branch} holds the test of card a`);
  assert.strictEqual(cardsLib.findCard(world.main.read(world.planFile), 'a').parked.branch, a.branch, 'the plan names the same branch');
  // The plan counts as clean: card-commit of the last card writes its commit into it after the commit.
  assert.deepStrictEqual(world.main.status().filter((l) => !l.endsWith(' PLAN-f.md')), [], 'the tree is clean');
  assert.strictEqual(entryOf(done, 'b').status, 'committed', done.result.summary);
});

test('a park that fails two times stops with the real reason', async () => {
  const world = worldOf(['a', 'b']);
  const started = world.start();
  // With a branch of this name git refuses every branch below it, so every parked branch.
  world.main.git('branch', 'uw/parked');
  const done = await world.run(started, bothCards());

  const parks = sent(done, / park --plan /);
  assert.strictEqual(parks.length, 2, 'the park failed, was asked one more time, and no third');
  const ofGit = /cannot lock ref 'refs\/heads\/uw\/parked\/f\/a'/;
  assert.match(String(done.result.stopped), ofGit);
  assert.doesNotMatch(String(done.result.stopped), /undefined/);
  const report = reportOf(world, done);
  // The report escapes what it quotes; the backslashes are not part of git's words.
  assert.match(report.replace(/\\/g, ''), ofGit);
  assert.doesNotMatch(report, /undefined/);
  assert.strictEqual(entryOf(done, 'b').status, 'not started', done.result.summary);
  assert.strictEqual(world.main.read('src/a.js'), source(2), 'the code of card a is still in the tree');
  assert.strictEqual(world.main.read('test/a.test.js'), work('a').tests['test/a.test.js'], 'the test of card a is still in the tree');
});

test('a park that gives no readable answer two times says that it is not proven', async () => {
  const world = worldOf(['a', 'b']);
  const done = await world.run(world.start(), bothCards(), { relay: (step, outputs) => cut(outputs, / (park --plan|answer-read) /) });

  assert.strictEqual(sent(done, / park --plan /).length, 2);
  const stopped = String(done.result.stopped);
  assert.match(stopped, /card a\b/);
  assert.match(stopped, /could not be proven/);
  assert.doesNotMatch(stopped, /undefined|uw\/parked\//);
  const a = entryOf(done, 'a');
  assert.strictEqual(a.parkOk, false);
  assert.strictEqual(a.branch, null, 'no branch is claimed');
  assert.doesNotMatch(reportOf(world, done), /undefined/);
  assert.strictEqual(entryOf(done, 'b').status, 'not started', done.result.summary);
});
