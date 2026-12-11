'use strict';

// The repair loop of a card stops at once on a fix that only a person can make, and after two rounds in a row with no test
// run that code can read and no file change. Seen in the Cortex M0b run (2026-12-11): card b.13.ci ran 5 rounds against a
// refused edit of .claude/settings.json, and card v.hello ran 3 rounds against a container that the run may not recreate.
// Both ended with "verify.js recorded no failed run", and the action the person had to take was buried in round text.
//
// What is real: the run script, every command it runs (loop-step, park, verify.js) and git, in temporary repositories
// (lib/run-harness.js). Only the model roles are fakes.

const test = require('node:test');
const assert = require('node:assert');
const { h, card, testOf, work, worldOf, entryOf, rounds, step, plainWorld, fails, promptOf } = require('./lib/holds-loop-world.js');
const cardsLib = require('../../.cursor-plugin/ultimate-workflow/experts/cards.js');

const SETTINGS = 'edit .claude/settings.json: remove "Read(./.env.*)" from permissions.deny (the edit was refused by the permission classifier)';
const RECREATE = 'run `docker compose -f cortex/local/compose.yaml -f hello/compose.cortex.yaml up -d --force-recreate hello-api`, then resume the card';
const NOT_READ = /verify did not run or could not read the failing tests/;

// ---- loop-step ----------------------------------------------------------------------------------

test('a round with no failed run of verify.js says that verify did not run or could not read the failing tests', () => {
  const world = plainWorld();
  const r = step(world, { round: 1 });
  assert.strictEqual(r.outcome, 'continue', JSON.stringify(r));
  assert.match(String(r.unreadable), NOT_READ);
});

test('two rounds in a row with no readable run and no file change stop the card at the second', () => {
  assert.deepStrictEqual(rounds([null, null], { unchanged: true }), ['continue', 'decision']);
  const world = plainWorld();
  step(world, { round: 1 });
  const second = step(world, { round: 2, unchanged: true });
  assert.strictEqual(second.outcome, 'decision');
  assert.match(second.reason, /round 2 changed no file/);
  assert.match(second.reason, NOT_READ);
  // A round that changed a file goes on as before: the count of unreadable rounds still ends such a loop at 5.
  assert.deepStrictEqual(rounds([null, null, null]), ['continue', 'analyse', 'continue']);
  // A round with readable names between two unreadable ones is no repeat.
  assert.deepStrictEqual(rounds([null, ['one'], null], { unchanged: true }), ['continue', 'continue', 'analyse']);
});

// ---- the run ------------------------------------------------------------------------------------

/** One card `a` whose code rounds answer as `attempt(n, agent)` says and whose diagnoses answer as `diagnose(n)` says. */
async function runOf(attempt, diagnose = () => ({ cause: 'wrong', signature: 's', suggestedFix: 'fix', confidence: 'low', kind: 'fix' })) {
  const world = worldOf(['a']);
  const done = await world.run(world.start(), h.standardModels({
    cards: { a: work('a') },
    override: (agent) => {
      const n = /^attempt-(\d+)$/.exec(agent.role);
      if (agent.who === 'a' && n) return attempt(Number(n[1]), agent);
      const d = /^diagnose-(\d+)$/.exec(agent.role);
      if (agent.who === 'a' && d) return diagnose(Number(d[1]));
      return undefined;
    },
  }), { maxCalls: 60 });
  return { world, done, entry: entryOf(done, 'a') };
}
const statusOf = (world) => cardsLib.findCard(world.main.read(world.planFile), 'a').status;

test('a code round that names an action only a person can take stops the card at once, and the status names the action', async () => {
  const { world, done, entry } = await runOf((n, agent) => fails(agent, n === 1 ? ['the example env file is readable'] : null, 'the edit of the settings file was refused', { humanAction: SETTINGS }));
  assert.ok(!done.labels().includes('a:diagnose-1'), done.labels().join(' '));
  assert.ok(!done.labels().includes('a:attempt-2'), done.labels().join(' '));
  assert.strictEqual(entry.status, 'needs-decision', done.result.summary);
  assert.match(entry.reason, /^needs a person: edit \.claude\/settings\.json/);
  assert.match(statusOf(world), /^needs-decision \S+; needs a person: edit \.claude\/settings\.json/);
  assert.match(entry.action, /--resume a$/, 'the card resumes with its work once the person acted');
  // The code round is told how to say it.
  assert.match(promptOf(done, 'a:attempt-1'), /humanAction/);
});

test('a diagnosis that names an action only a person can take stops the card before the next round', async () => {
  const { world, done, entry } = await runOf(
    (n, agent) => fails(agent, ['the greet flow runs recorded'], 'red'),
    () => ({ cause: 'the container is stale', signature: 's', suggestedFix: 'recreate it', confidence: 'high', kind: 'env', humanAction: RECREATE })
  );
  assert.ok(done.labels().includes('a:diagnose-1'), done.labels().join(' '));
  assert.ok(!done.labels().includes('a:attempt-2'), 'no round repairs what only a person may do');
  assert.strictEqual(entry.status, 'needs-decision', done.result.summary);
  assert.match(entry.reason, /^needs a person: run `docker compose /);
  assert.match(statusOf(world), /needs a person: run `docker compose/);
  assert.match(promptOf(done, 'a:diagnose-1'), /humanAction/);
});

test('two code rounds with no readable run and no file change stop the card after the second, with that reason', async () => {
  const { done, entry } = await runOf((n, agent) => fails(agent, null, `round ${n} changed nothing`, { unchanged: n > 1 }));
  assert.ok(done.labels().includes('a:attempt-2') && !done.labels().includes('a:attempt-3'), done.labels().join(' '));
  assert.strictEqual(entry.status, 'needs-decision', done.result.summary);
  assert.match(entry.reason, /round 2 changed no file/);
  assert.match(entry.reason, NOT_READ);
});

test('a failing full run whose diagnosis names an action only a person can take gets no fix round, and the stop names the action', async () => {
  const world = worldOf(['a'], { files: { 'test/full.test.js': testOf('a', 1) }, cards: [card('a', { paths: ['src/a.js', 'test/a.test.js'] })] });
  const done = await world.run(world.start(), h.standardModels({
    cards: { a: work('a') },
    override: (agent) => {
      if (/^full-suite/.test(agent.who) && agent.role === 'diagnose') return { cause: 'a protected file', signature: 'full', suggestedFix: 'edit it', confidence: 'high', kind: 'fix', humanAction: SETTINGS };
      if (/^full-suite/.test(agent.who) && agent.role === 'attempt-1') return { cause: 'x' };
      return undefined;
    },
  }), { maxCalls: 120 });
  assert.ok(!done.labels().some((l) => /^full-suite[^:]*:fix-\d+$/.test(l)), done.labels().join(' '));
  assert.match(done.result.summary, /FULL SUITE NOT GREEN/);
  assert.match(done.result.summary, /needs a person: edit \.claude\/settings\.json/);
});

test('two cards in a row stopped for the same action of a person stop the run, though their rounds differ', async () => {
  const world = worldOf(['a', 'b', 'c']);
  const done = await world.run(world.start(), h.standardModels({
    cards: { a: work('a'), b: work('b'), c: work('c') },
    override: (agent) => {
      const n = /^attempt-(\d+)$/.exec(agent.role);
      if (!n || agent.who === 'c') return undefined;
      return fails(agent, [`${agent.who} fails in round ${n[1]}`], `refused for ${agent.who}`, { humanAction: SETTINGS });
    },
  }), { maxCalls: 80 });
  assert.deepStrictEqual(['a', 'b'].map((n) => entryOf(done, n).status), ['needs-decision', 'needs-decision'], done.result.summary);
  assert.ok(!done.labels().some((l) => /^c:/.test(l)), 'the third card meets the same refusal, so the run stops');
  assert.match(done.result.summary, /stopped: two cards in a row were parked for the same reason: needs a person: edit \.claude\/settings\.json/);
});
