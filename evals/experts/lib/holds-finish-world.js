'use strict';

// The shared world of holds-finish.test.js (rules 24, 14 and the code checks and stops of rule 27) and
// holds-finish-repairs.test.js (rule 25, and rule 11 in the final repairs): split so the two files run side by side.

const assert = require('node:assert');
const path = require('node:path');
const h = require('./run-harness.js');

const holds = () => require(path.join(h.PLUGIN, 'lib', 'holds.js'));
const source = (value) => `module.exports = ${value};\n`;
const testOf = (name, value) => `const test = require('node:test');\nconst assert = require('node:assert');\ntest('${name} is ${value}', () => assert.strictEqual(require('../src/${name}.js'), ${value}));\n`;
const typeTest = (name) => `const test = require('node:test');\nconst assert = require('node:assert');\ntest('${name} loads', () => assert.ok(require('../src/${name}.js') !== undefined));\n`;
const BASE_TEST = "require('node:test')('base', () => {});\n";
// Green before the run. After card a (src/a.js is 2) it fails until src/c.js says "agreed". It imports nothing, so no
// related run picks it: only a full run meets it. Its failure shows the text of src/c.js.
const WHOLE = [
  "const test = require('node:test');",
  "const assert = require('node:assert');",
  "const fs = require('node:fs');",
  "test('the whole branch agrees', () => {",
  "  if (fs.readFileSync('src/a.js', 'utf8').includes('2')) assert.match(fs.readFileSync('src/c.js', 'utf8'), /agreed/);",
  '});',
  '',
].join('\n');
const BROKEN = source("'broken'");
const AGREED = source("'agreed'");
const FILES = { 'src/a.js': source(1), 'src/b.js': source(1), 'src/c.js': BROKEN, 'test/c.test.js': typeTest('c'), 'test/whole.test.js': WHOLE };
const FRONT = { test_command: 'node --test', test_related_command: 'node --test {tests}' };
const CARD = { name: 'a', paths: ['src/a.js', 'src/b.js', 'src/c.js', 'test/a.test.js'] };
const WORK = { tests: { 'test/a.test.js': testOf('a', 2) }, code: { 'src/a.js': source(2) } };
// A project whose full run is green at every step.
const PLAIN = { 'src/a.js': source(1), 'src/b.js': source(1), 'test/base.test.js': BASE_TEST };

function setup({ files = FILES, front = {}, cards = [CARD], extra = '' } = {}) {
  const world = h.createWorld({ files });
  world.main.write(world.planFile, h.planText({ front: { ...FRONT, ...front }, cards, extra }));
  world.confirm();
  world.main.commit('the confirmed plan');
  return world;
}

const diagnosis = (extra = {}) => ({ cause: 'the branch does not agree with itself', signature: 'whole', suggestedFix: 'make c agree', confidence: 'high', kind: 'fix', ...extra });
const isDiagnose = (agent) => /^full-suite.*:diagnose$/.test(agent.label);
const isFullFix = (agent) => /^full-suite:fix-\d+$/.test(agent.label);
const isReviewFix = (agent) => /^review-fix:\d+$/.test(agent.label);
const fullFixes = (done) => done.calls.filter((c) => /^full-suite:fix-\d+$/.test(c.label));
const finding = (file, extra = {}) => ({ file, line: 1, what: `a fault in ${file}`, howItFails: 'it gives the wrong value', confidence: 'high', severity: 'high', ...extra });

/** The real run. A test that gives no diagnosis of its own gets one that asks for a fix. */
const go = (world, { cards = { a: WORK }, findings = {}, override = null, before, relay, maxCalls } = {}) => world.run(world.start(), h.standardModels({
  cards,
  findings,
  override: async (agent) => {
    const own = override ? await override(agent) : undefined;
    if (own !== undefined) return own;
    return isDiagnose(agent) ? diagnosis() : undefined;
  },
}), { before, relay, maxCalls });

/** A fake fix that edits through `change` and then runs the real verify command. */
const fixes = (agent, change, extra = {}) => {
  const changed = (typeof change === 'function' ? change(agent) : agent.edit(change)) || [];
  return h.built(agent.verify({ targeted: 'node --test' }), changed, extra);
};
const red = (failureOutput, changed = []) => ({ green: false, filesChanged: changed, failureOutput, summary: `tried ${failureOutput}` });

function reportOf(world, result) {
  return world.main.read(world.finish(result).report);
}
const subjects = (world) => world.main.git('log', '--format=%s').split('\n');
const committed = (world, base) => world.main.git('log', '--format=', '--name-only', `${base}..HEAD`).split('\n').filter((f) => f && !f.startsWith('PLAN-') && f !== '.gitignore');

/** The report and the summary both say that the branch is not ready. */
function notReady(world, result, why = '') {
  const report = reportOf(world, result);
  assert.match(result.summary, /NOT READY TO MERGE|NOT REVIEWED/, `${why}: ${result.summary}`);
  assert.match(report, /NOT READY TO MERGE|NOT REVIEWED/, `${why}: ${report}`);
  assert.match(report, /Do not merge/i, `${why}: ${report}`);
  assert.doesNotMatch(report, /Before merging/, why);
  return { report };
}

/** The report and the summary of a run that is ready. */
function ready(world, result) {
  assert.doesNotMatch(result.summary, /NOT READY|NOT REVIEWED|NOT GREEN/, result.summary);
  const report = reportOf(world, result);
  assert.match(report, /Before merging: /, report);
  assert.doesNotMatch(report, /Do not merge/i);
}

const isCheck = (agent) => /^review-fixups/.test(agent.who) && agent.role !== 'recheck' && agent.role !== 'refute';

module.exports = {
  h, holds, source, testOf, typeTest, BASE_TEST, WHOLE, BROKEN, AGREED, FILES, FRONT, CARD, WORK, PLAIN, setup, diagnosis, isDiagnose, isFullFix,
  isReviewFix, fullFixes, finding, go, fixes, red, reportOf, subjects, committed, notReady, ready, isCheck,
};
