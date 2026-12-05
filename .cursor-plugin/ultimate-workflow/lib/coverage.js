'use strict';

// The one answer to "does a passing full run cover this tree?" (rules 28 and 33). The commit check (G7), verify.js
// --if-stale, the status report and the run's records ask it and nothing else. It requires nothing: the callers read the
// records, the fingerprint and the plan's commands.
//
// A full run covers a tree only when it passed, ran the plan's own test_command (the whole suite, so the existing tests
// are the regression check) and, when the plan has one, its check_command, on the same tree. The user may override it
// for one tree by an explicit instruction (verify.js --override), for commits by hand only: the unattended run passes no
// override, so it never counts one, and it says when it found one.

/** Where the user's override is kept, in the folder of the repository. */
const OVERRIDE_FILE = 'override.json';
/** What the run says of an override it found and did not count. */
const OVERRIDE_IGNORED = 'an override was found and ignored: the run needs a passing full run';

/** Whether a record made at commit `sha` is of the commit now: `isCurrent` when the caller gives it, else `head`. */
const ofCommit = (sha, head, isCurrent) => (isCurrent ? Boolean(sha) && isCurrent(sha) === true : !head || sha === head);

/** The override when it is of this tree and this commit, or null. */
function overrideOf(override, hash, head, isCurrent) {
  if (!override || typeof override !== 'object') return null;
  const reason = String(override.reason || '').trim();
  if (!reason || typeof override.fingerprint !== 'string' || override.fingerprint !== hash) return null;
  if (!ofCommit(override.head, head, isCurrent)) return null;
  return { reason, at: override.at || '' };
}

/**
 * input:
 *   record        the last full run (verify.json), or null
 *   problem       why the record cannot be read ('' when it can)
 *   hash          the fingerprint of the tree now
 *   head          the commit now; the override must be of it
 *   isCurrent     optional (sha) => boolean: whether a record made at that commit is of the work now. Given, the record
 *                 and the override must pass it (the run: with all cards committed every commit has one fingerprint)
 *   testCommand   the plan's test_command
 *   checkCommand  the plan's check_command, '' when it has none
 *   override      the user's override record (override.json), or null
 * returns { covers, reason, overridden? }: `reason` says why not, or 'overridden: <the user's words>'.
 */
function fullRunCovers({ record = null, problem = '', hash, head = '', isCurrent = null, testCommand = '', checkCommand = '', override = null } = {}) {
  const o = overrideOf(override, hash, head, isCurrent);
  if (o) return { covers: true, reason: `overridden: ${o.reason}`, overridden: o.reason };
  const no = (reason) => ({ covers: false, reason });
  if (problem) return no(`no full test result can be read (${problem})`);
  if (!record || record.mode !== 'full') return no('no full test run is on record');
  if (record.passed !== true) return no('the last full test run failed');
  if (typeof record.fingerprint !== 'string') return no('no full test result can be read (the record names no fingerprint)');
  if (record.fingerprint !== hash) return no('the last passing full test run is old: the changes have changed since');
  if (isCurrent && !ofCommit(record.head, head, isCurrent)) return no('the last passing full test run is of other committed work');
  const test = String(testCommand || '').trim();
  if (!test) return no('the plan has no test_command');
  if (String(record.command || '').trim() !== test) return no(`the last passing full test run used another test command (${record.command ? `\`${record.command}\`` : 'none recorded'}), not the plan's \`${test}\``);
  const check = String(checkCommand || '').trim();
  const ran = String((record.check && record.check.command) || '').trim();
  if (check && ran !== check) return no(`the last passing full test run did not run the plan's check command \`${check}\``);
  return { covers: true, reason: '' };
}

module.exports = { fullRunCovers, OVERRIDE_FILE, OVERRIDE_IGNORED };
