'use strict';

// Uncommitted files the unattended run must not commit. `.ultimate-workflow/held-edits.json`
// of each repository: `{ "files": { "<file>": { "why": "fix"|"before", "state": "<content>" } } }`.
//   fix     edits of a fix that the run could not commit. They stay in the tree, and the run names them.
//   before  a file that was uncommitted before a fix agent started: not the fix's, so its commit leaves it out.
// An entry lasts as long as git shows the file as uncommitted: once someone commits or discards it, it is gone. No file
// is ever reverted or deleted because of this record.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { git } = require('./git-fs.js');

const RECORD = path.join('.ultimate-workflow', 'held-edits.json');

/** The content of a file as it compares: its bytes and mode, a link's target, or `gone`. */
function stateOf(dir, file) {
  const full = path.join(dir, file);
  try {
    const entry = fs.lstatSync(full);
    if (entry.isSymbolicLink()) return `link:${fs.readlinkSync(full)}`;
    if (!entry.isFile()) return 'other';
    return `file:${entry.mode & 0o111 ? 'x' : ''}:${crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex')}`;
  } catch (err) {
    return err.code === 'ENOENT' || err.code === 'ENOTDIR' ? 'gone' : 'unreadable';
  }
}

/** Every file git shows as uncommitted, or null when git cannot say. */
function uncommittedFiles(dir) {
  const r = git(dir, ['status', '--porcelain', '-z', '--no-renames', '--untracked-files=all'], { allowFail: true });
  return r.status === 0 ? new Set(r.stdout.split('\0').filter(Boolean).map((l) => l.slice(3))) : null;
}

function write(dir, files) {
  const at = path.join(dir, RECORD);
  if (files.size === 0) return fs.rmSync(at, { force: true });
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.writeFileSync(at, `${JSON.stringify({ files: Object.fromEntries(files) }, null, 1)}\n`);
}

/** The entries of one repository that still count. A record that is there and cannot be read stops the command. */
function read(dir) {
  let text;
  try {
    text = fs.readFileSync(path.join(dir, RECORD), 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return new Map();
    throw err;
  }
  let saved;
  try {
    saved = new Map(Object.entries(JSON.parse(text).files));
  } catch {
    throw new Error(`${path.join(dir, RECORD)} cannot be read. It names uncommitted files the run must not commit: commit or discard them, then delete this file`);
  }
  const open = uncommittedFiles(dir);
  if (!open) return saved;
  const kept = new Map([...saved].filter(([file]) => open.has(file)));
  if (kept.size !== saved.size) write(dir, kept);
  return kept;
}

/** Record these uncommitted files. An entry of a fix never becomes a `before` one. */
function hold(dir, files, why = 'fix') {
  const entries = read(dir);
  const open = uncommittedFiles(dir);
  for (const file of files) {
    if (open && !open.has(file)) continue;
    const was = entries.get(file);
    entries.set(file, { why: was && was.why === 'fix' ? 'fix' : why, state: stateOf(dir, file) });
  }
  write(dir, entries);
}

/** Take back entries of `before`: files that a fix-before recorded and no fix needed. An entry of a fix stays. */
function release(dir, files) {
  const entries = read(dir);
  for (const file of files) if (entries.has(file) && entries.get(file).why === 'before') entries.delete(file);
  write(dir, entries);
}

/** The uncommitted edits of fixes in one repository. */
const fixEdits = (dir) => [...read(dir)].filter(([, e]) => e.why === 'fix').map(([file]) => file).sort();

module.exports = { RECORD, stateOf, read, hold, release, fixEdits };
