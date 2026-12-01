#!/usr/bin/env node
'use strict';

// Single entry point for every ultimate-workflow gate, on every host.
//
// Registered for all relevant hook events; it dispatches on the normalised
// event rather than needing one script per gate. The whole body is wrapped so
// that ANY internal failure exits 0 and blocks nothing -- a crashed gate must
// never be able to wedge a session. That posture is covered by a test, not
// just by this comment.
//
// Escape hatch: ULTIMATE_WORKFLOW_GATES=off disables every gate.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const adapters = require('./lib/adapters.js');
const stateLib = require('./lib/state.js');
const { dispatch } = require('./lib/dispatch.js');
const experts = require('../experts/experts.js');
const verify = require('./verify.js');
const contextLib = require('./lib/context.js');
const commitTarget = require('./lib/commit-target.js');
const planConfirm = require('./lib/plan-confirm.js');
const repos = require('../lib/repos.js');
const os = require('node:os');

/**
 * The reminder to start a new session when the conversation's context is large. Once per
 * 600k band per session (the default); the band reached is kept in the system temp folder, so a project that
 * does not use the workflow gets no files. Never blocks, never throws.
 */
function contextReminder(ev, env) {
  try {
    if (ev.event !== 'prompt' || !ev.transcriptPath) return null;
    const threshold = contextLib.threshold(env);
    if (!(threshold > 0)) return null;
    const tokens = contextLib.lastContextTokens(contextLib.readTail(ev.transcriptPath));
    if (!tokens) return null;
    const key = String(ev.sessionId || ev.transcriptPath).replace(/[^A-Za-z0-9_-]/g, '_').slice(-120);
    const file = path.join(os.tmpdir(), 'ultimate-workflow-reminders', `${key}.json`);
    let last = 0;
    try {
      last = JSON.parse(fs.readFileSync(file, 'utf8')).band || 0;
    } catch {}
    const d = contextLib.decide({ tokens, threshold, lastBand: last });
    if (!d.remind) return null;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ band: d.band, tokens, at: new Date().toISOString() }));
    return contextLib.reminderText(tokens);
  } catch {
    return null;
  }
}

// How the gates' messages name the runner: forward slashes work for node on every OS, and
// keep a Windows path from reaching a JSON string with bare backslashes.
const VERIFY_SCRIPT = `node "${path.join(__dirname, 'verify.js').replace(/\\/g, '/')}"`;

function readStdin() {
  return new Promise((resolve) => {
    let raw = '';
    process.stdin.on('data', (c) => {
      raw += c;
    });
    process.stdin.on('end', () => resolve(raw));
    // If stdin never closes, do nothing rather than hang the host.
    setTimeout(() => resolve(raw), 5000).unref?.();
  });
}

const realDir = (dir) => {
  try {
    return fs.statSync(dir).isDirectory() ? fs.realpathSync(dir) : null;
  } catch {
    return null;
  }
};

/** Does the plan open in `session` declare the repository at `root` (`repos:` in its header)? */
function declaredBy(session, state, root) {
  if (state.stage !== 'feature' || !state.file) return false;
  try {
    return repos.resolve(session, fs.readFileSync(state.file, 'utf8')).repos.some((r) => r.name && r.dir === root);
  } catch {
    return false;
  }
}

/**
 * Run `fn`, which reads `root` with git, so that git starts no program that the configuration of that repository names:
 * the check runs before the command that names the folder, so a planted repository must not run code from the check
 * itself. The settings go to every git process through the environment. External diff and textconv are off by the flags
 * of each diff the evidence reads. Filters are turned off only where the repository itself defines them, and the state
 * of a submodule's own files is not read. No object that a partial clone lacks is fetched, because the fetch runs the
 * programs of its remote. `fn` gets the names of the filters whose content programs were turned off.
 */
function withoutRepositoryPrograms(root, fn) {
  const settings = [['core.fsmonitor', 'false'], ['core.hooksPath', '/dev/null'], ['log.showSignature', 'false'], ['diff.ignoreSubmodules', 'dirty']];
  const off = new Set();
  const before = { ...process.env };
  // First, because reading `.gitmodules` from the history below could fetch too.
  process.env.GIT_NO_LAZY_FETCH = '1';
  const first = Number(process.env.GIT_CONFIG_COUNT) || 0;
  const apply = () => {
    settings.forEach(([key, value], i) => {
      process.env[`GIT_CONFIG_KEY_${first + i}`] = key;
      process.env[`GIT_CONFIG_VALUE_${first + i}`] = value;
    });
    process.env.GIT_CONFIG_COUNT = String(first + settings.length);
  };
  try {
    // `git config` reads the configuration and starts nothing.
    const config = (args) => String(spawnSync('git', ['config', ...args], { cwd: root, encoding: 'utf8' }).stdout || '').split('\0');
    const fields = config(['--list', '--show-scope', '--name-only', '-z']);
    for (let i = 0; i + 1 < fields.length; i += 2) {
      if (!/^(local|worktree)$/.test(fields[i]) || !/^filter\..+\.(clean|smudge|process|required)$/.test(fields[i + 1])) continue;
      settings.push([fields[i + 1], fields[i + 1].endsWith('.required') ? 'false' : '']);
      const content = /^filter\.(.+)\.(clean|process)$/.exec(fields[i + 1]);
      if (content) off.add(content[1]);
    }
    // In force before the index is read below, which starts core.fsmonitor.
    apply();
    // A submodule's own `ignore` setting wins over diff.ignoreSubmodules, and with `none` or `untracked` git reads its
    // files, through its own filters. Each such setting is set to `dirty` by its name.
    for (const source of [[], ['--file', '.gitmodules'], ['--blob', ':.gitmodules'], ['--blob', 'HEAD:.gitmodules']]) {
      for (const entry of config([...source, '-z', '--get-regexp', '^submodule\\..*\\.ignore$'])) {
        const [key, value] = entry.split('\n');
        if (/^(none|untracked)$/.test(value) && !settings.some(([k]) => k === key)) settings.push([key, 'dirty']);
      }
    }
    apply();
    return fn(off);
  } finally {
    for (const key of Object.keys(process.env)) if (/^(GIT_CONFIG_(COUNT|KEY_|VALUE_)|GIT_NO_LAZY_FETCH$)/.test(key) && !(key in before)) delete process.env[key];
    for (const key of ['GIT_CONFIG_COUNT', 'GIT_NO_LAZY_FETCH']) if (before[key] !== undefined) process.env[key] = before[key];
  }
}

/**
 * Why the evidence of `root` cannot be compared with its records, or ''. verify.js and the experts record take their
 * fingerprints with the repository's own filters on. With a filter turned off here, a changed file that uses it gives
 * another fingerprint, and no new test run or review would change that.
 */
function filteredChange(root, off) {
  if (off.size === 0) return '';
  const run = (args, input) => String(spawnSync('git', args, { cwd: root, input, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).stdout || '');
  const changed = run(['diff', '--name-only', '-z', '--relative', '--no-renames', '--diff-filter=a', 'HEAD', '--', '.']);
  if (!changed) return '';
  const fields = run(['check-attr', '-z', '--stdin', 'filter'], changed).split('\0');
  for (let i = 0; i + 2 < fields.length; i += 3) {
    if (off.has(fields[i + 2])) return `the changed file ${fields[i]} uses the filter "${fields[i + 2]}" of its repository, which the check does not run for a folder outside the shell's project, so it cannot compare the changes with the recorded test run and review`;
  }
  return '';
}

/** The check of one folder: its plan, its evidence, its answer. `off`: the filters turned off for this folder. */
function judge(ev, root, off = new Set()) {
  const state = stateLib.readState(root);
  const at = { ...ev, cwd: root };
  // Reading the working tree is not free, so the commit evidence is gathered only
  // for the one event that needs it. Any failure leaves it undefined, and dispatch.js then says the commit could not be checked.
  let commitEvidence;
  if (ev.event === 'preTool' && ev.tool === 'shell' && commitTarget.isCommitCommand(ev.command)) {
    try {
      commitEvidence = experts.commitEvidence(root, state.file && state.stage === 'feature' ? state.file : '', undefined, { stage: state.stage, script: VERIFY_SCRIPT });
    } catch {
      commitEvidence = undefined;
    }
  }
  const result = dispatch(at, state, { commitEvidence });
  // Only the tests and the experts compare fingerprints. A refusal for anything else stands.
  const missing = (result.check && result.check.outcome === 'refused' && result.check.missing) || [];
  const tests = (commitEvidence && commitEvidence.tests) || {};
  const compared = missing.length > 0 && missing.every((kind) => kind === 'tests' || kind === 'experts') && !tests.noCommand && !tests.unreadable;
  const why = compared ? filteredChange(root, off) : '';
  return { root, state, result: why ? dispatch(at, state, { commitEvidence: { couldNotCheck: why } }) : result };
}

// The commit-time stamp: written only when the check ran on a commit. A failed write never changes the answer.
// A project that does not use the workflow (no plan, no .ultimate-workflow folder) gets no folder from a commit.
function stamp({ root, state, result }) {
  if (result.check && (state.stage !== 'none' || fs.existsSync(path.join(root, '.ultimate-workflow')))) stateLib.writeCommitStamp(root, result.check);
}

/**
 * A command that commits: each commit is judged by the folder it commits in, not by the folder the shell is
 * in. `session` is the shell's project; `from` the folder relative paths start at. One refusal refuses the command.
 */
function judgeCommits(ev, session, from) {
  const own = stateLib.readState(session);
  const targets = new Map();
  for (const dir of commitTarget.commitTargets(ev.command, from)) {
    const real = dir === null ? null : realDir(dir);
    // A folder that cannot be read, or is not there yet, keeps the check of the shell's project.
    if (real === null) {
      targets.set('?', { root: session, unread: true });
      continue;
    }
    let root = stateLib.projectRoot(real);
    // `real` has no symlink in it, and the path of the session may have one.
    if (root === realDir(session)) root = session;
    // A repository of the session's plan that has no plan of its own stays under that plan.
    if (root !== session && stateLib.readState(root).stage === 'none' && declaredBy(session, own, root)) root = session;
    targets.set(root, { root, unread: false });
  }

  const said = [];
  let allow = { kind: 'allow' };
  for (const target of targets.values()) {
    const check = (off) => {
      const judged = judge(ev, target.root, off);
      let { result } = judged;
      if (target.unread && result.kind !== 'deny') {
        const why = 'the folder of this commit cannot be read from the command';
        result = { kind: 'allow', say: `Commit check: could not check this commit (${why}). It goes through unchecked. To have it checked, write the path of the folder in the command.`, check: { outcome: 'could-not-check', why, missing: [] } };
      }
      stamp({ ...judged, result });
      return result;
    };
    const result = target.root === session ? check() : withoutRepositoryPrograms(target.root, check);
    if (result.kind === 'deny') {
      let reason = result.reason;
      if (target.unread) reason = `${reason}\nThe folder of this commit cannot be read from the command, so this is the check of ${session}. If it commits somewhere else, write the path of that folder in the command.`;
      else if (target.root !== session) reason = `This commit is in ${target.root}, and the check read that folder.\n${reason}`;
      return { ...result, reason };
    }
    if (result.say) said.push(result.say);
    allow = result;
  }
  return said.length > 0 ? { ...allow, say: said.join('\n') } : allow;
}

/**
 * A full run of the test command typed directly counts for the folder it ran in: the folder of the last command,
 * after any `cd`. A folder that cannot be read records nothing, so the commit asks for a full run.
 */
function recordTypedRun(ev, from) {
  const { last } = commitTarget.read(ev.command, from);
  const real = last === null ? null : realDir(last);
  if (real === null) return;
  const target = stateLib.projectRoot(real);
  const record = () => {
    const { root, state, result } = judge(ev, target);
    if (!(result.verified && result.verified.kind === 'full' && state.data.test_command)) return;
    if (/hooks[\\/]verify\.js\b/.test(ev.command || '')) return;
    // Rule 33: the typed command ran no check command, so its pass is not a full run. A failure still counts.
    if (result.verified.passed && String(state.data.check_command || '').trim()) return;
    // Recorded as the plan's test command, which the typed line ran at its end: coverage compares it with the plan's.
    try {
      verify.recordFull(root, { passed: result.verified.passed, command: String(state.data.test_command).trim() });
    } catch {
      // Not recorded means the commit asks for a full run again; never a block from here.
    }
  };
  if (target === realDir(stateLib.projectRoot(from))) record();
  else withoutRepositoryPrograms(target, record);
}

async function main() {
  const raw = await readStdin();
  if (!raw) return { stdout: null, exit: 0 };

  const payload = adapters.parsePayload(raw);
  const ev = adapters.normalize(payload);

  if (stateLib.gatesDisabled(process.env)) return { stdout: null, exit: 0 };

  // Everything below -- the plan and the evidence -- is read at a project root, not at the folder the host's shell happened to be in.
  const from = ev.cwd || process.cwd();
  const cwd = stateLib.projectRoot(from);
  ev.cwd = cwd;

  const reminder = contextReminder(ev, process.env);
  // The user's answer in the plan dialog is the one source of a plan's confirmation by a hook.
  if (ev.event === 'postTool' && ev.tool === 'exitplanmode') {
    const said = planConfirm.confirmFromDialog(ev, cwd);
    return adapters.respond(ev.vendor, 'context', { text: said, hookEventName: ev.rawEvent });
  }
  const shell = ev.tool === 'shell';
  let result;
  if (ev.event === 'preTool' && shell && commitTarget.isCommitCommand(ev.command)) result = judgeCommits(ev, cwd, from);
  else {
    if ((ev.event === 'postTool' || ev.event === 'postToolFailure') && shell) recordTypedRun(ev, from);
    result = dispatch(ev, stateLib.readState(cwd), {});
  }

  // A commit that was not checked says so: the dispatch asks for it with `say`, and the host shows it as context.
  if (result.kind === 'allow' && result.say) result = { ...result, kind: 'context', text: result.say };

  if (reminder) {
    if (result.kind === 'context') result = { ...result, text: `${result.text}\n${reminder}` };
    else if (result.kind === 'allow') result = { ...result, kind: 'context', text: reminder };
  }

  // Pass the event that actually fired. The host rejects a result whose
  // hookSpecificOutput.hookEventName does not match it, discarding everything
  // the hook had to say.
  return adapters.respond(ev.vendor, result.kind, { ...result, hookEventName: ev.rawEvent });
}

main()
  .then(({ stdout, exit }) => {
    // Gemini requires stdout to carry nothing but the final JSON.
    if (stdout) process.stdout.write(JSON.stringify(stdout));
    process.exit(exit || 0);
  })
  .catch(() => {
    // Fail OPEN. Always.
    process.exit(0);
  });
