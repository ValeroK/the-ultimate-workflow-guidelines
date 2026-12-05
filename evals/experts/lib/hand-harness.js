'use strict';

// PLAN-lighter-flow.md, card core: the harness of a commit made by hand.
//
// What is real: a temporary git repository, `node hooks/gate.js` as a child process with the recorded host payload of a
// `git commit` on stdin, and the `git commit` itself, which runs only after an allow. Nothing is called in process:
// `dispatch()` does no I/O, and gate.js gathers the evidence and writes the stamp.
//
// gate.js fails open, so an allow proves nothing by itself. Each allow must end with exit 0 and a commit stamp with the
// outcome `checked`. A case that expects another outcome (a documentation-only commit is `exempt`) names it.
//
// Use:
//   const world = createWorld({ files, plan });            // from run-harness.js: own HOME, one environment()
//   const done = handCommit(world);                        // or handCommit(world, { outcome: 'exempt' })
//   done.allow, done.text, done.status, done.stamp, done.commit (null after a block)

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { PLUGIN } = require('./run-harness.js');

const GATE = path.join(PLUGIN, 'hooks', 'gate.js');
// A payload as Claude Code sent it; only the folder and the command are the case's own.
const RECORDED = path.join(PLUGIN, 'fixtures', 'claude-code', 'workflow', 'PreToolUse.subagent-git-commit.json');
const STAMP = require(path.join(PLUGIN, 'hooks', 'lib', 'state.js')).COMMIT_STAMP;

/** The whole text the host shows: the refusal reason, or the context added to an allow. */
function textOf(stdout) {
  if (!stdout.trim()) return '';
  const out = JSON.parse(stdout);
  const own = out.hookSpecificOutput || {};
  return [own.permissionDecisionReason, own.additionalContext, out.systemMessage].filter(Boolean).join('\n');
}

function handCommit(world, { message = 'change by hand', outcome = 'checked', gate = GATE } = {}) {
  const { main } = world;
  const command = `git add -A && git commit -q -m "${message}"`;
  const payload = JSON.parse(fs.readFileSync(RECORDED, 'utf8'));
  payload.cwd = main.dir;
  payload.tool_input = { ...payload.tool_input, command };
  const stampFile = path.join(main.dir, STAMP);
  fs.rmSync(stampFile, { force: true });
  const r = spawnSync(process.execPath, [gate], { cwd: main.dir, env: world.env, input: JSON.stringify(payload), encoding: 'utf8', timeout: 120000 });
  if (r.error) throw new Error(`the hand harness could not run gate.js: ${r.error.message}`);
  const text = `${textOf(r.stdout)}${r.status === 2 ? `\n${r.stderr}` : ''}`.trim();
  let stamp = null;
  try {
    stamp = JSON.parse(fs.readFileSync(stampFile, 'utf8'));
  } catch {}
  let decision = '';
  try {
    decision = JSON.parse(r.stdout).hookSpecificOutput.permissionDecision || '';
  } catch {}
  const allow = r.status !== 2 && decision !== 'deny';
  const done = { allow, text, status: r.status, stamp, stdout: r.stdout, stderr: r.stderr, commit: null };
  if (!allow) return done;
  assert.strictEqual(r.status, 0, `an allow of gate.js exits 0: ${r.stdout}${r.stderr}`);
  assert.strictEqual(stamp && stamp.outcome, outcome, `an allow needs a commit stamp with the outcome ${outcome}: ${JSON.stringify(stamp)}\n${text}`);
  const made = world.sh(command);
  assert.strictEqual(made.status, 0, made.stdout + made.stderr);
  return { ...done, commit: main.head() };
}

module.exports = { handCommit, GATE };
