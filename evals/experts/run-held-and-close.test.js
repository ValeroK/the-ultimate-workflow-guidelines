'use strict';

// Two faults of the Cortex M0b run (2026-12-11): a card-close that ran a second time after the card was committed parked
// the committed card, and a bare --resume ran a card that was held for the user's decision again from its tests, before
// the user had decided. The run script and every command are real, in temporary repositories; only the model roles are fakes.

const test = require('node:test');
const assert = require('node:assert');
const { h, work, worldOf, entryOf, card, source, FILES, FRONT, BASE_TEST, said } = require('./lib/holds-loop-world.js');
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

// ---- a lost answer of park and of card-close (card answers) ------------------------------------

const answerOf = (r) => {
  assert.ok(r.json, said(r));
  return r.json;
};
const parkIn = (world, session) => answerOf(world.cli(['park', '--plan', world.planFile, '--feature', 'f', '--card', 'a', '--reason', 'the diagnosis of card a', '--session', session]));
const closeIn = (world, session) => answerOf(world.cli(['card-close', '--plan', world.planFile, '--feature', 'f', '--card', 'a', '--session', session, '--round', '0']));
const verifyFull = (world, ...more) => {
  const r = world.sh(`node "${h.fwd(h.VERIFY)}" --plan ${world.planFile} --full ${more.join(' ')}`);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
};
const writeWork = (world, name) => {
  const { tests, code } = work(name);
  for (const [file, text] of Object.entries({ ...tests, ...code })) world.main.write(file, text);
};
/** A started run in which card a was committed by a real card-close. */
const committedA = () => {
  const world = worldOf(['a']);
  world.start();
  writeWork(world, 'a');
  verifyFull(world);
  const first = closeIn(world, 's1');
  assert.strictEqual(first.ok, true, JSON.stringify(first));
  assert.ok(first.commit.commit, JSON.stringify(first));
  return { world, first };
};
const loseAnswer = (world) => world.main.remove('.ultimate-workflow/run/f/cards/a/close.json');

test('a second park in one session gives the first answer', () => {
  const world = worldOf(['a']);
  world.start();
  writeWork(world, 'a');
  const first = parkIn(world, 's1');
  assert.strictEqual(first.ok, true, JSON.stringify(first));
  const head = world.main.head();
  const plan = world.main.read(world.planFile);
  const again = parkIn(world, 's1');
  assert.strictEqual(again.ok, true, JSON.stringify(again));
  assert.strictEqual(again.branch, first.branch);
  assert.strictEqual(again.commit, first.commit);
  assert.strictEqual(world.main.head(), head, 'HEAD is unchanged by the second call');
  assert.strictEqual(world.main.read(world.planFile), plan, 'the plan is unchanged by the second call');
  assert.strictEqual(world.main.git('branch', '--list', 'uw/parked/f/a-2'), '');

  const newWork = `${source(3)}// new work\n`;
  world.main.write('src/a.js', newWork);
  const other = parkIn(world, 's2');
  assert.strictEqual(other.ok, true, JSON.stringify(other));
  assert.strictEqual(other.branch, 'uw/parked/f/a-2');
  assert.strictEqual(world.main.show(other.branch, 'src/a.js'), newWork);
});

test('card-close finds the commit of its card on the run branch', () => {
  const { world, first } = committedA();
  loseAnswer(world);
  world.main.write('notes.txt', 'an unrelated file\n');
  const head = world.main.head();
  const plan = world.main.read(world.planFile);
  const again = closeIn(world, 's2');
  assert.strictEqual(again.ok, true, JSON.stringify(again));
  assert.strictEqual(again.commit.commit, first.commit.commit);
  assert.strictEqual(world.main.head(), head);
  assert.strictEqual(world.main.read(world.planFile), plan);
  assert.strictEqual(world.main.read('notes.txt'), 'an unrelated file\n');
  assert.deepStrictEqual(world.main.status().filter((l) => l.includes('notes.txt')), ['?? notes.txt']);
});

test('card-close does not take the commit of another card or another run', () => {
  const world = worldOf(['a', 'a-2']);
  world.start();
  const fake = (subject, run) => {
    world.main.git('commit', '-q', '--allow-empty', '-m', `${subject}\n\nPlan: ${world.planFile}\nRun: ${run}`);
    return world.main.head();
  };
  const others = [fake('card a-2: card a-2', 'uw/run/f'), fake('card a: card a', 'uw/run/other')];
  writeWork(world, 'a');
  verifyFull(world);
  const closed = closeIn(world, 's1');
  assert.strictEqual(closed.ok, true, JSON.stringify(closed));
  const made = world.main.git('rev-parse', `${closed.commit.commit}^{commit}`);
  assert.ok(!others.includes(made), 'not the commit of another card or run');
  assert.strictEqual(made, world.main.head(), 'its own new commit');
  assert.strictEqual(world.main.show(made, 'src/a.js'), source(2));

  // Newer commits of the other card and the other run are now above the card's own commit.
  fake('card a-2: card a-2', 'uw/run/f');
  fake('card a: card a', 'uw/run/other');
  loseAnswer(world);
  const again = closeIn(world, 's2');
  assert.strictEqual(again.ok, true, JSON.stringify(again));
  assert.strictEqual(again.commit.commit, closed.commit.commit, 'the commit of this card and this run');
});

// The plan of a world with the repository `demo` names the test commands of that repository too.
const DEMO_FRONT = { ...FRONT, 'test_command@demo': 'node --test', 'test_related_command@demo': 'node --test {tests}' };

test('a park that failed after its branch was made is not parked again as empty work', () => {
  const world = h.createWorld({ files: FILES, plan: h.planText({ front: DEMO_FRONT, cards: [card('a', { paths: ['src/a.js', 'demo/src/d.js'] })] }) });
  world.addRepo('demo', { 'src/d.js': source(1), 'test/base.test.js': BASE_TEST });
  world.start();
  const demo = world.repos.demo;
  const homeEdit = `${source(2)}// home work of card a\n`;
  const demoEdit = `${source(2)}// demo work of card a\n`;
  world.main.write('src/a.js', homeEdit);
  demo.write('src/d.js', demoEdit);
  // With a branch of this name git refuses every branch below it, in this repository only.
  demo.git('branch', 'uw/parked');
  const failed = parkIn(world, 's1');
  assert.strictEqual(failed.ok, false, JSON.stringify(failed));
  demo.git('branch', '-D', 'uw/parked');

  const again = parkIn(world, 's1');
  assert.strictEqual(again.ok, true, JSON.stringify(again));
  const planned = cardsLib.findCard(world.main.read(world.planFile), 'a').parked.branch;
  assert.strictEqual(world.main.show(planned, 'src/a.js'), homeEdit, `the branch ${planned} of the plan holds the home work`);
  assert.strictEqual(demo.show(planned, 'src/d.js'), demoEdit, `the branch ${planned} holds the work of demo`);
  const back = answerOf(world.cli(['unpark', '--plan', world.planFile, '--feature', 'f', '--card', 'a']));
  assert.strictEqual(back.ok, true, JSON.stringify(back));
  assert.strictEqual(world.main.read('src/a.js'), homeEdit);
  assert.strictEqual(demo.read('src/d.js'), demoEdit);
});

test('card-close with new work in the files of a committed card does not answer with the old commit', () => {
  const { world, first } = committedA();
  loseAnswer(world);
  const found = closeIn(world, 's2');
  assert.strictEqual(found.ok, true, JSON.stringify(found));
  assert.strictEqual(found.commit.commit, first.commit.commit, 'with no new work the answer is the commit of the card');
  loseAnswer(world);
  const newWork = `${source(2)}// more work of card a\n`;
  world.main.write('src/a.js', newWork);
  verifyFull(world);
  const again = closeIn(world, 's3');
  if (again.ok === true) {
    assert.notStrictEqual(again.commit.commit, first.commit.commit, 'not the old commit while the edit is uncommitted');
    assert.strictEqual(world.main.show(again.commit.commit, 'src/a.js'), newWork);
  } else {
    assert.match(JSON.stringify(again), /src\/a\.js/);
  }
});

test('card-close does not take a commit from before the base of this run', () => {
  const world = worldOf(['a']);
  world.main.git('commit', '-q', '--allow-empty', '-m', `card a: card a\n\nPlan: ${world.planFile}\nRun: uw/run/f`);
  const old = world.main.head();
  world.start();
  writeWork(world, 'a');
  verifyFull(world);
  const closed = closeIn(world, 's1');
  assert.strictEqual(closed.ok, true, JSON.stringify(closed));
  const made = world.main.git('rev-parse', `${closed.commit.commit}^{commit}`);
  assert.notStrictEqual(made, old);
  assert.ok(world.main.git('rev-list', `${old}..HEAD`).split('\n').includes(made), 'a commit after the base');
  assert.strictEqual(world.main.show(made, 'src/a.js'), source(2));

  loseAnswer(world);
  const again = closeIn(world, 's2');
  assert.strictEqual(again.ok, true, JSON.stringify(again));
  assert.strictEqual(again.commit.commit, closed.commit.commit, 'the commit after the base, not the old one');
});

test('a lost close of a card with commits only in another repository is found', () => {
  const paths = ['demo/src/d.js', 'demo/test/a.test.js'];
  // The plan is not in git, so card-commit stages nothing in the main repository for this card and makes no commit there.
  const world = h.createWorld({ files: { ...FILES, '.gitignore': '.ultimate-workflow/\nPLAN-f.md\n' } });
  world.main.write(world.planFile, h.planText({ front: DEMO_FRONT, cards: [card('a', { paths })] }));
  world.confirm();
  world.addRepo('demo', { 'src/d.js': source(1), 'test/base.test.js': BASE_TEST });
  world.start();
  const demo = world.repos.demo;
  demo.write('src/d.js', source(2));
  demo.write('test/a.test.js', work('a').tests['test/a.test.js'].replace('../src/a.js', '../src/d.js'));
  verifyFull(world, '--repo demo');
  const first = closeIn(world, 's1');
  assert.strictEqual(first.ok, true, JSON.stringify(first));
  assert.strictEqual(first.commit.commit, '', 'no commit in the main repository');
  loseAnswer(world);
  const heads = [world.main.head(), demo.head()];
  const again = closeIn(world, 's2');
  assert.strictEqual(again.ok, true, JSON.stringify(again));
  assert.deepStrictEqual(again.commit.repos, [{ repo: 'demo', commit: heads[1].slice(0, 12) }]);
  assert.deepStrictEqual([world.main.head(), demo.head()], heads);
});

test('a lost close of a verify card that has no commit gives verified again', () => {
  const world = worldOf(['v1']);
  world.start();
  verifyFull(world);
  const close = (session) => answerOf(world.cli(['card-close', '--plan', world.planFile, '--feature', 'f', '--card', 'v1', '--session', session, '--round', '0']));
  const first = close('s1');
  assert.strictEqual(first.commit && first.commit.verified, true, JSON.stringify(first));
  world.main.remove('.ultimate-workflow/run/f/cards/v1/close.json');
  const again = close('s2');
  assert.strictEqual(again.ok, true, JSON.stringify(again));
  assert.strictEqual(again.commit.verified, true);
});
