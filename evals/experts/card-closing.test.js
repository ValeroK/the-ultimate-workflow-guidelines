'use strict';

// PLAN-a-smaller-plugin-with-fewer-stops.md, card v-cards (N4: G5, G6, G7): the four changes of card `cards`, on the run
// files that the real commands write.
//
// What is real: present, code-confirm, run-start, the run script, every command step, verify.js, git, the context pack,
// run-finish and the report, in temporary repositories (lib/run-harness.js). Only the model roles are fakes.

const test = require('node:test');
const assert = require('node:assert');
const { h, source, testOf, work, card, worldOf, entryOf, fails } = require('./lib/holds-loop-world.js');
const cardsLib = require('../../.cursor-plugin/ultimate-workflow/experts/cards.js');

const isStep = (call) => Boolean(call.schema && call.schema.required && call.schema.required[0] === 'outputs');
/** The implementer of `name` returns nothing after it wrote its code, so the card is parked with its work. */
const unfinished = (name) => (agent) => {
  if (agent.who !== name || agent.role !== 'attempt-1') return undefined;
  agent.edit(work(name).code);
  return null;
};
const parks = (done) => done.commands.filter((c) => / park --plan /.test(c.command));
const cardSubjects = (world, from) => world.main.git('log', '--format=%s', `${from}..uw/run/f`).split('\n').filter((l) => /^card /.test(l));
const reportOf = (world, done) => world.main.read(world.finish(done.result).report);

// ---- the answer of the user ----

const ACTION = 'MARK-ACTION allow the edit of the settings file';
const ANSWER = 'MARK-ANSWER the edit is allowed now';

/** The context pack that a prompt names, and every file that it lists, as they are when the agent gets the prompt. */
function follow(agent) {
  const named = /Read its context pack (\S+) and every file it lists/.exec(agent.prompt);
  assert.ok(named, `the prompt names no context pack:\n${agent.prompt}`);
  const pack = agent.world.main.read(named[1]);
  const listed = [...pack.matchAll(/^- ([^\s:()]+)(?: lines? [\d-]+)?(?: \(if present\))?: (.*)$/gm)]
    .filter((m) => agent.world.main.exists(m[1]))
    .map((m) => ({ file: m[1], note: m[2], text: agent.world.main.read(m[1]) }));
  return [{ file: named[1], note: '', text: pack }, ...listed];
}
const parkedOf = (read, name) => {
  const found = read.find((r) => r.file.endsWith(`/cards/${name}/parked.md`));
  assert.ok(found, `the pack of card ${name} does not list its parked.md: ${read.map((r) => r.file).join(' ')}`);
  return found;
};
/** A note that gives a file as the diagnosis to start from; "not the diagnosis to start from" does not. */
const AS_DIAGNOSIS = /(?<!not )the diagnosis to start from/;

test('a card stopped for a person resumes with the answer and commits', async () => {
  const world = worldOf(['a', 'b']);
  const parkedB = unfinished('b');
  const first = await world.run(world.start(), h.standardModels({
    cards: { a: work('a'), b: work('b') },
    override: (agent) => (agent.who === 'a' && agent.role === 'attempt-1' ? fails(agent, ['a is not 2'], 'the edit was refused', { humanAction: ACTION }) : parkedB(agent)),
  }));
  assert.strictEqual(entryOf(first, 'a').status, 'needs-decision', first.result.summary);
  assert.ok(entryOf(first, 'a').reason.includes(ACTION), entryOf(first, 'a').reason);
  assert.strictEqual(entryOf(first, 'b').status, 'parked', first.result.summary);

  /** Resume one card with the answer; `seen` holds what its code round was given to read. */
  const resume = async (name) => {
    const seen = {};
    const started = world.start({ resumeCard: name, flags: ['--resume-reason', ANSWER] });
    const done = await world.run(started, h.standardModels({
      cards: { [name]: work(name) },
      override: (agent) => {
        if (agent.who === name && agent.role === 'attempt-1') Object.assign(seen, { prompt: agent.prompt, read: follow(agent) });
        return undefined;
      },
    }));
    assert.ok(seen.prompt, `card ${name} got no code round: ${done.labels().join(' ')}`);
    return { done, ...seen };
  };

  const a = await resume('a');
  for (const call of a.done.calls) assert.ok(!call.prompt.includes(ACTION), `the prompt of "${call.label}" holds the old action:\n${call.prompt}`);
  const own = a.done.calls.filter((c) => String(c.label).startsWith('a:') && !isStep(c));
  assert.ok(own[0].prompt.split('\n')[0].includes(ANSWER), `the answer is not the first line of "${own[0].label}":\n${own[0].prompt}`);
  assert.strictEqual(entryOf(a.done, 'a').status, 'committed', a.done.result.summary);
  assert.strictEqual(world.main.show('uw/run/f', 'src/a.js'), source(2));

  const holding = a.read.filter((r) => r.text.includes(ACTION));
  assert.ok(holding.includes(parkedOf(a.read, 'a')), 'parked.md of card a holds the old action');
  for (const { file, note, text } of holding) {
    // parked.md is the record of one stop, so what it says above the action holds for the whole file. The plan and the
    // journal hold many records, so there each line with the action says it itself.
    const places = file.endsWith('/parked.md') ? [text.slice(0, text.indexOf('\n', text.indexOf(ACTION)))] : text.split('\n').filter((l) => l.includes(ACTION));
    for (const place of places) assert.match(place, /user handled|handled by the user/i, `${file} gives the old action as open: ${place}`);
    assert.doesNotMatch(note, AS_DIAGNOSIS, `${file} is given as the diagnosis`);
  }

  const b = await resume('b');
  assert.match(parkedOf(b.read, 'b').note, AS_DIAGNOSIS);
});

test('the answer of an earlier resume is not given again as the answer of a later one', async () => {
  const world = worldOf(['a', 'b']);
  const models = () => h.standardModels({ cards: { a: work('a'), b: work('b') }, override: unfinished('a') });
  await world.run(world.start(), models());
  const session = async (...flags) => {
    const done = await world.run(world.start({ resumeCard: 'a', flags }), models());
    assert.strictEqual(entryOf(done, 'a').status, 'parked', done.result.summary);
    return done.calls.filter((c) => String(c.label).startsWith('a:') && !isStep(c)).map((c) => c.prompt);
  };
  const first = await session('--resume-reason', 'MARK-ONE use port 8080');
  assert.ok(first[0].split('\n')[0].includes('MARK-ONE'), first[0]);
  for (const prompt of await session()) assert.ok(!prompt.includes('MARK-ONE'), prompt);
  const third = await session('--resume-reason', 'MARK-TWO use port 9090');
  assert.ok(third[0].split('\n')[0].includes('MARK-TWO'), third[0]);
  assert.ok(!third[0].includes('MARK-ONE'), third[0]);
});

// ---- a card with nothing to change ----

const HOLDS_ALREADY = testOf('a', 1);
const PASSING = 'test/a.test.js::a is 1';

test('a card with nothing to change is done in the whole run', async () => {
  // The behaviour of card a and its test are there already.
  const world = worldOf(['a', 'b'], { files: { 'test/a.test.js': HOLDS_ALREADY }, cards: [card('a'), card('b', { depends: ['a'] })] });
  const started = world.start();
  const base = world.main.head();
  const tester = (agent) => {
    const written = agent.edit({ 'test/a.test.js': HOLDS_ALREADY });
    const ran = agent.sh('node --test test/a.test.js');
    assert.strictEqual(ran.status, 0, ran.stdout);
    return { filesWritten: written, testsFailAsExpected: false, unexpectedlyPassing: [PASSING], passingReasons: [{ test: PASSING, why: 'the behaviour is there already' }], testCommand: 'node --test', targetedCommand: ran.command, summary: 'the test passes' };
  };
  const done = await world.run(started, h.standardModels({
    cards: { b: work('b') },
    override: (agent) => {
      if (agent.who !== 'a') return undefined;
      if (agent.role === 'write-tests' || agent.role === 'repair-tests') return agent.writesUnproven(tester(agent));
      if (agent.role === 'attempt-1') return h.built(agent.verify({ targeted: 'node --test test/a.test.js' }), []);
      return undefined;
    },
  }));

  assert.deepStrictEqual(parks(done).map((c) => c.command), [], done.result.summary);
  assert.ok(done.labels().includes('a:attempt-1'), done.labels().join(' '));
  assert.strictEqual(entryOf(done, 'b').status, 'committed', done.result.summary);
  assert.deepStrictEqual(cardSubjects(world, base).map((s) => s.split(':')[0]), ['card b'], 'card a has no commit');
  assert.ok(done.labels().includes('review:correctness'), `the review: ${done.labels().join(' ')}`);
  assert.ok(done.labels().some((l) => /^full-suite.*:run$/.test(l)), `the full run: ${done.labels().join(' ')}`);
  assert.match(cardsLib.findCard(world.main.read(world.planFile), 'a').status, /^verified/);

  const report = reportOf(world, done);
  const row = report.split('\n').find((l) => l.startsWith('| a |'));
  assert.ok(row, report);
  const [, , , outcome, commit] = row.split('|').map((c) => c.trim());
  assert.match(outcome, /^(committed|verified)/, row);
  assert.doesNotMatch(commit, /[0-9a-f]{7}/, `card a is shown with a commit: ${row}`);
});

// ---- the test files that a card names ----

test('a test file that code added to the paths is committed with its card', async () => {
  const world = h.createWorld({ files: { 'src/a.js': source(1), 'test/base.test.js': "require('node:test')('base', () => {});\n" } });
  const text = h.planText({ front: { test_command: 'node --test', test_related_command: 'node --test {tests}' }, cards: [{ name: 'a', paths: ['src/a.js'] }], extra: '## Goal\n\n- G1. The value is two.' });
  world.main.write(world.planFile, text.replace('- card a works', '- card a works\n  proves: G1\n  file: test/a.test.js'));
  const userSaid = world.cli(['present', '--confirm', 'plan_confirmed', '--plan', world.planFile]);
  assert.strictEqual(userSaid.status, 0, userSaid.stdout + userSaid.stderr);
  world.main.write('.ultimate-workflow/run/tests.result.json', JSON.stringify({ result: { ok: true, decisionGaps: [], askUser: false } }));
  const byCode = world.cli(['code-confirm', '--plan', world.planFile, '--result', '.ultimate-workflow/run/tests.result.json']);
  assert.ok(byCode.json && byCode.json.ok === true, byCode.stdout + byCode.stderr);
  world.main.commit('tests confirmed by code');
  const started = world.start();
  const base = world.main.head();

  // As the prompt of a code round asks: a file outside the paths of the card goes into decisions.
  const outside = (agent) => {
    const paths = /This card's paths are (.*?)\. They guide/.exec(agent.prompt)[1].split(', ');
    return ['src/a.js', 'test/a.test.js'].filter((f) => !paths.includes(f)).map((f) => ({ what: `MARK-OUTSIDE ${f} is not in the paths of the card`, why: 'the test needs it', major: false }));
  };
  const done = await world.run(started, h.standardModels({
    cards: { a: work('a') },
    override: (agent) => {
      if (agent.role !== 'attempt-1') return undefined;
      const changed = agent.edit(work('a').code);
      return h.built(agent.verify(), changed, { decisions: outside(agent) });
    },
  }));

  assert.strictEqual(entryOf(done, 'a').status, 'committed', done.result.summary);
  const commit = world.main.git('log', '--format=%H %s', `${base}..uw/run/f`).split('\n').find((l) => / card a: /.test(l));
  assert.ok(commit, 'no commit of card a');
  assert.ok(world.main.filesOf(commit.split(' ')[0]).includes('test/a.test.js'), world.main.filesOf(commit.split(' ')[0]).join(' '));
  assert.ok(cardsLib.findCard(world.main.read(world.planFile), 'a').paths.includes('test/a.test.js'), world.main.read(world.planFile));
  assert.doesNotMatch(reportOf(world, done), /MARK-OUTSIDE/);
});

// ---- the parks per commit ----

test('the parks per commit count every session of the run', async () => {
  const world = worldOf(['a', 'b']);
  const first = await world.run(world.start(), h.standardModels({ cards: { a: work('a'), b: work('b') }, override: unfinished('a') }));
  assert.strictEqual(entryOf(first, 'a').status, 'parked', first.result.summary);
  assert.strictEqual(entryOf(first, 'b').status, 'committed', first.result.summary);
  world.finish(first.result);

  const second = await world.run(world.start({ resume: true }), h.standardModels({ cards: { a: work('a') } }));
  assert.strictEqual(entryOf(second, 'a').status, 'committed', second.result.summary);
  const report = reportOf(world, second);
  const line = report.split('\n').find((l) => /parks per commit/i.test(l));
  assert.ok(line, report);
  assert.match(line, /\b1 park\b/);
  assert.match(line, /\b2 commits\b/);
});
