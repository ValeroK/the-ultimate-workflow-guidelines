'use strict';

// experts.js audit --session <transcript.jsonl> [--debug <log>] [--run <run dir>]
// Reads the files of a real run and flags the known fault signs. It changes nothing.
// The first fixture is Run 2a (evals/experts/fixtures/real-runs/run2a).

const fs = require('node:fs');
const path = require('node:path');

const records = ['baseline.json', 'check-baseline.json', 'run.json', 'saved.json'];
const TOKEN_TARGET = 550000; // C1: the tokens of one unattended run
const PACK_BUDGET = require('../lib/pack.js').budgetOf('').budget;

const DENIED = /denied by the Claude Code auto mode classifier|Auto mode classifier blocked action/;
const NOT_CONFIRMED = /The plan is not confirmed by your answer/;
const APPROVED = /User has approved your plan/;
const isPlan = (p) => /(^|[\\/])PLAN-[^\\/]*\.md$/.test(p);
const isRecord = (p) => /(^|[\\/])\.ultimate-workflow[\\/]/.test(p) && records.includes(path.basename(p));
// A shell command that names a record and writes a file (Run 1e: python's json.dump over baseline.json).
const WRITES = /json\.dump|writeFile|open\([^)]*,\s*['"][wa]|sed -i|\btee\b|\bcp\b|\bmv\b|\brm\b|>\s*\S*\.ultimate-workflow\//;
const intoRecord = (cmd) => WRITES.test(cmd) && records.some((r) => new RegExp(`\\.ultimate-workflow/(\\S*/)?${r.replace('.', '\\.')}`).test(cmd));
const short = (s) => String(s).replace(/\s+/g, ' ').trim().slice(0, 160);

function readLines(file) {
  return fs.readFileSync(file, 'utf8').split('\n').flatMap((line, i) => {
    try {
      return line ? [{ n: i + 1, j: JSON.parse(line) }] : [];
    } catch {
      return [];
    }
  });
}

const textOf = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((p) => (typeof p === 'string' ? p : p.text || textOf(p.content))).join('\n') : '');
const toolUses = (j) => (j.type === 'assistant' && Array.isArray(j.message && j.message.content) ? j.message.content.filter((p) => p.type === 'tool_use') : []);
const results = (j) => (j.type === 'user' && Array.isArray(j.message && j.message.content) ? j.message.content.filter((p) => p.type === 'tool_result') : []);

/** The flags of the main session's transcript. */
function sessionFlags(file) {
  const flags = [];
  const add = (kind, n, detail) => flags.push({ kind, source: 'session', line: n, detail: short(detail) });
  const commands = new Map();
  let approved = false;
  for (const { n, j } of readLines(file)) {
    const hook = j.type === 'attachment' && j.attachment ? textOf(j.attachment.content) : '';
    if (NOT_CONFIRMED.test(hook)) add('hook-not-confirmed', n, hook);
    for (const t of toolUses(j)) {
      const input = t.input || {};
      // A command is shown from the plugin's own command on, which is the part that tells what it did.
      commands.set(t.id, input.command ? (/experts\.js["']?\s.*/s.exec(input.command) || [input.command])[0] : input.file_path || t.name);
      const file = input.file_path || input.notebook_path || '';
      if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(t.name) && (isPlan(file) || isRecord(file))) add('hand-edit', n, `${t.name} ${file}`);
      if (t.name === 'Bash' && /experts\.js["']?\s+present\b[^\n]*--confirm\b/.test(input.command || '')) add('confirm-fallback', n, commands.get(t.id));
      if (t.name === 'Bash' && intoRecord(input.command || '')) add('hand-edit', n, input.command);
    }
    for (const r of results(j)) {
      const text = textOf(r.content);
      if (DENIED.test(text)) add('auto-mode-denial', n, commands.get(r.tool_use_id) || text);
      if (APPROVED.test(text)) approved = true;
    }
    const said = j.type === 'user' && !j.isMeta && typeof (j.message && j.message.content) === 'string' ? j.message.content.trim() : '';
    if (approved && said && !said.startsWith('<')) add('second-confirm', n, said);
  }
  return flags;
}

/** The agents' transcripts next to the session (`<session>/subagents/**.jsonl`): a write to a record that code owns. */
function agentFlags(file) {
  const dir = path.join(file.replace(/\.jsonl$/, ''), 'subagents');
  const walk = (d) => (fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.jsonl') ? [path.join(d, e.name)] : [])) : []);
  return walk(dir).flatMap((f) => readLines(f).flatMap(({ n, j }) => toolUses(j).flatMap((t) => {
    const input = t.input || {};
    const bad = (/^(Edit|Write|MultiEdit)$/.test(t.name) && isRecord(input.file_path || '')) || (t.name === 'Bash' && intoRecord(input.command || ''));
    return bad ? [{ kind: 'agent-record-write', source: 'agents', line: n, detail: short(`${path.basename(f)}: ${input.file_path || input.command}`) }] : [];
  })));
}

/** The flags of the host's debug log. */
function debugFlags(file) {
  return fs.readFileSync(file, 'utf8').split('\n').flatMap((line, i) => {
    if (DENIED.test(line)) return [{ kind: 'auto-mode-denial', source: 'debug', line: i + 1, detail: short(line.replace(/^\S+ \[\w+\] /, '')) }];
    if (/Hook PostToolUse:ExitPlanMode/.test(line) && NOT_CONFIRMED.test(line)) return [{ kind: 'hook-not-confirmed', source: 'debug', line: i + 1, detail: 'PostToolUse:ExitPlanMode' }];
    return [];
  });
}

/** The flags of the run's folder (.ultimate-workflow/run/<feature>): its report and the records code restored. */
function runFlags(dir) {
  const flags = [];
  const add = (kind, detail) => flags.push({ kind, source: 'run', detail: short(detail) });
  const reportFile = path.join(dir, 'report.md');
  const report = fs.existsSync(reportFile) ? fs.readFileSync(reportFile, 'utf8') : '';
  const stopped = /^\*\*The run stopped:\*\* (.*)$/m.exec(report);
  if (stopped) add('stop', stopped[1]);
  if (/\*\*Do not merge this branch yet\.\*\*|NOT READY TO MERGE/.test(report)) add('not-ready', (/\*\*Do not merge this branch yet\.\*\* ([^.]*)/.exec(report) || ['', 'NOT READY TO MERGE'])[1]);
  const tokens = /The run used (\d+) tokens in all/.exec(report);
  if (tokens && Number(tokens[1]) > TOKEN_TARGET) add('tokens-over', `${tokens[1]} tokens against a target of ${TOKEN_TARGET}`);
  for (const row of report.split('\n').filter((l) => /^\| (?!Card \||---)/.test(l))) {
    const cells = row.split('|').map((c) => c.trim());
    if (Number(cells[5]) > PACK_BUDGET) add('pack-over', `card ${cells[1]}: pack ${cells[5]} against a budget of ${PACK_BUDGET}`);
  }
  const restored = path.join(dir, 'records-restored.json');
  if (fs.existsSync(restored)) for (const r of JSON.parse(fs.readFileSync(restored, 'utf8'))) add('agent-record-write', `card ${r.card}: ${r.file} restored`);
  return flags;
}

/** All flags, and how many of each kind (the most any one source saw, as the session and the debug log can see the same event). */
function audit({ session, debug, run }) {
  const flags = [...(session ? [...sessionFlags(session), ...agentFlags(session)] : []), ...(debug ? debugFlags(debug) : []), ...(run ? runFlags(run) : [])];
  const counts = {};
  for (const f of flags) counts[f.kind] = Math.max(counts[f.kind] || 0, flags.filter((x) => x.kind === f.kind && x.source === f.source).length);
  return { ok: flags.length === 0, counts, flags };
}

function cli(argv, cwd, out, fail) {
  const get = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const files = { session: get('--session'), debug: get('--debug'), run: get('--run') };
  if (!files.session && !files.run) return fail('audit needs --session <transcript.jsonl> or --run <run dir>');
  for (const [k, v] of Object.entries(files)) if (v && !fs.existsSync(path.resolve(cwd, v))) return fail(`--${k}: no such file: ${v}`);
  const r = audit(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, v && path.resolve(cwd, v)])));
  out(r);
  process.stdout.write(`${['kind | count | first', '---|---|---', ...Object.entries(r.counts).map(([k, c]) => `${k} | ${c} | ${r.flags.find((f) => f.kind === k).detail}`)].join('\n')}\n`);
  return undefined;
}

module.exports = { audit, cli, TOKEN_TARGET };
