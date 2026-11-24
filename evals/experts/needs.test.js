'use strict';

// PLAN-needs-driven-flow.md, card 1, goal G1: the plan states needs, the tasks that deliver each and the verify card
// that proves it, plus one situation word. `parseNeeds` reads them, `checkMap` refuses a map that does not close.
// The old `## Cards` format must parse as before.
//
// Format under test (PLAN-needs-driven-flow.md, "Needs, tasks and the map"):
//   ## Needs
//   - N1: <one thing the user can observe>
//     tasks: 1, 2
//     verify: v1
//   ## Situation
//   new: <one line of reason>          (the word is the text before the first colon)
// parseNeeds returns { needs: [{id, text}], map: [{need, tasks, verify}], tasks: [names], situation: {word, reason} | null }.
// checkMap returns { ok, reasons: [text] }.

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const cards = require(path.join(PLUGIN, 'experts', 'cards.js'));
const { confirmHash } = require(path.join(PLUGIN, 'experts', 'experts.js'));

const NEEDS = `## Needs

- N1: a user sees the button
  tasks: 1, 2
  verify: v1
- N2: a user sees the answer
  tasks: 3
  verify: v2
`;
const SITUATION = '## Situation\n\nchange: the sender exists already\n';
const CARDS = `## Cards

- 1: sender
  paths: src/sender.js
- 2: ask field
  paths: src/ask.js
  depends: 1
- 3: answer
  paths: src/answer.js
- v1: verify N1
  depends: 1, 2
- v2: verify N2
  depends: 3
`;
const plan = ({ needs = NEEDS, situation = SITUATION, cardsText = CARDS, tail = '' } = {}) => `---\nplan_confirmed: true\n---\n\n# Plan: demo\n\nGoal text.\n\n${needs}\n${situation}\n${cardsText}${tail}`;

const reasons = (r) => r.reasons.join('\n');

test('parseNeeds returns needs, tasks, map and situation', () => {
  assert.deepStrictEqual(cards.parseNeeds(plan()), {
    needs: [
      { id: 'N1', text: 'a user sees the button' },
      { id: 'N2', text: 'a user sees the answer' },
    ],
    map: [
      { need: 'N1', tasks: ['1', '2'], verify: ['v1'] },
      { need: 'N2', tasks: ['3'], verify: ['v2'] },
    ],
    tasks: ['1', '2', '3'],
    situation: { word: 'change', reason: 'the sender exists already' },
  });
});

test('parseNeeds gives the same object for LF and CRLF text', () => {
  const lf = plan();
  const crlf = lf.replace(/\n/g, '\r\n');
  assert.ok(crlf.includes('\r\n') && !/[^\r]\n/.test(crlf));
  const got = cards.parseNeeds(crlf);
  assert.strictEqual(got.needs.length, 2, 'a CRLF plan never gives zero needs');
  assert.deepStrictEqual(got, cards.parseNeeds(lf));
  assert.deepStrictEqual(cards.checkMap(crlf), cards.checkMap(lf));
});

test('parseNeeds ends at the next heading', () => {
  const text = plan({ needs: `${NEEDS}\n## Notes\n\n- N9: not a need, it is under another heading\n  tasks: 1\n  verify: v1\n` });
  const got = cards.parseNeeds(text);
  assert.deepStrictEqual(got.needs.map((n) => n.id), ['N1', 'N2']);
  assert.deepStrictEqual(got.tasks, ['1', '2', '3']);
});

test('checkMap accepts the map of the fixture', () => {
  assert.deepStrictEqual(cards.checkMap(plan()), { ok: true, reasons: [] });
});

test('checkMap rejects a need with no task', () => {
  const r = cards.checkMap(plan({ needs: NEEDS.replace('tasks: 3', 'tasks:') }));
  assert.strictEqual(r.ok, false);
  assert.match(reasons(r), /N2 has no task/);
});

test('checkMap rejects a task that delivers no need', () => {
  const r = cards.checkMap(plan({ cardsText: `${CARDS}- 4: stray\n  paths: src/stray.js\n` }));
  assert.strictEqual(r.ok, false);
  assert.match(reasons(r), /task 4 delivers no need/);
  assert.doesNotMatch(reasons(r), /task v1|task v2/, 'a verify card is not a task that delivers nothing');
});

test('checkMap rejects a need with no verify card', () => {
  const r = cards.checkMap(plan({ needs: NEEDS.replace('  verify: v2\n', '') }));
  assert.strictEqual(r.ok, false);
  assert.match(reasons(r), /N2 has no verify card/);
});

test('checkMap rejects a duplicate need id', () => {
  const r = cards.checkMap(plan({ needs: `${NEEDS}- N1: the same id again\n  tasks: 3\n  verify: v2\n` }));
  assert.strictEqual(r.ok, false);
  assert.match(reasons(r), /N1 is listed twice/);
});

test('checkMap rejects a task that delivers an id not in the plan', () => {
  const r = cards.checkMap(plan({ needs: NEEDS.replace('tasks: 1, 2', 'tasks: 1, 2, 77') }));
  assert.strictEqual(r.ok, false);
  assert.match(reasons(r), /77 is not a card of the plan/);
});

test('checkMap rejects a verify name that matches no card', () => {
  const r = cards.checkMap(plan({ needs: NEEDS.replace('verify: v2', 'verify: v22') }));
  assert.strictEqual(r.ok, false);
  assert.match(reasons(r), /v22 is not a card of the plan/);
});

test('checkMap rejects an unknown situation, a missing one and two words', () => {
  const rows = [
    ['an unknown word', '## Situation\n\nrefactor: tidy up\n', /situation "refactor"/],
    ['no section', '', /no situation/],
    ['an empty section', '## Situation\n\n', /no situation/],
    ['two words', '## Situation\n\nnew change\n', /situation "new change"/],
    ['a pipe list', '## Situation\n\nnew | change | bugfix\n', /situation "new \| change \| bugfix"/],
  ];
  for (const [name, situation, want] of rows) {
    const r = cards.checkMap(plan({ situation }));
    assert.strictEqual(r.ok, false, name);
    assert.match(reasons(r), want, name);
  }
  for (const word of ['new', 'change', 'bugfix']) {
    assert.strictEqual(cards.checkMap(plan({ situation: `## Situation\n\n${word}: because\n` })).ok, true, word);
  }
});

// The old plan, as the plans before this feature were written: Cards only.
const OLD_PLAN = `---
plan_confirmed: true
---

# PLAN: re-wash

## Cards

- 8: the shell
  paths: dashboard/src/shell/**
- 8a: Command Deck routes
  paths: dashboard/src/app/skills/**, README.md
  carried: CAP-WASH-13 keys stay
  depends: 8
  status: committed 1a2b3c4

## Other notes

- not-a-card: outside the Cards section
`;

test('a plan in the old Cards format parses unchanged', () => {
  assert.deepStrictEqual(cards.parseCards(OLD_PLAN), [
    { name: '8', title: 'the shell', paths: ['dashboard/src/shell/**'], carried: [] },
    { name: '8a', title: 'Command Deck routes', paths: ['dashboard/src/app/skills/**', 'README.md'], carried: ['CAP-WASH-13 keys stay'], depends: ['8'], status: 'committed 1a2b3c4' },
  ]);
  assert.deepStrictEqual(cards.parseNeeds(OLD_PLAN), { needs: [], map: [], tasks: [], situation: null });
  assert.deepStrictEqual(cards.checkMap(OLD_PLAN), { ok: true, reasons: [] }, 'no Needs section is not an error');
});

test('a plan with both Needs and Cards gives a defined result', () => {
  const text = plan();
  assert.deepStrictEqual(cards.parseCards(text).map((c) => c.name), ['1', '2', '3', 'v1', 'v2']);
  assert.deepStrictEqual(cards.parseCards(text).find((c) => c.name === 'v1'), { name: 'v1', title: 'verify N1', paths: [], carried: [], depends: ['1', '2'] });
  assert.deepStrictEqual(cards.parseNeeds(text).needs.map((n) => n.id), ['N1', 'N2']);
  assert.strictEqual(cards.checkMap(text).ok, true);
});

test('parseCards still drops unknown fields', () => {
  const text = '## Cards\n\n- 1: a\n  paths: a.js\n  needs: N1\n  tasks: 9\n  verify: v1\n  proves: N1\n';
  assert.deepStrictEqual(cards.parseCards(text), [{ name: '1', title: 'a', paths: ['a.js'], carried: [] }]);
});

test('the plan hash covers the Needs and Situation text', () => {
  const base = confirmHash(plan());
  assert.strictEqual(confirmHash(plan()), base);
  assert.notStrictEqual(confirmHash(plan({ needs: NEEDS.replace('the button', 'the buttons') })), base, 'one word of a need');
  assert.notStrictEqual(confirmHash(plan({ needs: NEEDS.replace('tasks: 3', 'tasks: 2') })), base, 'one task of a need');
  assert.notStrictEqual(confirmHash(plan({ situation: SITUATION.replace('change', 'bugfix') })), base, 'the situation word');
  assert.notStrictEqual(confirmHash(plan({ situation: SITUATION.replace('already', 'now') })), base, 'one word of the reason');
});
