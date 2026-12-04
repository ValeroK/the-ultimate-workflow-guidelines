'use strict';

// A card's context pack: a list of the files to read, each with its reason. As Claude Code briefs a subagent, the pack
// points at files and the part that matters and pastes none: the agent's own Read tool reads a large file in parts.
// Pure: entries in, text and numbers out. `pack` in experts/autopilot.js collects the entries (it
// reads the files) and calls assemble.
//
// An entry is { path, why, optional, role, chars, how, matches }. role is
//   required     read and counted: the plan's sections, the card's tests, the documents it names
//   conditional  AGENTS.md and CLAUDE.md: read only if not already in context, not counted
//   pointer      a cited document the card does not name: one line, not counted, never dropped
//   topical      a memory file: counted

const ROLE_ORDER = ['conditional', 'required', 'topical', 'pointer'];

const tokensOf = (chars) => Math.ceil(chars / 4);

/** A document the plan cites is required for the card only when the card's section, tests or paths name it. */
function citedRole(doc, { namedByText, namedByPaths }) {
  return namedByText.includes(doc) || namedByPaths ? 'required' : 'pointer';
}

// One entry per file: the reasons joined, the role that reads most strictly wins.
function merge(entries) {
  const byPath = new Map();
  for (const e of entries) {
    const had = byPath.get(e.path);
    if (!had) {
      byPath.set(e.path, { ...e, why: [e.why] });
      continue;
    }
    had.why.push(e.why);
    had.optional = had.optional && e.optional;
    if (ROLE_ORDER.indexOf(e.role) < ROLE_ORDER.indexOf(had.role)) Object.assign(had, { role: e.role, chars: e.chars });
    if (e.how && !had.how) Object.assign(had, { how: e.how, matches: e.matches });
  }
  return [...byPath.values()];
}

const countsToward = (e) => e.role === 'required' || e.role === 'topical';
const sizeOf = (list) => tokensOf(list.filter(countsToward).reduce((n, e) => n + e.chars, 0));

/** The pack text and the estimated size of what it asks the agent to read (for the report; nothing is limited by it). */
function assemble({ title, intro, entries, mayChange, warnings = [] }) {
  const kept = merge(entries);
  const tokens = sizeOf(kept);
  const reason = (e) => [...e.why, ...(e.role === 'conditional' ? ['read only if not already in your context'] : []), ...(e.role === 'pointer' ? ['cited by the plan, read only if your work touches it'] : [])].join('; ');
  const body = [
    title,
    '',
    intro,
    '',
    ...kept.map((e) => `- ${e.path}${e.optional ? ' (if present)' : ''}: ${reason(e)}`),
    '',
    `This card's paths, which guide its work and do not limit it: ${mayChange}`,
    '',
    "Do not load: other cards' folders (except the handoffs listed above), memory topicals not listed above, the plan outside the listed line ranges, other PLAN-*.md files.",
    '',
  ].join('\n');
  return { body, tokens, warnings };
}

module.exports = { citedRole, assemble };
