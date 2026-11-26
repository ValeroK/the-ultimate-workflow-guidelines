'use strict';

// PLAN-run-faults.md, card 10: the test-only recorder of the notice delivery tests, loaded with
// NODE_OPTIONS=--require "<this file>". It replaces each child_process start of a desktop notifier (notify-send,
// osascript, powershell.exe) in the process it is loaded in, so no call reaches a real one, and adds one line to the
// log (UW_NOTIFY_LOG) for each call. Every other program starts as usual.
// UW_NOTIFY_MODE makes the replaced call fail: missing, exit, timeout or throw.

const cp = require('node:child_process');
const fs = require('node:fs');

const NOTIFIERS = /^(notify-send|osascript|powershell(\.exe)?)$/i;
const programOf = (file) => String(file).replace(/\\/g, '/').split('/').pop();

function record(program, args, options) {
  const env = (options && options.env) || {};
  const line = { program, args, shell: Boolean(options && options.shell), title: env.UW_NOTIFY_TITLE, body: env.UW_NOTIFY_BODY };
  if (process.env.UW_NOTIFY_LOG) fs.appendFileSync(process.env.UW_NOTIFY_LOG, `${JSON.stringify(line)}\n`);
}

function answer() {
  const mode = process.env.UW_NOTIFY_MODE || '';
  if (mode === 'throw') throw new Error('the notifier threw');
  if (mode === 'missing' || mode === 'timeout') {
    const error = Object.assign(new Error(mode), { code: mode === 'missing' ? 'ENOENT' : 'ETIMEDOUT' });
    return { error, status: null, signal: null, stdout: '', stderr: '', pid: 0 };
  }
  return { status: mode === 'exit' ? 1 : 0, signal: null, stdout: '', stderr: mode === 'exit' ? 'no notification service\n' : '', pid: 0 };
}

const spawnSync = cp.spawnSync;
cp.spawnSync = function recordedSpawnSync(file, ...rest) {
  if (!NOTIFIERS.test(programOf(file))) return spawnSync.call(this, file, ...rest);
  const args = Array.isArray(rest[0]) ? rest[0] : [];
  record(programOf(file), args, Array.isArray(rest[0]) ? rest[1] : rest[0]);
  return answer();
};

// The product starts a notifier with spawnSync only. Any other start of one is recorded and refused.
for (const name of ['spawn', 'execFile', 'execFileSync', 'exec', 'execSync']) {
  const real = cp[name];
  cp[name] = function recordedStart(file, ...rest) {
    const first = name.startsWith('exec') && !name.startsWith('execFile') ? String(file).trim().split(/\s+/)[0] : file;
    if (!NOTIFIERS.test(programOf(first))) return real.call(this, file, ...rest);
    record(programOf(first), [name], {});
    throw new Error(`the recorder refuses ${name} of ${programOf(first)}`);
  };
}

cp.uwNotifyRecorder = true;
