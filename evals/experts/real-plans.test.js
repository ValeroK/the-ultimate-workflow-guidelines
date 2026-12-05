'use strict';

// The code that reads plans, on the plans of real runs (fixtures/real-plans): Run 1, Run 1e, Run 2a and the light test
// run. Each test checks what the readers yield, not the plan's wording.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const cards = require(path.join(PLUGIN, 'experts', 'cards.js'));
const needs = require(path.join(PLUGIN, 'experts', 'needs.js'));
const { parseFrontMatter } = require(path.join(PLUGIN, 'hooks', 'lib', 'state.js'));

const read = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', 'real-plans', name), 'utf8');
// The plan as run-start read it: the run had not yet written a status on any card.
const unstarted = (text) => text.replace(/^[ \t]+(status|committed):.*\n/gm, '');

const PLANS = {
  'run1-PLAN-parse-price-fr.md': {
    cards: { 1: [], 2: ['1'], v1: ['1', '2'] },
    map: [{ need: 'N1', tasks: ['1'], verify: ['v1'] }, { need: 'N2', tasks: ['1'], verify: ['v1'] }, { need: 'N3', tasks: ['2'], verify: ['v1'] }],
    counts: { 1: 10, 2: 1, v1: 3 },
    pinned: {},
  },
  'run1e-PLAN-swiss-franc-prices.md': {
    cards: { 1: [], 2: ['1'], v1: ['1'], v2: ['2'] },
    map: [{ need: 'N1', tasks: ['1'], verify: ['v1'] }, { need: 'N2', tasks: ['2'], verify: ['v2'] }],
    counts: { 1: 6, 2: 8, v1: 4, v2: 2 },
    pinned: {
      1: ['test_a_dot_without_a_letter_before_it_is_still_a_separator', 'test_rand_glyph_dot_is_not_an_abbreviation_dot'],
      2: ['test_zero_centimes_typographic_dash_variants', 'test_the_dash_characters_are_distinct', 'test_a_trailing_minus_without_a_separator_is_not_a_suffix'],
    },
  },
  'run2a-PLAN-fr-price.md': {
    cards: { abbrev: [], zerocents: ['abbrev'], v1: ['abbrev', 'zerocents'] },
    map: [{ need: 'N1', tasks: ['abbrev'], verify: ['v1'] }, { need: 'N2', tasks: ['zerocents'], verify: ['v1'] }],
    counts: { abbrev: 9, zerocents: 9, v1: 3 },
    // R2-c: the run reported these as "not proven", though the plan pins them.
    pinned: { abbrev: ['test_unparseable_input_returns_none'], zerocents: ['test_unparseable_input_returns_none', 'test_a_bare_separator_is_not_a_number'] },
  },
  'light-PLAN-testrun.md': {
    cards: { money: [], links: ['money'] },
    map: [],
    counts: { money: 4, links: 2 },
    pinned: {},
  },
};

for (const [file, want] of Object.entries(PLANS)) {
  test(`${file}: the cards, needs, test counts and pinned tests the readers find`, () => {
    const text = read(file);
    const got = cards.parseCards(text);
    assert.deepStrictEqual(Object.fromEntries(got.map((c) => [c.name, c.depends || []])), want.cards);
    assert.ok(got.every((c) => c.paths.length > 0), 'every card has paths');
    assert.deepStrictEqual(cards.parseNeeds(text).map, want.map);
    assert.deepStrictEqual(cards.checkMap(text), { ok: true, reasons: [] });
    const check = needs.testsCheck(text, {});
    assert.deepStrictEqual(check.counts, want.counts);
    if (want.map.length > 0) assert.deepStrictEqual(check.reasons, [], 'a plan with needs passes the tests check');
    for (const c of got) assert.deepStrictEqual([...needs.pinnedTests(text, c.name)].sort(), (want.pinned[c.name] || []).slice().sort(), `card ${c.name}`);
  });
}

test('real plans: no card is dropped as redundant, before or after the run; every verify card has tests of its own', () => {
  for (const file of Object.keys(PLANS)) {
    const text = read(file);
    const { test_command: testCommand, check_command: checkCommand = '' } = parseFrontMatter(text).data;
    assert.ok(testCommand, file);
    for (const t of [text, unstarted(text)]) assert.deepStrictEqual(needs.redundantCards(t, { testCommand, checkCommand }), [], file);
    const counts = needs.testsCheck(text, {}).counts;
    for (const v of new Set(cards.parseNeeds(text).map.flatMap((m) => m.verify))) assert.ok(counts[v] > 0, `${file}: verify card ${v}`);
  }
});

test('real plans: the run wrote a commit status on every card of the finished runs', () => {
  for (const file of Object.keys(PLANS)) {
    for (const c of cards.parseCards(read(file))) assert.strictEqual(cards.statusKind(c.status), 'committed', `${file}: ${c.name}`);
    assert.ok(cards.parseCards(unstarted(read(file))).every((c) => ['none', 'pending'].includes(cards.statusKind(c.status))));
  }
});
