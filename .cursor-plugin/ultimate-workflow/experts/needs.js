'use strict';

// The checks of a plan's `## Tests` against its needs. Pure: the caller
// passes the plan text and a reader for test sources in.
//
// In `## Tests` a card's section is a heading that starts with the card's name. Each test is a bullet with a `proves:`
// line (a need id, a goal id `G<n>` or a plan line `L<n>`) and an optional `file:` line. Under a heading that names
// "expert cases" each case is a bullet with `proves:` and `risk:`. The tests of a card a need names under `verify:` are
// the verify level; every other card is the unit level. A plan line `waive-fake: <module>` waives one named fake.

const path = require('node:path');
const cardsLib = require('./cards.js');

const { parseCards, parseNeeds } = cardsLib;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const lines = (text) => String(text || '').split(/\r?\n/);
const WAIVER = /^\s*waive-fake:\s*(.+?)\s*$/gim;
const EXTENSIONS = ['', '.js', '.mjs', '.cjs', '.ts', '.json', '/index.js'];
const noExt = (p) => p.replace(/\.(?:[cm]?js|ts|json)$/, '');

// The part between the `tests-check` marks is pasted into the tests phase script too, which cannot import this file,
// so the check runs there on the merged section. It needs `HEADING`, `lines`, `parseCards` and `parseNeeds` (the
// `plan-structure` section of cards.js), and `fileReasons` only when it is given a `readFile`.
// @@section tests-check
const BULLET = /^[-*]\s+(.*)$/;
const TEST_FIELD = /^[ \t]+(proves|risk|file):\s*(.*)$/i;
const GOAL = /^\s*(?:[-*]\s+)?\**(G\d+)(?![A-Za-z0-9])/;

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

/**
 * The tests and the expert cases of one card: `{ tests: [{title, proves, file}], cases: [{title, proves, risk}] }`.
 * With `name` null (a plan with no cards): those of the whole section.
 */
function cardTests(all, tests, name) {
  const at = name === null ? tests.start - 1 : all.findIndex((l, i) => {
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
    const f = cur && TEST_FIELD.exec(all[i]);
    if (f) cur[f[1].toLowerCase()] = f[2].trim();
  }
  return out;
}

/** The numbered lines of the goal section, as the ids a test may cite: `3.` there is G3. */
function numberedGoals(planText) {
  const section = /^##\s+Goal[^\n]*\n([\s\S]*?)(?=^##\s|(?![\s\S]))/m.exec(String(planText || ''));
  return section ? [...section[1].matchAll(/^(\d+)\.\s/gm)].map((m) => `G${m[1]}`) : [];
}

/** Why a citation list is not good: the ids that are no need, goal or line of the plan, or that nothing is cited. */
function badCitations(proves, { needIds, planLines, planText }) {
  const ids = String(proves || '').split(/[\s,;]+/).filter(Boolean);
  if (ids.length === 0) return null;
  return ids.filter((id) => {
    if (needIds.includes(id)) return false;
    const n = /^L(\d+)$/.exec(id);
    if (n) return Number(n[1]) < 1 || Number(n[1]) > planLines;
    if (!/^G\d+$/.test(id)) return true;
    if (new RegExp(`^\\s*(?:[-*]\\s+)?\\**${id}(?![A-Za-z0-9])`, 'm').test(planText)) return false;
    return !numberedGoals(planText).includes(id);
  });
}

/**
 * `{ ok, counts, reasons }` for a plan: every citation exists, every need has a unit and a verify test, every expert
 * case cites and names a risk, no verify test fakes a module of its own need (unless a plan line waives that fake).
 * `counts` is the number of tests of each card. `readFile(rel)` returns a test source's text, or null when it is missing;
 * with no `readFile` the files are not read and the fake check is skipped.
 */
function testsCheck(planText, { readFile }) {
  const all = lines(planText);
  const cards = parseCards(planText);
  const { map } = parseNeeds(planText);
  const range = testsRange(all);
  const ctx = { needIds: map.map((m) => m.need), planLines: all.length, planText };
  const verifyCards = new Set(map.flatMap((m) => m.verify));
  const reasons = [];
  const counts = {};
  const unit = new Set();
  const verify = new Set();

  // A plan with no cards (the light tier) has one part: the whole Tests section. So has a plan of one card with no
  // heading of its own there, which is how the tests phase writes it and how the run's context pack reads it.
  const headed = (name) => all.some((l, i) => range && i >= range.start && i < range.end && HEADING.test(l) && HEADING.exec(l)[2].startsWith(name) && !/^[A-Za-z0-9._-]/.test(HEADING.exec(l)[2].slice(name.length)));
  for (const card of cards.length > 0 ? cards : [{ name: null, paths: [] }]) {
    const own = cards.length === 1 && !headed(card.name) ? null : card.name;
    const { tests, cases } = range ? cardTests(all, range, own) : { tests: [], cases: [] };
    if (card.name !== null) counts[card.name] = tests.length;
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
    if (readFile && verifyCards.has(card.name)) reasons.push(...fileReasons(tests, card.name, { cards, map, planText, readFile }));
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
// @@end tests-check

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

/** One verify test's `file:` line: one file, or several separated by commas, semicolons or "and". */
const filesOf = (t) => String(t.file).split(/\s*(?:[,;]|\s+and\s+)\s*/).filter(Boolean);

/** Why the files of a verify card's tests cannot be trusted: one that cannot be read, or one that fakes a module of its own need. */
function fileReasons(tests, cardName, { cards, map, planText, readFile }) {
  const waived = [...planText.matchAll(WAIVER)].map((m) => noExt(m[1].replace(/\\/g, '/')));
  const own = map.filter((m) => m.verify.includes(cardName)).flatMap((m) => m.tasks);
  const ownPaths = cards.filter((k) => own.includes(k.name)).flatMap((k) => k.paths);
  // The verify card's own paths: a test file there that is not written yet is the card's to write (real run: a new
  // tests/unit/test_installed_stack.py was refused, and the session removed the `file:` lines to get past it).
  const verifyPaths = (cards.find((k) => k.name === cardName) || {}).paths || [];
  const reasons = [];
  for (const t of tests.filter((x) => x.file)) {
    for (const file of filesOf(t)) {
      const source = readFile(file);
      if (source === null) {
        if (!cardsLib.covers(verifyPaths, file)) reasons.push(`verify test "${t.title}" names the file ${file}, which cannot be read and is not in the paths of card ${cardName}`);
        continue;
      }
      for (const mod of fakedModules(source, file)) {
        const owned = EXTENSIONS.some((e) => cardsLib.covers(ownPaths, `${mod}${e}`));
        if (owned && !waived.includes(noExt(mod))) reasons.push(`verify test "${t.title}" fakes the module ${mod} of its own need`);
      }
    }
  }
  return reasons;
}

// The words of a card that only runs the full suite and the checks. Anything else in its text is work of its own.
const SUITE_ONLY = /\b(?:the|a|an|all|and|or|plus|then|with|of|on|in|for|to|it|its|is|are|be|that|again|still|once|final|last|end|step|card|whole|full|entire|complete|project|repo|repository|everything|run|runs|running|rerun|execute|verify|verification|confirm|ensure|make|sure|pass|passes|passing|green|clean|unit|integration|test|tests|testing|suite|suites|test_command|command|commands|ci|check|checks|checking|check_command|lint|linter|linting|ruff|mypy|pyright|eslint|tsc|type|types|typecheck|typechecks|static|analysis|format|formatting|formatter|prettier|black)\b/gi;
const NAMES_CHECKS = /\b(?:check|checks|checking|check_command|lint|linter|linting|ruff|mypy|pyright|eslint|tsc|types?|typechecks?|static|format|formatting|formatter|prettier|black)\b/i;
const NAMES_SUITE = /\b(?:suites?|tests?|testing|test_command)\b/i;

/**
 * The cards that only run the full suite and the checks, which the run's own full run at its end does (test_command,
 * and check_command when the plan has one): `[{ card, reason }]`. Such a card names no file (a glob names none), has no
 * test of its own under `## Tests`, and its title and `### Card <name>` text hold only words of running the suite and the
 * checks. Only a verify card (one a need names under `verify:`) is dropped. A card with carried work, a card another card
 * depends on, a card the run already started, and the only card are kept.
 */
function redundantCards(planText, { testCommand = '', checkCommand = '' } = {}) {
  if (!String(testCommand).trim()) return [];
  const all = lines(planText);
  const cards = parseCards(planText);
  if (cards.length < 2) return [];
  const range = testsRange(all);
  const verifyCards = new Set(parseNeeds(planText).map.flatMap((m) => m.verify));
  const out = [];
  for (const card of cards) {
    if (!verifyCards.has(card.name) || (card.carried || []).length > 0) continue;
    if (card.committed || card.parked || !['none', 'pending'].includes(cardsLib.statusKind(card.status))) continue;
    if (cards.some((c) => (c.depends || []).includes(card.name))) continue;
    if (card.paths.some((p) => !/[*?{]/.test(p) && !cardsLib.cleanPath(p).endsWith('/'))) continue;
    if (range) {
      const own = cardTests(all, range, card.name);
      if (own.tests.length > 0 || own.cases.length > 0) continue;
    }
    const detail = (cardsLib.headingCardText(planText, card.name) || '').split(/\r?\n/).slice(1).join(' ');
    const text = `${card.title} ${detail}`;
    if (text.replace(/[-*#`>]/g, ' ').replace(SUITE_ONLY, ' ').replace(/[\s.,;:()/'"!&+]+/g, '') !== '') continue;
    const checks = NAMES_CHECKS.test(text);
    if (!checks && !NAMES_SUITE.test(text)) continue;
    if (checks && !String(checkCommand).trim()) continue;
    out.push({ card: card.name, reason: `it only runs the full suite${checks ? ' and the checks' : ''}, which the run's own full run at its end does (test_command${checks ? ' and check_command' : ''})` });
  }
  return out;
}

/** The values of a plan line `key: value` (an optional bullet before it), in order. */
const lineValues = (planText, key) => [...String(planText || '').matchAll(new RegExp(`^\\s*(?:[-*]\\s+)?${key}:[ \\t]*(.+?)\\s*$`, 'gim'))].map((m) => m[1]);

/** The test ids of the plan's `pinned:` lines. */
const pinnedIds = (planText) => lineValues(planText, 'pinned').flatMap((v) => v.split(/[\s,;]+/));

/**
 * The name a report line or a plan entry gives a test: of an id with `::`, the part after the last `::`; else the text
 * before its first `: `, without a part in brackets.
 */
function testKey(text) {
  const whole = String(text || '').replace(/`/g, '').trim();
  const named = /:\s/.test(whole);
  const head = (named ? whole.split(/:\s/)[0] : whole).replace(/\s*\(.*$/, '').trim();
  // A text with no `name: ` and no id is its own key; with an id and no `: `, the name is the id's first word.
  if (!head.includes('::')) return named ? head.replace(/\[.*$/, '') : whole;
  const id = named ? head : head.split(/\s+/).find((w) => w.includes('::'));
  return id.split('::').pop().replace(/\[.*$/, '').trim();
}

/** The id and the mark of a test entry of the plan: `` `tests/x.py::test_a` (extend, **pinned**): rows `` gives both. */
function entryOf(title) {
  const m = /^`([^`]+)`\s*(?:\(([^)]*)\))?/.exec(String(title || '').trim());
  if (!m) return null;
  return { id: m[1], mark: (m[2] || '').replace(/\*/g, '').trim() };
}

/** The test entries of one card under `## Tests`: `{ id, mark, file }`. */
function cardEntries(planText, card) {
  const all = lines(planText);
  const range = testsRange(all);
  if (!range) return [];
  return cardTests(all, range, card).tests.map((t) => {
    const e = entryOf(t.title);
    if (!e) return null;
    return { ...e, file: t.file || (e.id.includes('::') && /[./]/.test(e.id.split('::')[0]) ? e.id.split('::')[0] : '') };
  }).filter(Boolean);
}

/** The files that the tests of one card name, by a `file:` line or a `path::test` id. */
function namedTestFiles(planText, card) {
  const all = lines(planText);
  const range = testsRange(all);
  if (!range) return [];
  let { tests } = cardTests(all, range, card);
  // A plan of one card can have no heading for it: the whole section is its part (testsCheck).
  if (tests.length === 0 && parseCards(planText).length === 1) ({ tests } = cardTests(all, range, null));
  const named = tests.flatMap((t) => {
    if (t.file) return filesOf(t);
    const e = entryOf(t.title);
    return e && e.id.includes('::') ? [e.id.split('::')[0]] : [];
  });
  return [...new Set(named.map((f) => cardsLib.cleanPath(f.replace(/`/g, ''))))];
}

/**
 * The tests that the plan pins for a card (they hold behaviour that exists, so they pass before the code), by name:
 * those of the `pinned:` lines, and a test whose every entry in the card's tests is marked pinned.
 */
function pinnedTests(planText, card) {
  const out = new Set(pinnedIds(planText).map(testKey).filter(Boolean));
  const entries = cardEntries(planText, card);
  for (const name of new Set(entries.map((e) => testKey(e.id)))) {
    const own = entries.filter((e) => testKey(e.id) === name);
    if (own.every((e) => /\bpinned\b/i.test(e.mark))) out.add(name);
  }
  return out;
}

/** The card's planned tests in one file, as a reason for a change of that file: '' when the plan names none there. */
function plannedTestsReason(planText, card, file) {
  const at = String(file || '').replace(/^[A-Za-z0-9._-]+:(?!:)/, '').replace(/\\/g, '/');
  // A test row that names no file (Run 3: `test_zero_cents_suffix`) counts for a test file in the card's paths.
  const own = parseCards(planText).find((c) => c.name === String(card));
  const inPaths = Boolean(own && own.paths && own.paths.length && cardsLib.covers(own.paths, at));
  const all = lines(planText);
  const range = testsRange(all);
  // Every row of the card, also one written as a sentence with no `test name` in front (a real run had only those).
  const rows = range ? cardTests(all, range, card).tests : [];
  // A row with no file counts for a file in the card's paths only when it names its test (`name`): a sentence alone
  // says nothing about which file it is in.
  // A `path::test` id names its file as a `file:` line does.
  const fileOf = (t) => {
    if (t.file) return filesOf(t).map((f) => f.replace(/\\/g, '/'));
    const e = entryOf(t.title);
    return e && e.id.includes('::') && /[./]/.test(e.id.split('::')[0]) ? [e.id.split('::')[0].replace(/\\/g, '/')] : [];
  };
  const named = rows.filter((t) => (fileOf(t).length ? fileOf(t).includes(at) : inPaths && Boolean(entryOf(t.title))));
  if (named.length > 0) {
    const label = (t) => {
      const e = entryOf(t.title);
      if (e) return `${testKey(e.id)}${e.mark ? ` (${e.mark})` : ''}`;
      const words = t.title.replace(/\s+/g, ' ').trim();
      return words.length > 80 ? `${words.slice(0, 77)}...` : words;
    };
    const each = [...new Set(named.map(label))];
    return `planned in the plan's tests of card ${card}: ${each.slice(0, 8).join(', ')}${each.length > 8 ? `, and ${each.length - 8} more` : ''}`;
  }
  return plannedChangeLine(all, at);
}

/**
 * A plan line that plans a change of an existing test file: it names the file (with a line number or not) and it, or the
 * bullet it sits under, says the test is changed or rewritten (Situation: "changing one needs a plan line"). A real run
 * named five changed tests that way, in no card's tests, and the report said "reason: missing" for each.
 */
function plannedChangeLine(all, at) {
  if (!at) return '';
  const esc = at.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const names = new RegExp(`(^|[^\\w./-])${esc}(?![\\w/-]|\\.[A-Za-z])`);
  // The Situation's mark (`file: change`, a **change** bullet) or an order to change tests ("Rewrite the five existing
  // tests"), not any sentence with the word in it ("the change does not edit that file", "passes unchanged").
  const says0 = (l) => /\*\*change\b/i.test(l) || /:\s*\**change\b/i.test(l) || /(?:^|[.:;]\s+|^\s*[-*]\s+)(?:Rewrite|Change|Update)\s+(?:\w+\s+){0,4}tests?\b/.test(l);
  const indent = (l) => /^\s*/.exec(l)[0].length;
  for (let i = 0; i < all.length; i++) {
    if (!names.test(all[i])) continue;
    let says = says0(all[i]);
    for (let j = i - 1; !says && j >= 0 && indent(all[i]) > 0; j--) {
      if (all[j].trim() && indent(all[j]) < indent(all[i])) {
        says = says0(all[j]);
        break;
      }
    }
    if (says) {
      // The sentence that names the file, not the start of a long line.
      const line = all[i].replace(/^\s*[-*]\s*/, '').replace(/\s+/g, ' ').trim();
      const words = line.split(/(?<=\.)\s+(?=[A-Z`(*])/).find((x) => names.test(x)) || line;
      return `planned in the plan as a change of an existing test: ${words.length > 160 ? `${words.slice(0, 157)}...` : words}`;
    }
  }
  return '';
}

module.exports = { testsCheck, testsRange, pinnedIds, redundantCards, testKey, pinnedTests, plannedTestsReason, namedTestFiles };
