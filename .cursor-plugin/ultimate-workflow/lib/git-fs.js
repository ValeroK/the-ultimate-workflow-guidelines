'use strict';

// The few git and path helpers that several files of the plugin share. No other file of the plugin is required here.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

/**
 * Run git in `cwd`. It throws unless `allowFail`; the result is the spawnSync result, with its text as UTF-8.
 * `brief`: the error names the git command only, with the reason that git (or the spawn) gave.
 */
function git(cwd, args, { env = {}, input, allowFail = false, brief = false } = {}) {
  const r = spawnSync('git', args, { cwd, input, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, env: { ...process.env, ...env } });
  if (!allowFail && (r.error || r.status !== 0)) {
    throw new Error(brief ? `git ${args[0]} failed: ${String(r.stderr || (r.error && r.error.message) || '').trim()}` : `git ${args.join(' ')} failed${r.stderr ? `: ${r.stderr.trim()}` : ''}`);
  }
  return r;
}

/** A path with its links resolved; as given (made absolute) when it does not exist. */
const real = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
};

/** What the folder has at a path, without following a link; null when nothing is there (or a file stands in the way). */
const lstatOrNull = (full) => {
  try {
    return fs.lstatSync(full);
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return null;
    throw err;
  }
};

/** Remove the folders that a removed `file` (a path inside `dir`) leaves empty, up to the top of `dir`. */
function pruneEmpty(dir, file) {
  for (let at = path.posix.dirname(file); at !== '.'; at = path.posix.dirname(at)) {
    try {
      fs.rmdirSync(path.join(dir, at));
    } catch {
      break;
    }
  }
}

/** The author and committer of a commit the plugin makes itself, unless the environment names them. */
const who = () => ({ GIT_AUTHOR_NAME: process.env.GIT_AUTHOR_NAME || 'ultimate-workflow', GIT_AUTHOR_EMAIL: process.env.GIT_AUTHOR_EMAIL || 'uw@localhost', GIT_COMMITTER_NAME: process.env.GIT_COMMITTER_NAME || 'ultimate-workflow', GIT_COMMITTER_EMAIL: process.env.GIT_COMMITTER_EMAIL || 'uw@localhost' });

/** A document that is the text of an agent, a command or a skill: a change of it is work that a review has to read. */
const isInstruction = (file) => /(^|\/)((agents|commands|skills|\.claude|\.cursor|\.github)\/|SKILL\.md$)/i.test(file);

/**
 * The parent of commit `rev` when that commit adds no work to review or test: it changes only plans, or it is a lesson
 * commit (its `Lesson-of:` trailer, and only documents that are no instructions) or the revert of one. '' for every
 * other commit.
 */
function noWorkParent(dir, rev) {
  const r = git(dir, ['log', '-1', '--format=%P%x00%(trailers:key=Lesson-of)%x00%b', rev], { allowFail: true });
  const [parent, lesson = '', body = ''] = String(r.stdout || '').split('\0');
  if (r.status !== 0 || !parent || parent.includes(' ')) return '';
  const files = git(dir, ['diff-tree', '--no-commit-id', '--name-only', '-r', '-z', rev]).stdout.split('\0').filter(Boolean);
  const plansOnly = files.every((f) => /(^|\/)PLAN-[^/]*\.md$/.test(f));
  if (plansOnly) return parent;
  if (!files.every((f) => /\.md$/i.test(f) && !isInstruction(f))) return '';
  const [, reverted] = /^This reverts commit ([0-9a-f]{40,64})\b/m.exec(body) || [];
  return lesson.trim() || (reverted && noWorkParent(dir, reverted)) ? parent : '';
}

/** The checkouts in the text of `git worktree list --porcelain`: `[{ path, bare }]`, the main one first. */
const worktreesOf = (text) => String(text || '').split(/\r?\n\r?\n/).map((block) => block.split(/\r?\n/)).filter((l) => l[0].startsWith('worktree ')).map((l) => ({ path: l[0].slice('worktree '.length), bare: l.includes('bare') }));

module.exports = { git, real, who, worktreesOf, lstatOrNull, pruneEmpty, noWorkParent, isInstruction };
