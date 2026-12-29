'use strict';

// The folder of a run. run-start records in `.ultimate-workflow/run/<feature>/run.json`
// of the folder it ran in the real path of that folder (`folder`) and its branch (`branch`). While the run is active, a run
// command works only in that folder on that branch. This file is the one reader of the two fields.
//
// The record is found from every checkout of the repository: a checkout whose `.ultimate-workflow/run/active.json` names a
// run holds that run's record. In another repository of the run the mark names the run folder as `main`. So each run
// keeps its own record, and a command in another checkout finds it. With no active mark nothing is checked.
//
// A record that is broken or wrong stops the command. Nothing falls back to the folder of the shell.

const fs = require('node:fs');
const path = require('node:path');
const { git, real, worktreesOf, lstatOrNull } = require('./git-fs.js');

const FEATURE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** The mark of the run that is active in a checkout: run-start writes it, run-finish removes it. */
const activeFile = (dir) => path.join(dir, '.ultimate-workflow', 'run', 'active.json');
const recordFile = (dir, feature) => path.join(dir, '.ultimate-workflow', 'run', feature, 'run.json');

/** The folder of one feature's run files. Refused when the name leaves the run folder, or a folder on the way is a link. */
function featureDir(cwd, feature) {
  if (!FEATURE.test(feature)) throw new Error(`the feature "${feature}" must be letters, digits, dot, dash or underscore (it names a folder of .ultimate-workflow/run/)`);
  let at = cwd;
  for (const name of ['.ultimate-workflow', 'run', feature]) {
    at = path.join(at, name);
    const entry = lstatOrNull(at);
    if (entry && entry.isSymbolicLink()) throw new Error(`${at} is a link, so the run files of ${feature} would be in another place. Nothing was written`);
  }
  return at;
}

const samePath = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);

const gitOut = (dir, args) => {
  const r = git(dir, args, { allowFail: true });
  return r.status === 0 ? r.stdout.replace(/\r?\n$/, '') : '';
};

/** The two fields run-start puts into run.json. */
const folderFields = (cwd, branch) => ({ folder: fs.realpathSync(cwd), branch });

/** The mark of a folder: null when there is none, `{ unreadable: true }` when it names no run. */
function readMark(dir) {
  let text;
  try {
    text = fs.readFileSync(activeFile(dir), 'utf8');
  } catch (err) {
    return err.code === 'ENOENT' || err.code === 'ENOTDIR' ? null : { unreadable: true };
  }
  try {
    const mark = JSON.parse(text);
    if (mark && typeof mark.feature === 'string' && FEATURE.test(mark.feature)) return mark;
  } catch {}
  return { unreadable: true };
}

/**
 * The record of one run in its folder `home`:
 *   { state: 'none' }                     no run.json, and the folder marks no active run of this feature
 *   { state: 'valid', folder, branch }
 *   { state: 'broken', reason }           a missing record of an active run, one that cannot be read, or a wrong one
 */
function readRunFolder(home, feature) {
  const file = recordFile(home, feature);
  const broken = (why) => ({ state: 'broken', reason: `the run record ${file} ${why}` });
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code !== 'ENOENT' && err.code !== 'ENOTDIR') return broken(`cannot be read (${err.code})`);
    const mark = readMark(home);
    return mark && mark.feature === feature ? broken('is missing, and the run is marked active') : { state: 'none' };
  }
  let saved;
  try {
    saved = JSON.parse(text);
  } catch {
    return broken('is not JSON');
  }
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return broken('is not a JSON object');
  const { folder, branch } = saved;
  if (folder === undefined && branch === undefined) return { ...broken('has no folder and no branch of the run: an earlier plugin version wrote it'), earlier: true };
  if (typeof folder !== 'string' || !path.isAbsolute(folder)) return broken('has no folder of the run (`folder` must be an absolute path)');
  if (typeof branch !== 'string' || !branch) return broken('has no branch of the run (`branch` must be a branch name)');
  if (branch !== `uw/run/${feature}`) return broken(`names the branch ${branch}, and the run of ${feature} has the branch uw/run/${feature}`);
  let isFolder = false;
  try {
    isFolder = fs.statSync(folder).isDirectory();
  } catch {}
  if (!isFolder) return broken(`names the folder ${folder}, which does not exist`);
  if (!samePath(real(folder), real(home))) return broken(`names the folder ${folder}, but it lies in ${real(home)}`);
  return { state: 'valid', folder: real(folder), branch };
}

/** This folder and every checkout of its repository, each once, as real paths. */
function checkoutsOf(cwd) {
  const listed = worktreesOf(gitOut(cwd, ['worktree', 'list', '--porcelain'])).map((w) => w.path);
  const out = [];
  for (const dir of [cwd, ...listed].map(real)) if (!out.some((d) => samePath(d, dir))) out.push(dir);
  return out;
}

/**
 * Why a run command may not work in `cwd`, or null. Which active runs are the command's: `feature` names one; `plan` means
 * the runs of a plan with that file name; with neither, every active run of the repository. A mark of this folder that
 * cannot be read stops every command, and one of another checkout stops the commands of a run that checkout holds.
 */
function folderRefusal(cwd, { feature = '', plan = '' } = {}) {
  const here = real(cwd);
  const refuse = (reason, more = {}) => ({ needs: 'run-folder', reason: `${reason}. Nothing was changed`, ...more });
  for (const dir of checkoutsOf(cwd)) {
    const mark = readMark(dir);
    if (!mark) continue;
    if (mark.unreadable) {
      if (!samePath(dir, here) && !(FEATURE.test(feature) && fs.existsSync(path.dirname(recordFile(dir, feature))))) continue;
      return refuse(`the mark of the active run, ${activeFile(dir)}, cannot be read, so the folder of the run is not known. When no run is going on there, delete that file`);
    }
    if (feature && mark.feature !== feature) continue;
    if (!feature && plan && path.basename(String(mark.plan || '')) !== path.basename(plan)) continue;
    const home = typeof mark.main === 'string' && mark.main ? mark.main : dir;
    const record = readRunFolder(home, mark.feature);
    if (record.state !== 'valid') {
      const why = record.state === 'broken' ? record.reason : `the run record ${recordFile(home, mark.feature)} is missing, and the run is marked active in ${dir}`;
      const next = record.earlier
        ? `To continue the run, delete ${activeFile(dir)}, then run run-start --resume in the folder of the run. When the run is over and will not go on, deleting that file is all`
        : `When that run is over and will not go on, delete ${activeFile(dir)}`;
      return refuse(`${why}. The run of ${mark.feature} is marked active, and no command guesses its folder. ${next}`);
    }
    if (!samePath(record.folder, here)) return refuse(`the run of ${mark.feature} works in the folder ${record.folder}, and this command runs in ${here}. Run it in the folder of the run`, { expected: record.folder, actual: here });
    // A run folder that is no repository (a workspace of several) has no branch of its own: each worktree in it has.
    const now = fs.existsSync(path.join(here, '.git')) ? gitOut(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']) : record.branch;
    if (now !== record.branch) {
      const on = now === 'HEAD' ? 'no branch (detached HEAD)' : `the branch ${now || 'that git cannot name'}`;
      return refuse(`the run of ${mark.feature} works on the branch ${record.branch}, and this folder is on ${on}. Check out ${record.branch}, then run the command again`, { expected: record.branch, actual: now });
    }
  }
  return null;
}

module.exports = { FEATURE, featureDir, activeFile,folderFields, readRunFolder, folderRefusal };
