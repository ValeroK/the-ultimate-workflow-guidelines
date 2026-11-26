'use strict';

// Folder links that leave a run folder for another checkout of the same repository (PLAN-run-faults.md, card 7). A new
// worktree has no ignored files, and in a real run an agent linked the dependency folder of the live checkout into it:
// whatever is written or installed through such a link changes that checkout. A package store outside every checkout is
// not one, and neither is a link that stays in the run folder.
//
// What is read: every link of the folder, ignored ones included, whose path has at most MAX_DEPTH names. That reaches
// `packages/web/node_modules/@scope/pkg` and `.venv/lib/python3.x/site-packages/pkg`. A link is never followed by the
// walk. In a package folder (node_modules, site-packages) only its entries and those of its `@scope` folders are read,
// never the inside of a package, so the size of the installed tree does not set the cost. `.git` and another checkout
// that lies inside the folder are not read. A folder that cannot be listed is passed over.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const MAX_DEPTH = 7;
const PACKAGE_FOLDERS = new Set(['node_modules', 'site-packages']);

const real = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
};
const samePath = (a, b) => path.relative(a, b) === '';
const holds = (folder, p) => {
  const rel = path.relative(folder, p);
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};

/** Every checkout of the repository of `dir`, as real paths. The folder of a bare repository is not a checkout. */
function checkoutsOf(dir) {
  const r = spawnSync('git', ['worktree', 'list', '--porcelain'], { cwd: dir, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git could not list the checkouts of ${dir}: ${(r.stderr || '').trim()}`);
  return r.stdout.split(/\r?\n\r?\n/).map((block) => block.split(/\r?\n/)).filter((lines) => lines[0].startsWith('worktree ') && !lines.includes('bare')).map((lines) => real(lines[0].slice('worktree '.length)));
}

/** The checkout a path lies in: the innermost one, because one checkout can lie inside another. */
const ownerOf = (checkouts, p) => checkouts.filter((c) => holds(c, p)).sort((a, b) => b.length - a.length)[0];

/**
 * The other checkout a folder link goes into, as `{ target, checkout }`, or null. Both places count: the one the link
 * names (that checkout can hold a link of its own there) and the one it ends at. A link to a file, to nothing or in a
 * circle is no folder link.
 */
function leavesFor(link, root, checkouts) {
  let end;
  let named;
  try {
    if (!fs.statSync(link).isDirectory()) return null;
    end = fs.realpathSync(link);
    named = path.resolve(path.dirname(link), fs.readlinkSync(link));
  } catch {
    return null;
  }
  for (const target of [path.join(real(path.dirname(named)), path.basename(named)), end]) {
    const checkout = ownerOf(checkouts, target);
    if (checkout && !samePath(checkout, root)) return { target, checkout };
  }
  return null;
}

/** `[{ link, target, checkout }]` of one run folder; `link` is its path from that folder, with forward slashes. */
function linksOut(folder) {
  const root = real(folder);
  const checkouts = checkoutsOf(root);
  const found = [];
  // `kind`: a plain folder, the list of a package folder, or an @scope folder in one.
  const queue = [{ dir: root, names: [], kind: 'plain' }];
  for (let i = 0; i < queue.length; i += 1) {
    const { dir, names, kind } = queue[i];
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name === '.git') continue;
      const full = path.join(dir, entry.name);
      const at = [...names, entry.name];
      if (entry.isSymbolicLink()) {
        const out = leavesFor(full, root, checkouts);
        if (out) found.push({ link: at.join('/'), ...out });
        continue;
      }
      if (!entry.isDirectory() || at.length >= MAX_DEPTH || checkouts.some((c) => samePath(c, full))) continue;
      let next = null;
      if (kind === 'plain') next = PACKAGE_FOLDERS.has(entry.name) ? 'packages' : 'plain';
      else if (kind === 'packages' && entry.name.startsWith('@')) next = 'scope';
      if (next) queue.push({ dir: full, names: at, kind: next });
    }
  }
  return found.sort((a, b) => a.link.localeCompare(b.link));
}

module.exports = { MAX_DEPTH, linksOut };
