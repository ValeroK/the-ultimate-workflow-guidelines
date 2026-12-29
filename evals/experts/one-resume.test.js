'use strict';

// PLAN-simplify, card one-resume. The resume object the run is given is built by one pure function of the card
// fields in the plan (decision, parked), what unpark brought back, and what the user asked for. The flags only
// say which card and why; they carry no state of their own.

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const rules = require(path.join(PLUGIN, 'lib', 'run-rules.js'));

test('resume: the resume object is built by one pure function from the flags and the card fields', () => {
  assert.strictEqual(typeof rules.resumeObject, 'function');
  // No flag: nothing to build.
  assert.strictEqual(rules.resumeObject({ flag: null }), null);
  // --resume with no card: resume everything left.
  assert.deepStrictEqual(rules.resumeObject({ flag: { all: true } }), { all: true });
  // A parked card with no decision: continues from its parked work, with the test files unpark brought back.
  assert.deepStrictEqual(
    rules.resumeObject({ flag: { card: 'b', reason: 'fixed the test', accept: false }, held: { name: 'b', parked: { branch: 'uw/parked/f/b' } }, back: { testFiles: ['t.js'] }, feature: 'f' }),
    { card: 'b', reason: 'fixed the test', testFiles: ['t.js'] }
  );
  // A held decision, accepted: the decision rides along.
  assert.deepStrictEqual(
    rules.resumeObject({ flag: { card: 'b', reason: 'ok', accept: true }, held: { name: 'b', decision: 'adds a dependency' }, back: { testFiles: [] }, feature: 'f' }),
    { card: 'b', reason: 'ok', testFiles: [], accepted: 'adds a dependency' }
  );
  // A held decision, not accepted: the card runs again from its tests and avoids the decision; the branch comes from the plan field.
  assert.deepStrictEqual(
    rules.resumeObject({ flag: { card: 'b', reason: 'no', accept: false }, held: { name: 'b', decision: 'adds a dependency', parked: { branch: 'uw/parked/f/b' } }, feature: 'f' }),
    { card: 'b', rerun: true, reason: 'no', avoid: 'adds a dependency', heldBranch: 'uw/parked/f/b' }
  );
  // ... and when the plan has no parked field the branch is the computed one.
  assert.strictEqual(rules.resumeObject({ flag: { card: 'b', reason: 'no' }, held: { name: 'b', decision: 'd' }, feature: 'f' }).heldBranch, 'uw/parked/f/b');
});

test('a handled stop for a person is not given to the card again', () => {
  const resume = (lastStop) => rules.resumeObject({ flag: { card: 'b', reason: 'done', accept: false }, held: { name: 'b' }, back: { testFiles: [] }, feature: 'f', lastStop });
  assert.strictEqual(resume('needs a person: allow the edit of .env').lastStop, undefined);
  assert.strictEqual(resume('not green: red 3 times').lastStop, 'not green: red 3 times');
});

test('the answer of the user does not accept a decision', () => {
  const answered = rules.resumeObject({ flag: { card: 'b', reason: 'yes, do it', accept: false }, held: { name: 'b', decision: 'adds a dependency' }, feature: 'f' });
  assert.strictEqual(answered.rerun, true);
  assert.strictEqual(answered.avoid, 'adds a dependency');
  assert.strictEqual(answered.accepted, undefined);
  assert.strictEqual(answered.reason, 'yes, do it');
});
