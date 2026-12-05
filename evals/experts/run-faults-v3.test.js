'use strict';

// Card v3 of the host-practice run: its tests were right and the bug was in a file of another card. The implementer
// changed no file for three rounds, because the read-only rule named no folder (and so matched the project's own copy
// of the plugin's code) and the first line of the card prompt said "Change only files under this card's paths". Rule 11
// then ran to round 3, since loop-step could not tell that nothing changed.

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const {
  h, worldOf, work, fails, analysis, promptOf, entryOf, rounds, step, plainWorld, A, B,
} = require('./lib/holds-loop-world.js');
const { loadWorkflow } = require('../security-expert/lib/run-workflow.js');

const BUILD = path.join(h.PLUGIN, 'phases', 'build.js');
const OLD_RULE = /the one that holds experts\//;

test('the build names the folder of the plugin that runs it as read-only, and no other folder', async () => {
  const run = (extra) => loadWorkflow(BUILD)({ plan: 'PLAN-x.md', command: 'npm test', briefs: [], ...extra }, async (c) => {
    if (c.label === 'write-tests') return { filesWritten: ['a.test.js'], testsFailAsExpected: true, testCommand: 'npm test', summary: 's' };
    if (c.label.startsWith('attempt-')) return { green: true, filesChanged: ['a.js'], summary: 's' };
    return null;
  });
  const named = (await run({ expertsDir: '/opt/plug/ultimate-workflow/experts' })).calls.find((c) => c.label === 'attempt-1').prompt;
  assert.match(named, /The folder of the plugin that runs this build, `\/opt\/plug\/ultimate-workflow`, is read-only/);
  assert.match(named, /A file outside that folder is the project's, also when it is a copy of the plugin's code/);
  assert.doesNotMatch(named, OLD_RULE);
  const none = (await run({})).calls.find((c) => c.label === 'attempt-1').prompt;
  assert.doesNotMatch(none, /is read-only/, 'with no folder known, no folder is guessed');
  assert.doesNotMatch(none, OLD_RULE);
});

test('a card of the run is told the plugin folder and that its paths guide and do not limit', async () => {
  const world = worldOf(['a']);
  const done = await world.run(world.start(), h.standardModels({ cards: { a: work('a') } }), { maxCalls: 60 });
  const prompt = promptOf(done, 'a:attempt-1');
  const folder = /The folder of the plugin that runs this build, `([^`]+)`, is read-only/.exec(prompt);
  assert.ok(folder, prompt.slice(0, 600));
  assert.strictEqual(path.resolve(folder[1]), path.resolve(h.PLUGIN));
  assert.doesNotMatch(prompt, OLD_RULE);
  assert.match(prompt, /This card's paths are src\/a\.js, test\/a\.test\.js\. They guide the work and do not limit it/);
  assert.doesNotMatch(prompt, /Change only files under/);
  assert.match(world.main.read('.ultimate-workflow/run/f/cards/a/context.md'), /This card's paths, which guide its work and do not limit it: src\/a\.js, test\/a\.test\.js/);
});

test('a card whose fix is in a file outside its paths changes it and commits it', async () => {
  // v3's case: the card lists only its test file, and the code it proves is elsewhere.
  const world = worldOf(['a'], { cards: [{ name: 'a', paths: ['test/a.test.js'] }] });
  const head = world.main.head();
  const done = await world.run(world.start(), h.standardModels({ cards: { a: work('a') } }), { maxCalls: 60 });
  assert.strictEqual(entryOf(done, 'a').status, 'committed', done.result.summary);
  const files = world.main.git('diff', '--name-only', head, 'HEAD').split('\n').filter(Boolean);
  assert.ok(files.includes('src/a.js'), files.join(' '));
});

test('rule 11: a round that changed no file and fails the same tests stops at once', () => {
  assert.deepStrictEqual(rounds([A, A], { unchanged: true }), ['continue', 'decision']);
  assert.deepStrictEqual(rounds([A, B], { unchanged: true }), ['continue', 'continue'], 'other names: no stop');
  assert.deepStrictEqual(rounds([A, A, A]), ['continue', 'analyse', 'decision'], 'a round that changed a file keeps the root-cause step');
  const world = plainWorld();
  step(world, { round: 1, ran: A, unchanged: true });
  const second = step(world, { round: 2, ran: A, unchanged: true });
  assert.strictEqual(second.outcome, 'decision');
  assert.match(second.reason, /round 2 changed no file, and the same tests failed as in the round before: the sum of two numbers/);
});

test('rule 11: a commit between two rounds is a change, though the uncommitted changes are the same', () => {
  const world = plainWorld();
  step(world, { round: 1, ran: A, unchanged: true });
  world.main.write('src/b.js', 'module.exports = 9;\n');
  world.main.git('add', 'src/b.js');
  world.main.git('commit', '-q', '-m', 'a fix between two rounds');
  assert.strictEqual(step(world, { round: 2, ran: A, unchanged: true }).analyse, 'list');
});

test('a card whose attempts change nothing parks after its second round, with the reason', async () => {
  const world = worldOf(['a']);
  const done = await world.run(world.start(), h.standardModels({
    cards: { a: work('a') },
    override: (agent) => {
      if (agent.who === 'a' && /^attempt-/.test(agent.role)) return fails(agent, A, 'I changed no file', { unchanged: true });
      if (/^diagnose-/.test(agent.role)) return analysis();
      return undefined;
    },
  }), { maxCalls: 60 });
  assert.ok(done.labels().includes('a:attempt-2') && !done.labels().includes('a:attempt-3'), done.labels().join(' '));
  assert.strictEqual(entryOf(done, 'a').status, 'needs-decision', done.result.summary);
  assert.match(entryOf(done, 'a').reason, /round 2 changed no file, and the same tests failed as in the round before/);
  // A loop stop holds no decision: the report names a plain resume, and the card has no decision line to avoid or accept.
  assert.strictEqual(entryOf(done, 'a').action, '/ultimate-workflow:feature --resume a');
  const cardsLib = require(path.join(h.PLUGIN, 'experts', 'cards.js'));
  assert.strictEqual(cardsLib.findCard(world.main.read(world.planFile), 'a').decision, undefined);
});
