'use strict';

// Gate predicates. Pure functions of (state, input) -> decision.
//
// Nothing here touches the filesystem, the environment, or stdout. It reads the table of checks (lib/holds.js),
// which is data, and the one full-run coverage answer (lib/coverage.js), which requires nothing. That is what
// makes the gate table in PRD-graph-orchestration.md sections 5 and 5.1
// testable row by row, and it keeps the vendor adapters trivial: they translate
// wire formats, these decide.

const { rowOf } = require('../../lib/holds.js');
const { fullRunCovers, OVERRIDE_IGNORED } = require('../../lib/coverage.js');

/**
 * The command that runs the plugin's experts.js, with its full path (5.0.2). A hint that gave the path
 * from the plugin folder ran only in this repository: in a project the shell resolves it from the
 * project folder, where the file is not. Computed from this file's place (hooks/lib) with string work
 * alone: this module reads nothing from disk.
 */
const EXPERTS_CLI = `node "${__dirname.replace(/\\/g, '/').replace(/\/hooks\/lib\/?$/, '')}/experts/experts.js"`;

const DOC_EXTENSIONS = new Set(['.md', '.txt']);

/** Directory names that mark everything beneath them as test code. */
const TEST_DIRS = new Set(['test', 'tests', '__tests__', 'spec', '__specs__', '__mocks__']);

function segments(p) {
  return String(p).split(/[\\/]+/).filter(Boolean);
}

function isDocPath(p) {
  const base = segments(p).pop() || '';
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return false;
  return DOC_EXTENSIONS.has(base.slice(dot).toLowerCase());
}

/** Diagram source formats: never application code, so writable anywhere. */
const DIAGRAM_SOURCE_EXTENSIONS = new Set(['.mmd', '.mermaid', '.puml', '.plantuml', '.drawio', '.excalidraw', '.d2']);
/** Rendered formats that are also routinely application source, so only under a `docs` folder. */
const DIAGRAM_RENDERED_EXTENSIONS = new Set(['.html', '.htm', '.svg', '.png']);

/**
 * Whether a path is a diagram. A plan needs one before it is confirmed, so the
 * pre-edit gates let these through and an edit to one does not mark the tree
 * dirty. Kept apart from isDocPath on purpose: verify.js, the commit gates and
 * expert selection still treat a diagram as a change worth reviewing.
 */
function isDiagramPath(p) {
  const parts = segments(p);
  const base = parts.pop() || '';
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return false;
  const ext = base.slice(dot).toLowerCase();
  if (DIAGRAM_SOURCE_EXTENSIONS.has(ext)) return true;
  return DIAGRAM_RENDERED_EXTENSIONS.has(ext) && parts.some((s) => s.toLowerCase() === 'docs');
}

/**
 * The plugin's own scratch folder, `.ultimate-workflow/run/`: the phase commands write their
 * arguments and the ledger row there with the Write tool (`tests.args.json`, `plan.row.json`), and
 * must be able to once a plan is accepted and before the tests are confirmed. It is not source.
 * Only that folder: the evidence the commit gate reads (`.ultimate-workflow/experts/`, the
 * snapshots) stays gated, so a Write cannot forge it. Any `.` or `..` segment disqualifies the
 * path, so `.ultimate-workflow/run/../experts/x.json` does not slip through.
 */
function isRunPath(p) {
  const parts = segments(p);
  if (parts.length < 3) return false;
  if (parts.some((s) => s === '.' || s === '..')) return false;
  return parts[0].toLowerCase() === '.ultimate-workflow' && parts[1].toLowerCase() === 'run';
}

/**
 * Whether a path is test code.
 *
 * The trap this must avoid is "test" as a substring: `latest.js`, `contest.ts`,
 * and `protest/index.js` are source. Matching is therefore on whole path
 * segments and on the `.test.` / `.spec.` / `_test.` / `_spec.` filename
 * conventions, never on a bare substring.
 */
function isTestPath(p) {
  const parts = segments(p);
  const base = parts.pop() || '';

  if (/\.(test|spec)\./i.test(base)) return true;
  if (/_(test|spec)\.[^.]+$/i.test(base)) return true;

  return parts.some((seg) => TEST_DIRS.has(seg.toLowerCase()));
}

/**
 * Reduce a tool's target to a project-relative path, or null when it falls
 * outside the project.
 *
 * Recorded payloads showed two things the documentation does not: `file_path`
 * is always absolute, and it is routinely outside `cwd` (scratchpad and temp
 * files). Both matter. An absolute path defeats `isTestPath`, because any
 * ancestor directory named `test` on the user's machine would match; and a
 * file outside the project must never be gated by that project's plan.
 */
function toProjectPath(cwd, target) {
  if (!target) return null;

  const norm = (s) => String(s).replace(/\\/g, '/').replace(/\/+$/, '');
  const t = norm(target);

  const isAbsolute = /^([a-zA-Z]:\/|\/)/.test(t);
  if (!isAbsolute) return t;
  if (!cwd) return null;

  const root = norm(cwd);
  // Windows paths are case-insensitive; POSIX ones are not.
  const windows = /^[a-zA-Z]:\//.test(root) || /^[a-zA-Z]:\//.test(t);
  const a = windows ? root.toLowerCase() : root;
  const b = windows ? t.toLowerCase() : t;

  if (b === a) return '';
  if (!b.startsWith(`${a}/`)) return null;
  return t.slice(root.length + 1);
}

function deny(reason) {
  return { allow: false, reason };
}

const ALLOW = { allow: true };

/**
 * Whether a shell command runs `git commit`. Looks at each simple command, skips
 * leading assignments and git's own options, and compares the subcommand exactly, so
 * `git log --grep=commit` and `git commit-tree` do not match. A commit hidden inside
 * `bash -c "..."` is not seen; the gates are a backstop and say so.
 */
function isCommitCommand(command) {
  for (const seg of String(command || '').split(/&&|\|\||[;|\n]/)) {
    const t = seg.replace(/^[\s(]+/, '').split(/\s+/);
    let i = 0;
    while (i < t.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(t[i])) i++;
    if (t[i] !== 'git') continue;
    i++;
    while (i < t.length && t[i].startsWith('-')) {
      i += ['-C', '-c', '--git-dir', '--work-tree', '--namespace'].includes(t[i]) ? 2 : 1;
    }
    if (t[i] === 'commit') return true;
  }
  return false;
}

const findingText = (f) => `[${f.id}] ${f.expert}: ${f.file}${f.line ? `:${f.line}` : ''} ${f.what}`;

/**
 * G6 -- no commit until the domain experts have been re-checked and have reviewed
 * these exact changes.
 *
 * `ev` is gathered by experts.js commitEvidence: the fingerprint of the uncommitted
 * changes, the last re-check, and which experts have a review record at which
 * fingerprint. A change after the review makes the fingerprints differ, so the gate
 * fires again. The final set may not drop an expert the plan named: the re-check can
 * only add, and this is where that is held to account rather than trusted.
 */
// A fingerprint that moved with no code edit is usually a file the tests or the app rewrite (4.2.1).
const VOLATILE_HINT = 'If you have not changed code since, a file your tests or app rewrite is moving it: list that file in the plan\'s `volatile_paths` (verify.js names the files a run rewrote).';

function expertsGate(ev) {
  if (!ev || ev.skip) return ALLOW;
  const how = 'Run /ultimate-workflow:experts, which re-asks which domain experts apply (it can only add) and runs them, then commit again.';

  if (!ev.recheck) {
    return deny(`Gate G6: the domain experts have not been re-checked against these changes. ${how}`);
  }
  if (ev.recheck.hash !== ev.hash) {
    return deny(`Gate G6: the domain experts have not been re-checked against these changes. ${how} ${VOLATILE_HINT}`);
  }
  const final = ev.recheck.final || [];
  const dropped = (ev.planExperts || []).filter((n) => !final.includes(n));
  if (dropped.length > 0) {
    const who = ev.cards && ev.cards.length > 0 ? `card ${ev.cards.join(', ')} names` : 'the plan named';
    return deny(`Gate G6: the re-check dropped ${dropped.join(', ')}, which ${who}. Experts can be added, never removed. ${how}`);
  }
  const missing = final.filter((n) => (ev.records || {})[n] !== ev.hash);
  if (missing.length > 0) {
    return deny(`Gate G6: no review from ${missing.join(', ')} covers these changes. ${how}`);
  }

  // A blocking finding (rule 30) is repaired before the commit, or the user says to leave it open.
  // The agent that wrote the code cannot dismiss one: the message says so, and who can.
  const open = ev.open || [];
  if (open.length > 0) {
    const shown = open.slice(0, 5).map((f) => `  - ${findingText(f)}`);
    const more = open.length > shown.length ? `\n  ...and ${open.length - shown.length} more (${EXPERTS_CLI} findings lists them all)` : '';
    return deny(
      `Gate G6: ${open.length} blocking finding${open.length === 1 ? ' is' : 's are'} still open:\n${shown.join('\n')}${more}\n${rowOf(30).agent} To repair one, change the code and run /ultimate-workflow:experts again: no question is needed. To leave one open, tell the user what it is and ask; only if the user says to, dismiss it with: ${EXPERTS_CLI} resolve --id <id> --reason "<the user's words>". Do not dismiss one on your own authority.`
    );
  }
  return ALLOW;
}

/**
 * The one commit decision (PLAN-simplify, card commit-check). The hook, the run's `card-commit`, the
 * status report and `experts.js check` all ask this and nothing else. `ev` is gathered by experts.js
 * commitEvidence. It lists everything missing, not just the first thing, each with one fix command,
 * in the order confirmation, tests, experts, memory.
 *
 * A commit is work by hand unless the evidence says `run` (card-commit): the level of a row of lib/holds.js then says
 * whether the item refuses or only warns (rules 28 and 31). Every warning is in `warnings`.
 *
 * Returns { allow, reason, warnings?, missing: [{ kind, text, fix }] } for a refusal. An allow carries no
 * `reason` and no `missing` (the 4.8.0 shape, pinned by gates.test.js); it carries `outcome` only when
 * the commit was not checked:
 *   outcome 'exempt'          -- nothing to check, with `why` (documentation only, nothing to commit, ...);
 *   outcome 'deferred'        -- the run's card commit: confirmation, tests and memory passed and the experts part is left to
 *                                the run's one review (evidence flag `expertsDeferred`, set only by card-commit);
 *   outcome 'could-not-check' -- the working tree could not be inspected, with `why`. By hand this lets
 *                                the commit through and says so; the unattended run parks the card.
 * `reason` is the item texts joined, so with one item it is exactly that item's wording. `notices` lists
 * plan settings changed since the confirmation (shown, never a refusal).
 *
 *   confirmation: plan and tests confirmed, and nothing changed since that only the user may change (feature work).
 *   tests:        a passing full run on exactly these changes (G7). By hand a warning.
 *   experts:      the domain experts reviewed exactly these changes, no open blocking finding (G6).
 *   memory:       never missing: each problem is a warning. Judged even for a documentation-only commit.
 *
 * `planOnly` (the commit-plan command): the commit holds the plan file alone, so the confirmation and the memory are
 * judged, and no test run and no review is asked.
 */
function commitGate(ev) {
  if (ev && ev.couldNotCheck) return { allow: true, outcome: 'could-not-check', why: ev.couldNotCheck };
  const { added = [], existing = [], error: memoryError } = (ev && ev.memory) || {};
  // A memory that cannot be read at all (a malformed index) lets the commit through, as in 4.8.0 (memory-gate.test.js
  // pins it); the check says it did not run, as a warning.
  const unread = memoryError ? [`the memory check did not run: the memory could not be read (${memoryError})`] : [];
  const rebuild = [...added, ...existing].some((p) => p.kind === 'index') ? [`rebuild the index with: ${EXPERTS_CLI} memory index (the experts check does it before its review)`] : [];
  const memoryWarned = [...[...added, ...existing].map((p) => p.text), ...rebuild, ...unread].map((text) => `${rowOf(31).user}: ${text}`);
  // A commit that is only documentation, or empty, is exempt from confirmation, tests and experts together.
  const exemptAll = Boolean(ev && ev.skip && (!ev.tests || ev.tests.skip));
  const byHand = !(ev && ev.run);
  const warned = [];
  const missing = [];
  const confirmation = exemptAll ? null : confirmationItem(ev);
  if (confirmation) missing.push(confirmation);
  const light = byHand && !exemptAll && ev && ev.confirmation && ev.confirmation.light;
  if (light) warned.push(`${rowOf(1).user}: ${light.asked ? '' : 'not asked. '}The plan says \`tier: light\`: the agent judged the work small`);
  const old = (byHand && ev && ev.tests && !ev.tests.skip && ev.tests.old) || [];
  if (old.length > 0) warned.push(`${rowOf(9).user}: ${old.join(', ')}`);
  const tests = testsItem(ev);
  const overridden = !exemptAll && ev && ev.tests && !ev.tests.skip && ev.tests.command ? coverageOf(ev.tests).overridden : '';
  if (overridden) warned.push(`Commit check, ${rowOf(28).user}: overridden: ${overridden} (the user's override of the full test run for these exact changes, verify.js --override)`);
  const ignored = !byHand && ev && ev.tests && !ev.tests.skip ? ev.tests.ignoredOverride : '';
  if (ignored) warned.push(`Commit check, ${rowOf(28).user}: ${OVERRIDE_IGNORED} (${ignored})`);
  if (tests) {
    if (rowOf(28)[byHand ? 'hand' : 'run'] === 'stop') missing.push(tests);
    else warned.push(`Commit check warning, ${rowOf(28).user}: ${tests.found}. This does not block a commit by hand. To check the changes: ${tests.fix}${/is old:/.test(tests.found) ? `. ${VOLATILE_HINT}` : ''}`);
  }
  for (const f of (byHand && ev && ev.others) || []) warned.push(`Review finding that does not block: ${findingText(f)} (confidence ${f.confidence}, severity ${f.severity})`);
  warned.push(...memoryWarned);
  const warnings = warned.length > 0 ? { warnings: warned } : {};
  // The unattended run reviews once, at its end: the card commit on the run branch leaves the experts part to that review.
  const deferExperts = Boolean(ev && ev.expertsDeferred && !exemptAll);
  if (deferExperts || (ev && ev.planOnly)) {
    // nothing: deferred is reported as the outcome below, and a commit of the plan alone has nothing for the experts
  } else if (ev && ev.expertsError && !ev.skip) missing.push({ kind: 'experts', text: `Gate G6: ${ev.expertsError}. Run /ultimate-workflow:experts, then commit again.`, fix: '/ultimate-workflow:experts' });
  else {
    const verdict = expertsGate(ev);
    if (!verdict.allow) missing.push({ kind: 'experts', text: verdict.reason, fix: '/ultimate-workflow:experts' });
  }
  const changed = (ev && ev.confirmation && ev.confirmation.settingsChanged) || [];
  const planChanged = Boolean(ev && ev.confirmation && ev.confirmation.changedSince);
  const cardNotes = (ev && ev.confirmation && ev.confirmation.cards) || {};
  const cardLines = [...((cardNotes.added || []).length > 0 ? [`cards added after the confirmation: ${cardNotes.added.join(', ')}`] : []), ...((cardNotes.changed || []).length > 0 ? [`cards whose experts or paths changed: ${cardNotes.changed.join(', ')}`] : [])];
  const parts = (ev && ev.confirmation && ev.confirmation.parts) || [];
  const noticeList = [...(planChanged ? [`the plan changed after it was confirmed, and no new confirmation is needed${parts.length > 0 ? ` (${parts.join(', ')})` : ''}`] : []),...cardLines, ...(changed.length > 0 ? [`${changed.join(', ')} changed since the plan was confirmed`] : [])];
  const notices = noticeList.length > 0 ? { notices: noticeList } : {};
  if (missing.length > 0) return { allow: false, reason: missing.map((m) => m.text).join('\n'), missing, ...notices, ...warnings };
  if (exemptAll) return { allow: true, outcome: 'exempt', why: ev.skip, ...notices, ...warnings };
  if (deferExperts) return { allow: true, outcome: 'deferred', why: `experts: deferred to the run's review${ev.tests && ev.tests.fullAtEnd && !ev.tests.skip ? '; full suite: one run after all the cards' : ''}`, ...notices, ...warnings };
  return { allow: true, ...notices, ...warnings };
}

/** What a decision is recorded as (the stamp, status, card-commit): its outcome, why, and the kinds missing. */
function checkRecord(verdict) {
  return {
    outcome: verdict.outcome || (verdict.allow ? 'checked' : 'refused'),
    ...(verdict.why ? { why: verdict.why } : {}),
    missing: (verdict.missing || []).map((m) => m.kind),
    ...(verdict.notices ? { notices: verdict.notices } : {}),
  };
}

/** Where a user confirms: the same command for both flags, named per flag. */
const confirmFix = (flag) => `${EXPERTS_CLI} present --confirm ${flag}`;

/** The confirmation part of commitGate: what experts.js checkConfirmed said of the plan (rules 1 and 8). */
function confirmationItem(ev) {
  const c = ev && ev.confirmation;
  if (!c) return null;
  if (c.error) return { kind: 'confirmation', text: `Confirmation: ${c.error}, so it cannot be shown to be confirmed. Fix: ${confirmFix('tests_confirmed')}`, fix: confirmFix('tests_confirmed') };
  if (c.ok) return null;
  // Only the confirmation of the plan records what is the user's: the goals, the needs, the commands, the questions.
  const fix = confirmFix(['plan', 'unchanged', 'setup', 'question'].includes(c.missing) ? 'plan_confirmed' : 'tests_confirmed');
  return { kind: 'confirmation', text: `Confirmation: ${c.reason}. Once the user agrees: ${fix}`, fix };
}

/** The one coverage answer (lib/coverage.js) for the tests evidence: what experts.js gathered, or asked here from its parts. */
function coverageOf(t) {
  if (t.coverage) return t.coverage;
  return fullRunCovers({ record: t.record, problem: t.problem, hash: t.hash, head: t.head, testCommand: t.command, checkCommand: t.check, override: t.override });
}

/**
 * The full-suite part of commitGate (G7): feature work with a test_command, unless the evidence says to skip.
 * `text` is the refusal of a run commit, `found` the same thing as the warning by hand says it.
 */
function testsItem(ev) {
  const t = ev && ev.tests;
  if (!t || t.skip) return null;
  const run = t.script ? `\`${t.script} --full\`` : `\`${t.command}\``;
  const fix = t.script ? `${t.script} --full` : t.command;
  if (t.unreadable) return { kind: 'tests', text: `Gate G7: ${t.unreadable}, so the test command is unknown. Fix the plan, then run ${run}.`, found: `${t.unreadable}, so the test command is unknown`, fix: 'fix the plan, then run the full suite' };
  if (t.noCommand) return { kind: 'tests', text: "Gate G7: the plan has no test_command, so no full test run can cover these changes. Fix: set test_command in the plan's front matter, then run the full suite with the verify script, then commit again.", found: 'the plan has no test_command, so no full test run can cover these changes', fix: "set test_command in the plan's front matter, then run the full suite" };
  if (!t.command) return null;
  const c = coverageOf(t);
  if (c.covers) return null;
  // A card of the unattended run (5.2.0): a passing run of the related tests on exactly these changes is enough here,
  // because the run makes one full run after all the cards. A run that chose the full suite wrote the full record above.
  if (t.fullAtEnd) {
    const rel = t.related;
    if (rel && rel.mode === 'related' && rel.passed === true && typeof rel.fingerprint === 'string' && rel.fingerprint === t.hash) return null;
    const once = t.script ? `\`${t.script}\`` : `\`${t.command}\``;
    return { kind: 'tests', text: `Gate G7: no passing test run covers these changes (the related tests did not run after the last change, or they failed). Run ${once} once, then commit again. ${VOLATILE_HINT}`, fix: t.script || t.command };
  }
  const r = t.record;
  const found = !r && !t.problem && t.related ? 'only the related tests ran: no full test run is on record' : c.reason;
  if (/is old:/.test(c.reason)) return { kind: 'tests', text: `Gate G7: the changes have changed since the last passing full test suite run. Run ${run} once, then commit again. ${VOLATILE_HINT}`, found, fix };
  return { kind: 'tests', text: `Gate G7: no passing full test suite run covers these changes (${found}). Run ${run} once, then commit again.`, found, fix };
}

/**
 * The session brief (5.1.0): the one text the hooks give the model about the workflow, sent one time at
 * session start. The model reads every request and understands it; a hook sees only files. So the model
 * decides the type of the work, and nothing is added to a prompt or to the end of a turn. Until 5.0.1 each
 * prompt got a stage line and reminders whenever a plan file was open, also in a session that had no
 * relation to that plan. Open plans are named, by file name, so the model can tell when a request is about one.
 */
const BRIEF = [
  '[ultimate-workflow] Decide the type of each new request before you work on it.',
  '- Small fix (a typo, one clear bug, a small change in a few files): do it. Do not speak about a plan.',
  '- Feature, or a change of requirements: before you read code or build anything, ask the user one time if they want a plan. On yes, run /ultimate-workflow:feature with the request. On no, do the work and do not ask again for that request.',
  '- New project: offer /ultimate-workflow:feature with the PRD or the idea.',
  '- Bug report (a symptom): Diagnose first. Find where and why before you fix.',
];
const MAX_PLANS_NAMED = 5;

function sessionBrief(state) {
  const lines = [...BRIEF];
  const s = state || {};
  if (s.stage === 'bootstrap') lines.push('A PRD is open in this project (PRD.md). Speak about it only when the request is about it.');
  const files = s.stage === 'feature' ? (s.file ? [s.file] : s.several || []) : [];
  if (files.length > 0) {
    const names = files.map((f) => segments(f).pop());
    const shown = names.slice(0, MAX_PLANS_NAMED).join(', ');
    const more = names.length > MAX_PLANS_NAMED ? ` and ${names.length - MAX_PLANS_NAMED} more` : '';
    lines.push(`Open plan${names.length === 1 ? '' : 's'} in this project: ${shown}${more}. Speak about ${names.length === 1 ? 'it' : 'one'} only when the request is about it.`);
  }
  return lines.join('\n');
}

/**
 * The reminders (PLAN-simplify, card reminders): short lines that say what is not done yet. They replace the
 * edit and turn-end blocks, so they only ever remind: nothing here refuses, and nothing is written. The one
 * place that refuses is the commit check (commitGate). Computed from the plan, the PRD and one fact the
 * caller gathers, \`codeChanged\` (the changes differ from the last passing full run), so no flag has to be
 * kept in the plan. Since 5.1.0 no hook sends them: status.js prints them on request.
 *
 * input: { codeChanged, script } -- script names the verify runner in the fix command.
 */
function reminders(state, input = {}) {
  const out = [];
  if (!state || state.stage === 'none') return out;
  const data = state.data || {};
  if (state.stage === 'bootstrap') {
    if (data.prd_confirmed !== true) out.push('The PRD is not confirmed yet (prd_confirmed in PRD.md): confirm it with the user before writing source.');
    else if (data.design_confirmed !== true) out.push('The system design is not confirmed yet (design_confirmed in PRD.md): confirm it with the user before scaffolding.');
    return out;
  }
  if (!state.file) {
    if (state.several && state.several.length > 1) out.push(`Several plans are open and none is chosen, so commits are not checked: pick one with ${EXPERTS_CLI} use --plan <file>.`);
    return out;
  }
  // Rule 1: a light plan waits for no confirmation of the plan.
  if (data.plan_confirmed !== true && data.tier !== 'light') out.push(`The plan is not confirmed yet. When the user agrees: ${confirmFix('plan_confirmed')}`);
  if (data.tests_confirmed !== true) out.push(`The test plan is not confirmed yet. When the user agrees: ${confirmFix('tests_confirmed')}`);
  if (input.codeChanged && data.test_command) out.push(`Code changed since the last full test run: run ${input.script ? `\`${input.script} --full\`` : `\`${data.test_command}\``} before committing.`);
  return out;
}

module.exports = {
  EXPERTS_CLI,
  toProjectPath,
  isDocPath,
  isDiagramPath,
  isRunPath,
  isTestPath,
  isCommitCommand,
  commitGate,
  checkRecord,
  reminders,
  sessionBrief,
};
