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
