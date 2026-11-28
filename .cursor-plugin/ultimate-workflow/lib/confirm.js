'use strict';

// What a confirmation of a plan records, and what changed since (rules 1 and 8 of memory/holds.md). Pure: the caller
// passes the plan text and the lines the confirmed hash keeps (experts.js confirmedLines).
//
// `confirmed_settings.user` is what only a user confirms: the goals, the needs, the commands the run executes and the
// open questions the user saw. Only the confirmation of the plan writes it; code never does.
// `confirmed_settings.parts` is the plan as it was at its first tests confirmation after that, one hash for each section
// and card, so that the report can list what changed.

const crypto = require('node:crypto');
const cardsLib = require('../experts/cards.js');
const stateLib = require('../hooks/lib/state.js');

const hash = (value) => crypto.createHash('sha256').update(String(value === undefined || value === null ? '' : value).trim()).digest('hex').slice(0, 8);

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const bodyOf = (text) => stateLib.parseFrontMatter(text).body;

// The commands the run executes, and where it executes them.
const COMMAND_KEY = /^(repos|(setup|test_command|test_related_command)(@[A-Za-z0-9][A-Za-z0-9._-]*)?)$/;
const GOAL_TITLE = /\bgoals?\b|success criteria/i;
const GOAL_SECTION = /^(the )?(goals?|success criteria)\s*(:|\(.*\))?$/i;
const GOAL_LINE = /^\s*(?:[-*]\s+)?\**G\d+(?![A-Za-z0-9])/;
const TESTS_TITLE = /^(tests?|test plan|test cases)(\s*[(:\-–—].*|\s+(by|for|per|of)\b.*)?$/i;

/** The lines with the heading they are under, and the titles of every heading above them. */
function underHeadings(lines) {
  const trail = [];
  const fenced = cardsLib.fencedLines(lines);
  return lines.map((line, i) => {
    const m = fenced[i] ? null : HEADING.exec(line);
    if (m) {
      while (trail.length > 0 && trail[trail.length - 1].level >= m[1].length) trail.pop();
      trail.push({ level: m[1].length, title: m[2] });
    }
    return { line, title: trail.length ? trail[trail.length - 1].title : '', level: trail.length ? trail[trail.length - 1].level : 0, above: trail.map((t) => t.title), headings: trail.slice() };
  });
}

/** The goals as the plan states them: the sections named for the goals and every `G<n>` line outside the tests. */
function goalsOf(lines) {
  const rows = underHeadings(lines).filter((r) => !r.above.some((t) => TESTS_TITLE.test(t)));
  // A first-level heading is mostly the title of the plan: it is a goals section only when its whole name says so.
  const ofGoals = (h) => (h.level === 1 ? GOAL_SECTION : GOAL_TITLE).test(h.title);
  let goals = rows.filter((r) => r.headings.some(ofGoals) || GOAL_LINE.test(r.line));
  // A plan that marks no goal states it in its opening text.
  if (goals.length === 0) {
    const second = rows.findIndex((r) => r.level >= 2);
    goals = second === -1 ? rows : rows.slice(0, second);
  }
  return goals.map((r) => r.line.trim()).filter(Boolean).join('\n');
}

/** Each need by its id: the text of the need. The cards that deliver and prove it are not part of what the user reads. */
function needsOf(planText) {
  const all = String(planText).split(/\r?\n/);
  const range = cardsLib.sectionRange(all, 'needs');
  const out = {};
  let id = null;
  for (let i = range ? range.start : 0; range && i < range.end; i++) {
    const item = /^[-*]\s+([A-Za-z0-9][A-Za-z0-9._-]*):(?:\s+(.*))?$/.exec(all[i]);
    if (item) {
      id = item[1];
      out[id] = `${out[id] || ''} ${item[2] || ''}`;
    } else if (id && /^[ \t]+\S/.test(all[i]) && !/^[ \t]+(tasks|verify):/i.test(all[i])) out[id] += ` ${all[i].trim()}`;
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, hash(v.replace(/\s+/g, ' '))]));
}

function commandsOf(planText) {
  const data = stateLib.parseFrontMatter(planText).data || {};
  const keys = Object.keys(data).filter((k) => COMMAND_KEY.test(k) && String(data[k]).trim() !== '').sort();
  return Object.fromEntries(keys.map((k) => [k, hash(data[k])]));
}

/**
 * The questions still open: the list items of an `Open questions` section. The plan phase puts only big questions there
 * (rule 2), and an answered one is taken out. "None" and an empty placeholder are no question.
 */
function openQuestions(planText) {
  const rows = underHeadings(bodyOf(planText).split(/\r?\n/));
  return rows
    .filter((r) => r.above.some((t) => /^open questions\b/i.test(t)))
    .map((r) => /^ ?(?:[-*+]|\d+[.)])\s+(.*)$/.exec(r.line))
    .filter(Boolean)
    .map((m) => m[1].trim())
    .filter((q) => !/^(none(\s*[.:,(–—-].*)?|…|\.\.\.)$/i.test(q));
}

const userNow = (planText, lines) => ({ goals: hash(goalsOf(lines)), needs: needsOf(planText), commands: commandsOf(planText), questions: openQuestions(planText).map(hash) });

// @@section small-question
// A question of the plan or tests phase is decided by the agent only when it is clearly marked small and carries the
// decision (rule 2). Every other form goes to the user. The phase scripts have this section pasted in.
const isSmall = (q, key) => Boolean(q) && q[key] === 'small' && typeof q.decision === 'string' && q.decision.trim() !== '';
const CLASS_TEXT = 'small, behaviour, dependency, schema, external-service, security or contradiction. A big question changes the goal or the behaviour the user sees (behaviour), is about a new dependency, a schema or migration, an external service or a security or permission setting, or contradicts the request. Every other question is small. A question with another class, or a small one with no decision, goes to the user';
// @@end small-question

// ---- the text that approves a stop (rules 15 to 21) ----
//
// A stop is approved only by text the user confirmed, or by a decision the user accepted through `--accept`. The record
// keeps one hash for each line the user saw (`lines`: the plan at the user's confirmation, and the Tests section at a
// confirmation of the tests by the user) and one for each line `--accept` wrote (`accepted`). Code confirmation adds
// none. A record with neither cannot tell what the user saw, so it approves nothing.

const lineHashes = (lines) => [...new Set(lines.map((l) => l.trim()).filter(Boolean).map(hash))];
/** The lines under a heading of the test plan. */
const testLines = (lines) => underHeadings(lines).filter((r) => r.above.some((t) => TESTS_TITLE.test(t))).map((r) => r.line);
const packed = (hashes) => [...new Set(hashes)].join('');
const unpacked = (value) => (typeof value === 'string' ? value.match(/[0-9a-f]{8}/g) || [] : []);

/** The lines of the plan as it is now that the user confirmed or accepted. `lines` are those the confirmed hash keeps. */
function approvedLines(planText, lines) {
  const record = recordOf(planText);
  const known = new Set(record ? [...unpacked(record.lines), ...unpacked(record.accepted)] : []);
  return lines.filter((l) => l.trim() !== '' && known.has(hash(l)));
}

/** `confirmed_settings` as an object, or null. */
function recordOf(planText) {
  const data = stateLib.parseFrontMatter(planText).data || {};
  try {
    const was = JSON.parse(String(data.confirmed_settings || ''));
    return was && typeof was === 'object' && !Array.isArray(was) ? was : null;
  } catch {
    return null;
  }
}

const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
/** What the user confirmed, or null for a plan with no record of it (a missing, broken or older record). */
function userOf(record) {
  const user = record && record.user;
  return isObject(user) && typeof user.goals === 'string' && isObject(user.needs) && isObject(user.commands) ? user : null;
}

/** What only the user may change and changed: `[{ text, command }]`, `command` the front-matter key of a command. */
function userChanges(was, now) {
  const out = [];
  if (was.goals !== now.goals) out.push({ text: 'the goals' });
  for (const id of new Set([...Object.keys(was.needs), ...Object.keys(now.needs)])) {
    if (was.needs[id] === now.needs[id]) continue;
    out.push({ text: `need ${id} (${!(id in was.needs) ? 'added' : !(id in now.needs) ? 'removed' : 'reworded'})` });
  }
  for (const key of new Set([...Object.keys(was.commands), ...Object.keys(now.commands)])) {
    if (was.commands[key] !== now.commands[key]) out.push({ text: `the command \`${key}:\``, command: key });
  }
  return out;
}

const newQuestions = (planText, user) => openQuestions(planText).filter((q) => !((user && user.questions) || []).includes(hash(q)));

/** One hash for each section and card of the plan, by name, the test plan left out. `lines` are those the confirmed hash keeps. */
function partsOf(lines) {
  const cardsAt = cardsLib.cardsRange(lines);
  const text = {};
  let card = '';
  underHeadings(lines).forEach((r, i) => {
    if (r.above.some((t) => TESTS_TITLE.test(t))) return;
    let name = r.title ? `the section ${r.title}` : 'the opening text';
    if (cardsAt && i >= cardsAt.start && i < cardsAt.end) {
      const item = /^[-*]\s+([A-Za-z0-9][A-Za-z0-9._-]*):/.exec(r.line);
      if (item) card = item[1];
      if (card) name = `card ${card}`;
    }
    if (r.line.trim() !== '' && !HEADING.test(r.line)) text[name] = `${text[name] || ''}${r.line.trim()}\n`;
  });
  return Object.fromEntries(Object.entries(text).map(([k, v]) => [k, hash(v)]));
}

const partChanges = (was, now) =>
  [...new Set([...Object.keys(was), ...Object.keys(now)])]
    .filter((k) => was[k] !== now[k])
    .map((k) => `${k} ${!(k in was) ? 'was added' : !(k in now) ? 'was removed' : 'changed'}`);

/** The hash of the test plan, so that a changed test is checked again before code confirms it. */
function testsHash(lines) {
  return hash(underHeadings(lines).filter((r) => r.above.some((t) => TESTS_TITLE.test(t))).map((r) => r.line.trim()).filter(Boolean).join('\n'));
}

/** `tier: light` in the front matter, written whole: any other value is larger work (rule 1). */
const isLight = (planText) => (stateLib.parseFrontMatter(planText).data || {}).tier === 'light';

module.exports = { lineHashes, testLines, packed, unpacked, approvedLines, isSmall,userNow, userOf, recordOf, userChanges, openQuestions, newQuestions, partsOf, partChanges, testsHash, isLight };
