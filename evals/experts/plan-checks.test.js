'use strict';

// PLAN-run-faults.md, card 9: checks before the confirmation (need N9). `present --confirm plan_confirmed` and run start
// refuse the same plans through one check. Everything else is a report that does not stop. Every command is real
// (evals/experts/lib/run-harness.js); a fake answers only for a model role.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./lib/run-harness.js');
const experts = require(h.CLI);

const BASE_TEST = "const test = require('node:test');\ntest('base', () => {});\n";
const testOf = (name) => `const test = require('node:test');\nconst assert = require('node:assert');\ntest('${name} is 2', () => assert.strictEqual(require('../src/${name}.js'), 2));\n`;
const source = (value) => `module.exports = ${value};\n`;
const FRONT = { test_command: 'node --test', test_related_command: 'node --test {tests}' };
const FILES = { 'src/a.js': source(1), 'src/b.js': source(1), 'src/c.js': source(1), 'test/base.test.js': BASE_TEST, 'db/migrations/001_users.sql': 'select 1;\n' };
const said = (r) => `exit ${r.status}: ${r.stdout}${r.stderr}`;

const card = (name, { paths, depends } = {}) => ({ name, paths: paths || [`src/${name}.js`, `test/${name}.test.js`], depends });
const needs = (rows, situation = 'new: a new module') => [
  '## Needs', '', ...rows.flatMap(([id, tasks, verify]) => [`- ${id}: need ${id}`, `  tasks: ${tasks}`, `  verify: ${verify}`]),
  ...(situation ? ['', '## Situation', '', situation] : []),
].join('\n');
/** An unconfirmed plan. A card with `paths: []` has no `paths:` line. */
const plan = (cards, extra = '') => h.planText({ front: FRONT, cards, extra }).replace(/^  paths: $\n/gm, '');

const AB = [card('a'), card('b')];

/** The plans both commands refuse, and what the reason must say. */
const REFUSED = [
  ['a missing task card', plan(AB, needs([['N1', 'a, b, gone', 'b']])), [/gone is not a card of the plan/]],
  ['a missing situation', plan(AB, needs([['N1', 'a', 'b']], '')), [/no situation/]],
  ['an unknown dependency', plan([card('a'), card('b', { depends: ['zz'] })]), [/card b depends on zz, which is not a card of the plan/]],
  ['a self dependency', plan([card('a', { depends: ['a'] }), card('b')]), [/cycle: a -> a(?![\w>-])/]],
  ['a cycle of two', plan([card('a', { depends: ['b'] }), card('b', { depends: ['a'] })]), [/cycle: a -> b -> a/]],
  ['a cycle of three', plan([card('a', { depends: ['c'] }), card('b', { depends: ['a'] }), card('c', { depends: ['b'] })]), [/cycle: a -> c -> b -> a/]],
  ['a depends that differs only in case', plan([card('a'), card('b', { depends: ['A'] })]), [/card b depends on A, which is not a card of the plan/, /the card is "a"/]],
  ['two cards with the same name', plan([card('a'), card('a', { paths: ['src/b.js'] })]), [/two cards are named a and a/]],
  ['two names that differ only in case', plan([card('a'), card('A', { paths: ['src/b.js'] })]), [/two cards are named a and A/]],
];

/** The plans both commands accept: `reports` is what the confirmation says about each, and none is a refusal. */
const ACCEPTED = [
  ['a clean plan', plan(AB), []],
  ['depends in order', plan([card('a'), card('b', { depends: ['a'] }), card('c', { depends: ['a', 'b'] })]), []],
  ['a card listed before its dependency', plan([card('a', { depends: ['b'] }), card('b')]), []],
  ['needs and a situation', plan([card('a'), card('b', { depends: ['a'] })], needs([['N1', 'a', 'b']])), []],
  ['a card with no path', plan([card('a'), card('b', { paths: [] })]), [/card b has no path/]],
  ['a taken migration number', plan([card('a', { paths: ['src/a.js', 'test/a.test.js', 'db/migrations/001_orders.sql'] }), card('b')]), [/001_orders\.sql.*001_users\.sql/]],
  ['a migration file name that exists', plan([card('a', { paths: ['src/a.js', 'test/a.test.js', 'db/migrations/001_users.sql'] }), card('b')]), [/db\/migrations\/001_users\.sql.*already/]],
  ['two cards that claim one number', plan([card('a', { paths: ['src/a.js', 'test/a.test.js', 'db/migrations/002_x.sql'] }), card('b', { paths: ['src/b.js', 'test/b.test.js', 'db/migrations/2_y.sql'] })]), [/cards a and b.*002_x\.sql.*2_y\.sql/]],
  ['a test file that a later card also lists', plan([card('a'), card('b', { paths: ['src/b.js', 'test/b.test.js', 'test/a.test.js'] })]), [/cards a and b.*test\/a\.test\.js/]],
];

/** A repository with the plan as its one uncommitted file. */
function unconfirmed(text) {
  const world = h.createWorld({ files: FILES });
  world.main.write(world.planFile, text);
  return world;
}

const unchanged = (world) => ({ head: world.main.head(), branch: world.main.branch(), refs: world.main.git('for-each-ref'), status: world.main.status(), plan: world.main.read(world.planFile) });

const confirm = (world, key, more = []) => world.cli(['present', '--confirm', key, ...(more.length ? more : ['--out', world.planFile])]);

function assertRefusal(r, reasons, label) {
  assert.strictEqual(r.status, 2, `${label}: ${said(r)}`);
  assert.ok(r.json, `${label}: ${said(r)}`);
  assert.deepStrictEqual([r.json.ok, r.json.needs], [false, 'map'], `${label}: ${said(r)}`);
  for (const part of reasons) assert.match(r.json.reason, part, label);
}

test('confirm refuses a broken map, an unknown depends and a cycle, and leaves the plan unchanged', () => {
  for (const [label, text, reasons] of REFUSED) {
    const world = unconfirmed(text);
    const before = unchanged(world);
    assertRefusal(confirm(world, 'plan_confirmed'), reasons, `${label}, in place`);
    assert.deepStrictEqual(unchanged(world), before, `${label}, in place`);

    // With --from over an older plan on disk, and to a file that does not exist yet.
    const older = plan([card('a')]);
    world.main.write(world.planFile, older);
    world.main.write('.ultimate-workflow/run/plan.draft.md', text);
    const second = unchanged(world);
    for (const out of [world.planFile, 'PLAN-new.md']) {
      assertRefusal(confirm(world, 'plan_confirmed', ['--from', '.ultimate-workflow/run/plan.draft.md', '--out', out]), reasons, `${label}, --from to ${out}`);
    }
    assert.deepStrictEqual(unchanged(world), second, `${label}, --from`);
    assert.ok(!world.main.exists('PLAN-new.md'), label);
    assert.match(world.main.read(world.planFile), /^plan_confirmed: false$/m, label);
  }
});

/** The confirmation lines written straight into a plan, so that run start gets past them also for a plan the confirmation refuses. */
const stamped = (text) => {
  const on = text.replace('plan_confirmed: false', 'plan_confirmed: true').replace('tests_confirmed: false', 'tests_confirmed: true');
  return on.replace('phase: plan\n', `phase: plan\nconfirmed_hash: ${experts.confirmHash(on)}\n`);
};

test('run start refuses the same plans that the confirmation refuses and accepts the others', async (t) => {
  for (const [label, text, reasons] of REFUSED) {
    await t.test(`refused: ${label}`, () => {
      const world = unconfirmed(stamped(text));
      world.main.commit('the plan');
      const before = unchanged(world);
      const r = world.start({ refused: true });
      assert.deepStrictEqual([r.status !== 0 || r.json.ok === false, r.json.ok, r.json.needs], [true, false, 'map'], said(r));
      for (const part of reasons) assert.match(r.json.reason, part, label);
      assert.deepStrictEqual(unchanged(world), before, label);
      assertRefusal(confirm(unconfirmed(text), 'plan_confirmed'), reasons, label);
    });
  }
  for (const [label, text] of ACCEPTED) {
    await t.test(`accepted: ${label}`, async () => {
      const world = unconfirmed(text);
      for (const key of ['plan_confirmed', 'tests_confirmed']) {
        const r = confirm(world, key);
        assert.strictEqual(r.status, 0, said(r));
      }
      world.main.commit('the confirmed plan');
      const started = world.start();
      assert.strictEqual(started.answer.needs, undefined, `${label}: ${started.line}`);
      // Run start accepts each; one of them is built to the end, which shows an accepted plan is also a buildable one.
      if (label !== ACCEPTED[0][0]) return;
      const names = [...text.split('## Tests')[0].matchAll(/^- ([\w.-]+): card /gm)].map((m) => m[1]);
      assert.ok(names.length >= 2, label);
      const models = h.standardModels({ cards: Object.fromEntries(names.map((n) => [n, { tests: { [`test/${n}.test.js`]: testOf(n) }, code: { [`src/${n}.js`]: source(2) } }])) });
      const done = await world.run(started, models);
      const now = world.main.read(world.planFile);
      assert.strictEqual((now.match(/^ {2}status: committed [0-9a-f]{7,40}$/gm) || []).length, names.length, `${label}: ${JSON.stringify(done.result)}\n${now}`);
      for (const n of names) {
        assert.deepStrictEqual(done.result.cards.filter((c) => c.card === n).map((c) => c.status), ['committed'], `${label}, card ${n}: ${JSON.stringify(done.result.cards)}`);
        assert.strictEqual(world.main.read(`src/${n}.js`), source(2), `${label}, card ${n}`);
      }
    });
  }
});

/** The confirmation of one accepted row: exit 0 and a confirmed plan. Returns the reports. */
function reportsOf(text, label) {
  const world = unconfirmed(text);
  const r = confirm(world, 'plan_confirmed');
  assert.strictEqual(r.status, 0, `${label}: ${said(r)}`);
  assert.strictEqual(r.json.confirmed, true, label);
  assert.match(world.main.read(world.planFile), /^plan_confirmed: true$/m, label);
  return r.json.planReports || [];
}

const row = (label) => ACCEPTED.find((a) => a[0] === label);

function assertReports(label) {
  const [, text, expected] = row(label);
  const got = reportsOf(text, label);
  assert.strictEqual(got.length, expected.length, `${label}: ${JSON.stringify(got)}`);
  for (const part of expected) assert.match(got.join('\n'), part, label);
}

test('confirm reports a card with no path and still confirms', () => {
  assertReports('a card with no path');
});

test('confirm reports a taken migration number or file name and still confirms', () => {
  for (const label of ['a taken migration number', 'a migration file name that exists', 'two cards that claim one number']) assertReports(label);
});

test('a free migration number, an up and down pair and a committed card give no report (guard)', () => {
  const free = plan([card('a', { paths: ['src/a.js', 'db/migrations/002_orders.sql', 'db/migrations/003_items.up.sql', 'db/migrations/003_items.down.sql'] }), card('b')]);
  assert.deepStrictEqual(reportsOf(free, 'free'), []);
  // A plan confirmed again after its card is committed: that card's file is there because the card made it.
  const built = plan([card('a', { paths: ['db/migrations/001_users.sql'] }), card('b')]).replace('db/migrations/001_users.sql\n', 'db/migrations/001_users.sql\n  committed: 1a2b3c4\n');
  assert.deepStrictEqual(reportsOf(built, 'committed'), []);
});

test('a taken migration number is found in another repository and in a folder for each migration', () => {
  const world = h.createWorld({ files: { ...FILES, 'prisma/migrations/20240101_init/migration.sql': 'select 1;\n' } });
  world.addRepo('demo', { 'migrations/versions/004_old.py': '' });
  const text = h.planText({ front: { ...FRONT, 'test_command@demo': 'node --test' }, cards: [card('a', { paths: ['prisma/migrations/20240101_more/migration.sql'] }), card('d', { paths: ['demo/migrations/versions/004_new.py'] })] });
  world.main.write(world.planFile, text);
  const r = confirm(world, 'plan_confirmed');
  assert.strictEqual(r.status, 0, said(r));
  assert.strictEqual((r.json.planReports || []).length, 2, said(r));
  assert.match(r.json.planReports.join('\n'), /20240101_more.*20240101_init/);
  assert.match(r.json.planReports.join('\n'), /demo\/migrations\/versions\/004_new\.py.*004_old\.py/);
});

test('confirm reports a test file of a card that a later card also lists and still confirms', () => {
  assertReports('a test file that a later card also lists');
  // Distinct files, a shared source file and a shared glob give no report; a clean plan has none.
  const shared = plan([card('a', { paths: ['src/a.js', 'src/shared.js', 'test/a.test.js', 'test/**'] }), card('b', { paths: ['src/b.js', 'src/shared.js', 'test/b.test.js', 'test/**'] })]);
  assert.deepStrictEqual(reportsOf(shared, 'shared source'), []);
  assert.deepStrictEqual(reportsOf(row('a clean plan')[1], 'clean'), []);
});

test('a plan with no Needs or no Cards section is not refused (guard)', () => {
  const front = '---\nphase: plan\nplan_confirmed: false\ntests_confirmed: false\n---\n\n# Plan: small\n';
  const plans = [
    ['no sections', `${front}\nFix the label.\n`],
    ['no cards and a situation in prose', `${front}\n## Situation\n\nThe label is wrong today.\n`],
    ['no cards and no needs', `${front}\n## Tests\n\n- the label is right\n`],
    ['cards and no needs', plan(AB)],
  ];
  for (const [label, text] of plans) assert.deepStrictEqual(reportsOf(text, label), [], label);
});

test('only the plan confirmation runs the checks: the tests confirmation is as it was (guard)', () => {
  const world = unconfirmed(REFUSED[2][1].replace('plan_confirmed: false', 'plan_confirmed: true'));
  const r = confirm(world, 'tests_confirmed');
  assert.strictEqual(r.status, 0, said(r));
});

test('confirm as it is for tests runs tests-check before the confirmation', () => {
  const text = fs.readFileSync(path.join(h.PLUGIN, 'commands', 'tests.md'), 'utf8').replace(/\r\n/g, '\n');
  const start = text.indexOf('- **Confirm the section as it is.**');
  const end = text.indexOf('- **Run the tests phase and replace the section.**');
  assert.ok(start !== -1 && end > start, 'the branch is there');
  const branch = text.slice(start, end);
  const check = branch.indexOf('experts.js" tests-check --plan <plan file>');
  const confirmAt = branch.indexOf('present --confirm tests_confirmed');
  assert.ok(check !== -1, `the branch runs tests-check: ${branch}`);
  assert.ok(confirmAt > check, `tests-check comes before the confirmation: ${branch}`);
});
