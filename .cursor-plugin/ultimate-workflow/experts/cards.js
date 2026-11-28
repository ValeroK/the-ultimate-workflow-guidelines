'use strict';

// Cards in a plan (PLAN-run-records.md, W5).
//
// A plan split into cards lists them in a `## Cards` section, one bullet per card:
//
//   - 8a: Command Deck routes
//     paths: dashboard/src/app/skills/**, README.md
//     carried: an item left over from the card before; another
//     experts: [frontend, quality]
//     depends: 8
//     parked: uw/parked/re-wash/8a; verification failed 3 times
//     committed: 1a2b3c4
//     status: committed 1a2b3c4
//
// The name is matched whole, so `8` is not `8a`. `paths` are globs relative to the project root and
// bound what the card may change; `carried` lists work handed over from an earlier card; `depends`
// names the cards that must be committed first (4.7.0, the autopilot run). `parked` and `committed`
// are the run's state, written by `experts.js park` and `experts.js card-commit`, never by hand; so is
// `status`, every transition of the card (see STATUS below). A command
// writes the entry (`experts.js card-add`), `brief --card` reads it, and `scope` compares the files
// git says changed with `paths`. Nothing here reads a file or runs git: the caller passes text in.
//
// The part between the `plan-structure` marks is pasted into the plan phase script too, which cannot import this file,
// so that the structure check runs before the user sees the plan (rule 3).

// @@section plan-structure
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const ITEM = /^[-*]\s+([A-Za-z0-9][A-Za-z0-9._-]*):(?:\s+(.*))?$/;
const FIELD = /^[ \t]+(paths|carried|experts|depends|parked|committed|status|decision|accepted):\s*(.*)$/i;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;

const lines = (text) => String(text || '').split(/\r?\n/);
const eolOf = (text) => (String(text).includes('\r\n') ? '\r\n' : '\n');
const split = (value, sep) => value.split(sep).map((s) => s.trim()).filter(Boolean);
// `experts: [a, b]` or `experts: a, b`; `[]` (or nothing after the colon) is the empty list, a decision
// of its own and not the same as no field at all.
const expertList = (value) => split(value.replace(/^\[|\]$/g, ''), ',');

/**
 * The first `## Cards` heading's line range: [first line after it, line after the last of its content).
 * The list ends at the next heading of any level, so the detail bullets of a `### Card` subsection
 * are not cards, and a card added at the end of the range stays in the list.
 */
function cardsRange(all) {
  const at = all.findIndex((l) => {
    const m = HEADING.exec(l);
    return m && m[2].toLowerCase() === 'cards';
  });
  if (at === -1) return null;
  let end = all.length;
  for (let i = at + 1; i < all.length; i++) {
    if (HEADING.test(all[i])) {
      end = i;
      break;
    }
  }
  return { heading: at, start: at + 1, end };
}

/** Every card in the plan's Cards section, in order. No section, no cards. */
function parseCards(planText) {
  const all = lines(planText);
  const range = cardsRange(all);
  if (!range) return [];
  const out = [];
  let cur = null;
  for (let i = range.start; i < range.end; i++) {
    const line = all[i];
    const item = ITEM.exec(line);
    if (item) {
      cur = { name: item[1], title: (item[2] || '').trim(), paths: [], carried: [] };
      out.push(cur);
      continue;
    }
    if (!cur) continue;
    const field = FIELD.exec(line);
    if (field) {
      const key = field[1].toLowerCase();
      if (key === 'paths') cur.paths.push(...split(field[2], ','));
      else if (key === 'experts') cur.experts = expertList(field[2]);
      else if (key === 'depends') cur.depends = [...(cur.depends || []), ...split(field[2], ',')];
      else if (key === 'parked') {
        const at = field[2].indexOf(';');
        cur.parked = { branch: (at === -1 ? field[2] : field[2].slice(0, at)).trim(), reason: at === -1 ? '' : field[2].slice(at + 1).trim() };
      } else if (key === 'committed') cur.committed = field[2].trim();
      else if (key === 'status') cur.status = field[2].trim();
      else if (key === 'decision') cur.decision = field[2].trim();
      // The files the user accepted for this card with --resume <card> --accept, outside every card's paths.
      else if (key === 'accepted') cur.accepted = [...(cur.accepted || []), ...split(field[2], ',').map((p) => p.replace(/\\/g, '/'))];
      else cur.carried.push(...split(field[2], ';'));
      continue;
    }
    if (line.trim() !== '' && !/^[ \t]/.test(line)) cur = null;
  }
  return out;
}

/** For each line, whether it is a fence or inside one: a `# comment` in a code block is no heading (the rule of autopilot.js `sections`). */
function fencedLines(all) {
  let fence = false;
  return all.map((l) => {
    const mark = /^\s*(```|~~~)/.test(l);
    if (mark) fence = !fence;
    return mark || fence;
  });
}

/** The first `## <name>` section's line range, to the next heading of any level (the same rule as the Cards section). */
function sectionRange(all, name) {
  const fenced = fencedLines(all);
  const at = all.findIndex((l, i) => {
    const m = !fenced[i] && HEADING.exec(l);
    return Boolean(m) && m[2].toLowerCase() === name;
  });
  if (at === -1) return null;
  let end = all.length;
  for (let i = at + 1; i < all.length; i++) {
    if (!fenced[i] && HEADING.test(all[i])) {
      end = i;
      break;
    }
  }
  return { start: at + 1, end };
}

const NEED_FIELD = /^[ \t]+(tasks|verify):\s*(.*)$/i;
const SITUATIONS = ['new', 'change', 'bugfix'];

/**
 * The plan's `## Needs` and `## Situation` (PLAN-needs-driven-flow.md): each need is a bullet with a `tasks:` and a
 * `verify:` line naming cards; the situation is the first line of its section, `word: reason`. No section gives no
 * needs and no situation, which is how a plan in the old Cards format reads.
 */
function parseNeeds(planText) {
  const all = lines(planText);
  const needs = [];
  const map = [];
  const tasks = [];
  const range = sectionRange(all, 'needs');
  let cur = null;
  for (let i = range ? range.start : 0; range && i < range.end; i++) {
    const item = ITEM.exec(all[i]);
    if (item) {
      needs.push({ id: item[1], text: (item[2] || '').trim() });
      cur = { need: item[1], tasks: [], verify: [] };
      map.push(cur);
      continue;
    }
    const field = cur && NEED_FIELD.exec(all[i]);
    if (field) cur[field[1].toLowerCase()].push(...split(field[2], ','));
  }
  for (const m of map) for (const t of m.tasks) if (!tasks.includes(t)) tasks.push(t);
  const sit = sectionRange(all, 'situation');
  const first = sit && all.slice(sit.start, sit.end).find((l) => l.trim() !== '');
  let situation = null;
  if (first) {
    const at = first.indexOf(':');
    situation = { word: (at === -1 ? first : first.slice(0, at)).trim(), reason: at === -1 ? '' : first.slice(at + 1).trim() };
  }
  return { needs, map, tasks, situation };
}

/**
 * What the run cannot build: two cards with one name (case does not matter, as `findCard` reads a name), a `depends` that
 * is not a card's name as written (the run matches it exactly), and a cycle of `depends`.
 */
function dependsReasons(cards) {
  const reasons = [];
  const byLower = new Map();
  for (const { name } of cards) {
    const first = byLower.get(name.toLowerCase());
    if (first === undefined) byLower.set(name.toLowerCase(), name);
    else reasons.push(`two cards are named ${first} and ${name}: give each card its own name`);
  }
  const dependsOf = new Map(cards.map((c) => [c.name, c.depends || []]));
  for (const c of cards) {
    for (const d of c.depends || []) {
      if (dependsOf.has(d)) continue;
      const near = byLower.get(d.toLowerCase());
      reasons.push(`card ${c.name} depends on ${d}, which is not a card of the plan${near ? ` (the card is "${near}": write the name as the card has it)` : ''}`);
    }
  }
  const done = new Set();
  const trail = [];
  const visit = (name) => {
    const at = trail.indexOf(name);
    if (at !== -1) {
      reasons.push(`the depends lines make a cycle: ${[...trail.slice(at), name].join(' -> ')}`);
      return;
    }
    if (done.has(name)) return;
    trail.push(name);
    for (const d of dependsOf.get(name)) if (dependsOf.has(d)) visit(d);
    trail.pop();
    done.add(name);
  };
  for (const name of dependsOf.keys()) visit(name);
  return reasons;
}

/**
 * The one check of a plan the run cannot start, asked by run-start and by the confirmation of the plan: the needs, tasks
 * and verify cards close, and the `depends` lines can be built. `{ ok, reasons }`.
 */
function checkMap(planText) {
  const { needs, map, situation } = parseNeeds(planText);
  const cards = parseCards(planText);
  const names = cards.map((c) => c.name);
  const reasons = dependsReasons(cards);
  const seen = new Set();
  for (const n of needs) {
    if (seen.has(n.id)) reasons.push(`${n.id} is listed twice`);
    seen.add(n.id);
  }
  const verifyNames = new Set(map.flatMap((m) => m.verify));
  const delivered = new Set(map.flatMap((m) => m.tasks));
  for (const m of map) {
    if (m.tasks.length === 0) reasons.push(`${m.need} has no task`);
    if (m.verify.length === 0) reasons.push(`${m.need} has no verify card`);
    for (const name of [...m.tasks, ...m.verify]) if (!names.includes(name)) reasons.push(`${name} is not a card of the plan (need ${m.need})`);
  }
  if (needs.length > 0) {
    for (const name of names) if (!delivered.has(name) && !verifyNames.has(name)) reasons.push(`task ${name} delivers no need`);
  }
  if (needs.length > 0 || situation) {
    if (!situation || situation.word === '') reasons.push('the plan has no situation: write `## Situation` with one of new, change, bugfix');
    else if (!SITUATIONS.includes(situation.word)) reasons.push(`situation "${situation.word}" is not one of ${SITUATIONS.join(', ')}`);
  }
  return { ok: reasons.length === 0, reasons };
}
// @@end plan-structure

// A folder whose entries are migrations, and the entry in it: `db/migrations/001_x.sql`, `prisma/migrations/<n>_x/...`.
const MIGRATION = /^((?:.*\/)?(?:(?:migrations?|alembic)(?:\/versions)?|db\/migrate)\/)([^/]+)/i;
const numberOf = (entry) => {
  const m = /^v?(\d+(?:[-.]\d+)*)(?=[_.-])/i.exec(entry);
  return m ? m[1].split(/[-.]/).map((part) => part.replace(/^0+(?=\d)/, '')).join('.') : null;
};
// The up and the down file of one migration are one migration.
const stemOf = (entry) => entry.replace(/\.(up|down)(?=\.[^.]+$)/i, '');

/**
 * What the confirmation of a plan says about its cards and does not stop for: a card with no path; a migration file a
 * card lists whose number or name is taken, in the repository or by another card; a test file a card lists that a later
 * card lists too. Only a path written whole is a file here: a glob names none. `listDir(folder)` returns the names in a
 * folder of the plan (`demo:db/migrations/` is in another repository), and none when there is no such folder.
 */
function cardReports(planText, { listDir, isTestPath }) {
  const cards = parseCards(planText);
  const reports = [];
  const whole = (card) => [...new Set(card.paths.map(cleanPath))].filter((p) => !/[*?{]/.test(p) && !p.endsWith('/'));
  const claims = [];
  for (const [i, card] of cards.entries()) {
    if (card.paths.length === 0) reports.push(`card ${card.name} has no path`);
    for (const file of whole(card)) {
      if (isTestPath(splitPath(file).path)) {
        for (const later of cards.slice(i + 1)) {
          if (whole(later).includes(file)) reports.push(`cards ${card.name} and ${later.name} both list the test file ${file}: ${later.name} comes later and can change a test of ${card.name}`);
        }
      }
      const { repo, path: own } = splitPath(file);
      const m = MIGRATION.exec(own);
      const number = m && numberOf(m[2]);
      if (!number) continue;
      const folder = `${repo ? `${repo}:` : ''}${m[1]}`;
      const entry = m[2];
      const other = claims.find((c) => c.card !== card.name && c.folder === folder && c.number === number && !(stemOf(c.entry) === stemOf(entry) && c.entry !== entry));
      if (other) reports.push(`cards ${other.card} and ${card.name} both claim migration number ${number} in ${folder}: ${other.entry} and ${entry}`);
      claims.push({ card: card.name, folder, number, entry });
      // A committed card made its own file.
      if (card.committed || statusKind(card.status) === 'committed') continue;
      const there = listDir(folder);
      if (there.includes(entry)) {
        reports.push(`card ${card.name} lists the migration ${folder}${entry}, which is already there`);
        continue;
      }
      const taken = there.filter((name) => numberOf(name) === number && stemOf(name) !== stemOf(entry));
      if (taken.length > 0) reports.push(`card ${card.name} lists the migration ${folder}${entry}, and number ${number} is taken by ${taken.join(', ')}`);
    }
  }
  return reports;
}

/** The card with this whole name (case does not matter), or null. */
function findCard(planText, name) {
  const want = String(name).trim().toLowerCase();
  return parseCards(planText).find((c) => c.name.toLowerCase() === want) || null;
}

/** What a card gives the briefs and the skill selection: its title, its paths and what it carries. */
function cardText(card) {
  return [
    `Card ${card.name}: ${card.title}`,
    card.paths.length ? `Files: ${card.paths.join(', ')}` : '',
    ...card.carried.map((c) => `Carried: ${c}`),
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * A plan with no Cards section but a "Card 8a" heading, as plans were written before: the text under
 * the heading whose name is exactly the card's. `8` does not pick up `Card 8a`.
 */
function headingCardText(planText, name) {
  const all = lines(planText);
  const escaped = String(name).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const want = new RegExp(`^card\\s+${escaped}(?![A-Za-z0-9])`, 'i');
  const at = all.findIndex((l) => {
    const m = HEADING.exec(l);
    return m && want.test(m[2]);
  });
  if (at === -1) return null;
  const level = HEADING.exec(all[at])[1].length;
  let end = all.length;
  for (let i = at + 1; i < all.length; i++) {
    const m = HEADING.exec(all[i]);
    if (m && m[1].length <= level) {
      end = i;
      break;
    }
  }
  return all.slice(at, end).join('\n');
}

const cleanPath = (p) => String(p).trim().replace(/\\/g, '/').replace(/^\.\//, '');

/**
 * A path of a plan with several repositories (5.2.0, lib/repos.js): `demo:src/**` is `src/**` in the repository the
 * plan's header names `demo`; a path with no prefix is in the main repository (`repo: ''`). A drive (`C:/x`) is not a
 * prefix.
 */
function splitPath(p) {
  const s = cleanPath(p);
  if (/^[A-Za-z]:\//.test(s)) return { repo: '', path: s };
  const m = /^([A-Za-z0-9][A-Za-z0-9._-]*):(.*)$/.exec(s);
  return m ? { repo: m[1], path: m[2].replace(/^\.\//, '') } : { repo: '', path: s };
}

/**
 * The plan text with one more card, in the plan's own line endings. Creates the Cards section at the
 * end when there is none. Throws, changing nothing, on a bad name, no paths, a path outside the
 * project, or a name already taken.
 */
function addCard(planText, { name, title, paths = [], carried = [], experts = null, depends = [], repos = [] }) {
  if (!NAME.test(String(name || ''))) throw new Error(`card name "${name}" must be letters, digits, dot, dash or underscore, with no spaces or colon`);
  const t = String(title || '').replace(/\s+/g, ' ').trim();
  if (!t) throw new Error('a card needs a --title');
  const ps = paths.map(cleanPath).filter(Boolean);
  if (ps.length === 0) throw new Error(`card ${name} needs --paths: the globs it may change, relative to the project root`);
  // `repos` are the names the plan's header declares: a path may carry one of them, and no other.
  const undeclared = ps.map((p) => ({ p, ...splitPath(p) })).find((s) => s.repo && !repos.includes(s.repo));
  if (undeclared) throw new Error(`path "${undeclared.p}" names the repository "${undeclared.repo}", which the plan's header does not declare (repos: ${repos.length ? repos.join(', ') : 'none'}). Add it to the header line \`repos: ${undeclared.repo}=<folder>\` first`);
  const bad = ps.find((p) => {
    const s = splitPath(p).path;
    return s === '' || s.startsWith('/') || /^[A-Za-z]:/.test(s) || s.split('/').includes('..');
  });
  if (bad) throw new Error(`path "${bad}" must be relative to the project root and stay inside it`);
  if (findCard(planText, name)) throw new Error(`card ${name} is already in the plan`);

  const eol = eolOf(planText);
  const item = [`- ${name}: ${t}`, `  paths: ${ps.join(', ')}`];
  const c = carried.map((x) => String(x).replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (c.length) item.push(`  carried: ${c.join('; ')}`);
  if (Array.isArray(experts)) item.push(`  experts: [${experts.join(', ')}]`);
  const d = depends.map((x) => String(x).trim()).filter(Boolean);
  const badDep = d.find((x) => !NAME.test(x) || x.toLowerCase() === String(name).toLowerCase());
  if (badDep) throw new Error(`card ${name} cannot depend on "${badDep}": a dependency is another card's name`);
  if (d.length) item.push(`  depends: ${d.join(', ')}`);

  const all = lines(planText);
  const range = cardsRange(all);
  if (!range) {
    const body = String(planText).replace(/(\r?\n)*$/, '');
    return `${body}${eol}${eol}## Cards${eol}${eol}${item.join(eol)}${eol}`;
  }
  let at = range.end;
  while (at > range.start && all[at - 1].trim() === '') at--;
  if (at === range.start) all.splice(at, 0, '', ...item);
  else all.splice(at, 0, ...item);
  return all.join(eol);
}

/**
 * The plan text with one field of one card set (or removed, with `value` null), in the plan's own
 * line endings. `carried` appends to what is there; every other field is replaced. The run writes
 * `parked` and `committed` this way, so the Cards section stays the state a resumed run reads.
 * Throws, changing nothing, when there is no such card.
 */
const SETTABLE = ['parked', 'committed', 'carried', 'depends', 'status', 'decision', 'accepted'];

/**
 * A card's `status:` line, the run's state as the plan shows it. Written by code on every transition
 * (`card-status`, `card-commit`, `park`, `unpark`, `run-start`), never by an agent:
 *   pending | running | running (resumed) | resumed | committed <sha> | fixed-in-round <sha>
 *   | parked <branch>; <reason> | needs-decision <branch>; <decision> | blocked by <card>
 *   | dropped; <what was held>   (drop-card: no run builds the card, or a card that depends on it)
 * A run that dies inside a card leaves it at `running`, which `run-start --resume` reports.
 * `needs-decision` is a card held for a major decision the plan does not state; its `decision:`
 * line says which, and its work is on the branch.
 */
const STATUS = /^(pending|running(?: \(resumed\))?|resumed|committed(?: [0-9a-f]{7,40})?|fixed-in-round(?: [0-9a-f]{7,40})?|parked \S+(?:; .*)?|needs-decision \S+(?:; .*)?|blocked by [A-Za-z0-9][A-Za-z0-9._-]*|dropped(?:; .*)?)$/;
function checkStatus(value) {
  const v = String(value || '').replace(/\s+/g, ' ').trim();
  if (!STATUS.test(v)) throw new Error(`card status "${v}" is not one of: pending, running, running (resumed), resumed, committed <sha>, fixed-in-round <sha>, parked <branch>; <reason>, needs-decision <branch>; <decision>, blocked by <card>, dropped; <what was held>`);
  return v;
}
/** The status's first word, for counting: `parked`, `committed`, `blocked`, ... */
const statusKind = (value) => String(value || '').trim().split(/[ ;]/)[0] || 'none';

/**
 * The cards no run builds: each dropped card, and each card that depends on one of them, over any number of steps.
 * `Map(name, { on, root })`: `on` is the dependency that blocks the card ('' for a dropped one), `root` the dropped card
 * behind it. A committed card is never in it.
 */
function goneCards(cards) {
  const open = cards.filter((c) => !c.committed && statusKind(c.status) !== 'committed');
  const gone = new Map(open.filter((c) => statusKind(c.status) === 'dropped').map((c) => [c.name, { on: '', root: c.name }]));
  for (let more = true; more; ) {
    more = false;
    for (const c of open) {
      const on = !gone.has(c.name) && (c.depends || []).find((d) => gone.has(d));
      if (!on) continue;
      gone.set(c.name, { on, root: gone.get(on).root });
      more = true;
    }
  }
  return gone;
}

function setField(planText, name, key, value) {
  if (!SETTABLE.includes(key)) throw new Error(`a card field set by the run is one of ${SETTABLE.join(', ')}, not "${key}"`);
  const all = lines(planText);
  const range = cardsRange(all);
  const want = String(name).trim().toLowerCase();
  let at = -1;
  if (range) {
    for (let i = range.start; i < range.end; i++) {
      const m = ITEM.exec(all[i]);
      if (m && m[1].toLowerCase() === want) {
        at = i;
        break;
      }
    }
  }
  if (at === -1) throw new Error(`no card "${name}" in the plan's Cards section`);
  let end = at + 1;
  while (end < range.end && (FIELD.test(all[end]) || (/^[ \t]/.test(all[end]) && all[end].trim() !== ''))) end++;
  const clean = value === null || value === undefined ? null : String(value).replace(/\s+/g, ' ').trim();
  const idx = [];
  for (let i = at + 1; i < end; i++) {
    const f = FIELD.exec(all[i]);
    if (f && f[1].toLowerCase() === key) idx.push(i);
  }
  if (key === 'carried' && clean !== null) {
    const prev = idx.length ? FIELD.exec(all[idx[0]])[2].trim() : '';
    const next = [...split(prev, ';'), ...split(clean, ';')].filter((x, i, xs) => xs.indexOf(x) === i);
    if (idx.length) all.splice(idx[0], idx.length, `  carried: ${next.join('; ')}`);
    else all.splice(end, 0, `  carried: ${next.join('; ')}`);
  } else if (clean === null || clean === '') {
    for (const i of idx.reverse()) all.splice(i, 1);
  } else if (idx.length) {
    all.splice(idx[0], idx.length, `  ${key}: ${clean}`);
  } else {
    all.splice(end, 0, `  ${key}: ${clean}`);
  }
  return all.join(eolOf(planText));
}

/**
 * The changed files that no path of the card covers. `makeRegExp` is the project's glob matcher
 * (`*` within a segment, `**/` across folders); a path ending in `/**` or `/` covers everything
 * below it.
 */
function covers(paths, file, makeRegExp) {
  // 5.2.0: `demo:src/a.js` is a file of the repository `demo`. A path of another repository, or of the main one,
  // never covers it, whatever its glob (`**/*.js` matched the text `demo:src/a.js`).
  const target = splitPath(file);
  return paths.map(cleanPath).some((whole) => {
    const own = splitPath(whole);
    if (own.repo !== target.repo) return false;
    return coversIn(own.path, target.path, makeRegExp);
  });
}

/** One glob against one file, both of one repository. */
function coversIn(g, file, makeRegExp) {
  {
    if (g.endsWith('/**')) {
      const dir = g.slice(0, -3);
      return file === dir || file.startsWith(`${dir}/`);
    }
    if (g.endsWith('/')) return file.startsWith(g);
    return makeRegExp(g).test(file);
  }
}

function outOfScope(files, paths, makeRegExp) {
  return files.map(cleanPath).filter((f) => !covers(paths, f, makeRegExp));
}

module.exports = { splitPath, cardsRange, sectionRange, fencedLines, parseCards, parseNeeds, checkMap, cardReports, findCard, cardText, headingCardText, addCard, setField, outOfScope, covers, cleanPath, checkStatus, statusKind, goneCards, NAME };
