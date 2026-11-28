'use strict';

// The side-branch save of a restart (rule 7 of memory/holds.md). The uncommitted work of a run's own folder goes to
// `uw/saved/<feature>-<n>`, and then those files are put back as the last commit has them.
//
// Nothing of the user may be lost, so:
//   - The work is saved only in a folder that is proven to be the run's own (`unproven`).
//   - Everything that can make the save unsafe is asked before anything changes (`unsafe`).
//   - Each blob is the exact bytes of the file, with no git filter. A link is saved as a link: its target path, never what
//     it points to, and no step goes through a link.
//   - The branch is written before a file is touched. A ref is only created, never moved.
//   - To put a file back, a file is removed by itself (never a folder with what is in it).
//
// The branch has two commits when the index differs: first what was staged, then the files as they are in the folder.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const heldEdits = require('./held-edits.js');
const { readRunFolder } = require('./run-folder.js');

function git(cwd, args, { env = {}, input, allowFail = false } = {}) {
  const r = spawnSync('git', args, { cwd, input, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, env: { ...process.env, ...env } });
  if (!allowFail && (r.error || r.status !== 0)) throw new Error(`git ${args[0]} failed: ${String(r.stderr || (r.error && r.error.message) || '').trim()}`);
  return r;
}

const real = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
};
const samePath = (a, b) => path.relative(real(a), real(b)) === '';

const branchOf = (dir) => git(dir, ['rev-parse', '--abbrev-ref', 'HEAD'], { allowFail: true }).stdout.trim();

/** Whether the folder is a worktree beside a main checkout. A main checkout is where the user works. */
function isLinkedWorktree(dir) {
  const r = git(dir, ['rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir'], { allowFail: true });
  const [own, common] = r.stdout.split(/\r?\n/);
  return r.status === 0 && Boolean(own) && Boolean(common) && !samePath(own, common);
}

/**
 * Why the folder of `place` (`{ name, dir }`; '' is the main folder of the run) is not proven to be the run's own, or ''.
 * The main folder is a linked worktree whose run record names it, on the run branch before anything is switched. The run
 * makes no folder for another repository, so none is proven: the run branch there may be in the user's own checkout.
 */
function unproven(mainDir, feature, place) {
  if (place.name) return `repository ${place.name} is not a folder that the run made, so its uncommitted work may be yours`;
  const run = `uw/run/${feature}`;
  const record = readRunFolder(mainDir, feature);
  if (record.state !== 'valid') return record.state === 'broken' ? record.reason : 'it has no record of a run';
  if (!isLinkedWorktree(mainDir)) return 'it is the main checkout of the repository, where your own work is, not a folder of its own for the run';
  return branchOf(place.dir) === run ? '' : `the folder is not on ${run}`;
}

const IN_PROGRESS = [['MERGE_HEAD', 'a merge'], ['rebase-merge', 'a rebase'], ['rebase-apply', 'a rebase'], ['CHERRY_PICK_HEAD', 'a cherry-pick'], ['REVERT_HEAD', 'a revert']];

/** The git operation that is not finished in a repository, as words, or ''. */
function inProgress(dir) {
  const found = IN_PROGRESS.find(([name]) => fs.existsSync(path.resolve(dir, git(dir, ['rev-parse', '--git-path', name]).stdout.trim())));
  if (found) return `${found[1]} is in progress`;
  return git(dir, ['ls-files', '-u', '-z']).stdout ? 'a merge is not resolved' : '';
}

const lstatOrNull = (full) => {
  try {
    return fs.lstatSync(full);
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return null;
    throw err;
  }
};

/** What the folder has at `file`, reached through real folders only: its entry, or null. A path through a link is not there. */
function entryOf(dir, file) {
  const parts = file.split('/');
  for (let i = 1; i < parts.length; i++) {
    const above = lstatOrNull(path.join(dir, ...parts.slice(0, i)));
    if (!above || !above.isDirectory()) return null;
  }
  return lstatOrNull(path.join(dir, file));
}

/** `git ls-tree` or `ls-files -s` records with -z, as a map from the file to its `{ mode, sha }`. */
function entries(text) {
  const out = new Map();
  for (const record of text.split('\0').filter(Boolean)) {
    const tab = record.indexOf('\t');
    const fields = record.slice(0, tab).split(' ');
    out.set(record.slice(tab + 1), { mode: fields[0], sha: fields.length === 3 && fields[1] === 'blob' ? fields[2] : fields[1] });
  }
  return out;
}

const headEntries = (dir) => entries(git(dir, ['ls-tree', '-r', '-z', '--full-tree', 'HEAD']).stdout);
const indexEntries = (dir, env = {}) => entries(git(dir, ['ls-files', '-s', '-z'], { env }).stdout);

/** The files to remove (the folder has them, HEAD does not) and the files HEAD brings back. */
function plan(dir, files) {
  const head = headEntries(dir);
  const remove = new Set(files.filter((f) => !head.has(f) && entryOf(dir, f) && !entryOf(dir, f).isDirectory()));
  return { head, remove, restore: files.filter((f) => head.has(f)) };
}

/**
 * Why these uncommitted files cannot be saved and put back with nothing lost, or ''. Asked before anything changes.
 * A nested repository holds work this save cannot see. And to bring a file of HEAD back, git removes what stands in its
 * place: that is allowed only for what the save holds.
 */
function unsafe(dir, files) {
  const { head, remove, restore } = plan(dir, files);
  const index = indexEntries(dir);
  for (const file of files) {
    // Git's names are read as text: a name with other bytes comes out changed, and the save would miss the file.
    if (file.includes('�')) return `the name of ${file} is not UTF-8, so it cannot be saved from here`;
    const entry = file.endsWith('/') ? null : entryOf(dir, file);
    const nested = file.endsWith('/') || [head.get(file), index.get(file)].some((e) => e && e.mode === '160000') || Boolean(entry && entry.isDirectory() && fs.existsSync(path.join(dir, file, '.git')));
    if (nested) return `${file} is a nested repository (a folder with its own repository), and its work cannot be saved from here`;
    if (entry && !entry.isDirectory() && !entry.isFile() && !entry.isSymbolicLink()) return `${file} is no file and no link`;
  }
  const blockerIn = (folder) => {
    for (const e of fs.readdirSync(path.join(dir, folder), { withFileTypes: true })) {
      const at = `${folder}/${e.name}`;
      const found = e.isDirectory() ? blockerIn(at) : remove.has(at) ? '' : at;
      if (found) return found;
    }
    return '';
  };
  for (const file of restore) {
    const parts = file.split('/');
    for (let i = 1; i <= parts.length; i++) {
      const at = parts.slice(0, i).join('/');
      const entry = lstatOrNull(path.join(dir, at));
      if (!entry) break;
      // The file itself, when it is no folder, is in the save.
      if (i === parts.length) {
        const blocker = entry.isDirectory() ? blockerIn(at) : '';
        if (blocker) return `to bring ${file} back would delete ${blocker}, which the save does not hold`;
      } else if (!entry.isDirectory()) {
        if (!remove.has(at)) return `to bring ${file} back would delete ${at}, which the save does not hold`;
        break;
      }
    }
  }
  return '';
}

const blobOf = (dir, bytes) => git(dir, ['hash-object', '-w', '--no-filters', '--stdin'], { input: bytes }).stdout.trim();

/** The entry of the folder's file as git stores it, from its exact bytes; null when the folder has no such file. */
function folderEntry(dir, file, known) {
  const entry = entryOf(dir, file);
  if (!entry || entry.isDirectory()) return null;
  if (entry.isSymbolicLink()) return { mode: '120000', sha: blobOf(dir, fs.readlinkSync(path.join(dir, file), { encoding: 'buffer' })) };
  const modes = git(dir, ['config', '--get', 'core.filemode'], { allowFail: true }).stdout.trim() !== 'false';
  const executable = modes ? (entry.mode & 0o111) !== 0 : Boolean(known && known.mode === '100755');
  return { mode: executable ? '100755' : '100644', sha: blobOf(dir, fs.readFileSync(path.join(dir, file))) };
}

/** The tree of HEAD with `files` as `entryFor` gives them. Made in a temporary index: the real one is not touched. */
function treeWith(dir, files, entryFor) {
  const index = path.join(os.tmpdir(), `uw-save-${process.pid}-${crypto.randomBytes(6).toString('hex')}.index`);
  const env = { GIT_INDEX_FILE: index };
  try {
    git(dir, ['read-tree', 'HEAD'], { env });
    const there = indexEntries(dir, env);
    // Every removal first: a file can take the place of a folder.
    const out = files.filter((f) => there.has(f)).map((f) => `0 ${'0'.repeat(there.get(f).sha.length)}\t${f}`);
    for (const file of files) {
      const e = entryFor(file);
      if (e) out.push(`${e.mode} ${e.sha}\t${file}`);
    }
    if (out.length > 0) git(dir, ['update-index', '-z', '--index-info'], { env, input: `${out.join('\0')}\0` });
    return git(dir, ['write-tree'], { env }).stdout.trim();
  } finally {
    fs.rmSync(index, { force: true });
  }
}

const WHO = () => ({ GIT_AUTHOR_NAME: process.env.GIT_AUTHOR_NAME || 'ultimate-workflow', GIT_AUTHOR_EMAIL: process.env.GIT_AUTHOR_EMAIL || 'uw@localhost', GIT_COMMITTER_NAME: process.env.GIT_COMMITTER_NAME || 'ultimate-workflow', GIT_COMMITTER_EMAIL: process.env.GIT_COMMITTER_EMAIL || 'uw@localhost' });

/** The commits that hold the uncommitted work of these files, as objects only: no ref moves and no file changes. */
function saveCommit(dir, files, message) {
  const states = new Map(files.map((f) => [f, heldEdits.stateOf(dir, f)]));
  const head = headEntries(dir);
  const staged = indexEntries(dir);
  const commit = (tree, parent, text) => git(dir, ['commit-tree', tree, '-p', parent, '-m', text], { env: WHO() }).stdout.trim();
  let parent = git(dir, ['rev-parse', 'HEAD']).stdout.trim();
  const headTree = git(dir, ['rev-parse', 'HEAD^{tree}']).stdout.trim();
  const stagedTree = treeWith(dir, files, (f) => staged.get(f) || null);
  const folderTree = treeWith(dir, files, (f) => folderEntry(dir, f, staged.get(f) || head.get(f)));
  if (stagedTree !== headTree && stagedTree !== folderTree) parent = commit(stagedTree, parent, `${message} (what was staged)`);
  return { commit: commit(folderTree, parent, message), files, states };
}

/** The next number of a side branch of the feature: one more than the highest in any of these repositories. */
function nextBranch(dirs, feature) {
  const prefix = `uw/saved/${feature}-`;
  let highest = 0;
  for (const dir of dirs) {
    for (const name of git(dir, ['for-each-ref', '--format=%(refname:short)', 'refs/heads/uw/saved/']).stdout.split(/\r?\n/)) {
      const n = name.startsWith(prefix) ? name.slice(prefix.length) : '';
      if (/^[0-9]+$/.test(n)) highest = Math.max(highest, Number(n));
    }
  }
  return `${prefix}${highest + 1}`;
}

/** Create the branch, and only create it. '' when it was made, else what git said. */
function createBranch(dir, branch, commit) {
  const r = git(dir, ['update-ref', `refs/heads/${branch}`, commit, ''], { allowFail: true });
  return r.status === 0 ? '' : String(r.stderr || '').trim();
}

/**
 * Put the saved files back as HEAD has them. Throws before it touches anything when a file changed since it was saved.
 * A file that HEAD does not have is removed by itself, and only the folders it leaves empty go with it.
 */
function putBack(dir, { files, states }) {
  const moved = files.filter((f) => heldEdits.stateOf(dir, f) !== states.get(f));
  if (moved.length > 0) throw new Error(`these files changed while they were saved, so none was put back: ${moved.join(', ')}`);
  const { remove, restore } = plan(dir, files);
  const literal = (args, list) => {
    if (list.length > 0) git(dir, ['--literal-pathspecs', ...args, '--pathspec-from-file=-', '--pathspec-file-nul'], { input: list.join('\0') });
  };
  literal(['reset', '-q', 'HEAD'], files);
  for (const file of remove) {
    fs.unlinkSync(path.join(dir, file));
    for (let at = path.posix.dirname(file); at !== '.'; at = path.posix.dirname(at)) {
      try {
        fs.rmdirSync(path.join(dir, at));
      } catch {
        break;
      }
    }
  }
  literal(['checkout', '-q', 'HEAD'], restore);
}

module.exports = { unproven, inProgress, unsafe, saveCommit, nextBranch, createBranch, putBack };
