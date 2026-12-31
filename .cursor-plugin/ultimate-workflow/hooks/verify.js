#!/usr/bin/env node
'use strict';

// Runs the tests a change needs.
//
//   node hooks/verify.js           the tests related to the uncommitted changes, or the full suite
//                                  when the narrow run cannot be trusted (hooks/lib/selection.js); in a folder of
//                                  the unattended run a broad change runs its related tests, as the run ends with --full
//   node hooks/verify.js --full    the full suite (test_command), recorded for the commit check
//   node hooks/verify.js --full --if-stale   the same, unless a passing full run already covers the current changes
//   node hooks/verify.js --override --reason "<the user's words>"   only on the user's explicit instruction: the tree as
//                                  it is now counts as covered, and every check says "overridden: <reason>"
//   --plan <file>                  read this plan's front matter instead of the newest PLAN-*.md
//
// The model passes no file list: the changed files come from git, so a run always covers the
// tree as it is. It prints which mode ran and why, and exits with the tests' exit code. A full run,
// passing or failing, is written to .ultimate-workflow/verify.json with the fingerprint of the
// uncommitted changes; the commit check in hooks/lib/gates.js allows a commit only when a passing
// full run exists at the current fingerprint.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const stateLib = require('./lib/state.js');
const { select, isTest, ALWAYS_FULL } = require('./lib/selection.js');
const { isDocPath } = require('./lib/gates.js');
const experts = require('../experts/experts.js');
const heldEdits = require('../lib/held-edits.js');

const RECORD = path.join('.ultimate-workflow', 'verify.json');
const OVERRIDE = path.join('.ultimate-workflow', require('../lib/coverage.js').OVERRIDE_FILE);
// The last run of the related tests. Its own file: a related run never replaces the record of a full run.
const RELATED_RECORD = path.join('.ultimate-workflow', 'verify-related.json');
const LOCK = path.join('.ultimate-workflow', 'verify.lock');
const LOG = path.join('.ultimate-workflow', 'verify.log');
// The failing tests of the last run in this folder when it failed; a run that passes takes the record away.
// `experts.js loop-step` reads it and takes it away: the repeat stop of a loop compares these names (rule 11), so that no
// agent copies them. `{ command, recognised, failures, fingerprint, at }`; the output of the run is in verify.log.
const FAILED_RECORD = path.join('.ultimate-workflow', 'verify-failed.json');

/**
 * Write the record of a failed run, or take it away when `failed` is null. `fingerprint` says which files the run was
 * made on, as they are after it.
 */
function noteFailure(cwd, failed) {
  const file = path.join(cwd, FAILED_RECORD);
  try {
    if (failed) fs.writeFileSync(file, `${JSON.stringify({ ...failed, fingerprint: experts.testFingerprint(cwd), at: new Date().toISOString() }, null, 2)}\n`);
    else fs.rmSync(file, { force: true });
  } catch {
    // A record that cannot be written must not stay as an earlier one. With none the round reads as unreadable, and
    // such rounds end the loop.
    try {
      fs.rmSync(file, { force: true });
    } catch {}
  }
}

/** The failing tests of a failed run, and whether they account for every failure. With an accepted baseline: the new ones. */
function failedTests(code, output, verdict) {
  if (verdict) return { recognised: !verdict.unrecognised, failures: verdict.newFailures };
  const found = extractFailures(output, code);
  return { recognised: found.recognised, failures: found.names };
}
/** Per-file patches of the changes right now, or null when git cannot say. */
function snapshot(cwd) {
  try {
    return experts.splitByFile(experts.workingChanges(cwd).diff);
  } catch {
    return null;
  }
}

// What test runs left in this checkout, each file with the hash of the content the run left:
// `.ultimate-workflow/test-artifacts.json`, `{ "files": {...}, "other": {...} }`.
//   files  made new by a test run of this start of the run. The run's commit and park delete such a file only while its
//          content is still that (autopilot.js leftOutOfCommit).
//   other  a tracked file a test run changed, and what an earlier start recorded. Nothing here is ever deleted.
// Both lists say what is not the user's or an agent's change (autopilot.js dirtyFiles, and --baseline). A record in
// another form, or an entry with no hash, says nothing. Without this a run committed a report its own tests wrote.
const ARTIFACTS = path.join('.ultimate-workflow', 'test-artifacts.json');
function readRecordedFiles(cwd) {
  const out = { files: new Map(), other: new Map() };
  try {
    const saved = JSON.parse(fs.readFileSync(path.join(cwd, ARTIFACTS), 'utf8'));
    for (const key of Object.keys(out)) {
      for (const [file, hash] of Object.entries((saved && saved[key]) || {})) if (typeof hash === 'string' && hash) out[key].set(file, hash);
    }
  } catch {}
  return out;
}

/** The files the run may delete while they are unchanged. */
const readArtifacts = (cwd) => readRecordedFiles(cwd).files;

/** Every file of the record that still has the content a test run left. */
function unchangedTestFiles(cwd) {
  const { files, other } = readRecordedFiles(cwd);
  return new Set([...other, ...files].filter(([file, hash]) => fileHash(cwd, file) === hash).map(([file]) => file));
}

function writeArtifacts(cwd, { files, other }) {
  try {
    fs.mkdirSync(path.join(cwd, '.ultimate-workflow'), { recursive: true });
    fs.writeFileSync(path.join(cwd, ARTIFACTS), JSON.stringify({ files: Object.fromEntries(files), other: Object.fromEntries(other) }));
  } catch {
    // A record that cannot be written must not stay as it was: it could name a file whose content changed since.
    try {
      fs.rmSync(path.join(cwd, ARTIFACTS), { force: true });
    } catch {}
  }
}

/** A new start of a run: what an earlier one recorded deletes nothing any more, and still counts as left by a test run. */
function startRecord(cwd) {
  const { files, other } = readRecordedFiles(cwd);
  if (files.size + other.size === 0) fs.rmSync(path.join(cwd, ARTIFACTS), { force: true });
  else writeArtifacts(cwd, { files: new Map(), other: new Map([...other, ...files]) });
}

/** The hash of the exact bytes of a regular file inside `cwd`, reached through no link; null for anything else. */
function fileHash(cwd, file) {
  try {
    const full = path.join(cwd, file);
    if (!fs.lstatSync(full).isFile()) return null;
    if (fs.realpathSync(full) !== path.join(fs.realpathSync(cwd), file)) return null;
    return crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
  } catch {
    return null;
  }
}

/** `names`: the files HEAD does not have that git does not ignore. `changed`: the tracked files that differ from HEAD. Null when git cannot say. */
function treeFiles(cwd) {
  const where = ['--', '.', ':(exclude).ultimate-workflow'];
  const list = (...commands) => {
    const out = new Set();
    for (const args of commands) {
      const r = spawnSync('git', [...args, ...where], { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
      if (r.status !== 0) return null;
      for (const f of r.stdout.split('\0')) if (f) out.add(f);
    }
    return out;
  };
  const diff = (filter) => ['diff', '--name-only', '-z', '--relative', '--no-renames', `--diff-filter=${filter}`, 'HEAD'];
  const names = list(['ls-files', '-z', '--others', '--exclude-standard'], diff('A'));
  const changed = list(diff('M'));
  return names && changed ? { names, changed } : null;
}

/**
 * Before a test run: the new and the changed files there are now, and the recorded files that still have their recorded
 * content. Only those can keep a place in the record. An edited one is dropped here, before the run, so that no later run
 * can bring it back by writing the old bytes again.
 */
function beforeTests(cwd) {
  const recorded = readRecordedFiles(cwd);
  const unchanged = {};
  let dropped = false;
  for (const [key, map] of Object.entries(recorded)) {
    const kept = [...map].filter(([file, hash]) => fileHash(cwd, file) === hash);
    unchanged[key] = kept.map(([file]) => file);
    if (kept.length !== map.size) {
      recorded[key] = new Map(kept);
      dropped = true;
    }
  }
  if (dropped) writeArtifacts(cwd, recorded);
  return { tree: treeFiles(cwd), unchanged };
}

/** After a test run: an unchanged recorded file takes the hash the run left, and each file the run made or changed is added. */
function noteArtifacts(cwd, before) {
  const after = treeFiles(cwd);
  if (!before.tree || !after) return;
  const fresh = {
    files: [...after.names].filter((f) => !before.tree.names.has(f)),
    other: [...after.changed].filter((f) => !before.tree.changed.has(f) && !before.tree.names.has(f)),
  };
  const record = { files: new Map(), other: new Map() };
  for (const key of Object.keys(record)) {
    for (const file of [...before.unchanged[key], ...fresh[key]]) {
      const hash = fileHash(cwd, file);
      if (hash) record[key].set(file, hash);
    }
  }
  if (record.files.size + record.other.size > 0 || before.unchanged.files.length + before.unchanged.other.length > 0) writeArtifacts(cwd, record);
}

/**
 * Files a test run rewrote that the plan does not yet list as volatile. A file that
 * every green run rewrites moves the fingerprint, so the experts' review and the full-run record
 * both look out of date after a run that changed no code. Said once after the run, with the line to add.
 */
function rewriteHint(cwd, before, data) {
  const after = snapshot(cwd);
  if (!before || !after) return '';
  const names = [...after.keys()].filter((f) => !f.startsWith('.ultimate-workflow/') && before.get(f) !== after.get(f));
  if (names.length === 0) return '';
  const listed = String(data.volatile_paths || '').split(',').map((x) => x.trim()).filter(Boolean);
  const shown = names.slice(0, 10).join(', ');
  return [
    `verify: the run rewrote ${names.length} file${names.length === 1 ? '' : 's'} (${shown}${names.length > 10 ? ', ...' : ''}).`,
    `verify: if you do not edit ${names.length === 1 ? 'it' : 'them'} yourself, add to the plan's front matter:  volatile_paths: ${[...listed, ...names.slice(0, 10)].join(', ')}`,
    "verify: otherwise each run makes the experts' review and the full-run record look out of date.",
  ].join('\n');
}

const FAILURE_LINE = /\b(fail(ed|ure|ing)?|error|not ok|assert\w*)\b/i;

// ---- failures that were there before the change (the baseline) ----
//
// A full run counts as passed when it exits 0. A suite that already had failing tests could never
// do that, so a build stopped on a change that was fine. The baseline is the list of tests that
// fail before anything is written. Code records it with no question and shows it (rule 9 of
// memory/holds.md). A later full run then passes when every failing test is on that list, and fails
// naming the ones that are not.
//
// A name is recorded only when nothing of the work can be the cause: not on a tree with changed
// source, not on one that holds work of the unattended run, not in a folder of the unattended run, where only
// its start records, and not on a branch with commits the default branch lacks. A test that the plan names is never
// recorded: the work has to make it pass. When the tests cannot run, or the failures have no names,
// no record is written.

const BASELINE = path.join('.ultimate-workflow', 'baseline.json');
// What the last --baseline found and did not record: no record, so no full run reads it.
const UNRECORDED = path.join('.ultimate-workflow', 'baseline-unrecorded.json');
// Rule 33: the check command of the plan failed on the tree with none of the work.
const CHECK_BASELINE = path.join('.ultimate-workflow', 'check-baseline.json');
const SELF = `node "${__filename.split(path.sep).join('/')}"`;

/** A test name as it compares: no timing in brackets, one space between words. */
function cleanName(s) {
  return String(s).replace(/\s*#\s*time=\d+(\.\d+)?\s*(ms|s)?\s*$/i, '').replace(/\s*\(\s*\d+(\.\d+)?\s*m?s\s*\)\s*$/i, '').replace(/\s+/g, ' ').trim();
}

/**
 * The failing tests named in a runner's output, sorted and without repeats or timings. Patterns:
 * node:test (the spec reporter's cross mark), TAP "not ok", pytest "FAILED path::name", go
 * "--- FAIL: Name", cargo "test name ... FAILED", jest (a bullet or a ballot x).
 *
 * `recognised` is the safe-side answer to "do these names account for this failed run?". It is
 * false, and the names must not be trusted, when the run failed and (a) nothing matched, (b) the
 * runner's own summary counts more failures than names were found (a failure this parser cannot
 * see), or (c) the output shows a failure that is not a test: a build or collection error, a run
 * stopped at the first failure, a coverage threshold. Without that a known failing test next to
 * an unseen new one would pass. A runner with no summary line (go) relies on (a) and (c).
 * The symbols are written as escapes so no such character sits in this file.
 */
function extractFailures(output, code) {
  const names = new Set();
  const add = (n) => {
    const c = cleanName(n);
    if (!c || /^(failing tests?|failures?|errors?)\s*:?$/i.test(c) || /^console\b/i.test(c)) return;
    names.add(c);
  };
  let declared = null;
  let cargoFailed = 0;
  const raise = (n) => {
    declared = declared === null ? n : Math.max(declared, n);
  };
  const unexplained = [];
  for (const raw of String(output).replace(/\r/g, '').split('\n')) {
    const line = raw.trim();
    let m;
    if ((m = /^\u2716\s+(.*)$/.exec(line))) add(m[1]);
    else if ((m = /^not ok \d+\s*-?\s*(.*)$/.exec(line))) add(m[1]);
    else if ((m = /^FAILED\s+(.+)$/.exec(line))) {
      // pytest: "FAILED path::name - message". unittest ends with "FAILED (failures=1)", which is no test.
      const name = m[1].split(/\s+-\s/)[0].trim();
      if (/::|\.py\b/.test(name)) add(name);
    } else if ((m = /^---\s+FAIL:\s+(\S+)/.exec(line))) add(m[1]);
    else if ((m = /^test\s+(\S+)\s+\.\.\.\s+FAILED\b/.exec(line))) add(m[1]);
    else if ((m = /^[\u25CF\u2715]\s+(.*)$/.exec(line))) add(m[1]);
    if ((m = /^(?:\u2139|#)\s*fail\s+(\d+)\s*$/.exec(line))) raise(Number(m[1]));
    else if ((m = /^=+.*\b(\d+) failed\b/.exec(line))) raise(Number(m[1]));
    else if ((m = /^Tests:.*?\b(\d+) failed\b/.exec(line))) raise(Number(m[1]));
    else if ((m = /^test result: FAILED\..*?;\s*(\d+) failed/.exec(line))) cargoFailed += Number(m[1]);
    if (
      /\[(?:build|setup) failed\]/.test(line) ||
      /^ERROR\s+\S+\.py\b/.test(line) ||
      /^=+.*\b[1-9]\d* errors?\b/.test(line) ||
      /\berror\[E\d+\]/.test(line) ||
      /stopping after \d+ failures?|^Interrupted:/i.test(line) ||
      /coverage threshold .* not met/i.test(line)
    ) {
      unexplained.push(line.slice(0, 120));
    }
  }
  if (cargoFailed > 0) raise(cargoFailed);
  const sorted = [...names].sort();
  const accounted = sorted.length > 0 && (declared === null || sorted.length >= declared) && unexplained.length === 0;
  return { names: sorted, declared, unexplained, recognised: code === 0 || accounted };
}

function readJson(cwd, file) {
  try {
    return JSON.parse(fs.readFileSync(path.join(cwd, file), 'utf8'));
  } catch {
    return null;
  }
}

function writeJson(cwd, file, rec) {
  const full = path.join(cwd, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, `${JSON.stringify(rec, null, 2)}\n`);
  return rec;
}

const readBaseline = (cwd) => readJson(cwd, BASELINE);
const readRecord = (cwd) => readJson(cwd, RECORD);

const gitLine = (cwd, args) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : '';
};

/** The feature of the run whose branch is checked out, or ''. */
const runFeature = (cwd) => (/^uw\/run\/(.+)$/.exec(gitLine(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'])) || [])[1] || '';

/** Whether the tree holds work of the unattended run: a commit of a card on its branch, or an edit of a fix it kept. */
function holdsRunWork(cwd) {
  if (heldEdits.fixEdits(cwd).length > 0) return true;
  const feature = runFeature(cwd);
  return Boolean(feature) && gitLine(cwd, ['log', '-1', '--format=%H', `--grep=^Run: uw/run/${feature.replace(/\./g, '\\.')}$`, 'HEAD']) !== '';
}

/**
 * Why the commits of the branch can be the cause of a failure, or ''. The default branch is the one `origin/HEAD` names,
 * else the one of `main` and `master` that there is. A commit that neither the local default branch nor the one of
 * origin has is one of the branch. When no default branch can be told, that is a reason too.
 */
function branchCommits(cwd) {
  const has = (ref) => gitLine(cwd, ['rev-parse', '--verify', '-q', `${ref}^{commit}`]) !== '';
  const remote = gitLine(cwd, ['symbolic-ref', '-q', 'refs/remotes/origin/HEAD']).replace(/^refs\/remotes\/origin\//, '');
  const local = ['main', 'master'].filter((n) => has(`refs/heads/${n}`));
  const name = remote || (local.length === 1 ? local[0] : '');
  const refs = name ? [`refs/heads/${name}`, `refs/remotes/origin/${name}`].filter(has) : [];
  if (refs.length === 0) return 'the default branch of this repository cannot be told (no origin/HEAD, and not exactly one of main and master), so a commit of this branch can be the cause';
  const own = gitLine(cwd, ['rev-list', '--count', 'HEAD', '--not', ...refs]);
  return own === '0' ? '' : `this branch holds commits that ${name} does not have, so one of them can be the cause`;
}

/** A folder of the unattended run: there, only the run's start takes a record (--baseline), never a full run. */
const ofRun = (cwd) => Boolean(runFeature(cwd)) || fs.existsSync(require('../lib/run-folder.js').activeFile(cwd));

const sayRestored = (r) => console.log(r.unchecked ? `verify: the record of old failures ${r.file} could not be checked (git cannot read its saved copy)` : `verify: an agent changed the record of old failures (${r.file}); code restored it`);
const isPlanFile = (file) => Boolean(file) && /(^|[\\/])PLAN-[^\\/]+\.md$/i.test(file) && fs.existsSync(file);
const knownTitle = (repo) => (repo ? `Known failures in ${repo}` : 'Known failures');
const knownSection = (repo) => new RegExp(`^## ${knownTitle(repo).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[ \\t]*\\r?\\n[\\s\\S]*?(?=^## |(?![\\s\\S]))`, 'm');

/** The names of the list of old failures that the plan text holds, sorted. */
function knownListOf(planText, repo = '') {
  const found = knownSection(repo).exec(planText);
  return found ? found[0].split(/\r?\n/).filter((l) => l.startsWith('- ')).map((l) => l.slice(2).trim()).sort() : [];
}

/** The list in the plan follows the record. A plan that never had one gets none for a suite with nothing old. */
function listInPlan(planFile, names, repo) {
  if (isPlanFile(planFile) && (names.length > 0 || knownSection(repo).test(fs.readFileSync(planFile, 'utf8')))) writeKnownFailures(planFile, names, repo);
}

/** Record the failing tests of a tree that holds nothing of the work: every one is old (rule 9). */
function recordOld(cwd, { command, exit, names, planFile = '', repo = '' }) {
  const at = new Date().toISOString();
  const rec = { command, head: headSha(cwd), exit, failures: names, recognised: true, accepted: true, by: 'code', at, acceptedAt: at, ...(planFile ? { plan: path.basename(planFile) } : {}) };
  writeJson(cwd, BASELINE, rec);
  listInPlan(planFile, names, repo);
  if (names.length > 0) {
    console.log(`verify: ${require('../lib/holds.js').rowOf(9).user}: ${names.length} test${names.length === 1 ? '' : 's'} recorded, and a full run passes while only these fail:`);
    for (const n of names) console.log(`  - ${n}`);
  }
  return rec;
}

/** A shell answers these when it cannot run the command at all. */
const cannotRun = (code) => code === 126 || code === 127 || (process.platform === 'win32' && code === 9009);

const headSha = (cwd) => gitLine(cwd, ['rev-parse', 'HEAD']);

/** Is commit `sha` the current commit, or an ancestor of it? */
function onThisLine(cwd, sha) {
  if (!sha) return false;
  if (sha === headSha(cwd)) return true;
  return spawnSync('git', ['merge-base', '--is-ancestor', sha, 'HEAD'], { cwd, encoding: 'utf8' }).status === 0;
}

/**
 * Whether an accepted baseline counts for a run: { applies, why }. It counts for the command it was accepted
 * for, for the plan it was accepted for, and on the line of work that holds the commit it was taken at.
 * Not at one commit only: a run commits after each card, so the next full run would count every known failure as new.
 * The plan bounds its life instead: a new plan takes a new baseline. A baseline with no plan recorded keeps the
 * one-commit rule. `why` is said to the user, so a list that silently stopped counting is explained.
 */
function baselineStatus(baseline, cwd, command, planName = '') {
  if (!baseline || baseline.accepted !== true || !Array.isArray(baseline.failures)) return { applies: false, why: '' };
  if (baseline.command !== command) return { applies: false, why: `it was accepted for the command \`${baseline.command}\`, and the plan now says \`${command}\`` };
  if (!baseline.plan) {
    return baseline.head === headSha(cwd) ? { applies: true, why: '' } : { applies: false, why: `it was taken at commit ${String(baseline.head || '').slice(0, 7)}, before this version recorded a plan with it, and the work has moved on` };
  }
  if (planName && baseline.plan !== planName) return { applies: false, why: `it was accepted for ${baseline.plan}, and this run is for ${planName}` };
  if (!onThisLine(cwd, baseline.head)) return { applies: false, why: `it was taken at commit ${String(baseline.head || '').slice(0, 7)}, which is not part of this line of work` };
  return { applies: true, why: '' };
}

function baselineApplies(baseline, cwd, command, planName = '') {
  return baselineStatus(baseline, cwd, command, planName).applies;
}

/**
 * Whether a full run that exited `code` with `output` passes against an accepted baseline.
 * Never passes a failed run whose failing tests cannot be told apart, and never passes one with a
 * failing test that was not on the list. A listed test that no longer fails is `fixed`.
 */
function judge(code, output, baseline) {
  const known = baseline && Array.isArray(baseline.failures) ? baseline.failures : [];
  if (code === 0) return { passed: true, known: [], fixed: known, newFailures: [], unrecognised: false };
  const found = extractFailures(output, code);
  if (!found.recognised) return { passed: false, known: [], fixed: [], newFailures: [], unrecognised: true };
  const newFailures = found.names.filter((n) => !known.includes(n));
  return {
    passed: newFailures.length === 0,
    known: found.names.filter((n) => known.includes(n)),
    fixed: known.filter((n) => !found.names.includes(n)),
    newFailures,
    unrecognised: false,
  };
}

/**
 * The accepted list without the tests that the Tests section of a running card names: the card has to make them pass,
 * so a related run does not excuse them.
 */
function withoutOwnTests(baseline, planFile) {
  if (!planFile) return baseline;
  const { testSection } = require('../experts/autopilot.js');
  const text = fs.readFileSync(planFile, 'utf8');
  const cards = require('../experts/cards.js').parseCards(text);
  const lines = text.split(/\r?\n/);
  const named = cards
    .filter((c) => /^(running|resumed)\b/.test(c.status || ''))
    .map((c) => testSection(text, c.name, cards.length))
    .map((s) => (s ? lines.slice(s.start - 1, s.end).join('\n') : ''))
    .join('\n');
  // pytest names a test `path::name[parameters]`, and a plan names the test.
  const plain = (n) => n.replace(/(::.*?)\[.*\]$/, '$1').split('::').pop();
  return { ...baseline, failures: baseline.failures.filter((n) => !named.includes(plain(n))) };
}

/** The shared writer, but a document without front matter comes back unchanged (the shape callers of this export rely on). */
function lenientFrontLine(text, key, value) {
  return stateLib.splitFrontMatter(text) ? stateLib.setFrontLine(text, key, value) : text;
}

/** Put the accepted list in the plan as a "Known failures" section, replacing an earlier one. */
function writeKnownFailures(planFile, names, repo = '') {
  let text = fs.readFileSync(planFile, 'utf8');
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  // Another repository of the plan (--repo) has its own line and section, so its list never replaces the main one.
  const title = knownTitle(repo);
  // A plan with no front matter still gets the section; the one shared writer throws on such a file.
  text = lenientFrontLine(text, repo ? `known_failures@${repo}` : 'known_failures', names.length);
  const section = `## ${title}${eol}${eol}Tests that failed before this change${repo ? ` in the repository ${repo}` : ''}. A full run passes while only these fail.${eol}${eol}${names.map((n) => `- ${n}`).join(eol)}${eol}`;
  const re = knownSection(repo);
  // When another heading follows, a blank line stays between the list and it.
  text = re.test(text)
    ? text.replace(re, (match, offset) => section + (text.slice(offset + match.length).startsWith('## ') ? eol : ''))
    : `${text.replace(/\s+$/, '')}${eol}${eol}${section}`;
  fs.writeFileSync(planFile, text);
}

/**
 * How to run a test command. `shell: true` is cmd.exe on Windows, and cmd.exe does not
 * know single quotes, so `bash -c 'npm test && npm run lint'` reached bash cut at every space and
 * failed on a quoting error, every time. A command that is exactly `bash -c '<script>'` or
 * `sh -c "<script>"` runs through that shell with the script as one argument; `test_shell: bash` in
 * the plan runs every command through bash. Anything else runs as before. Null means "as before".
 */
function shellFor(command, data, platform = process.platform) {
  const named = String((data && data.test_shell) || '').trim();
  if (named) {
    if (!/^[A-Za-z0-9_./:\\ -]+$/.test(named)) throw new Error(`test_shell "${named}" is not a program name or path`);
    return { file: named, args: ['-c', command] };
  }
  if (platform !== 'win32') return null;
  const m = /^\s*(bash|sh)(?:\.exe)?\s+-c\s+(?:'([^']*)'|"((?:[^"\\]|\\.)*)")\s*$/.exec(String(command));
  if (!m) return null;
  return { file: m[1], args: ['-c', m[2] !== undefined ? m[2] : m[3].replace(/\\(["\\$`])/g, '$1')] };
}

function runShell(command, data, opts) {
  const sh = shellFor(command, data);
  return sh ? spawnSync(sh.file, sh.args, opts) : spawnSync(command, { ...opts, shell: true });
}

const CAPTURE = { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 };

/** The exit code, the output, and whether the run was cut short (killed by a signal, timed out, out of buffer). */
const settled = (r) => ({ code: r.status === null ? 1 : r.status, abnormal: r.status === null || Boolean(r.error), output: `${r.stdout || ''}${r.stderr || ''}` });

const LAST_PART = 'uw-verify-last-part';
const STOPPED_EARLY = 'the test command can stop at a failing part, and nothing shows that the tests after it ran. Write the command so that each part runs, for example: first; r=$?; second || r=$?; exit $r';

/**
 * A captured run of a test command. `early`: it failed before the last part after `&&` started, so its failures do not
 * tell about the tests of that part. In a real run, one old failure in `pytest && node --test` passed broken web code.
 */
function runTests(command, data, cwd) {
  // An `&&` inside a quoted argument is no part of the command, except in the script of `sh -c`. `&& exit $r` runs no test.
  const script = /\b(ba)?sh(\.exe)?\s+-\w*c\s/.test(command);
  const quoted = (i) => !script && ['"', "'"].some((q) => command.slice(0, i).split(q).length % 2 === 0);
  let at = command.replace(/&&\s*exit\b[^&|;]*$/, '').lastIndexOf('&&');
  while (at > 0 && quoted(at)) at = command.lastIndexOf('&&', at - 1);
  const marked = at > 0;
  const out = settled(runShell(marked ? `${command.slice(0, at)}&& echo ${LAST_PART} ${command.slice(at)}` : command, data, { cwd, ...CAPTURE }));
  const early = out.code !== 0 && ((marked && !out.output.includes(LAST_PART)) || /\|\|\s*exit\b/.test(command.slice(Math.max(at, 0))));
  return { ...out, early, output: out.output.replace(new RegExp(`${LAST_PART}[ \\t]*\\r?\\n?`), '') };
}

/** A captured run for which no list of failures can be trusted when it could not run at all (no such command). */
function runCaptured(command, data, cwd) {
  const out = runTests(command, data, cwd);
  return { ...out, abnormal: out.abnormal || cannotRun(out.code) };
}

/** Run `fn` holding the test-run lock, with the files the run leaves recorded. Null when the lock could not be had. */
function underLock(cwd, fn) {
  const release = acquireLock(cwd);
  if (!release) return null;
  try {
    const artifacts = beforeTests(cwd);
    const result = fn();
    noteArtifacts(cwd, artifacts);
    return result;
  } finally {
    release();
  }
}

/**
 * Files the host app writes for this machine only: the preview launch file, local settings, its worktrees.
 * They are not the project's source and no test reads them, so they do not stop a baseline (an
 * untracked .claude/launch.json would park a run at its start). Shared files under .claude (hooks, agents) still count.
 */
const HOST_LOCAL = /^\.claude\/(launch\.json$|[^/]+\.local\.[^/]+$|worktrees\/)/;

/**
 * Source changes (documents, the plan and the host app's local files do not count): a baseline must be taken before any.
 * Nor do the files of `volatile_paths` and what a test run left unchanged: a resume takes a baseline with them there.
 * The same holds for the edits of a fix that the run could not commit, which must not stop a resume.
 */
function sourceChanges(cwd, data) {
  const changes = experts.workingChanges(cwd);
  const isVolatile = experts.volatileMatcher(data.volatile_paths);
  const left = new Set([...unchangedTestFiles(cwd), ...heldEdits.fixEdits(cwd)]);
  return changes.files.filter((f) => !HOST_LOCAL.test(f) && !left.has(f) && !isVolatile(f) && !(isDocPath(f) && !ALWAYS_FULL.some((re) => re.test(f))));
}

const checkOf = (data) => String((data && data.check_command) || '').trim();

/** One run of the check command of the plan (rule 33): `{ command, code, abnormal, output }`. */
function runCheck(cwd, data) {
  const command = checkOf(data);
  // A run that could not run to its end is never a failure that was there before.
  return { command, ...runCaptured(command, data, cwd) };
}

/** The record of a check command that failed before the work, or null. It counts as the record of the old tests does. */
function oldCheck(cwd, command, planName = '') {
  const rec = readJson(cwd, CHECK_BASELINE);
  return rec && baselineStatus(rec, cwd, command, planName).applies ? rec : null;
}

/** Write that the check command failed on the tree with none of the work; with `failed` false, that no such record counts. */
function recordOldCheck(cwd, { failed, command, planFile = '' }) {
  const file = path.join(cwd, CHECK_BASELINE);
  if (!failed) return fs.rmSync(file, { force: true });
  writeJson(cwd, CHECK_BASELINE, { command, head: headSha(cwd), failures: [], accepted: true, at: new Date().toISOString(), ...(planFile ? { plan: path.basename(planFile) } : {}) });
  console.log(`verify: the check command fails before this work (\`${command}\`). This is recorded as old and does not block. A new error of this command is not seen.`);
}

/**
 * --baseline --check-only: rule 33 at a start that keeps the record of the old tests. The check command is tried all the
 * same. A failure is recorded as old only on a tree with none of the work, and no record is removed on a tree with work.
 */
function tryCheck(cwd, data, { planFile = '', greenOnly = false } = {}) {
  if (!checkOf(data)) return 0;
  let holdsWork;
  try {
    holdsWork = greenOnly || holdsRunWork(cwd) || sourceChanges(cwd, data).length > 0;
  } catch {
    holdsWork = true;
  }
  const check = underLock(cwd, () => runCheck(cwd, data));
  if (!check) return 3;
  if (check.code !== 0) console.log(shortOutput(check.output, check.code));
  if (check.abnormal) {
    console.log(`verify: baseline: the check command could not run to its end: \`${check.command}\``);
    return 1;
  }
  if (!holdsWork) recordOldCheck(cwd, { failed: check.code !== 0, command: check.command, planFile });
  return 0;
}

/**
 * --baseline: run the full suite on the tree as it is, before any test or code is written. `greenOnly`: the caller knows
 * that the tree holds work, so only a passing suite is recorded.
 */
function captureBaseline(cwd, data, { planFile = '', repo = '', greenOnly = false } = {}) {
  const planName = planFile ? path.basename(planFile) : '';
  fs.rmSync(path.join(cwd, UNRECORDED), { force: true });
  let source;
  try {
    source = sourceChanges(cwd, data);
  } catch {
    console.error('verify: --baseline could not read the changes from git, so it cannot tell whether the tree is still untouched.');
    return 2;
  }
  if (source.length > 0) {
    console.error(`verify: --baseline is taken before any test or code is written, and these source files already changed: ${source.slice(0, 8).join(', ')}${source.length > 8 ? ', ...' : ''}. Their failures could be the change's own, so no baseline is recorded.`);
    return 2;
  }
  const command = String(data.test_command).trim();
  const ran = underLock(cwd, () => ({ ...runCaptured(command, data, cwd), check: checkOf(data) ? runCheck(cwd, data) : null }));
  if (!ran) return 3;
  const { code, output, abnormal, early, check } = ran;
  fs.mkdirSync(path.join(cwd, '.ultimate-workflow'), { recursive: true });
  fs.writeFileSync(path.join(cwd, LOG), output);
  const found = extractFailures(output, code);
  if (abnormal || early) found.recognised = false;
  console.log(`verify: baseline: ${command}`);
  // Rule 33: with work in the tree, nothing shows that a failing check was there before it, so none is recorded.
  const holdsWork = greenOnly || holdsRunWork(cwd);
  if (check && check.abnormal) {
    console.log(shortOutput(check.output, check.code));
    writeJson(cwd, UNRECORDED, { command, head: headSha(cwd), exit: check.code, failures: [], recognised: false, abnormal: true, at: new Date().toISOString() });
    console.log(`verify: baseline: the check command could not run to its end: \`${check.command}\`. No record is written.`);
    return 1;
  }
  recordOldCheck(cwd, { failed: Boolean(check) && check.code !== 0 && !holdsWork, command: check ? check.command : '', planFile });
  if (code === 0) {
    // With the plan recorded a green record counts along the line of work: it excuses nothing, and a resume after the
    // cards must not take their failures as failures that were there before.
    const rec = { command, head: headSha(cwd), exit: code, failures: found.names, recognised: true, accepted: true, at: new Date().toISOString(), ...(planName ? { plan: planName } : {}) };
    writeJson(cwd, BASELINE, rec);
    listInPlan(planFile, [], repo);
    console.log('verify: baseline: the suite passes before any change; no test is old.');
    return 0;
  }
  const ownWork = found.recognised && holdsWork;
  if (found.recognised && !ownWork) {
    recordOld(cwd, { command, exit: code, names: found.names, planFile, repo });
    return 0;
  }
  const unrecorded = { command, head: headSha(cwd), exit: code, failures: found.names, recognised: false, ...(abnormal ? { abnormal } : {}), ...(early ? { early } : {}), ...(ownWork ? { ownWork } : {}), at: new Date().toISOString() };
  writeJson(cwd, UNRECORDED, unrecorded);
  if (ownWork) {
    console.log(`verify: baseline: the suite fails (exit ${code}) and the tree already holds work of the run, so nothing shows that these tests failed before it: ${found.names.join(', ')}. Nothing is recorded as old.`);
    return 1;
  }
  const why = abnormal
    ? 'the tests could not run to their end (no such command, killed, timed out or out of buffer)'
    : early ? STOPPED_EARLY
    : found.names.length === 0
      ? 'no failing test name was recognised in the output'
      : `the ${found.names.length} test name${found.names.length === 1 ? '' : 's'} found do not account for every failure${found.unexplained.length ? ` (${found.unexplained[0]})` : found.declared !== null ? ` (the runner reports ${found.declared})` : ''}`;
  console.log(`verify: baseline: the suite fails (exit ${code}) and ${why} (${LOG.replace(/\\/g, '/')}). No record is written.`);
  if (!abnormal && !early) console.log('verify: baseline: when the failing tests are old, read that file, write them one per line to a file, show them to the user, then run: ' + SELF + ' --accept-baseline --failures-file <file>');
  return 1;
}

/** The plan a call is for: the one named, else the one of the state; '' when there is none. */
function planPath(cwd, plan) {
  const named = plan || stateLib.readState(cwd).file || '';
  return named ? path.resolve(cwd, named) : '';
}

/** --accept-baseline: the user names or confirms the list; it is recorded in the plan too. */
function acceptBaseline(cwd, opts) {
  // What the last --baseline did not record comes before an older record.
  const b = readJson(cwd, UNRECORDED) || readBaseline(cwd);
  if (!b) {
    console.error('verify: no baseline to accept. Run ' + SELF + ' --baseline first.');
    return 2;
  }
  if (b.ownWork || b.abnormal || b.early) {
    console.error(b.early ? `verify: ${STOPPED_EARLY}.` : b.ownWork ? 'verify: the tree already holds work of the run, so nothing shows that these tests failed before it. Repair them.' : 'verify: the tests could not run to their end, so there is no list to accept. Make the test command run.');
    return 2;
  }
  let failures = b.failures;
  if (opts.failuresFile) {
    try {
      failures = [...new Set(fs.readFileSync(path.resolve(cwd, opts.failuresFile), 'utf8').split(/\r?\n/).map(cleanName).filter(Boolean))].sort();
    } catch (err) {
      console.error(`verify: cannot read ${opts.failuresFile}: ${err.message}`);
      return 2;
    }
    if (failures.length === 0) {
      console.error(`verify: ${opts.failuresFile} names no failing test.`);
      return 2;
    }
  } else if (b.exit !== 0 && !b.recognised) {
    console.error('verify: the failing tests were not recognised in the baseline output. Pass the list with --failures-file <file> (one test per line).');
    return 2;
  }
  const planFile = planPath(cwd, opts.plan);
  const isPlan = isPlanFile(planFile);
  // The plan the list is for: it bounds how long the list counts (baselineStatus).
  const rec = { ...b, failures, recognised: true, accepted: true, acceptedAt: new Date().toISOString(), ...(isPlan ? { plan: path.basename(planFile) } : {}) };
  delete rec.by;
  writeJson(cwd, BASELINE, rec);
  fs.rmSync(path.join(cwd, UNRECORDED), { force: true });
  if (isPlan) {
    writeKnownFailures(planFile, failures, opts.repo || '');
    console.log(`verify: baseline accepted: ${failures.length} known failure${failures.length === 1 ? '' : 's'}, listed in ${path.basename(planFile)}.`);
  } else {
    console.log(`verify: baseline accepted: ${failures.length} known failure${failures.length === 1 ? '' : 's'}. No PLAN-*.md was found to list them in.`);
  }
  return 0;
}

// A runner's count lines: node:test (`ℹ pass 12`, `# pass 12`), pytest and mocha (`12 passed`), jest (`Tests: 12 passed`), `Ran 12 tests`.
const COUNT_LINE = /^\s*(ℹ|#)\s*(tests|suites|pass|fail|cancelled|skipped|todo)\s+\d+|\b\d+\s+(passed|passing|failed|failing|tests?|skipped|pending)\b|^\s*(Tests|Test Suites):|^\s*Ran \d+ tests?/i;

/**
 * The lines worth reading. A passing run: its count lines and the last 5 lines. A failing run: up to 60 lines that
 * look like failures, then the last 80, without repeats.
 */
function shortOutput(output, code) {
  const lines = String(output).replace(/\r/g, '').split('\n');
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  const tailCount = code === 0 ? 5 : 80;
  const tailStart = Math.max(0, lines.length - tailCount);
  const out = [];
  if (code === 0) {
    const counts = lines.slice(0, tailStart).filter((l) => COUNT_LINE.test(l)).slice(-8);
    if (tailStart > 0) out.push(`verify: (${tailStart} earlier lines left out, all in ${LOG.replace(/\\/g, '/')})`);
    if (counts.length) out.push('verify: counts:', ...counts, 'verify: last lines:');
  } else {
    const failures = lines.slice(0, tailStart).filter((l) => FAILURE_LINE.test(l) && !/^\s*#?\s*fail\s+0\b/i.test(l)).slice(0, 60);
    if (failures.length) out.push('verify: lines that look like failures:', ...failures, 'verify: last lines:');
    else if (tailStart > 0) out.push(`verify: (${tailStart} earlier lines left out)`);
  }
  out.push(...lines.slice(tailStart));
  return out.join('\n');
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * One test run at a time: overlapping suites fail timing-sensitive tests. Waits while a live run holds the lock, takes over a lock whose
 * process is gone, and gives up after ULTIMATE_WORKFLOW_VERIFY_WAIT_S (default 1200). Covers runs
 * through verify.js only. Returns a release function, or null when it gave up.
 */
function acquireLock(cwd, env = process.env) {
  const file = path.join(cwd, LOCK);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const limit = Number(env.ULTIMATE_WORKFLOW_VERIFY_WAIT_S) > 0 ? Number(env.ULTIMATE_WORKFLOW_VERIFY_WAIT_S) : 1200;
  const until = Date.now() + limit * 1000;
  let told = false;
  for (;;) {
    try {
      fs.writeFileSync(file, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }), { flag: 'wx' });
      return () => {
        try {
          fs.unlinkSync(file);
        } catch {}
      };
    } catch (err) {
      if (err.code !== 'EEXIST') return () => {};
    }
    let holder = null;
    try {
      holder = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {}
    if (!holder || !Number.isInteger(holder.pid) || !alive(holder.pid)) {
      try {
        fs.unlinkSync(file);
      } catch {}
      continue;
    }
    if (Date.now() >= until) {
      console.error(`verify: another test run (process ${holder.pid}, since ${holder.at}) is still going after ${limit}s. Nothing was run; try again when it ends.`);
      return null;
    }
    if (!told) {
      console.log(`verify: waiting for another test run (process ${holder.pid}) to finish`);
      told = true;
    }
    sleep(1000);
  }
}

/**
 * Write the outcome of a run against the changes as they are after it ran. A full run also keeps `head`: with all the
 * cards committed the fingerprint is the same at every commit, so the commit says which state the run was made on.
 */
function recordRun(cwd, mode, { passed, command }, more = {}) {
  const full = mode === 'full';
  const rec = { mode, passed: passed === true, fingerprint: experts.testFingerprint(cwd), ...(full ? { head: headSha(cwd) } : {}), command, at: new Date().toISOString(), ...more };
  return writeJson(cwd, full ? RECORD : RELATED_RECORD, rec);
}

function recordFull(cwd, { passed, command, verdict = null, acceptedAt = '', check = null }) {
  const more = {};
  // A pass that leans on the accepted baseline says so, so the commit check and the report show it.
  if (verdict && !verdict.unrecognised) {
    more.knownFailures = verdict.known.length;
    more.newFailures = verdict.newFailures;
    more.fixedFailures = verdict.fixed.length;
    if (acceptedAt) more.baselineAcceptedAt = acceptedAt;
  }
  if (check) more.check = check;
  return recordRun(cwd, 'full', { passed, command }, more);
}

/** A related run is recorded on its own: the unattended run commits a card on it, and by hand a commit still needs the full run. */
const recordRelated = (cwd, run, more) => recordRun(cwd, 'related', run, more);

/**
 * --override: the user's explicit instruction that the tree as it is now counts as covered by a full run (rules 28 and
 * 33), for commits by hand only. One tree: a new change, or a new commit, makes it stale. Only the main session runs it,
 * on the user's words; no command of the run calls it, and the run never counts it. An empty reason is refused.
 */
function recordOverride(cwd, opts, planRoot = cwd) {
  const reason = String(opts.reason || '').trim();
  // For commits by hand only: in a folder with an active run nothing is recorded, and the run would not count it anyway.
  const { activeFile } = require('../lib/run-folder.js');
  if ([cwd, planRoot].some((dir) => fs.existsSync(activeFile(dir)))) {
    console.error('verify: a run is active in this folder, and the override is for commits by hand only: the run needs a passing full run. Nothing was recorded.');
    return 2;
  }
  if (!opts.override || !reason) {
    console.error(`verify: --override needs --reason "<the user's words>", and is run only when the user explicitly says to override the full test check. Nothing was recorded.\n${USAGE}`);
    return 2;
  }
  if (opts.full || opts.ifStale || opts.baseline || opts.acceptBaseline || opts.targetedFile !== null || opts.checkOnly || opts.greenOnly) {
    console.error(`verify: --override runs no tests and goes with no other mode. Nothing was recorded.\n${USAGE}`);
    return 2;
  }
  let fingerprint;
  try {
    fingerprint = experts.testFingerprint(cwd);
  } catch (err) {
    console.error(`verify: the working tree could not be read (${err.message}), so no override was recorded`);
    return 2;
  }
  const rec = writeJson(cwd, OVERRIDE, { fingerprint, head: headSha(cwd), reason, by: 'user', at: new Date().toISOString() });
  console.log(`verify: overridden: ${reason}. The tree as it is now counts as covered by a full run for a commit by hand, and the commit check says so; an unattended run never counts it. A new change makes the override stale.`);
  return rec ? 0 : 1;
}

/** What the commit check needs: the current fingerprint and the last full run, or why it does not apply. */
function fullEvidence(cwd, commands = null) {
  try {
    return experts.testsEvidence(cwd, undefined, '', commands);
  } catch {
    return { skip: 'the working tree could not be inspected' };
  }
}

/** Test files in the repository that import or use one of the changed source files. */
function relatedTests(cwd, changes) {
  const changedSource = changes.files.filter((f) => !isTest(f) && !isDocPath(f) && fs.existsSync(path.join(cwd, f)));
  if (changedSource.length === 0) return [];
  let tracked = [];
  try {
    tracked = spawnSync('git', ['ls-files'], { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).stdout.split(/\r?\n/);
  } catch {}
  const candidates = [...new Set([...tracked, ...changes.untracked])].filter((f) => f && isTest(f) && !changes.files.includes(f));
  return experts.dependentsOf(cwd, changedSource, candidates, new Map(), new Map()).map((d) => d.file);
}

function parseArgs(argv) {
  // targetedFile: null when the flag is not there; '' when it is there with no path, which is refused.
  const out = { override: false, reason: null, full: false, ifStale: false, plan: '', baseline: false, greenOnly: false, acceptBaseline: false, failuresFile: '', repo: '', targetedFile: null, json: false, help: false, unknown: [], checkOnly: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--baseline') out.baseline = true;
    else if (argv[i] === '--green-only') out.greenOnly = true;
    else if (argv[i] === '--check-only') out.checkOnly = true;
    else if (argv[i] === '--accept-baseline') out.acceptBaseline = true;
    else if (argv[i] === '--failures-file') out.failuresFile = argv[++i] || '';
    else if (argv[i] === '--full') out.full = true;
    else if (argv[i] === '--if-stale') out.ifStale = true;
    else if (argv[i] === '--override') out.override = true;
    else if (argv[i] === '--reason') out.reason = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : '';
    else if (argv[i] === '--plan') out.plan = argv[++i] || '';
    else if (argv[i] === '--repo') out.repo = argv[++i] || '';
    else if (argv[i] === '--targeted-file') out.targetedFile = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : '';
    else if (argv[i] === '--json') out.json = true;
    else if (argv[i] === '--help' || argv[i] === '-h') out.help = true;
    else out.unknown.push(argv[i]);
  }
  return out;
}

const USAGE = 'usage: node verify.js [--full [--if-stale]] [--override --reason "<the user\'s words>"] [--plan <file>] [--repo <name>] [--targeted-file <file>] [--baseline [--green-only] [--check-only]] [--accept-baseline [--failures-file <file>]] [--json]';

function main(argv, startDir = process.cwd()) {
  if (argv.includes('--json') && !argv.includes('--help') && !argv.includes('-h')) {
    // One JSON line after the usual output, for a step of the run that reads it.
    const code = main(argv.filter((a) => a !== '--json'), startDir);
    console.log(JSON.stringify({ ok: code === 0 }));
    return code;
  }
  const opts = parseArgs(argv);
  if (opts.help) {
    console.log(USAGE);
    return 0;
  }
  if (opts.unknown.length > 0) {
    console.error(`verify: unknown argument ${opts.unknown.join(' ')}. Nothing was run.\n${USAGE}`);
    return 2;
  }
  // The plan, the record and the test command all belong to the project root: G7 reads the record
  // there, so a run started from a subfolder would otherwise leave one where nothing looks.
  let cwd = stateLib.projectRoot(startDir);
  let data;
  let planText = '';
  if (opts.plan) {
    try {
      planText = fs.readFileSync(path.resolve(cwd, opts.plan), 'utf8');
      data = stateLib.parseFrontMatter(planText).data;
    } catch {
      console.error(`verify: cannot read ${opts.plan}`);
      return 2;
    }
  } else {
    data = stateLib.readState(cwd).data;
  }
  // In a run the records of old failures are the code's: an edit of one is undone before it is read. It runs from the
  // plan's folder, before --repo moves, and covers every repository of the run. A call that takes or accepts a record does not.
  if (!opts.baseline && !opts.acceptBaseline) require('../lib/records.js').guard(cwd).forEach(sayRestored);
  // A run of several repositories: `--repo api` runs the commands the plan's header gives for the repository in the
  // folder `api` of the run folder (`test_command@api`, `test_related_command@api`) there, and the records are there.
  if (opts.repo) {
    if (!opts.plan) {
      console.error('verify: --repo needs --plan <the plan of the run folder>');
      return 2;
    }
    const reposLib = require('../lib/repos.js');
    const found = reposLib.placesIn(cwd, require('../experts/cards.js').parseCards(planText)).find((r) => r.name && r.name === opts.repo);
    if (!found) {
      console.error(`verify: no card of the plan ${opts.plan} has a path in a repository at the folder "${opts.repo}"`);
      return 2;
    }
    const own = {};
    for (const [k, val] of Object.entries(data)) if (k.endsWith(`@${opts.repo}`)) own[k.slice(0, -opts.repo.length - 1)] = val;
    data = { ...own, known_failures: own.known_failures };
    opts.plan = path.resolve(cwd, opts.plan);
    cwd = found.dir;
    if (!data.test_command) {
      console.error(`verify: the plan has no test_command@${opts.repo}. Add it to the plan's header, then run this again.`);
      return 2;
    }
  }
  if (!data.test_command) {
    console.error('verify: no test_command in the plan front matter (PLAN-*.md or PRD.md). Set it to the full test command, then run this again.');
    return 2;
  }

  if (opts.override || opts.reason !== null) return recordOverride(cwd, opts, stateLib.projectRoot(startDir));

  if (opts.baseline && opts.acceptBaseline) {
    console.error('verify: --baseline and --accept-baseline are two steps; run --baseline, show the user the list, then --accept-baseline.');
    return 2;
  }
  // The plan of this call: it bounds how long a record counts, and a test it names is never recorded as old.
  const planOfCall = () => planPath(cwd, opts.plan);
  // Alone it is refused: without --baseline it would run the tests, which it says it does not.
  if (opts.checkOnly && !opts.baseline) {
    console.error(`verify: --check-only goes with --baseline. Nothing was run.\n${USAGE}`);
    return 2;
  }
  if (opts.baseline && opts.checkOnly) return tryCheck(cwd, data, { planFile: planOfCall(), greenOnly: opts.greenOnly });
  if (opts.baseline) return captureBaseline(cwd, data, { planFile: planOfCall(), repo: opts.repo, greenOnly: opts.greenOnly });
  if (opts.acceptBaseline) return acceptBaseline(cwd, opts);

  if (opts.ifStale && !opts.full) {
    console.error('verify: --if-stale only goes with --full.');
    return 2;
  }
  // Some tests only, named by whoever calls. A relative path is read from the folder the command starts in, not from
  // the folder --repo moves to: that is where the caller wrote the file. Refused here, before --if-stale can answer.
  const targetedRefusal = 'verify: --targeted-file holds one command line, and does not go with --full.';
  let targeted = '';
  // The file that named the tests goes into the record: it says which card of a run the tests were run for.
  let targetedPath = '';
  if (opts.targetedFile !== null) {
    if (!opts.targetedFile || opts.full) {
      console.error(targetedRefusal);
      return 2;
    }
    const file = path.resolve(startDir, opts.targetedFile);
    targetedPath = file;
    try {
      targeted = fs.readFileSync(file, 'utf8').trim();
    } catch (err) {
      console.error(`verify: cannot read the targeted file ${file} (${err.code || err.message}). A relative path is read from the folder the command starts in.`);
      return 2;
    }
    if (!targeted || /[\r\n]/.test(targeted)) {
      console.error(targetedRefusal);
      return 2;
    }
  }
  // --full --if-stale: a repeat of a run that already passed is not worth a second suite. The one coverage answer
  // (lib/coverage.js) decides, as the commit check does; a skipped run writes nothing, so the record keeps saying
  // when the suite really ran.
  if (opts.full && opts.ifStale) {
    const ev = fullEvidence(cwd, { test: String(data.test_command).trim(), check: checkOf(data) });
    if (ev.skip) {
      console.log(`verify: nothing to run (${ev.skip})`);
      return 0;
    }
    if (ev.coverage.overridden) {
      console.log(`verify: overridden: ${ev.coverage.overridden} (the user's override for these exact changes); nothing to run`);
      return 0;
    }
    if (ev.coverage.covers) {
      console.log(`verify: a passing full run (${ev.record.at}) already covers these changes; nothing to run`);
      return 0;
    }
  }

  let choice;
  if (targeted) {
    // Recorded as a related run, which counts for a card of the unattended run alone. It is never a full run, so it
    // never covers a commit by hand or the end of a run.
    choice = { mode: 'related', reason: 'the tests of this change were named', command: targeted };
  } else if (opts.full) {
    choice = { mode: 'full', reason: '--full was asked for', command: String(data.test_command).trim() };
  } else {
    let changes;
    try {
      changes = experts.workingChanges(cwd);
    } catch {
      changes = null;
    }
    choice = changes
      ? select({ changed: changes.files, relatedTests: /\{tests\}/.test(String(data.test_related_command || '')) ? relatedTests(cwd, changes) : [], data, platform: process.platform, inRun: ofRun(cwd) })
      : { mode: 'full', reason: 'the changed files could not be read from git', command: String(data.test_command).trim() };
  }

  if (choice.mode === 'none') {
    console.log(`verify: nothing to run (${choice.reason})`);
    return 0;
  }
  const release = acquireLock(cwd);
  if (!release) return 3;
  const before = snapshot(cwd);
  // By hand, the first full run of a tree with nothing of the work in it records what already fails (rule 9). It is
  // asked before the tests run, which can write files.
  let mayRecord = false;
  let committedWhy = '';
  if (choice.mode === 'full' && !readBaseline(cwd)) {
    try {
      mayRecord = !ofRun(cwd) && !holdsRunWork(cwd) && sourceChanges(cwd, data).length === 0;
      if (mayRecord) committedWhy = branchCommits(cwd);
      if (committedWhy) mayRecord = false;
    } catch {}
  }
  console.log(`verify: ${choice.mode} because ${choice.reason}`);
  console.log(`verify: ${choice.command}`);
  let code;
  let fullOutput = '';
  let abnormal = false;
  let early = false;
  let check = null;
  try {
    const artifacts = beforeTests(cwd);
    if (process.env.ULTIMATE_WORKFLOW_VERIFY_FULL_OUTPUT === '1') {
      const r = runShell(choice.command, data, { cwd, stdio: 'inherit' });
      code = r.status === null ? 1 : r.status;
    } else {
      // A full suite prints thousands of lines and the conversation re-sends them every turn, so the whole
      // output goes to a file and the conversation gets the failure lines and the tail.
      // A run cut short has partial output, which is never judged. Exit 127 is not counted here: it is a failed run.
      const out = runTests(choice.command, data, cwd);
      early = out.early;
      code = out.code;
      abnormal = out.abnormal;
      const output = out.output;
      fullOutput = output;
      console.log(shortOutput(output, code));
      try {
        fs.mkdirSync(path.join(cwd, '.ultimate-workflow'), { recursive: true });
        fs.writeFileSync(path.join(cwd, LOG), output);
        console.log(`verify: full output (${output.split('\n').length} lines) in ${LOG.replace(/\\/g, '/')}`);
      } catch {
        console.log('verify: the full output could not be saved');
      }
    }
    // Rule 33: the check command of the plan is part of the full run.
    if (choice.mode === 'full' && checkOf(data)) {
      check = runCheck(cwd, data);
      console.log(`verify: check command: ${check.command}`);
      if (check.code !== 0) console.log(shortOutput(check.output, check.code));
      try {
        fs.appendFileSync(path.join(cwd, LOG), `\nverify: check command: ${check.command}\n${check.output}\nverify: check command exit ${check.code}\n`);
      } catch {}
    }
    noteArtifacts(cwd, artifacts);
  } finally {
    release();
  }
  // A full run that failed is judged against the accepted baseline, when there is one for this
  // command and this starting commit. Output that was not captured cannot be judged.
  let verdict = null;
  let acceptedBaseline = null;
  let baselineWhyNot = '';
  // A related run is judged against the same list, which was taken with the plan's full command. It never records one.
  if (code !== 0 && !abnormal) {
    const planFile = opts.plan || stateLib.readState(cwd).file || '';
    if (committedWhy) console.log(`verify: these failures are not recorded as old: ${committedWhy}.`);
    if (mayRecord && !early && !cannotRun(code)) {
      const found = extractFailures(fullOutput, code);
      if (found.recognised) recordOld(cwd, { command: choice.command, exit: code, names: found.names, planFile: planOfCall(), repo: opts.repo });
    }
    const baseline = readBaseline(cwd);
    const status = baselineStatus(baseline, cwd, String(data.test_command).trim(), planFile ? path.basename(planFile) : '');
    if (status.applies) {
      verdict = judge(code, fullOutput, choice.mode === 'full' ? baseline : withoutOwnTests(baseline, planOfCall()));
      if (early && verdict.passed) {
        verdict = null;
        baselineWhyNot = STOPPED_EARLY;
      }
      acceptedBaseline = baseline;
    } else {
      baselineWhyNot = status.why;
    }
  }
  let checkState = '';
  if (check) {
    const checkPlan = planOfCall();
    // By hand, the first full run of a tree with none of the work records a failing check, as it does a failing test.
    if (mayRecord && !check.abnormal) recordOldCheck(cwd, { failed: check.code !== 0, command: check.command, planFile: checkPlan });
    checkState = check.code === 0 ? 'passed' : !check.abnormal && oldCheck(cwd, check.command, path.basename(checkPlan)) ? 'old' : 'failed';
  }
  const testsPassed = code === 0 || Boolean(verdict && verdict.passed);
  const passedFull = testsPassed && checkState !== 'failed';
  const passedRun = choice.mode === 'full' ? passedFull : testsPassed;
  // A run that did not end printed only a part, so its names are not trusted. Output that was not captured names none.
  // A failing check has no test names, so the names of this run do not account for every failure (rule 11).
  const named = abnormal || (checkState === 'failed' && testsPassed) ? { recognised: false, failures: [] } : failedTests(code, fullOutput, verdict);
  noteFailure(cwd, passedRun ? null : { command: choice.command, ...named, ...(checkState === 'failed' ? { recognised: false } : {}) });
  if (choice.mode === 'full') {
    try {
      recordFull(cwd, { passed: passedFull, command: choice.command, verdict, acceptedAt: acceptedBaseline ? acceptedBaseline.acceptedAt : '', ...(check ? { check: { command: check.command, state: checkState } } : {}) });
    } catch {
      console.error('verify: the result could not be recorded, so a commit will ask for a full run again');
    }
  }
  if (choice.mode === 'related' && !abnormal) {
    try {
      recordRelated(cwd, { passed: testsPassed, command: choice.command }, targetedPath ? { targeted: targetedPath, head: headSha(cwd) } : {});
    } catch {}
  }
  const hint = rewriteHint(cwd, before, data);
  if (hint) console.log(hint);
  if (checkState === 'failed') console.log(`verify: the check command failed (exit ${check.code}), so the full run does not pass: \`${check.command}\`. Run it by itself to see and repair what it reports.`);
  if (checkState === 'old') console.log(`verify: the check command still fails and was failing before this work, so it does not block. A new error of it is not seen: \`${check.command}\``);
  if (verdict && verdict.passed) {
    const fixed = verdict.fixed.length ? `; ${verdict.fixed.length} of the known failures now pass` : '';
    console.log(`verify: ${choice.mode} run passed with ${verdict.known.length} known failure${verdict.known.length === 1 ? '' : 's'} (the accepted baseline) and 0 new${choice.mode === 'full' ? fixed : ''}`);
    // Said again every time it is relied on, so a list nobody looked at shows up in the build report.
    console.log(`verify: ${acceptedBaseline && acceptedBaseline.by === 'code' ? 'recorded as old' : 'accepted'}${acceptedBaseline && acceptedBaseline.acceptedAt ? ` on ${acceptedBaseline.acceptedAt}` : ''}; these tests were not run to green:`);
    for (const n of verdict.known.slice(0, 20)) console.log(`  - ${n}`);
    if (verdict.known.length > 20) console.log(`  ... and ${verdict.known.length - 20} more (see .ultimate-workflow/baseline.json)`);
    return checkState === 'failed' ? check.code || 1 : 0;
  }
  if (verdict && verdict.unrecognised) {
    console.log(`verify: ${choice.mode} run failed (exit ${code}) and the failing tests could not be told apart from the accepted baseline, so it does not pass`);
  } else if (verdict) {
    console.log(`verify: ${choice.mode} run failed (exit ${code}): ${verdict.newFailures.length} failing test${verdict.newFailures.length === 1 ? ' is' : 's are'} not in the accepted baseline:`);
    for (const n of verdict.newFailures.slice(0, 20)) console.log(`  - ${n}`);
  } else {
    console.log(`verify: ${choice.mode} run ${code !== 0 ? `failed (exit ${code})` : checkState === 'failed' ? 'does not pass: the tests passed and the check command failed' : 'passed'}`);
    // A list the user accepted and that no longer counts is explained, with the step that takes a new one.
    if (baselineWhyNot) console.log(`verify: the accepted baseline does not apply: ${baselineWhyNot}. Every failure counts as new. To take a new record, on a tree with none of the work: ${SELF} --baseline`);
  }
  return code !== 0 ? code : checkState === 'failed' ? check.code || 1 : 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = {
  STOPPED_EARLY, withoutOwnTests, OVERRIDE, readArtifacts, unchangedTestFiles, startRecord, fileHash, main, shellFor, readRecord, recordFull, recordRelated, RELATED_RECORD, fullEvidence, relatedTests, acquireLock, shortOutput, extractFailures, readBaseline, baselineApplies, baselineStatus, judge, setFrontLine: lenientFrontLine, writeKnownFailures, RECORD, LOCK, LOG, FAILED_RECORD, BASELINE, UNRECORDED, CHECK_BASELINE, knownListOf };
