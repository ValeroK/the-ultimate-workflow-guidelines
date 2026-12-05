'use strict';

// The read scan (PLAN-host-practice-four-changes.md, card 3): which skill files an expert opened, taken from the agent's
// own transcript. Built on the transcript recorded from a real plan run (evals/host/claude-code-2.1.332).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const ex = require(path.join(PLUGIN, 'experts', 'experts.js'));
const audit = require(path.join(PLUGIN, 'experts', 'audit.js'));
const tmpDirs = require('./lib/tmp-dirs.js');

const HOST = path.join(__dirname, '..', 'host', 'claude-code-2.1.332');
const TRANSCRIPT = path.join(HOST, 'subagent.uw-expert-genai.plan.jsonl');
const META = path.join(HOST, 'subagent.uw-expert-genai.plan.meta.json');
const SKILL = 'agent-loops-and-tools';

test('audit.js exports readLines, toolUses and the subagent walk, and readLines gives one object for each line of the file', () => {
  const text = fs.readFileSync(TRANSCRIPT, 'utf8');
  const lines = text.split('\n').filter(Boolean);
  const got = audit.readLines(TRANSCRIPT);
  assert.strictEqual(got.length, lines.length);
  assert.ok(got.every((x) => x.j && typeof x.j === 'object'));
  const reads = got.flatMap(({ j }) => audit.toolUses(j)).filter((t) => t.name === 'Read');
  assert.ok(reads.length >= 3, 'the recorded plan run read three files');
  assert.strictEqual(typeof audit.subagentFiles, 'function');
  const session = path.join(tmpDirs.make('uw-walk-'), 's.jsonl');
  const nested = path.join(session.replace(/\.jsonl$/, ''), 'subagents', 'workflows', 'wf_1', 'agent-a.jsonl');
  fs.mkdirSync(path.dirname(nested), { recursive: true });
  fs.writeFileSync(nested, '{}\n');
  assert.deepStrictEqual(audit.subagentFiles(session), [nested]);
});

test('the path rule: skillOfPath turns backslashes into slashes, ignores case, and matches only experts/skills/<name>/skill.md', () => {
  // The skill path as the recorded Grep result shows it (a real tool_result of the plan run).
  const grep = audit.readLines(TRANSCRIPT).flatMap(({ j }) => (j.type === 'user' && Array.isArray(j.message.content) ? j.message.content : [])).filter((p) => p.type === 'tool_result');
  const recorded = grep.map((r) => String(r.content)).join('\n').split('\n').map((l) => (/^(\S*experts\/skills\/agent-loops-and-tools\/skill\.md)/.exec(l) || [])[1]).find(Boolean);
  assert.ok(recorded, 'the recorded Grep result holds the skill path');
  const forms = (p) => [p, p.replace(/\//g, '\\'), p.toUpperCase()];
  for (const f of forms(`<REPO>/${recorded}`)) assert.strictEqual(ex.skillOfPath(f), SKILL, f);
  for (const f of forms('<REPO>/.cursor-plugin/ultimate-workflow/experts/genai/references/plan.md')) assert.strictEqual(ex.skillOfPath(f), null, f);
  for (const f of forms('.cursor-plugin/ultimate-workflow/experts/skills/<name>/skill.md')) assert.strictEqual(ex.skillOfPath(f), null, f);
});

test('the scan links a pointer-era prompt, not only the paste-era header, and reports read 0 and not null', () => {
  const root = tmpDirs.make('uw-scan-');
  const copy = path.join(root, 'agent-x.jsonl');
  // The block the plan phase renders for the offer { genai, plan, [agent-loops-and-tools] }: the plugin's own list line.
  const offered = ex.planSkills(PLUGIN).skills.genai.find((s) => s.name === SKILL);
  const block = `SKILLS for this plan (${SKILL}), chosen for this draft. Read each file listed below before you answer.\n\n- ${offered.name} (${offered.path}): ${offered.headline}`;
  const lines = fs.readFileSync(TRANSCRIPT, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const prompt = lines[1].message.content;
  const at = prompt.lastIndexOf('SKILLS for this plan');
  assert.ok(at > 0, 'the recorded prompt holds the paste-era skill section');
  lines[1].message.content = `${prompt.slice(0, at)}${block}`;
  fs.writeFileSync(copy, `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`);
  fs.copyFileSync(META, path.join(root, 'agent-x.meta.json'));
  const got = ex.scanReads(root, [{ expert: 'genai', stage: 'plan', skills: [SKILL] }]);
  assert.strictEqual(got.length, 1);
  assert.deepStrictEqual(got[0].reads, { [SKILL]: 0 });
});

// ---- the recorded transcript, as the scan meets it (PLAN-host-practice-four-changes.md, card v3) ----------------------

const L = require(path.join(PLUGIN, 'experts', 'ledger.js'));
const CLI = path.join(PLUGIN, 'experts', 'experts.js');
const READ_PLAN = 'toolu_0142kbLLL4gcKbxBHNcGVQyd';
const READ_SHARED = 'toolu_01YY9s3Ao5V8auNt13y1e5LG';
const READ_RUN = 'toolu_01BH8XuLGNd59TAJLThp6rbf';
const POINTER = (name) => `<REPO>/.cursor-plugin/ultimate-workflow/experts/skills/${name}/skill.md`;
const HEADER = `SKILLS for this plan (${SKILL})`;

const recorded = () => fs.readFileSync(TRANSCRIPT, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
// Set the file_path of every copy of the Read with this tool_use id (the transcript repeats an id on several lines).
function rewriteRead(node, id, to) {
  if (Array.isArray(node)) return node.forEach((x) => rewriteRead(x, id, to));
  if (!node || typeof node !== 'object') return;
  if (node.type === 'tool_use' && node.id === id && node.input) node.input.file_path = to;
  Object.values(node).forEach((x) => rewriteRead(x, id, to));
}
/** A transcript and its .meta.json in `root`, as the host writes them next to each other. */
function plant(root, name, lines, description = 'plan:genai') {
  fs.writeFileSync(path.join(root, `agent-${name}.jsonl`), `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`);
  fs.writeFileSync(path.join(root, `agent-${name}.meta.json`), JSON.stringify({ ...JSON.parse(fs.readFileSync(META, 'utf8')), description }));
}
const genaiPlan = (skills = [SKILL]) => [{ expert: 'genai', stage: 'plan', skills }];

test('finds the Reads it holds: three distinct Reads, each counted once however many lines repeat its id', () => {
  const lines = recorded();
  const seen = new Map();
  for (const { j } of audit.readLines(TRANSCRIPT)) for (const t of audit.toolUses(j)) if (t.name === 'Read') seen.set(t.id, t.input.file_path);
  assert.deepStrictEqual([...seen.keys()].sort(), [READ_PLAN, READ_RUN, READ_SHARED].sort());
  assert.deepStrictEqual([...seen.values()].map((p) => p.replace(/^.*ultimate-workflow\//, '')).sort(), ['experts/genai/references/plan.md', 'lib/phase-shared.js', 'phases/run.js']);
  // Point each of the three at a different skill: the scan must count exactly one Read for each.
  const names = fs.readdirSync(path.join(PLUGIN, 'experts', 'skills')).sort().slice(0, 3);
  [READ_PLAN, READ_SHARED, READ_RUN].forEach((id, i) => rewriteRead(lines, id, POINTER(names[i])));
  lines[1].message.content = lines[1].message.content.replace(HEADER, `SKILLS for this plan (${names.join(', ')})`);
  const root = tmpDirs.make('uw-three-');
  plant(root, 'a', lines);
  const got = ex.scanReads(root, genaiPlan(names));
  assert.deepStrictEqual(got[0].reads, Object.fromEntries(names.map((n) => [n, 1])));
});

test('links the run by its prompt: genai at plan links, genai at review and security at plan give read null', () => {
  const root = tmpDirs.make('uw-link-');
  plant(root, 'a', recorded());
  assert.ok(recorded()[1].message.content.includes(HEADER), 'the recorded prompt names the offered skill');
  assert.deepStrictEqual(ex.scanReads(root, genaiPlan())[0].reads, { [SKILL]: 0 });
  assert.strictEqual(ex.scanReads(root, [{ expert: 'genai', stage: 'review', skills: [SKILL] }])[0].reads, null, 'another stage');
  assert.strictEqual(ex.scanReads(root, [{ expert: 'security', stage: 'plan', skills: [SKILL] }])[0].reads, null, 'another expert');
  assert.strictEqual(ex.scanReads(root, genaiPlan(['go-craft']))[0].reads, null, 'another skill than the prompt names');
});

test('the stage of a label: /review and /experts label an expert by its name alone, which is review', () => {
  const review = (skills = [SKILL]) => [{ expert: 'genai', stage: 'review', skills }];
  for (const description of ['genai', 'review:genai']) {
    const root = tmpDirs.make('uw-stage-');
    plant(root, 'a', recorded(), description);
    assert.deepStrictEqual(ex.scanReads(root, review())[0].reads, { [SKILL]: 0 }, description);
    assert.strictEqual(ex.scanReads(root, genaiPlan())[0].reads, null, `${description} is not a plan`);
  }
  const tests = tmpDirs.make('uw-stage-');
  plant(tests, 'a', recorded(), 'tests:genai');
  assert.strictEqual(ex.scanReads(tests, review())[0].reads, null, 'a tests transcript is not a review');
});

test('no false read: the skill path in the Grep results and the Reads of other files are not counted', () => {
  assert.ok(fs.readFileSync(TRANSCRIPT, 'utf8').includes(`experts/skills/${SKILL}/skill.md`), 'the recorded Grep results show the skill path');
  const root = tmpDirs.make('uw-false-');
  plant(root, 'a', recorded());
  assert.deepStrictEqual(ex.scanReads(root, genaiPlan()), [{ expert: 'genai', stage: 'plan', reads: { [SKILL]: 0 } }]);
});

test('a Read of the offered pointer counts once, in the plain, the backslash and the upper-case path form', () => {
  const forms = { plain: POINTER(SKILL), backslash: POINTER(SKILL).replace(/\//g, '\\'), upper: POINTER(SKILL).toUpperCase() };
  for (const [form, file] of Object.entries(forms)) {
    const lines = recorded();
    rewriteRead(lines, READ_PLAN, file);
    const root = tmpDirs.make('uw-form-');
    plant(root, 'a', lines);
    const [one] = ex.scanReads(root, genaiPlan());
    assert.deepStrictEqual(one.reads, { [SKILL]: 1 }, form);
    assert.strictEqual(L.measure([{ ...one, skills: [SKILL], cited: new Set() }]).perSkill[SKILL].offeredToRead, 1, form);
    // A second, distinct Read of the same file is still one skill read: 1/1 and not 2/1.
    rewriteRead(lines, READ_SHARED, file);
    const again = tmpDirs.make('uw-form2-');
    plant(again, 'a', lines);
    const [two] = ex.scanReads(again, genaiPlan());
    assert.deepStrictEqual(two.reads, { [SKILL]: 1 }, `${form}, two Reads`);
    assert.strictEqual(L.measure([{ ...two, skills: [SKILL], cited: new Set() }]).perSkill[SKILL].offeredToRead, 1, `${form}, two Reads`);
  }
});

test('attribution and the ledger row take the read from the transcript root, and without the transcript read is null', () => {
  const home = fs.realpathSync(tmpDirs.make('uw-home-'));
  const repo = fs.realpathSync(tmpDirs.make('uw-repo-'));
  const dir = path.join(home, '.claude', 'projects', require(path.join(PLUGIN, 'experts', 'usage.js')).projectFolder(repo), 'session', 'subagents', 'workflows', 'wf_1');
  fs.mkdirSync(dir, { recursive: true });
  // A review offer: its prompt names the skill in the review's words, and its description is the review's label.
  const lines = recorded();
  rewriteRead(lines, READ_PLAN, POINTER(SKILL));
  lines[1].message.content = lines[1].message.content.replace(HEADER, `SKILLS for this change (${SKILL})`);
  plant(dir, 'a', lines, 'review:genai');
  const evidence = path.join(repo, '.ultimate-workflow', 'experts', 'review');
  fs.mkdirSync(evidence, { recursive: true });
  fs.writeFileSync(path.join(evidence, 'genai.json'), JSON.stringify({ stage: 'review', name: 'genai', at: '2026-12-05T00:00:00.000Z', hash: 'h', skills: [SKILL], findings: [], concerns: [] }));
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, '.claude') };
  const run = (...args) => {
    const r = require('node:child_process').spawnSync(process.execPath, [CLI, ...args, '--cwd', repo], { cwd: repo, env, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  const genai = () => run('attribution').experts.find((e) => e.expert === 'genai');
  assert.strictEqual(genai().skills[SKILL].read, 1);
  fs.writeFileSync(path.join(repo, 'row.json'), JSON.stringify({ runId: 'wf_1', tokens: 1 }));
  fs.writeFileSync(path.join(repo, 'result.json'), JSON.stringify({ ok: true, expertLane: { stage: 'review', selected: ['genai'], ran: ['genai'], failed: [], skillsLoaded: { genai: [SKILL] }, findings: [] } }));
  const row = run('ledger', 'add', '--phase', 'review', '--row', 'row.json', '--result', 'result.json');
  assert.deepStrictEqual(row.review.reads, { genai: { [SKILL]: 1 } });
  fs.rmSync(path.join(home, '.claude'), { recursive: true, force: true });
  assert.strictEqual(genai().skills[SKILL].read, null);
});

test('nothing leaks: the scan output and the ledger row hold none of the recorded file paths and none of the prompt', () => {
  const lines = recorded();
  const prompt = lines[1].message.content;
  const sentence = 'Say what your domain requires of this plan that it does not yet say.';
  assert.ok(prompt.includes(sentence), 'the recorded prompt holds the sentence');
  const paths = audit.readLines(TRANSCRIPT).flatMap(({ j }) => audit.toolUses(j)).filter((t) => t.name === 'Read').map((t) => t.input.file_path);
  rewriteRead(lines, READ_PLAN, POINTER(SKILL));
  const root = tmpDirs.make('uw-leak-');
  plant(root, 'a', lines);
  const scan = ex.scanReads(root, genaiPlan());
  assert.deepStrictEqual(scan[0].reads, { [SKILL]: 1 });
  const row = L.addRun(tmpDirs.make('uw-leakrow-'), 'review', { runId: 'wf_1', tokens: 1 }, { ok: true, expertLane: { stage: 'review', selected: ['genai'], ran: ['genai'], failed: [], skillsLoaded: { genai: [SKILL] }, findings: [] } }, { reads: scan.map((o) => ({ ...o, stage: 'review' })) });
  assert.deepStrictEqual(row.review.reads, { genai: { [SKILL]: 1 } });
  for (const text of [JSON.stringify(scan), JSON.stringify(row)]) {
    for (const p of paths) assert.ok(!text.includes(p) && !text.includes(path.basename(p)), p);
    assert.ok(!text.includes('<REPO>') && !text.includes(sentence));
  }
});

test('rate report on both eras: 5.8.0 rows give the counts, the rates and never-read, and 5.7.x rows appear only in the paste-era list', () => {
  const row = (version, reads, uncited, n) => ({
    kind: 'run', id: `r${n}`, at: '2026-12-05T00:00:00.000Z', phase: 'review', runId: `wf${n}`, tokens: 1, ok: true, workarounds: [], pluginVersion: version,
    experts: { selected: ['genai'], ran: ['genai'], failed: [] }, skillsLoaded: { genai: ['a', 'b'] },
    review: { findings: 0, byBasis: { skill: 0, reference: 0, general: 0, missing: 0 }, uncited: { genai: uncited }, concerns: 0, core: 0, ...(reads ? { reads } : {}) },
  });
  const dir = tmpDirs.make('uw-rate-');
  fs.mkdirSync(path.dirname(L.file(dir)), { recursive: true });
  const rows = [row('5.7.1', null, ['b'], 1), row('5.7.9', null, [], 2), row('5.8.0', { genai: { a: 1, b: 0 } }, ['b'], 3), row('5.8.0', { genai: { a: 1, b: 0 } }, ['a', 'b'], 4)];
  fs.writeFileSync(L.file(dir), rows.map((r) => `${JSON.stringify(r)}\n`).join(''));
  const r = L.report(dir).skillReads;
  const cell = (s) => r.skills.find((x) => x.expert === 'genai' && x.skill === s);
  assert.deepStrictEqual([cell('a').offered, cell('a').read, cell('a').cited, cell('a').offeredToRead, cell('a').readToCited], [2, 2, 1, 1, 1 / 2]);
  assert.deepStrictEqual([cell('b').offered, cell('b').read, cell('b').cited, cell('b').offeredToRead, cell('b').readToCited], [2, 0, 0, 0, null]);
  assert.deepStrictEqual(r.neverRead, [{ expert: 'genai', skill: 'b' }]);
  assert.strictEqual(r.pasteEra.runs, 2);
  assert.deepStrictEqual(r.pasteEra.skills.map((s) => [s.skill, s.offered, s.cited]), [['a', 2, 2], ['b', 2, 1]]);
});

test('one transcript links to at most one offer: two offers that the description cannot tell apart both give read null', () => {
  const root = tmpDirs.make('uw-two-');
  const read = recorded();
  rewriteRead(read, READ_PLAN, POINTER(SKILL));
  plant(root, 'read', read);
  plant(root, 'skipped', recorded());
  const both = ex.scanReads(root, [...genaiPlan(), ...genaiPlan()]);
  assert.deepStrictEqual(both.map((o) => o.reads), [null, null], 'two copies, one description: nobody can say which offer ran which');
  const one = tmpDirs.make('uw-one-');
  plant(one, 'read', read);
  assert.deepStrictEqual(ex.scanReads(one, genaiPlan())[0].reads, { [SKILL]: 1 }, 'one offer links to the one copy');
  const single = ex.scanReads(one, [...genaiPlan(), ...genaiPlan()]).map((o) => o.reads);
  assert.ok(single.filter((x) => x !== null).length <= 1, 'one copy links to at most one offer');
  assert.ok(single.reduce((n, x) => n + (x ? x[SKILL] : 0), 0) <= 1, 'the one Read is not counted for two offers');
  const m = L.measure([{ expert: 'genai', skills: [SKILL], reads: { [SKILL]: 1 }, cited: new Set() }, { expert: 'genai', skills: [SKILL], reads: { [SKILL]: 0 }, cited: new Set() }]);
  assert.deepStrictEqual([m.perSkill[SKILL].offered, m.perSkill[SKILL].read, m.perSkill[SKILL].offeredToRead], [2, 1, 1 / 2]);
});
