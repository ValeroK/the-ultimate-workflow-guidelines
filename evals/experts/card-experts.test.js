'use strict';

// A card's `experts:` field is still parsed: it is part of the card's hash in the confirmation record. It no longer
// chooses who reviews; the review experts come from the diff (experts.js reviewExperts).

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const cards = require(path.join(PLUGIN, 'experts', 'cards.js'));

const PLAN = `---
plan_confirmed: true
tests_confirmed: true
experts: [frontend, quality, developer, security, architect]
---

# PLAN: x

## Cards

- 8a: the ui
  paths: src/ui/**
  experts: [frontend, quality]
- 9: the api
  paths: src/api/**
  experts: [security, developer]
- 10: misc
  paths: src/misc/**
- 11: nothing needed
  paths: src/static/**
  experts: []
`;

// --- the card field ----------------------------------------------------------------------------

test('a card with no experts field has none; [] is a decision of its own', () => {
  const list = cards.parseCards(PLAN);
  assert.equal(list.find((c) => c.name === '10').experts, undefined);
  assert.deepStrictEqual(list.find((c) => c.name === '11').experts, []);
  assert.deepStrictEqual(list.find((c) => c.name === '8a').experts, ['frontend', 'quality']);
});

test('the field reads as a comma list, with Windows line endings and tabs', () => {
  const crlf = PLAN.replace(/\n/g, '\r\n').replace('\r\n  experts: [frontend, quality]', '\r\n\texperts: frontend, quality');
  assert.deepStrictEqual(cards.findCard(crlf, '8a').experts, ['frontend', 'quality']);
});

// --- addCard writes no experts line --------------------------------------------------------------

test('addCard with experts given writes no experts line, and the new card reads none', () => {
  const out = cards.addCard(PLAN, { name: 'new', title: 'added', paths: ['src/new/**'], experts: ['security'] });
  assert.equal(cards.findCard(out, 'new').experts, undefined);
  assert.ok(!out.slice(out.indexOf('- new:')).includes('experts:'), 'no experts line in the new card');
});

test('addCard leaves the experts lines of the existing cards byte for byte', () => {
  const out = cards.addCard(PLAN, { name: 'new', title: 'added', paths: ['src/new/**'], experts: ['security'] });
  for (const line of ['  experts: [frontend, quality]', '  experts: [security, developer]', '  experts: []']) {
    assert.ok(out.includes(`\n${line}\n`), `kept: ${line}`);
  }
  assert.deepStrictEqual(cards.findCard(out, '8a').experts, ['frontend', 'quality']);
  assert.deepStrictEqual(cards.findCard(out, '9').experts, ['security', 'developer']);
  assert.deepStrictEqual(cards.findCard(out, '11').experts, []);
});

test('addCard with experts given still writes the other lines in order', () => {
  const out = cards.addCard('# T\n\n## Cards\n\n- a: first\n  paths: x/**\n', {
    name: 'b', title: 'second', paths: ['y/**'], carried: ['one', 'two'], experts: ['security'], depends: ['a'],
  });
  assert.equal(out.replace(/\n+$/, ''), '# T\n\n## Cards\n\n- a: first\n  paths: x/**\n- b: second\n  paths: y/**\n  carried: one; two\n  depends: a');
});
