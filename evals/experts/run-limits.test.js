'use strict';

// PLAN-a-smaller-plugin-with-fewer-stops.md, card v-limits (N5: G8, G9, G10, G11): the limits of card `limits` on a
// whole run, and a new failure that still stops its card.
//
// What is real: present, run-start, the run script, every command step, verify.js, git, the context pack, run-finish and
// the report, in temporary repositories (lib/run-harness.js). Only the model roles are fakes.

const test = require('node:test');
const assert = require('node:assert');
const { h, source, work, card, worldOf, entryOf, promptOf } = require('./lib/holds-loop-world.js');
const f = require('./lib/holds-finish-world.js');

const parks = (done) => done.commands.filter((c) => / park --plan /.test(c.command)).map((c) => c.command);
const reportOf = (world, done) => world.main.read(world.finish(done.result).report);
const cardCommits = (world) => world.main.git('log', '--format=%s', 'uw/run/f').split('\n').filter((l) => /^card /.test(l)).map((l) => l.split(':')[0]).sort();

// ---- an old failing test, and a new one ----

// The source has a longer name than the card: the related run does not follow an import of a name of one letter.
const usesPrice = (title, check) => `require('node:test')('${title}', () => { const assert = require('node:assert'); ${check} });\n`;
// Each imports src/price.js, so the related run of card a takes it in. The old one fails before and after the card.
const OLD = usesPrice('old one', "assert.strictEqual(typeof require('../src/price.js'), 'string');");
// Green before the card, red when the price is 2.
const GUARD = usesPrice('the price stays small', "assert.ok(require('../src/price.js') < 2);");
const priceWork = { tests: { 'test/a.test.js': usesPrice('the price is 2', "assert.strictEqual(require('../src/price.js'), 2);") }, code: { 'src/price.js': source(2) } };
const priceWorld = (files) => worldOf(['a'], { files: { 'src/price.js': source(1), ...files }, cards: [card('a', { paths: ['src/price.js', 'test/a.test.js'] })] });

test('an old failing test does not park a card', async () => {
  const world = priceWorld({ 'test/old.test.js': OLD });
  const done = await world.run(world.start(), h.standardModels({ cards: { a: priceWork } }));

  // The control: the related run of the card did meet the old failure.
  const related = done.commands.filter((c) => c.label === 'a:attempt-1' && c.command.includes('verify.js'));
  assert.ok(related.some((c) => /related run passed with 1 known failure[\s\S]*old one/.test(c.stdout)), related.map((c) => c.stdout).join('\n'));

  assert.strictEqual(entryOf(done, 'a').status, 'committed', done.result.summary);
  assert.deepStrictEqual(parks(done), []);
  assert.deepStrictEqual(cardCommits(world), ['card a']);
  const report = reportOf(world, done);
  const top = report.slice(0, report.indexOf('| Card |'));
  assert.match(top, /: old one$/m, report);
});

test('a new failure still parks the card', async () => {
  const world = priceWorld({ 'test/old.test.js': OLD, 'test/small.test.js': GUARD });
  const done = await world.run(world.start(), h.standardModels({
    // Each round changes the file, so the loop does not stop for a round that changed nothing.
    cards: { a: { ...priceWork, code: (agent, round) => agent.edit({ 'src/price.js': `${source(2)}// round ${round}\n` }) } },
    override: (agent) => (/^diagnose-\d+$/.test(agent.role) ? { cause: 'the price is too large', signature: 'small', suggestedFix: 'keep it small', confidence: 'low', kind: 'fix', evidence: 'the failing test', whyNotFixed: 'the price stays', plan: 'lower the price' } : undefined),
  }));

  const entry = entryOf(done, 'a');
  assert.notStrictEqual(entry.status, 'committed', done.result.summary);
  assert.deepStrictEqual(cardCommits(world), []);
  assert.match(entry.reason, /the price stays small/);
  assert.doesNotMatch(entry.reason, /old one/);
});

// ---- a cited document that does not exist ----

test('a missing cited document parks no card and is in the report', async () => {
  const world = worldOf(['a', 'b'], { extra: '## Constraints\n\nRead `docs/missing.md` first.' });
  const done = await world.run(world.start(), h.standardModels({ cards: { a: work('a'), b: work('b') } }));

  assert.deepStrictEqual(parks(done), [], done.result.summary);
  for (const name of ['a', 'b']) assert.strictEqual(entryOf(done, name).status, 'committed', done.result.summary);
  assert.deepStrictEqual(cardCommits(world), ['card a', 'card b']);
  const report = reportOf(world, done);
  assert.strictEqual(report.split('docs/missing.md').length - 1, 1, report);
});

// ---- the commands that start and stop the app ----

// The app records what was asked of it, in a folder that git ignores.
const APP = "const fs = require('fs');\nfs.mkdirSync('.ultimate-workflow', { recursive: true });\nfs.appendFileSync('.ultimate-workflow/app.log', process.argv[2] + '\\n');\n";
const WITH_APP = '## New tools\n\nApp start: `node tools/app.js start`\nApp stop: `node tools/app.js stop`';

/** A whole run of card a, whose implementer must see the app and has only the commands that its prompt gives. */
async function seeTheApp(extra) {
  const world = worldOf(['a'], { files: { 'tools/app.js': APP }, cards: [card('a')], extra });
  const done = await world.run(world.start(), h.standardModels({
    cards: { a: work('a') },
    override: (agent) => {
      if (agent.who !== 'a' || agent.role !== 'attempt-1') return undefined;
      const commands = [...new Set([...agent.prompt.matchAll(/`(node tools\/app\.js [^`]*)`/g)].map((m) => m[1]))];
      const changed = agent.edit(work('a').code);
      if (commands.length === 0) return h.built(agent.verify(), changed, { green: false, humanAction: 'start the app and look at it' });
      for (const command of commands) assert.strictEqual(agent.sh(command).status, 0, command);
      return h.built(agent.verify(), changed);
    },
  }));
  return { world, done };
}

test('the app commands reach the card that must see the app', async () => {
  const named = await seeTheApp(WITH_APP);
  assert.strictEqual(entryOf(named.done, 'a').status, 'committed', named.done.result.summary);
  assert.deepStrictEqual(parks(named.done), []);
  assert.strictEqual(named.world.main.read('.ultimate-workflow/app.log'), 'start\nstop\n');

  const plain = await seeTheApp('');
  assert.doesNotMatch(promptOf(plain.done, 'a:attempt-1'), /tools\/app\.js/);
});

// ---- the test time of the host ----

test('the long test time reaches every prompt that runs tests', async () => {
  const world = f.setup({ files: { ...f.PLAIN, 'test/b.test.js': f.typeTest('b') } });
  // For the child commands only: the host gives the staged script no `process`.
  world.env.BASH_MAX_TIMEOUT_MS = '3600000';
  const own = process.env.BASH_MAX_TIMEOUT_MS;
  process.env.BASH_MAX_TIMEOUT_MS = '1234567';
  let done;
  try {
    done = await f.go(world, {
      findings: { correctness: [f.finding('src/b.js')] },
      override: (agent) => (f.isReviewFix(agent) ? f.fixes(agent, { 'src/b.js': f.source(2), 'test/b.test.js': `${f.typeTest('b')}// checked\n` }) : undefined),
    });
  } finally {
    if (own === undefined) delete process.env.BASH_MAX_TIMEOUT_MS;
    else process.env.BASH_MAX_TIMEOUT_MS = own;
  }

  // A command step only runs the commands it lists; the agents that are told how to verify are the others.
  const isStep = (call) => Boolean(call.schema && call.schema.required && call.schema.required[0] === 'outputs');
  const verifying = done.calls.filter((c) => !isStep(c) && c.prompt.includes('verify.js'));
  const labels = verifying.map((c) => c.label);
  for (const label of ['a:attempt-1', 'review-fix:1']) assert.ok(labels.includes(label), `"${label}" names no verify command: ${labels.join(' ')}`);
  for (const call of verifying) assert.match(call.prompt, /timeout 3600000\b/, call.label);
  for (const call of done.calls) assert.doesNotMatch(call.prompt, /\b(600000|1234567)\b/, call.label);
});
