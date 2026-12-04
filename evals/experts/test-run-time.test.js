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

test('the build loop and the fix rules of the run both carry the test time rule', () => {
  const shared = read('lib', 'phase-shared.js');
  assert.match(shared, /const TEST_TIME_RULE = 'A test run can take minutes: give each Bash call that runs tests the timeout 600000/);
  const loop = shared.slice(shared.indexOf('// @@section build-loop'), shared.indexOf('// @@section protocol-text'));
  assert.ok(loop.includes('const TEST_TIME_RULE'), 'the rule is inside the build-loop section that the phase scripts paste');
  assert.match(loop, /report whether it is green\.`\n\} \$\{TEST_TIME_RULE\}/);
  assert.match(read('phases', 'run.js'), /report whether it is green\.`\} \$\{TEST_TIME_RULE\} List in decisions/);
});
