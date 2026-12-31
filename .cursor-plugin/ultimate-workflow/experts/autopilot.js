'use strict';

// The autopilot run: everything a card of the unattended run (a Full plan, or a Light plan with cards, of `/ultimate-workflow:feature`) needs
// that has to touch files or git, as one command each, so a workflow agent runs one command and no ad-hoc git. A
// workflow script cannot read a file or run a command; what these print (one JSON line, always with a boolean `ok`,
// because the agents that run them do not see exit codes) is what the script gets back.
//
// Commands, run as `experts.js <command> [--option value]`; `cli` below names the options of each:
//   before the run   run-worktree, run-start, ensure-ignored, run-branch
//   a card           pack, handoff, test-snapshot, loop-step, loop-note, decisions, card-commit, card-close, answer-read, card-status, journal add|compact
//   held work        park, unpark, drop-card, commit-plan
//   fixes            fix-before, fix-after, fix-step, fix-clear, fix-hold, fix-aside, run-paths, full-record
//   after the run    run-state, harvest-branch, run-report, run-finish
//
// Where things live: .ultimate-workflow/run/<feature>/journal.md and
// .ultimate-workflow/run/<feature>/cards/<card>/{context.md,handoff.md,parked.md}.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const cardsLib = require('./cards.js');
const memoryLib = require('../lib/memory.js');
const packLib = require('../lib/pack.js');
const runRules = require('../lib/run-rules.js');
const heldLib = require('../lib/held-edits.js');
const { git, worktreesOf, lstatOrNull, pruneEmpty, noWorkParent, isInstruction } = require('../lib/git-fs.js');
const { activeFile, featureDir, folderFields, folderRefusal } = require('../lib/run-folder.js');
const { blocking } = require('../lib/blocking.js');
const runRecords = require('../lib/run-records.js');
const reposLib = require('../lib/repos.js');
const { namedIn } = reposLib;

const FEATURE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const JOURNAL_CARD_LINES = 15;
const JOURNAL_MAX_LINES = 200;
// What is never part of a card's work: the plugin's own folder and the plans the gates rewrite.
const EXCLUDES = [':(exclude).ultimate-workflow', ':(exclude,glob)**/PLAN-*.md', ':(exclude)PLAN-*.md'];

const fwd = (p) => String(p).replace(/\\/g, '/');
// A command that a user is told to run names this plugin's own file: the project that is built has no such file.
const SELF = `node "${fwd(path.join(__dirname, 'experts.js'))}"`;

function checkFeature(feature) {
  if (!FEATURE.test(String(feature || ''))) throw new Error(`--feature "${feature || ''}" must be letters, digits, dot, dash or underscore (it names a branch and a folder)`);
  return feature;
}

/** The card of the plan text by its name; a command that names no card of the plan stops. */
function cardOf(planText, name, plan) {
  const card = cardsLib.findCard(planText, name);
  if (!card) throw new Error(`no card "${name}" in ${plan}`);
  return card;
}

function runDir(cwd, feature) {
  return featureDir(cwd, checkFeature(feature));
}

function cardDir(cwd, feature, card) {
  if (!cardsLib.NAME.test(String(card || ''))) throw new Error(`--card "${card || ''}" is not a card name`);
  return path.join(runDir(cwd, feature), 'cards', card);
}

const rel = (cwd, p) => fwd(path.relative(cwd, p));

const headOf = (dir, opts) => git(dir, ['rev-parse', 'HEAD'], opts).stdout.trim();
const branchName = (dir, opts) => git(dir, ['rev-parse', '--abbrev-ref', 'HEAD'], opts).stdout.trim();

/** The content of a JSON file, or null when it is missing or cannot be read. */
const jsonFile = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

/** The run record `run.json` of a feature, or null when it is missing or cannot be read. */
const runRecord = (cwd, feature) => jsonFile(path.join(runDir(cwd, feature), 'run.json'));

/** Write a JSON file whole (lib/run-records.js: a temporary file renamed into place). `pretty`: the indent of JSON.stringify. */
const writeJson = (file, value, pretty) => runRecords.write(file, value, pretty);

const lines = (text) => String(text || '').split(/\r?\n/);
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;

/** Every heading of a markdown text with its level and line range (1-based, inclusive). */
function sections(text) {
  const all = lines(text);
  const heads = [];
  let fence = false;
  all.forEach((l, i) => {
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    if (fence) return;
    const m = HEADING.exec(l);
    if (m) heads.push({ level: m[1].length, title: m[2], start: i + 1 });
  });
  for (let i = 0; i < heads.length; i++) {
    let end = all.length;
    for (let j = i + 1; j < heads.length; j++) {
      if (heads[j].level <= heads[i].level) {
        end = heads[j].start - 1;
        break;
      }
    }
    heads[i].end = end;
  }
  return heads;
}

// The plan sections every card needs, whatever card it is.
const SHARED = /^(goal|goals|decisions?|constraints?|contracts?|interfaces?|expert input|known failures|non-goals|out of scope)\b/i;

const nameRe = (name) => new RegExp(`^(?:card\\s+)?${String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9])`, 'i');

/**
 * The heading of the test plan: "Tests", "Test", "Test plan" or "Test cases", alone, or with a note after a mark
 * ("Tests (confirmed)", "Tests: draft") or after by, for, per, of ("Tests by card"). "Test data" and "Test strategy"
 * are other sections. lib/plan-state.js uses this same rule, so the run and `plan-state` cannot disagree.
 */
const TESTS_TITLE = /^(tests?|test plan|test cases)(\s*[(:\-\u2013\u2014].*|\s+(by|for|per|of)\b.*)?$/i;

/**
 * The card's section of the test plan: under the plan's Tests heading, the subheading that names
 * the card ("### 2: parser", "### Card 2"). A plan with one card and no subheadings: the Tests
 * section itself. Null when there is none, which fails the preflight.
 */
function testSection(planText, card, cardCount) {
  const heads = sections(planText);
  const tests = heads.find((h) => TESTS_TITLE.test(h.title));
  if (!tests) return null;
  const sub = heads.find((h) => h.start > tests.start && h.start <= tests.end && h.level > tests.level && nameRe(card).test(h.title));
  if (sub) return sub;
  if (cardCount <= 1) return tests;
  return null;
}

const DOC_EXT = /\.(md|mdx|markdown|txt|rst|adoc)$/i;

/**
 * The documents a plan cites, as paths from the folder: the run's own files (the report the Run status block names, a
 * journal) and plan files are not documents the user cited (a report missing on a fresh checkout parked the next card).
 */
function citedDocs(planText) {
  return [...new Set(require('./experts.js').planPaths(planText).map((p) => fwd(p).replace(/^\.\//, '')).filter((p) => DOC_EXT.test(p) && !/(^|\/)PLAN-[^/]*\.md$/.test(p) && !/^\.ultimate-workflow\//.test(p)))];
}

/**
 * The cited documents with a folder that do not exist and that no card's paths cover (so no card writes them). The run
 * only notes them. `present` names them before the user sees the plan, so the plan's own
 * repair fixes them then and not after the confirmation (a real plan cited `commands/feature.md` for
 * `.cursor-plugin/ultimate-workflow/commands/feature.md`, and its goals had to be confirmed again).
 */
function unresolvedCitations(cwd, planText) {
  const cards = cardsLib.parseCards(planText);
  const globRe = require('./experts.js').globToRegExp;
  return citedDocs(planText).filter((doc) => doc.includes('/') && !fs.existsSync(path.join(cwd, doc)) && !cards.some((c) => c.paths.length > 0 && cardsLib.covers(c.paths, doc, globRe)));
}

/** First heading, or first non-empty line, of a file: the one-line summary a pack shows. */
function summaryOf(file) {
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
  const all = lines(text.replace(/^﻿/, '').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, ''));
  const h = all.find((l) => HEADING.test(l));
  const first = h || all.find((l) => l.trim() !== '') || '';
  return first.replace(/^#+\s*/, '').trim().slice(0, 100);
}

/**
 * The topical memory files a card reads, chosen here and not by a model: the headers of
 * <memoryRoot>/memory/*.md decide (lib/memory.js), a file without one falls back to its memory.md
 * cue. Returns [{ path, how }] (and matches for a path match) with path from the project root.
 */
function matchingTopicals(cwd, card, memoryRoot = '') {
  const base = path.join(cwd, memoryRoot);
  const read = (f) => fs.readFileSync(path.join(base, f), 'utf8');
  const dir = path.join(base, 'memory');
  const topicals = {};
  if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.md'))) topicals[`memory/${f}`] = read(`memory/${f}`);
  const memoryMd = fs.existsSync(path.join(base, 'memory.md')) ? read('memory.md') : '';
  return memoryLib.matchTopicals(memoryMd, topicals, card, memoryRoot).map(({ file, ...m }) => ({ path: fwd(path.join(memoryRoot, file)), ...m }));
}

/** The names the run gives the cards it adds itself: the review's fix-up cards, the findings card, the card for a failing full run. */
const RUN_ADDED = /^(fixup|findings|full-suite)(-|$)/i;

/**
 * The context pack for one card: the paths its agents read, each with a one-line summary, written
 * to cards/<card>/context.md. Preflight in the same step: no test-plan section for the card fails
 * with a reason the run turns into a park. A cited document that does not exist (and that no card
 * is to create) is a warning.
 */
function pack(cwd, { plan, card: name, feature, resume = false, adhoc = false, dry = false }) {
  if (!plan) throw new Error('pack needs --plan');
  const planFile = path.resolve(cwd, plan);
  const planText = fs.readFileSync(planFile, 'utf8');
  const all = cardsLib.parseCards(planText);
  const card = cardOf(planText, name, plan);
  const dir = cardDir(cwd, feature, card.name);
  const planRel = rel(cwd, planFile);
  const problems = [];
  const packWarnings = [];

  const heads = sections(planText);
  const entries = [];
  const planLines = lines(planText);
  const ofRange = (h) => planLines.slice(h.start - 1, h.end).join('\n');
  const at = (f) => path.join(cwd, f);
  const sizeOfFile = (f) => (fs.existsSync(at(f)) ? fs.readFileSync(at(f), 'utf8').length : 0);
  const add = (p, why, { optional = false, role = 'required', chars = sizeOfFile(p), how, matches, part } = {}) => entries.push({ path: p, why, optional, role, chars, how, matches, ...(part ? { part } : {}) });
  const addRange = (h, why) => add(`${planRel} lines ${h.start}-${h.end}`, why, { chars: ofRange(h).length });
  for (const h of heads.filter((x) => x.level === 2 && SHARED.test(x.title))) addRange(h, `## ${h.title}`);
  const own = heads.find((h) => /^card\s/i.test(h.title) && nameRe(card.name).test(h.title));
  const cardsHead = heads.find((h) => /^cards$/i.test(h.title));
  // A card section under ## Cards is already inside that range: listed once, so counted once.
  if (own && !(cardsHead && own.start >= cardsHead.start && own.end <= cardsHead.end)) addRange(own, `this card's section: ${own.title}`);
  if (cardsHead) addRange(cardsHead, `## Cards: this card is "${card.name}: ${card.title}"`);
  // A card the run adds itself (the findings card, the review's fix-up card) has no test-plan
  // section: its work is the carried items, and the tests are written for them.
  // A resume builds the pack of every card with no --adhoc: a fix-up card must not be parked again for "no test-plan section".
  const section = adhoc ? null : testSection(planText, card.name, all.length);
  const runAdded = adhoc || (!section && RUN_ADDED.test(card.name) && (card.carried || []).length > 0);
  const t = runAdded ? null : section;
  if (runAdded) add('(in this pack)', 'this card was added by the run and has no test-plan section: write a test for each carried item that can have one', { chars: 0 });
  else if (!t) problems.push(`no test-plan section for card ${card.name} (a heading under the plan's Tests section that names it)`);
  else addRange(t, `this card's tests: ${t.title}`);

  // Documents the plan cites. One that a card's paths cover is to be written by the run, not read.
  const expertsLib = require('./experts.js');
  const cited = citedDocs(planText);
  const globRe = expertsLib.globToRegExp;
  const namedByText = [own, t].filter(Boolean).map(ofRange).join('\n');
  // Where the plan says to read in a document: the first parenthesis with a number after its name, e.g. `CHANGELOG.md` (~1765-1785).
  const hintOf = (doc) => {
    const re = new RegExp(`${doc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\`?\\s*\\(([^)]*\\d[^)]*)\\)`);
    const m = planLines.map((l) => re.exec(l)).find(Boolean);
    return m ? m[1].trim() : '';
  };
  for (const doc of [...new Set(cited)]) {
    const byCard = all.some((c) => c.paths.length > 0 && cardsLib.covers(c.paths, doc, globRe));
    if (fs.existsSync(at(doc))) {
      const role = packLib.citedRole(doc, { namedByText, namedByPaths: cardsLib.covers(card.paths, doc, globRe) });
      // A large file is not pasted: the line hint of the plan says where to read, and the agent reads that part.
      add(doc, `${summaryOf(at(doc)) || 'cited by the plan'}${hintOf(doc) ? ` (the plan points at ${hintOf(doc)}: read that part)` : ''}`, { role });
    }
    // A missing document is a note and parks no card.
    else if (!byCard) packWarnings.push(`the plan cites ${doc}, which does not exist`);
  }
  for (const f of ['AGENTS.md', 'CLAUDE.md']) if (fs.existsSync(path.join(cwd, f))) add(f, 'project rules and Gotchas', { role: 'conditional' });
  for (const { path: topical, how, matches = 0 } of matchingTopicals(cwd, card, memoryLib.rootOfPlan(planText))) {
    add(topical, summaryOf(path.join(cwd, topical)) || 'project memory', { role: 'topical', how, matches });
  }
  for (const dep of card.depends || []) {
    if (!all.some((c) => c.name.toLowerCase() === dep.toLowerCase())) problems.push(`card ${card.name} depends on ${dep}, which is not a card of the plan`);
    add(rel(cwd, path.join(cardDir(cwd, feature, dep), 'handoff.md')), `what card ${dep} left for this one`, { optional: true });
  }
  add(rel(cwd, path.join(runDir(cwd, feature), 'journal.md')), 'lessons from the earlier cards of this run', { optional: true });
  if (card.carried.length) add('(in this pack)', `carried to this card: ${card.carried.join('; ')}`, { chars: 0 });
  if (resume) {
    const parked = path.join(dir, 'parked.md');
    let refused = '';
    if (card.parked) {
      try {
        // The run folder is not committed, so on another checkout (or after it was cleaned) the diagnosis comes back from
        // the parked commit's message, which holds the same text. Only the branch the plan records is read.
        const home = homeOf(cwd, planText).dir;
        writeParkedMd(cwd, card, feature, heldBranch(home, card, feature), home);
      } catch (err) {
        if (!err.result) throw err;
        refused = err.message;
      }
    }
    if (refused) problems.push(refused);
    else if (fs.existsSync(parked)) add(rel(cwd, parked), HANDLED_STOP.test(fs.readFileSync(parked, 'utf8')) ? 'why this card was parked: it needed a person, and the user handled it, so it is not the diagnosis to start from' : 'why this card was parked: the diagnosis to start from');
    else problems.push(`--resume, but card ${card.name} has no parked.md, and the plan records no parked branch to read it from`);
  }

  const intro = 'Read these before you write anything. Paths are relative to the project root; "lines a-b" is the part of the file that matters. An entry marked "if present" may not exist yet: skip it then.';
  const built = packLib.assemble({ title: `# Context pack: card ${card.name} (${card.title})`, intro, entries, mayChange: card.paths.join(', ') || '(none listed)', warnings: packWarnings });
  const file = path.join(dir, 'context.md');
  // A dry pack (the plan-time check) measures and writes nothing.
  if (!dry) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, built.body);
  }
  const contextFile = rel(cwd, file);
  if (problems.length > 0) return { ok: false, card: card.name, reason: `missing input: ${problems.join('; ')}`, contextFile };
  return { ok: true, card: card.name, contextFile, entries: entries.length, tokens: built.tokens, warnings: built.warnings };
}

/**
 * What a committed card left for the cards after it, from git and never from the agent's report:
 * the files it changed, the names it exports that are new, and the claimed test files that are not
 * in the diff at all (an agent once reported tests it never wrote).
 */
function handoff(cwd, { card, feature, range, claimed = [], others = [] }) {
  // A run folder that is no repository has no range of its own: its repositories have theirs, in `others`.
  const mainRepo = reposLib.isRepo(cwd);
  if (mainRepo && !/^[^\s.][^\s]*\.\.[^\s]+$/.test(String(range || ''))) throw new Error('handoff needs --range A..B');
  const expertsLib = require('./experts.js');
  const status = mainRepo ? git(cwd, ['diff', '--name-status', '--no-renames', range, '--', '.', ...EXCLUDES]).stdout.split(/\r?\n/).filter(Boolean) : [];
  const files = status.map((l) => {
    const [s, ...p] = l.split('\t');
    return { status: s, file: fwd(p.join('\t')) };
  });
  const diff = mainRepo ? git(cwd, ['diff', '--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/', range, '--', '.', ...EXCLUDES]).stdout : '';
  const added = {};
  for (const [file, patch] of expertsLib.splitByFile(diff)) {
    const plus = patch.split(/\r?\n/).filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1)).join('\n');
    const names = expertsLib.exportedNames(plus);
    if (names.length) added[file] = names;
  }
  for (const o of others) {
    for (const l of git(o.dir, ['diff', '--name-status', '--no-renames', o.range, '--', '.', ...EXCLUDES]).stdout.split(/\r?\n/).filter(Boolean)) {
      const [s, ...p] = l.split('\t');
      files.push({ status: s, file: namedIn(o.repo, [p.join('\t')])[0] });
    }
  }
  const inDiff = new Set(files.map((f) => f.file));
  // An agent reports paths either way; an absolute one inside the run folder is the same file (the
  // 1-card end-to-end run reported its own test file as missing for this).
  const asRel = (c) => (path.isAbsolute(c) ? fwd(path.relative(cwd, c)) : fwd(c)).replace(/^\.\//, '');
  // The run's own records are not work files.
  const missingClaims = claimed.map(asRel).filter((c) => c && !inDiff.has(c) && !/^\.ultimate-workflow\//.test(c));
  const kind = { A: 'added', M: 'changed', D: 'deleted' };
  // The choices the card made that the plan does not state (minor ones; a major one never commits).
  const decisionsFile = path.join(cardDir(cwd, feature, card), 'decisions.md');
  const decided = fs.existsSync(decisionsFile) ? lines(fs.readFileSync(decisionsFile, 'utf8')) : [];
  const minorLines = decided.slice(decided.findIndex((l) => /^## Minor/.test(l)) + 1).filter((l) => /^- /.test(l) && l !== '- none');
  const text = [
    `# Handoff: card ${card} (${[range, ...others.map((o) => `${o.repo} ${o.range}`)].filter(Boolean).join(', ')})`,
    '',
    ...files.slice(0, 40).map((f) => `- ${kind[f.status[0]] || f.status} ${f.file}${added[f.file] ? `: exports ${added[f.file].slice(0, 8).join(', ')}` : ''}`),
    ...(files.length > 40 ? [`- ...and ${files.length - 40} more files`] : []),
    ...(missingClaims.length ? ['', `Claimed by the build but not in the diff: ${missingClaims.join(', ')}`] : []),
    ...(minorLines.length ? ['', 'Choices not in the plan (minor):', ...minorLines] : []),
    '',
  ].join('\n');
  const dir = cardDir(cwd, feature, card);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'handoff.md');
  fs.writeFileSync(file, text);
  return { ok: true, card, handoff: rel(cwd, file), files: files.length, missingClaims };
}

/** The names a git command lists with -z, each exactly as it is. */
const namesOf = (cwd, args, opts) => git(cwd, args, opts).stdout.split('\0').filter(Boolean);

/**
 * The card's work as a file list: tracked files changed since HEAD and untracked files, never the
 * plugin's folder or a plan. Staged by name, because `git add -A` with an exclude pathspec for an
 * ignored folder is an error, and without one it would sweep in a folder a project forgot to ignore.
 */
function workFiles(cwd) {
  // With -z every name comes as it is; --no-renames lists both names of a staged rename, so the deletion is never lost.
  const changed = namesOf(cwd, ['diff', '--name-only', '--no-renames', '-z', 'HEAD', '--', '.', ...EXCLUDES]);
  const untracked = namesOf(cwd, ['ls-files', '-z', '--others', '--exclude-standard', '--', '.', ...EXCLUDES]);
  return { changed, untracked, all: [...new Set([...changed, ...untracked])] };
}

/** The repositories of the run in its folder other than the folder's own (lib/repos.js), each `{ name, dir }`. */
const otherRepos = (cwd, planText) => placesOf(cwd, planText).filter((r) => r.name);

/** The uncommitted files of each other repository of the run that has some. */
function otherWork(cwd, planText) {
  const out = [];
  for (const r of otherRepos(cwd, planText)) {
    const w = workFiles(r.dir);
    if (w.all.length > 0) out.push({ ...r, ...w });
  }
  return out;
}

/** The files that differ between a parked commit and its parent. */
const parkedNames = (dir, ref, more = []) => namesOf(dir, ['diff', '--name-only', '--no-renames', '-z', ...more, `${ref}^`, ref, '--', '.', ...EXCLUDES]);

/** The patch of a parked commit, as bytes: read as text, a byte that is no UTF-8 would come back changed. */
function parkedPatch(dir, ref) {
  const r = spawnSync('git', ['diff', '--binary', `${ref}^`, ref, '--', '.', ...EXCLUDES], { cwd: dir, maxBuffer: 256 * 1024 * 1024 });
  if (r.error || r.status !== 0) throw new Error(`git diff ${ref} failed: ${String(r.stderr || (r.error && r.error.message) || '').trim()}`);
  return r.stdout;
}

/** A command that stops for a reason with a name: `result` goes into the answer beside the reason. */
const refusal = (reason, result = {}) => Object.assign(new Error(reason), { result });

const NOTHING_BACK = 'Nothing was brought back in any repository';

/** The commit a local branch of this exact name is at, or ''. A tag or a commit id of the same text is no branch. */
function branchCommit(dir, branch) {
  const r = git(dir, ['rev-parse', '--verify', '-q', `refs/heads/${branch}^{commit}`], { allowFail: true });
  return r.status === 0 ? r.stdout.trim() : '';
}

/** Whether `name` is a name park gives a branch of this card: `uw/parked/<feature>/<card>`, or that with -2, -3 and so on. */
function parkName(name, feature, card) {
  const base = `uw/parked/${feature}/${card}`;
  return name === base || (name.startsWith(`${base}-`) && /^[0-9]+$/.test(name.slice(base.length + 1)));
}

/** Whether the commit of a branch is a park of this card. The name alone does not say it: card `a-2` and the second park of `a` share one. */
function isParkOf(dir, branch, card) {
  const subject = git(dir, ['log', '-1', '--format=%s', `refs/heads/${branch}`, '--']).stdout;
  return [`parked: card ${card} (`, `needs decision: card ${card} (`, `stopped: card ${card} (`].some((start) => subject.startsWith(start));
}

/**
 * The branch that holds a card's work: the one the plan records in the card's `parked:` line, and no other. That line is
 * not part of the confirmed hash, so its text goes to git only when it is a held branch of this very card. No name is
 * guessed: the base name can be the branch of an older park.
 */
function heldBranch(cwd, card, feature) {
  const no = (why) => {
    throw refusal(why, { needs: 'held-branch' });
  };
  const recorded = card.parked && card.parked.branch;
  if (!recorded) no(`the plan records no parked branch for card ${card.name} (its parked: line), so no held work is brought back`);
  if (!parkName(recorded, checkFeature(feature), card.name)) no(`the parked branch the plan records for card ${card.name}, "${recorded}", is not a held branch of this card in this feature (uw/parked/${feature}/${card.name}, or that with -2 and so on)`);
  if (!branchCommit(cwd, recorded)) no(`no branch ${recorded} to resume card ${card.name} from: the plan records it, and it is not there`);
  if (!isParkOf(cwd, recorded, card.name)) no(`the branch ${recorded}, which the plan records for card ${card.name}, does not hold a park of this card`);
  return { branch: recorded, ref: `refs/heads/${recorded}` };
}

/** What a park recorded in its commit about the other repositories: their folders (null: no record) and the commit made in each. */
function parkRecord(cwd, ref) {
  const message = git(cwd, ['log', '-1', '--format=%B', ref, '--']).stdout;
  const last = (key) => {
    const found = [...message.matchAll(new RegExp(`^${key}: (.*)$`, 'gm'))].pop();
    return found ? found[1].trim() : null;
  };
  const names = last('Parked-repos');
  const list = (text) => String(text || '').split(',').map((s) => s.trim()).filter(Boolean);
  return { repos: names === null ? null : names === 'none' ? [] : list(names), commits: new Map(list(last('Parked-commits')).map((x) => x.split('='))) };
}

/**
 * The other repositories whose work this park holds: exactly the ones it recorded, each with its branch at the very
 * commit the park made. A record that is missing or does not fit never lets a branch of another park come back.
 */
function heldElsewhere(cwd, planText, card, held) {
  const home = homeOf(cwd, planText);
  const others = otherRepos(cwd, planText).filter((r) => r.dir !== home.dir);
  const record = parkRecord(home.dir, held.ref);
  const no = (why) => {
    throw refusal(`${why}. ${NOTHING_BACK}`, { needs: 'held-branch' });
  };
  if (record.repos === null) no(`the park of card ${card} on ${held.branch} records no repositories, so nothing shows which branches of the other repositories it made`);
  return record.repos.map((n) => {
    const r = others.find((x) => x.name === n);
    const now = r ? branchCommit(r.dir, held.branch) : '';
    if (!now) no(`the park of card ${card} recorded work in repository ${n}, and ${r ? `the branch ${held.branch} is not there` : 'the plan no longer names that repository for a card'}`);
    const made = record.commits.get(n);
    if (!made) no(`the park of card ${card} on ${held.branch} records no commit of repository ${n}`);
    if (made !== now) no(`the branch ${held.branch} in repository ${n} is not the commit that this park made (${made.slice(0, 12)}, now ${now.slice(0, 12)})`);
    return r;
  });
}

/** parked.md of a card, from the held commit's message, when the file is not there or is of another park. */
function writeParkedMd(cwd, card, feature, held, home = cwd) {
  const dir = cardDir(cwd, feature, card.name);
  const file = path.join(dir, 'parked.md');
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes(`\nBranch: ${held.branch} (`)) return;
  fs.mkdirSync(dir, { recursive: true });
  const message = git(home, ['log', '-1', '--format=%B', held.ref, '--']).stdout.trim();
  fs.writeFileSync(file, `# Parked: card ${card.name} (${card.title})\n\nBranch: ${held.branch} (from its commit message)\n\n${message}\n`);
}

/**
 * Why the installed Git cannot bring parked work back, or ''. planRestore uses `git apply --3way --cached`, which Git
 * takes from 2.32 on; an older one refuses it, and that would read as a conflict. A text with no version refuses nothing.
 */
function oldGitReason(versionText) {
  const m = /(\d+)\.(\d+)/.exec(String(versionText));
  if (!m || Number(m[1]) > 2 || (Number(m[1]) === 2 && Number(m[2]) >= 32)) return '';
  return `the unattended run needs Git 2.32 or later (it brings parked work back with \`git apply --3way --cached\`), and this machine has ${String(versionText).trim()}. Update Git, then run the command again`;
}

const installedGit = () => String(git(undefined, ['--version'], { allowFail: true }).stdout || '');

/**
 * How the work of a held commit comes back into one folder, worked out with a temporary index, so that nothing in the
 * folder and nothing in its own index changes here. `why` and `conflicts` are set when it cannot come back: the commit
 * does not merge with the tip, or a file of the folder that differs from the result would be lost.
 */
function planRestore(dir, ref) {
  const index = path.join(require('node:os').tmpdir(), `uw-unpark-${process.pid}-${crypto.randomBytes(6).toString('hex')}.index`);
  const env = { GIT_INDEX_FILE: index };
  const out = { dir, env, deletes: [], writes: [], conflicts: [], why: '', drop: () => fs.rmSync(index, { force: true }) };
  const patch = parkedPatch(dir, ref);
  if (patch.length === 0) return out;
  git(dir, ['read-tree', 'HEAD'], { env });
  const r = git(dir, ['apply', '--3way', '--cached', '--whitespace=nowarn', '-'], { input: patch, env: { ...env, LC_ALL: 'C', LANG: 'C' }, allowFail: true });
  if (r.status !== 0) {
    const found = runRules.conflictOf(`${r.stderr || ''}\n${r.stdout || ''}`);
    return { ...out, conflicts: found.files, why: found.text };
  }
  const listed = namesOf(dir, ['diff', '--cached', '--name-status', '--no-renames', '-z', 'HEAD'], { env });
  for (let i = 0; i < listed.length; i += 2) (listed[i] === 'D' ? out.deletes : out.writes).push(listed[i + 1]);
  const going = new Set(out.deletes);
  const dirty = new Set(uncommitted(dir));
  const sameAsResult = (file) => {
    const held = git(dir, ['--literal-pathspecs', 'ls-files', '-s', '-z', '--', file], { env }).stdout.split(/\s+/)[1];
    return held === git(dir, ['hash-object', '--', file]).stdout.trim();
  };
  /** Whether everything under a folder goes away with this restore. */
  const allGoing = (folder) => fs.readdirSync(path.join(dir, folder), { withFileTypes: true }).every((e) => (e.isDirectory() ? allGoing(`${folder}/${e.name}`) : going.has(`${folder}/${e.name}`)));
  /** The file of the folder that stands in the way of `file`, or null. */
  const inTheWay = (file) => {
    const parts = file.split('/');
    for (let i = 1; i < parts.length; i++) {
      const above = parts.slice(0, i).join('/');
      const entry = lstatOrNull(path.join(dir, above));
      if (entry && !entry.isDirectory() && !going.has(above)) return above;
    }
    const entry = lstatOrNull(path.join(dir, file));
    // Gone from the folder, but not from HEAD: someone deleted it, and writing it would undo that.
    if (!entry) return !going.has(file) && dirty.has(file) ? file : null;
    if (entry.isDirectory()) return allGoing(file) ? null : file;
    if (!going.has(file) && entry.isFile() && sameAsResult(file)) return null;
    return !inHead(dir, file) || dirty.has(file) ? file : null;
  };
  const conflicts = [...new Set([...out.deletes, ...out.writes].map(inTheWay).filter(Boolean))];
  if (conflicts.length > 0) return { ...out, conflicts, why: `conflict in ${conflicts.join(', ')}, which the folder has with other content` };
  return out;
}

/** Write a worked-out restore into its folder, uncommitted. */
function applyRestore({ dir, env, deletes, writes }) {
  for (const f of deletes) {
    fs.rmSync(path.join(dir, f), { force: true });
    pruneEmpty(dir, f);
  }
  if (writes.length === 0) return;
  git(dir, ['checkout-index', '-f', '-z', '--stdin'], { env, input: `${writes.join('\0')}\0`, brief: true });
}

/** One git command on exactly these files: each name is a name, never a pattern or a pathspec with magic. */
function onFiles(cwd, args, files, env = {}) {
  if (files.length === 0) return;
  const r = git(cwd, ['--literal-pathspecs', ...args, '--pathspec-from-file=-', '--pathspec-file-nul'], { env, input: files.join('\0'), allowFail: true });
  if (r.status !== 0) throw new Error(`git ${args[0]} failed: ${(r.stderr || '').trim()}`);
}

/**
 * Whether the working tree has this file: an entry that is reached through folders only. A folder where the file was is
 * not the file (a repository inside the project is: git holds it as one entry).
 */
function onDisk(cwd, file) {
  const parts = file.replace(/\/$/, '').split('/');
  let at = cwd;
  for (let i = 0; i < parts.length; i++) {
    at = path.join(at, parts[i]);
    let entry;
    try {
      entry = fs.lstatSync(at);
    } catch (err) {
      if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return false;
      throw err;
    }
    if (i < parts.length - 1 && !entry.isDirectory()) return false;
    if (i === parts.length - 1 && entry.isDirectory()) return fs.existsSync(path.join(at, '.git'));
  }
  return true;
}

/**
 * The files a new manifest can have been before it came here: its source for a rename, else every manifest of its kind
 * that went away. Their dependencies are not new, and one that could not be read before is not broken by the move.
 */
function movedSources(file, renamedFrom, deleted) {
  const gates = require('../hooks/lib/gates.js');
  const kindOf = (x) => x.slice(x.lastIndexOf('/') + 1).toLowerCase();
  const went = renamedFrom.has(file) ? [renamedFrom.get(file)] : deleted;
  return went.filter((x) => kindOf(x) === kindOf(file) && (!gates.isTestPath(x) || gates.isTestPath(file)));
}

/** The texts HEAD of a folder held for a file: its own, or when it is new there, those of what moved to it. */
function textsBefore(dir, file) {
  const show = (name) => git(dir, ['show', `HEAD:${name}`], { allowFail: true });
  const own = show(file);
  if (own.status === 0) return [own.stdout];
  const parts = namesOf(dir, ['diff', '--name-status', '-M', '-z', 'HEAD', '--', '.', ...EXCLUDES]);
  const renamedFrom = new Map();
  const deleted = [];
  for (let i = 0; i < parts.length; ) {
    const status = parts[i++][0];
    const from = parts[i++];
    if (status === 'R' || status === 'C') renamedFrom.set(fwd(parts[i++]), fwd(from));
    else if (status === 'D') deleted.push(fwd(from));
  }
  return movedSources(fwd(file), renamedFrom, deleted).map((name) => show(name).stdout);
}

const inHead = (cwd, file) => git(cwd, ['cat-file', '-e', `HEAD:${file}`], { allowFail: true }).status === 0;

/** Put these files, as they are in the working tree, into the index: a file that is gone leaves it. */
function stage(cwd, files, env = {}) {
  const here = files.filter((f) => onDisk(cwd, f));
  const gone = files.filter((f) => !here.includes(f));
  if (gone.length > 0) {
    git(cwd, ['update-index', '--force-remove', '-z', '--stdin'], { env, input: `${gone.join('\0')}\0`, brief: true });
  }
  // -f: every name here is already part of the work, also one that was added although git ignores it.
  onFiles(cwd, ['add', '-A', '-f'], here, env);
}

/** Take out of the index what is staged and not in `keep`. The working tree is not touched. */
function unstage(cwd, keep = []) {
  const kept = new Set(keep);
  const staged = namesOf(cwd, ['diff', '--cached', '--name-only', '--no-renames', '-z', 'HEAD', '--', '.', ...EXCLUDES]);
  onFiles(cwd, ['reset', '-q', 'HEAD'], staged.filter((f) => !kept.has(f)));
}

const SNAPSHOT = /(^|\/)__snapshots__\/|\.snap$/;

/** Whether a file of one repository is one the plan lists in `volatile_paths` (`volatile_paths@<folder>` for another one). */
function volatileIn(planText, repo = '') {
  const key = reposLib.keyFor('volatile_paths', repo);
  return require('./experts.js').volatileMatcher(require('../hooks/lib/state.js').parseFrontMatter(planText).data[key]);
}

/**
 * What of `files`, the work of one repository (`repo` is its name, '' the main one), does not go into a commit or a
 * parked branch. `held`: lib/held-edits.js names it, mostly the edits of a fix that could not be committed; it stays as
 * it is. `volatile`: the plan lists it in `volatile_paths`; its content stays where it is. `artifacts`: a test
 * run of this run made it new and nobody changed it since, so the run may delete it. All four hold: HEAD does not have
 * it, no path of any card covers it, it is not a snapshot, and its content is the recorded one. Everything else is the
 * work, a tracked file a test run changed included: `keep`, and `removed` names the files of it that the work deleted.
 */
function leftOutOfCommit(cwd, planText, files, repo = '') {
  const globRe = require('./experts.js').globToRegExp;
  const isVolatile = volatileIn(planText, repo);
  const verify = require('../hooks/verify.js');
  const made = verify.readArtifacts(cwd);
  const cards = cardsLib.parseCards(planText);
  const owned = (f) => cards.some((c) => c.paths.length > 0 && cardsLib.covers(c.paths, namedIn(repo, [f])[0], globRe));
  const unchangedArtifact = (f) => made.has(f) && !owned(f) && !SNAPSHOT.test(f) && !inHead(cwd, f) && verify.fileHash(cwd, f) === made.get(f);
  const held = heldLib.read(cwd);
  const out = { keep: [], held: [], volatile: [], artifacts: [], removed: [] };
  for (const f of files) {
    if (held.has(f)) out.held.push(f);
    else if (isVolatile(f)) out.volatile.push(f);
    else if (unchangedArtifact(f)) out.artifacts.push(f);
    else {
      out.keep.push(f);
      if (!onDisk(cwd, f) && inHead(cwd, f)) out.removed.push(f);
    }
  }
  return out;
}

const deleteArtifacts = (cwd, files) => {
  for (const f of files) fs.rmSync(path.join(cwd, f), { force: true });
};


/** The other repositories of the plan that have uncommitted work, each with that work sorted by leftOutOfCommit. */
const sortedOtherWork = (cwd, planText) => otherWork(cwd, planText).map((r) => ({ ...r, sorted: leftOutOfCommit(r.dir, planText, r.all, r.name) }));

/** One list of the sorted work (`keep`, `held`, ...) of the main folder and the other repositories, named as the plan names files. */
const listOf = (sorted, others, key, name = '') => [...namedIn(name, sorted[key]), ...others.flatMap((r) => namedIn(r.name, r.sorted[key]))];

/** What a commit or a park left out of the work, one line each, for its answer. */
const droppedOf = (lists) => [...lists('held').map((f) => `${f} (uncommitted, held back)`), ...lists('volatile').map((f) => `${f} (volatile)`), ...lists('artifacts').map((f) => `${f} (written by a test run)`)];

// ---- a fix of the run: what it changed comes from git ----

/** The repositories of the run in its folder: the folder's own when it is one, and each one the cards use. */
const placesOf = (cwd, planText) => reposLib.placesIn(cwd, cardsLib.parseCards(planText));
/** The repository whose commit records a park: the run folder's own, or the first one of a folder that is none. */
const homeOf = (cwd, planText) => placesOf(cwd, planText)[0] || { name: '', dir: cwd };
/** The folder's own repository and the other repositories that a run record (`run.json`) names. */
const recordedPlaces = (cwd, record) => [...(reposLib.isRepo(cwd) ? [{ name: '', dir: cwd }] : []), ...Object.keys(record.repos || {}).map((name) => ({ name, dir: path.join(cwd, name) }))];
/** The edits of fixes that are uncommitted now, in every repository of the plan. */
const heldIn = (places) => places.flatMap((r) => namedIn(r.name, heldLib.fixEdits(r.dir)));
const fixBeforeFile = (cwd, feature) => path.join(runDir(cwd, checkFeature(feature)), 'fix-before.json');

/**
 * The files this branch committed since its base, in one repository. The line run-start itself commits to .gitignore is
 * not the branch's work. Without a base nothing counts, so every file reads as outside the run.
 */
function committedByRun(dir, base) {
  if (!base) return [];
  const r = git(dir, ['log', '--invert-grep', '--grep=^uw: ignore .ultimate-workflow/', '--format=', '--name-only', '--no-renames', '-z', `${base}..HEAD`, '--', '.', ...EXCLUDES], { allowFail: true });
  return r.status === 0 ? [...new Set(r.stdout.split('\0').map((f) => f.replace(/^\n+/, '')).filter(Boolean))] : [];
}

function runFilesOf(cwd, places, feature, base) {
  const saved = (runRecord(cwd, feature) || {}).repos || {};
  return places.flatMap((r) => namedIn(r.name, committedByRun(r.dir, r.name ? saved[r.name] && saved[r.name].base : base)));
}

/**
 * The tree before a fix agent starts, in every repository: HEAD and the content of each uncommitted file. `pending` names
 * the files of fixes that resolved and are not committed yet. Any other uncommitted file is nobody's fix: it is held, so
 * that no commit of a fix takes it.
 */
function fixBefore(cwd, { plan, feature, base = '', pendingFile = '', pendingList = null }) {
  const planText = fs.readFileSync(path.resolve(cwd, plan), 'utf8');
  const pending = pendingList || (pendingFile ? JSON.parse(fs.readFileSync(path.resolve(cwd, pendingFile), 'utf8')) : []);
  const places = placesOf(cwd, planText);
  const record = { feature, pending, held: [], repos: [] };
  for (const r of places) {
    const verify = require('../hooks/verify.js');
    const left = verify.unchangedTestFiles(r.dir);
    const isVolatile = volatileIn(planText, r.name);
    const open = uncommitted(r.dir).filter((f) => !isVolatile(f));
    const named = (f) => namedIn(r.name, [f])[0];
    const known = heldLib.read(r.dir);
    const added = open.filter((f) => !left.has(f) && !known.has(f) && !pending.includes(named(f)));
    heldLib.hold(r.dir, added, 'before');
    record.held.push(...namedIn(r.name, [...heldLib.read(r.dir).keys()]));
    record.repos.push({ name: r.name, head: headOf(r.dir), branch: branchName(r.dir), added, files: Object.fromEntries(open.map((f) => [f, heldLib.stateOf(r.dir, f)])), left: open.filter((f) => left.has(f)) });
  }
  writeJson(fixBeforeFile(cwd, feature), record);
  return { ok: true, runFiles: runFilesOf(cwd, places, feature, base), held: heldIn(places) };
}

/** A fix-before that no fix followed: the files it recorded as held are taken back, and so is its record. */
function fixClear(cwd, { plan, feature }) {
  const file = fixBeforeFile(cwd, feature);
  const before = jsonFile(file);
  if (!before) return { ok: true, released: [] };
  const released = [];
  for (const r of placesOf(cwd, fs.readFileSync(path.resolve(cwd, plan), 'utf8'))) {
    const was = before.repos.find((x) => x.name === r.name);
    if (!was || !Array.isArray(was.added)) continue;
    heldLib.release(r.dir, was.added);
    released.push(...namedIn(r.name, was.added));
  }
  fs.rmSync(file, { force: true });
  return { ok: true, released };
}

/**
 * What a fix changed since `fix-before`, from git and the file contents; the agent's own report is not read. A file a
 * test run wrote and that still holds that content is not the fix's, and neither is a volatile file. A commit can still
 * take such a file (a tracked one, or a new one in the paths of a card), so code judges each of those too.
 *   commits   commits the fix agent made itself.
 *   conflicts  files it changed that already held uncommitted work it may not commit.
 *   outside    with `full`, files that the branch had not committed and that no card's paths cover: the extra files of
 *              rule 25, which the run lists with their reasons.
 *   major      rule 27: what the changed files hold that rules 15 to 20 stop for and the plan does not state, found by
 *              code whatever the agent declared. `check`: the files of its notes that the review has to read.
 * When the fix did not resolve, or there is a commit, a conflict or a major entry, what it changed is held: no commit
 * takes it, and it stays in the tree as it is. A second call gives the same answer. `fix` is the key of the repair.
 */
function fixAfter(cwd, { plan, feature, base = '', full = false, unresolved = false, fix = '' }) {
  const planText = fs.readFileSync(path.resolve(cwd, plan), 'utf8');
  const before = JSON.parse(fs.readFileSync(fixBeforeFile(cwd, feature), 'utf8'));
  const places = placesOf(cwd, planText);
  const changed = [];
  const commits = [];
  // A folder that is on another branch than before the fix: named as that, with a commit or with none.
  const moved = [];
  const mine = [];
  for (const r of places) {
    const was = before.repos.find((x) => x.name === r.name);
    if (!was) throw new Error(`fix-before holds no record of ${r.name ? `repository ${r.name}` : 'the main repository'}`);
    const head = headOf(r.dir);
    let inCommits = [];
    if (branchName(r.dir) !== was.branch) moved.push(`${r.name ? `repository ${r.name}` : 'main repository'}: ${branchName(r.dir)}, not ${was.branch}`);
    if (head !== was.head || branchName(r.dir) !== was.branch) {
      const made = git(r.dir, ['rev-list', `${was.head}..${head}`]).stdout.split(/\r?\n/).filter(Boolean);
      commits.push(...namedIn(r.name, (made.length ? made : [head]).map((c) => c.slice(0, 12))));
      inCommits = namesOf(r.dir, ['diff', '--name-only', '--no-renames', '-z', was.head, head, '--', '.', ...EXCLUDES]);
    }
    const isVolatile = volatileIn(planText, r.name);
    const left = require('../hooks/verify.js').unchangedTestFiles(r.dir);
    const open = new Set(uncommitted(r.dir));
    const its = [...new Set([...Object.keys(was.files), ...open, ...inCommits])].filter((f) => {
      if (isVolatile(f)) return false;
      if (inCommits.includes(f)) return true;
      // Written by a test run, or taken away again by one.
      if (open.has(f) ? left.has(f) : was.left.includes(f)) return false;
      return Object.hasOwn(was.files, f) ? !open.has(f) || heldLib.stateOf(r.dir, f) !== was.files[f] : true;
    }).sort();
    changed.push(...namedIn(r.name, its));
    // What a test run wrote and the next commit would take: leftOutOfCommit, which the commit asks too, says which.
    const written = leftOutOfCommit(r.dir, planText, [...open], r.name).keep.filter((f) => left.has(f) && !its.includes(f));
    mine.push({ ...r, files: its, written });
  }
  const testWritten = mine.flatMap((r) => namedIn(r.name, r.written));
  const blocked = new Set([...before.held, ...(unresolved ? before.pending : [])]);
  const conflicts = changed.filter((f) => blocked.has(f));
  let outside = [];
  if (full) {
    const globRe = require('./experts.js').globToRegExp;
    const inside = new Set(runFilesOf(cwd, places, feature, base));
    const cards = cardsLib.parseCards(planText);
    outside = [...changed, ...testWritten].filter((f) => !inside.has(f) && !cards.some((c) => c.paths.length > 0 && cardsLib.covers(c.paths, f, globRe)));
  }
  // A repair that would be committed is judged first. The files of one that is held anyway need no judging, but what its
  // test runs wrote is not held with it, so the commit of another fix could take that.
  const committable = !unresolved && commits.length === 0 && conflicts.length === 0;
  const toJudge = committable ? [...changed, ...testWritten] : commits.length === 0 ? testWritten : [];
  const judged = toJudge.length > 0 ? detectDecisions(cwd, { plan, feature, fix: fix || 'final-repair', files: toJudge }) : null;
  const major = judged ? judged.major : [];
  if (!committable || major.length > 0) for (const r of mine) heldLib.hold(r.dir, [...r.files, ...(major.length > 0 ? r.written : [])], 'fix');
  return { ok: true, changed, commits, ...(moved.length > 0 ? { moved } : {}), conflicts, outside, major,...(judged && judged.check ? { check: judged.check } : {}), held: heldIn(places) };
}

/** Hold files (a JSON list of names) that fixes changed and that the run does not commit after all. */
function fixHold(cwd, { plan, from }) {
  const places = placesOf(cwd, fs.readFileSync(path.resolve(cwd, plan), 'utf8'));
  const names = JSON.parse(fs.readFileSync(path.resolve(cwd, from), 'utf8'));
  const split = names.map((n) => reposLib.splitName(n, places.map((r) => r.name)));
  for (const r of places) heldLib.hold(r.dir, split.filter((x) => x.repo === r.name).map((x) => x.path), 'fix');
  return { ok: true, held: heldIn(places) };
}

/**
 * A review fix that needs a decision: the files it changed (`from` holds `{ files, why }`, the files as the plan names
 * them) go to one branch `uw/held/<feature>-<n>` in each repository that has some, and then go back to the last commit,
 * so that the other fixes go on. The branch is written first; a save that is not safe throws with no file changed.
 */
function fixAside(cwd, { plan, feature, from }) {
  const save = require('../lib/save-work.js');
  const places = placesOf(cwd, fs.readFileSync(path.resolve(cwd, plan), 'utf8'));
  const { files, why } = JSON.parse(fs.readFileSync(path.resolve(cwd, from), 'utf8'));
  const split = files.map((n) => reposLib.splitName(n, places.map((r) => r.name)));
  const dirty = places.map((r) => ({ ...r, files: split.filter((x) => x.repo === r.name).map((x) => x.path) })).filter((r) => r.files.length > 0);
  for (const r of dirty) {
    const unsafe = save.unsafe(r.dir, r.files);
    if (unsafe) throw new Error(`${r.name ? `repository ${r.name}: ` : ''}${unsafe}`);
  }
  const branch = save.nextBranch(places.map((r) => r.dir), `uw/held/${checkFeature(feature)}-`);
  const made = dirty.map((r) => ({ dir: r.dir, ...save.saveCommit(r.dir, r.files, `uw: a review fix that needs a decision\n\n${why}`) }));
  const refused = save.createBranches(made, branch);
  if (refused) throw new Error(`the branch ${branch} could not be written: ${refused}`);
  for (const m of made) {
    try {
      save.putBack(m.dir, m);
    } catch (err) {
      throw new Error(`the fix is saved on ${branch}, and a file could not be put back as the last commit has it: ${err.message}`);
    }
  }
  return { ok: true, branch, held: heldIn(places) };
}

/** A path with every link in it resolved, as far as it exists. */
function realOf(file) {
  try {
    return fs.realpathSync(file);
  } catch {
    const parent = path.dirname(file);
    return parent === file ? file : path.join(realOf(parent), path.basename(file));
  }
}

/**
 * The names of the files in `from` (a JSON list), in the same order: an absolute path inside the run folder becomes that
 * file's plan path; any other one stays as it is and matches no file of the run.
 */
function runPaths(cwd, { from }) {
  const root = fwd(realOf(path.resolve(cwd)));
  const names = JSON.parse(fs.readFileSync(path.resolve(cwd, from), 'utf8')).map((given) => {
    const file = String(given).replace(/\\/g, '/');
    if (!path.isAbsolute(file)) return file.replace(/^\.\//, '');
    const real = fwd(realOf(file));
    return real.startsWith(`${root}/`) ? real.slice(root.length + 1) : file;
  });
  return { ok: true, names };
}

// What each commit and park of the run deleted or left out, for the report: the run's result never holds it whole.
const filesLog = (cwd, feature) => path.join(runDir(cwd, feature), 'files.json');
// `ignored` holds `{ file, why }`: what the decisions check did not read.
const FILE_KINDS = ['deleted', 'held', 'volatile', 'removed', 'ignored'];

/** The record so far; empty only when there is none. One that is there and cannot be read is never replaced. */
function readFilesLog(cwd, feature) {
  let list;
  try {
    list = JSON.parse(fs.readFileSync(filesLog(cwd, feature), 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    list = null;
  }
  if (!Array.isArray(list)) throw new Error(`the file record ${filesLog(cwd, feature)} could not be read. It names the files the run deleted: read it, then move it away`);
  return list;
}

function logFiles(cwd, feature, card, how, lists) {
  if (!FILE_KINDS.some((k) => lists[k] && lists[k].length > 0)) return;
  const log = readFilesLog(cwd, feature);
  log.push({ card, how, ...lists });
  // Whole or not at all: a command that is killed here leaves the earlier record.
  writeJson(filesLog(cwd, feature), log, 1);
}

/** The report's part about the files: each file once, under its reason, with the cards it concerns. */
function filesPart(cwd, feature) {
  let log;
  try {
    log = readFilesLog(cwd, feature);
  } catch (err) {
    return ['## Files the run deleted or left out', '', `The file record could not be read, so this part is missing: ${inert(err.message)}.`];
  }
  const part = (title, kind) => {
    const byFile = new Map();
    for (const e of log) {
      for (const f of e[kind] || []) {
        const where = `card ${e.card}: ${e.how}`;
        const seen = byFile.get(f) || [];
        if (!seen.includes(where)) byFile.set(f, [...seen, where]);
      }
    }
    return [`### ${title}`, '', ...(byFile.size ? [...byFile].map(([f, where]) => `- ${codeSpan(f)} (${inert(where.join('; '))})`) : ['- none'])];
  };
  // Each file and reason once, whatever number of cards or checks met it.
  const unread = new Map();
  for (const e of log) {
    for (const x of e.ignored || []) {
      const key = JSON.stringify([x.file, x.why]);
      const seen = unread.get(key) || { ...x, cards: new Set() };
      seen.cards.add(e.card);
      unread.set(key, seen);
    }
  }
  return [
    '## Files the run deleted or left out',
    '',
    ...part('Deleted by the run: made new by a test run and not changed since', 'deleted'),
    '',
    ...part('Left out: listed in volatile_paths, the content stays in the folder', 'volatile'),
    '',
    ...part('Left out: edits of a fix, or files uncommitted before one. They stay in the folder', 'held'),
    '',
    ...part('Deleted by the work (a rename deletes the old name)', 'removed'),
    '',
    `### Not read by the decisions check: ${unread.size}`,
    '',
    ...(unread.size ? [...unread.values()].map((x) => `- ${codeSpan(x.file)}: ${inert(x.why)} (card ${inert([...x.cards].join(', '))})`) : ['- none']),
  ];
}

function writePlanField(cwd, plan, card, key, value) {
  const file = path.resolve(cwd, plan);
  const text = fs.readFileSync(file, 'utf8');
  const next = cardsLib.setField(text, card, key, value);
  if (next !== text) fs.writeFileSync(file, next);
}

/** Set a card's `status:` in the plan, checked against the statuses the run writes. */
function setStatus(cwd, plan, card, value) {
  writePlanField(cwd, plan, card, 'status', cardsLib.checkStatus(value));
}

/**
 * Commit the plan alone on the run branch, so the plan there matches the git state after a park or
 * at the end of the run. Nothing on any other branch. A plan the project ignores is left uncommitted
 * and says so; one with no change is no commit.
 */
function commitPlan(cwd, plan, message) {
  if (!reposLib.isRepo(cwd)) return { committed: false, reason: 'the run folder is no repository, so the plan is not committed' };
  const branch = branchName(cwd);
  if (!branch.startsWith('uw/run/')) return { committed: false, reason: `HEAD is ${branch}, not a run branch` };
  const rel2 = fwd(path.relative(cwd, path.resolve(cwd, plan)));
  if (git(cwd, ['check-ignore', '-q', '--', rel2], { allowFail: true }).status === 0) return { committed: false, reason: `${rel2} is ignored by git` };
  git(cwd, ['add', '--', rel2]);
  if (!git(cwd, ['diff', '--cached', '--name-only', '--', rel2]).stdout.trim()) return { committed: false, reason: 'the plan did not change' };
  const c = git(cwd, ['commit', '-q', '-F', '-', '--', rel2], { input: `${message}\n\nPlan: ${rel2}`, allowFail: true });
  if (c.status !== 0) return { committed: false, reason: `git commit failed: ${(c.stderr || c.stdout || '').trim().split(/\r?\n/)[0]}` };
  return { committed: true, commit: headOf(cwd).slice(0, 12) };
}

/**
 * What a card's work changed that the user chose to be asked about (rules 15 to 21 of memory/holds.md, and the function
 * rule). Code reads the diff against HEAD; the implementer declares its own choices. Each finding has a rule, and it
 * stops (`major`) only when it is that rule's risk, the run level of the rule's row in lib/holds.js is `stop`, and
 * nothing approves it. Everything else is a note (`minor`).
 *
 * Approval comes only from text the user confirmed or a decision the user accepted with `--accept` (lib/confirm.js
 * approvedLines). Text added to the plan since approves nothing, and a plan whose record cannot tell approves nothing.
 * A finding is planned when that text names it (the package and any other source, the variable, the host, the file), and
 * a deletion of a migration or a sensitive file only when a line says to remove, rename, drop, delete or replace it.
 *
 * The plan names a file by its path, or by its file name when one file of the run's repositories has that name
 * (`./name` is the file at the top). What the check does not read (an entry that is not a file, a test file, a volatile
 * file, a lockfile with no manifest change) is listed in `ignored` with its reason. A manifest that is not a valid file
 * of its kind is listed in `broken`: the run has it repaired, and no commit takes it.
 */
const LOCKFILE = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|Pipfile\.lock|poetry\.lock|go\.sum|Cargo\.lock|Gemfile\.lock|composer\.lock)$/i;
const DOC = /\.(md|txt)$/i;

const REMOVAL_VERB = /\b(remove[sd]?|removing|rename[sd]?|renaming|drop(s|ped|ping)?|delete[sd]?|deleting|replace[sd]?|replacing)\b/gi;
const SAID_AFTER = /^[`'")\]]*\s+(is|are|gets|will be|must be|should be|can be)\s+(removed|renamed|dropped|deleted|replaced)\b/i;
const OTHER_OBJECT = /\b(not|never|from|in|inside|of|to|into|with|within|by|for|but|keep|then|update|edit|add|change|read|check|see|after|before|when|if|so|that|which)\b/i;

function commonExports(text) {
  const names = new Set(require('./experts.js').exportedNames(text));
  for (const m of text.matchAll(/module\.exports\s*=\s*(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/g)) names.add(m[1]);
  for (const m of text.matchAll(/module\.exports\s*=\s*\{([^}]*)\}/g)) for (const p of m[1].split(',')) { const n = p.split(':')[0].trim(); if (/^[A-Za-z_$][\w$]*$/.test(n)) names.add(n); }
  for (const m of text.matchAll(/(?:module\.)?exports\.([A-Za-z_$][\w$]*)\s*=/g)) names.add(m[1]);
  for (const n of names) if (n.startsWith('_') && new RegExp(`^(?:def|class)\\s+${n}(?![A-Za-z0-9_])`, 'm').test(text)) names.delete(n);
  return names;
}

// Where the function rule reads names: source files only.
const CODE_FILE = /\.([cm]?[jt]sx?|vue|svelte|py|go|rs|rb|java|kt|cs|php|swift)$/i;
// A line that begins a function; the first group is its name.
const FUNCTION_LINES = [
  /^(?:export\s+(?:default\s+)?)?(?:declare\s+)?(?:async\s+)?function\b\s*\*?\s*([A-Za-z_$][\w$]*)/,
  /^(?:module\.)?exports(?:\.[A-Za-z_$][\w$]*)?\s*=\s*(?:async\s+)?function\b\s*\*?\s*([A-Za-z_$][\w$]*)/,
  /^(?:module\.)?exports\.([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/,
  /^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:function\b|(?:<[^>]*>\s*)?\([^()]*(?:\([^()]*\)[^()]*)*\)\s*(?::[^=]+?)?=>|[A-Za-z_$][\w$]*\s*=>|\(\s*$)/,
  // def, fn, func and fun of other languages, and a PHP function with modifiers.
  /^(?:pub(?:\([^)]*\))?\s+)?(?:(?:public|private|protected|internal|static|final|abstract|override|open|suspend|unsafe)\s+)*(?:async\s+)?(?:def|fn|fun|func|function)\s+&?(?:\([^)]*\)\s*)?(?:self\.)?([A-Za-z_]\w*[?!]?)/,
  // A method of a class or an object.
  /^(?:(?:public|private|protected|static|async|override|get|set)\s+)*\*?(?!(?:if|for|while|switch|catch|function|with)\b)([A-Za-z_$#][\w$]*)\s*\((?:[^()]|\([^()]*\))*\)\s*(?::\s*[^;{=]+)?\{\s*(?:\}\s*,?)?$/,
];
// Another declaration. It counts only when its name is exported.
const OTHER_LINES = [
  /^(?:export\s+(?:default\s+)?)?(?:declare\s+)?(?:abstract\s+)?(?:const\s+enum|const|let|var|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/,
  /^(?:module\.)?exports\.([A-Za-z_$][\w$]*)\s*=/,
];

/**
 * The declarations of a source text, by name: `{ isFunction, text }`. The text of one is its line and each line below it
 * that is indented more, with the lines at its own indent that only open or close it. No parser: this is for notes.
 */
function declarationsOf(source) {
  const all = source.split(/\r?\n/);
  const indentOf = (l) => /^\s*/.exec(l)[0].length;
  const out = new Map();
  all.forEach((line, i) => {
    const bare = line.trim();
    const asFunction = FUNCTION_LINES.map((re) => re.exec(bare)).find(Boolean);
    const found = asFunction || OTHER_LINES.map((re) => re.exec(bare)).find(Boolean);
    if (!found) return;
    const body = [bare];
    for (let j = i + 1; j < all.length; j++) {
      const next = all[j].trim();
      if (!next) continue;
      const deeper = indentOf(all[j]) - indentOf(line);
      if (deeper < 0 || (deeper === 0 && !/^[)\]}{]/.test(next))) break;
      body.push(next);
    }
    const was = out.get(found[1]) || { isFunction: false, text: '' };
    out.set(found[1], { isFunction: was.isFunction || Boolean(asFunction), text: `${was.text}\n${body.join('\n')}` });
  });
  return out;
}

// A private name has no note: one with a leading underscore in Python, and one that is not exported in JavaScript.
const PYTHON_FILE = /\.py$/i;
const JS_FILE = /\.[cm]?[jt]sx?$/i;

/**
 * The function rule: what a change of one source file did to its functions and exported names, one text for each name.
 * With `file`, a private function of a Python or JavaScript file is left out.
 */
function functionNotes(before, after, file = '') {
  const had = commonExports(before);
  const has = commonExports(after);
  const was = declarationsOf(before);
  const is = declarationsOf(after);
  const notes = [];
  for (const name of new Set([...had, ...has, ...was.keys(), ...is.keys()])) {
    const a = was.get(name);
    const b = is.get(name);
    const exported = had.has(name) || has.has(name);
    if (!exported && !(a && a.isFunction) && !(b && b.isFunction)) continue;
    if (!exported && ((PYTHON_FILE.test(file) && name.startsWith('_')) || JS_FILE.test(file))) continue;
    const thing = exported ? 'exported name' : 'function';
    const inBefore = exported ? had.has(name) : Boolean(a);
    const inAfter = exported ? has.has(name) : Boolean(b);
    if (!inBefore) notes.push(`added the ${thing} ${name}`);
    else if (!inAfter) notes.push(`removed or renamed the ${thing} ${name}`);
    else if ((a ? a.text : '') !== (b ? b.text : '')) notes.push(`changed the ${thing} ${name}`);
  }
  return notes;
}

/** The line separators of Unicode, which some readers take for the end of a line. */
const UNICODE_BREAKS = new RegExp(`[${String.fromCharCode(0x2028, 0x2029)}]`);

/**
 * Why the check does not read an entry of the tree, or '' for a file (a link to a file is read as that file) and for a
 * name that is gone. Reading a folder as a file stopped the check with EISDIR.
 */
function notAFile(full) {
  const entry = lstatOrNull(full);
  if (!entry || entry.isFile()) return '';
  if (entry.isDirectory()) return fs.existsSync(path.join(full, '.git')) ? 'a nested repository' : 'a folder';
  if (!entry.isSymbolicLink()) return 'not a regular file';
  let target;
  try {
    target = fs.statSync(full);
  } catch (err) {
    if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes(err.code)) return 'a broken link';
    throw err;
  }
  if (target.isFile()) return '';
  return target.isDirectory() ? 'a link to a folder' : 'a link to something that is not a file';
}

/**
 * Whether a file of one repository is one the decisions check leaves out: a file of the `volatile_paths` that the user
 * confirmed, and the default. A value changed after the confirmation is not obeyed here, or one line that a build agent
 * adds to the plan would turn off the hold for CI, security and schema changes. The default stays.
 */
function confirmedVolatileIn(planText, repo = '') {
  const current = volatileIn(planText, repo);
  if (require('./experts.js').settingConfirmed(planText, reposLib.keyFor('volatile_paths', repo))) return current;
  return (file) => file === 'test_times.json' && current(file);
}

function detectDecisions(cwd, { plan, card: name, feature = '', declaredFile = '', fix = '', files = null }) {
  if (!plan) throw new Error('decisions needs --plan');
  const planText = fs.readFileSync(path.resolve(cwd, plan), 'utf8');
  // A final repair of the run (rule 27) is no card of the plan: `fix` is its key, and `files` is what it changed (as
  // fix-after reads it from git), so that nothing else of the tree is judged as its work.
  const card = fix ? { name: checkFeature(fix) } : cardOf(planText, name, plan);
  const only = files ? new Set(files) : null;
  const expertsLib = require('./experts.js');
  const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const manifests = require('../lib/manifests.js');
  const risks = require('../lib/risks.js');
  const gates = require('../hooks/lib/gates.js');
  const { rowOf } = require('../lib/holds.js');
  // Only what the user confirmed or accepted approves anything: never the plan as an agent left it, and never its front
  // matter. A `paths:` line says who owns a file, not that its schema, dependency or security change is approved.
  const planBody = require('../lib/confirm.js').approvedLines(planText, expertsLib.confirmedLines(planText)).filter((l) => !/^\s*paths:/i.test(l)).join('\n');
  // Named in the plan as a whole word: `add` in `src/add.js` counts, `add` inside `adder` does not.
  const planned = (s) => new RegExp(`(^|[^A-Za-z0-9_$-])${esc(s)}($|[^A-Za-z0-9_$-])`, 'i').test(planBody);
  const accepted = !fix && new RegExp(`^- Accepted during the run for card ${esc(card.name)}:`, 'mi').test(planBody);
  const places = placesOf(cwd, planText);
  let listed = null;
  // Every file of each repository of the run, as HEAD and the working tree hold it.
  const filesOfRun = () => listed || (listed = places.map((r) => ({ name: r.name, files: new Set([...namesOf(r.dir, ['ls-tree', '-r', '--name-only', '-z', 'HEAD']), ...namesOf(r.dir, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'])]) })));
  /** The ways the plan can write this one file. A bare name counts only when no other file of the run has it. */
  const spellings = (repo, file) => {
    const whole = namedIn(repo, [file])[0];
    const out = [`./${whole}`, ...(whole.includes('/') ? [whole] : [])];
    const base = file.slice(file.lastIndexOf('/') + 1).toLowerCase();
    const sameName = filesOfRun().flatMap((r) => [...r.files].filter((f) => f.slice(f.lastIndexOf('/') + 1).toLowerCase() === base));
    if (base && sameName.length === 1) out.push(file.slice(file.lastIndexOf('/') + 1));
    return out;
  };
  // The whole name: not the end of a longer name or path, not the start of one.
  const namedAs = (name) => new RegExp(`(?<![A-Za-z0-9_$./\\\\:@~-])${esc(name)}(?![A-Za-z0-9_$/\\\\@-]|\\.[A-Za-z0-9])`, 'gi');
  const plannedFile = (repo, file) => spellings(repo, file).some((name) => namedAs(name).test(planBody));
  // The same for a package name. `@` may follow it: an accepted decision writes `name@version`.
  const plannedPackage = (name, python = false) => {
    const written = python ? name.split(/[-_.]+/).map(esc).join('[-_.]+') : esc(name);
    return new RegExp(`(?<![A-Za-z0-9_$./@\\\\-])${written}(?![A-Za-z0-9_$/\\\\-]|\\.[A-Za-z0-9])`, 'i').test(planBody);
  };
  // `--accept` writes the held decision into the plan, so that exact decision is planned from then on, also when it
  // names a file by a name that a second file shares.
  const acceptedLines = planBody.split(/\r?\n/).filter((l) => /^- Accepted during the run for card [^:]+:/i.test(l));
  const acceptedExactly = (what) => acceptedLines.some((l) => new RegExp(`${esc(what)}(?=$|\\s)`).test(l));
  // The deletion or rename of a protected file: naming the file is not enough, the sentence has to say it.
  const plannedFileRemoval = (repo, file) => spellings(repo, file).some((name) => {
    const named = namedAs(name);
    return planBody.split(/\r?\n|(?<=[.;!?])\s+/).some((sentence) => [...sentence.matchAll(named)].some((m) => {
      if (SAID_AFTER.test(sentence.slice(m.index + m[0].length))) return true;
      const before = sentence.slice(0, m.index);
      const verb = [...before.matchAll(REMOVAL_VERB)].pop();
      if (!verb || /\b(not|never|no|don't|cannot)\s+(\w+\s+)?$/i.test(before.slice(0, verb.index))) return false;
      // Between the verb and the file: no word that makes something else the thing that goes. Other file names do not count.
      const between = before.slice(verb.index + verb[0].length).replace(/\S*[./]\S*/g, ' ');
      return between.length <= 60 && !OTHER_OBJECT.test(between);
    }));
  });
  const major = [];
  const minor = [];
  const ignored = [];
  const ignore = (file, why) => ignored.push({ file, why });
  /**
   * One finding of a rule. `risk`: it is what the rule asks about. It stops only then, when the run level of the rule's
   * row is `stop` and nothing approves it.
   */
  const judge = (rule, risk, isPlanned, kind, what) => {
    const stops = risk && rowOf(rule).run === 'stop' && !isPlanned && !acceptedExactly(what);
    (stops ? major : minor).push({ kind, what });
  };
  // What a manifest change asks the plan to state (lib/manifests.js): package names, other texts, or the changed lines.
  // A stated source or version: whole, also right after the name (`name@source`), and no part of a longer one.
  const states = (text) => new RegExp(`(?<![A-Za-z0-9_$./\\\\+~-])${esc(text)}(?![A-Za-z0-9_$/\\\\@+-]|\\.[A-Za-z0-9])`, 'i').test(planBody);
  const statesLine = (line) => planBody.includes(`\`${line}\``) || planBody.split('\n').some((l) => l.trim().replace(/^[-*]\s+/, '') === line);
  const approves = (a) => {
    if (!a) return false;
    const { packages = [], states: texts = [], lines = [] } = a;
    return packages.length + texts.length + lines.length > 0 && packages.every((p) => plannedPackage(p.name, p.python)) && texts.every(states) && lines.every(statesLine);
  };
  // The files of the notes that the final review has to read (rule 17).
  const check = [];
  const broken = [];
  // The same reading in each repository of the run; a file is named by its plan path.
  for (const where of places) {
    const N = (x) => namedIn(where.name, [x])[0];
    const isVolatile = confirmedVolatileIn(planText, where.name);
    const VOLATILE_WHY = 'listed in volatile_paths, or test_times.json by default: the check does not read it';
    const status = git(where.dir, ['-c', 'core.quotePath=false', 'diff', '--name-status', 'HEAD', '--', '.', ...EXCLUDES]).stdout.split(/\r?\n/).filter(Boolean).map((l) => l.split('\t'));
    const untracked = namesOf(where.dir, ['ls-files', '-z', '--others', '--exclude-standard', '--', '.', ...EXCLUDES]);
    const asked = (f) => !only || only.has(N(f));
    const changed = [];
    for (const f of [...status.filter((s) => s[0] !== 'D').map((s) => fwd(s[s.length - 1])), ...untracked.map(fwd)].filter(asked)) {
      if (isVolatile(f)) ignore(N(f), VOLATILE_WHY);
      else changed.push(f);
    }
    // The function rule: a plan is a high-level view and cannot list every function that changes.
    const noteFunctions = (file, before, after) => {
      if (!CODE_FILE.test(file) || gates.isTestPath(file)) return;
      for (const what of functionNotes(before, after, file)) judge('function', true, false, 'interface', `${what} in ${N(file)}`);
    };
    // Whether HEAD names this host already, whole: a longer host that contains it is another host. The plans and the
    // run folder are left out, or a line added to a plan and committed would make its own host known.
    const headHosts = new Map();
    const knownInHead = (host) => {
      if (!headHosts.has(host)) {
        const found = git(where.dir, ['grep', '-h', '-i', '-I', '-F', '-e', host, 'HEAD', '--', '.', ...EXCLUDES], { allowFail: true });
        headHosts.set(host, found.status === 0 && found.stdout.split('\n').some((l) => risks.namesHost(l, host)));
      }
      return headHosts.get(host);
    };
    // The text of a file at HEAD: null when HEAD has none.
    const headText = (file) => {
      const r = git(where.dir, ['show', `HEAD:${file}`], { allowFail: true });
      return r.status === 0 ? r.stdout : null;
    };
    const atHead = (file) => headText(file) ?? '';
    const renamedFrom = new Map(status.filter((s) => s[0][0] === 'R').map((s) => [fwd(s[2]), fwd(s[1])]));
    let manifestChanged = false;
    // Rule 20: a deletion or rename stops only for a migration or a sensitive file; every other one is a note.
    for (const s of status) {
      if (s[0] !== 'D' && s[0][0] !== 'R') continue;
      const gone = fwd(s[1]);
      if (!asked(gone) && !asked(fwd(s[s.length - 1]))) continue;
      if (isVolatile(gone)) {
        ignore(N(gone), VOLATILE_WHY);
        continue;
      }
      const verb = s[0] === 'D' ? 'deleted' : 'renamed';
      if (manifests.MANIFEST.test(gone)) manifestChanged = true;
      const protectedAs = risks.classify(gone) === 'sensitive' ? ['security', 'security or permission configuration'] : risks.MIGRATION.test(gone) ? ['schema', 'schema or migration'] : null;
      if (protectedAs) judge(20, true, plannedFileRemoval(where.name, gone), protectedAs[0], `${verb} the ${protectedAs[1]} ${N(gone)}`);
      else {
        judge(20, false, false, 'removal', `${verb} the file ${N(gone)}`);
        if (s[0] === 'D') noteFunctions(gone, atHead(gone), '');
      }
    }
    const deleted = status.filter((s) => s[0] === 'D').map((s) => fwd(s[1]));
    const movedFrom = (file) => movedSources(file, renamedFrom, deleted).map(atHead);
    for (const f of changed) {
      const skipped = notAFile(path.join(where.dir, f));
      if (skipped) ignore(N(f), `${skipped}: its content is not read`);
      const old = headText(f);
      const now = !skipped && fs.existsSync(path.join(where.dir, f)) ? fs.readFileSync(path.join(where.dir, f), 'utf8') : '';
      const verbed = old === null ? 'added' : 'changed';
      const kind = risks.classify(f);
      const isManifest = !kind && manifests.MANIFEST.test(f);
      const isSchema = !kind && !isManifest && risks.SCHEMA.test(f);
      const isTest = gates.isTestPath(f);
      // The URLs that the finding of a manifest already reports.
      const reported = [];
      if (kind === 'sensitive') judge(17, true, plannedFile(where.name, f), 'security', `${verbed} the security or permission configuration ${N(f)}`);
      else if (kind) {
        const what = `${verbed} the ${kind} file ${N(f)}`;
        judge(17, false, false, 'security', what);
        check.push(what);
      } else if (isManifest) {
        manifestChanged = true;
        if (skipped) judge(15, true, false, 'dependency', `changed the dependency manifest ${N(f)}, which is ${skipped}`);
        else {
          const found = manifests.compare(f, N(f), old === null ? movedFrom(f) : [old], now, { strict: !isTest });
          if (found.broken) broken.push({ file: N(f), why: found.broken });
          else if (found.findings.length === 0) judge(15, false, false, 'dependency', `${verbed} the dependency manifest ${N(f)}`);
          for (const x of found.findings) {
            judge(15, x.risk, approves(x.approve), 'dependency', x.what);
            // Only what the user is shown: a host in a hidden part of the finding gets its own stop.
            if (x.risk) reported.push(x.what);
          }
        }
      } else if (isSchema) {
        // Rule 16: an edit of an existing migration, or a new data removal, is the risk.
        const isMigration = risks.MIGRATION.test(f);
        const removals = skipped ? [] : risks.newRemovals(old || '', now);
        // A removal that is only in the rollback function of a new migration is a note. Unknown means no.
        let rollbackOnly = false;
        if (removals.length > 0 && old === null && isMigration) {
          const ranges = risks.rollbackRanges(f, now);
          rollbackOnly = Boolean(ranges) && removals.every((r) => ranges.some(([from, to]) => r.index >= from && r.index < to));
        }
        const base = `${verbed} the schema or migration ${N(f)}`;
        const isPlanned = plannedFile(where.name, f);
        if (removals.length > 0 && !rollbackOnly) judge(16, true, isPlanned, 'schema', `${base}, which removes data (${[...new Set(removals.map((r) => r.words))].join(', ')})`);
        else judge(16, old !== null && isMigration, isPlanned, 'schema', rollbackOnly ? `${base}; it removes data only in its rollback function` : base);
      } else {
        if (skipped || LOCKFILE.test(f) || DOC.test(f)) continue;
        if (isTest) {
          ignore(N(f), 'a test file: its environment names, hosts and exported names are not read');
          continue;
        }
      }
      if (skipped || isTest) continue;
      const oldLines = new Set((old || '').split(/\r?\n/));
      const addedText = now.split(/\r?\n/).filter((l) => !oldLines.has(l)).join('\n');
      for (const m of addedText.matchAll(/process\.env\.([A-Z_][A-Z0-9_]*)|process\.env\[['"]([A-Z_][A-Z0-9_]*)['"]\]|os\.environ(?:\.get)?\(?\[?['"]([A-Z_][A-Z0-9_]*)|getenv\(\s*['"]([A-Z_][A-Z0-9_]*)/g)) {
        const v = m[1] || m[2] || m[3] || m[4];
        judge(18, true, planned(v), 'env', `reads the environment variable ${v} in ${N(f)}`);
      }
      // Rule 19, in every file that is read, also one that is only a note.
      for (const line of addedText.split('\n')) {
        for (const found of risks.hostsIn(line)) {
          const { host } = found;
          if (risks.isLocalHost(host)) continue;
          if (risks.isIdentifier(line, found)) judge(19, false, false, 'service', `names ${host} in ${N(f)} as an identifier (a schema dialect, an id or a namespace), not a call`);
          else if (!reported.some((text) => risks.namesHost(text, host)) && !knownInHead(host)) judge(19, true, risks.namesHost(planBody, host), 'service', `calls the external host ${host} in ${N(f)}`);
        }
      }
      if (!kind && !isManifest && !isSchema) noteFunctions(f, renamedFrom.has(f) ? atHead(renamedFrom.get(f)) : old || '', now);
    }
    // Rule 15: what a lockfile alone changes is a note.
    for (const f of changed.filter((x) => LOCKFILE.test(x))) {
      judge(15, false, false, 'dependency', `changed the lockfile ${N(f)}${manifestChanged ? '' : ', with no manifest change'}`);
      if (!manifestChanged) ignore(N(f), 'a lockfile with no manifest change in its repository: a note, not a decision');
    }
  }
  // A list of choices that cannot be read is not an empty one: a major choice in it would pass.
  let declared = [];
  if (declaredFile) {
    declared = JSON.parse(fs.readFileSync(path.resolve(cwd, declaredFile), 'utf8').replace(/^﻿/, ''));
    if (!Array.isArray(declared)) throw new Error(`the choices of the card in ${declaredFile} are no list`);
  }
  for (const d of declared) {
    if (!d || typeof d.what !== 'string' || !d.what.trim()) continue;
    // A card whose decision the user accepted (`--accept`) declares it again: that one is covered.
    // What code finds is still held against the plan, so a new dependency is still the user's.
    const what = d.what.trim().replace(/\s+/g, ' ');
    if (d.major === true && accepted) minor.push({ kind: 'declared', what: `${what} (covered by the decision the user accepted for this card)` });
    else judge(21, d.major === true, false, 'declared', what);
  }
  const dedupe = (xs) => xs.filter((x, i) => xs.findIndex((y) => y.what === x.what) === i);
  const unread = ignored.filter((x, i) => ignored.findIndex((y) => y.file === x.file && y.why === x.why) === i);
  // `check` (a final repair only): the files the review of the fix has to read.
  const out = { ok: true, card: card.name, major: dedupe(major), minor: dedupe(minor), ignored: unread, ...(broken.length > 0 ? { broken } : {}), ...(fix && check.length > 0 ? { check: [...new Set(check)] } : {}) };
  if (feature) {
    // The report of the run lists them. It reads the notes from here, not from the copy of this answer that an agent
    // passes on: a copy can lose a note or change it.
    logFiles(cwd, checkFeature(feature), card.name, 'decisions check', { ignored: unread });
    recordNotes(cwd, feature, card.name, { major: out.major, minor: out.minor, check: [...new Set(check)], repair: Boolean(fix) });
    // The handoff reads this, so the next cards see the minor choices too.
    const dir = cardDir(cwd, checkFeature(feature), card.name);
    fs.mkdirSync(dir, { recursive: true });
    const line = (x) => `- ${x.kind}: ${x.what}`;
    fs.writeFileSync(path.join(dir, 'decisions.md'), [`# Decisions not in the plan: card ${card.name}`, '', '## Major (need the user)', '', ...(out.major.length ? out.major.map(line) : ['- none']), '', '## Minor (recorded only)', '', ...(out.minor.length ? out.minor.map(line) : ['- none']), '', '## Not read by the check', '', ...(unread.length ? unread.map((x) => `- ${x.file}: ${x.why}`) : ['- none']), ''].join('\n'));
    out.file = rel(cwd, path.join(dir, 'decisions.md'));
  }
  return out;
}

/** The line after a `##` section that starts at line `at` of `all`: its next heading, or the end, less the empty lines before it. */
function sectionEnd(all, at) {
  let end = all.length;
  for (let i = at + 1; i < all.length; i++) {
    if (/^#{1,2}\s/.test(all[i])) {
      end = i;
      break;
    }
  }
  while (end > at + 1 && all[end - 1].trim() === '') end--;
  return end;
}

/**
 * The user accepted a card's held decision: it becomes a line of the plan's Decisions section and
 * the card's `decision:` line goes. The plan is hashed again, since the user's --accept is a
 * confirmation of this one change. The record of the confirmed settings stays as it is: --accept
 * confirms no command and no list the user did not see.
 */
function acceptDecision(cwd, plan, card) {
  const file = path.resolve(cwd, plan);
  const text = fs.readFileSync(file, 'utf8');
  const nl = text.includes('\r\n') ? '\r\n' : '\n';
  const line = `- Accepted during the run for card ${card.name}: ${card.decision}`;
  const all = text.split(/\r?\n/);
  const at = all.findIndex((l) => /^##\s+Decisions\s*$/i.test(l));
  if (at !== -1) {
    all.splice(sectionEnd(all, at), 0, line);
  } else {
    const cards = all.findIndex((l) => /^##\s+Cards\s*$/i.test(l));
    all.splice(cards === -1 ? all.length : cards, 0, '## Decisions', '', line, '');
  }
  let next = all.join(nl);
  next = cardsLib.setField(next, card.name, 'decision', null);
  const ex = require('./experts.js');
  next = ex.setFrontLine(next, 'confirmed_hash', ex.confirmHash(next));
  // The record gets the mark of this one line: only a line written here is an accepted decision (lib/confirm.js).
  const confirmLib = require('../lib/confirm.js');
  const record = confirmLib.recordOf(next) || {};
  record.accepted = confirmLib.packed([...confirmLib.unpacked(record.accepted), ...confirmLib.lineHashes([line])]);
  next = ex.setFrontLine(next, 'confirmed_settings', JSON.stringify(record).replace(/\$/g, '\\u0024'));
  fs.writeFileSync(file, next);
}

/** `card-status`: one transition the run makes without a commit (running, blocked by). */
function cardStatus(cwd, { plan, card: name, status }) {
  if (!plan) throw new Error('card-status needs --plan');
  const card = cardOf(fs.readFileSync(path.resolve(cwd, plan), 'utf8'), name, plan);
  setStatus(cwd, plan, card.name, status);
  return { ok: true, card: card.name, status: cardsLib.checkStatus(status) };
}

/** The `## Run status` block at the end of the plan, replaced when there is one already. */
function writeRunStatus(cwd, plan, { branch, report, date }) {
  const file = path.resolve(cwd, plan);
  const text = fs.readFileSync(file, 'utf8');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const counts = {};
  for (const c of cardsLib.parseCards(text)) {
    // A card from a plan written before statuses existed is counted by its committed or parked field.
    const k = c.status ? cardsLib.statusKind(c.status) : c.committed ? 'committed' : c.parked ? 'parked' : 'pending';
    counts[k] = (counts[k] || 0) + 1;
  }
  const block = [
    '## Run status',
    '',
    `- Date: ${date}`,
    `- Run branch: ${branch}`,
    `- Cards: ${Object.entries(counts).map(([k, n]) => `${n} ${k}`).join(', ') || 'none'}`,
    `- Report: ${report}`,
  ];
  const all = text.split(/\r?\n/);
  const at = all.findIndex((l) => /^##\s+Run status\s*$/i.test(l));
  if (at !== -1) {
    all.splice(at, sectionEnd(all, at) - at, ...block);
    fs.writeFileSync(file, all.join(eol));
  } else fs.writeFileSync(file, `${text.replace(/\s+$/, '')}${eol}${eol}${block.join(eol)}${eol}`);
  return counts;
}

/**
 * The answer of a park that was made already and whose answer was lost: the card's status is still the one that park set,
 * the commit of its branch holds this reason, and no file is left to park. Null when not: then the park has to be made.
 */
function parkedAlready(cwd, planText, card, why) {
  const branch = card.parked && card.parked.branch;
  if (!branch || !['parked', 'needs-decision'].some((kind) => String(card.status).startsWith(`${kind} ${branch};`))) return null;
  const home = homeOf(cwd, planText);
  const commit = branchCommit(home.dir, branch);
  if (!commit || !git(home.dir, ['log', '-1', '--format=%B', commit, '--']).stdout.includes(`\n\n${why}\n\nPlan: `)) return null;
  const places = [{ ...home, ...workFiles(home.dir) }, ...otherWork(cwd, planText).filter((r) => r.dir !== home.dir)];
  if (places.some((r) => leftOutOfCommit(r.dir, planText, r.all, r.name).keep.length > 0)) return null;
  return { ok: true, card: card.name, branch, commit: commit.slice(0, 12) };
}

/**
 * Park a card: its work so far, failing tests included, becomes one commit on
 * uw/parked/<feature>/<card> (built from a temporary index, so nothing is staged and no checkout
 * happens), the working tree goes back to the last good commit, and the plan's card entry records
 * the branch and the reason. The plan and the run folder are kept as they are. A branch, not a
 * stash: a stash is one positional stack, leaves new files out without -u, and is tied to no branch.
 */
// `stop`: a stop for the user that holds no decision (rule 11 ended the loop, or git failed). The card shows as
// needs-decision, but nothing is written to its `decision:` field, so `--resume` brings its work back and runs it again
// instead of a rerun that avoids the stop's text. Card v3 of the host-practice run was told its diagnosed fix was a
// decision the user had refused.
function park(cwd, { plan, card: name, feature, reasonFile = '', reason = '', needsDecision = false, stop = false }) {
  if (!plan) throw new Error('park needs --plan');
  holdFolder(cwd, { feature });
  const planText = fs.readFileSync(path.resolve(cwd, plan), 'utf8');
  const card = cardOf(planText, name, plan);
  let why = String(reason || '').trim();
  if (reasonFile) why = fs.readFileSync(path.resolve(cwd, reasonFile), 'utf8').trim();
  if (why.length < 5) throw new Error('park needs the reason: --reason-file <file> with the diagnosis (or --reason "<text>")');
  const already = parkedAlready(cwd, planText, card, why);
  if (already) return already;
  // A second park of the same card keeps the first branch: the name gets a number.
  const base = `uw/parked/${checkFeature(feature)}/${card.name}`;
  let branch = base;
  // Free in every repository of the plan: one park has one name, and it never moves or removes an earlier branch.
  const places = placesOf(cwd, planText).map((r) => r.dir);
  const taken = (name2) => places.some((dir) => git(dir, ['rev-parse', '--verify', '-q', `refs/heads/${name2}`], { allowFail: true }).status === 0);
  for (let n = 2; taken(branch); n += 1) branch = `${base}-${n}`;
  const dir = cardDir(cwd, feature, card.name);
  fs.mkdirSync(dir, { recursive: true });
  // The home repository's commit records the park; each other repository with work gets its own commit first.
  const home = homeOf(cwd, planText);
  const head = headOf(home.dir);
  const sorted = leftOutOfCommit(home.dir, planText, workFiles(home.dir).all, home.name);
  const elsewhereWork = sortedOtherWork(cwd, planText).filter((r) => r.dir !== home.dir);
  const parking = elsewhereWork.filter((r) => r.sorted.keep.length > 0);
  const heldNow = [{ dir: home.dir, sorted }, ...elsewhereWork];
  const lists = (key) => listOf(sorted, elsewhereWork, key, home.name);
  // Read before anything is deleted: a record that cannot be read stops the command.
  readFilesLog(cwd, feature);
  deleteArtifacts(home.dir, sorted.artifacts);
  for (const r of elsewhereWork) deleteArtifacts(r.dir, r.sorted.artifacts);
  logFiles(cwd, feature, card.name, 'at the park', { deleted: lists('artifacts') });
  // The commit of each other repository is made first, so that the main one can record it: unpark brings back exactly
  // those.
  const save = require('../lib/save-work.js');
  const made = new Map(parking.map((r) => [r.name, save.folderCommit(r.dir, r.sorted.keep, `${needsDecision ? 'needs decision' : stop ? 'stopped' : 'parked'}: card ${card.name} (${card.title})\n\n${why}\n\nPlan: ${fwd(path.relative(r.dir, path.resolve(cwd, plan)))}`, { stage })]));
  const recorded = `Parked-repos: ${[...made.keys()].join(', ') || 'none'}${made.size ? `\nParked-commits: ${[...made].map(([n, c]) => `${n}=${c.commit}`).join(', ')}` : ''}`;
  // The last lines record which other repositories hold work of this park.
  const saved = save.folderCommit(home.dir, sorted.keep, `${needsDecision ? 'needs decision' : stop ? 'stopped' : 'parked'}: card ${card.name} (${card.title})\n\n${why}\n\nPlan: ${fwd(path.relative(home.dir, path.resolve(cwd, plan)))}\n${recorded}`, { stage });
  const commit = saved.commit;
  // The branch of every repository is made before any file goes back. A branch that git refuses takes the others of this
  // call with it: the trees still hold all the work, so a park that is run again parks all of it under the same name.
  const refused = save.createBranches([{ dir: home.dir, commit }, ...parking.map((r) => ({ dir: r.dir, commit: made.get(r.name).commit }))], branch);
  if (refused) throw new Error(`the branch ${branch} could not be written: ${refused}`);
  fs.writeFileSync(path.join(dir, 'parked.md'), `# Parked: card ${card.name} (${card.title})\n\nBranch: ${branch} (commit ${commit.slice(0, 12)}, on ${head.slice(0, 12)})\n\n${why}\n`);
  // The whole reason on one line, not its first line: a reason that is a heading and a list must not shrink to its heading.
  // The plan lines stay short: cut at a word end, and they name parked.md, which holds the whole text.
  const short = runRules.shortReason(why, `whole text: ${rel(cwd, path.join(dir, 'parked.md'))}`);
  writePlanField(cwd, plan, card.name, 'parked', `${branch}; ${short}`);
  // A card held for a major decision the plan does not state says so, and the plan holds the decision.
  setStatus(cwd, plan, card.name, `${needsDecision || stop ? 'needs-decision' : 'parked'} ${branch}; ${short}`);
  // The decision in full (up to 4000 characters): --accept copies it into the plan's Decisions, so a short cut would accept half a sentence.
  if (needsDecision) {
    // The decision itself, which --accept copies into the plan: never the instructions around it.
    const flat = why.replace(/\s*\r?\n\s*/g, ' ');
    const within = /^cannot be done within the plan: needs decision (.*?); run --resume \S+ --accept to allow it, or change the plan\./i.exec(flat);
    writePlanField(cwd, plan, card.name, 'decision', (within ? within[1] : flat.replace(/^needs a decision the plan does not state:\s*/i, '')).slice(0, 4000));
  }
  // The run branch gets the plan's new state as its own commit, so the plan there matches git.
  const planCommit = commitPlan(cwd, plan, `plan: card ${card.name} ${needsDecision ? 'needs a decision' : stop ? 'stopped' : 'parked'}, work on ${branch}`);
  // Last, when the branches and the plan name the work: the files go back. What was staged is unstaged, also what is not
  // parked.
  unstage(home.dir);
  save.putBack(home.dir, saved);
  // The card's work in each other repository of the plan is parked there, on the branch of the same name.
  const elsewhere = [];
  for (const r of elsewhereWork) {
    unstage(r.dir);
    if (r.sorted.keep.length === 0) continue;
    save.putBack(r.dir, made.get(r.name));
    elsewhere.push({ repo: r.name, files: r.sorted.keep.length, commit: made.get(r.name).commit.slice(0, 12) });
  }
  const removed = lists('removed');
  // What the parked work changed in a held file stays in the tree with it, and the record takes the content as it is now.
  for (const r of heldNow) heldLib.hold(r.dir, r.sorted.held, 'before');
  logFiles(cwd, feature, card.name, `parked on ${branch}`, { held: lists('held'), volatile: lists('volatile'), removed });
  const dropped = droppedOf(lists);
  return { ok: true, card: card.name, branch, commit: commit.slice(0, 12), resetTo: head.slice(0, 12), ...(home.name ? { home: home.name } : {}), files: sorted.keep.length, parked: rel(cwd, path.join(dir, 'parked.md')), planCommit, ...(dropped.length ? { dropped } : {}), ...(removed.length ? { removed } : {}), ...(elsewhere.length ? { repos: elsewhere } : {}) };
}

/**
 * Bring a parked card's work back onto the current tip, uncommitted, so the build can resume at the
 * implementation with the tests it already wrote. The parked commit is applied with a three-way
 * merge. Every repository is checked, and its restore worked out, before a file of any is written: a
 * refusal leaves every tree and the plan as they were.
 */
function unpark(cwd, { plan, card: name, feature, gitVersion = installedGit() }) {
  const oldGit = oldGitReason(gitVersion);
  if (oldGit) throw refusal(`${oldGit}. ${NOTHING_BACK}`, { needs: 'git-version' });
  holdFolder(cwd, { feature });
  const planText = fs.readFileSync(path.resolve(cwd, plan), 'utf8');
  const card = cardOf(planText, name, plan);
  const home = homeOf(cwd, planText);
  const held = heldBranch(home.dir, card, feature);
  const dirty = namedIn(home.name, dirtyFiles(home.dir, planText, home.name));
  if (dirty.length > 0) throw refusal(`the working tree has uncommitted changes (${dirty.join(', ')}); commit or park them before resuming a card`, { needs: 'uncommitted', files: dirty });
  const elsewhere = heldElsewhere(cwd, planText, card.name, held);
  for (const r of elsewhere) {
    const its = namedIn(r.name, dirtyFiles(r.dir, planText, r.name));
    if (its.length > 0) throw refusal(`repository ${r.name} has uncommitted changes (${its.join(', ')}); commit or park them before resuming a card. ${NOTHING_BACK}`, { needs: 'uncommitted', files: its });
    if (branchName(r.dir) !== `uw/run/${feature}`) throw refusal(`repository ${r.name} is not on uw/run/${feature}; check it out there first. ${NOTHING_BACK}`);
  }
  const places = [home, ...elsewhere];
  const restores = [];
  try {
    for (const r of places) {
      const restore = planRestore(r.dir, held.ref);
      restores.push(restore);
      if (restore.why) {
        const where = r.dir !== home.dir ? `the parked work does not apply on the current tip of repository ${r.name}` : `card ${card.name}'s parked work does not apply on the current tip`;
        throw refusal(`${where}: ${restore.why}. ${NOTHING_BACK}`, { needs: 'conflict', files: namedIn(r.name, restore.conflicts) });
      }
    }
    restores.forEach(applyRestore);
  } finally {
    for (const r of restores) r.drop();
  }
  const tests = places.flatMap((r) => namedIn(r.name, parkedNames(r.dir, held.ref).filter((f) => require('../hooks/lib/gates.js').isTestPath(f)).map(fwd)));
  // The pack of the resumed card reads the diagnosis from this file.
  writeParkedMd(cwd, card, feature, held, home.dir);
  // The `parked:` line stays: until card-commit clears it or a new park replaces it, it is the only record of the branch
  // that holds the card's work, and a resume that is tried again after an interrupted run reads it.
  setStatus(cwd, plan, card.name, 'resumed');
  // The verify tests that passed on their first run: parked with the card, and said again when it is committed.
  let first = [];
  try {
    const read = JSON.parse(fs.readFileSync(path.join(cardDir(cwd, feature, card.name), 'verify-first.json'), 'utf8'));
    if (Array.isArray(read)) first = read.filter((x) => typeof x === 'string');
  } catch { /* the card has no such record */ }
  return { ok: true, card: card.name, from: held.branch, testFiles: tests, ...(first.length ? { verifyPassedFirst: first } : {}), ...(elsewhere.length ? { repos: elsewhere.map((r) => r.name) } : {}) };
}

const PERSON_STOP = /^needs a person: /m;
const HANDLED_STOP = /^handled by the user, needs a person: /m;
const markHandled = (text) => String(text).replace(/(?<!handled by the user, )needs a person: /g, 'handled by the user, needs a person: ');

/**
 * A card that stopped for a person is resumed, so the user handled it: each text of the card that the resumed session
 * reads says so (parked.md, the card's `parked:` line and its journal entry).
 */
function markPersonStop(cwd, plan, feature, name) {
  const parked = path.join(cardDir(cwd, feature, name), 'parked.md');
  const text = fs.readFileSync(parked, 'utf8');
  if (!PERSON_STOP.test(text)) return;
  fs.writeFileSync(parked, markHandled(text).replace('\n\n', '\n\nThe user handled this stop for a person: do not act on it again.\n\n'));
  const card = cardOf(fs.readFileSync(path.resolve(cwd, plan), 'utf8'), name, plan);
  if (card.parked) writePlanField(cwd, plan, card.name, 'parked', `${card.parked.branch}; ${markHandled(card.parked.reason)}`);
  const journal = path.join(runDir(cwd, feature), 'journal.md');
  if (!fs.existsSync(journal)) return;
  const all = lines(fs.readFileSync(journal, 'utf8'));
  const entries = journalEntries(all.join('\n'));
  const marked = all.map((line, i) => {
    const own = entries.filter((e) => e.start <= i).pop();
    return own && own.card === card.name ? markHandled(line) : line;
  });
  fs.writeFileSync(journal, marked.join('\n'));
}

/**
 * Give up a card. Its held branches stay as they are; the plan and `dropped.json` of the run name them and their files.
 * No run builds the card again, or a card that depends on it, and nothing waits for them.
 */
function dropCard(cwd, { plan, card: name, feature }) {
  if (!plan) throw new Error('drop-card needs --plan');
  checkFeature(feature);
  holdFolder(cwd, { feature });
  const planText = fs.readFileSync(path.resolve(cwd, plan), 'utf8');
  const all = cardsLib.parseCards(planText);
  const card = cardOf(planText, name, plan);
  if (card.committed || cardsLib.statusKind(card.status) === 'committed') return { ok: false, reason: `card ${card.name} is ${card.committed === 'verified' ? 'verified' : 'committed'}, so it cannot be dropped` };
  if (cardsLib.statusKind(card.status) === 'dropped') return { ok: true, card: card.name, already: true };
  const places = placesOf(cwd, planText);
  if (/^(running|resumed)\b/.test(card.status || '')) {
    const dirty = places.flatMap((r) => namedIn(r.name, dirtyFiles(r.dir, planText, r.name)));
    if (dirty.length > 0) return { ok: false, needs: 'uncommitted', files: dirty, reason: `card ${card.name} is ${card.status}, and the uncommitted changes (${dirty.join(', ')}) can be its work: park the card first, then drop it` };
  }
  // Everything the drop needs is read before the plan changes: a damaged record stops it with the plan as it was.
  const record = path.join(runDir(cwd, feature), 'dropped.json');
  let earlier;
  try {
    earlier = runRecords.readList(record);
  } catch (err) {
    return { ok: false, needs: 'record', reason: `${err.message}, so card ${card.name} is not dropped and the plan is unchanged. Repair or move the file, then drop the card again` };
  }
  const branches = [];
  const files = [];
  for (const r of places) {
    const found = git(r.dir, ['for-each-ref', '--format=%(refname)', `refs/heads/uw/parked/${feature}/`]).stdout.split(/\r?\n/).map((x) => x.replace(/^refs\/heads\//, ''));
    for (const branch of found.filter((b) => parkName(b, feature, card.name) && isParkOf(r.dir, b, card.name)).sort()) {
      branches.push(...namedIn(r.name, [branch]));
      files.push(...namedIn(r.name, parkedNames(r.dir, `refs/heads/${branch}`).map(fwd)).filter((f) => !files.includes(f)));
    }
  }
  writePlanField(cwd, plan, card.name, 'parked', null);
  writePlanField(cwd, plan, card.name, 'decision', null);
  setStatus(cwd, plan, card.name, `dropped; ${branches.length ? `held work stays on ${branches.join(', ')} (files: ${files.join(', ')})` : 'no held work'}`);
  const gone = cardsLib.goneCards(cardsLib.parseCards(fs.readFileSync(path.resolve(cwd, plan), 'utf8')));
  const blocked = all.map((c) => c.name).filter((n) => n !== card.name && gone.has(n) && gone.get(n).root === card.name);
  for (const n of blocked) setStatus(cwd, plan, n, `blocked by ${gone.get(n).on}`);
  writeJson(record, [...earlier, { card: card.name, branches, files, blocked, at: new Date().toISOString() }], 1);
  const planCommit = commitPlan(cwd, plan, `plan: card ${card.name} dropped`);
  return { ok: true, card: card.name, branches, files, blocked, record: rel(cwd, record), planCommit };
}

/** The path of the one plan file a command was given, from the top of the folder; anything else is refused by name. */
function planFileOf(cwd, given, command = 'commit-plan', takes = 'commits one plan file of this repository and nothing else') {
  const no = (why) => {
    throw refusal(`--plan "${given}" ${why}: ${command} ${takes}`);
  };
  if (!given) throw new Error(`${command} needs --plan`);
  const root = fs.realpathSync(cwd);
  const full = path.resolve(root, given);
  const inside = fwd(path.relative(root, full));
  if (!inside || inside === '..' || inside.startsWith('../') || path.isAbsolute(inside)) no('is outside the repository');
  if (!/^PLAN-[^*?[\]]+\.md$/.test(path.basename(full))) no('is not the name of a plan file (PLAN-<name>.md)');
  if (inside.split('/').some((part) => part === '.git' || part === '.ultimate-workflow')) no('is in a folder that is not committed');
  const entry = lstatOrNull(full);
  if (!entry || !entry.isFile()) no('is not a regular file that exists (a folder or a link is refused)');
  if (fs.realpathSync(full) !== full) no('is reached through a link');
  return inside;
}

/** `commit-plan`: one commit that holds the plan file and nothing else, when the commit check allows it. */
function commitPlanFile(cwd, { plan }) {
  if (plan) holdFolder(cwd, { plan });
  const file = planFileOf(cwd, plan);
  const literal = (args, opts) => git(cwd, ['--literal-pathspecs', ...args], opts);
  if (git(cwd, ['check-ignore', '-q', '--', file], { allowFail: true }).status === 0) return { ok: false, reason: `${file} is ignored by git` };
  const tracked = literal(['ls-files', '--error-unmatch', '--', file], { allowFail: true }).status === 0;
  if (tracked && literal(['diff', '--quiet', 'HEAD', '--', file], { allowFail: true }).status === 0) return { ok: true, committed: false, reason: 'the plan did not change' };
  const gates = require('../hooks/lib/gates.js');
  const stateLib = require('../hooks/lib/state.js');
  let check = { outcome: 'exempt', why: 'gates off (ULTIMATE_WORKFLOW_GATES)', missing: [] };
  let notices = [];
  if (stateLib.gatesEnabled(process.env)) {
    const verdict = gates.commitGate(require('./experts.js').planCommitEvidence(cwd, file));
    check = gates.checkRecord(verdict);
    notices = [...(verdict.notices || []), ...(verdict.warnings || [])];
    stateLib.writeCommitStamp(cwd, check);
    if (!verdict.allow) return { ok: false, gate: verdict.missing[0].kind, reason: verdict.reason, check };
  }
  if (!tracked) literal(['add', '--', file]);
  const made = git(cwd, ['--literal-pathspecs', 'commit', '-q', '-F', '-', '--', file], { input: `plan: ${path.basename(file)}\n\nPlan: ${file}`, allowFail: true });
  if (made.status !== 0) {
    if (!tracked) literal(['rm', '-q', '--cached', '--', file], { allowFail: true });
    return { ok: false, reason: `git commit failed: ${(made.stderr || made.stdout || '').trim().split(/\r?\n/)[0]}` };
  }
  return { ok: true, committed: true, commit: headOf(cwd).slice(0, 12), check, ...(notices.length ? { notices } : {}) };
}

/** The lessons file that the implementer wrote, when it is there and says something; else ''. */
function lessonsSource(cwd, file) {
  try {
    return file && fs.readFileSync(path.resolve(cwd, file), 'utf8').trim() ? file : '';
  } catch {
    return '';
  }
}

/** Append a card's lessons to the run journal, holding it to its size rule. */
function journalAdd(cwd, { feature, card, from, status = '', at = new Date().toISOString() }) {
  if (!cardsLib.NAME.test(String(card || ''))) throw new Error('journal add needs --card');
  const text = fs.readFileSync(path.resolve(cwd, from), 'utf8').replace(/^﻿/, '').trim();
  const body = lines(text).filter((l) => l.trim() !== '').map((l) => (/^\s*[-*]\s/.test(l) ? l.trim() : `- ${l.trim()}`));
  if (body.length === 0) throw new Error(`${from} is empty: a card with nothing to say writes one line saying so`);
  // A size limit warns and never stops a run: the entry keeps its first lines and says so.
  const tooLong = body.length > JOURNAL_CARD_LINES ? `${body.length} lines for card ${card}; a journal entry is at most ${JOURNAL_CARD_LINES}, so only the first ${JOURNAL_CARD_LINES} were kept` : '';
  if (tooLong) body.length = JOURNAL_CARD_LINES;
  const file = path.join(runDir(cwd, feature), 'journal.md');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const existing = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : `# Run journal: ${feature}\n\nLessons from each card of this run, for the cards after it. Not committed; harvest reads it at the end.\n`;
  // One entry for each card.
  const all = lines(existing);
  const heads = journalEntries(existing);
  const mine = heads.map((e, i) => ({ ...e, end: i + 1 < heads.length ? heads[i + 1].start : all.length })).filter((e) => e.card === card);
  let earlier = '';
  const lastPark = [...mine].reverse().find((e) => /\(parked\)/.test(all[e.start]));
  if (lastPark) {
    const when = (/(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})/.exec(all[lastPark.start]) || [])[1] || '';
    const first = all.slice(lastPark.start + 1, lastPark.end).find((l) => /^\s*[-*]\s/.test(l) && !/^\s*[-*]\s+Earlier attempt, parked/.test(l));
    if (first) earlier = `- Earlier attempt, parked${when ? ` ${when}` : ''}: ${first.replace(/^\s*[-*]\s+/, '').slice(0, 300)}\n`;
  }
  for (const e of [...mine].reverse()) all.splice(e.start, e.end - e.start);
  const kept = mine.length > 0 ? all.join('\n') : existing;
  const entry = `\n## ${card}${status ? ` (${status})` : ''} ${at.slice(0, 16)}\n\n${earlier}${body.join('\n')}\n`;
  const next = `${kept.replace(/\s+$/, '')}\n${entry}`;
  fs.writeFileSync(file, next);
  const count = lines(next).length;
  const entries = journalEntries(next);
  return { ok: true, card, journal: rel(cwd, file), lines: count, ...(mine.length > 0 ? { replaced: mine.length } : {}), ...(tooLong ? { warning: tooLong } : {}), ...(count > JOURNAL_MAX_LINES ? { overLimit: true, oldest: entries.slice(0, Math.max(1, entries.length - 3)).map((e) => e.card) } : {}) };
}

/**
 * `journal add`, then, when the journal is over its limit, `journal compact` of its oldest entry with a one-line summary that
 * code makes (the first line of that entry). `text` is the entry when no file is given.
 */
function journalClose(cwd, { feature, card, from = '', text = '', status = '' }) {
  let source = from;
  if (!source) {
    const dir = cardDir(cwd, feature, card);
    fs.writeFileSync(path.join(dir, 'journal.txt'), `${String(text).trim()}\n`);
    source = rel(cwd, path.join(dir, 'journal.txt'));
  }
  const added = journalAdd(cwd, { feature, card, from: source, status });
  if (!added.overLimit) return added;
  const oldest = added.oldest[0];
  try {
    const all = lines(fs.readFileSync(path.join(runDir(cwd, feature), 'journal.md'), 'utf8'));
    const at = journalEntries(all.join('\n')).find((e) => e.card === oldest);
    const first = (all.slice(at.start + 1).find((l) => /^\s*[-*]\s/.test(l)) || '- (no lines)').replace(/^\s*[-*]\s+/, '').slice(0, 200);
    const file = path.join(cardDir(cwd, feature, card), 'summary.txt');
    fs.writeFileSync(file, `- ${first}\n`);
    journalCompact(cwd, { feature, card: oldest, from: rel(cwd, file) });
    return { ...added, compacted: oldest };
  } catch (err) {
    return { ...added, compactError: err.message };
  }
}

function journalEntries(text) {
  const out = [];
  lines(text).forEach((l, i) => {
    const m = /^##\s+(\S+)/.exec(l);
    if (m) out.push({ card: m[1], start: i });
  });
  return out;
}

/** Replace one card's journal entry with a summary of it: the oldest are summarised, never dropped. */
function journalCompact(cwd, { feature, card, from }) {
  const file = path.join(runDir(cwd, feature), 'journal.md');
  const text = fs.readFileSync(file, 'utf8');
  const summary = lines(fs.readFileSync(path.resolve(cwd, from), 'utf8')).filter((l) => l.trim() !== '').map((l) => (/^\s*[-*]\s/.test(l) ? l.trim() : `- ${l.trim()}`));
  if (summary.length === 0 || summary.length > 3) throw new Error('a summary of a journal entry is one to three lines');
  const all = lines(text);
  const entries = journalEntries(text);
  const at = entries.findIndex((e) => e.card === card);
  if (at === -1) throw new Error(`the journal has no entry for card ${card}`);
  const end = at + 1 < entries.length ? entries[at + 1].start : all.length;
  const head = all[entries[at].start].replace(/\s*\(summarised\)$/, '');
  all.splice(entries[at].start, end - entries[at].start, `${head} (summarised)`, '', ...summary, '');
  fs.writeFileSync(file, all.join('\n'));
  return { ok: true, card, lines: all.length };
}

/**
 * Rule 24: the latest test record of a folder when only its age is against it: it passed, and the files changed after
 * it. Null when there is none, when the latest run failed, or when it is of the files as they are.
 */
function outOfDateRecord(dir, now) {
  const latest = ['verify.json', 'verify-related.json'].map((name) => jsonFile(path.join(dir, '.ultimate-workflow', name))).filter(Boolean).sort((a, b) => String(a.at).localeCompare(String(b.at))).pop();
  return latest && latest.passed === true && latest.fingerprint !== now ? latest : null;
}

/**
 * Whether the tests of this card passed on the files as they are, at this commit: the record that verify.js wrote for
 * the card's own targeted file, in one of the repositories of the plan.
 */
function passedHere(cwd, planText, feature, card) {
  const own = path.join(cardDir(cwd, feature, card), 'targeted.txt');
  return placesOf(cwd, planText).some((r) => {
    const record = jsonFile(path.join(r.dir, '.ultimate-workflow', 'verify-related.json'));
    if (!record || record.passed !== true || !record.targeted || !fs.existsSync(own) || !fs.existsSync(record.targeted)) return false;
    return fs.realpathSync(record.targeted) === fs.realpathSync(own) && record.head === headOf(r.dir) && record.fingerprint === require('./experts.js').testFingerprint(r.dir);
  });
}

/**
 * Commit a finished card. The checks are the commit gates' own predicates (G7: a passing full run
 * covers these exact changes; G6: the experts reviewed them and no blocking finding is open),
 * run here before anything is staged, because staging new files changes the fingerprint they are
 * judged on. Then every change except the plugin's folder and the plans is committed, the plan's
 * card entry gets `committed:`, and the handoff is written from the commit. A commit of a fix on a card that is
 * committed already leaves the card's line as it is, so it keeps naming the commit that did the card's work.
 */
function cardCommit(cwd, { plan, card: name, feature, claimed = [], fullAtEnd = false, testReasons = '', retried = false, extraFiles = '' }) {
  if (!plan) throw new Error('card-commit needs --plan');
  holdFolder(cwd, { feature });
  const gates = require('../hooks/lib/gates.js');
  const stateLib = require('../hooks/lib/state.js');
  const expertsLib = require('./experts.js');
  const planText = fs.readFileSync(path.resolve(cwd, plan), 'utf8');
  const card = cardOf(planText, name, plan);
  checkFeature(feature);
  // Rule 25: a list of extra files that cannot be read is not an empty list. It is read before anything is staged.
  let extra = [];
  if (extraFiles) {
    extra = jsonFile(path.resolve(cwd, extraFiles));
    if (!Array.isArray(extra) || !extra.every((x) => x && x.file)) return { ok: false, card: card.name, reason: `the list of extra files (${extraFiles}) is missing or is not a list of files, so nothing is committed: the report must name each extra file of the fix` };
  }
  // Rule 24: the one retry is said in the report, also when it is refused again.
  if (retried) recordNotes(cwd, feature, card.name, { commit: [`${wordsOf(24)}: the test result was out of date, so the tests ran again and the commit was tried one more time`] });
  // A run folder that is no repository (a workspace of several) commits only in its repositories.
  const mainRepo = reposLib.isRepo(cwd);
  const branch = mainRepo ? branchName(cwd) : `uw/run/${feature}`;
  if (branch !== `uw/run/${feature}`) return { ok: false, card: card.name, reason: `the run commits only on uw/run/${feature}, and HEAD is ${branch}` };
  // The card's uncommitted work in the other repositories of the plan. Each needs a passing test record for
  // exactly its changes (verify.js --repo <name>), and everything is checked before anything is committed anywhere.
  const elsewhere = sortedOtherWork(cwd, planText);
  // A repository with only volatile files and unchanged artifacts gets no commit, and needs no test record.
  const committing = elsewhere.filter((r) => r.sorted.keep.length > 0);
  for (const r of elsewhere.filter((x) => x.sorted.keep.length + x.sorted.artifacts.length > 0)) {
    if (branchName(r.dir) !== `uw/run/${feature}`) return { ok: false, card: card.name, reason: `repository ${r.name} is not on uw/run/${feature}, so the card cannot be committed there. Nothing was committed in any repository.` };
  }
  // A held file that changed since it was held now has work of this commit in it, mixed with edits no commit may take:
  // neither part can be committed alone.
  const mixed = placesOf(cwd, planText).flatMap((r) => namedIn(r.name, [...heldLib.read(r.dir)].filter(([f, e]) => heldLib.stateOf(r.dir, f) !== e.state).map(([f]) => f)));
  if (mixed.length > 0) return { ok: false, card: card.name, reason: `${mixed.join(', ')} held uncommitted edits before this work and changed since, so the old edits cannot be told apart from the new ones. Commit or discard the file yourself. Nothing was committed in any repository.` };

  // Read only when there is another repository: a plan with one repository takes the path it always took.
  const mainEmpty = !mainRepo || (committing.length > 0 && leftOutOfCommit(cwd, planText, workFiles(cwd).all).keep.length === 0);
  // Rule 24: what is refused only because its test result is out of date is named in `outOfDate`, for the one retry.
  const stale = [];
  let staleRefusal = null;
  if (stateLib.gatesEnabled(process.env)) {
    for (const r of committing) {
      const readRec = (name) => jsonFile(path.join(r.dir, '.ultimate-workflow', name));
      const now = expertsLib.testFingerprint(r.dir);
      const covers = (rec) => Boolean(rec && rec.passed === true && rec.fingerprint === now);
      // verify.js writes no record for a change that needs no test (documentation only): the same question, asked here.
      // A full run counts by the one coverage answer, with this repository's commands of the plan.
      let ev = null;
      try {
        ev = expertsLib.testsEvidence(r.dir, undefined, '', expertsLib.planCommands(cwd, plan, r.name), { run: true });
      } catch {}
      const needsNone = Boolean(ev && ev.skip);
      const fullCovers = Boolean(ev && ev.coverage && ev.coverage.covers);
      if (ev && !needsNone && ev.ignoredOverride) recordNotes(cwd, feature, card.name, { commit: [`repository ${r.name}: ${require('../lib/holds.js').rowOf(28).user}: ${require('../lib/coverage.js').OVERRIDE_IGNORED} (${ev.ignoredOverride})`] });
      if (!needsNone && !(fullCovers || (fullAtEnd && covers(readRec('verify-related.json'))))) {
        const refusal = { ok: false, card: card.name, gate: 'G7', repo: r.name, reason: `Gate G7: no passing test run covers the changes in repository ${r.name}. Run \`verify.js --plan ${fwd(plan)} --repo ${r.name}${fullAtEnd ? '' : ' --full'}\` once, then commit again. Nothing was committed in any repository.` };
        const old = fullAtEnd ? outOfDateRecord(r.dir, now) : null;
        if (!old) return refusal;
        stale.push({ repo: r.name, command: old.command });
        staleRefusal = staleRefusal || refusal;
      }
    }
  }
  // The one commit decision, the same as the hook asks. Off means off: the check is recorded as exempt.
  let check = { outcome: 'exempt', why: 'gates off (ULTIMATE_WORKFLOW_GATES)', missing: [] };
  if (mainEmpty) check = { outcome: 'exempt', why: mainRepo ? 'no change in the main repository; the other repositories have their own test records' : 'the run folder is no repository; each repository has its own test record', missing: [] };
  else if (stateLib.gatesEnabled(process.env)) {
    // A stale memory index is no reason to refuse: it is regenerated below and committed with the card.
    const ev = expertsLib.commitEvidence(cwd, path.resolve(cwd, plan), undefined, { stage: 'feature', script: 'verify.js', staleIndexOk: true, deferExperts: true, run: true, fullAtEnd });
    if (ev.confirmation && Array.isArray(ev.confirmation.settingsChanged) && listIsTheRecords(cwd, planText)) ev.confirmation.settingsChanged = ev.confirmation.settingsChanged.filter((k) => k !== 'known_failures');
    const g = gates.commitGate(ev);
    check = gates.checkRecord(g);
    stateLib.writeCommitStamp(cwd, check);
    // What the commit check said beside its verdict goes to the report of the run.
    const said = [...(g.notices || []), ...(g.warnings || [])].map((w) => String((w && w.text) || w));
    recordNotes(cwd, feature, card.name, { commit: said });
    // Nobody watches the run: a check that cannot be made parks the card, where by hand it lets the commit through.
    if (g.outcome === 'could-not-check') return { ok: false, card: card.name, gate: 'could-not-check', reason: `could not check this commit: ${g.why}`, check };
    if (!g.allow) {
      const kinds = (g.missing || []).map((m) => m.kind);
      const old = fullAtEnd && kinds.length === 1 && kinds[0] === 'tests' && ev.tests && ev.tests.command && ev.tests.hash ? outOfDateRecord(cwd, ev.tests.hash) : null;
      return { ok: false, card: card.name, gate: kinds.includes('tests') ? 'G7' : kinds.includes('memory') ? 'memory' : kinds.includes('experts') ? 'G6' : 'confirmation', reason: g.reason, check, ...(old ? { outOfDate: [...stale, { repo: '', command: old.command }] } : {}) };
    }
    if (staleRefusal) return { ...staleRefusal, outOfDate: stale };
    if (ev.staleIndex) {
      try {
        memoryLib.cli(['index', '--root', memoryLib.rootOfPlan(planText) || '.'], cwd, () => {}, (m) => { throw new Error(m); });
      } catch (err) {
        // Rule 31: a memory problem that cannot be repaired is a warning in the report, and the card is committed.
        recordNotes(cwd, feature, card.name, { commit: [...said, `${require('../lib/holds.js').rowOf(31).user}: the memory index could not be rebuilt: ${err.message}`] });
      }
    }
  }
  // Also when the main repository has no change of its own to check.
  if (staleRefusal) return { ...staleRefusal, outOfDate: stale };
  const before = mainRepo ? headOf(cwd) : '';
  // After the gate: the memory index it regenerates is one of the files.
  const sorted = mainRepo ? leftOutOfCommit(cwd, planText, workFiles(cwd).all) : { keep: [], held: [], volatile: [], artifacts: [], removed: [] };
  const files = sorted.keep;
  // Rule 15: a manifest that is not a valid file of its kind is never committed. Code asks here, whatever the run was told.
  const manifests = require('../lib/manifests.js');
  const brokenFiles = [{ name: '', dir: cwd, keep: files }, ...committing.map((r) => ({ name: r.name, dir: r.dir, keep: r.sorted.keep }))].flatMap((r) => namedIn(r.name, r.keep.filter((f) => {
    const full = path.join(r.dir, f);
    if (!manifests.MANIFEST.test(f) || gates.isTestPath(f) || !fs.existsSync(full) || notAFile(full)) return false;
    return Boolean(manifests.brokenByChange(f, textsBefore(r.dir, f), fs.readFileSync(full, 'utf8')));
  })));
  if (brokenFiles.length > 0) return { ok: false, card: card.name, reason: `${brokenFiles.join(', ')}: the dependency manifest is broken, so it is not committed. Repair it. Nothing was committed in any repository.` };
  // Rule 24: the tests of the retry ran after the checks of rules 15 to 20, and a test run can write a file. Code judges
  // what this commit takes once more. The notes of the first check stay: no feature is given, so nothing is rewritten.
  if (retried) {
    const takes = [...files, ...committing.flatMap((r) => namedIn(r.name, r.sorted.keep))];
    const { major } = detectDecisions(cwd, { plan, card: card.name, files: takes });
    if (major.length > 0) return { ok: false, card: card.name, major, reason: `needs a decision the plan does not state:\n${major.map((d) => `- ${d.kind}: ${d.what}`).join('\n')}` };
  }
  const lists = (key) => listOf(sorted, elsewhere, key);
  const dropped = droppedOf(lists);
  // The artifacts are deleted, and nothing that is left out stays staged. A file record that cannot be read stops here.
  readFilesLog(cwd, feature);
  for (const r of [...(mainRepo ? [{ dir: cwd, sorted }] : []), ...elsewhere]) {
    deleteArtifacts(r.dir, r.sorted.artifacts);
    unstage(r.dir, r.sorted.keep);
  }
  logFiles(cwd, feature, card.name, 'at the commit', { deleted: lists('artifacts') });
  if (files.length === 0 && committing.length === 0) {
    // A verify card that only runs tests that exist changes no file. Its tests and checks passed, so it is done
    // with no commit: `status: verified` and `committed: verified` in the plan. A task card is done the same way when
    // no file at all is changed and its own tests passed at this commit.
    const verifies = /^v\d*$/.test(card.name) || cardsLib.parseNeeds(planText).map.some((m) => (m.verify || []).includes(card.name));
    const nothing = { ok: false, card: card.name, reason: 'nothing to commit: the card changed no file' };
    if (card.committed) return nothing;
    if (!verifies) {
      const left = lists('volatile');
      if (left.length > 0) return { ...nothing, reason: `nothing to commit: the card changed only ${left.join(', ')}, which volatile_paths of the plan leaves out of the commit` };
      if (!passedHere(cwd, planText, feature, card.name)) return { ...nothing, reason: `${nothing.reason}, and no passing run of its own tests at this commit is on record` };
    }
    setStatus(cwd, plan, card.name, 'verified');
    writePlanField(cwd, plan, card.name, 'committed', 'verified');
    if (card.parked) writePlanField(cwd, plan, card.name, 'parked', null);
    if (card.decision) writePlanField(cwd, plan, card.name, 'decision', null);
    return { ok: true, card: card.name, verified: true, commit: '', files: [], check };
  }
  const isFix = Boolean(card.committed);
  const msg = `${isFix ? `fix on card ${card.name}` : `card ${card.name}`}: ${card.title}\n\nPlan: ${fwd(plan)}\nRun: uw/run/${feature}`;
  // The other repositories first, the main one last: its commit holds the plan with the card's status. Two commits
  // are not one step: when a later one fails, nothing is undone, and the answer says which repository has a commit.
  const done = [];
  const has = () => (done.length ? ` Already committed, and not undone: ${done.map((d) => `repository ${d.repo} ${d.commit}`).join(', ')}.` : '');
  // Rule 12: each changed test is found in what each commit takes, while it is staged.
  const testChanges = [];
  const findTestChanges = (places) => testChanges.push(...testChangesOf(cwd, { card: card.name, feature, places, reasonsFile: testReasons, planText }).map((c) => (isFix ? { ...c, fix: true } : c)));
  for (const r of committing) {
    const was = headOf(r.dir);
    stage(r.dir, r.sorted.keep);
    findTestChanges([r]);
    const c = git(r.dir, ['commit', '-q', '-F', '-'], { input: msg, allowFail: true });
    if (c.status !== 0) return { ok: false, card: card.name, reason: `git commit failed in repository ${r.name}: ${(c.stderr || c.stdout || '').trim().split(/\r?\n/)[0]}.${has()}`, ...(done.length ? { partial: done } : {}) };
    const is = headOf(r.dir);
    done.push({ repo: r.name, dir: fwd(r.dir), commit: is.slice(0, 12), range: `${was}..${is}` });
    // At once: what this repository holds now is on record, also when a later commit fails.
    recordTestChanges(cwd, feature, testChanges);
  }
  // The plan goes into the card's own commit with the card's new status (and every earlier card's
  // sha, written after their commits), so the plan on the run branch matches git. A commit cannot
  // hold its own sha, so this card's sha is written after it and lands with the next commit.
  const doneWord = 'committed';
  if (!isFix) setStatus(cwd, plan, card.name, doneWord);
  if (card.parked) writePlanField(cwd, plan, card.name, 'parked', null);
  // A card held for a decision and then done within the plan: the decision was not taken.
  if (card.decision) writePlanField(cwd, plan, card.name, 'decision', null);
  let staged = false;
  if (mainRepo) {
    stage(cwd, files);
    findTestChanges([{ name: '', dir: cwd }]);
    const planRel = fwd(path.relative(cwd, path.resolve(cwd, plan)));
    if (git(cwd, ['check-ignore', '-q', '--', planRel], { allowFail: true }).status !== 0) git(cwd, ['add', '--', planRel], { allowFail: true });
    // A card that changed only another repository, in a project whose plan is not in git: nothing is staged here.
    staged = git(cwd, ['diff', '--cached', '--quiet'], { allowFail: true }).status !== 0;
  }
  if (staged) {
    const commit = git(cwd, ['commit', '-q', '-F', '-'], { input: msg, allowFail: true });
    if (commit.status !== 0) return { ok: false, card: card.name, reason: `git commit failed${done.length ? ' in the main repository' : ''}: ${(commit.stderr || commit.stdout || '').trim().split(/\r?\n/)[0]}.${has()}`, ...(done.length ? { partial: done } : {}) };
  }
  const after = mainRepo ? headOf(cwd) : '';
  recordTestChanges(cwd, feature, testChanges);
  // The plan's card line holds the commit of each repository: `committed: 1a2b3c4 demo=5d6e7f8`.
  // With nothing staged here, HEAD is the commit before this card: the card has no commit in the main repository, and
  // its line names only the repositories that have one.
  const mine = staged ? after.slice(0, 12) : '';
  if (!isFix) {
    writePlanField(cwd, plan, card.name, 'committed', [mine, ...done.map((d) => `${d.repo}=${d.commit}`)].filter(Boolean).join(' '));
    setStatus(cwd, plan, card.name, mine ? `${doneWord} ${mine}` : doneWord);
  }
  const removed = lists('removed');
  logFiles(cwd, feature, card.name, 'commit', { held: lists('held'), volatile: lists('volatile'), removed });
  const h = handoff(cwd, { card: card.name, feature, range: mainRepo ? `${before}..${after}` : '', claimed, others: done });
  // Rule 25: the extra files of a fix of the full run, each with its reason, on record for the report and the review.
  recordExtraFiles(cwd, feature, extra);
  return { ok: true, card: card.name, commit: mine, files: h.files, handoff: h.handoff, missingClaims: h.missingClaims, check, ...(extra.length ? { extraFiles: extra } : {}), ...(testChanges.length ? { testChanges } : {}),...(dropped.length ? { dropped } : {}), ...(removed.length ? { removed } : {}), ...(done.length ? { repos: done.map((d) => ({ repo: d.repo, commit: d.commit })) } : {}) };
}

/**
 * The commit answer of a card that the run branch holds already: its newest commit since the run's base, in each
 * repository of the run; `verified` for a verify card that the plan closed with no commit. Null when there is neither,
 * or when a file of the card's paths or of those commits is uncommitted: that work still has to be committed.
 */
function committedAlready(cwd, { plan, card: name, feature }) {
  if (!plan) return null;
  holdFolder(cwd, { feature });
  const planText = fs.readFileSync(path.resolve(cwd, plan), 'utf8');
  const card = cardOf(planText, name, plan);
  const record = runRecord(cwd, feature);
  if (!record) return null;
  const commits = [];
  const committed = [];
  const open = [];
  for (const r of recordedPlaces(cwd, record)) {
    const base = r.name ? record.repos[r.name].base : record.workBase;
    if (!base) continue;
    open.push(...namedIn(r.name, leftOutOfCommit(r.dir, planText, workFiles(r.dir).all, r.name).keep));
    const found = git(r.dir, ['log', '-z', '--format=%H%n%B', `${base}..HEAD`]).stdout.split('\0').map(lines).find(([, subject = '', ...body]) => (subject.startsWith(`card ${card.name}: `) || subject.startsWith(`fix on card ${card.name}: `)) && body.includes(`Run: uw/run/${feature}`));
    if (!found) continue;
    commits.push({ repo: r.name, commit: found[0].slice(0, 12) });
    committed.push(...namedIn(r.name, namesOf(r.dir, ['diff-tree', '-r', '--no-commit-id', '--name-only', '--no-renames', '-z', found[0], '--', '.', ...EXCLUDES])));
  }
  const verified = commits.length === 0 && card.committed === 'verified';
  if (commits.length === 0 && !verified) return null;
  if (open.some((f) => committed.includes(f) || cardsLib.covers(card.paths, f))) return null;
  if (verified) return { ok: true, card: card.name, verified: true, commit: '', files: [] };
  const main = commits.find((c) => !c.repo);
  const repos = commits.filter((c) => c.repo);
  const handoffFile = path.join(cardDir(cwd, feature, card.name), 'handoff.md');
  return { ok: true, card: card.name, commit: main ? main.commit : '', files: committed.length, ...(fs.existsSync(handoffFile) ? { handoff: rel(cwd, handoffFile) } : {}), ...(repos.length ? { repos } : {}) };
}

/** Create uw/run/<feature> from the current tip and check it out; reuse it when HEAD is already on it. */
function runBranch(cwd, { feature }) {
  const branch = `uw/run/${checkFeature(feature)}`;
  const current = branchName(cwd);
  if (current === branch) return { ok: true, branch, created: false, base: headOf(cwd).slice(0, 12) };
  if (git(cwd, ['rev-parse', '--verify', '-q', `refs/heads/${branch}`], { allowFail: true }).status === 0) {
    return { ok: false, branch, reason: `${branch} already exists and is not checked out: a run with this feature name started before. Resume it with --resume, or choose another feature name` };
  }
  const base = headOf(cwd);
  git(cwd, ['switch', '-q', '-c', branch]);
  return { ok: true, branch, created: true, from: current, base: base.slice(0, 12) };
}

/** The newest commit at or before `rev` that changed the work: lesson commits and plan commits are passed over. */
function workOf(dir, rev) {
  let at = rev;
  for (let parent; (parent = noWorkParent(dir, at)); ) at = parent;
  return at;
}

/** Whether the committed files of a folder are those of commit `sha`; the plans, the lessons and the plugin's folder do not count. */
const sameWork = (dir, sha) => Boolean(sha) && git(dir, ['diff', '--quiet', workOf(dir, String(sha)), workOf(dir, 'HEAD'), '--', '.', ...EXCLUDES], { allowFail: true }).status === 0;

/**
 * The one coverage answer (lib/coverage.js) for the full run of one folder of the run, with the commands the plan gives
 * that repository. `isCurrent` says which commit a record may be of; by default the commit now. The user's override is
 * for commits by hand: the run passes none, and `ignoredOverride` names one it found for this tree.
 * `{ record, covers, reason, ignoredOverride? }`.
 */
function fullCoverage(dir, { mainCwd = dir, plan = '', repo = '', isCurrent = null } = {}) {
  const expertsLib = require('./experts.js');
  const record = require('../hooks/verify.js').readRecord(dir);
  const head = headOf(dir, { allowFail: true });
  let hash = '';
  try {
    hash = expertsLib.testFingerprint(dir);
  } catch {
    return { record, covers: false, reason: 'the working tree could not be read' };
  }
  const commands = expertsLib.planCommands(mainCwd, plan, repo);
  const { fullRunCovers } = require('../lib/coverage.js');
  const current = isCurrent || ((sha) => sha === head);
  const answer = fullRunCovers({ record, hash, head, isCurrent: current, testCommand: commands.test, checkCommand: commands.check });
  const found = expertsLib.readOverride(dir);
  const ignored = found ? fullRunCovers({ hash, head, isCurrent: current, testCommand: commands.test, override: found }).overridden : '';
  return { record, ...answer, ...(ignored ? { ignoredOverride: ignored } : {}) };
}

/** Whether the last full run covers the folder as it is now: the plans committed after it do not count. */
function fullProven(dir, { mainCwd = dir, plan = '', repo = '' } = {}) {
  try {
    return fullCoverage(dir, { mainCwd, plan, repo, isCurrent: (sha) => sameWork(dir, sha) });
  } catch {
    return { covers: false, reason: 'the record could not be checked' };
  }
}

/**
 * The HEAD now, and what run.json (next to the run's base) recorded of the last review and harvest:
 * the HEAD the review covered and the HEAD the harvest covered. They are recorded apart, so the half
 * that failed is run again: `record` with `review` or `harvest` moves that head only, and with
 * neither it moves both.
 */
function runState(cwd, { feature, record, review, harvest, open, holdReview = '' }) {
  const file = path.join(runDir(cwd, feature), 'run.json');
  const saved = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  // A run folder that is no repository has no head of its own; its repositories have theirs (`repoHeads`).
  const head = reposLib.isRepo(cwd) ? headOf(cwd).slice(0, 12) : '';
  // The other repositories of the run. `reposMoved` says that one of them has commits the last review did not
  // cover, so a resume reviews again though the main repository did not move.
  const repoHeads = {};
  for (const [name, r] of Object.entries(saved.repos || {})) repoHeads[name] = headOf(r.dir, { allowFail: true }).slice(0, 12);
  const reposMoved = Object.keys(repoHeads).some((n) => repoHeads[n] !== ((saved.repoHeads || {})[n] || ''));
  const write = (next) => writeJson(file, { ...saved, feature, ...next }, 2);
  // A complete review that only blocking findings keep from being recorded is saved. A resume on the same committed work
  // records it again and does not review again: a dismissal is keyed on the words of a finding, and a new review words it
  // in a new way.
  if (holdReview) {
    const held = JSON.parse(fs.readFileSync(path.resolve(cwd, holdReview), 'utf8'));
    write({ heldReview: { ...held, head, repoHeads } });
    return { ok: true, head };
  }
  if (record) {
    const both = !review && !harvest;
    // `reviewed` is what the report and the notice say about the run's one review: the head it covered, when, and how many
    // findings were still open. An old run.json that holds `pendingFindings` keeps the field; nothing reads it any more.
    const reviewed = review || both ? { head, at: new Date().toISOString(), open: Number.isInteger(Number(open)) && open !== undefined && open !== '' ? Number(open) : 0 } : saved.reviewed;
    const next = { ...(review || both ? { reviewedHead: head, reviewed, ...(Object.keys(repoHeads).length ? { repoHeads } : {}) } : {}), ...(harvest || both ? { harvestedHead: head } : {}) };
    write({ ...next, ...(review || both ? { heldReview: undefined } : {}) });
    return { ok: true, head, ...(Object.keys(repoHeads).length ? { repoHeads, reposMoved: review || both ? false : reposMoved } : {}), reviewedHead: next.reviewedHead || saved.reviewedHead || '', reviewed: next.reviewed || saved.reviewed || null, harvestedHead: next.harvestedHead || saved.harvestedHead || '' };
  }
  // A resume that commits no card still owes the full run when no pass covers the work as it is, and the review of this
  // work stands when only the plan was committed after it (run-finish does that).
  // A pass with uncommitted edits of a fix in the tree vouches for nothing the branch holds.
  const places = recordedPlaces(cwd, saved);
  const held = heldIn(places);
  const fullOwed = held.length > 0 || !places.every((r) => fullProven(r.dir, { mainCwd: cwd, plan: saved.plan || '', repo: r.name }).covers);
  const flags = reviewRecordLines(cwd, feature);
  // The saved review stands only for the committed work it read. Its lane goes to a file that `record` reads.
  const saw = saved.heldReview;
  let heldReview = null;
  if (saw && saw.lane && sameWork(cwd, saw.head) && Object.keys(repoHeads).every((n) => repoHeads[n] === (saw.repoHeads || {})[n])) {
    const laneFile = path.join(runDir(cwd, feature), 'review-held-lane.json');
    writeJson(laneFile, { ok: true, expertLane: saw.lane }, 1);
    heldReview = { laneFile: rel(cwd, laneFile), lane: saw.lane, findings: saw.findings || [], unverified: saw.unverified || [], experts: saw.experts || [], range: saw.range || '', decisions: saw.decisions || [] };
  }
  return { ok: true, head, held, ...(heldReview ? { heldReview } : {}), ...(flags.length ? { flags } : {}), fullOwed, reviewCurrent: sameWork(cwd, saved.reviewedHead),...(Object.keys(repoHeads).length ? { repoHeads, reposMoved } : {}), reviewedHead: saved.reviewedHead || '', harvestedHead: saved.harvestedHead || '', harvestCurrent: sameWork(cwd, saved.harvestedHead), reviewed: saved.reviewed || null };
}

/** Why a lesson cannot go to `file`, a path as a proposal names it; '' when it is a document of the repository. */
function noDocument(cwd, file) {
  const parts = file.split('/');
  if (path.isAbsolute(file) || /^[A-Za-z]:/.test(file) || parts.includes('..') || parts.includes('.git')) return 'it is outside the repository';
  if (!/\.md$/i.test(file)) return 'it is no document (.md)';
  if (isInstruction(file)) return 'it is the text of an agent, a command or a skill, and a change of that needs a review';
  const linked = parts.some((_, i) => {
    const entry = lstatOrNull(path.join(cwd, ...parts.slice(0, i + 1)));
    return Boolean(entry) && entry.isSymbolicLink();
  });
  return linked ? 'it is reached through a link' : '';
}

/** Whether `file` holds text that no commit holds (uncommitted, not tracked, ignored): a lesson commit would take it. */
function holdsUserText(cwd, file) {
  const changed = git(cwd, ['--literal-pathspecs', 'status', '--porcelain', '--untracked-files=all', '--', file]).stdout;
  return Boolean(changed) || git(cwd, ['check-ignore', '-q', '--', file], { allowFail: true }).status === 0;
}

/**
 * The lessons (the proposals of a harvest) as commits on the current branch, one for each destination file, so that they
 * are in the same pull request as the work and the user can drop one. Only a document that holds nothing uncommitted is
 * written; every other proposal is in `refused` with its reason. `ok: false` when git did not make a commit.
 */
function commitLessons(cwd, { feature, from }) {
  if (!reposLib.isRepo(cwd)) return { ok: false, reason: 'the run folder is no repository, so the lessons are not committed: they stay in the report' };
  checkFeature(feature);
  const raw = JSON.parse(fs.readFileSync(path.resolve(cwd, from), 'utf8').replace(/^﻿/, ''));
  const proposals = (Array.isArray(raw) ? raw : raw.proposals || []).filter((p) => p && typeof p.path === 'string' && typeof p.text === 'string' && p.text.trim());
  // A harvester may name a file by its absolute path; one inside the project is taken as relative to it.
  const root = path.resolve(cwd);
  for (const p of proposals) {
    if (path.isAbsolute(p.path)) {
      const rel = path.relative(root, path.resolve(p.path));
      if (rel && !path.isAbsolute(rel) && !fwd(rel).split('/').includes('..')) p.path = fwd(rel);
    }
    // Backslashes and a leading ./ would slip past the memory.md refusal and the topical routing, which read the raw string.
    p.path = fwd(p.path).replace(/^(\.\/)+/, '');
  }
  const refused = [];
  const refuse = (paths, reason) => refused.push(...[...new Set(paths)].map((p) => ({ path: p, reason })));
  const lf = (text) => String(text).replace(/\r\n/g, '\n');
  const atHead = (file) => git(cwd, ['show', `HEAD:./${file}`], { allowFail: true });
  // A lesson whose text the last commit holds already is not added again: a retry commits only what is missing.
  const held = (p) => {
    const r = atHead(p.path);
    if (r.status !== 0) return false;
    const [text, wantedText, old] = [r.stdout, p.text, p.replaces || ''].map((t) => lf(t).trim());
    // The new text can hold the old one, or be a part of it.
    if (old) return text.includes(wantedText) && (!text.includes(old) || wantedText.includes(old));
    return `\n${text}\n`.includes(`\n${wantedText}\n`);
  };
  const wanted = [];
  for (const p of proposals) {
    const why = noDocument(cwd, p.path);
    if (why) refuse([p.path], `${p.path}: ${why}, so the lesson is not written`);
    else if (!held(p)) wanted.push(p);
  }
  // The memory proposals and the migration of a project not yet on headers come from lib/memory.js;
  // every other proposal is one commit per file.
  const tracked = git(cwd, ['ls-tree', '-r', '--name-only', 'HEAD']).stdout.split(/\r?\n/).filter(Boolean);
  const made = memoryLib.harvestMemory(tracked, (file) => atHead(file).stdout, wanted, new Date().toISOString().slice(0, 10));
  refused.push(...made.refused);
  const steps = made.steps.map((s) => ({ ...s, names: Object.keys(s.files), texts: () => s.files }));
  for (const file of new Set(made.rest.map((p) => p.path))) {
    const list = made.rest.filter((p) => p.path === file);
    // Read when it is written: a migration or a memory commit before it can have changed the file.
    const texts = () => {
      const full = path.join(cwd, file);
      let text = fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : '';
      for (const p of [...list]) {
        const next = memoryLib.withLesson(text, p);
        if (next === null) {
          refuse([file], memoryLib.notOnce(file));
          list.splice(list.indexOf(p), 1);
        } else text = next;
      }
      return list.length > 0 ? { [file]: text } : null;
    };
    steps.push({ subject: `harvest: ${[...new Set(list.map((p) => p.destination || 'note'))].join(', ')} -> ${file}`, names: [file], texts, list });
  }
  // Two branches that both add a topical can conflict in the generated block of memory.md.
  if (steps.some((s) => s.names.some((f) => /(^|\/)memory\.md$/.test(f)))) {
    steps[steps.length - 1].note = 'If a merge conflicts in memory.md, take either side, run `' + SELF + ' memory index`, and commit.';
  }
  const commits = [];
  let memoryRefused = '';
  for (const step of steps) {
    const isMemory = step.list.every((p) => p.destination === 'memory');
    // The migration writes files that no proposal names.
    const noDoc = step.names.map((f) => noDocument(cwd, f) && `${f}: ${noDocument(cwd, f)}, so the lesson is not written`).find(Boolean);
    const unsafe = noDoc ? [] : step.names.filter((f) => holdsUserText(cwd, f));
    const why = noDoc || (unsafe.length > 0 ? `${unsafe.join(', ')} has uncommitted changes or is not tracked, so the lesson is not written and your text stays as it is` : isMemory ? memoryRefused : '');
    if (why) {
      refuse(step.list.length > 0 ? step.list.map((p) => p.path) : noDoc ? step.names : unsafe, why);
      // A memory commit builds on the migration before it.
      if (isMemory) memoryRefused = why;
      continue;
    }
    const texts = step.texts();
    if (!texts) continue;
    const before = step.names.map((f) => [f, fs.existsSync(path.join(cwd, f)) ? fs.readFileSync(path.join(cwd, f)) : null]);
    for (const [file, text] of Object.entries(texts)) {
      fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
      fs.writeFileSync(path.join(cwd, file), text);
    }
    const body = step.list.map((p) => `- ${p.source ? `from ${p.source}: ` : ''}${p.rationale || ''}`.trim()).join('\n');
    const message = [step.subject, body, step.note, `Lesson-of: ${feature}\nRun: uw/run/${feature}`].filter(Boolean).join('\n\n');
    let done = git(cwd, ['--literal-pathspecs', 'add', '--', ...step.names], { allowFail: true });
    // The commit takes these files only; what else is staged stays staged.
    if (done.status === 0) done = git(cwd, ['--literal-pathspecs', 'commit', '-q', '-F', '-', '--', ...step.names], { input: message, allowFail: true });
    if (done.status !== 0) {
      git(cwd, ['--literal-pathspecs', 'reset', '-q', 'HEAD', '--', ...step.names], { allowFail: true });
      for (const [file, bytes] of before) {
        if (bytes) fs.writeFileSync(path.join(cwd, file), bytes);
        else {
          fs.rmSync(path.join(cwd, file), { force: true });
          pruneEmpty(cwd, file);
        }
      }
      return { ok: false, reason: `git did not commit the lesson for ${step.names.join(', ')}: ${String(done.stderr || done.stdout || '').trim()}`, commits, refused };
    }
    commits.push({ commit: headOf(cwd).slice(0, 12), file: step.names.join(', '), proposals: step.list.length, lessons: step.list.map((p) => p.text.trim().split(/\r?\n/)[0]) });
  }
  return { ok: true, commits, refused };
}

// ---- the one report writer: every note, warning and flag of a run ----

const notesFile = (cwd, feature) => path.join(runDir(cwd, feature), 'decision-notes.json');

/** What the checks recorded for each card: `{ <card>: { major, minor, check, commit } }`; empty when there is no record. */
function readNotes(cwd, feature) {
  let text;
  try {
    text = fs.readFileSync(notesFile(cwd, feature), 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return {};
    throw err;
  }
  return JSON.parse(text);
}

/** Each entry once, the earlier ones first. */
const eachOnce = (list) => [...new Map(list.map((x) => [JSON.stringify(x), x])).values()];

/**
 * The latest decisions check of a card replaces its earlier one; the notes of its commit checks add up. So do those of a
 * final repair: its key starts again in each session, and the notes of an earlier committed repair stay.
 */
function recordNotes(cwd, feature, card, { major, minor, check, commit, repair }) {
  if (commit && commit.length === 0) return;
  const all = readNotes(cwd, feature);
  const own = all[card] || {};
  const judged = !minor ? {} : repair ? { major: eachOnce([...(own.major || []), ...(major || [])]), minor: eachOnce([...(own.minor || []), ...minor]), check: eachOnce([...(own.check || []), ...(check || [])]), repair } : { major, minor, check };
  all[card] = { ...own, ...judged, ...(commit ? { commit: [...new Set([...(own.commit || []), ...commit])] } : {}) };
  // Whole or not at all, as the file record.
  writeJson(notesFile(cwd, feature), all, 1);
}

/**
 * Text the report did not write (a note, a test name, a finding, a file name), made inert: one line, so it starts no
 * heading, fence or bold line, and with no live HTML opener, code span, fence, link or image, so it hides nothing below
 * it and loads nothing.
 */
const oneLine = (value) => String(value === undefined || value === null ? '' : value).split(UNICODE_BREAKS).join('\n').replace(/\s*[\r\n]+\s*/g, ' ');
const inert = (value) => oneLine(value)
  // First: a backslash that the text already holds would cancel the escape that follows it.
  .replace(/\\/g, '\\\\')
  .replace(/</g, '&lt;')
  .replace(/`/g, '\\`')
  // Every square bracket, so that no link and no image is made, in any of their forms: a preview loads an image.
  .replace(/[[\]]/g, '\\$&')
  .replace(/~~~/g, '\\~\\~\\~');
/** Such a text as a code span. */
const codeSpan = (value) => `\`${oneLine(value).replace(/`/g, "'")}\``;
/** The words the user reads for a rule, from its row in lib/holds.js. */
const wordsOf = (rule) => require('../lib/holds.js').rowOf(rule).user;

/** Tokens of a Workflow run by phase and by lane, from the host's progress entries: `{ tokensByPhase, tokensByLane }`. */
function laneTokens(agents) {
  const byPhase = {};
  const byLane = {};
  for (const a of agents) {
    if (!a || typeof a.tokens !== 'number') continue;
    const phase = String(a.phaseTitle || 'other');
    const label = String(a.label || 'agent').replace(/:retry$/, '');
    const lane = phase === 'Cards' ? `card:${label.split(':')[0]}` : label;
    byPhase[phase] = (byPhase[phase] || 0) + a.tokens;
    byLane[lane] = (byLane[lane] || 0) + a.tokens;
  }
  return Object.keys(byPhase).length ? { tokensByPhase: byPhase, tokensByLane: byLane } : {};
}

/** The warnings of the context packs, one entry each: run-start keeps those
 * of the packs it built in run.json, and the result holds those of a pack made again after a repair. */
function packWarningLines(cwd, r) {
  const line = (card, kind, reason) => `- ${card ? `card ${inert(card)}: ` : ''}${kind}: ${inert(reason)}`;
  const out = ((runRecord(cwd, r.feature) || {}).packWarnings || []).map((w) => line(w.card, w.kind, w.reason));
  for (const c of r.cards || []) {
    const p = c.pack || {};
    for (const w of p.warnings || []) out.push(line(c.card, 'warning', w));
  }
  return [...new Set(out)];
}

/**
 * What the report says about the plan of the run: that it is light work the user was not asked to confirm (rule 1), and
 * what changed in it since it was confirmed (rule 8). The plan is the one run-start recorded, else the feature's own.
 */
function planNotes(cwd, feature) {
  let name = `PLAN-${feature}.md`;
  try {
    name = JSON.parse(fs.readFileSync(path.join(runDir(cwd, feature), 'run.json'), 'utf8')).plan || name;
  } catch (err) {
    if (err.code !== 'ENOENT') return [`- the record of the run could not be read, so the changes of the plan are not listed: ${inert(err.message)}`];
  }
  let text;
  try {
    text = fs.readFileSync(path.resolve(cwd, name), 'utf8');
  } catch (err) {
    return err.code === 'ENOENT' ? [] : [`- the plan could not be read, so its changes are not listed: ${inert(err.message)}`];
  }
  const confirmLib = require('../lib/confirm.js');
  const ex = require('./experts.js');
  const out = [];
  // The old failures code records are at the top of the report, so their count is no change the user has to look for.
  const changedSettings = ex.settingsChanged(text).filter((k) => !/^known_failures(@|$)/.test(k));
  if (confirmLib.isLight(text)) {
    const asked = (require('../hooks/lib/state.js').parseFrontMatter(text).data || {}).plan_confirmed === true;
    out.push(`- ${wordsOf(1)}: ${asked ? '' : 'not asked. '}The plan says \`tier: light\`: the agent judged the work small`);
  }
  return [...out, ...changedSettings.map((k) => `- ${wordsOf(8)}: ${inert(`the setting ${k} changed`)}`)];
}

/** The work a restart saved to a side branch (rule 7), one entry for each save. */
function savedNotes(cwd, feature) {
  let saved = [];
  try {
    saved = runRecords.readList(savedFile(cwd, feature));
  } catch (err) {
    return [`- ${wordsOf(7)}: the record of the saved work could not be read, so look for the branches uw/saved/: ${inert(err.message)}`];
  }
  return saved.map((s) => `- ${wordsOf(7)}: uncommitted work was saved on ${codeSpan(s.branch)} before a restart (${s.files.length} file${s.files.length === 1 ? '' : 's'}: ${inert(s.files.slice(0, 10).join(', '))}${s.files.length > 10 ? ', ...' : ''})`);
}

/** Whether the plan's list of old failures is exactly the one verify.js has on record. */
function listIsTheRecords(cwd, planText) {
  const verify = require('../hooks/verify.js');
  const record = verify.readBaseline(cwd);
  return Boolean(record && record.accepted === true && Array.isArray(record.failures)) && JSON.stringify([...record.failures].sort()) === JSON.stringify(verify.knownListOf(planText));
}

/**
 * The tests that failed before the work (rule 9), from the record of each repository of the run, for the top of the
 * report. A record of another plan says nothing about this run.
 */
function oldFailures(cwd, feature) {
  // A report with no run record names the main folder only.
  const run = runRecord(cwd, feature) || {};
  const plan = path.basename(String(run.plan || `PLAN-${feature}.md`));
  const places = recordedPlaces(cwd, run);
  const out = [];
  const verify = require('../hooks/verify.js');
  for (const place of places) {
    const check = jsonFile(path.join(place.dir, verify.CHECK_BASELINE));
    if (check && check.accepted === true && (!check.plan || check.plan === plan)) out.push(`- ${wordsOf(33)}: ${place.name ? `${inert(place.name)}: ` : ''}\`${inert(check.command)}\` failed before this work, so its failure does not block. A new error of this command is not seen.`);
    const record = verify.readBaseline(place.dir);
    if (!record || record.accepted !== true || !Array.isArray(record.failures) || (record.plan && record.plan !== plan)) continue;
    out.push(...record.failures.map((n) => `- ${wordsOf(9)}: ${place.name ? `${inert(place.name)}: ` : ''}${inert(n)}`));
  }
  return out;
}

/** The section of the notes, warnings and flags, from the records of the run folder and from the result of the run. */
function notesPart(cwd, r, cards) {
  const saidFirst = new Set((r.verifyPassedFirst || []).flatMap((v) => (v.tests || []).map((t) => JSON.stringify([v.card, t]))));
  const { KIND_RULES } = require('../lib/holds.js');
  const out = [];
  let recorded = {};
  try {
    recorded = readNotes(cwd, r.feature);
  } catch (err) {
    out.push(`- the record of the notes could not be read, so the notes below are only those of the result: ${inert(err.message)}`);
  }
  // Rule 18: a new environment variable has a heading of its own, for the user to check before the release.
  const release = [];
  // The record of the check wins over the result: the result holds what an agent copied.
  for (const name of [...new Set([...cards.map((c) => c.card), ...Object.keys(recorded)])]) {
    const own = recorded[name] || {};
    const told = cards.filter((c) => c.card === name).map((c) => c.decisions || {});
    const seen = new Set();
    for (const level of ['major', 'minor']) {
      for (const d of own[level] || told.flatMap((t) => t[level] || [])) {
        const key = JSON.stringify([d.kind, d.what]);
        // A verify test that passed on its first run in this session is said in the summary and as not proven, not a
        // third time here; one of an earlier session is said here, the only place left.
        const first = d.kind === 'declared' && /^the verify test (.+) passed on its first run$/.exec(d.what);
        if (seen.has(key) || (first && saidFirst.has(JSON.stringify([name, first[1]])))) continue;
        seen.add(key);
        const words = Object.hasOwn(KIND_RULES, d.kind) ? `${wordsOf(KIND_RULES[d.kind])}: ` : '';
        const into = level === 'minor' && d.kind === 'env' ? release : out;
        into.push(`- ${own.repair ? 'final repair' : 'card'} ${inert(name)}: ${words}${level === 'major' ? 'needs your decision, ' : ''}${inert(d.kind)}: ${inert(d.what)}`);
      }
    }
    for (const w of own.commit || []) out.push(`- card ${inert(name)}: commit check: ${inert(w)}`);
  }
  out.push(...savedNotes(cwd, r.feature));
  out.push(...require('../lib/records.js').noteLines(cwd, r.feature, inert));
  out.push(...planNotes(cwd, r.feature));
  out.push(...packWarningLines(cwd, r));
  // Rule 10: a test the plan pins is expected to pass before the code, and each test is said once (the record first).
  const notProven = unprovenFilter(cwd, r.feature);
  for (const c of r.verifyPassedFirst || []) for (const t of c.tests || []) if (notProven(c.card, 'unproven', t)) out.push(`- card ${inert(c.card)}: ${wordsOf(10)}: ${inert(t)}`);
  // The flags and test changes, from the records of the run folder (also those of earlier sessions) and from the result.
  let log = [];
  try {
    log = readLog(cwd, r.feature);
  } catch (err) {
    out.push(`- the record of the flags could not be read, so the flags below are only those of the result: ${inert(err.message)}`);
  }
  const changes = readTestChanges(cwd, r.feature);
  if (changes.problem) out.push(`- the record of the test changes could not be read, so the list below can miss some: ${inert(changes.problem)}`);
  for (const f of [...log.filter((d) => FLAG_KINDS.includes(d.kind) || d.kind === 'input'), ...(r.flags || [])].filter((d) => notProven(d.card, d.kind, d.text))) out.push(`- card ${inert(f.card)}: ${wordsOf(LOG_RULES[f.kind])}: ${inert(f.text)}`);
  for (const c of [...changes.entries, ...(r.testChanges || [])]) out.push(`- ${c.fix ? 'fix on card' : 'card'} ${inert(c.card)}: ${wordsOf(12)}: ${testChangeText(c, inert)}`);
  const extra = readExtraFiles(cwd, r.feature);
  if (extra.problem) out.push(`- the record of the extra files of the fix could not be read, so the list below can miss some: ${inert(extra.problem)}`);
  out.push(...extra.entries.map((x) => `- ${wordsOf(25)}: ${extraText(x, inert)}`));
  for (const c of r.testCorrections || []) {
    const tests = (c.corrected || []).length ? c.corrected : [{ test: 'the tests of the card' }];
    for (const t of tests) out.push(`- card ${inert(c.card)}: ${wordsOf(12)}: ${inert(t.test)}${t.verdict ? ` (${inert(t.verdict)})` : ''}; reason: ${inert(t.why || 'no reason given')}`);
    if ((c.counted || []).length) out.push(`- card ${inert(c.card)}: counted before and after the test change: ${inert(c.counted.join(', '))}`);
  }
  for (const c of r.leftOut || []) for (const item of c.items || []) out.push(`- card ${inert(c.card)}: left out: ${inert(item)}`);
  const decision = (where, d) => `- ${where}: ${d.major ? `${wordsOf(KIND_RULES.declared)}: ` : ''}${inert(d.what)}`;
  for (const d of (r.review && r.review.decisions) || []) out.push(decision('review fix', d));
  const full = r.fullSuite || {};
  if (full.text && full.text !== 'Full suite: passed') out.push(`- ${inert(full.text)}`);
  for (const run of full.runs || []) {
    for (const t of run.unstable || []) out.push(`- full suite: unstable, it failed one time and passed the next: ${inert(t)}`);
    for (const said of [run.note, run.reason, run.fix && run.fix.reason]) if (said) out.push(`- full suite: ${inert(said)}`);
    for (const d of (run.fix && run.fix.decisions) || []) out.push(decision('fix of the full run', d));
  }
  for (const f of r.uncommittedEdits || []) out.push(`- ${wordsOf(27)}: ${codeSpan(f)}`);
  return ['## Notes, warnings and flags', '',...(out.length ? [...new Set(out)] : ['- none']), ...(release.length ? ['', '## Check before release', '', ...new Set(release)] : [])];
}

/**
 * The parks of every session of the run, each of which made a branch from the run's base, against the cards that have a
 * commit. No line when the run record names no base.
 */
function parksPart(cwd, feature, cards) {
  const record = runRecord(cwd, feature);
  const home = record && recordedPlaces(cwd, record)[0];
  const base = home && (home.name ? record.repos[home.name].base : record.workBase);
  if (!base) return [];
  const parks = lines(git(home.dir, ['for-each-ref', '--contains', base, '--format=%(refname)', `refs/heads/uw/parked/${feature}/`]).stdout).filter(Boolean).length;
  const commits = new Set(cards.filter((c) => c.status === 'committed').map((c) => c.card)).size;
  const many = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  return ['', `Parks per commit: ${many(parks, 'park')}, ${many(commits, 'commit')}${commits ? ` (${Math.round((parks / commits) * 100) / 100})` : ''}.`];
}

/** The lessons of a run: each lesson commit, so that the user can drop one, and each lesson that was not committed. */
function lessonsPart(h) {
  if (!h.ran) return [`Not run: ${inert(h.reason || 'unknown')}.`];
  const commits = h.commits || [];
  return [
    `${inert(h.proposals || 0)} proposal(s)${h.error ? `; not committed: ${inert(h.error)}` : ''}.${commits.length ? ' One commit for each file on the run branch. To drop one: `git revert <commit>`.' : ''}`,
    ...commits.map((c) => `- ${inert(c.commit)} ${inert(c.file)}: ${inert((c.lessons || []).join(' / ') || 'memory headers')}`),
    ...(h.refused || []).map((x) => `- Not committed: ${inert(x.reason)}`),
  ];
}

/**
 * The final report of a run, written in code from the Workflow output file (the completion notice is
 * cut off when a result is large, so the session never summarises it): every card with its outcome,
 * commit or parked branch and reason, the findings card, the review, the fix-up card, the lesson
 * commits and the findings still pending.
 */
function runReport(cwd, { result: resultFile, out = '', patch = null }) {
  const rawText = fs.readFileSync(path.resolve(cwd, resultFile), 'utf8');
  const r = { ...require('./ledger.js').unwrapResult(rawText), ...(patch || {}) };
  if (r.ok !== true) throw new Error(`the run result is not ok: ${r.error || 'no error given'}`);
  // What each card cost: the Workflow output file lists every agent with its label and its tokens.
  let wrapper = {};
  try {
    wrapper = JSON.parse(rawText.replace(/^\uFEFF/, '')) || {};
  } catch {
    // the phase result alone, with no wrapper around it: no cost data
  }
  const agentRows = Array.isArray(wrapper.workflowProgress) ? wrapper.workflowProgress.filter((x) => x && x.type === 'workflow_agent') : [];
  const cost = runRules.cardTokens([...(r.cards || []), r.fixupCard].filter(Boolean).map((c) => c.card), agentRows);
  const runTotal = typeof wrapper.totalTokens === 'number' && wrapper.totalTokens > 0 ? wrapper.totalTokens : null;
  const cell = (v) => (typeof v === 'number' && v > 0 ? String(v) : 'unknown');
  const column = (v) => inert(v).replace(/\|/g, '/');
  const note = (c) => c.reason || (c.build ? `${c.build.rounds} round(s)${c.superseded ? `; ran again within the plan, the held work on ${c.superseded} is superseded (kept for reference, delete it when done)` : ''}` : '');
  const row = (c) => `| ${column(c.card)} | ${column(c.title)} | ${column(c.status)} | ${column([c.commit, ...(c.repos || []).map((x) => `${x.repo} ${x.commit}`)].filter(Boolean).join(', ') || c.branch)} | ${cell(c.pack && c.pack.tokens)} | ${cell(cost[c.card] && cost[c.card].tokens)} | ${cell(cost[c.card] && cost[c.card].cacheRead)} | ${column(note(c))} |`;
  const finding = (f, mark = '') => `- [${mark}confidence ${inert(f.confidence || 'unknown')}, severity ${inert(f.severity || 'unknown')}] ${inert(f.lens)}: ${inert(f.file)}:${inert(f.line)} ${inert(f.what)}${f.dismissed ? ` (dismissed by the user: ${inert(f.dismissed)})` : /^[0-9a-f]{10}$/.test(f.id || '') && !fixedIn.has(sameFinding(f)) ? ` (blocking, from a general review lens. To leave it open, the user gives the reason: ${codeSpan(`${SELF} resolve --id ${f.id} --reason "<the reason>"`)})` : ''}`;
  // What each finding of the branch is now: fixed by a commit of the run, or open, and then whether it blocks (rule 30).
  const sameFinding = (f) => `${f.file}|${f.line}|${f.what}`;
  const fixedIn = new Map(((r.review && r.review.fixed) || []).map((f) => [sameFinding(f), f.commit]));
  const stateText = (f) => {
    if (fixedIn.has(sameFinding(f))) return ` Fixed in commit ${inert(fixedIn.get(sameFinding(f)))}.`;
    if (f.dismissed) return '';
    return blocking(f) ? ' Open. It blocks the merge.' : ' Open. It does not block the merge.';
  };
  const findingsOf = (v) => [...((v && v.findings) || []).map((f) => `${finding(f)}${stateText(f)}`), ...((v && v.unverified) || []).map((f) => `${finding(f, 'unverified, ')}${stateText(f)}`)];
  const stillOpen = [...new Map([r.review, r.fixupReview].flatMap((v) => [...((v && v.findings) || []), ...((v && v.unverified) || [])]).filter((f) => !fixedIn.has(sameFinding(f))).map((f) => [sameFinding(f), f])).values()];
  const openLine = `Open findings: ${stillOpen.length}. Of them, ${stillOpen.filter((f) => !f.dismissed && blocking(f)).length} block the merge: only a finding of high confidence and high severity blocks, or one with a value that is missing.`;
  const warningsFile = path.join(runDir(cwd, r.feature), 'memory-warnings.json');
  const memoryWarnings = fs.existsSync(warningsFile) ? JSON.parse(fs.readFileSync(warningsFile, 'utf8')) : [];
  // A test that is not proven is said once, in the notes.
  const agentDecisions = readLog(cwd, r.feature).filter((d) => d.kind !== 'unproven');
  const all = [...(r.cards || []), ...(r.fixupCard ? [r.fixupCard] : [])];
  const unique = all.filter((c, i) => all.findIndex((x) => x.card === c.card && x.status === c.status) === i);
  // The other repositories the run committed in: the branch there is the user's to merge too.
  const alsoIn = [...new Set(all.filter((c) => c.status === 'committed').flatMap((c) => (c.repos || []).map((x) => x.repo)).filter(Boolean))];
  const old = oldFailures(cwd, r.feature);
  const proven = fullProven(cwd, { plan: (runRecord(cwd, r.feature) || {}).plan || '' });
  const lines2 = [
    `# Run report: ${inert(r.feature)}`,
    '',
    `Branch ${codeSpan(r.branch)} from ${inert(String(r.base || '').slice(0, 12))}. ${inert(r.summary)}`,
    ...(alsoIn.length ? ['', `The run also committed on ${codeSpan(r.branch)} in the ${alsoIn.length === 1 ? 'repository' : 'repositories'} ${inert(alsoIn.join(', '))}: merge that branch there too.`] : []),
    ...(r.stopped ? ['', `**The run stopped:** ${inert(r.stopped)}`] : []),
    ...(r.fullSuiteRan === false && (r.earlier || []).some((e) => e.status === 'committed') ? ['', ...(proven.ignoredOverride ? [`${inert(`Full suite: ${require('../lib/coverage.js').OVERRIDE_IGNORED} (${proven.ignoredOverride})`)}.`, ''] : []), proven.covers ? 'The full suite did not run in this session. The record of the last full run (`.ultimate-workflow/verify.json`) shows a pass of the branch as it is now.' : 'The full suite did not run in this session, and no record shows a pass of the branch as it is now: run `verify.js --full` before you merge.'] : []),
    '',
    ...((r.uncommittedEdits || []).length ? [`**Do not merge this branch yet.** Edits of a fix are uncommitted in the working tree, and no commit holds them: ${r.uncommittedEdits.map(codeSpan).join(', ')}. Commit or discard them, then run \`/ultimate-workflow:feature --resume\`.`, ''] : (r.notReady || []).length ? [`**Do not merge this branch yet.** ${r.notReady.map(inert).join('; ')}. Run \`/ultimate-workflow:feature --resume\`.`, ''] : []),
    `**${inert(r.reviewedText || (r.reviewed ? `Reviewed by the experts at ${r.reviewed.head}: ${r.reviewed.open} findings open` : 'NOT REVIEWED: the run result says nothing about a review'))}.**${(r.uncommittedEdits || []).length || (r.notReady || []).length ? '' : r.reviewed ?` Before merging: ${(r.reviewed.ranges || []).length ? r.reviewed.ranges.map((x) => codeSpan(`${SELF} check --range ${x}`)).join(' and ') : codeSpan(`${SELF} check --range <base>..<head>`)}.` : ' Do not merge this branch until it is reviewed: `/ultimate-workflow:feature --resume`, or `/ultimate-workflow:review`.'}`,
    '',
    ...(old.length ? ['These are not run to green, and a full run passes while only they fail:', '', ...old, ''] : []),
    '| Card | Title | Outcome | Commit or branch | Pack (est.) | Tokens | Cache read | Note |',
    '|---|---|---|---|---|---|---|---|',
    ...unique.map(row),
    // The cards an earlier session of this run committed are rows too, so the table is the whole branch.
    ...(r.earlier || []).filter((e) => e.status === 'committed' && !all.some((c) => c.card === e.card)).map((e) => row({ card: e.card, title: e.title || '', status: 'committed earlier', commit: String(e.commit || '').slice(0, 12) })),
    '',
    // Pack is the estimated size of the card's context pack, in tokens. Tokens is what the card's agents used.
    `Pack (est.) is the estimated size of the card's context pack, in tokens. Tokens is what the card's own agents used (its fix round included), without cache reads where the host reports them apart. ${runTotal ? `The run used ${runTotal} tokens in all (from the Workflow result), the review, the harvest and the run's own steps included.` : "The run's total tokens are unknown: the Workflow result gave none."}`,
    ...((r.earlier || []).length ? ['', `Before this run: ${inert(r.earlier.map((e) => `${e.card} ${e.status}`).join(', '))}.`] : []),
    ...parksPart(cwd, r.feature, [...all, ...(r.earlier || [])]),
    // What needs the user, with the command for each: a held card is never only a row in the table.
    ...(unique.some((c) => c.action) ? ['', '## Needs you', '', ...unique.filter((c) => c.action).flatMap((c) => [`- ${inert(c.card)} (${inert(c.status)}): ${inert(c.reason)}`, `  Run: ${codeSpan(c.action)}`])] : []),
    '',
    ...notesPart(cwd, r, unique),
    '',
    '## Claims',
    '',
    ...(unique.filter((c) => c.missingClaims && c.missingClaims.length).map((c) => `- ${inert(c.card)}: claimed but not in the diff: ${inert(c.missingClaims.join(', '))}`)),
    ...(unique.some((c) => c.missingClaims && c.missingClaims.length) ? [] : ['- none']),
    '',
    ...filesPart(cwd, r.feature),
    '',
    '## Decisions made by the agent',
    '',
    ...(agentDecisions.length ? agentDecisions.map((d) => `- card ${inert(d.card)}, round ${inert(d.round)}, ${inert(d.kind)}: ${Object.hasOwn(LOG_RULES, d.kind) ? `${wordsOf(LOG_RULES[d.kind])}: ` : ''}${inert(d.text)}`) : ['- none']),
    '',
    '## Review',
    '',
    ...(r.review && r.review.replayed ? ['This review is the saved one of an earlier session: the committed work is the same, so the reviewers were not asked again. Only your dismissals are new.', ''] : []),
    r.review && r.review.ran ? `${(r.review.findings || []).length} confirmed, ${(r.review.refuted || []).length} refuted, ${(r.review.unverified || []).length} unverified (${inert(r.review.range)}). Findings of low confidence, and findings outside the run's files, are listed here and not fixed.` : `Not run: ${inert((r.review && r.review.reason) || 'the run stopped')}.`,
    ...(r.review && r.review.ran ? [openLine] : []),
    ...findingsOf(r.review),
    ...(r.fixupReview ? ['', r.fixupReview.ran ? `The experts check of the fix-up cards (${inert(r.fixupReview.range)}): ${(r.fixupReview.findings || []).length} confirmed, left open and not fixed again.` : `The experts check of the fix-up cards did not run: ${inert(r.fixupReview.reason || 'no reason given')}.`, ...findingsOf(r.fixupReview)] : []),
    '',
    '## Harvest',
    '',
    ...lessonsPart(r.harvest || {}),
    ...(memoryWarnings.length ? ['', '## Memory', '', ...memoryWarnings.map((w) => `- ${wordsOf(31)}: ${inert(w)}`)] : []),
    '',
    `${all.some((c) => ['parked', 'needs-decision', 'blocked'].includes(c.status)) ? 'Parked cards resume with `/ultimate-workflow:feature --resume <card>`. ' : ''}Nothing was pushed.`,
    '',
  ];
  const file = path.resolve(cwd, out || path.join(runDir(cwd, r.feature), 'report.md'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lines2.join('\n'));
  return { ok: true, report: rel(cwd, file), summary: r.summary, counts: r.counts || {}, stopped: r.stopped || null };
}

/**
 * Whether the plugin that is running is another checkout (a worktree) of the repository the run would build in. The
 * run's agents work in this project; with the plugin in a sibling checkout of the same repository one of them could edit
 * the plugin's root. Running the plugin on its own code is not supported, so the run refuses to start.
 */
function pluginIsAnotherCheckout(cwd, pluginRoot) {
  const info = (dir) => {
    const top = git(dir, ['rev-parse', '--show-toplevel'], { allowFail: true });
    const common = git(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir'], { allowFail: true });
    if (top.status !== 0 || common.status !== 0) return null;
    return { top: fs.realpathSync(top.stdout.trim()), common: fs.realpathSync(common.stdout.trim()) };
  };
  const mine = info(cwd);
  const theirs = info(pluginRoot);
  return Boolean(mine && theirs && mine.common === theirs.common && mine.top !== theirs.top);
}

/** The run folder check of a run command (lib/run-folder.js): with an active run, only its folder on its branch. */
function holdFolder(cwd, which) {
  const no = folderRefusal(cwd, which);
  if (no) {
    const { reason, ...result } = no;
    throw refusal(reason, result);
  }
}

/** Git ignores `entry` in this clone only (`info/exclude` of `home`), so no file of the project changes. */
function excludeIn(home, entry) {
  if (git(home, ['check-ignore', '-q', '--', entry.replace(/^\//, '').replace(/\/$/, '/x')], { allowFail: true }).status === 0) return;
  const file = path.resolve(home, git(home, ['rev-parse', '--git-path', 'info/exclude']).stdout.trim());
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const had = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  fs.writeFileSync(file, `${had}${had && !had.endsWith('\n') ? '\n' : ''}${entry}\n`);
}

/**
 * The worktrees of a run folder still to be made, one for each repository folder: `{ todo }`, or `{ stop }` when one cannot
 * be made. A folder that already holds the run branch is done. Every repository is checked before any worktree is made.
 */
function worktreesToMake(root, run, feature, folders) {
  const branch = `uw/run/${feature}`;
  const todo = [];
  const problems = [];
  for (const f of folders) {
    const from = path.join(root, f);
    const to = f ? path.join(run, f) : run;
    const where = f ? `repository ${f}` : 'the repository of this folder';
    if (reposLib.isRepo(to) && branchName(to, { allowFail: true }) === branch) continue;
    if (f && reposLib.isRepo(to)) problems.push(`${where}: the folder ${fwd(to)} is not on ${branch}`);
    else if (git(from, ['rev-parse', '--verify', '-q', 'HEAD'], { allowFail: true }).status !== 0) problems.push(`${where} has no commit to start from`);
    else if (git(from, ['rev-parse', '--verify', '-q', `refs/heads/${branch}`], { allowFail: true }).status === 0) problems.push(`${where}: the branch ${branch} already exists, and it was not changed. Resume the run in its folder, or choose another feature name`);
    else if (f && lstatOrNull(to)) problems.push(`${where}: ${fwd(to)} already exists, and it was not changed`);
    else todo.push({ f, from, to });
  }
  return problems.length ? { stop: `${problems.join('; ')}. No worktree was made` } : { todo };
}

/** Make each worktree in order on a new `branch` from HEAD: `{ made }`, or `{ made, stop }`. What was made is kept. */
function makeEach(todo, branch) {
  const made = [];
  for (const t of todo) {
    if (t.f) fs.mkdirSync(path.dirname(t.to), { recursive: true });
    const r = git(t.from, ['worktree', 'add', '-q', '-b', branch, t.to, 'HEAD'], { allowFail: true });
    if (r.status !== 0) return { made, stop: `git could not make the worktree ${fwd(t.to)}: ${lastLines(r.stderr, 3)}. ${made.length ? `Made and kept: ${made.join(', ')}` : 'No worktree was made'}. When the cause is gone, run run-start in the run folder: it makes the rest` };
    made.push(fwd(t.to));
  }
  return { made };
}

/**
 * `run-worktree`: the run folder `.claude/worktrees/uw-<feature>` of the main checkout (of a workspace folder that is no
 * repository, its own), which mirrors the session folder (the root):
 * for each repository the cards use, and for the root's own, a new worktree on a new uw/run/<feature> from its current
 * tip, at the same relative place. Claude Code moves there with no approval. The user's own checkouts are never switched.
 * Only the confirmed plan is carried over: it may be uncommitted or ignored. Every other file comes from the tips, and
 * `setup:` provides what a new checkout lacks. An existing folder or branch refuses the command, and it removes nothing.
 */
function runWorktree(cwd, { plan, feature }) {
  const branch = `uw/run/${checkFeature(feature)}`;
  if (git(cwd, ['check-ref-format', `refs/heads/${branch}`], { allowFail: true }).status !== 0) return { ok: false, needs: 'feature', reason: `"${feature}" cannot be part of a branch name: git refuses ${branch}` };
  const root = fs.realpathSync(cwd);
  const top = git(cwd, ['rev-parse', '--show-toplevel'], { allowFail: true });
  if (top.status === 0 && fs.realpathSync(top.stdout.trim()) !== root) return { ok: false, reason: `run-worktree runs in the top folder of the repository, ${fwd(top.stdout.trim())}` };
  const rootRepo = reposLib.isRepo(root);
  const file = planFileOf(cwd, plan, 'run-worktree', 'takes one plan file of this folder');
  const confirmation = confirmationOf(root, path.join(root, file));
  if (!confirmation.ok) return { ok: false, needs: 'confirmation', missing: confirmation.missing, reason: confirmation.reason };
  const used = reposLib.usedBy(root, cardsLib.parseCards(fs.readFileSync(path.join(root, file), 'utf8')));
  if (used.outside.length > 0) return { ok: false, needs: 'repos', reason: `a card path is in no git repository of this folder: ${used.outside.join(', ')}. Correct the plan and confirm it again` };
  const folders = rootRepo && !used.folders.includes('') ? ['', ...used.folders] : used.folders;
  if (folders.length === 0) return { ok: false, needs: 'repos', reason: 'no card of the plan names a path in a git repository of this folder' };
  // Every run folder is directly under the main checkout, also when this command runs in a linked worktree or in an
  // earlier run folder. The work still comes from the tips of this folder. With other repositories it stays under the
  // session folder, because run-start looks for them there.
  const [main] = rootRepo && !folders.some(Boolean) ? worktreesOf(git(root, ['worktree', 'list', '--porcelain']).stdout) : [];
  const home = main && !main.bare ? fs.realpathSync(main.path) : reposLib.rootOf(root);
  // A link would take the folder to another place.
  const linked = ['.claude', path.join('.claude', 'worktrees')].find((p) => lstatOrNull(path.join(home, p)) && lstatOrNull(path.join(home, p)).isSymbolicLink());
  if (linked) return { ok: false, needs: 'folder', reason: `${fwd(linked)} in ${fwd(home)} is a link, so the run folder would be in another place. Nothing was made` };
  const folder = reposLib.runFolderOf(home, feature);
  if (lstatOrNull(folder)) return { ok: false, needs: 'folder', folder, reason: `${folder} already exists, and nothing in it was changed. When it is the folder of an earlier run of ${feature}, resume the run there. Else move it away or choose another feature name` };
  const checked = worktreesToMake(root, folder, feature, folders);
  if (checked.stop) return { ok: false, needs: 'branch', branch, reason: checked.stop };
  // Git ignores the run folders and each nested repository in the root's repository, in this clone only.
  if (rootRepo) for (const entry of ['.claude/worktrees/', ...folders.filter(Boolean).map((f) => `/${f}/`)]) excludeIn(home, entry);
  // What the new folder will not have, named for the user. It is read before the folder exists.
  const notCarried = folders.flatMap((f) => namedIn(f, uncommitted(path.join(root, f))));
  // The root's own worktree first: the plan goes there, so a start that stops later can go on in the run folder.
  if (!rootRepo) fs.mkdirSync(folder, { recursive: true });
  const first = makeEach(checked.todo.filter((t) => !t.f), branch);
  if (first.stop) return { ok: false, needs: 'worktree', branch, reason: first.stop };
  const parts = file.split('/');
  // A link of the tip on the way to the plan would take the copy out of the new folder.
  const link = parts.map((_, i) => path.join(folder, ...parts.slice(0, i + 1))).find((p) => lstatOrNull(p) && lstatOrNull(p).isSymbolicLink());
  if (link) return { ok: false, folder, branch, reason: `${link} is a link in the new folder, so the plan was not copied there. The folder and the branch ${branch} were made and are kept` };
  fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
  fs.copyFileSync(path.join(root, file), path.join(folder, file));
  const moved = movePlan(root, file, folder);
  const rest = makeEach(checked.todo.filter((t) => t.f), branch);
  const repos = folders.filter(Boolean);
  const answer = { folder, branch, ...(rootRepo ? { base: headOf(root).slice(0, 12) } : {}), plan: file, ...(repos.length ? { repos } : {}), ...moved, ...(notCarried.length ? { notCarried: notCarried.slice(0, 25), notCarriedCount: notCarried.length } : {}) };
  if (rest.stop) return { ok: false, needs: 'worktree', ...answer, made: [...first.made, ...rest.made], reason: rest.stop };
  return { ok: true, ...answer };
}

/**
 * The plan moves with the run. The old folder keeps no second plan, which a merge of the run branch would meet as
 * an untracked file of the same name. The original is deleted only when the copy has the same bytes
 * and git does not track it there: a committed plan merges as any file, and its deletion would be a change in that folder.
 */
function movePlan(root, file, folder) {
  const from = path.join(root, file);
  if (git(root, ['--literal-pathspecs', 'ls-files', '--error-unmatch', '--', file], { allowFail: true }).status === 0) return { planKept: `${file} is committed in ${fwd(root)}, so it stays there` };
  if (!fs.readFileSync(from).equals(fs.readFileSync(path.join(folder, file)))) return { planKept: `the copy of ${file} in the new folder is not the same as the original, so the original stays in ${fwd(root)}` };
  fs.rmSync(from);
  return { planMoved: true };
}

/** The mark of another run that is active in this checkout, on its own branch, or null: one run at a time in a checkout. */
function otherRun(cwd, feature) {
  const mark = jsonFile(activeFile(cwd));
  if (!mark || typeof mark.feature !== 'string' || mark.feature === feature) return null;
  const current = branchName(cwd, { allowFail: true });
  return current === `uw/run/${mark.feature}` ? mark : null;
}

/** The failing tests and the ends of the output of the last full run that failed, for the diagnosis: the run itself saved both. */
function failureOfFullRun(cwd) {
  const read = (rel) => {
    try {
      return fs.readFileSync(path.join(cwd, '.ultimate-workflow', rel), 'utf8');
    } catch {
      return '';
    }
  };
  let names = [];
  try {
    names = JSON.parse(read('verify-failed.json')).failures;
  } catch {}
  const log = read('verify.log');
  const half = 1500;
  const output = log.length <= 2 * half ? log : `${log.slice(0, half)}\n(cut: ${log.length - 2 * half} characters were dropped from the middle; the whole output is in .ultimate-workflow/verify.log until the next verify run)\n${log.slice(-half)}`;
  return { failures: Array.isArray(names) ? names.slice(0, 30).map(String) : [], output };
}

/**
 * The record of the last full run, as verify.js wrote it, and whether it is of the project as it is now: the same
 * commit and the same changes. The run takes "the full suite passed" from here, not from an agent's answer.
 */
function fullRecord(mainCwd, { plan = '', repo = '' } = {}) {
  let cwd = mainCwd;
  if (repo) {
    const found = plan ? otherRepos(mainCwd, fs.readFileSync(path.resolve(mainCwd, plan), 'utf8')).find((r) => r.name === repo) : null;
    if (!found) return { ok: true, current: false, passed: false, repo, reason: `the plan declares no repository "${repo}" that can be used (full-record --repo needs --plan)` };
    cwd = found.dir;
  }
  // The one coverage answer (lib/coverage.js): a pass counts only with the plan's test and check commands on this very tree.
  const c = fullCoverage(cwd, { mainCwd, plan, repo });
  const rec = c.record;
  const held = namedIn(repo, heldLib.fixEdits(cwd));
  const heldPart = { ...(held.length ? { held } : {}), ...(c.ignoredOverride ? { ignoredOverride: c.ignoredOverride } : {}) };
  if (c.covers) return { ok: true, current: true, passed: true, ...heldPart, ...(rec ? { at: rec.at } : {}) };
  if (!rec || rec.mode !== 'full') return { ok: true, current: false, passed: false, ...heldPart, reason: 'there is no record of a full run (.ultimate-workflow/verify.json)' };
  const head = headOf(cwd, { allowFail: true });
  const same = Boolean(head) && rec.head === head && rec.fingerprint === require('./experts.js').testFingerprint(cwd);
  if (same && rec.passed !== true) return { ok: true, current: true, passed: false, ...heldPart, ...failureOfFullRun(cwd), at: rec.at };
  return { ok: true, current: false, passed: false, ...heldPart, at: rec.at, reason: same ? `the last full run on record (${rec.at || 'no time'}) does not count: ${c.reason}` : `the last full run on record (${rec.at || 'no time'}) is not of the project as it is now` };
}

const SETUP_TIMEOUT_MS = 15 * 60 * 1000;
const lastLines = (text, n) => String(text || '').trim().split(/\r?\n/).slice(-n).join('\n').slice(-4000);

/**
 * What the main checkout holds that this linked worktree does not, among the files git ignores: a new worktree gets none of
 * them, and a suite that needs one fails with no word about why. Empty in the main checkout.
 */
function missingIgnored(cwd) {
  const [first] = worktreesOf(git(cwd, ['worktree', 'list', '--porcelain'], { allowFail: true }).stdout);
  const here = git(cwd, ['rev-parse', '--show-toplevel'], { allowFail: true }).stdout.trim();
  if (!first || !here || path.resolve(first.path) === path.resolve(here)) return [];
  const listed = git(first.path, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory'], { allowFail: true }).stdout || '';
  const runFolders = (f) => f.startsWith('.claude/worktrees') || (f === '.claude/' && fs.readdirSync(path.join(first.path, '.claude')).every((n) => n === 'worktrees'));
  return listed.split(/\r?\n/).filter((f) => f && !f.startsWith('.ultimate-workflow') && !runFolders(f) && !/(^|\/)(__pycache__|\.[a-z]+_cache)\/?$|\.pyc$/.test(f) && !fs.existsSync(path.join(here, f))).slice(0, 25);
}

/** The uncommitted files of a folder, as git status names them; the plans and the plugin's folder do not count. */
const uncommitted = (dir) => namesOf(dir, ['status', '--porcelain', '-z', '--no-renames', '--untracked-files=all', '--', '.', ...EXCLUDES]).map((l) => l.slice(3));

/**
 * The one meaning of clean, for run start and unpark in every repository: the uncommitted files that are someone's work.
 * A file of `volatile_paths` is not, and neither is a file a test run left whose content is still what the run left. The
 * edits of a fix that the run could not commit do not stop a resume (no commit and no park takes them); with `firstStart`
 * they do.
 */
function dirtyFiles(dir, planText, repo = '', { firstStart = false } = {}) {
  const isVolatile = volatileIn(planText, repo);
  const left = require('../hooks/verify.js').unchangedTestFiles(dir);
  const kept = new Set(firstStart ? [] : heldLib.fixEdits(dir));
  return uncommitted(dir).filter((f) => !isVolatile(f) && !left.has(f) && !kept.has(f));
}

/**
 * The answer of run-start for a suite that fails with nothing to record: the tests cannot run, the failures have no names,
 * or the tree already holds work of the run, so a failure cannot be shown to be old (rule 9). `record` is what
 * verify.js --baseline found and did not record.
 */
function redBaseline(cwd, branch, record, extra = {}) {
  let log = '';
  try {
    log = lastLines(fs.readFileSync(path.join(cwd, '.ultimate-workflow', 'verify.log'), 'utf8'), 20);
  } catch { /* no log was written */ }
  const missing = missingIgnored(cwd);
  const where = extra.repo ? `the suite of repository ${extra.repo}` : 'the suite';
  const reason = record.ownWork
    ? `${where} exits ${record.exit}, and the branch already holds work of the run, so nothing shows that these tests failed before it: nothing was recorded as old, and no card is built. The failing tests: ${(record.failures || []).join(', ')}. Make them pass, on the run branch or in the checkout, then run run-start again`
    : record.early && !record.abnormal ? `${where} exits ${record.exit} before any change, so no card is built: ${require('../hooks/verify.js').STOPPED_EARLY}. Correct \`${reposLib.keyFor('test_command', extra.repo)}:\` in the plan's header, confirm the plan again and run run-start again`
    : `${where} exits ${record.exit} before any change, so no card is built: ${record.abnormal ? 'the tests cannot run' : 'no failing test name accounts for the failure'}. When the cause is the checkout (a missing dependency or tool), add the command that provides it as \`${reposLib.keyFor('setup', extra.repo)}:\` in the plan's header, confirm the plan again and run run-start again.${record.abnormal ? '' : ' When the failing tests are old, the user names them: verify.js --accept-baseline --failures-file <file>, then run-start again'}`;
  return {
    ok: false,
    needs: 'baseline',
    branch,
    failing: record.failures || [],
    reason,
    log,
    ...(missing.length ? { missingFromThisWorktree: missing } : {}),
    ...extra,
  };
}

/** Run `verify.js --baseline` for the plan in `cwd`; `checkOnly` tries only the check command of the plan. */
function runBaseline(cwd, { plan, repo, worked, checkOnly = false }) {
  const args = ['--baseline', ...(checkOnly ? ['--check-only'] : []), '--plan', plan, ...(repo ? ['--repo', repo] : []), ...(worked ? ['--green-only'] : [])];
  return spawnSync(process.execPath, [path.join(__dirname, '..', 'hooks', 'verify.js'), ...args], { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

/**
 * The record of the old failures of one repository (`dir`; `repo` is its name, '' the main one), taken now by verify.js
 * on the tree as it is: `{ baseline }`, or `{ stop }`, the refusal of run-start. With `worked`, the branch holds work of
 * the run, and only a passing suite is recorded.
 */
function takeBaseline(cwd, { plan, branch, dir, repo = '', worked = false }) {
  const verify = require('../hooks/verify.js');
  const headNow = headOf(dir);
  const run = runBaseline(cwd, { plan, repo, worked });
  // A baseline that could not run left the record of an earlier one: that is not the answer of this run.
  const record = run.status === 0 ? jsonFile(path.join(dir, verify.BASELINE)) : null;
  if (record && record.head === headNow && record.accepted === true) {
    const names = record.failures || [];
    return { baseline: { taken: true, failures: names.length, ...(names.length ? { names } : {}) } };
  }
  const where = repo ? { repo } : {};
  const found = jsonFile(path.join(dir, verify.UNRECORDED));
  if (found && found.head === headNow) return { stop: redBaseline(dir, branch, found, where) };
  return { stop: { ok: false, needs: 'baseline', ...where, branch, reason: `the baseline run${repo ? ` of repository ${repo}` : ''} failed and named no test: ${(run.stdout + run.stderr).trim().split(/\r?\n/).slice(-3).join(' / ')}` } };
}

/** Rule 33, where the record of the old tests is kept: the stop for a check command that cannot run, or null. */
function tryCheck(cwd, { plan, branch, command, repo = '', worked = false }) {
  if (!command) return null;
  const run = runBaseline(cwd, { plan, repo, worked, checkOnly: true });
  if (run.status === 0) return null;
  return { ok: false, needs: 'baseline', ...(repo ? { repo } : {}), branch, reason: `${repo ? `repository ${repo}: ` : ''}the check command of the plan could not be tried, so no card is built: ${command}. When the cause is the checkout (a missing dependency or tool), add the command that provides it as \`${reposLib.keyFor('setup', repo)}:\` in the plan's header, or correct the check command; then confirm the plan again and run run-start again`, log: lastLines(`${run.stdout || ''}\n${run.stderr || ''}`, 20) };
}

const savedFile = (cwd, feature) => path.join(runDir(cwd, feature), 'saved.json');

/**
 * Rule 7: the uncommitted work of each repository of the run folder goes to a side branch, `uw/saved/<feature>-<n>`, one
 * name free in every repository, and the files go back to the last commit (lib/save-work.js). `dirty` holds
 * `{ name, dir, files }` for each repository with work. `{ saved }`, or `{ stop }`, which has `saved` too when the
 * branches were written before the stop.
 */
function saveRunWork(cwd, { feature, places, dirty }) {
  const save = require('../lib/save-work.js');
  const stop = (why) => ({ ok: false, needs: 'unsafe-save', branch: `uw/run/${feature}`, reason: `the uncommitted work of the run folder cannot be saved safely, so the run does not start: ${why}. No file was changed or deleted` });
  for (const p of dirty) {
    const unsafe = save.unsafe(p.dir, p.files);
    if (unsafe) return { stop: stop(`${p.name ? `repository ${p.name}: ` : ''}${unsafe}`) };
  }
  // The record of the saves is read before anything is written: a damaged one is never written over.
  let earlier;
  try {
    earlier = runRecords.readList(savedFile(cwd, feature));
  } catch (err) {
    return { stop: stop(`the record of the saved work, ${err.message}. Repair or move it, then start again`) };
  }
  const side = save.nextBranch(places.map((p) => p.dir), `uw/saved/${feature}-`);
  let made;
  try {
    made = dirty.map((p) => ({ dir: p.dir, ...save.saveCommit(p.dir, p.files, `uw: uncommitted work of the run folder of ${feature}, saved before a restart`) }));
  } catch (err) {
    return { stop: stop(err.message) };
  }
  const refused = save.createBranches(made, side);
  if (refused) return { stop: stop(`the side branch ${side} could not be written: ${refused}`) };
  const saved = { branch: side, files: dirty.flatMap((p) => namedIn(p.name, p.files)) };
  // Recorded for the report before a file changes.
  writeJson(savedFile(cwd, feature), [...earlier, saved], 1);
  for (const m of made) {
    try {
      save.putBack(m.dir, m);
    } catch (err) {
      return { saved, stop: { ...stop(''), reason: `the work is saved on ${side}, and a file could not be put back as the last commit has it, so the run does not start. ${err.message}` } };
    }
  }
  return { saved };
}

/**
 * Whether the baseline on record counts for this start (verify.js baselineStatus). A first start takes a green one that
 * nobody accepted by hand again when the work has moved since: it is also the proof that the checkout can run the suite.
 */
function baselineKept(record, dir, command, plan, resume) {
  if (!require('../hooks/verify.js').baselineStatus(record, dir, command, path.basename(plan)).applies) return false;
  return Boolean(resume) || Boolean(record.acceptedAt) || record.exit !== 0 || record.head === headOf(dir);
}

/**
 * The stop for a folder link that goes from a run folder into another checkout of its repository (lib/folder-links.js),
 * or null. `places`: the main folder and each other repository of the run.
 */
function linkedOut(places) {
  const links = places.flatMap((place) => require('../lib/folder-links.js').linksOut(place.dir).map((l) => ({ link: namedIn(place.name, [l.link])[0], target: fwd(l.target), checkout: fwd(l.checkout) })));
  if (links.length === 0) return null;
  const named = links.slice(0, 8).map((l) => `${l.link} -> ${l.target} (in the checkout ${l.checkout})`).join(', ');
  return { ok: false, needs: 'links', links, reason: `a folder link in the run folder goes into another checkout of the same repository: ${named}${links.length > 8 ? `, and ${links.length - 8} more` : ''}. What a test or an agent writes or installs through it changes that checkout. Remove the link, not its target, let \`setup:\` make what the run folder needs (for example, install the locked dependencies), then run run-start again` };
}

// Whether a test_related_command of the plan can be given the tests of a change. Asked for each repository by itself.
const namesTests = (command) => /\{(tests|files)\}/.test(String(command || ''));

/** The strict reading of the confirmation (experts.js checkConfirmed) of the plan file as it stands in `cwd`. */
const confirmationOf = (cwd, file) => require('./experts.js').checkConfirmed(fs.readFileSync(file, 'utf8'), {
  readFile: (rel) => {
    try {
      return fs.readFileSync(path.resolve(cwd, rel), 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
  },
});

/**
 * Everything before the run's one Workflow call, as one command: the run branch, `.ultimate-workflow/` ignored and
 * that one line committed on the run branch by code (housekeeping of the plugin's own, so no gate applies), the
 * baseline, and the script. A red baseline stops here with the failing tests, for the user's decision.
 */
function runStart(cwd, options) {
  // A start that saves work and then stops still says where the work is.
  const done = {};
  const where = () => `your uncommitted work is saved on the branch ${done.saved.branch}`;
  let result;
  try {
    result = startRun(cwd, options, done);
  } catch (err) {
    if (done.saved) err.message = `${err.message} (${where()})`;
    throw err;
  }
  if (!done.saved) return result;
  return result.ok === false ? { ...result, saved: done.saved, reason: `${result.reason}. Note: ${where()}` } : { ...result, saved: done.saved };
}

/** The failed `git var` of the author or the committer of a commit in `dir`, or null when git can name both. */
function missingAuthor(dir) {
  return ['GIT_AUTHOR_IDENT', 'GIT_COMMITTER_IDENT'].map((name) => git(dir, ['var', name], { allowFail: true })).find((ident) => ident.status !== 0) || null;
}

/** Check out the branch `name` in `dir`: null when it is done, else what git said. */
function switchTo(dir, name) {
  const sw = git(dir, ['switch', '-q', name], { allowFail: true });
  return sw.status === 0 ? null : (sw.stderr || '').trim();
}

/** Put the `.ultimate-workflow/` line of .gitignore on the branch as a commit of its own: null when done, else what git said. */
function commitIgnore(dir) {
  git(dir, ['add', '--', '.gitignore']);
  const c = git(dir, ['commit', '-q', '-m', 'uw: ignore .ultimate-workflow/ (the run\'s own state)', '--', '.gitignore'], { allowFail: true });
  return c.status === 0 ? null : (c.stderr || '').trim();
}

// The start of the status line of a card run-start dropped as redundant; run.js names it so in the report.
const REDUNDANT = 'at run-start: ';

function startRun(cwd, { plan, feature, resume = null, implementerModel = '', diagnoserModel = '', runnerModel = '', takeOver = false, gitVersion = installedGit() }, done) {
  if (!plan) throw new Error('run-start needs --plan');
  // Refuses the name, or a link on the way to the run's files, before anything is written.
  const ownDir = runDir(cwd, feature);
  // At every start: a card parked in this run can come back only with a Git that is new enough.
  const oldGit = oldGitReason(gitVersion);
  if (oldGit) return { ok: false, needs: 'git-version', reason: oldGit };
  // A start or a resume while this run is active elsewhere, or on another branch, stops before it switches anything.
  const wrongFolder = folderRefusal(cwd, { feature });
  if (wrongFolder) return { ok: false, ...wrongFolder };
  // The confirmation gates the Workflow call: nothing is branched, built or written while something stands that only
  // the user can confirm (rules 1 and 8).
  const confirmation = confirmationOf(cwd, path.resolve(cwd, plan));
  if (!confirmation.ok) return { ok: false, needs: 'confirmation', missing: confirmation.missing, reason: confirmation.reason };
  // A plan whose needs map is broken stops here, before any branch is made.
  const map = cardsLib.checkMap(fs.readFileSync(path.resolve(cwd, plan), 'utf8'));
  if (!map.ok) return { ok: false, needs: 'map', reason: map.reasons.join('; ') };
  if (pluginIsAnotherCheckout(cwd, path.resolve(__dirname, '..'))) return { ok: false, reason: 'the plugin that is running is another checkout of this repository, and the run builds in this one: an agent could edit the plugin\'s own files. Run it from the checkout the plugin was installed from.' };
  const other = takeOver ? null : otherRun(cwd, feature);
  if (other) return { ok: false, needs: 'other-run', other: other.feature, started: other.started, reason: `the run of "${other.feature}" (started ${other.started}) is not finished in this folder, and two runs at the same time in one folder are not supported: the second one moves the branch under the first. Wait until it ends. If it stopped and will not continue, ask the user, then run this command again with --take-over` };
  // Every card is a commit: without an author the run builds a card and cannot record it.
  const mainRepo = reposLib.isRepo(cwd);
  const noAuthor = mainRepo ? missingAuthor(cwd) : null;
  if (noAuthor) return { ok: false, needs: 'identity', reason: `git has no author for a commit in this repository, so the run could not commit a card: the user sets one (git config user.name and git config user.email), then run-start again. git says: ${lastLines(noAuthor.stderr, 1)}` };
  // The setup command runs on this machine, so it is run only as the user confirmed it.
  const planAtStart = fs.readFileSync(path.resolve(cwd, plan), 'utf8');
  const front = require('../hooks/lib/state.js').parseFrontMatter(planAtStart).data || {};
  const unconfirmed = Object.keys(front).filter((k) => (k === 'setup' || k.startsWith('setup@')) && String(front[k] || '').trim() && !require('./experts.js').settingConfirmed(planAtStart, k));
  const otherSetups = [...new Set([...unconfirmed, ...(confirmation.settingsChanged || []).filter((k) => k === 'setup' || k.startsWith('setup@'))])];
  if (otherSetups.length > 0) return { ok: false, needs: 'confirmation', missing: 'setup', reason: `the plan's ${otherSetups.map((k) => `\`${k}:\``).join(', ')} command is not the one the user confirmed: show it to the user, and when the user confirms it run present --confirm plan_confirmed and then present --confirm tests_confirmed` };
  // The plan's file name goes into the command lines of the run.
  if (/[$`"\r\n]/.test(plan)) return { ok: false, reason: `the plan's file name ${JSON.stringify(plan)} has a character that a shell reads: rename the file` };
  const name = `uw/run/${feature}`;
  // The repositories of the run (lib/repos.js): the folder's own, and each one the cards use, at the same place in the
  // run folder as in the session folder. Everything that can refuse the run is checked in each, before anything changes.
  const here = fs.realpathSync(cwd);
  const root = reposLib.rootOf(here);
  const used = reposLib.usedBy(root, cardsLib.parseCards(planAtStart));
  if (used.outside.length > 0) return { ok: false, needs: 'repos', reason: `a card path is in no git repository of the session folder ${fwd(root)}: ${used.outside.join(', ')}. Correct the plan, confirm it again and run run-start again` };
  const otherFolders = used.folders.filter(Boolean);
  // The run never switches the user's own checkouts: another repository is built only in a run folder.
  if ((otherFolders.length > 0 || !mainRepo) && root === here) return { ok: false, needs: 'run-folder', reason: `the cards change ${otherFolders.length ? `the repositories ${otherFolders.join(', ')}` : 'no repository of this folder'}, and this is not a run folder. Run run-worktree here, then run-start in the folder it prints` };
  // A start that stopped halfway made only some worktrees: the rest are made now, each checked first.
  if (root !== here) {
    const missing = worktreesToMake(root, cwd, feature, otherFolders);
    if (missing.stop) return { ok: false, needs: 'repos', reason: missing.stop };
    const made = makeEach(missing.todo, name);
    if (made.stop) return { ok: false, needs: 'repos', made: made.made, reason: made.stop };
  }
  const others = otherFolders.map((n) => ({ name: n, dir: path.join(cwd, n) }));
  const refuse = [];
  for (const r of others) {
    const noAuthorThere = missingAuthor(r.dir);
    if (noAuthorThere) return { ok: false, needs: 'identity', repo: r.name, reason: `git has no author for a commit in repository ${r.name}, so the run could not commit a card there: the user sets one in that repository (git config user.name and git config user.email), then run-start again. git says: ${lastLines(noAuthorThere.stderr, 1)}` };
  }
  // Before anything runs in a run folder: `setup:` could write through a link. It comes before the check for uncommitted
  // files, which would name a link that git does not ignore and give no word about its target.
  const places = [...(mainRepo ? [{ name: '', dir: cwd }] : []), ...others];
  const linked = linkedOut(places);
  if (linked) return linked;
  for (const r of others) {
    if (!String(front[reposLib.keyFor('test_command', r.name)] || '').trim()) refuse.push(`repository ${r.name} has cards and no test command: add \`test_command@${r.name}: <its full test command>\` to the plan's header`);
    const mark = takeOver ? null : otherRun(r.dir, feature);
    if (mark) refuse.push(`repository ${r.name}: the run of "${mark.feature}" (started ${mark.started}) is not finished there`);
    if (branchName(r.dir, { allowFail: true }) !== name) refuse.push(`repository ${r.name}: the folder ${fwd(r.dir)} is not on ${name}`);
    else if (!resume) {
      const left = dirtyFiles(r.dir, planAtStart, r.name, { firstStart: true });
      if (left.length > 0) refuse.push(`repository ${r.name} has uncommitted changes (${namedIn(r.name, left).join(', ')}): commit them or put them away first, the run starts from a clean state`);
    }
  }
  // A first start with uncommitted work stops: the first card would commit it as its own.
  const own = resume || !mainRepo ? [] : dirtyFiles(cwd, planAtStart, '', { firstStart: true });
  if (own.length > 0) {
    const reason = `the folder has uncommitted changes (${own.join(', ')}), and the first card would commit them as its own work: commit them or put them away, then run run-start again`;
    if (refuse.length === 0) return { ok: false, needs: 'uncommitted', files: own, reason };
    refuse.unshift(reason);
  }
  if (refuse.length > 0) return { ok: false, needs: 'repos', reason: refuse.join('; ') };
  const saveLib = require('../lib/save-work.js');
  const dirtyOf = (all) => all.map((p) => ({ ...p, files: dirtyFiles(p.dir, planAtStart, p.name) })).filter((p) => p.files.length > 0);
  // Rule 7, asked before anything changes or is switched: a restart saves uncommitted work only in a folder that is
  // proven to be the run's own. A checkout of the run branch would carry the work of another folder along.
  // The proof of the main folder is asked here also when it holds nothing now: the switch can make a file show that the
  // other branch ignored, and the save below has only this answer, because after the switch the branch proves nothing.
  const mainUnproven = resume && mainRepo ? saveLib.unproven(cwd, feature, { name: '', dir: cwd }) : '';
  if (resume) {
    for (const p of places) {
      const busy = saveLib.inProgress(p.dir);
      if (busy) return { ok: false, needs: 'unsafe-save', ...(p.name ? { repo: p.name } : {}), reason: `${p.name ? `repository ${p.name}: ` : ''}${busy} in the folder, so the run does not start and changes nothing. Finish it or give it up yourself, then run run-start again` };
    }
    const dirty = dirtyOf(places);
    const others2 = dirty.map((p) => ({ ...p, why: saveLib.unproven(cwd, feature, p) })).filter((p) => p.why);
    if (others2.length > 0) {
      const files = dirty.flatMap((p) => namedIn(p.name, p.files));
      return { ok: false, needs: 'uncommitted', files, reason: `the run has uncommitted changes (${files.join(', ')}), and the folder is not proven to be the run's own (${[...new Set(others2.map((p) => p.why))].join('; ')}), so nothing was saved or changed. Commit or put them away yourself before you resume, or resume in the folder of the run` };
    }
    for (const p of dirty) {
      const why = saveLib.unsafe(p.dir, p.files);
      if (why) return { ok: false, needs: 'unsafe-save', ...(p.name ? { repo: p.name } : {}), reason: `the uncommitted work of the run folder cannot be saved safely, so the run does not start: ${p.name ? `repository ${p.name}: ` : ''}${why}. No file was changed or deleted` };
    }
  }
  // What earlier test runs recorded deletes nothing from this start on. It happens before `setup:` and the baseline, so
  // that what they make can be deleted.
  for (const p of places) require('../hooks/verify.js').startRecord(p.dir);
  let branch;
  if (!mainRepo) branch = { ok: true, branch: name, created: false };
  else if (resume && branchName(cwd) !== name) {
    if (git(cwd, ['rev-parse', '--verify', '-q', `refs/heads/${name}`], { allowFail: true }).status !== 0) return { ok: false, reason: `nothing to resume: there is no ${name}` };
    const failed = switchTo(cwd, name);
    if (failed !== null) return { ok: false, reason: `could not check out ${name}: ${failed}` };
    branch = { ok: true, branch: name, created: false };
  } else branch = runBranch(cwd, { feature });
  if (!branch.ok) return branch;
  // The plan on the run branch is the one the run builds: it is asked the same before anything changes it.
  const onBranch = confirmationOf(cwd, path.resolve(cwd, plan));
  if (!onBranch.ok) return { ok: false, needs: 'confirmation', missing: onBranch.missing, reason: onBranch.reason, branch: branch.branch };
  if (branch.created) fs.rmSync(filesLog(cwd, feature), { force: true });
  // A resume of one card: what can never work is refused here, before anything but the checkout of the run branch,
  // where the plan holds the card's state. `restoring`: its held work comes back (it is not run again from its tests).
  let restoring = null;
  if (resume && resume.card) {
    const planNow = fs.readFileSync(path.resolve(cwd, plan), 'utf8');
    const all = cardsLib.parseCards(planNow);
    const target = cardsLib.findCard(planNow, resume.card);
    if (!target) return { ok: false, reason: `no card "${resume.card}" in ${plan}` };
    const gone = cardsLib.goneCards(all).get(target.name);
    if (gone) return { ok: false, needs: 'dropped', reason: gone.on ? `card ${target.name} depends on ${gone.on}, and card ${gone.root} was dropped (drop-card), so no run builds it` : `card ${target.name} was dropped (drop-card), so no run builds it. Its held work stays on its branches` };
    if (!(target.decision && !resume.accept)) {
      try {
        const held = heldBranch(homeOf(cwd, planNow).dir, target, feature);
        restoring = { held, elsewhere: heldElsewhere(cwd, planNow, target.name, held) };
      } catch (err) {
        if (!err.result) throw err;
        return { ok: false, ...err.result, reason: err.message };
      }
    }
  }
  // After every check that refuses, and before `setup:`, the .gitignore line and the baseline: what these make is not
  // part of the work that is saved.
  if (resume) {
    // Each repository of the run folder saves its own work, on one side branch name.
    const dirty = dirtyOf(places);
    const own = (dirty.find((p) => !p.name) || { files: [] }).files;
    if (own.length > 0 && mainUnproven) return { ok: false, needs: 'uncommitted', files: own, branch: branch.branch, reason: `after the switch to ${branch.branch} the folder has uncommitted changes (${own.join(', ')}), and the folder is not proven to be the run's own (${mainUnproven}), so no file was saved or changed. Commit or put them away yourself before you resume, or resume in the folder of the run` };
    if (dirty.length > 0) {
      const kept = saveRunWork(cwd, { feature, places, dirty });
      if (kept.saved) done.saved = kept.saved;
      if (kept.stop) return kept.stop;
    }
  }
  const ignored = mainRepo ? ensureIgnored(cwd) : { added: false };
  let ignoreCommit = null;
  if (ignored.added) {
    const failed = commitIgnore(cwd);
    if (failed !== null) return { ok: false, reason: `could not commit the .gitignore line: ${failed}` };
    ignoreCommit = git(cwd, ['rev-parse', '--short', 'HEAD']).stdout.trim();
  }
  const pluginRoot = path.join(__dirname, '..');
  let setupRan = false;
  // The checkout of a run branch can bring a link too.
  const broughtIn = linkedOut(places);
  if (broughtIn) return { ...broughtIn, branch: branch.branch };
  // On a resume too: the checkout may be a new one, or its ignored files may be gone since the first start. On a resume
  // this, and the baseline, come before any held work is back and before the plan changes: after a stop here the same
  // command works.
  for (const place of places) {
    const setup = String(front[reposLib.keyFor('setup', place.name)] || '').trim();
    if (!setup) continue;
    const where = place.name ? { repo: place.name } : {};
    const done = spawnSync(setup, { cwd: place.dir, shell: true, encoding: 'utf8', timeout: SETUP_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 });
    if (done.status !== 0) return { ok: false, needs: 'setup', ...where, branch: branch.branch, reason: `${place.name ? `repository ${place.name}: ` : ''}the plan's setup command failed (${done.status === null ? 'cut short' : `exit ${done.status}`}): ${setup}`, log: lastLines(`${done.stdout || ''}\n${done.stderr || ''}${done.error ? `\n${done.error.message}` : ''}`, 20) };
    // Before the next setup and the baseline, which would run through a link this command made.
    const made = linkedOut(places);
    if (made) return { ...made, branch: branch.branch };
    // The whole tree, not the difference this call made: a second call would find the file there already and go on.
    const left = namedIn(place.name, dirtyFiles(place.dir, planAtStart, place.name, { firstStart: !resume }));
    if (left.length > 0) return { ok: false, needs: 'setup', ...where, branch: branch.branch, files: left, reason: `${place.name ? `repository ${place.name}: ` : ''}the tree has uncommitted changes after the plan's setup command, so a card would commit them: ${left.slice(0, 8).join(', ')}${left.length > 8 ? ', ...' : ''}. The command made them, or they were there before it: change the command so that it makes no file that git does not ignore, or commit or remove them, then run run-start again` };
    setupRan = true;
  }
  if (resume) {
    // Every resume (the held edits of fixes are excluded): an edit that no record holds, such as that of a fix whose
    // answer never reached the run, would be tested by the full run, or committed by a card as its own work.
    const trees = [...places, ...((restoring && restoring.elsewhere) || []).filter((r) => !others.some((o) => o.name === r.name))];
    const dirty = trees.flatMap((r) => namedIn(r.name, dirtyFiles(r.dir, planAtStart, r.name)));
    if (dirty.length > 0) return { ok: false, needs: 'uncommitted', branch: branch.branch, files: dirty, reason: `the run has uncommitted changes (${dirty.join(', ')}); commit or discard them yourself before you resume` };
  }
  // The commit each run branch was at after its first start: what a branch committed since is work of the run, so a
  // failure there is not shown to be old (rule 9). A branch made now has none.
  const earlierRecord = jsonFile(path.join(runDir(cwd, feature), 'run.json')) || {};
  const worked = (dir, base, created) => !created && committedByRun(dir, base).length > 0;
  // The one rule for whether a record still counts (verify.js baselineStatus): same command, same plan, and its commit
  // on this line of work, so a list the user accepted still counts after later commits.
  const baselineFor = (dir, command, repo, own) => {
    const existing = require('../hooks/verify.js').readBaseline(dir);
    if (baselineKept(existing, dir, command, plan, resume)) {
      const stop = tryCheck(cwd, { plan, branch: name, repo, worked: own, command: String(front[reposLib.keyFor('check_command', repo)] || '').trim() });
      return stop ? { stop } : { baseline: { taken: false, kept: true, failures: existing.failures.length } };
    }
    return takeBaseline(cwd, { plan, branch: name, dir, repo, worked: own });
  };
  const planCommand = String(require('../hooks/lib/state.js').parseFrontMatter(fs.readFileSync(path.resolve(cwd, plan), 'utf8')).data.test_command || '');
  // A main folder with no test command of its own, in a plan whose other repositories have theirs, has no suite to
  // take a baseline of: the run tests each repository with its own command (the Cortex M0b plan, 2026-12-11).
  const ownSuite = Boolean(planCommand.trim()) || !others.some((r) => String(front[reposLib.keyFor('test_command', r.name)] || '').trim());
  const main = mainRepo && ownSuite ? baselineFor(cwd, planCommand, '', worked(cwd, earlierRecord.workBase, branch.created)) : {};
  if (main.stop) return main.stop;
  const baseline = main.baseline;
  const started = [];
  // Each repository's base is the commit its run branch was at when the run first started: failures there are old.
  for (const r of others) {
    const command = String(front[reposLib.keyFor('test_command', r.name)] || '').trim();
    const earlierBase = ((earlierRecord.repos || {})[r.name] || {}).base;
    const taken = baselineFor(r.dir, command, r.name, worked(r.dir, earlierBase, !earlierBase));
    if (taken.stop) return taken.stop;
    started.push({ name: r.name, dir: fwd(r.dir), branch: name, created: !earlierBase, base: earlierBase || headOf(r.dir).slice(0, 12), baseline: taken.baseline, related: namesTests(front[reposLib.keyFor('test_related_command', r.name)]) });
  }
  // A card left at `running` is one a run died inside: --resume runs it again, and says so.
  const planCards = cardsLib.parseCards(fs.readFileSync(path.resolve(cwd, plan), 'utf8'));
  const interrupted = planCards.filter((c) => /^running\b/.test(c.status || '')).map((c) => c.name);
  if (resume && resume.card) {
    const held = planCards.find((c) => c.name.toLowerCase() === String(resume.card).toLowerCase());
    if (held && held.decision && !resume.accept) {
      // Not accepted: the card runs again from its tests, told to stay within the plan. Its held
      // work stays on the parked branch for reference and is not brought back.
      // The decision line stays until the card is committed (card-commit clears it) or held again,
      // so calling this twice takes the same path: a second call without --accept never falls
      // through to the accept path and brings the unaccepted work back.
      writePlanField(cwd, plan, held.name, 'parked', null);
      setStatus(cwd, plan, held.name, 'pending');
      resume = runRules.resumeObject({ flag: resume, held, feature });
    } else {
      // Accepted: the decision goes into the plan's Decisions, so it is planned from now on, and the
      // plan is confirmed again with it, by the user's own --accept.
      const home = homeOf(cwd, planAtStart);
      const parked = restoring ? namedIn(home.name, parkedNames(home.dir, restoring.held.ref)) : [];
      let back;
      try {
        back = unpark(cwd, { plan, card: resume.card, feature });
      } catch (err) {
        if (!err.result) throw err;
        return { ok: false, branch: branch.branch, ...err.result, reason: err.message };
      }
      // Written only now, when the held work is back: a stop before this leaves the card held and the plan as it was.
      if (held && held.decision) acceptDecision(cwd, plan, held);
      // What the user accepted with --accept and no card's paths cover is recorded on the card, so the
      // commit check judges those files by this card's experts and not by the plan's whole line.
      if (resume.accept) {
        const globRe = require('./experts.js').globToRegExp;
        const outside = parked.filter((f) => !planCards.some((c) => c.paths.length > 0 && cardsLib.covers(c.paths, f, globRe)));
        if (outside.length > 0) writePlanField(cwd, plan, (held && held.name) || resume.card, 'accepted', outside.sort().join(', '));
      }
      // The card as the plan names it: run.js compares the name as it is, and the card still has its `parked:` line.
      // Why the card stopped, from its park, as background for the run that continues it.
      let lastStop = '';
      try {
        lastStop = fs.readFileSync(path.join(cardDir(cwd, feature, back.card), 'park-reason.txt'), 'utf8').trim();
      } catch {}
      markPersonStop(cwd, plan, feature, back.card);
      resume = runRules.resumeObject({ flag: { ...resume, card: back.card }, held, back, feature, lastStop });
    }
  }
  // A plan that changed in nothing the user must confirm is confirmed again by code (rule 8). It is written here, after
  // every refusal; the record keeps what the report lists as changed.
  if (confirmationOf(cwd, path.resolve(cwd, plan)).stale) {
    const file = path.resolve(cwd, plan);
    fs.writeFileSync(file, require('./experts.js').setConfirmed(fs.readFileSync(file, 'utf8'), 'tests_confirmed', { byCode: true }));
  }
  // A card that only runs the full suite and the checks is dropped: the run's full run at its end does exactly that.
  const redundant = require('./needs.js').redundantCards(fs.readFileSync(path.resolve(cwd, plan), 'utf8'), { testCommand: planCommand, checkCommand: String(front.check_command || '') });
  for (const r of redundant) setStatus(cwd, plan, r.card, `dropped; ${REDUNDANT}${r.reason}`);
  for (const c of planCards) {
    if (c.committed || c.parked || c.status || redundant.some((r) => r.card === c.name)) continue;
    setStatus(cwd, plan, c.name, 'pending');
  }
  for (const r of started) {
    writeJson(activeFile(r.dir), { feature, plan: fwd(path.resolve(cwd, plan)), main: fwd(cwd), started: new Date().toISOString() });
  }
  const argsFile = path.join(ownDir, 'run.args.json');
  fs.mkdirSync(ownDir, { recursive: true });
  // The plan's situation, its pinned tests and the cards that verify a need, which run.js reads.
  const planNow = fs.readFileSync(path.resolve(cwd, plan), 'utf8');
  const { situation, map: needMap } = cardsLib.parseNeeds(planNow);
  const situationArgs = situation ? { situation: situation.word, pinned: require('./needs.js').pinnedIds(planNow), verifyCards: [...new Set(needMap.flatMap((m) => m.verify))] } : {};
  // Read once, from the plan this start found confirmed: an agent gets no command that changed since.
  const appCommands = require('../lib/confirm.js').appCommandsOf(planNow);
  fs.writeFileSync(argsFile, `${JSON.stringify({ plan: fwd(plan), feature, related: namesTests(front.test_related_command), ...situationArgs, ...(Object.keys(appCommands).length ? { appCommands } : {}), session: crypto.randomBytes(8).toString('hex'), ...(started.length ? { repos: started.map((r) => ({ name: r.name, dir: r.dir, related: r.related })) } : {}), ...(resume ? { resume } : {}), ...(implementerModel ? { implementerModel } : {}), ...(runnerModel ? { runnerModel } : {}), ...(diagnoserModel ? { diagnoserModel } : {}) }, null, 2)}\n`);
  const memoryRoot = path.resolve(cwd, memoryLib.rootOfPlan(fs.readFileSync(path.resolve(cwd, plan), 'utf8')));
  let warnings = [];
  if (fs.existsSync(path.join(memoryRoot, 'memory.md'))) {
    try {
      warnings = memoryLib.workingProblems(memoryRoot).map((p) => p.text);
    } catch (e) {
      warnings = [`memory check failed: ${e.message}`];
    }
  }
  // runReport reads them back from here: the report is built from the run's result, which never held them.
  fs.mkdirSync(runDir(cwd, feature), { recursive: true });
  // The plan of this run, for `resume-target`: --plan and --feature are given apart, so the name of one does not say the other.
  const runSaved = runRecord(cwd, feature) || {};
  // The commit each other repository's run branch started from, kept from the first start: the review's range there.
  const bases = { ...(runSaved.repos || {}) };
  for (const r of started) if (!bases[r.name] || !bases[r.name].base) bases[r.name] = { dir: r.dir, base: r.base || git(r.dir, ['rev-parse', '--short=12', 'HEAD']).stdout.trim() };
  // The folder this start used and its branch: while the run is active, its commands work only there.
  const workBase = !mainRepo ? '' : !branch.created && runSaved.workBase ? runSaved.workBase : headOf(cwd);
  const recordsLib = require('../lib/records.js');
  const savedRecords = recordsLib.saveAll(mainRepo ? cwd : '', started);
  // The ids are also kept in the git dir, outside the work tree: run.json is a file an agent can edit.
  recordsLib.saveStore(cwd, feature, savedRecords);
  writeJson(path.join(runDir(cwd, feature), 'run.json'), { ...runSaved, feature, plan: fwd(plan), workBase, ...folderFields(cwd, branch.branch), ...(Object.keys(bases).length ? { repos: bases } : {}), records: savedRecords }, 2);
  // A new run lists no work that an earlier one saved.
  if (!resume) fs.rmSync(savedFile(cwd, feature), { force: true });
  writeJson(path.join(runDir(cwd, feature), 'memory-warnings.json'), warnings);
  writeJson(activeFile(cwd), { feature, plan: fwd(plan), started: new Date().toISOString() });
  const s = require('./experts.js').stageScript(pluginRoot, cwd, 'run', { argsFile });
  const embedded = JSON.parse(/^const EMBEDDED_ARGS = (.*)$/m.exec(fs.readFileSync(s.scriptPath, 'utf8'))[1]);
  // The warnings of the packs just built, for the report: a warning once, however many cards carry it. They are kept in
  // run.json with those of earlier starts.
  const kept = runRecord(cwd, feature) || {};
  const packWarnings = Array.isArray(kept.packWarnings) ? kept.packWarnings : [];
  const said = new Set(packWarnings.map((w) => w.reason));
  for (const c of embedded.cards) {
    const pre = c.preflight || {};
    for (const w of (pre.warnings || []).filter((x) => !said.has(x))) {
      said.add(w);
      packWarnings.push({ card: c.name, kind: 'warning', reason: w });
    }
  }
  if (packWarnings.length > 0) writeJson(path.join(runDir(cwd, feature), 'run.json'), { ...kept, packWarnings }, 2);
  const failed = embedded.cards.filter((c) => c.preflight && c.preflight.ok === false).map((c) => ({ card: c.name, reason: c.preflight.reason }));
  return { ok: true, branch: branch.branch, created: branch.created, ...(started.length ? { repos: started } : {}), warnings, ...(ignoreCommit ? { ignoreCommit } : {}), ...(setupRan ? { setup: 'ran' } : {}), baseline, scriptPath: s.scriptPath, cards: embedded.cards.map((c) => c.name), preflightFailed: failed, ...(redundant.length ? { droppedAtStart: redundant } : {}), ...(interrupted.length ? { interrupted } : {}) };
}

/**
 * What the script leaves for the end, in the order the script used to do it: the notes still queued, the lesson commits, the
 * saved review and the run-state record. `result.finish` holds what they need. Returns what each
 * did and `patch`: the parts of the result that hold what only these steps know (the lesson commits, the head recorded).
 * `prior` is what an earlier call of the same result did: a part that finished then is not done again.
 */
function finishRun(cwd, result, prior = {}) {
  const feature = result.feature;
  const f = result.finish || {};
  const dir = runDir(cwd, feature);
  const fileOf = (name, data) => {
    const file = path.join(dir, name);
    writeJson(file, data, 1);
    return file;
  };
  const attempt = (fn) => {
    try {
      return fn();
    } catch (err) {
      return { ok: false, reason: err.message };
    }
  };
  const done = {};
  // Work committed after the review (by hand, before this command) was read by no reviewer: nothing is recorded for it.
  const moved = Object.entries((f.record || {}).heads || {}).filter(([name, sha]) => sha && !sameWork(path.join(cwd, name), sha)).map(([name, sha]) => `${name ? `${name} ` : ''}${sha}`);
  const had = (name) => Boolean(prior[name]) && prior[name].ok !== false;
  if (Array.isArray(f.notes) && f.notes.length > 0) done.notes = had('notes') ? prior.notes : attempt(() => loopNotes(cwd, { feature, notesFile: fileOf('notes-finish.json', f.notes) }));
  let harvest = result.harvest || {};
  let harvestAgain = false;
  if (Array.isArray(f.proposals)) {
    harvestAgain = !had('harvest');
    const commit = () => {
      const on = branchName(cwd);
      if (result.branch && on !== result.branch) return { ok: false, reason: `HEAD is ${on}, not ${result.branch}, so no lesson is committed` };
      return commitLessons(cwd, { feature, from: fileOf('harvest.json', f.proposals) });
    };
    let made = harvestAgain ? attempt(commit) : prior.harvest;
    // What an earlier call committed before it failed stays in the list: the report names every lesson commit.
    if (harvestAgain && prior.harvest) made = { ...made, commits: [...(prior.harvest.commits || []), ...(made.commits || [])] };
    harvest = { ...harvest, commits: made.commits || [], refused: made.refused || [], ...(made.ok ? {} : { error: made.reason || 'harvest-branch printed nothing' }) };
    done.harvest = made;
  }
  if (f.holdReview && moved.length === 0) done.holdReview = had('holdReview') ? prior.holdReview : attempt(() => runState(cwd, { feature, holdReview: fileOf('review-held.json', f.holdReview) }));
  const record = { ...f.record, review: Boolean((f.record || {}).review) && moved.length === 0 };
  const harvestDone = Boolean(harvest.ran) && !harvest.error;
  let recState = null;
  if (record.review || harvestDone) {
    recState = had('record') && !harvestAgain ? prior.record : attempt(() => runState(cwd, { feature, record: true, review: record.review, harvest: harvestDone, open: record.open }));
    done.record = recState;
  }
  const head = (record.review && recState && recState.ok && recState.reviewed && recState.reviewed.head) || '';
  const put = (text) => (typeof text === 'string' ? text.split('..@@HEAD@@').join(`..${head || 'HEAD'}`).split('@@HEAD@@').join(head || 'the run head') : text);
  const unread = moved.length > 0 && result.reviewed ? `NOT REVIEWED: work was committed after the review of ${moved.join(', ')}${(/\. NOT READY TO MERGE: .*$/s.exec(result.reviewedText) || [''])[0]}` : '';
  const patch = {
    harvest,
    summary: put(unread ? String(result.summary).split(result.reviewedText).join(unread) : result.summary),
    reviewedText: unread || put(result.reviewedText),
    ...(unread ? { reviewed: null } : result.reviewed ? { reviewed: { ...result.reviewed, head: result.reviewed.head === '@@HEAD@@' ? head : result.reviewed.head, ...(Array.isArray(result.reviewed.ranges) ? { ranges: result.reviewed.ranges.map(put) } : {}) } } : {}),
  };
  return { done, patch };
}

/**
 * Everything after the run, as one command: keep the Workflow output file, write the report from it,
 * and add the ledger row with the numbers the output file holds (agents, tokens, and the duration
 * from the agents' own start and end times), so none is retyped.
 */
function runFinish(cwd, { output, runId = '', plan = '' }) {
  if (!output) throw new Error('run-finish needs --output <the Workflow output file>');
  const raw = fs.readFileSync(path.resolve(cwd, output), 'utf8');
  const ledger = require('./ledger.js');
  // Before anything is written: the run folder check, for the run the result names, else the run this folder marks,
  // else every active run of the repository.
  let finishing = '';
  try {
    finishing = ledger.unwrapResult(raw).feature || '';
  } catch {}
  if (!finishing) finishing = (jsonFile(activeFile(cwd)) || {}).feature || '';
  holdFolder(cwd, { feature: finishing });
  const key = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16);
  // In the folder of its feature; a result that names no run is kept under a name of its own.
  const saved = finishing ? path.join(runDir(cwd, finishing), 'run.result.json') : path.join(cwd, '.ultimate-workflow', 'run', `result-${key}.json`);
  fs.mkdirSync(path.dirname(saved), { recursive: true });
  fs.writeFileSync(saved, raw);
  const result = ledger.unwrapResult(raw);
  // The record of this result: what each end step did, the report, the ledger row and the plan status too. A second call
  // does only what did not finish, and a result that is not ok adds its row once.
  const recordFile = result.ok === true ? (result.feature ? path.join(runDir(cwd, result.feature), 'finished.json') : '') : path.join(cwd, '.ultimate-workflow', 'run', `finished-${key}.json`);
  const before = recordFile ? jsonFile(recordFile) : null;
  const again = Boolean(before && before.key === key);
  const everyPartOk = again && Object.values(before.parts || {}).every((p) => p && p.ok !== false);
  if (everyPartOk && result.ok === true) {
    const rebuilt = runReport(cwd, { result: saved, patch: before.patch });
    return { ok: true, alreadyFinished: true, report: rebuilt.report, summary: rebuilt.summary, counts: rebuilt.counts, stopped: rebuilt.stopped, finish: before.parts };
  }
  if (everyPartOk && Object.keys(before.parts || {}).length > 0) {
    const l = before.parts.ledger || {};
    return { ok: false, alreadyFinished: true, reason: result.error || 'the run result is not ok', finish: before.parts, ledger: l.ledger || {} };
  }
  // The run is over, however it ended: its mark goes, so the next run can start.
  let ended = result.feature || '';
  try {
    const mark = JSON.parse(fs.readFileSync(activeFile(cwd), 'utf8'));
    // A result that names no feature (a run that failed before it had one) ends the run this folder's mark names.
    if (!ended) ended = mark.feature || '';
    if (mark.feature === ended) fs.rmSync(activeFile(cwd), { force: true });
  } catch {}
  try {
    const saved = JSON.parse(fs.readFileSync(path.join(runDir(cwd, ended), 'run.json'), 'utf8'));
    for (const r of Object.values(saved.repos || {})) {
      try {
        if (JSON.parse(fs.readFileSync(activeFile(r.dir), 'utf8')).feature === ended) fs.rmSync(activeFile(r.dir), { force: true });
      } catch {}
    }
  } catch {}
  let wrapper = {};
  try {
    wrapper = JSON.parse(raw);
  } catch {}
  const agents = Array.isArray(wrapper.workflowProgress) ? wrapper.workflowProgress.filter((x) => x && x.type === 'workflow_agent') : [];
  const starts = agents.map((a) => a.startedAt).filter(Number.isFinite);
  const ends = agents.map((a) => a.startedAt + (a.durationMs || 0)).filter(Number.isFinite);
  const row = {
    runId: runId || (output.match(/wf_[A-Za-z0-9-]+/) || [])[0] || 'run',
    tokens: typeof wrapper.totalTokens === 'number' ? wrapper.totalTokens : agents.reduce((n, a) => n + (a.tokens || 0), 0),
    ...(typeof wrapper.agentCount === 'number' ? { agents: wrapper.agentCount } : {}),
    ...(starts.length ? { durationMs: Math.max(...ends) - Math.min(...starts) } : {}),
    ...(plan || result.plan ? { plan: plan || result.plan } : {}),
    // Tokens per phase and per lane, from the host's own count of each agent (a card's agents under `card:<name>`).
    ...laneTokens(agents),
  };
  // The end of the run, which the script leaves to code.
  const parts = {};
  const prior = again ? before.parts || {} : {};
  let broke = null;
  const step = (name, fn) => {
    if (prior[name] && prior[name].ok !== false) return (parts[name] = prior[name]);
    try {
      return (parts[name] = { ok: true, ...fn() });
    } catch (err) {
      broke = broke || err;
      parts[name] = { ok: false, reason: err.message };
      return null;
    }
  };
  // The plan's own record of the run: a Run status block, and every card's last status (the last
  // card's sha was written after its commit), committed on the run branch. It goes before the lessons,
  // which are the branch's last commits.
  const planFile = plan || result.plan;
  if (result.ok === true && planFile && fs.existsSync(path.resolve(cwd, planFile))) {
    step('planStatus', () => {
      const reportFile = rel(cwd, path.join(runDir(cwd, result.feature), 'report.md'));
      const counts = writeRunStatus(cwd, planFile, { branch: result.branch || `uw/run/${result.feature}`, report: reportFile, date: new Date().toISOString().slice(0, 10) });
      return { planStatus: { counts, ...commitPlan(cwd, planFile, `plan: run status for ${result.feature}`) } };
    });
  }
  let patch = null;
  if (result.ok === true) {
    const made = finishRun(cwd, result, prior);
    Object.assign(parts, made.done);
    patch = made.patch;
  }
  if (patch) Object.assign(result, patch);
  let report = null;
  if (result.ok === true) {
    try {
      report = runReport(cwd, { result: saved, patch });
      parts.report = { ok: true };
    } catch (err) {
      broke = broke || err;
      parts.report = { ok: false, reason: err.message };
    }
  }
  // The row is added once, however often the end steps run again.
  let ledgerPart = null;
  if (!(result.ok === true && !report)) {
    ledgerPart = step('ledger', () => {
      const entry = ledger.addRun(cwd, 'run', row, raw);
      const catches = ledger.readAll(cwd).filter((e) => e.kind === 'catch' && e.run === entry.id).length;
      return { ledger: { runId: row.runId, tokens: row.tokens, agents: row.agents, durationMs: row.durationMs, catches } };
    });
  }
  if (recordFile) writeJson(recordFile, { key, runId: row.runId, parts, patch }, 1);
  if (broke) throw broke;
  const planStatus = parts.planStatus && parts.planStatus.planStatus;
  const shown = (ledgerPart && ledgerPart.ledger) || { runId: row.runId, tokens: row.tokens, agents: row.agents, durationMs: row.durationMs, catches: 0 };
  return { ok: result.ok === true, ...(report ? { report: report.report, summary: report.summary, counts: report.counts, stopped: report.stopped } : { reason: result.error || 'the run result is not ok' }), ...(planStatus ? { planStatus } : {}), finish: parts, ledger: shown };
}

// ---- the loop of one card: rounds, repeats and the log of what the agent decided alone ----

const CARD_KINDS = ['task', 'verify'];
const LOOP_KINDS = ['fix', 'test-correction', 'wiring', 'env', 'unproven', 'dispute', 'input', 'root-cause', 'test-record'];
// The kinds of that log that have a row in lib/holds.js; and those the notes of the report and the final review get.
const LOG_RULES = { input: 5, unproven: 10, 'root-cause': 11, 'test-correction': 12, 'test-record': 12, dispute: 13, env: 14 };
const FLAG_KINDS = ['unproven', 'dispute', 'root-cause', 'test-record'];
const FAILURE_CUT = 4000;

const logFile = (cwd, feature) => path.join(runDir(cwd, feature), 'agent-decisions.json');

function readLog(cwd, feature) {
  const file = logFile(cwd, feature);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
}

// Rule 11: the rounds with failing tests that code cannot name end the loop at this number; at the second of them the
// root cause is analysed.
const UNREADABLE_LIMIT = 5;
const UNREADABLE_ANALYSIS = 2;
// How many names an answer and a reason hold: the whole list is compared.
const NAMES_SHOWN = 20;
// What a red round with no failed run of verify.js says: the agent ran no test, or ran none through verify.js.
const NO_FAILED_RUN = 'verify did not run or could not read the failing tests (verify.js recorded no failed run in this round)';
const hashOf = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);

/** What verify.js recorded of a failed run in `dir`, taken away as it is read; null with none. A broken record is `{}`. */
function takeFailedRecord(dir) {
  const file = path.join(dir, require('../hooks/verify.js').FAILED_RECORD);
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
  fs.rmSync(file, { force: true });
  try {
    return JSON.parse(text) || {};
  } catch {
    return {};
  }
}

/**
 * The failing tests of a red round, from what verify.js recorded in each repository of the plan, never from a text that
 * an agent copied: `{ names }`, sorted, or `{ why }` when no list can be trusted. A list is trusted when verify.js says
 * that its names account for every failure, and when the files are still those of that run, so that the run of an earlier
 * round or of another agent never counts. For a full run (`fullRun`, its plan) each repository whose full run did not
 * pass needs such a record. The records are taken away as they are read. `fingerprint` is the tree of those runs, one
 * per repository, so that a round which changed no file can be told.
 */
function failingTests(cwd, { plan = '', fullRun = '' }) {
  const planFile = fullRun || plan;
  const planText = planFile ? fs.readFileSync(path.resolve(cwd, planFile), 'utf8') : '';
  const all = planFile ? placesOf(cwd, planText) : [{ name: '', dir: cwd }];
  // A full run is made only where the plan gives a test command: a folder with none has no run to read.
  const front = fullRun ? require('../hooks/lib/state.js').parseFrontMatter(planText).data || {} : {};
  const places = fullRun ? all.filter((p) => String(front[reposLib.keyFor('test_command', p.name)] || '').trim()) : all;
  const taken = places.map((place) => ({ place, record: takeFailedRecord(place.dir) }));
  const wanted = taken.filter((x) => (fullRun ? (jsonFile(path.join(x.place.dir, '.ultimate-workflow', 'verify.json')) || {}).passed !== true : x.record));
  // With no list, `tree` is the tree as it is now (each repository's commit and changes), so that a round which changed
  // no file can still be told.
  const tree = () => places.map((p) => `${p.name}:${headOf(p.dir)}:${require('./experts.js').testFingerprint(p.dir)}`).join('|');
  const no = (place, why) => ({ why: `${place && place.name ? `repository ${place.name}: ` : ''}${why}`, tree: tree() });
  if (wanted.length === 0) return no(null, NO_FAILED_RUN);
  const names = [];
  const prints = [];
  for (const { place, record } of wanted) {
    if (!record) return no(place, NO_FAILED_RUN);
    if (record.fingerprint !== require('./experts.js').testFingerprint(place.dir)) return no(place, 'the files changed after the failed run, so it is no run of the tree as it is');
    if (record.recognised !== true || !Array.isArray(record.failures) || record.failures.length === 0) return no(place, 'the output of the failed run does not name each test that failed');
    names.push(...record.failures.map((n) => (place.name ? `${place.name}: ${n}` : String(n))));
    // The commit is part of it: a fingerprint is of the changes since HEAD, which a commit between two rounds empties.
    prints.push(`${place.name}:${headOf(place.dir)}:${record.fingerprint}`);
  }
  return { names: [...new Set(names)].sort(), fingerprint: prints.join('|') };
}

/**
 * The outcome of one round of a card's loop. Code decides, never the agent. Anything it cannot
 * read or does not understand ends as `decision`, so a broken loop stops and never runs on.
 *
 * Rule 11 is the one rule that ends a loop. It compares the lists of failing test names (failingTests; `plan` names
 * the repositories, `fullRun` is the plan of a failed full run), and there is no round limit while the list changes.
 * When a list repeats for the first time in the loop, the answer is `continue` with `analyse: 'list'`: the root cause is
 * analysed before the next attempt. After that, a list that was seen before ends the loop with `decision`. Rounds whose
 * names cannot be trusted are counted over the whole loop, and are no repeat and no new list: the second has
 * `analyse: 'unreadable'`, the fifth is a `decision`. So a loop ends unless each round brings a list of names that is new.
 * The one other stop: a red round with the same failing tests and the same tree as the red round before it changed no
 * file, so it ends the loop with `decision` at once. Card v3 of the host-practice run changed nothing for three rounds.
 * The same holds for two unreadable rounds in a row on the same tree: card b.13.ci of the Cortex M0b run ran five such
 * rounds against an edit that the permission classifier refused each time.
 * `failureFile` is what the round reported: the next round and the diagnosis read it.
 */
function loopStep(cwd, { feature, card, round, kind = 'task', status, failureFile = '', fullRun = '', plan = '', noted = false }) {
  const stop = (reason) => ({ ok: true, outcome: 'decision', reason });
  const n = Number(round);
  if (!Number.isInteger(n) || n < 1) return stop(`--round "${round}" is not a round number`);
  if (!CARD_KINDS.includes(kind)) return stop(`--kind "${kind}" is not task or verify`);
  if (status !== 'green' && status !== 'red') return stop(`--status "${status}" is not green or red`);
  const file = path.join(cardDir(cwd, feature, card), 'loop.json');
  let state = { kind, rounds: {} };
  if (n > 1) {
    if (!fs.existsSync(file)) return stop(`round ${n} has no state of round ${n - 1}`);
    try {
      state = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (err) {
      return stop(`the state of the loop is not readable (${err.message})`);
    }
    if (!state || typeof state.rounds !== 'object' || state.rounds === null || !state.rounds[n - 1]) return stop(`the state of the loop has no round ${n - 1}`);
  }
  const entry = { status };
  const out = { ok: true, round: n, rounds: n };
  let outcome;
  let reason = '';
  // Taken in every round, a green one too, so that no round reads the run of an earlier one.
  const tests = failingTests(cwd, { plan, fullRun });
  if (status === 'green') {
    if (!noted) outcome = 'resolved';
    else if (readLog(cwd, feature).some((d) => d.card === String(card) && d.round === n)) outcome = 'resolved-note';
    else return stop(`round ${n} is green with a note, and the log has no loop-note of card ${card} for this round`);
  } else {
    const said = failureFile ? fs.readFileSync(path.resolve(cwd, failureFile), 'utf8') : '';
    // A second call for a round that was judged keeps the list that the first one read.
    const before = n > 1 ? state.rounds[n] : null;
    const list = !tests.names && before && before.status === 'red' && before.names ? { names: before.names, fingerprint: before.fingerprint } : tests;
    const shown = said.trim() ? said : (list.names || []).join('\n') || (fullRun ? list.why : '');
    if (!shown.trim()) return stop('a red round has no failure text');
    const chars = Array.from(shown);
    out.cut = chars.length > FAILURE_CUT;
    out.failure = out.cut ? chars.slice(0, FAILURE_CUT).join('') : shown;
    if (out.cut) out.dropped = chars.length - FAILURE_CUT;
    const earlier = Object.entries(state.rounds).filter(([r]) => Number(r) < n).map(([, e]) => e).filter((e) => e.status === 'red');
    if (list.names) {
      entry.names = list.names;
      // The run compares this between two cards (rule 22). A round with no list has none.
      entry.hash = out.hash = hashOf(JSON.stringify(list.names));
      out.failures = list.names.slice(0, NAMES_SHOWN);
      if (list.fingerprint) entry.fingerprint = list.fingerprint;
      const last = earlier[earlier.length - 1];
      const shownNames = `${out.failures.join(', ')}${list.names.length > NAMES_SHOWN ? ` and ${list.names.length - NAMES_SHOWN} more` : ''}`;
      if (last && entry.fingerprint && last.fingerprint === entry.fingerprint && last.hash === entry.hash) {
        reason = `round ${n} changed no file, and the same tests failed as in the round before: ${shownNames}`;
      } else if (earlier.some((e) => e.hash === entry.hash)) {
        if (earlier.some((e) => e.analyse === 'list')) reason = `failing tests that were seen before came back after the root-cause analysis: ${shownNames}`;
        else entry.analyse = out.analyse = 'list';
      }
    } else {
      entry.unreadable = out.unreadable = list.why;
      if (list.tree) entry.tree = list.tree;
      const last = earlier[earlier.length - 1];
      const count = earlier.filter((e) => e.unreadable).length + 1;
      // Two unreadable rounds in a row on the same tree: the second changed nothing, and another round would not either.
      if (last && last.unreadable && entry.tree && last.tree === entry.tree) reason = `round ${n} changed no file, and in this round and the round before code could not read the failing tests (the last time: ${list.why})`;
      else if (count >= UNREADABLE_LIMIT) reason = `code could not read the names of the failing tests in ${UNREADABLE_LIMIT} failed rounds, the limit for such rounds (the last time: ${list.why})`;
      else if (count === UNREADABLE_ANALYSIS) entry.analyse = out.analyse = 'unreadable';
    }
    outcome = reason ? 'decision' : 'continue';
  }
  state.rounds[n] = entry;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(state));
  return { ...out, outcome, ...(reason ? { reason } : {}) };
}

/** One entry of the log of what the agent decided alone or flagged. `textFile` holds a text that no command line carries. */
function loopNote(cwd, { feature, card, round, kind, text, textFile = '', notesFile = '' }) {
  if (notesFile) return loopNotes(cwd, { feature, notesFile });
  const refuse = (reason) => ({ ok: false, reason });
  const said = textFile ? fs.readFileSync(path.resolve(cwd, textFile), 'utf8').trim() : text;
  const bad = loopNoteProblem({ card, round, kind, text: said });
  if (bad) return refuse(bad);
  cardDir(cwd, feature, card);
  const log = readLog(cwd, feature);
  log.push({ card: String(card), round: Number(round), kind, text: String(said) });
  fs.mkdirSync(runDir(cwd, feature), { recursive: true });
  fs.writeFileSync(logFile(cwd, feature), JSON.stringify(log, null, 1));
  return { ok: true, file: rel(cwd, logFile(cwd, feature)) };
}

/** Why one entry cannot be written to the log, or ''. */
function loopNoteProblem({ round, kind, text }) {
  const n = Number(round);
  if (!LOOP_KINDS.includes(kind)) return `--kind "${kind}" is not one of ${LOOP_KINDS.join(', ')}`;
  if (!String(text || '').trim()) return '--text is empty';
  if (!Number.isInteger(n) || n < 1) return `--round "${round}" is not a round number`;
  return '';
}

/**
 * `loop-note --notes-file`: a JSON list of entries (`card`, `round`, `kind`, `text`, as one call has them), all written to the
 * log in one command. An entry that cannot be written is named and the others are written; `ok` is false then. An entry
 * that the log holds already (the same card, round, kind and text) is skipped and counted in `already`, so the command can run twice.
 */
function loopNotes(cwd, { feature, notesFile }) {
  let list;
  try {
    list = JSON.parse(fs.readFileSync(path.resolve(cwd, notesFile), 'utf8'));
  } catch (err) {
    return { ok: false, reason: `the notes file cannot be read: ${err.message}`, written: 0 };
  }
  if (!Array.isArray(list)) return { ok: false, reason: 'the notes file is not a list', written: 0 };
  const log = readLog(cwd, feature);
  const before = log.slice();
  const refused = [];
  let written = 0;
  let already = 0;
  list.forEach((e, i) => {
    const bad = !e || typeof e !== 'object' ? 'the entry is not an object' : loopNoteProblem(e) || (cardsLib.NAME.test(String(e.card || '')) ? '' : `--card "${e.card || ''}" is not a card name`);
    if (bad) return refused.push(`entry ${i + 1}: ${bad}`);
    // `textFile`: the agent wrote the text itself, and `text` is what code makes when the file is not there.
    let said = String(e.text).trim();
    if (e.textFile) {
      const inside = path.resolve(cwd, String(e.textFile));
      if (!inside.startsWith(`${runDir(cwd, feature)}${path.sep}`)) return refused.push(`entry ${i + 1}: textFile ${e.textFile} is not in the run folder`);
      const given = fs.existsSync(inside) ? fs.readFileSync(inside, 'utf8').trim() : '';
      if (given) said = given;
    }
    const entry = { card: String(e.card), round: Number(e.round), kind: e.kind, text: said };
    // An entry the log holds from an earlier run of this command is not written again.
    if (before.some((x) => x && x.card === entry.card && x.round === entry.round && x.kind === entry.kind && String(x.text).trim() === entry.text)) {
      already += 1;
      return;
    }
    log.push(entry);
    written += 1;
  });
  if (written > 0) {
    fs.mkdirSync(runDir(cwd, feature), { recursive: true });
    fs.writeFileSync(logFile(cwd, feature), JSON.stringify(log, null, 1));
  }
  return refused.length > 0 ? { ok: false, reason: refused.join('; '), written, already } : { ok: true, written, already, file: rel(cwd, logFile(cwd, feature)) };
}

// ---- the tests a card changed (rule 12 of memory/holds.md) ----

// Beside the test paths of the gates: files that a test takes its expected result from, wherever they are.
const TEST_ORACLE = /(^|\/)(test_[^/]*\.py|conftest\.py)$|(^|\/)(__snapshots__|__fixtures__|fixtures|testdata|specs?)\/|\.snap$/i;
const isTestOracle = (file) => TEST_ORACLE.test(fwd(file)) || require('../hooks/lib/gates.js').isTestPath(fwd(file));
const writtenFile = (cwd, feature, card) => path.join(cardDir(cwd, feature, card), 'tests-written.json');
const changesFile = (cwd, feature) => path.join(runDir(cwd, feature), 'test-changes.json');

/**
 * `test-snapshot`: the new tests of a card as its build wrote them, before any code. A new test that is still the same at
 * the commit is the planned one. Every other change of a test is listed there.
 */
function testSnapshot(cwd, { plan, card, feature }) {
  if (!plan) throw new Error('test-snapshot needs --plan');
  const places = placesOf(cwd, fs.readFileSync(path.resolve(cwd, plan), 'utf8'));
  const written = {};
  for (const place of places) {
    const base = headOf(place.dir);
    // A new file: its content. A file that was there: its content, and the commit it was written on.
    written[place.name] = Object.fromEntries(workFiles(place.dir).all.filter(isTestOracle).map((f) => [f, inHead(place.dir, f) ? { wrote: heldLib.stateOf(place.dir, f), base } : heldLib.stateOf(place.dir, f)]));
  }
  writeJson(writtenFile(cwd, feature, card), written, 1);
  return { ok: true, card, tests: Object.values(written).reduce((n, files) => n + Object.keys(files).length, 0) };
}

/**
 * Whether the staged change of a test file only adds to it: no line of HEAD goes away or changes, and it holds no new
 * skip mark. An added line that changes what an older test does in another way is not seen here.
 */
function onlyAddsTests(dir, file) {
  const [, gone] = git(dir, ['diff', '--cached', '--numstat', 'HEAD', '--', file]).stdout.split('\t');
  if (gone !== '0') return false;
  const { count } = require('../lib/test-guard.js');
  return count(git(dir, ['show', `:${file}`]).stdout).skips <= count(git(dir, ['show', `HEAD:${file}`]).stdout).skips;
}

/**
 * The test changes in what is staged in one repository, found by code: `[{ file, change, from? }]`. `written` holds the
 * tests as the build wrote them (testSnapshot): a new file, or tests added to a file that was there, that are still as
 * written are the planned ones. With no record, every added or edited test is a change.
 */
function stagedTestChanges(dir, written = {}) {
  const parts = namesOf(dir, ['diff', '--cached', '--name-status', '-M', '-z', 'HEAD', '--', '.', ...EXCLUDES]);
  const out = [];
  for (let i = 0; i < parts.length; ) {
    const status = parts[i++][0];
    const from = status === 'R' || status === 'C' ? parts[i++] : '';
    const file = parts[i++];
    if (!isTestOracle(file) && !(from && isTestOracle(from))) continue;
    if (status === 'A' && written[file] === heldLib.stateOf(dir, file)) continue;
    if (status === 'M' && written[file] && written[file].wrote === heldLib.stateOf(dir, file) && onlyAddsTests(dir, file)) continue;
    const change = status === 'A' ? 'added' : status === 'D' ? 'deleted' : status === 'R' ? 'renamed' : status === 'C' ? 'copied' : 'edited';
    out.push({ file, change, ...(from ? { from } : {}) });
  }
  // A test that the build wrote and that went away again before any commit is in no diff.
  for (const [file, as] of Object.entries(written)) {
    if (typeof as === 'string') {
      if (heldLib.stateOf(dir, file) === 'gone' && !inHead(dir, file)) out.push({ file, change: 'deleted' });
    } else if (heldLib.stateOf(dir, file) !== as.wrote && git(dir, ['diff', '--quiet', as.base, '--', file], { allowFail: true }).status === 0) {
      // So are tests added to a file that was there, when the file is back as it was.
      out.push({ file, change: 'the tests that the build added were taken out again' });
    }
  }
  return out;
}

/**
 * The test changes of one commit of a card, each with the reason an agent gave (`reasonsFile`), named as the plan names
 * files. An added or edited file that the card's tests in the plan name, with no reason given, takes them as its reason:
 * a planned row added to a table that is there changes a line, so it is a change of the file and the agent gave none.
 */
function testChangesOf(cwd, { card, feature, places, reasonsFile = '', planText = '' }) {
  const written = jsonFile(writtenFile(cwd, feature, card)) || {};
  let reasons = [];
  if (reasonsFile) reasons = [].concat(jsonFile(path.resolve(cwd, reasonsFile)) || []).filter((r) => r && r.file && r.why);
  const named = (r) => fwd(String(r.file)).split('::')[0].replace(/^\.\//, '');
  return places.flatMap((place) => stagedTestChanges(place.dir, written[place.name] || {}).map((c) => {
    const files = [c.file, ...(c.from ? [c.from] : [])].map((f) => namedIn(place.name, [f])[0]);
    const why = [...new Set(reasons.filter((r) => files.includes(named(r))).map((r) => String(r.why)))].join('; ');
    const planned = !why && !c.from && ['added', 'edited'].includes(c.change) ? require('./needs.js').plannedTestsReason(planText, card, files[0]) : '';
    return { card, file: files[0], change: c.from ? `${c.change} from ${files[1]}` : c.change, reason: why || planned };
  }));
}

// A record that adds up. With no file it is empty. A file that is there and holds no list is damaged: reading it throws,
// so it never reads as empty, and nothing writes over it. What is added after that goes to `<file>.unsaved.json`.
const unsavedFile = (file) => file.replace(/\.json$/, '.unsaved.json');

const readList = (file) => runRecords.readList(file);

/** Add entries to a record, each once: to the record itself, or beside it when it is damaged. */
function addToList(file, entries) {
  let target = file;
  let list;
  try {
    list = readList(file);
  } catch {
    target = unsavedFile(file);
    list = readList(target);
  }
  writeJson(target, eachOnce([...list, ...entries]), 1);
}

/** `{ entries, problem }`: what can be read of a record, and why the rest cannot ('' when all of it can). */
function listRecord(file) {
  let problem = '';
  const entries = [file, unsavedFile(file)].flatMap((f) => {
    try {
      return readList(f);
    } catch (err) {
      problem = problem || err.message;
      return [];
    }
  });
  return { entries, problem };
}

const readTestChanges = (cwd, feature) => listRecord(changesFile(cwd, feature));

function recordTestChanges(cwd, feature, changes) {
  if (changes.length > 0) addToList(changesFile(cwd, feature), changes);
}

const testChangeText = (c, say = String) => `${say(c.file)} (${say(c.change)}); reason: ${c.reason ? say(c.reason) : 'missing'}`;

const extraFilesFile = (cwd, feature) => path.join(runDir(cwd, feature), 'extra-files.json');
const readExtraFiles = (cwd, feature) => listRecord(extraFilesFile(cwd, feature));

function recordExtraFiles(cwd, feature, extra) {
  if (extra.length > 0) addToList(extraFilesFile(cwd, feature), extra);
}

const extraText = (x, say = String) => `${say(x.file)}; reason: ${x.why ? say(x.why) : 'no reason given'}`;

/**
 * A filter of flags for the report: false for a test-not-proven flag of a test the plan pins for that card, and for a
 * second flag of the same card, kind and test. Other flags are said once each.
 */
function unprovenFilter(cwd, feature) {
  const needsLib = require('./needs.js');
  let planText = '';
  try {
    planText = fs.readFileSync(path.resolve(cwd, (runRecord(cwd, feature) || {}).plan || `PLAN-${feature}.md`), 'utf8');
  } catch {}
  const pinned = new Map();
  const seen = new Set();
  return (card, kind, text) => {
    const name = kind === 'unproven' ? needsLib.testKey(text) : '';
    if (name) {
      if (!pinned.has(card)) pinned.set(card, needsLib.pinnedTests(planText, card));
      if (pinned.get(card).has(name)) return false;
    }
    const key = JSON.stringify([card, kind, name || text]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  };
}

/** The flags and test changes of the run, one line each, for the final review. */
function reviewRecordLines(cwd, feature) {
  let log = [];
  try {
    log = readLog(cwd, feature);
  } catch (err) {
    log = [{ card: '', kind: 'unproven', text: `the log of the flags could not be read: ${err.message}` }];
  }
  let notes = {};
  try {
    notes = readNotes(cwd, feature);
  } catch (err) {
    notes = { '': { check: [`the record of the notes could not be read: ${err.message}`] } };
  }
  // Rule 17: the example environment files and container files that a card changed.
  const files = Object.entries(notes).flatMap(([card, own]) => (own.check || []).map((what) => `card ${card}: a file to check: ${what}`));
  const damaged = (what, record) => (record.problem ? [`the record of the ${what} could not be read, so this list can miss some: ${record.problem}`] : []);
  const changes = readTestChanges(cwd, feature);
  const extraRecord = readExtraFiles(cwd, feature);
  const extra = extraRecord.entries.map((x) => `an extra file of the fix of the full run: ${extraText(x)}`);
  const notProven = unprovenFilter(cwd, feature);
  return [...log.filter((d) => FLAG_KINDS.includes(d.kind) && notProven(d.card, d.kind, d.text)).map((d) => `card ${d.card}: ${d.kind}: ${d.text}`), ...damaged('test changes', changes), ...changes.entries.map((c) => `card ${c.card}: ${testChangeText(c)}`), ...files, ...damaged('extra files of the fix', extraRecord), ...extra];
}

/** `.ultimate-workflow/` in the project's .gitignore, so git-based scanners and `git add -A` skip it. */
function ensureIgnored(cwd) {
  const file = path.join(cwd, '.gitignore');
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (lines(text).some((l) => /^\/?\.ultimate-workflow\/?\s*$/.test(l.trim()))) return { ok: true, added: false };
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const sep = text === '' || /\r?\n$/.test(text) ? '' : eol;
  fs.writeFileSync(file, `${text}${sep}# ultimate-workflow: per-machine run state, never committed${eol}.ultimate-workflow/${eol}`);
  return { ok: true, added: true };
}

// Options that stand alone; every other option takes the next argument as its value.
const FLAGS = new Set(['--stop', '--resume', '--adhoc', '--accept', '--take-over', '--full-at-end', '--retried', '--needs-decision', '--noted', '--compact', '--record', '--review', '--harvest', '--full', '--unresolved', '--once']);

// The name of a saved answer in the card folder.
const SAVED_NAME = /^[a-z0-9-]+\.json$/;
// One entry for each command: what it runs from the options `o` (`claimed`: the --claimed list). The answer is one JSON line.
const commands = {
  pack: (cwd, o) => pack(cwd, { plan: o.plan, card: o.card, feature: o.feature, resume: Boolean(o.resume), adhoc: Boolean(o.adhoc) }),
  handoff: (cwd, o, claimed) => handoff(cwd, { card: o.card, feature: o.feature, range: o.range, claimed }),
  park: (cwd, o) => savedAnswer(cwd, o, 'park.json', () => park(cwd, { plan: o.plan, card: o.card, feature: o.feature, reasonFile: o['reason-file'] || '', reason: o.reason || '', needsDecision: Boolean(o['needs-decision']), stop: Boolean(o.stop) }), { keepDone: true }),
  unpark: (cwd, o) => unpark(cwd, { plan: o.plan, card: o.card, feature: o.feature }),
  'drop-card': (cwd, o) => dropCard(cwd, { plan: o.plan, card: o.card, feature: o.feature }),
  'commit-plan': (cwd, o) => commitPlanFile(cwd, { plan: o.plan }),
  'card-commit': (cwd, o, claimed) => withAnswer(cwd, o, () => cardCommit(cwd, { plan: o.plan, card: o.card, feature: o.feature, claimed, fullAtEnd: Boolean(o['full-at-end']), testReasons: o['test-reasons'] || '', retried: Boolean(o.retried), extraFiles: o['extra-files'] || '' })),
  'card-close': (cwd, o, claimed) => savedAnswer(cwd, o, 'close.json', () => cardClose(cwd, o, claimed), { keepDone: true }),
  'answer-read': (cwd, o) => answerRead(cwd, { feature: o.feature, card: o.card, file: o.file, session: o.session || '' }),
  'card-status': (cwd, o) => cardStatus(cwd, { plan: o.plan, card: o.card, status: o.status }),
  decisions: (cwd, o) => detectDecisions(cwd, { plan: o.plan, card: o.card, feature: o.feature || '', declaredFile: o.declared || '' }),
  'run-branch': (cwd, o) => runBranch(cwd, { feature: o.feature }),
  'ensure-ignored': (cwd) => ensureIgnored(cwd),
  'run-state': (cwd, o) => runState(cwd, { feature: o.feature, record: Boolean(o.record), review: Boolean(o.review), harvest: Boolean(o.harvest), open: o.open, holdReview: o['hold-review'] || '' }),
  'full-record': (cwd, o) => ({ ...fullRecord(cwd, { plan: o.plan || '', repo: o.repo || '' }), ...(o.repo ? { repo: o.repo } : {}) }),
  'harvest-branch': (cwd, o) => commitLessons(cwd, { feature: o.feature, from: o.from }),
  'fix-before': (cwd, o) => fixBefore(cwd, { plan: o.plan, feature: o.feature, base: o.base || '', pendingFile: o.pending || '' }),
  'fix-after': (cwd, o) => fixAfter(cwd, { plan: o.plan, feature: o.feature, base: o.base || '', full: Boolean(o.full), unresolved: Boolean(o.unresolved), fix: o.fix || '' }),
  'fix-step': (cwd, o) => savedAnswer(cwd, o, `fix-step-${Number(o.round)}.json`, () => fixStep(cwd, o)),
  'fix-clear': (cwd, o) => fixClear(cwd, { plan: o.plan, feature: o.feature }),
  'fix-hold': (cwd, o) => fixHold(cwd, { plan: o.plan, from: o.from }),
  'fix-aside': (cwd, o) => withAnswer(cwd, o, () => fixAside(cwd, { plan: o.plan, feature: o.feature, from: o.from })),
  'run-paths': (cwd, o) => runPaths(cwd, { plan: o.plan, from: o.from }),
  // A loop command that cannot answer ends the loop: the agent never sees an error it could read as "go on".
  'loop-step': (cwd, o) => {
    try {
      return loopStep(cwd, { feature: o.feature, card: o.card, round: o.round, kind: o.kind, status: o.status, failureFile: o['failure-file'], fullRun: o['full-run'] || '', plan: o.plan || '', noted: Boolean(o.noted) });
    } catch (err) {
      return { ok: true, outcome: 'decision', reason: err.message };
    }
  },
  'loop-note': (cwd, o) => loopNote(cwd, { feature: o.feature, card: o.card, round: o.round, kind: o.kind, text: o.text, textFile: o['text-file'], notesFile: o['notes-file'] || '' }),
  'test-snapshot': (cwd, o) => testSnapshot(cwd, { plan: o.plan, card: o.card, feature: o.feature }),
  'run-report': (cwd, o) => runReport(cwd, { result: o.result, out: o.out || '' }),
  'run-worktree': (cwd, o) => runWorktree(cwd, { plan: o.plan, feature: o.feature }),
  'run-start': (cwd, o) => {
    let resume = null;
    if (o['resume-card']) resume = { card: o['resume-card'], reason: o['resume-reason'] || '', accept: Boolean(o.accept) };
    else if (o.resume) resume = { all: true };
    return runStart(cwd, { plan: o.plan, feature: o.feature, resume, implementerModel: o['implementer-model'] || '', diagnoserModel: o['diagnoser-model'] || '', runnerModel: o['runner-model'] || '', takeOver: Boolean(o['take-over']) });
  },
  'run-finish': (cwd, o) => runFinish(cwd, { output: o.output, runId: o['run-id'] || '', plan: o.plan || '' }),
};

/** What a command part prints when it fails: the same line the command line prints. */
function printed(fn) {
  try {
    return fn();
  } catch (err) {
    return { ok: false, ...(err.result || {}), reason: err.message };
  }
}

/**
 * A command that changes state saves its whole answer in the card folder before it prints, so that a line the runner lost
 * can be read back. The old file goes first: a file that is there is the answer of this call.
 * `keepDone`: an answer with `ok: true` that this session saved is the answer, and the command does not run again. A
 * card-close that a runner ran a second time after the commit found nothing to commit, and the run parked the committed
 * card (the Cortex M0b run, 2026-12-11).
 */
function savedAnswer(cwd, o, name, make, { keepDone = false } = {}) {
  const dir = cardDir(cwd, o.feature, o.card);
  const file = path.join(dir, name);
  if (keepDone && o.session) {
    const saved = jsonFile(file);
    if (saved && typeof saved === 'object' && saved.ok === true && saved.session === String(o.session)) {
      const { session: _, ...answer } = saved;
      return answer;
    }
  }
  fs.rmSync(file, { force: true });
  const answer = make();
  runRecords.write(file, o.session ? { ...answer, session: String(o.session) } : answer);
  return answer;
}

/** `make()`, with its answer saved under the name that `--answer` gives, when it gives one. */
function withAnswer(cwd, o, make) {
  if (!o.answer) return make();
  if (!SAVED_NAME.test(o.answer)) throw new Error(`--answer "${o.answer}" is not a name of a saved answer`);
  return savedAnswer(cwd, o, o.answer, make);
}

/** `answer-read`: the answer that `card-close`, `card-commit`, `fix-step` or `fix-aside` saved, as that command printed it. */
function answerRead(cwd, { feature, card, file, session = '' }) {
  if (!SAVED_NAME.test(String(file || ''))) throw new Error(`--file "${file || ''}" is not a saved answer`);
  const saved = jsonFile(path.join(cardDir(cwd, feature, card), file));
  // With a session, only an answer that this session saved counts: a file of an earlier session is another call's.
  if (saved && typeof saved === 'object' && !Array.isArray(saved) && (!session || saved.session === session)) {
    const { session: _, ...answer } = saved;
    return { ok: true, answer };
  }
  return { ok: false, reason: `no saved answer ${file} for card ${card}` };
}

/**
 * One round of a fix in the loop: the loop step of the round. When the loop has ended (the step is not `continue`, or
 * `--once`), also `fix-after` with `--unresolved` unless the step resolved it, and, when it resolved and left nothing for
 * the user (no commit of its own, no conflict, no major item), `fix-before` of the next group with the files of
 * `--next-pending` plus what the fix changed. The line is the line of loop-step with `fixAfter` and `nextBefore`; each part
 * holds what the command prints alone. The step changes state, so it runs once.
 */
function fixStep(cwd, o) {
  const loop = commands['loop-step'](cwd, { feature: o.feature, card: o.card, round: o.round, kind: o.kind || 'task', status: o.status, 'failure-file': o['failure-file'], plan: o.plan || '' });
  if (loop && loop.ok === true && loop.outcome === 'continue' && !o.once) return loop;
  const resolved = Boolean(loop) && loop.ok === true && ['resolved', 'resolved-note'].includes(loop.outcome);
  const out = { ...loop, ended: true };
  out.fixAfter = printed(() => fixAfter(cwd, { plan: o.plan, feature: o.feature, base: o.base || '', full: Boolean(o.full), unresolved: !resolved, fix: o.card }));
  const a = out.fixAfter;
  const clean = a.ok === true && [a.changed, a.commits, a.conflicts, a.major].every(Array.isArray) && a.commits.length === 0 && a.conflicts.length === 0 && a.major.length === 0;
  if (resolved && clean && o['next-pending']) {
    out.nextBefore = printed(() => fixBefore(cwd, { plan: o.plan, feature: o.feature, base: o.base || '', pendingList: [...JSON.parse(fs.readFileSync(path.resolve(cwd, o['next-pending']), 'utf8')), ...a.changed] }));
  }
  return out;
}

/**
 * The green end of a card, in order: the loop step of the green round (not with `--round 0`, a card that ran no code round),
 * then `decisions`, then `card-commit` only when decisions has no major item and no broken manifest, then the journal
 * entry of the card. The answer holds the line of each part; `stoppedAt` names the part that stopped it (loop, decisions,
 * commit) or is null. What each part prints on failure is what the part prints alone.
 */
function cardClose(cwd, o, claimed) {
  const round = Number(o.round);
  const out = { ok: false, loop: null, decisions: null, commit: null, stoppedAt: null };
  // A card-close whose answer was lost: the card passed its loop and its decisions before its commit was made.
  const already = committedAlready(cwd, { plan: o.plan, card: o.card, feature: o.feature });
  if (already) return { ...out, ok: true, loop: round > 0 ? { ok: true, outcome: 'resolved' } : null, decisions: { ok: true, major: [], minor: [] }, commit: already };
  if (round > 0) {
    out.loop = commands['loop-step'](cwd, { feature: o.feature, card: o.card, round: o.round, kind: o.kind || 'task', status: 'green', plan: o.plan || '', noted: Boolean(o.noted) });
    if (!out.loop || out.loop.ok !== true || !['resolved', 'resolved-note'].includes(out.loop.outcome)) return { ...out, stoppedAt: 'loop' };
  }
  out.decisions = printed(() => commands.decisions(cwd, { plan: o.plan, card: o.card, feature: o.feature, declared: o.declared || '' }));
  const d = out.decisions;
  const broken = d.ok === true && Array.isArray(d.broken) ? d.broken.filter((b) => b && b.file) : [];
  if (broken.length > 0 || d.ok !== true || !Array.isArray(d.major) || d.major.length > 0) return { ...out, stoppedAt: 'decisions' };
  out.commit = printed(() => commands['card-commit'](cwd, { plan: o.plan, card: o.card, feature: o.feature, 'full-at-end': o['full-at-end'], 'test-reasons': o['test-reasons'] || '' }, claimed));
  if (out.commit.ok !== true) return { ...out, stoppedAt: 'commit' };
  // Held with the card: the lessons of its last answer, or one line that code makes.
  out.journal = printed(() => journalClose(cwd, { feature: o.feature, card: o.card, status: 'committed', from: lessonsSource(cwd, o['lessons-file']), text: `rounds: ${round}; files: ${out.commit.files}` }));
  return { ...out, ok: true };
}

// The commands that read the records of old failures: an agent's edit of one is undone first.
const GUARDED = new Set(['loop-step', 'card-commit', 'card-close', 'full-record', 'fix-step']);

// `journal` has two actions, so it is read apart from the table.
const COMMANDS = [...Object.keys(commands), 'journal'];

function cli(argv, cwd, out, fail) {
  const sub = argv[0];
  const o = { claimed: [] };
  const rest = argv.slice(1);
  const action = sub === 'journal' ? rest.shift() : null;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (FLAGS.has(a)) {
      o[a.slice(2)] = true;
      continue;
    }
    if (!a.startsWith('--')) return fail(`${sub}: unexpected argument ${a}`);
    const v = rest[i + 1];
    if (v === undefined) return fail(`${sub}: ${a} needs a value`);
    o[a.slice(2)] = v;
    i += 1;
  }
  const claimed = typeof o.claimed === 'string' ? o.claimed.split(',').map((s) => s.trim()).filter(Boolean) : [];
  // Every result is one JSON line with a boolean ok: an agent does not see the exit code.
  const run = (fn) => {
    try {
      const r = fn();
      out(r);
      if (r && r.ok === false) process.exitCode = 1;
    } catch (err) {
      out({ ok: false, ...(err.result || {}), reason: err.message });
      process.exitCode = 2;
    }
  };
  if (sub === 'journal') {
    // `--lessons-file`: the lessons the implementer wrote, used instead of `--from` (the entry code makes) when there are any.
    if (action === 'add') return run(() => (o.compact ? journalClose : journalAdd)(cwd, { feature: o.feature, card: o.card, from: lessonsSource(cwd, o['lessons-file']) || o.from, status: o.status || '' }));
    if (action === 'compact') return run(() => journalCompact(cwd, { feature: o.feature, card: o.card, from: o.from }));
    return fail('journal: expected add or compact');
  }
  if (!Object.hasOwn(commands, sub)) return fail(`unknown autopilot command ${sub}`);
  return run(() => {
    if (GUARDED.has(sub)) require('../lib/records.js').guard(cwd, { card: o.card || '' });
    return commands[sub](cwd, o, claimed);
  });
}

module.exports = { finishRun, laneTokens, unresolvedCitations, saveRunWork, functionNotes, testChangesOf, runReport, leftOutOfCommit, otherRepos, otherWork, pluginIsAnotherCheckout, COMMANDS, cardStatus, detectDecisions, acceptDecision, writeRunStatus, commitPlan, pack, handoff, park, unpark, journalAdd, journalCompact, cardCommit, cardClose, journalClose, runBranch, runStart, oldGitReason, ensureIgnored, commitLessons, withAddition: memoryLib.withAddition, matchingTopicals, testSection, TESTS_TITLE, sections, cli, JOURNAL_CARD_LINES, JOURNAL_MAX_LINES };
