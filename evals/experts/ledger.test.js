'use strict';

// The value ledger (PLAN-value-ledger.md, decided 2026-10-29). Code records and adds up; it never
// judges whether a catch was unique or real.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const L = require(path.join(PLUGIN, 'experts', 'ledger.js'));
const tmpDirs = require('./lib/tmp-dirs.js');
const CLI = path.join(PLUGIN, 'experts', 'experts.js');
const tmp = () => tmpDirs.make('uw-ledger-');
const cli = (cwd, ...a) => spawnSync(process.execPath, [CLI, 'ledger', ...a], { cwd, encoding: 'utf8' });

// A line of the skill on disk: a skill basis counts as cited only when its quote is found there (checkBasis).
const SEMANTICS_QUOTE = require(CLI).readSkill(PLUGIN, 'semantics-and-aria').text.split('\n').find((l) => l.startsWith('- ') && l.length > 60).slice(2, 80);

const reviewResult = {
  ok: true,
  findings: [{ lens: 'correctness', file: 'a.ts', what: 'x' }, { lens: 'frontend', file: 'b.tsx', what: 'y' }],
  expertLane: {
    stage: 'review', selected: ['frontend'], ran: ['frontend'], failed: [],
    skillsLoaded: { frontend: ['semantics-and-aria', 'visual-accessibility'] },
    findings: [
      { expert: 'frontend', file: 'b.tsx', basis: 'skill:semantics-and-aria', basisQuote: SEMANTICS_QUOTE },
      { expert: 'frontend', file: 'c.tsx', basis: 'general' },
    ],
    delta: { files: ['b.tsx'], chain: 1, experts: ['frontend'] },
  },
};

test('a run row takes the session\'s numbers and the workflow\'s own lane, and appends one line', () => {
  const dir = tmp();
  const e = L.addRun(dir, 'review', { runId: 'wf_1', tokens: 274959, agents: 4, durationMs: 114000, workarounds: ['embedded args'] }, reviewResult);
  assert.equal(e.phase, 'review');
  assert.deepStrictEqual(e.experts.ran, ['frontend']);
  assert.deepStrictEqual(e.review.byBasis, { skill: 1, reference: 0, general: 1, missing: 0 });
  assert.deepStrictEqual(e.review.uncited, { frontend: ['visual-accessibility'] });
  assert.equal(e.review.core, 1, 'the correctness finding is a core lens');
  assert.deepStrictEqual(e.review.delta, { files: 1, chain: 1 });
  L.addRun(dir, 'tests', { runId: 'wf_2', tokens: 504190 }, { ok: true, expertLane: { stage: 'tests', ran: ['frontend'], casesAdded: { frontend: 8 } } });
  const lines = fs.readFileSync(L.file(dir), 'utf8').trim().split('\n');
  assert.equal(lines.length, 2);
  assert.deepStrictEqual(JSON.parse(lines[1]).casesAdded, { frontend: 8 });
});

test('a run row without its run id or tokens, or for an unknown phase, is refused', () => {
  const dir = tmp();
  assert.throws(() => L.addRun(dir, 'review', { tokens: 1 }, null), /needs runId/);
  assert.throws(() => L.addRun(dir, 'review', { runId: 'wf' }, null), /needs tokens/);
  assert.throws(() => L.addRun(dir, 'deploy', { runId: 'wf', tokens: 1 }, null), /unknown phase/);
  assert.equal(fs.existsSync(L.file(dir)), false);
});

test('catches keep their id through confirm and refute; an unknown id or a bare origin is refused', () => {
  const dir = tmp();
  const c = L.addCatch(dir, { what: 'Escape closes two layers', by: 'expert:frontend', stage: 'plan', unique: 'yes' });
  assert.equal(c.status, 'open');
  L.settleCatch(dir, c.id, 'confirmed', 'DECK-DS-16 went red on the draft approach');
  assert.equal(L.report(dir).catches.list[0].status, 'confirmed');
  assert.throws(() => L.settleCatch(dir, 'nope', 'confirmed', 'evidence here'), /no catch has id nope/);
  assert.throws(() => L.addCatch(dir, { what: 'something real', by: 'frontend', stage: 'plan' }), /--by/);
  assert.throws(() => L.addCatch(dir, { what: 'something real', by: 'critic', stage: 'ship' }), /--stage/);
});

test('a catch by critic:<angle> counts as a critic catch with the angle in front, where a real run was refused five times', () => {
  const dir = tmp();
  const c = L.addCatch(dir, { what: 'mcp <3 cap check was a substring match', by: 'critic:edge-cases', stage: 'tests', unique: 'yes' });
  assert.equal(c.by, 'critic');
  assert.equal(c.what, 'edge-cases: mcp <3 cap check was a substring match');
  assert.throws(() => L.addCatch(dir, { what: 'something real', by: 'critic:', stage: 'tests' }), /--by/);
});

test('report: totals per phase, the experts\' unique precision, and skills never cited across runs', () => {
  const dir = tmp();
  L.addRun(dir, 'plan', { runId: 'p', tokens: 600000, durationMs: 600000 }, { ok: true, expertLane: { ran: ['frontend'] } });
  L.addRun(dir, 'review', { runId: 'r1', tokens: 300000, durationMs: 120000, workarounds: ['copied the script'] }, reviewResult);
  L.addRun(dir, 'review', { runId: 'r2', tokens: 200000, durationMs: 60000 }, reviewResult);
  const a = L.addCatch(dir, { what: 'drawer never opens', by: 'expert:frontend', stage: 'plan', unique: 'yes' });
  const b = L.addCatch(dir, { what: 'bell containing block', by: 'expert:frontend', stage: 'plan', unique: 'yes' });
  L.addCatch(dir, { what: 'status dot contrast', by: 'critic', stage: 'build', unique: 'no', confirmed: 'DS-23 red' });
  L.addCatch(dir, { what: 'open one, not judged', by: 'expert:quality', stage: 'tests', unique: 'yes' });
  L.settleCatch(dir, a.id, 'confirmed', 'DS-20 red on the draft');
  L.settleCatch(dir, b.id, 'refuted', 'card 2 removed the translate');
  const r = L.report(dir);
  assert.deepStrictEqual(r.total, { runs: 3, tokens: 1100000, durationMs: 780000 });
  assert.equal(r.phases.review.runs, 2);
  assert.equal(r.phases.review.workarounds, 1);
  assert.deepStrictEqual(r.catches.expertsUnique, { total: 3, confirmed: 1, refuted: 1, precision: 0.5 }, 'the open one counts in total, not in precision');
  assert.equal(r.catches.byStage.plan.uniqueToExperts, 2);
  assert.equal(r.catches.byOrigin.critic, 1);
  assert.deepStrictEqual(r.review.byBasis, { skill: 2, reference: 0, general: 2, missing: 0 });
  assert.equal(r.review.skillShare, 0.5);
  assert.deepStrictEqual(r.review.neverCited, [{ skill: 'frontend/visual-accessibility', loaded: 2 }]);
  assert.deepStrictEqual(r.workarounds, [{ phase: 'review', runId: 'r1', what: 'copied the script' }]);
});

test('report on an empty ledger says so; precision is null until a unique catch is judged', () => {
  const dir = tmp();
  assert.equal(L.report(dir).empty, true);
  L.addCatch(dir, { what: 'not judged yet', by: 'expert:frontend', stage: 'plan', unique: 'yes' });
  assert.equal(L.report(dir).catches.expertsUnique.precision, null);
});

test('CLI: add reads the row and the result from files; report prints JSON; errors exit 2', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'row.json'), JSON.stringify({ runId: 'wf_9', tokens: 63659 }));
  fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify(reviewResult));
  const r = cli(dir, 'add', '--phase', 'experts', '--row', 'row.json', '--result', 'result.json');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).review.findings, 2);
  assert.equal(JSON.parse(cli(dir, 'report').stdout).total.tokens, 63659);
  const bad = cli(dir, 'confirm', '--id', 'nope', '--text', 'some evidence');
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /no catch has id nope/);
  assert.equal(cli(dir, 'frobnicate').status, 2);
});

test('every phase command ends by recording its run in the ledger, with its own phase', () => {
  const read = (f) => fs.readFileSync(path.join(PLUGIN, 'commands', f), 'utf8');
  for (const phase of ['plan', 'tests', 'build', 'review', 'harvest']) {
    assert.match(read(`${phase}.md`), new RegExp(`ledger add --phase ${phase} --row \\.ultimate-workflow/run/<feature>/${phase}\\.row\\.json --result \\.ultimate-workflow/run/<feature>/${phase}\\.result\\.json`), phase);
  }
  assert.match(read('experts.md'), /--phase experts/);
  assert.match(read('plan.md'), /ledger catch --what .* --by expert:<name> --stage plan/);
  assert.match(read('value.md'), /experts\.js" ledger report/);
});

// The value review asked for these, and no row of the latest runs (Run 4, scrapper-tool, this repository) had them.
const PLUGIN_VERSION = JSON.parse(fs.readFileSync(path.join(PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8')).version;

test('a run row carries the plugin version, the plan\'s tier and the tokens per phase and lane it was given', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'PLAN-light.md'), '---\nphase: plan\ntier: light\n---\n# Plan: l\n');
  fs.writeFileSync(path.join(dir, 'PLAN-full.md'), '---\nphase: plan\nplan_confirmed: true\n---\n# Plan: f\n');
  const light = L.addRun(dir, 'tests', { runId: 'wf_l', tokens: 10, plan: 'PLAN-light.md' }, { ok: true });
  assert.equal(light.pluginVersion, PLUGIN_VERSION);
  assert.equal(light.tier, 'light');
  assert.equal(L.addRun(dir, 'tests', { runId: 'wf_f', tokens: 10, plan: 'PLAN-full.md' }, { ok: true }).tier, 'full');
  assert.equal(L.addRun(dir, 'tests', { runId: 'wf_n', tokens: 10 }, { ok: true }).tier, undefined, 'no plan, no tier');
  const lanes = L.addRun(dir, 'run', { runId: 'wf_r', tokens: 30, tokensByPhase: { Cards: 20, Review: 10 }, tokensByLane: { 'card:a': 20, 'review:developer': 10, bad: 'x' } }, { ok: true, cards: [] });
  assert.deepStrictEqual(lanes.tokensByPhase, { Cards: 20, Review: 10 });
  assert.deepStrictEqual(lanes.tokensByLane, { 'card:a': 20, 'review:developer': 10 }, 'a value that is not a count is left out');
});

test('laneTokens adds the host\'s per-agent tokens by phase and by lane, a card\'s agents under card:<name>', () => {
  const autopilot = require(path.join(PLUGIN, 'experts', 'autopilot.js'));
  const agents = [
    { label: 'a:write-tests', phaseTitle: 'Cards', tokens: 5 },
    { label: 'a:attempt-1', phaseTitle: 'Cards', tokens: 7 },
    { label: 'review:developer', phaseTitle: 'Review', tokens: 3 },
    { label: 'review:developer:retry', phaseTitle: 'Review', tokens: 2 },
    { label: 'harvest', phaseTitle: 'Harvest', tokens: 4 },
    { label: 'no-count', phaseTitle: 'Review' },
  ];
  assert.deepStrictEqual(autopilot.laneTokens(agents), { tokensByPhase: { Cards: 12, Review: 5, Harvest: 4 }, tokensByLane: { 'card:a': 12, 'review:developer': 5, harvest: 4 } });
  assert.deepStrictEqual(autopilot.laneTokens([]), {});
});

test('a refuted finding is a refuted catch, and code counts whether a finding was unique to its lane', () => {
  const dir = tmp();
  const result = {
    ok: true,
    findings: [{ lens: 'correctness', file: 'src/a.js', line: 10, what: 'off by one at the end' }, { lens: 'simplicity', file: 'src/z.js', line: 3, what: 'a layer with one caller' }],
    refuted: [{ lens: 'surgical-scope', file: 'src/q.js', line: 1, what: 'the file was rewritten whole' }, { lens: 'quality', file: 'src/r.js', line: 1, what: 'a test that cannot fail' }],
    expertLane: { stage: 'review', ran: ['quality'], findings: [{ expert: 'quality', file: 'src/a.js', line: 12, what: 'no test holds the end value', status: 'confirmed' }] },
  };
  L.addRun(dir, 'review', { runId: 'wf_u', tokens: 1 }, result);
  const catches = L.readAll(dir).filter((e) => e.kind === 'catch');
  const of = (by) => catches.find((c) => c.by === by);
  assert.equal(of('expert:quality').unique, 'no', 'the correctness lens named src/a.js two lines away');
  assert.equal(of('lens:correctness').unique, 'no');
  assert.equal(of('lens:simplicity').unique, 'yes');
  assert.equal(of('lens:surgical-scope').status, 'refuted');
  // An expert's refuted finding carries only its lens name, and is still the expert's.
  assert.ok(catches.some((c) => c.by === 'expert:quality' && c.status === 'refuted'), JSON.stringify(catches));
  assert.ok(!catches.some((c) => c.by === 'lens:quality'));
  assert.ok(catches.every((c) => !('file' in c) && !('line' in c)), 'the file and line only decide unique');
  // An experts-only check asks no general lens, so nothing is measured: unique stays unknown.
  const only = tmp();
  L.addRun(only, 'experts', { runId: 'wf_x', tokens: 1 }, { ok: true, expertLane: { stage: 'review', ran: ['developer'], findings: [{ expert: 'developer', file: 'src/a.js', line: 40, what: 'the value is lost', status: 'confirmed' }] } });
  assert.deepStrictEqual(L.readAll(only).filter((e) => e.kind === 'catch').map((c) => c.unique), ['unknown']);
  // The general lenses answered and found nothing: the expert's finding was unique to it.
  const quiet = tmp();
  L.addRun(quiet, 'review', { runId: 'wf_q', tokens: 1 }, { ok: true, findings: [], expertLane: { stage: 'review', ran: ['developer'], generalRan: ['correctness', 'simplicity'], findings: [{ expert: 'developer', file: 'src/a.js', line: 40, what: 'the value is lost', status: 'confirmed' }] } });
  assert.deepStrictEqual(L.readAll(quiet).filter((e) => e.kind === 'catch').map((c) => c.unique), ['yes']);
});

// ---- offered, read and cited in the report (PLAN-host-practice-four-changes.md, card 3) ----------------------------

// A review row as the ledger writes it: `loaded` is skillsLoaded, `uncited` the skills no valid finding cited, `reads` the
// transcript result of each offer (1 read, 0 not read, null unknown). `version` is set on the row, not read from plugin.json.
let rowNo = 0;
function reviewRow(version, loaded, uncited, reads) {
  rowNo += 1;
  return {
    kind: 'run', id: `row${rowNo}`, at: '2026-12-04T00:00:00.000Z', phase: 'review', runId: 'wf', tokens: 1, ok: true, workarounds: [],
    ...(version ? { pluginVersion: version } : {}),
    experts: { selected: Object.keys(loaded), ran: Object.keys(loaded), failed: [] },
    skillsLoaded: loaded,
    review: { findings: 0, byBasis: { skill: 0, reference: 0, general: 0, missing: 0 }, uncited, concerns: 0, core: 0, ...(reads ? { reads } : {}) },
  };
}
function ledgerOf(rows) {
  const dir = tmp();
  fs.mkdirSync(path.dirname(L.file(dir)), { recursive: true });
  fs.writeFileSync(L.file(dir), rows.map((r) => `${JSON.stringify(r)}\n`).join(''));
  return dir;
}
const skillRow = (r, expert, skill) => r.skillReads.skills.find((s) => s.expert === expert && s.skill === skill);

test('zero denominators: with offered 0 or read 0, a rate is null, never NaN or 0', () => {
  const dir = ledgerOf([
    reviewRow('5.8.0', { security: [], developer: ['a'] }, { security: [], developer: [] }, { security: {}, developer: { a: 0 } }),
  ]);
  const r = L.report(dir);
  assert.deepStrictEqual([r.skillReads.experts.security.offeredToRead, r.skillReads.experts.security.readToCited], [null, null], 'offered 0');
  const a = skillRow(r, 'developer', 'a');
  assert.strictEqual(a.read, 0);
  assert.strictEqual(a.cited, 1);
  assert.strictEqual(a.readToCited, null, 'read 0');
  assert.strictEqual(r.skillReads.experts.developer.readToCited, null, 'read 0, for the expert');
  assert.ok(!JSON.stringify(r.skillReads).includes('NaN'));
  assert.deepStrictEqual(r.skillReads.neverRead, [{ expert: 'developer', skill: 'a' }]);
});

test('paste-era split: rows below 5.8.0 are listed apart with offered and cited and no read rate, and do not change the 5.8.0 rates', () => {
  const now = [reviewRow('5.8.0', { security: ['a'] }, { security: [] }, { security: { a: 1 } }), reviewRow('5.8.0', { security: ['a'] }, { security: ['a'] }, { security: { a: 0 } })];
  const old = reviewRow('5.7.2', { security: ['a', 'b'] }, { security: ['b'] });
  const without = L.report(ledgerOf(now));
  const both = L.report(ledgerOf([old, ...now]));
  assert.deepStrictEqual(both.skillReads.skills, without.skillReads.skills);
  assert.deepStrictEqual(both.skillReads.experts, without.skillReads.experts);
  assert.deepStrictEqual(both.skillReads.neverRead, without.skillReads.neverRead);
  assert.deepStrictEqual(without.skillReads.pasteEra.skills, []);
  const era = both.skillReads.pasteEra;
  assert.strictEqual(era.runs, 1);
  assert.deepStrictEqual(era.skills.map((s) => [s.expert, s.skill, s.offered, s.cited]), [['security', 'a', 1, 1], ['security', 'b', 1, 0]]);
  for (const s of era.skills) assert.deepStrictEqual(Object.keys(s).sort(), ['cited', 'expert', 'offered', 'skill']);
  const a = skillRow(both, 'security', 'a');
  assert.deepStrictEqual([a.offered, a.read, a.cited, a.offeredToRead, a.readToCited], [2, 1, 1, 1 / 2, 1]);
});

test('the era split compares versions as numbers, and a row with no version is paste-era', () => {
  const row = (v, skill) => reviewRow(v, { security: [skill] }, { security: [] }, { security: { [skill]: 1 } });
  const r = L.report(ledgerOf([row('5.7.12', 'old'), row('5.8.0', 'now'), row('5.10.0', 'later'), row('', 'none')]));
  assert.deepStrictEqual(r.skillReads.skills.map((s) => s.skill).sort(), ['later', 'now']);
  assert.deepStrictEqual(r.skillReads.pasteEra.skills.map((s) => s.skill).sort(), ['none', 'old']);
  assert.strictEqual(r.skillReads.pasteEra.runs, 2);
});

test('addRun counts a skill as cited only through checkBasis, in the written row and in the report', () => {
  const dir = tmp();
  const ex = require(CLI);
  const A = 'failure-handling';
  const B = 'go-craft';
  const text = ex.readSkill(PLUGIN, A).text;
  const quote = text.split('\n').find((l) => l.startsWith('- ') && l.length > 60).slice(2, 80);
  const result = {
    ok: true,
    expertLane: {
      stage: 'review', selected: ['security'], ran: ['security'], failed: [], skillsLoaded: { security: [A, B] },
      findings: [
        { expert: 'security', file: 'a.js', line: 1, what: 'one finding here', basis: `skill:${A}`, basisQuote: quote },
        { expert: 'security', file: 'b.js', line: 2, what: 'two finding here', basis: `skill:${B}`, basisQuote: 'a rule that this skill has never said anywhere at all' },
      ],
    },
  };
  const row = L.addRun(dir, 'review', { runId: 'wf_c', tokens: 1 }, result, { reads: [{ expert: 'security', stage: 'review', reads: { [A]: 1, [B]: 1 } }] });
  assert.deepStrictEqual(row.review.uncited, { security: [B] });
  assert.deepStrictEqual(row.review.reads, { security: { [A]: 1, [B]: 1 } });
  const r = L.report(dir);
  assert.strictEqual(skillRow(r, 'security', A).cited, 1);
  assert.strictEqual(skillRow(r, 'security', B).cited, 0);
});
