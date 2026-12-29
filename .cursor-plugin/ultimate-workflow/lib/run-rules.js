'use strict';

// Pure rules of the unattended run. No file is read and no experts/ file is
// required here: experts.js requires this one, and a require the other way round would hand it a
// half-built exports object.

// The cards the run writes itself. They are left out of the confirmed hash.
const RUN_ADDED = /^(findings|fixup)(-\d+)?$/i;

const squash = (s) => String(s).replace(/\s+/g, ' ').trim();

/**
 * A park reason for one plan line: on one line, no semicolon (it would end the field), at most
 * REASON_KEEP characters of the reason, cut at the last word end (a hard cut when there is no space,
 * never inside a surrogate pair), followed by `tail`, which says where the whole text is.
 */
const REASON_KEEP = 240;
function shortReason(reason, tail) {
  const flat = squash(reason).replace(/;/g, ',');
  if (flat.length <= REASON_KEEP) return `${flat} (${tail})`;
  const space = flat.lastIndexOf(' ', REASON_KEEP);
  let end = space > 0 ? space : REASON_KEEP;
  const last = flat.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return `${flat.slice(0, end).trim()} ... (${tail})`;
}

/**
 * What a failed `git apply --3way` printed, read for the user: the files in conflict, or, when it
 * names none, its last lines (the first ones say which files applied cleanly). Git's wording is
 * read with LC_ALL=C.
 */
const CONFLICT_TAIL = 5;
function conflictOf(output) {
  const all = String(output || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const files = [];
  for (const l of all) {
    const m = /^Applied patch to '(.+)' with conflicts\.$/.exec(l) || /^error: patch failed: (.+):\d+$/.exec(l) || /^error: (.+): patch does not apply$/.exec(l) || /^U (.+)$/.exec(l);
    if (m && !files.includes(m[1])) files.push(m[1]);
  }
  if (files.length > 0) return { files, text: `conflict in ${files.join(', ')}` };
  return { files, text: all.slice(-CONFLICT_TAIL).join(' / ') || 'git apply printed nothing' };
}

/**
 * What each card cost, from the agents the Workflow output lists (`{ label, tokens, usage? }`). A
 * card's agents are those labelled `<card>:...` and, for its fix round, `<card>-fix:...` (the retry
 * labels start the same way); the name is matched whole, and a card that is itself named `x-fix`
 * keeps its own labels. `tokens` is input + cache write + output when the host gives the split, else
 * the one number it gives; `cacheRead` is null when no split was given. A card with no number at all
 * is left out, so the caller shows "unknown" and never 0.
 */
function cardTokens(cardNames, agents) {
  const names = new Set(cardNames);
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const out = {};
  for (const a of agents || []) {
    const prefix = String((a && a.label) || '').split(':')[0];
    const owner = names.has(prefix) ? prefix : prefix.endsWith('-fix') && names.has(prefix.slice(0, -4)) ? prefix.slice(0, -4) : null;
    if (!owner) continue;
    const u = a.usage && typeof a.usage === 'object' ? a.usage : null;
    const total = u ? num(u.input) + num(u.cacheWrite) + num(u.output) : typeof a.tokens === 'number' ? a.tokens : null;
    if (total === null) continue;
    const row = out[owner] || (out[owner] = { tokens: 0, cacheRead: null });
    row.tokens += total;
    if (u && typeof u.cacheRead === 'number') row.cacheRead = (row.cacheRead || 0) + u.cacheRead;
  }
  for (const k of Object.keys(out)) if (out[k].tokens === 0) delete out[k];
  return out;
}

/**
 * The one resume form: the object the run is given as `args.resume`. A pure function of what the user asked for
 * (`flag`: { all } or { card, reason, accept }), the card as the plan holds it (`held`: its decision and parked
 * fields), and what bringing its parked work back returned (`back.testFiles`). The flags carry no state; the card
 * fields in the plan and run.json are the only source of what is done, and parked.md is only the long text of a reason.
 * `lastStop` is the reason of the park, given to a card that continues as background and never as a decision to avoid.
 * A stop for a person is not given: the resume says that the user handled it.
 */
function resumeObject({ flag, held = null, back = null, feature = '', lastStop = '' }) {
  if (!flag) return null;
  if (flag.all) return { all: true };
  if (held && held.decision && !flag.accept) {
    return { card: held.name, rerun: true, reason: flag.reason, avoid: held.decision, heldBranch: (held.parked && held.parked.branch) || `uw/parked/${feature}/${held.name}` };
  }
  return { card: flag.card, reason: flag.reason, testFiles: (back && back.testFiles) || [], ...(back && back.verifyPassedFirst ? { verifyPassedFirst: back.verifyPassedFirst } : {}), ...(held && held.decision ? { accepted: held.decision } : {}), ...(lastStop && !String(lastStop).startsWith('needs a person: ') ? { lastStop: String(lastStop).slice(0, 4000) } : {}) };
}

module.exports = { resumeObject, RUN_ADDED, REASON_KEEP, shortReason, CONFLICT_TAIL, conflictOf, cardTokens };
