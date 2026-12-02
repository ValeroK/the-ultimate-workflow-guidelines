'use strict';

// experts.js audit on the files of real runs (fixtures/real-runs: sanitized excerpts of the session transcript, the
// agents' transcripts, the host's debug log and the run report). Run 2a: the plan confirm hook could not confirm, the
// confirm command was refused by auto mode, the user had to say "You run it", the old failing test stopped the run
// and the branch was not ready, and the run used 678,476 tokens. Run 1e: an agent edited baseline.json, and the packs
// were about 50k.

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const { audit } = require(path.join(PLUGIN, 'experts', 'audit.js'));
const RUNS = path.join(__dirname, 'fixtures', 'real-runs');
const files = (run) => ({ session: path.join(RUNS, run, 'session.jsonl'), debug: path.join(RUNS, run, 'debug.txt'), run: path.join(RUNS, run) });

test('Run 2a: the audit flags the confirm fallback, the auto-mode denial, the second confirm, the stop, not ready and the tokens', () => {
  const r = audit(files('run2a'));
  assert.strictEqual(r.ok, false);
  assert.deepStrictEqual(r.counts, {
    'hook-not-confirmed': 1,
    'confirm-fallback': 2,
    'auto-mode-denial': 1,
    'second-confirm': 1,
    stop: 1,
    'not-ready': 1,
    'tokens-over': 1,
  });
  const of = (kind) => r.flags.filter((f) => f.kind === kind);
  // The refused command is the confirm command, and the session and the debug log both saw the one refusal.
  assert.match(of('auto-mode-denial').find((f) => f.source === 'session').detail, /experts\.js present --from/);
  assert.deepStrictEqual(of('auto-mode-denial').map((f) => f.source), ['session', 'debug']);
  assert.strictEqual(of('second-confirm')[0].detail, 'You run it');
  assert.match(of('stop')[0].detail, /test_zz_old_failure\.py/, 'R2-a: the old failing test stopped the run');
  assert.match(of('tokens-over')[0].detail, /^678476 /);
  // An agent's own output file under .ultimate-workflow (lessons.txt) is not a record.
  assert.ok(!r.counts['agent-record-write']);
});

test('Run 1e: the audit flags the agent edit of baseline.json, the packs over budget and the tokens', () => {
  const r = audit({ session: files('run1e').session, run: files('run1e').run });
  assert.deepStrictEqual(r.counts, { 'auto-mode-denial': 1, 'agent-record-write': 1, 'tokens-over': 1, 'pack-over': 4 });
  assert.match(r.flags.find((f) => f.kind === 'agent-record-write').detail, /\.ultimate-workflow\/baseline\.json/);
  assert.deepStrictEqual(r.flags.filter((f) => f.kind === 'pack-over').map((f) => /^card (\S+):/.exec(f.detail)[1]), ['1', '2', 'v1', 'v2']);
});

test('the command prints one JSON line and a table with one row per kind; it needs a session or a run', () => {
  const cli = (...args) => spawnSync(process.execPath, [path.join(PLUGIN, 'experts', 'experts.js'), 'audit', ...args], { encoding: 'utf8' });
  const f = files('run2a');
  const r = cli('--session', f.session, '--debug', f.debug, '--run', f.run);
  assert.strictEqual(r.status, 0, r.stderr);
  const [json, ...table] = r.stdout.trim().split('\n');
  const parsed = JSON.parse(json);
  assert.deepStrictEqual(parsed.counts, audit(f).counts);
  assert.deepStrictEqual(table.slice(2).map((l) => l.split(' | ')[0]), Object.keys(parsed.counts));
  assert.strictEqual(cli().status, 2);
});
