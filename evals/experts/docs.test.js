'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const PAYLOAD = path.join(ROOT, '.cursor-plugin', 'ultimate-workflow');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// The README and the docs make claims about the expert flow. These check that the claims
// point at things that exist and agree with each other, so they cannot drift quietly.

const README = read('README.md');
const COOKBOOK = read('docs/adding-an-expert.md');
const VETTING = read('docs/what-a-good-expert-looks-like.md');

test('the README explains domain experts, with the flow diagram and the honest limits', () => {
  assert.match(README, /^## Domain experts$/m);
  const section = README.slice(README.indexOf('## Domain experts'), README.indexOf('## Starting a brand new project?'));
  for (const needle of ['/plan', '/tests', '/build', 'commit', '/ultimate-workflow:experts', 'refused until', 'can only ADD', 'YOU confirm the plan', 'YOU confirm the tests', 'YOU dismiss', 'makes the evidence stale', 'treats the expert input as requirements']) {
    assert.ok(section.includes(needle), `the experts section never says: ${needle}`);
  }
  assert.match(section, /The honest limits/);
  assert.match(section, /promising, not proven/);
});

test('every /ultimate-workflow: command the README names exists', () => {
  const named = [...new Set([...README.matchAll(/\/ultimate-workflow:([a-z-]+)/g)].map((m) => m[1]))];
  assert.ok(named.includes('experts'));
  for (const name of named) {
    assert.ok(fs.existsSync(path.join(PAYLOAD, 'commands', `${name}.md`)), `the README names /ultimate-workflow:${name}, which has no command file`);
  }
});

test('the README links to docs that exist', () => {
  const links = [...README.matchAll(/\]\((docs\/[^)#]+)\)/g)].map((m) => m[1]);
  assert.ok(links.includes('docs/adding-an-expert.md'));
  assert.ok(links.includes('docs/what-a-good-expert-looks-like.md'));
  assert.ok(links.includes('docs/gates.md'));
  for (const l of links) assert.ok(fs.existsSync(path.join(ROOT, l)), `the README links to ${l}, which does not exist`);
});

test('the README and the cookbook quote the same selection numbers', () => {
  for (const doc of [README, COOKBOOK, VETTING]) {
    assert.match(doc, /12 of 12/);
    assert.match(doc, /5 of 6/);
  }
});

test('the README host table says where the commit gate runs', () => {
  assert.match(README, /Commit refused until the experts have reviewed \| Yes, with the gates on \| No \| No/);
});

test('the layout in the README lists the experts folder, and the folder exists', () => {
  assert.match(README, /hooks\/\s+memory\/\s+experts\//);
  assert.ok(fs.existsSync(path.join(PAYLOAD, 'experts')));
});

test('the gates doc lists G6 and the experts key of the status JSON, and the status JSON really has it', () => {
  const gates = read('docs/gates.md');
  assert.match(gates, /\| G6 \|/);
  assert.match(gates, /"experts":\s+\{/);
  const status = fs.readFileSync(path.join(PAYLOAD, 'hooks', 'status.js'), 'utf8');
  assert.ok(status.includes('experts: expertsReport'));
});

test('the changelog records the experts work in the section above 3.1.0', () => {
  const log = read('CHANGELOG.md');
  // The section is renamed from Unreleased to the version at release; either heading counts.
  const start = log.search(/^## \[(Unreleased|4\.0\.0)\]/m);
  const unreleased = log.slice(start, log.indexOf('## [3.1.0]'));
  for (const needle of ['Domain experts', '/ultimate-workflow:experts', 'Gate G6', 'route.js', 'Known gaps']) {
    assert.ok(unreleased.includes(needle), `the changelog never mentions: ${needle}`);
  }
});

test('AGENTS.md points at both expert docs', () => {
  const agents = read('AGENTS.md');
  assert.ok(agents.includes('`docs/adding-an-expert.md`'));
  assert.ok(agents.includes('`docs/what-a-good-expert-looks-like.md`'));
});

// ---- the vetting guide ------------------------------------------------------------------

test('the vetting guide has its ten properties, numbered, each in bold', () => {
  for (let i = 1; i <= 10; i++) {
    assert.match(VETTING, new RegExp(`^\\*\\*${i}\\. `, 'm'), `property ${i} is missing`);
  }
  assert.doesNotMatch(VETTING, /^\*\*11\. /m);
});

test('the vetting guide has the sections a reviewer needs, in an order that reads', () => {
  const order = ['## How to read this', '## What a good expert looks like', '## Red flags', '## If it came from someone else', '## The scorecard', '## What the contract cannot tell you', '## The security expert against this list', '## Recording the decision'];
  let at = -1;
  for (const h of order) {
    const i = VETTING.indexOf(h);
    assert.ok(i > at, `${h} is missing or out of order`);
    at = i;
  }
});

test('the scorecard has twelve numbered checks, each with who does it, and the first runs the real verify command', () => {
  const table = VETTING.slice(VETTING.indexOf('## The scorecard'), VETTING.indexOf('## What the contract cannot tell you'));
  const rows = [...table.matchAll(/^\| (\d+) \| (.+?) \| (.+?) \| (.+?) \| (.+?) \|$/gm)];
  assert.deepStrictEqual(rows.map((r) => Number(r[1])), Array.from({ length: 12 }, (_, i) => i + 1));
  for (const r of rows) assert.match(r[5], /code|model|person|numbers/, `check ${r[1]} never says who does it`);
  const verify = read('AGENTS.md').match(/`(node --test "\.cursor-plugin[^`]+)`/)[1];
  assert.ok(rows[0][3].includes(verify), 'check 1 is not the repository\'s own verify command');
});

test('the guide marks its own bars as proposals, and names the replay tool that now ships', () => {
  assert.match(VETTING, /The "passes when" column is a proposal/);
  assert.ok(VETTING.includes('`evals/experts/manual/replay.js`'));
  assert.ok(fs.existsSync(path.join(ROOT, 'evals', 'experts', 'manual', 'replay.js')));
  assert.doesNotMatch(VETTING, /is not committed/);
});

test('every path the vetting guide mentions exists or is a labelled placeholder', () => {
  const refs = [...VETTING.matchAll(/`((?:agents|experts|phases|evals|docs|vendor|hooks)\/[A-Za-z0-9_./<>*-]+)`/g)].map((m) => m[1]);
  assert.ok(refs.length >= 4);
  for (const ref of refs) {
    if (/<|\*|\.\.\./.test(ref)) continue;
    const candidates = [path.join(ROOT, ref), path.join(PAYLOAD, ref)];
    assert.ok(candidates.some((c) => fs.existsSync(c)), `the guide points at ${ref}, which does not exist`);
  }
});

test('the vetting guide names the contract rules by what the contract really checks', () => {
  const contract = fs.readFileSync(path.join(ROOT, 'evals', 'experts', 'lib', 'contract.js'), 'utf8');
  assert.ok(contract.includes('BYTE_BUDGET = 60 * 1024'), 'the guide says 60 KB');
  assert.match(VETTING, /60 KB/);
  assert.ok(contract.includes('DECLARED_TOOLS'));
  assert.match(VETTING, /DECLARED_TOOLS/);
});

test('the guide\'s worked example agrees with what ships: the security expert has the references it counts', () => {
  const refs = fs.readdirSync(path.join(PAYLOAD, 'experts', 'security', 'references'));
  assert.ok(refs.includes('CHANGES.md'));
  assert.strictEqual(refs.filter((f) => f !== 'CHANGES.md').length, 5, 'the guide says five reference files and a changes record');
  assert.match(VETTING, /Five reference files and a changes record/);
});

// ---- the public site mirrors the README's experts section --------------------------------

const SITE = read('docs/index.html');

test('the site explains domain experts, with the same flow and the same honest limits as the README', () => {
  assert.match(SITE, /<h2>Domain experts<\/h2>/);
  const section = SITE.slice(SITE.indexOf('<h2>Domain experts</h2>'), SITE.indexOf('<h2>Starting a brand new project?</h2>'));
  for (const needle of ['/plan', '/tests', '/build', 'commit', '/ultimate-workflow:experts', 'refused until', 'can only ADD', 'YOU confirm the plan', 'YOU confirm the tests', 'YOU dismiss', 'makes the evidence stale', 'treats the expert input as requirements', 'Code decides', 'A model decides', 'The honest limits', 'Promising, not proven', '12 of 12', '5 of 6']) {
    assert.ok(section.includes(needle), `the site never says: ${needle}`);
  }
});

test('the site links to the expert docs, and they exist next to it', () => {
  for (const f of ['adding-an-expert.md', 'what-a-good-expert-looks-like.md']) {
    assert.ok(SITE.includes(`href="${f}"`), `the site never links to ${f}`);
    assert.ok(fs.existsSync(path.join(ROOT, 'docs', f)), `${f} is not next to the site`);
  }
});

test('the site host table carries the same two expert rows as the README', () => {
  assert.match(SITE, /Domain experts at plan, tests and review<\/td><td>Yes<\/td><td>You invoke <code>uw-expert-&lt;name&gt;<\/code> by hand<\/td><td>No/);
  assert.match(README, /Domain experts at plan, tests and review \| Yes \| You invoke `uw-expert-<name>` by hand/);
  assert.match(SITE, /Commit refused until the experts have reviewed<\/td><td>Yes, with the gates on<\/td><td>No<\/td><td>No/);
});

test('the site\'s flow diagram has the same lines as the README\'s', () => {
  const lines = (text) => text.split('\n').map((l) => l.replace(/&[a-z]+;/g, '').trim()).filter((l) => /YOU|refused until|can only ADD|stale|requirements|a model is asked/.test(l));
  const fromReadme = lines(README.slice(README.indexOf('## Domain experts'), README.indexOf('What you see:')));
  const fromSite = lines(SITE.slice(SITE.indexOf('<h2>Domain experts</h2>'), SITE.indexOf('</pre>', SITE.indexOf('<h2>Domain experts</h2>'))));
  assert.ok(fromReadme.length >= 6);
  assert.deepStrictEqual(fromSite, fromReadme);
});

// --- run.md says what the code does (PLAN-run-fixes.md, card run-md, tests 79 to 82, and test 64) ---

const RUN_MD = read('.cursor-plugin/ultimate-workflow/phases/run.md');
// run.js names the shared build loop with a `// @shared` line; the rules are read from the assembled script, the one users run.
const RUN_JS = require('../security-expert/lib/run-workflow.js').readScript(path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow', 'phases', 'run.js'));
const NUMBER_WORDS = { 1: 'one', 2: 'two', 3: 'three', 4: 'four', 5: 'five' };

test('run-md 79: run.md round rules match run.js', () => {
  const cap = /^const ROUND_CAP = (\d+)$/m.exec(RUN_JS);
  assert.ok(cap, 'run.js no longer declares ROUND_CAP');
  assert.ok(NUMBER_WORDS[cap[1]], `no word for ${cap[1]} rounds`);
  assert.ok(RUN_MD.includes(`implements in up to ${NUMBER_WORDS[cap[1]]} rounds`), `run.md does not say "up to ${NUMBER_WORDS[cap[1]]} rounds"`);
  // The two early stops of the build loop, each with its sentence in the guide.
  const rules = [
    { code: /if \(next && next\.testMayBeWrong\) \{/, phrase: 'after one round when the diagnosis says the test or the plan is wrong, not the code' },
    { code: /if \(next && priorSignature && next\.signature === priorSignature\) \{/, phrase: 'after two when the same failure comes back' },
  ];
  for (const r of rules) {
    assert.match(RUN_JS, r.code, `run.js no longer has the early stop that run.md describes as: ${r.phrase}`);
    assert.ok(RUN_MD.includes(r.phrase), `run.md does not say: ${r.phrase}`);
  }
  assert.ok(!RUN_MD.includes('implements in up to three rounds with a fresh diagnosis after each failure, checks scope'), 'the old sentence with no exceptions is back');
});

test('run-md 80: run.md says the .gitignore commit happens only when the line was missing', () => {
  assert.ok(RUN_MD.includes('commits that one line on the run branch only when the line was missing'));
  assert.ok(!RUN_MD.includes('and commits that one line on the run branch itself'), 'the old "always committed" wording is back');
  // The code it describes: run-start commits only when ensureIgnored added the line.
  assert.match(read('.cursor-plugin/ultimate-workflow/experts/autopilot.js'), /if \(ignored\.added\)/);
});

test('run-md 81: run.md says review, fix-up and harvest wait for parked cards and the harvest branch may be uw/harvest/<feature>-2', () => {
  assert.ok(RUN_MD.includes('wait until no card is parked, held for a decision or blocked'));
  assert.ok(RUN_MD.includes('`uw/harvest/<feature>-2`'));
  assert.match(RUN_MD, /how to run the review and the harvest by hand/);
});

// PLAN-run-faults.md, card 10, reverses "one desktop notification per run, at the end".
test('run-md 82: run.md says which notices reach the desktop, and when', () => {
  assert.ok(RUN_MD.includes('**Desktop notices: a held decision and a stop when they happen, and one at the end.**'));
  assert.ok(!RUN_MD.includes('One desktop notification per run'), 'the old wording is back');
  assert.ok(!RUN_MD.includes('is therefore seen at the end, not when it happens'), 'the old wording is back');
  assert.match(RUN_MD, /Only the kinds `needs-decision`, `stopped` and `finished` reach the desktop/);
  assert.match(RUN_MD, /one per card and kind, and at most 10 beside the end notice/);
  assert.ok(RUN_MD.includes(`at most ${require('../../.cursor-plugin/ultimate-workflow/experts/autopilot.js').NOTIFY_LIMIT} beside`), 'the number is the one in the code');
});

test('one-notice 64: run.md tells the session to send notify --kind finished with stopped when the run ended without one', () => {
  const at = RUN_MD.indexOf('When the run ended without its own finished notice');
  assert.ok(at > RUN_MD.indexOf('## 4. When it returns'), 'the rule is in the section about the return');
  const rule = RUN_MD.slice(at, at + 1200);
  assert.match(rule, /notify --feature <feature> --kind finished --reason "stopped: /);
  assert.match(rule, /exactly one/);
});

// --- release (PLAN-run-fixes.md, card release, test 86) -------------------------------------------

test('release 86: CHANGELOG 4.8.0 names the unattended-run fixes', () => {
  const log = read('CHANGELOG.md');
  const start = log.search(/^## \[4\.8\.0\]/m);
  assert.ok(start >= 0, 'no 4.8.0 entry');
  const entry = log.slice(start, log.indexOf('\n## [', start + 1));
  const at = entry.indexOf('### Fixed (the unattended run)');
  assert.ok(at > 0, 'the 4.8.0 entry has no "### Fixed (the unattended run)" section');
  const section = entry.slice(at);
  // One fixed phrase per fault of the first unattended run, items 4 to 16 of PLAN-run-fixes.md (and the cost columns).
  const items = {
    4: 'judges the card being committed',
    5: 'asked once more',
    6: 'goes inside the card list',
    7: 'names the files in conflict',
    8: 'more than one fix-up card',
    9: 'gets its own branch',
    10: 'wait until no card is parked',
    11: 'whole in the report',
    12: 'One desktop notification per run',
    13: 'parked after one round',
    14: 'a plan in a subfolder',
    15: 'only when the line was missing',
    16: '`experts.js claims`',
    17: 'Pack (est.), Tokens and Cache read',
  };
  for (const [n, phrase] of Object.entries(items)) assert.ok(section.includes(phrase), `item ${n} is not named: "${phrase}"`);
  assert.doesNotMatch(log, /^## \[4\.9\.0\]/m, 'these fixes ship inside 4.8.0');
});

// Review of the whole branch (2026-11-13): the session-side fallback must also cover a run whose script
// finished while the step that sends the finished notice returned nothing, and say how to tell.
test('one-notice 64b: run.md tells the session to look in notifications.jsonl for a finished entry of this run before sending one', () => {
  const at = RUN_MD.indexOf('When the run ended without its own finished notice');
  const rule = RUN_MD.slice(at, at + 1200);
  assert.match(rule, /the script finished but the step that sends the finished notice returned nothing/);
  assert.match(rule, /`\.ultimate-workflow\/run\/<feature>\/notifications\.jsonl`/);
  assert.match(rule, /`"kind":"finished"`[^.]*newer than the run's start/);
  assert.match(rule, /If there is one, send nothing/);
});

test('build loop: ROUND_CAP 3, the same-signature stop, testMayBeWrong and escalationText are in the build loop (lib/phase-shared.js, assembled into phases/build.js), not in a hook', () => {
  const BUILD_JS = require('../security-expert/lib/run-workflow.js').readScript(path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow', 'phases', 'build.js'));
  assert.match(BUILD_JS, /^const ROUND_CAP = 3\s*$/m);
  assert.match(BUILD_JS, /^const VERIFY_ROUND_CAP = 4\s*$/m);
  for (const needle of ['testMayBeWrong', 'escalationText', 'if (round >= cap) break']) assert.ok(BUILD_JS.includes(needle), needle);
  const caps = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', '4.8.0', 'recorded', 'caps.json'), 'utf8'));
  assert.strictEqual(caps.ROUND_CAP['phases/build.js'], 3);
});

// PLAN-needs-driven-flow.md, card 4: source-level checks that the two guides say what the scripts now do. The end-to-end tests
// (needs-flow-e2e.test.js) hold the behaviour; these only keep the words from drifting.
const BUILD_MD = read('.cursor-plugin/ultimate-workflow/commands/build.md');

test('run.md and build.md state the new order, no fix-up card and no boundary check', () => {
  assert.match(RUN_MD, /review[^.\n]*before the (?:one )?full suite/i, 'run.md says the review comes before the full suite');
  assert.match(RUN_MD, /no fix-up card/i, 'run.md says there is no fix-up card');
  assert.match(RUN_MD, /no (?:file-)?boundary check/i, 'run.md says there is no boundary check');
  assert.match(RUN_MD, /loop-step/, 'run.md names loop-step');
  assert.doesNotMatch(RUN_MD, /checks scope from git/, 'the old scope step is still described');
  assert.match(BUILD_MD, /loop-step/, 'build.md names loop-step');
  assert.match(BUILD_MD, /no (?:file-)?boundary check/i, 'build.md says there is no boundary check');
  assert.doesNotMatch(BUILD_MD, /experts\.js" scope /, 'build.md still tells the session to run the scope command');
});
