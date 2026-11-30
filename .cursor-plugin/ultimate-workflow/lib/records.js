'use strict';

// The records that code owns in a run: the old failures (rule 9) and the old failure of the check command (rule 33).
// Run-start saves each as a git blob and keeps the blob ids in run.json. A command that reads them first compares them with
// the blobs; an agent's edit is undone, and a note for the report is kept.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const NAMES = ['baseline.json', 'check-baseline.json'];
const folder = (dir) => path.join(dir, '.ultimate-workflow');

const git = (dir, args, raw = false) => spawnSync('git', args, { cwd: dir, encoding: raw ? null : 'utf8', maxBuffer: 64 * 1024 * 1024 });

const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

/** The blob id of each record that the folder has now (`null` for one it has not). */
function save(dir) {
  const out = {};
  for (const name of NAMES) {
    const file = path.join(folder(dir), name);
    const r = fs.existsSync(file) ? git(dir, ['hash-object', '-w', '--no-filters', '--', file]) : null;
    out[name] = r && r.status === 0 ? r.stdout.trim() : null;
  }
  return out;
}

/** The records of the main folder and of each other repository, for run.json. */
function saveAll(main, others) {
  return { '': save(main), ...Object.fromEntries(others.map((o) => [o.name, save(o.dir)])) };
}

const noteFile = (main, feature) => path.join(main, '.ultimate-workflow', 'run', feature, 'records-restored.json');

/** What a restore left for the report: `[{ card, file }]`. */
const notesOf = (main, feature) => {
  const list = readJson(noteFile(main, feature));
  return Array.isArray(list) ? list : [];
};

/** The card that is running now, or '' when it cannot be told. */
function runningCard(main, plan) {
  try {
    const running = require('../experts/cards.js').parseCards(fs.readFileSync(path.resolve(main, plan), 'utf8')).filter((c) => /^running\b/.test(c.status || ''));
    return running.length === 1 ? running[0].name : '';
  } catch {
    return '';
  }
}

/**
 * Compare the records of the run that `cwd` belongs to with their blobs; restore each one that differs. Returns the list of
 * `{ card, file }` restored (also kept for the report). Nothing happens outside a run or in a run with no saved blobs.
 */
function guard(cwd, { card = '' } = {}) {
  const mark = readJson(path.join(cwd, '.ultimate-workflow', 'run', 'active.json'));
  if (!mark || typeof mark.feature !== 'string') return [];
  const main = mark.main ? path.resolve(mark.main) : cwd;
  const run = readJson(path.join(main, '.ultimate-workflow', 'run', mark.feature, 'run.json'));
  if (!run || !run.records || typeof run.records !== 'object') return [];
  const restored = [];
  for (const [repo, ids] of Object.entries(run.records)) {
    const dir = repo === '' ? main : (run.repos && run.repos[repo] && run.repos[repo].dir) || '';
    if (!dir || !ids) continue;
    for (const name of NAMES) {
      const id = ids[name] || null;
      const file = path.join(folder(dir), name);
      const exists = fs.existsSync(file);
      if (!id) {
        if (exists) {
          fs.rmSync(file, { force: true });
          restored.push({ card, file: repo ? `${repo}/${name}` : name });
        }
        continue;
      }
      const now = exists ? git(dir, ['hash-object', '--no-filters', '--', file]) : null;
      if (now && now.status === 0 && now.stdout.trim() === id) continue;
      const blob = git(dir, ['cat-file', 'blob', id], true);
      if (blob.status !== 0) continue;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, blob.stdout);
      restored.push({ card, file: repo ? `${repo}/${name}` : name });
    }
  }
  if (restored.length > 0) {
    const named = restored.map((r) => ({ ...r, card: r.card || runningCard(main, run.plan || '') }));
    const earlier = notesOf(main, mark.feature);
    fs.writeFileSync(noteFile(main, mark.feature), `${JSON.stringify([...earlier, ...named], null, 1)}\n`);
    return named;
  }
  return restored;
}

/** The report lines of the restores. */
const noteLines = (main, feature, say) => notesOf(main, feature).map((n) => `- ${n.card ? `card ${say(n.card)}: ` : ''}an agent changed the record of old failures (${say(n.file)}); code restored it`);

module.exports = { NAMES, save, saveAll, guard, notesOf, noteLines };
