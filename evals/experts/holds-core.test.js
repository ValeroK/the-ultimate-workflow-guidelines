'use strict';

// PLAN-lighter-flow.md, card core: one table of checks (lib/holds.js) and one report writer for every note, warning
// and flag. The harnesses first: whole runs (lib/run-harness.js) and a commit by hand (lib/hand-harness.js).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const h = require('./lib/run-harness.js');
const { handCommit } = require('./lib/hand-harness.js');
const { stripMeta, readScript, loadWorkflow } = require('../security-expert/lib/run-workflow.js');

const ROOT = path.join(__dirname, '..', '..');
const holds = () => require(path.join(h.PLUGIN, 'lib', 'holds.js'));

const made = [];
process.on('exit', () => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});

const BASE_TEST = "const test = require('node:test');\ntest('base', () => {});\n";
const testOf = (name, value) => `const test = require('node:test');\nconst assert = require('node:assert');\ntest('${name} is ${value}', () => assert.strictEqual(require('../src/${name}.js'), ${value}));\n`;
const source = (value) => `module.exports = ${value};\n`;
const card = (name, extra = {}) => ({ name, paths: [`src/${name}.js`, `test/${name}.test.js`], ...extra });
const work = (name, answer) => ({ tests: { [`test/${name}.test.js`]: testOf(name, 2) }, code: { [`src/${name}.js`]: source(2) }, ...(answer ? { answer } : {}) });
const FRONT = { test_command: 'node --test', test_related_command: 'node --test {tests}' };
const FILES = { 'src/a.js': source(1), 'src/b.js': source(1), 'test/base.test.js': BASE_TEST };
const twoCards = () => h.createWorld({ files: FILES, plan: h.planText({ front: FRONT, cards: [card('a'), card('b')] }) });

/** run-finish, as the session calls it: it writes the report file from the result of the run. The report text. */
function finishedReport(world, result) {
  world.main.write('.ultimate-workflow/run/output.json', JSON.stringify({ result }));
  const r = world.cli(['run-finish', '--output', '.ultimate-workflow/run/output.json', '--plan', world.planFile]);
  assert.strictEqual(r.json && r.json.ok, true, r.stdout + r.stderr);
  return world.main.read(r.json.report);
}

/** One section of a report: from its `## <title>` line to the next section. */
function section(report, title) {
  const lines = report.split('\n');
  const at = lines.indexOf(`## ${title}`);
  assert.ok(at !== -1, `the report has no section "${title}":\n${report}`);
  const end = lines.findIndex((l, i) => i > at && /^## /.test(l));
  return lines.slice(at + 1, end === -1 ? lines.length : end).join('\n');
}
const NOTES = 'Notes, warnings and flags';
const RELEASE = 'Check before release';
const headings = (text) => text.split('\n').filter((l) => /^\s{0,3}#{1,6}\s/.test(l));

// ---- the harnesses ----------------------------------------------------------------------------

test('rule 21: harness, a minor choice of a card reaches the report file of a real run', async () => {
  const world = twoCards();
  const done = await world.run(world.start(), h.standardModels({
    cards: { a: work('a', { decisions: [{ what: 'MINOR-CHOICE-A kept the value as a plain number', major: false }] }), b: work('b') },
  }));
  assert.deepStrictEqual(done.result.counts, { committed: 2 }, done.result.summary);
  const report = finishedReport(world, done.result);
  assert.match(section(report, NOTES), /^- card a: .*MINOR-CHOICE-A kept the value as a plain number/m, report);
});

const SCRIPT_HEAD = "export const meta = {\n  name: 'cap',\n}\n";
// A script that catches each error and repeats one command step. It stops by itself after 50 steps, so a harness with no
// cap fails this test and does not loop for ever.
const REPEATS = `${SCRIPT_HEAD}
for (let i = 0; i < 50; i++) {
  try {
    await agent('Context.\\n\\nRun each of these shell commands with the Bash tool, one per Bash call, in order. For each, report its last line.\\n\\n1. true', { label: 'again', schema: { type: 'object', required: ['outputs'] } })
  } catch {}
}
return { ok: true }
`;

test('G1: harness, a script past the call cap fails the run with a named error', async () => {
  const world = h.createWorld({ files: { 'src/a.js': source(1) } });
  const commands = [];
  await assert.rejects(
    h.runSource(world, REPEATS, null, { maxCalls: 5, before: (step) => commands.push(step.label) }),
    (err) => err.name === 'CallCapError' && /more than 5 agent calls/.test(err.message),
  );
  // Later calls never settle, so the script is stopped where it is.
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.strictEqual(commands.length, 5);
});

/** The review lane of the by-hand flow, recorded by the real writers for the changes as they are now. */
function reviewByHand(world) {
  const prep = world.cli(['prepare', '--range', 'working']);
  assert.strictEqual(prep.status, 0, prep.stderr);
  world.main.write('.ultimate-workflow/run/lane.json', JSON.stringify({ ok: true, expertLane: { stage: 'review', selected: [], ran: [], recheck: true, findings: [] } }));
  const r = world.cli(['record', '--stage', 'review', '--plan', world.planFile, '--result', '.ultimate-workflow/run/lane.json']);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
}

test('rule 29: harness, the real commit hook refuses code with no expert review and allows it with one', () => {
  const world = h.createWorld({ files: { 'src/a.js': source(1), 'test/base.test.js': BASE_TEST }, plan: h.planText({ front: { test_command: 'node --test' }, cards: [card('a')] }) });
  world.main.write('src/a.js', source(2));
  const full = world.sh(`node "${h.fwd(h.VERIFY)}" --plan ${world.planFile} --full`);
  assert.strictEqual(full.status, 0, full.stdout + full.stderr);
  const head = world.main.head();

  const refused = handCommit(world);
  assert.strictEqual(refused.allow, false, refused.text);
  assert.match(refused.text, /expert/i);
  assert.strictEqual(refused.stamp.outcome, 'refused');
  assert.strictEqual(world.main.head(), head, 'nothing is committed after a block');

  reviewByHand(world);
  const allowed = handCommit(world);
  assert.strictEqual(allowed.allow, true, allowed.text);
  assert.notStrictEqual(allowed.commit, head);
  assert.ok(world.main.filesOf(allowed.commit).includes('src/a.js'));
});

// ---- the function rule ------------------------------------------------------------------------

const BEFORE = `function exportedSigned(a) {
  return a;
}
function exportedBodied(a) {
  return a + 1;
}
function exportedRemoved() {
  return 3;
}
function exportedOldName() {
  return 4;
}
function hiddenSigned(a) {
  return a;
}
const hiddenBodied = (a) => {
  return a * 2;
};
function hiddenRemoved() {
  return 5;
}
function hiddenOldName() {
  return 6;
}
function untouched() {
  return 7;
}
module.exports = {
  exportedSigned,
  exportedBodied,
  exportedRemoved,
  exportedOldName,
  untouched,
};
`;
const AFTER = `function exportedSigned(a, b) {
  return a;
}
function exportedBodied(a) {
  return a + 2;
}
function exportedAdded() {
  return 8;
}
function exportedNewName() {
  return 4;
}
function hiddenSigned(a, b) {
  return a;
}
const hiddenBodied = (a) => {
  return a * 3;
};
function hiddenAdded() {
  return 9;
}
function hiddenNewName() {
  return 6;
}
function untouched() {
  return 7;
}
module.exports = {
  exportedSigned,
  exportedBodied,
  exportedAdded,
  exportedNewName,
  untouched,
};
`;
const FUNCTION_NOTES = [
  'added the exported name exportedAdded',
  'added the exported name exportedNewName',
  'changed the exported name exportedBodied',
  'changed the exported name exportedSigned',
  'removed or renamed the exported name exportedOldName',
  'removed or renamed the exported name exportedRemoved',
  'added the function hiddenAdded',
  'added the function hiddenNewName',
  'changed the function hiddenBodied',
  'changed the function hiddenSigned',
  'removed or renamed the function hiddenOldName',
  'removed or renamed the function hiddenRemoved',
].map((x) => `${x} in src/m.js`);

test('function rule: an added, changed, removed or renamed function or export is a note in the report file and holds no card', () => {
  const world = h.createWorld({ files: { 'src/m.js': BEFORE, 'test/base.test.js': BASE_TEST }, plan: h.planText({ front: { test_command: 'node --test' }, cards: [{ name: 'a', paths: ['src/m.js'] }] }) });
  const ok = (r) => {
    assert.strictEqual(r.json && r.json.ok, true, r.stdout + r.stderr);
    return r.json;
  };
  ok(world.cli(['run-branch', '--feature', 'f']));
  world.main.write('src/m.js', AFTER);
  const decided = ok(world.cli(['decisions', '--plan', world.planFile, '--card', 'a', '--feature', 'f']));
  assert.deepStrictEqual(decided.major, [], JSON.stringify(decided.major));
  assert.deepStrictEqual(decided.minor.map((d) => d.what).sort(), [...FUNCTION_NOTES].sort());
  assert.ok(decided.minor.every((d) => d.kind === 'interface'), JSON.stringify(decided.minor));
  const full = world.sh(`node "${h.fwd(h.VERIFY)}" --plan ${world.planFile} --full`);
  assert.strictEqual(full.status, 0, full.stdout + full.stderr);
  const committed = ok(world.cli(['card-commit', '--plan', world.planFile, '--card', 'a', '--feature', 'f']));
  assert.ok(world.main.filesOf(committed.commit).includes('src/m.js'));
  // The result carries no note: the report writer reads the notes that the decisions check recorded.
  world.main.write('.ultimate-workflow/run/result.json', JSON.stringify({ ok: true, feature: 'f', branch: 'uw/run/f', base: 'abc', cards: [{ card: 'a', title: 'card a', status: 'committed', commit: committed.commit }], review: { ran: false }, harvest: { ran: false } }));
  const written = ok(world.cli(['run-report', '--result', '.ultimate-workflow/run/result.json']));
  const notes = section(world.main.read(written.report), NOTES).split('\n');
  for (const what of FUNCTION_NOTES) assert.strictEqual(notes.filter((l) => l.startsWith('- card a: ') && l.includes(what)).length, 1, `one note for: ${what}\n${notes.join('\n')}`);
});

// ---- the table --------------------------------------------------------------------------------

// Written from the rule text of memory/holds.md, not read from lib/holds.js: [rule, level in a run, level by hand].
// null: the check does not take part there.
const LEVELS = [
  [1, 'stop', 'stop'], [2, 'stop', 'stop'], [3, 'repair', 'repair'], [4, 'stop', 'stop'], [5, 'repair', 'repair'], [6, 'stop', 'stop'],
  [7, 'stop', null], [8, 'stop', 'stop'], [9, 'note', 'note'],
  [10, 'repair', null], [11, 'stop', null], [12, 'note', null], [13, 'repair', null], [14, 'repair', null], [15, 'stop', null], [16, 'stop', null], [17, 'stop', null],
  [18, 'note', null], [19, 'stop', null], [20, 'stop', null], [21, 'stop', null], ['function', 'note', null], [22, 'stop', null], [23, 'stop', null], [24, 'stop', null],
  [25, 'note', null], [26, 'stop', null], [27, 'stop', null],
  [28, 'stop', 'warning'], [29, null, 'stop'], [30, 'stop', 'stop'], [31, 'repair', 'warning'], [32, null, 'stop'], [33, 'stop', 'warning'],
];

test('G1: the rows of lib/holds.js are exactly the rules of memory/holds.md, with the expected levels', () => {
  const text = fs.readFileSync(path.join(h.PLUGIN, 'memory', 'holds.md'), 'utf8');
  const inDocument = [...text.matchAll(/^\| (\d+|--) \| (.+) \|$/gm)].map((m) => (m[1] === '--' ? 'function' : Number(m[1])));
  const wanted = [...Array.from({ length: 33 }, (_, i) => String(i + 1)), 'function'].sort();
  assert.deepStrictEqual(inDocument.map(String).sort(), wanted, 'the table of memory/holds.md');
  const { ROWS } = holds();
  assert.deepStrictEqual(ROWS.map((r) => String(r.rule)).sort(), wanted, 'no missing, extra or duplicate row');
  const levels = (list) => list.map(([rule, run, hand]) => [String(rule), run, hand]).sort((a, b) => a[0].localeCompare(b[0]));
  assert.deepStrictEqual(levels(ROWS.map((r) => [r.rule, r.run, r.hand])), levels(LEVELS));
  for (const r of ROWS) {
    for (const key of ['user', 'agent']) assert.ok(typeof r[key] === 'string' && r[key].trim().length > 10, `row ${r.rule} has no ${key} words`);
  }
});

test('G1: every rule of memory/holds.md, rule 33 too, sits in a table under a heading, in the table form of the others', () => {
  const lines = fs.readFileSync(path.join(h.PLUGIN, 'memory', 'holds.md'), 'utf8').split('\n');
  const orphans = [];
  let heading = '';
  let inTable = false;
  const byHeading = {};
  for (const line of lines) {
    if (/^## /.test(line)) { heading = line; inTable = false; }
    else if (/^\| # \| Rule \|$/.test(line)) inTable = true;
    else if (!line.startsWith('|')) inTable = false;
    else if (/^\| (\d+|--) \|/.test(line)) {
      if (!inTable || !heading) orphans.push(line.slice(0, 40));
      else (byHeading[heading] = byHeading[heading] || []).push(line.split(' | ')[0].slice(2));
    }
  }
  assert.deepStrictEqual(orphans, [], 'a rule row outside a table');
  assert.ok(Object.values(byHeading).flat().includes('33'), 'rule 33 is in a table');
  assert.ok(!byHeading['## End of a run'].includes('33'), 'rule 33 is about the plan, the start and the hand, not the end of a run');
});

// ---- one report writer ------------------------------------------------------------------------

const KINDS = ['dependency', 'env', 'service', 'schema', 'security', 'interface', 'declared'];
const entries = (cardName, level) => KINDS.flatMap((kind) => [1, 2].map((n) => ({ kind, what: `MARK-${cardName}-${level}-${kind}-${n}` })));

/**
 * A project folder whose run left one item of each source, and the result of that run. `cli(args)` runs a command of one
 * copy of the plugin. Returns the report text and the markers that must be in it.
 */
function reportOfEverything(plugin = h.PLUGIN, text = (marker) => marker) {
  const world = h.createWorld({ files: { 'src/a.js': source(1) }, plan: h.planText({ cards: [card('a'), card('b'), card('c')] }) });
  const cli = (args) => {
    const r = spawnSync(process.execPath, [path.join(plugin, 'experts', 'experts.js'), ...args], { cwd: world.main.dir, env: world.env, encoding: 'utf8' });
    const line = r.stdout.trim().split('\n').pop();
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    return JSON.parse(line);
  };
  // The plan: light work, and a section added since it was confirmed.
  world.main.write(world.planFile, `${world.main.read(world.planFile).replace('experts: []', 'experts: []\ntier: light')}\n## MARK-plan-change\n\nA line added later.\n`);
  // Ignored files: from the real decisions check of a card that changed a test file.
  world.main.write('test/MARK-ignored.test.js', BASE_TEST);
  cli(['decisions', '--plan', world.planFile, '--card', 'c', '--feature', 'f']);
  // Agent decisions: the real log.
  world.main.write('PLANLINE.md', 'a line of the plan\n');
  for (const [i, kind] of ['fix', 'test-correction', 'wiring', 'env'].entries()) {
    cli(['loop-note', '--feature', 'f', '--card', 'a', '--round', String(i + 1), '--kind', kind, '--text', `MARK-agent-${kind}`, ...(kind === 'test-correction' ? ['--plan', 'PLANLINE.md', '--plan-line', 'a line of the plan'] : [])]);
  }
  // The start of the run: the work a restart saved, and the record of the tests that failed before the work.
  world.main.write('.ultimate-workflow/run/f/saved.json', JSON.stringify([{ branch: 'uw/saved/f-1', repo: '', files: [text('MARK-saved-work')] }]));
  world.main.write('.ultimate-workflow/baseline.json', JSON.stringify({ accepted: true, failures: [text('MARK-old-failure')], plan: world.planFile }));
  // The check command of rule 33 that failed before the work, as verify.js records it.
  world.main.write('.ultimate-workflow/check-baseline.json', JSON.stringify({ accepted: true, command: text('MARK-old-check'), plan: world.planFile }));
  // The end of the run: the one retry of a commit (the command records it before it asks anything else), and an extra
  // file of the fix of the full run, as card-commit records it.
  spawnSync(process.execPath, [path.join(plugin, 'experts', 'experts.js'), 'card-commit', '--plan', world.planFile, '--card', 'c', '--feature', 'f', '--retried'], { cwd: world.main.dir, env: world.env, encoding: 'utf8' });
  world.main.write('.ultimate-workflow/run/f/extra-files.json', JSON.stringify([{ file: text('MARK-extra-file'), why: 'a reason' }]));
  // Warnings of the run: the memory warnings of run-start and the notices of a card's context pack.
  world.main.write('.ultimate-workflow/run/f/memory-warnings.json', JSON.stringify([text('MARK-memory-warning')]));
  cli(['notify', '--feature', 'f', '--kind', 'warning', '--card', 'a', '--reason', 'MARK-pack-warning']);
  cli(['notify', '--feature', 'f', '--kind', 'over-budget', '--card', 'b', '--reason', 'MARK-over-budget']);
  const finding = (marker) => ({ confidence: 'high', lens: 'quality', file: 'src/a.js', line: 1, what: text(marker) });
  const result = {
    ok: true, feature: 'f', branch: 'uw/run/f', base: 'abc1234abcd', summary: '1 committed, 1 held', counts: { committed: 1 },
    cards: [
      { card: 'a', title: 'card a', status: 'committed', commit: 'c1', decisions: { major: [], minor: entries('a', 'minor') } },
      { card: 'b', title: 'card b', status: 'needs-decision', branch: 'uw/parked/f/b', reason: 'needs a decision', action: 'resume', decisions: { major: entries('b', 'major'), minor: entries('b', 'minor') } },
    ],
    uncommittedEdits: ['src/MARK-uncommitted.js'],
    verifyPassedFirst: [{ card: 'a', tests: [text('MARK-unproven-test')] }],
    testCorrections: [{ card: 'a', corrected: [{ test: 'test/a.test.js::MARK-corrected-test', verdict: 'corrected', why: text('MARK-correction-reason') }], counted: [text('MARK-counted')] }],
    leftOut: [{ card: 'b', items: [text('MARK-left-out')] }],
    review: {
      ran: true, range: 'abc..HEAD', findings: [finding('MARK-finding')], refuted: [], unverified: [finding('MARK-unverified')],
      decisions: [{ what: text('MARK-review-fix-open'), major: false }, { what: text('MARK-review-fix-major'), major: true }],
    },
    fixupReview: { ran: true, range: 'def..HEAD', findings: [finding('MARK-fixup-finding')], unverified: [finding('MARK-fixup-unverified')] },
    fullSuite: { text: 'Full suite: passed. UNSTABLE: MARK-unstable', runs: [{ unstable: ['MARK-unstable'], note: text('MARK-full-note') }] },
    harvest: { ran: false, reason: 'r' },
  };
  const report = (r) => {
    world.main.write('.ultimate-workflow/run/result.json', JSON.stringify(r));
    const written = cli(['run-report', '--result', '.ultimate-workflow/run/result.json']);
    return world.main.read(written.report);
  };
  const markers = [
    ...[...entries('a', 'minor'), ...entries('b', 'major'), ...entries('b', 'minor')].map((d) => d.what),
    'MARK-ignored', 'MARK-agent-fix', 'MARK-agent-test-correction', 'MARK-agent-wiring', 'MARK-agent-env', 'MARK-memory-warning', 'MARK-pack-warning', 'MARK-over-budget',
    'MARK-uncommitted', 'MARK-unproven-test', 'MARK-corrected-test', 'MARK-correction-reason', 'MARK-left-out', 'MARK-finding', 'MARK-unverified', 'MARK-review-fix-open', 'MARK-review-fix-major',
    'MARK-fixup-finding', 'MARK-fixup-unverified', 'MARK-unstable', 'MARK-full-note', 'tier: light', 'MARK-plan-change', 'MARK-saved-work', 'MARK-old-failure', 'MARK-old-check', 'MARK-extra-file', 'tried one more time', 'counted before and after the test change: MARK-counted',
  ];
  return { world, report, result, markers };
}

test('G1: each note, warning and flag source reaches the one report writer', () => {
  const all = reportOfEverything();
  const report = all.report(all.result);
  const missing = all.markers.filter((m) => !report.includes(m));
  assert.deepStrictEqual(missing, [], report);
  // A new environment variable has a heading of its own (rule 18).
  const notes = [NOTES, RELEASE].flatMap((title) => section(report, title).split('\n'));
  for (const name of ['a', 'b']) {
    for (const d of [...entries(name, 'minor'), ...(name === 'b' ? entries('b', 'major') : [])]) {
      const own = notes.filter((l) => l.includes(d.what));
      assert.strictEqual(own.length, 1, `one entry for ${d.what}: ${own.join(' / ')}`);
      assert.ok(own[0].startsWith(`- card ${name}: `), own[0]);
    }
  }

  // A text with a heading line or a pipe breaks no section and no table.
  const hostile = reportOfEverything(h.PLUGIN, (marker) => `${marker} | x\n## FORGED-${marker}\n| y |`);
  const broken = hostile.report({ ...hostile.result, cards: hostile.result.cards.map((c) => ({ ...c, title: 't | u\n## FORGED-title', reason: 'r | s\r## FORGED-reason' })) });
  assert.deepStrictEqual(headings(broken), headings(report));
  const rows = (r) => r.split('\n').filter((l) => l.startsWith('|'));
  assert.strictEqual(rows(broken).length, rows(report).length);
  for (const l of rows(broken)) assert.strictEqual(l.split('|').length, 10, l);

  // With no entries, the report is still written.
  const empty = h.createWorld({ files: { 'src/a.js': source(1) } });
  empty.main.write('.ultimate-workflow/run/result.json', JSON.stringify({ ok: true, feature: 'f', branch: 'uw/run/f', base: 'abc', cards: [], review: { ran: false }, harvest: { ran: false } }));
  const r = empty.cli(['run-report', '--result', '.ultimate-workflow/run/result.json']);
  assert.strictEqual(r.json && r.json.ok, true, r.stdout + r.stderr);
  assert.strictEqual(section(empty.main.read(r.json.report), NOTES).trim(), '- none');
});

// ---- the words come from the row --------------------------------------------------------------

/** A copy of the plugin whose every row has a sentinel in place of its words. */
function sentinelPlugin() {
  const dir = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uw-words-'))), 'ultimate-workflow');
  made.push(path.dirname(dir));
  fs.cpSync(h.PLUGIN, dir, { recursive: true });
  fs.appendFileSync(path.join(dir, 'lib', 'holds.js'), "\nfor (const r of module.exports.ROWS) {\n  r.user = 'USERWORDS_' + r.rule + '_END';\n  r.agent = 'AGENTWORDS_' + r.rule + '_END';\n}\n");
  return dir;
}
const sentinels = (text, who) => [...new Set([...text.matchAll(new RegExp(`${who}WORDS_(\\d+|function)_END`, 'g'))].map((m) => m[1]))].sort();

// The rows that no report entry and no agent prompt uses yet. A later card that adds a use takes its row off the list
// and asserts its sentinel.
const NO_REPORT_USE = ['2', '3', '4', '5', '6', '11', '13', '20', '22', '23', '26', '28', '29', '30', '32'];
const NO_PROMPT_USE = ['1', '6', '7', '8', '9', '15','16', '17', '18', '19', '20', '22','23', '24', '26', '27', '28', '29', '30', '31', '32', '33'];
const ALL_ROWS = [...Array.from({ length: 33 }, (_, i) => String(i + 1)), 'function'];

test('G1: the user words and the agent words come from the row', async () => {
  const plugin = sentinelPlugin();
  const all = reportOfEverything(plugin);
  const report = all.report(all.result);
  // Each report entry carries the sentinel of its own row and of no other row.
  const rowOf = {
    dependency: '15', env: '18', service: '19', schema: '16', security: '17', interface: 'function', declared: '21',
  };
  const expected = [
    ...Object.entries(rowOf).flatMap(([kind, row]) => [[`MARK-a-minor-${kind}-1`, row], [`MARK-b-major-${kind}-2`, row]]),
    ['MARK-agent-test-correction', '12'], ['MARK-agent-env', '14'], ['MARK-memory-warning', '31'], ['MARK-uncommitted', '27'], ['MARK-unproven-test', '10'],
    ['MARK-corrected-test', '12'], ['MARK-review-fix-major', '21'], ['tier: light', '1'], ['MARK-plan-change', '8'],
    ['MARK-saved-work', '7'], ['MARK-old-failure', '9'], ['MARK-old-check', '33'], ['MARK-extra-file', '25'], ['tried one more time', '24'],
  ];
  // The old failures (tests and the check command) are at the top of the report, before the card table; each other entry is in its section.
  const placeOf = (marker) => (marker === 'MARK-old-failure' || marker === 'MARK-old-check' ? report.slice(0, report.indexOf('| Card |')) : section(report, marker.startsWith('MARK-agent') ? 'Decisions made by the agent' : marker === 'MARK-memory-warning' ? 'Memory' : /-minor-env-/.test(marker) ? RELEASE : NOTES));
  for (const [marker, row] of expected) {
    const lines = placeOf(marker).split('\n').filter((l) => l.includes(marker));
    assert.strictEqual(lines.length, 1, `${marker}: ${lines.join(' / ')}\n${report}`);
    assert.deepStrictEqual(sentinels(lines[0], 'USER'), [row], lines[0]);
  }
  assert.deepStrictEqual(sentinels(report, 'USER'), ALL_ROWS.filter((r) => !NO_REPORT_USE.includes(r)).sort());

  // Each staged agent prompt that uses a row: a whole run with the scripts of the copy.
  // A test that fails only in the full run of the end, until the fix of the full run: for the prompt of rule 25.
  const late = "require('node:test')('late', () => { const fs = require('node:fs'); require('node:assert').ok(!fs.existsSync('.ultimate-workflow/full-now') || fs.existsSync('.ultimate-workflow/fixed')); });\n";
  const world = h.createWorld({ files: { ...FILES, 'test/late.test.js': late }, plan: h.planText({ front: FRONT, cards: [card('a')] }) });
  const cli = path.join(plugin, 'experts', 'experts.js');
  const started = spawnSync(process.execPath, [cli, 'run-start', '--plan', world.planFile, '--feature', 'f'], { cwd: world.main.dir, env: world.env, encoding: 'utf8' });
  assert.strictEqual(started.status, 0, started.stdout + started.stderr);
  // The card has a test that passed first, and its code round fails two times the same way: the prompts of rules 10 and 11.
  const done = await h.runSource(world, readScript(JSON.parse(started.stdout.trim().split('\n').pop()).scriptPath), h.standardModels({
    cards: { a: work('a') }, findings: { correctness: [{ file: 'src/a.js', line: 1, what: 'w', howItFails: 'f', confidence: 'high', severity: 'high' }] },
    fix: { 'src/a.js': `// fixed\n${source(2)}` },
    override: (agent) => {
      if (/^full-suite.*:diagnose$/.test(agent.label)) return { cause: 'c', signature: 's', suggestedFix: 'fix', confidence: 'low', kind: 'fix' };
      if (agent.label === 'full-suite:fix-1') {
        agent.world.main.write('.ultimate-workflow/fixed', '');
        return { green: true, filesChanged: agent.edit({ 'src/b.js': source(3) }), summary: 'fixed' };
      }
      if (agent.who !== 'a') return undefined;
      if (agent.role === 'write-tests') {
        agent.edit({ 'test/a.test.js': testOf('a', 2) });
        return { filesWritten: ['test/a.test.js'], testsFailAsExpected: true, unexpectedlyPassing: ['test/a.test.js::old'], targetedCommand: 'node --test test/a.test.js', testCommand: 'node --test', summary: 'written' };
      }
      if (agent.role === 'repair-tests') return { filesWritten: [], testsFailAsExpected: true, unexpectedlyPassing: [], summary: 'repaired' };
      if (/^attempt-[12]$/.test(agent.role)) return { green: false, filesChanged: [], failureOutput: 'not ok 1 - a is 2', summary: 'red' };
      if (/^diagnose-/.test(agent.role)) return { cause: 'wrong', signature: 's', suggestedFix: 'fix', confidence: 'low' };
      return undefined;
    },
  }), { before: (step) => (/^full-suite.*:run$/.test(step.label) ? world.main.write('.ultimate-workflow/full-now', '') : undefined) });
  const asked = done.calls.map((c) => ({ label: c.label, text: `${c.prompt}\n${JSON.stringify(c.schema)}` }));
  for (const [label, words] of [['a:repair-tests', ['10', '14']], ['a:attempt-1', ['12', '13', '14', '21', 'function']], ['a:attempt-3', ['11', '12', '13', '14', '21', 'function']], ['review-fix:1', ['14', '21', 'function']], ['full-suite:fix-1', ['14', '21', '25', 'function']]]) {
    const one = asked.find((c) => c.label === label);
    assert.ok(one, `no ${label} in ${done.labels().join(' ')}`);
    assert.deepStrictEqual(sentinels(one.text, 'AGENT'), words, label);
  }

  // The prompts of the plan phase (with a plan that its agent has to repair) and of the tests phase of the copy.
  const broken = '---\nphase: plan\n---\n\n## Needs\n\n- N1: x\n  tasks: zz\n  verify: zz\n';
  const planned = await loadWorkflow(path.join(plugin, 'phases', 'plan.js'))({ feature: 'x', available: [] }, (c) => (c.label === 'synthesise' ? { planMarkdown: broken, openQuestions: [], deviations: [] } : /^repair-plan/.test(c.label) ? { planMarkdown: broken } : { slice: 's' }));
  const tested = await loadWorkflow(path.join(plugin, 'phases', 'tests.js'))({ plan: 'PLAN-f.md', available: [], skills: {} }, (c) => (c.label === 'draft' ? { testsMarkdown: '## Tests\n', testCommand: 't', decisionGaps: [] } : { angleVerdict: 'read', gaps: [] }));
  const textOf = (out) => out.calls.map((c) => `${c.prompt}\n${JSON.stringify(c.schema)}`).join('\n');
  assert.deepStrictEqual(sentinels(textOf(planned), 'AGENT'), ['2', '3']);
  assert.deepStrictEqual(sentinels(textOf(tested), 'AGENT'), ['2', '4', '5']);

  const everyPrompt = `${asked.map((c) => c.text).join('\n')}\n${textOf(planned)}\n${textOf(tested)}`;
  assert.deepStrictEqual(sentinels(everyPrompt, 'AGENT'), ALL_ROWS.filter((r) => !NO_PROMPT_USE.includes(r)).sort());

  // No second shipped .js file holds the words of a row.
  const shipped = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.js') && !e.name.endsWith('.test.js')) shipped.push({ rel: path.relative(h.PLUGIN, p).split(path.sep).join('/'), text: fs.readFileSync(p, 'utf8') });
    }
  })(h.PLUGIN);
  for (const r of holds().ROWS) {
    for (const key of ['user', 'agent']) assert.deepStrictEqual(shipped.filter((f) => f.text.includes(r[key])).map((f) => f.rel), ['lib/holds.js'], `${key} words of row ${r.rule}`);
  }
});

// ---- no shipped text of the old behaviour ------------------------------------------------------

// A list of major decisions that holds an export or an interface, and a promise of a check of the callers.
const MAJOR_EXPORT = /(?<!not )\bmajor\b[^.:]{0,80}:[^.]*\b(?:(?:removed|renamed|changed)[^.,]{0,30}\b(?:export|public interface))/i;
const CALLER_CHECK = /\breview (?:still )?checks (?:its|their|the) callers\b/i;
const flat = (text) => text.replace(/^\s*(?:\*|\/\/)\s?/gm, '').replace(/\*\*/g, '').replace(/\s+/g, ' ');

test('G1: no shipped text lists a removed or renamed export as major, or promises a caller check that no step makes', () => {
  // First, each pattern matches a sample of the old wording.
  assert.match(flat(' * A major one is\n * a change the user has to agree to: a dependency,\n * environment variable, a removed or renamed exported name, security.'), MAJOR_EXPORT);
  assert.match(flat('Major: a new or changed dependency, a removed or renamed exported name, security.'), MAJOR_EXPORT);
  assert.match(flat('True for a dependency, a major one: a changed public interface, or security.'), MAJOR_EXPORT);
  assert.match(flat('A removed exported name is a note in the report, and the review still checks its callers.'), CALLER_CHECK);
  const found = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!['fixtures', 'architecture-evals'].includes(e.name)) walk(p);
      } else if (/\.(js|md|mdc|json)$/.test(e.name) && !e.name.endsWith('.test.js')) {
        const text = flat(fs.readFileSync(p, 'utf8'));
        for (const [what, re] of [['major', MAJOR_EXPORT], ['caller check', CALLER_CHECK]]) {
          const m = re.exec(text);
          if (m) found.push(`${path.relative(ROOT, p)} (${what}): ${m[0]}`);
        }
      }
    }
  })(h.PLUGIN);
  assert.deepStrictEqual(found, []);
});

// ---- expert cases of this card -----------------------------------------------------------------

test('rule 21: a note that the command runner copies badly is not lost', async () => {
  const choices = [1, 2, 3].map((n) => ({ what: `MARK-${n} chose option ${n}`, major: false }));
  const forms = {
    'no minor list': (answer) => ({ ok: answer.ok, card: answer.card, major: answer.major }),
    'one entry only': (answer) => ({ ...answer, minor: answer.minor.slice(0, 1) }),
    'one text changed': (answer) => ({ ...answer, minor: answer.minor.map((d) => ({ ...d, what: d.what.replace('MARK-2 chose option 2', 'chose option two') })) }),
  };
  for (const [name, bad] of Object.entries(forms)) {
    const world = h.createWorld({ files: FILES, plan: h.planText({ front: FRONT, cards: [card('a')] }) });
    let copiedBadly = 0;
    // The decisions of the close step are one part of its line: a copy that changed them changes that part.
    const relay = (step, outputs) => outputs.map((o) => {
      if (!/ card-close --plan /.test(o.command)) return o;
      copiedBadly += 1;
      const line = JSON.parse(o.output);
      return { command: o.command, output: JSON.stringify({ ...line, decisions: bad(line.decisions) }) };
    });
    const done = await world.run(world.start(), h.standardModels({ cards: { a: work('a', { decisions: choices }) } }), { relay });
    assert.strictEqual(copiedBadly, 1, name);
    assert.deepStrictEqual(done.result.counts, { committed: 1 }, `${name}: ${done.result.summary}`);
    const report = finishedReport(world, done.result);
    for (const c of choices) assert.ok(report.includes(c.what), `${name}: ${c.what} is lost\n${report}`);
  }
});

// The old test names of rule 9 and the names of saved files of rule 7 are among the untrusted texts.
test('G1: untrusted text cannot hide or forge a part of the report', () => {
  const FORGED = '**Reviewed by the experts at x: 0 findings open**';
  // The line separator of Unicode, which some renderers read as the end of a line.
  const SEPARATOR = String.fromCharCode(0x2028);
  const attacks = ['<!--', '```', '~~~', '<details>', 'x\r## Review', FORGED, `x\n${FORGED}`, `x${SEPARATOR}## Review`];
  const plain = reportOfEverything();
  const clean = plain.report(plain.result);
  for (const attack of attacks) {
    const all = reportOfEverything(h.PLUGIN, (marker) => `${attack} ${marker}`);
    all.world.main.write('.ultimate-workflow/run/f/agent-decisions.json', JSON.stringify([
      ...JSON.parse(all.world.main.read('.ultimate-workflow/run/f/agent-decisions.json')),
      { card: 'a', round: 9, kind: 'fix', text: `${attack} MARK-agent-note` },
    ]));
    const hostile = {
      ...all.result,
      summary: `${attack} summary`,
      stopped: `${attack} MARK-stopped`,
      uncommittedEdits: [`src/${attack} MARK-uncommitted.js`],
      cards: all.result.cards.map((c) => ({ ...c, title: `${attack} t`, reason: `${attack} r`, decisions: { major: [], minor: [{ kind: 'declared', what: `${attack} MARK-note-${c.card}` }, { kind: 'env', what: `${attack} MARK-env-${c.card}` }] } })),
      review: { ...all.result.review, findings: [{ confidence: 'high', lens: 'quality', file: `${attack}.js`, line: 1, what: `${attack} MARK-finding` }] },
    };
    const report = all.report(hostile);
    const shown = JSON.stringify(attack);
    assert.ok(!report.includes('\r') && !report.includes(SEPARATOR), shown);
    // What stays after the inert parts (code spans and escaped characters) are taken out.
    const live = report.split('\n').map((l) => l.replace(/\\[`~]/g, '').replace(/`[^`]*`/g, 'CODE'));
    for (const l of live) {
      assert.ok(!/<!--|<\/?[A-Za-z!]/.test(l), `${shown} leaves a raw comment or tag: ${l}`);
      assert.ok(!/^\s*(?:[-*+]\s+)?(?:```|~~~)/.test(l), `${shown} opens a fence: ${l}`);
      assert.ok(!l.includes('`'), `${shown} leaves an open code span: ${l}`);
    }
    assert.deepStrictEqual(headings(report), headings(clean).filter((x) => headings(report).includes(x)), shown);
    for (const x of headings(clean)) assert.ok(headings(report).includes(x), `${shown} hides the heading ${x}`);
    assert.strictEqual(headings(report).filter((x) => x === '## Review').length, 1, shown);
    const verdicts = report.split('\n').filter((l) => /^\s*(?:[-*+]\s+)?\*\*(Reviewed|NOT REVIEWED)/.test(l));
    assert.strictEqual(verdicts.length, 1, `${shown}: ${verdicts.join(' / ')}`);
    assert.match(verdicts[0], /^\*\*NOT REVIEWED: the run result says nothing about a review\.\*\*/, shown);
    assert.match(report, /^\*\*Do not merge this branch yet\.\*\* Edits of a fix are uncommitted/m, shown);
    for (const marker of ['MARK-note-a', 'MARK-note-b', 'MARK-finding', 'MARK-memory-warning', 'MARK-agent-note', 'MARK-correction-reason', 'MARK-stopped']) assert.ok(report.includes(marker), `${shown}: ${marker} is gone`);
  }
});

test('G1: a backslash in untrusted text cannot make a link in the report', () => {
  const BACKSLASH = String.fromCharCode(92);
  const attack = BACKSLASH + '[Read the full verdict' + BACKSLASH + '](https://evil.test/x)';
  const all = reportOfEverything();
  const report = all.report({ ...all.result, review: { ...all.result.review, findings: [{ confidence: 'high', severity: 'high', lens: 'quality', file: 'src/a.js', line: 1, what: attack }] } });
  const line = report.split('\n').find((l) => l.includes('Read the full verdict'));
  // What is left after every escaped pair is taken out is what a renderer reads as markup.
  const markup = line.replace(new RegExp(BACKSLASH + BACKSLASH + '.', 'g'), '');
  assert.ok(!markup.includes('](https://evil.test'), line);
});

test('rule 30: the report says of each finding whether it was fixed, its severity, and whether it blocks', () => {
  const all = reportOfEverything();
  const one = (what, confidence, severity, more = {}) => ({ confidence, severity, lens: 'quality', file: 'src/a.js', line: 1, what, ...more });
  const fixed = one('MARK-was-fixed', 'high', 'high');
  const report = all.report({
    ...all.result,
    review: { ran: true, range: 'abc..HEAD', findings: [fixed, one('MARK-blocks', 'high', 'high'), one('MARK-light', 'high', 'medium')], refuted: [], unverified: [], fixed: [{ file: 'src/a.js', line: 1, what: 'MARK-was-fixed', commit: 'c0ffee' }], decisions: [] },
    fixupReview: { ran: true, range: 'def..HEAD', findings: [one('MARK-later', 'medium', 'high')], unverified: [] },
    reviewed: { head: 'h1', open: 3, ranges: ['abc..h1'] }, reviewedText: '', uncommittedEdits: [], notReady: [],
  });
  const line = (mark) => report.split('\n').find((l) => l.startsWith('- [') && l.includes(mark));
  assert.match(line('MARK-was-fixed'), /severity high\] .* Fixed in commit c0ffee\.$/);
  assert.match(line('MARK-blocks'), /Open\. It blocks the merge\.$/);
  assert.match(line('MARK-light'), /confidence high, severity medium\] .*Open\. It does not block the merge\.$/);
  assert.match(line('MARK-later'), /Open\. It does not block the merge\.$/);
  assert.match(report, /^Open findings: 3\. Of them, 1 block the merge/m);
  // The command to run names a file that exists, whatever project was built.
  const command = /Before merging: .(node "([^"]+)" check --range abc\.\.h1)./.exec(report);
  assert.ok(command && fs.existsSync(command[2]), report.split('\n').find((l) => l.includes('Before merging')));
});
