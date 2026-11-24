'use strict';

// The checks of a plan's `## Tests` against its needs (PLAN-needs-driven-flow.md, goals G2 and G3). Pure: the caller
// passes the plan text, a reader for test sources and the glob matcher in.
//
// In `## Tests` a card's section is a heading that starts with the card's name. Each test is a bullet with a `proves:`
// line (a need id, a goal id `G<n>` or a plan line `L<n>`) and an optional `file:` line. Under a heading that names
// "expert cases" each case is a bullet with `proves:` and `risk:`. The tests of a card a need names under `verify:` are
// the verify level; every other card is the unit level. A plan line `waive-fake: <module>` waives one named fake.

const path = require('node:path');
const cardsLib = require('./cards.js');

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const BULLET = /^[-*]\s+(.*)$/;
const FIELD = /^[ \t]+(proves|risk|file):\s*(.*)$/i;
const GOAL = /^\s*(?:[-*]\s+)?\**(G\d+)(?![A-Za-z0-9])/;
const WAIVER = /^\s*waive-fake:\s*(.+?)\s*$/gim;
const EXTENSIONS = ['', '.js', '.mjs', '.cjs', '.ts', '.json', '/index.js'];

const lines = (text) => String(text || '').split(/\r?\n/);
const noExt = (p) => p.replace(/\.(?:[cm]?js|ts|json)$/, '');

/** The `## Tests` section's line range: to the next heading of the same or a higher level, so its `###` card sections stay in. */
function testsRange(all) {
  const at = all.findIndex((l) => {
    const m = HEADING.exec(l);
    return m && m[2].toLowerCase() === 'tests';
  });
  if (at === -1) return null;
  const level = HEADING.exec(all[at])[1].length;
  const next = all.findIndex((l, i) => {
    const m = i > at && HEADING.exec(l);
    return m && m[1].length <= level;
  });
  return { start: at + 1, end: next === -1 ? all.length : next };
}

/** The tests and the expert cases of one card: `{ tests: [{title, proves, file}], cases: [{title, proves, risk}] }`. */
function cardTests(all, tests, name) {
  const at = all.findIndex((l, i) => {
    const m = HEADING.exec(l);
    return i >= tests.start && i < tests.end && m && m[2].startsWith(name) && !/^[A-Za-z0-9._-]/.test(m[2].slice(name.length));
  });
  const out = { tests: [], cases: [] };
  if (at === -1) return out;
  const level = HEADING.exec(all[at])[1].length;
  let list = out.tests;
  let cur = null;
  for (let i = at + 1; i < tests.end; i++) {
    const h = HEADING.exec(all[i]);
    if (h) {
      if (h[1].length <= level) break;
      list = /expert cases/i.test(h[2]) ? out.cases : out.tests;
      cur = null;
      continue;
    }
    const item = BULLET.exec(all[i]);
    if (item) {
      cur = { title: item[1].trim() };
      list.push(cur);
      continue;
    }
    const f = cur && FIELD.exec(all[i]);
    if (f) cur[f[1].toLowerCase()] = f[2].trim();
  }
  return out;
}

/** Why a citation list is not good: the ids that are no need, goal or line of the plan, or that nothing is cited. */
function badCitations(proves, { needIds, planLines, planText }) {
  const ids = String(proves || '').split(/[\s,;]+/).filter(Boolean);
  if (ids.length === 0) return null;
  return ids.filter((id) => {
    if (needIds.includes(id)) return false;
    const n = /^L(\d+)$/.exec(id);
    if (n) return Number(n[1]) < 1 || Number(n[1]) > planLines;
    return !(/^G\d+$/.test(id) && new RegExp(`^\\s*(?:[-*]\\s+)?\\**${id}(?![A-Za-z0-9])`, 'm').test(planText));
  });
}

/** The in-repo modules a test source fakes: a `mock.module`, a `require.cache` override, a `mock.method` of an imported module. */
function fakedModules(source, file) {
  const specs = new Set();
  const alias = {};
  for (const m of source.matchAll(/\b(?:const|let|var)\s+(\w+)\s*=\s*require\(\s*(['"])(.+?)\2\s*\)/g)) alias[m[1]] = m[3];
  for (const m of source.matchAll(/\bimport\s+(?:\*\s+as\s+)?(\w+)\s+from\s+(['"])(.+?)\2/g)) alias[m[1]] = m[3];
  for (const m of source.matchAll(/\bmock\.module\(\s*(['"])(.+?)\1/g)) specs.add(m[2]);
  for (const m of source.matchAll(/\brequire\.cache\[\s*require\.resolve\(\s*(['"])(.+?)\1/g)) specs.add(m[2]);
  for (const m of source.matchAll(/\bmock\.method\(\s*(\w+)\s*,/g)) if (alias[m[1]]) specs.add(alias[m[1]]);
  return [...specs]
    .map((s) => s.replace(/\\/g, '/'))
    .filter((s) => s.startsWith('.'))
    .map((s) => path.posix.join(path.posix.dirname(cardsLib.cleanPath(file)), s))
    .filter((p) => !p.startsWith('..'));
}

/**
 * `{ ok, counts, reasons }` for a plan: every citation exists, every need has a unit and a verify test, every expert
 * case cites and names a risk, no verify test fakes a module of its own need (unless a plan line waives that fake).
 * `counts` is the number of tests of each card. `readFile(rel)` returns a test source's text, or null when it is missing.
 */
function testsCheck(planText, { readFile, makeRegExp }) {
  const all = lines(planText);
  const cards = cardsLib.parseCards(planText);
  const { map } = cardsLib.parseNeeds(planText);
  const range = testsRange(all);
  const ctx = { needIds: map.map((m) => m.need), planLines: all.length, planText };
  const verifyCards = new Set(map.flatMap((m) => m.verify));
  const waived = [...planText.matchAll(WAIVER)].map((m) => noExt(m[1].replace(/\\/g, '/')));
  const reasons = [];
  const counts = {};
  const unit = new Set();
  const verify = new Set();

  for (const card of cards) {
    const { tests, cases } = range ? cardTests(all, range, card.name) : { tests: [], cases: [] };
    counts[card.name] = tests.length;
    const level = verifyCards.has(card.name) ? verify : unit;
    for (const t of tests) {
      const bad = badCitations(t.proves, ctx);
      if (bad === null) reasons.push(`test "${t.title}" cites no need or plan line`);
      else for (const id of bad) reasons.push(`${id} is not a need, goal or line of the plan (test "${t.title}")`);
      for (const id of String(t.proves || '').split(/[\s,;]+/)) level.add(id);
    }
    for (const c of cases) {
      const bad = badCitations(c.proves, ctx);
      if (bad === null) reasons.push(`expert case "${c.title}" cites no need, goal or plan line`);
      else for (const id of bad) reasons.push(`${id} is not a need, goal or line of the plan (expert case "${c.title}")`);
      if (!c.risk) reasons.push(`expert case "${c.title}" lists no risk`);
    }
    if (verifyCards.has(card.name)) {
      const own = map.filter((m) => m.verify.includes(card.name)).flatMap((m) => m.tasks);
      const ownPaths = cards.filter((k) => own.includes(k.name)).flatMap((k) => k.paths);
      for (const t of tests.filter((x) => x.file)) {
        const source = readFile(t.file);
        if (source === null) {
          reasons.push(`verify test "${t.title}" names the file ${t.file}, which cannot be read`);
          continue;
        }
        for (const mod of fakedModules(source, t.file)) {
          const owned = EXTENSIONS.some((e) => cardsLib.covers(ownPaths, `${mod}${e}`, makeRegExp));
          if (owned && !waived.includes(noExt(mod))) reasons.push(`verify test "${t.title}" fakes the module ${mod} of its own need`);
        }
      }
    }
  }
  for (const n of ctx.needIds) {
    if (!unit.has(n)) reasons.push(`${n} has no unit test`);
    if (!verify.has(n)) reasons.push(`${n} has no verify test`);
  }
  // A goal of the plan is a line that starts with its id (G11): a goal no test cites is a gap, as a need with no test is.
  for (const g of new Set(all.map((l) => GOAL.exec(l)).filter(Boolean).map((m) => m[1]))) {
    if (!unit.has(g) && !verify.has(g)) reasons.push(`${g} is cited by no test`);
  }
  const unique = [...new Set(reasons)];
  return { ok: unique.length === 0, counts, reasons: unique };
}

/** The values of a plan line `key: value` (an optional bullet before it), in order. */
const lineValues = (planText, key) => [...String(planText || '').matchAll(new RegExp(`^\\s*(?:[-*]\\s+)?${key}:[ \\t]*(.+?)\\s*$`, 'gim'))].map((m) => m[1]);

/** The test ids of the plan's `pinned:` lines. */
const pinnedIds = (planText) => lineValues(planText, 'pinned').flatMap((v) => v.split(/[\s,;]+/));

/**
 * `{ ok, reasons }`: the red-first rule of the plan's situation, from what the tests did before the code. A test is
 * `{ id, kind: 'unit' | 'verify' | 'reproduction', failedBeforeCode, failure }`. new: every test fails first, and no verify
 * test comes before the harness task is green. change: a test that passes first needs a plan line `pinned: <test id>`.
 * bugfix: a failing reproduction whose failure holds the plan line `symptom: <text>`.
 */
function redFirst(planText, { harnessGreen, tests }) {
  const { situation } = cardsLib.parseNeeds(planText);
  const word = situation && situation.word;
  const reasons = [];
  if (word === 'new') {
    for (const t of tests) {
      if (t.kind === 'verify' && !harnessGreen) reasons.push(`verify test ${t.id} comes before the harness task is green`);
      if (!t.failedBeforeCode) reasons.push(`test ${t.id} passed before the code`);
    }
  } else if (word === 'change') {
    const pinned = pinnedIds(planText);
    for (const t of tests) if (!t.failedBeforeCode && !pinned.includes(t.id)) reasons.push(`test ${t.id} passed before the code and no plan line pins it`);
  } else if (word === 'bugfix') {
    const [symptom] = lineValues(planText, 'symptom');
    const failing = tests.filter((t) => t.kind === 'reproduction' && t.failedBeforeCode);
    if (!symptom) reasons.push('a bugfix plan names no symptom');
    if (failing.length === 0) reasons.push('a bugfix plan has no failing reproduction test');
    else if (symptom) for (const t of failing) if (!String(t.failure || '').includes(symptom)) reasons.push(`the failure of ${t.id} does not contain the symptom "${symptom}"`);
  } else reasons.push('the plan has no situation: write `## Situation` with one of new, change, bugfix');
  return { ok: reasons.length === 0, reasons };
}

module.exports = { testsCheck, redFirst, pinnedIds };
