'use strict';

// The repositories of a plan. The session folder is the root, and the plan's paths are plain paths from it. The
// repository of a path is the nearest folder with `.git` at or above it, inside the root. A run folder
// (`<root>/.claude/worktrees/uw-<feature>`) mirrors the root: one worktree for each repository the cards use, at the
// same relative place, so a plan path means the same file in both.
//
// A repository is named by its folder from the root ('' for the root itself). Its own commands in the plan's header
// carry that folder: `test_command@api`, `setup@api`.

const fs = require('node:fs');
const path = require('node:path');

const fwd = (p) => String(p).replace(/\\/g, '/');
const GLOB = /[*?[{]/;

/** Whether `dir` is the top of a git repository or worktree. */
const isRepo = (dir) => fs.existsSync(path.join(dir, '.git'));

/** The folder of the repository that holds a plan path, from `root` ('' for the root), or null when none does. */
function folderOf(root, planPath) {
  const parts = fwd(planPath).trim().replace(/^\.\//, '').split('/').filter(Boolean);
  if (parts.includes('..') || path.isAbsolute(fwd(planPath).trim())) return null;
  const cut = parts.findIndex((s) => GLOB.test(s));
  const dirs = cut === -1 ? parts : parts.slice(0, cut);
  for (let n = dirs.length; n >= 0; n -= 1) {
    const rel = dirs.slice(0, n).join('/');
    if (isRepo(path.join(root, rel))) return rel;
  }
  return null;
}

/** The repositories the cards use, the root first: `{ folders, outside }`; `outside` names each path in no repository. */
function usedBy(root, cards) {
  const folders = [];
  const outside = [];
  for (const c of cards || []) {
    for (const p of c.paths || []) {
      const f = folderOf(root, p);
      if (f === null) outside.push(`${p} (card ${c.name})`);
      else if (!folders.includes(f)) folders.push(f);
    }
  }
  return { folders: folders.sort((a, b) => (a === '' ? -1 : b === '' ? 1 : a.split('/').length - b.split('/').length || a.localeCompare(b))), outside };
}

/** The repositories of a run in `cwd` as `{ name, dir }`: the folder itself when it is one, and each one the cards use. */
function placesIn(cwd, cards) {
  const { folders } = usedBy(cwd, cards);
  const all = isRepo(cwd) && !folders.includes('') ? ['', ...folders] : folders;
  return all.map((name) => ({ name, dir: name ? path.join(cwd, name) : cwd }));
}

/** The session folder of a run folder `<root>/.claude/worktrees/uw-<feature>`; any other folder is its own root. */
function rootOf(cwd) {
  const worktrees = path.dirname(cwd);
  const claude = path.dirname(worktrees);
  return /^uw-/.test(path.basename(cwd)) && path.basename(worktrees) === 'worktrees' && path.basename(claude) === '.claude' ? path.dirname(claude) : cwd;
}

/** The run folder of a feature in a root. */
const runFolderOf = (root, feature) => path.join(root, '.claude', 'worktrees', `uw-${feature}`);

/** A header key for one repository: `test_command` for the root, `test_command@api` for another. */
const keyFor = (key, folder) => (folder ? `${key}@${folder}` : key);

/** The names of a repository's files as the plan writes them: a path from the root. */
const namedIn = (folder, files) => files.map((f) => (folder ? `${folder}/${fwd(f)}` : fwd(f)));

/** `{ repo, path }` of a plan path among `folders`: the deepest folder it is in, '' when it is in none of the others. */
function splitName(name, folders) {
  const f = fwd(name);
  const repo = folders.filter((x) => x && f.startsWith(`${x}/`)).sort((a, b) => b.length - a.length)[0] || '';
  return { repo, path: repo ? f.slice(repo.length + 1) : f };
}

module.exports = { isRepo, folderOf, usedBy, placesIn, rootOf, runFolderOf, keyFor, namedIn, splitName };
