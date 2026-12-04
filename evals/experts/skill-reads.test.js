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
