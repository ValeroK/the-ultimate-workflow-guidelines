'use strict';

// The run of the host-practice plan: an implementer's test run outlasted the Bash tool's default 2 minutes, was moved to
// the background, and was waited on with a loop whose `pgrep -f verify.js` matched the loop itself, for 400 s. The
// build and fix prompts now ask for the Bash timeout 600000 and no background test run.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const read = (...p) => fs.readFileSync(path.join(PLUGIN, ...p), 'utf8');

const f = require('./lib/holds-finish-world.js');

/**
 * A whole run whose child commands alone have `value` in BASH_MAX_TIMEOUT_MS (undefined: not set): the prompts of the
 * build, of a review fix and of a repair of the full run, and the staged script.
 */
async function promptsWith(value) {
  const world = f.setup({ files: { ...f.FILES, 'test/b.test.js': f.typeTest('b') } });
  delete world.env.BASH_MAX_TIMEOUT_MS;
  if (value !== undefined) world.env.BASH_MAX_TIMEOUT_MS = value;
  const started = world.start();
  const script = fs.readFileSync(started.scriptPath, 'utf8');
  delete world.env.BASH_MAX_TIMEOUT_MS;
  const done = await world.run(started, f.h.standardModels({
    cards: { a: f.WORK },
    findings: { correctness: [f.finding('src/b.js')] },
    override: (agent) => {
      if (f.isDiagnose(agent)) return f.diagnosis();
      // The test of b changes with it, so the related run of this fix runs that test and not the full suite.
      if (f.isReviewFix(agent)) return f.fixes(agent, { 'src/b.js': f.source(2), 'test/b.test.js': `${f.typeTest('b')}// checked\n` });
      if (f.isFullFix(agent)) return f.fixes(agent, { 'src/c.js': f.AGREED });
      return undefined;
    },
  }));
  const calls = ['a:attempt-1', 'review-fix:1', 'full-suite:fix-1'].map((label) => {
    const call = done.calls.find((c) => c.label === label);
    assert.ok(call, `no agent "${label}": ${done.labels().join(' ')}`);
    return call;
  });
  return { calls, script };
}

test('the test time in the prompts follows the host setting', async () => {
  const own = process.env.BASH_MAX_TIMEOUT_MS;
  // The test's own process has another value: the staged script has no `process` on the real host.
  process.env.BASH_MAX_TIMEOUT_MS = '1234567';
  try {
    for (const [value, expected] of [['3600000', '3600000'], [undefined, '600000'], ['', '600000'], ['one hour', '600000']]) {
      const { calls, script } = await promptsWith(value);
      for (const call of calls) {
        const where = `${call.label} with ${JSON.stringify(value)}`;
        assert.match(call.prompt, new RegExp(`timeout ${expected}\\b`), where);
        if (expected !== '600000') assert.doesNotMatch(call.prompt, /\b600000\b/, where);
        assert.doesNotMatch(call.prompt, /\b1234567\b/, where);
        assert.match(call.prompt, /(never|do not)[^.]*background/i, where);
      }
      assert.ok(!script.includes('process.env'), 'the host script has no `process`');
    }
  } finally {
    if (own === undefined) delete process.env.BASH_MAX_TIMEOUT_MS;
    else process.env.BASH_MAX_TIMEOUT_MS = own;
  }
});

test('the build loop and the fix rules of the run both carry the test time rule', () => {
  const shared = read('lib', 'phase-shared.js');
  assert.match(shared, /const TEST_TIME_RULE = 'A test run can take minutes: give each Bash call that runs tests the timeout 600000/);
  const loop = shared.slice(shared.indexOf('// @@section build-loop'), shared.indexOf('// @@section protocol-text'));
  assert.ok(loop.includes('const TEST_TIME_RULE'), 'the rule is inside the build-loop section that the phase scripts paste');
  assert.match(loop, /report whether it is green\.`\n\} \$\{TEST_TIME_RULE\}/);
  assert.match(read('phases', 'run.js'), /report whether it is green\.`\} \$\{TEST_TIME_RULE\} List in decisions/);
});
