#!/usr/bin/env node
'use strict';

// Sanitize a recorded host payload for use as a test fixture.
//
//   node evals/host/sanitize.js --repo <fixture repo dir> [--scratch <dir>] <in> <out>
//
// Replaces, in this order: the fixture repo path with <REPO>; its encoded form (as in
// ~/.claude/projects/<key>) with <REPO-KEY>; the scratch directory with <SCRATCH>; the home
// directory with <HOME>; every session id that appears in a "session_id" or "sessionId" field with <SESSION>.
// Everything else is kept byte for byte.

const fs = require('node:fs');
const os = require('node:os');

function sanitize(text, { repo, scratch, home = os.homedir() }) {
  const sessions = new Set();
  for (const m of text.matchAll(/"(?:session_id|sessionId)"\s*:\s*"([0-9a-f-]{36})"/g)) sessions.add(m[1]);
  const pairs = [];
  if (repo) {
    pairs.push([repo, '<REPO>']);
    pairs.push([repo.replace(/[^A-Za-z0-9]/g, '-'), '<REPO-KEY>']);
  }
  if (scratch) pairs.push([scratch, '<SCRATCH>']);
  if (home) pairs.push([home, '<HOME>']);
  for (const s of sessions) pairs.push([s, '<SESSION>']);
  let out = text;
  for (const [from, to] of pairs) out = out.split(from).join(to);
  return out;
}

if (require.main === module) {
  const a = process.argv.slice(2);
  const opt = {};
  const files = [];
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] === '--repo') opt.repo = a[++i];
    else if (a[i] === '--scratch') opt.scratch = a[++i];
    else files.push(a[i]);
  }
  const [inp, out] = files;
  fs.writeFileSync(out, sanitize(fs.readFileSync(inp, 'utf8'), opt));
}

module.exports = { sanitize };
