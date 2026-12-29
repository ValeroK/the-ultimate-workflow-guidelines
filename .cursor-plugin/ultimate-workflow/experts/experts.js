#!/usr/bin/env node
'use strict';

// Everything the workflow needs to know about domain experts, in code.
//
// Workflow scripts have no filesystem or shell, so the facts they depend on arrive
// as arguments and the facts they produce are recorded from their return values.
// This file is the one place that touches both sides:
//
//   - discovery: an expert exists when `agents/uw-expert-<name>.md` exists. There is no
//     registry to edit. The file's `description` is the line a model reads when it
//     decides whether the expert applies, and its `stages` say where it takes part.
//   - which experts review a change: chosen in code from the changed files (`review-when`).
//   - evidence: what ran, at which stage, against which state of the working tree.
//   - the commit evidence the G6 gate checks.
//
// Standard library only, so the install stays one command with no dependencies.
//
// Subcommands (see `main` and `parseArgs` for the flags of each): list, brief, skills, prepare,
// check, record, present, code-confirm, tests-check, setup, card-add, scope, plan-state, resume-target, use, findings,
// resolve, attribution, fingerprint, script, and the groups forwarded to their own module: usage, ledger, links,
// memory and the autopilot steps (autopilot.js COMMANDS).
//
// Exit code 2 means the input was unusable, with the reason on stderr. `check` exits 1
// when a commit would be blocked.

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const gates = require('../hooks/lib/gates.js');
const stateLib = require('../hooks/lib/state.js');
const { setFrontLine } = stateLib;
const runRules = require('../lib/run-rules.js');
const confirmLib = require('../lib/confirm.js');
const { rowOf } = require('../lib/holds.js');
const { fullRunCovers, OVERRIDE_FILE } = require('../lib/coverage.js');
const { blocking } = require('../lib/blocking.js');
const { noWorkParent } = require('../lib/git-fs.js');
const { globToRegExp } = require('./cards.js');
const { basisKind, basisSkill, readJsonFile, measure, isPasteEra } = require('./ledger.js');

const PLUGIN_ROOT = path.join(__dirname, '..');
const STAGES = ['plan', 'tests', 'review'];
// `build` is declarable but is not a lane stage: no expert is consulted as an agent while code is
// written, and nothing is recorded or gated for it. Its reference is a short brief that the build
// command passes to the implementer. STAGES stays the lane stages so record and the lanes never see it.
const BUILD = 'build';
const DECLARABLE = [...STAGES, BUILD];
const BRIEF_BYTES = 4096;
// The tests stage takes only the experts marked `always: [tests]` (the quality expert): every test plan is about
// tests, and no other expert's cases caught anything there.
const ALWAYS_STAGES = ['tests'];
const EVIDENCE = path.join('.ultimate-workflow', 'experts');
const AGENT_FILE = /^uw-expert-([a-z][a-z0-9-]*)\.md$/;

// ---- discovery ----

function inlineList(value) {
  return [...new Set(String(value).replace(/^\[/, '').replace(/\]$/, '').split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean))];
}

// A file that is present but malformed is reported in `problems` and left out of
// `experts`: an expert nobody can describe cannot be selected, and silently guessing
// its description or stages would put an unvetted default into a model's prompt.
// The front-matter `description` is the short line the host lists in every session; the optional `applies` holds the
// "Applies when / Not for" text, and selection prompts get both joined.
function list(pluginRoot = PLUGIN_ROOT) {
  const dir = path.join(pluginRoot, 'agents');
  const experts = [];
  const problems = [];
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => AGENT_FILE.test(f)).sort();
  } catch {
    return { experts, problems: [`cannot read ${dir}`] };
  }
  for (const f of files) {
    const name = AGENT_FILE.exec(f)[1];
    const fm = stateLib.parseFrontMatter(fs.readFileSync(path.join(dir, f), 'utf8'), { raw: true }).data;
    const stages = fm.stages === undefined ? ['review'] : inlineList(fm.stages);
    const always = fm.always === undefined ? [] : inlineList(fm.always);
    const reviewWhen = fm['review-when'] === undefined ? null : parseSelector(String(fm['review-when']));
    if (fm.name !== `uw-expert-${name}`) problems.push(`${f}: frontmatter name is "${fm.name || ''}", expected "uw-expert-${name}"`);
    else if (!fm.description) problems.push(`${f}: no description, so a model cannot tell when it applies`);
    else if (stages.length === 0 || stages.some((s) => !DECLARABLE.includes(s))) problems.push(`${f}: stages must be a list drawn from ${DECLARABLE.join(', ')}`);
    else if (always.some((s) => !ALWAYS_STAGES.includes(s) || !stages.includes(s))) problems.push(`${f}: always may name only ${ALWAYS_STAGES.join(', ')}, and only a stage the expert declares`);
    else if (stages.includes('review') !== Boolean(reviewWhen)) problems.push(`${f}: review-when is required with the review stage, and only with it`);
    else if (reviewWhen && reviewWhen.error) problems.push(`${f}: review-when: ${reviewWhen.error}`);
    // `review-when: <selector>` (the syntax of skills.md): the expert reviews every change whose files or added lines match.
    else experts.push({ name, agent: fm.name, description: fm.applies ? `${fm.description} ${fm.applies}` : fm.description, stages, ...(always.length > 0 ? { always } : {}), ...(reviewWhen ? { reviewWhen: String(fm['review-when']) } : {}) });
  }
  return { experts, problems };
}

/**
 * The standing brief of every expert that declares the build stage: the text of its build.md,
 * loaded on every build whether or not the expert was selected at plan time, except a brief with
 * no `always` skill, which joins only when the plan selects one of its skills (`skipped` names the
 * rest). A missing, empty or
 * oversized brief is reported and left out; a brief that costs tokens on every build is capped.
 *
 * With `planText`, each brief also carries the skills its build.md selects for the paths and text
 * of that plan. A plan that names no file selects only the `always` skills, and `note` says so.
 */
// One card of a plan split into cards: the lines under the first heading whose text contains
// `heading` (case-insensitive), up to the next heading of the same or a higher level. Used so a
// card's build loads the briefs and skills its own section calls for, not the whole plan's.
function planSection(planText, heading) {
  const lines = planText.split(/\r?\n/);
  const want = heading.trim().toLowerCase();
  const at = lines.findIndex((l) => /^#{1,6}\s/.test(l) && l.toLowerCase().includes(want));
  if (at === -1) return null;
  const level = /^(#+)/.exec(lines[at])[1].length;
  let end = lines.length;
  for (let i = at + 1; i < lines.length; i++) {
    const m = /^(#{1,6})\s/.exec(lines[i]);
    if (m && m[1].length <= level) {
      end = i;
      break;
    }
  }
  return lines.slice(at, end).join('\n');
}

function briefs(pluginRoot = PLUGIN_ROOT, { planText = null } = {}) {
  // An expert with a tests section writes for the test writer; the others write for the code writer.
  const roleOf = (name) => (skillsAt(pluginRoot, name, 'tests').skills.length > 0 ? 'tests' : 'code');
  const change = planText === null ? null : { files: planPaths(planText), text: String(planText) };
  const found = list(pluginRoot);
  const out = [];
  const problems = [...found.problems];
  const skipped = [];
  for (const e of found.experts.filter((x) => x.stages.includes(BUILD))) {
    const file = path.join(pluginRoot, 'experts', e.name, 'references', 'build.md');
    let text = '';
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      problems.push(`${e.name}: declares the build stage but experts/${e.name}/references/build.md cannot be read`);
      continue;
    }
    // A brief whose build skills include no `always` one is for some changes only (the DevOps brief
    // is for infrastructure, pipelines and containers): it joins a build only when the plan selects
    // one of its skills, and never when there is no plan to select from.
    const conditional = !skillsAt(pluginRoot, e.name, BUILD).skills.some((s) => s.selector.kind === 'always');
    text = text.trim();
    if (text === '') problems.push(`${e.name}: build.md is empty`);
    else if (Buffer.byteLength(text) > BRIEF_BYTES) problems.push(`${e.name}: build.md is ${Buffer.byteLength(text)} bytes; a brief loaded on every build is capped at ${BRIEF_BYTES}`);
    else if (change === null) {
      if (conditional) skipped.push(e.name);
      else out.push({ name: e.name, text, role: roleOf(e.name) });
    } else {
      const sel = selectSkills(pluginRoot, e.name, BUILD, change);
      problems.push(...sel.problems);
      if (conditional && sel.skills.length === 0) {
        skipped.push(e.name);
        continue;
      }
      out.push({ name: e.name, text, role: roleOf(e.name), skills: sel.skills });
    }
  }
  const note = change === null ? 'no plan given, so no skills were selected' : change.files.length === 0 ? 'the plan names no file, so only skills marked always were selected' : '';
  return { briefs: out, problems, planPaths: change ? change.files : [], note, skipped };
}

// ---- skills, chosen in code ----
//
// A model told to "read the skill whose cue matches" did not read it, so the choice is made here, where
// the files are, and the workflow pastes the text into the prompt.
// Each expert lists its skills in `experts/<name>/skills.md`, read here and never by a model: one
// `## <stage>` section per stage, one skill per line, each with a selector in parentheses:
//
//   - go-craft (files: *.go, go.mod)
//   - failure-handling (added: catch|except)
//   - surgical-change (always)
//
// At plan a line is the name alone: a model chooses by the skill's own `description`.
//
// `files` globs match the base name of a changed path (review) or a path the plan names (build).
// `added` is a case-sensitive regular expression over the diff's added lines (review) or the
// plan's text (build). The order of the list is the order of priority when the cap is reached.

const SKILL_STAGES = ['review', 'build', 'tests'];
// No cap on how many skills an expert gets: it gets every skill whose selector matches the change, because
// a cap left out skills a change needed. The selectors keep a skill out of a change it does not fit. Each
// skill file is held to 16 KB, and the build brief to BRIEF_BYTES.
const SKILLS_FILE_LINE = /^\s*-\s*([a-z][a-z0-9-]*)(?:\s+\((.*)\))?\s*$/;

/** One selector, or `{ error }`. */
function parseSelector(text) {
  const t = text.trim();
  if (t === 'always') return { kind: 'always' };
  // Several selectors joined by "; " match when any one of them does: `files: *.tf; added: AWS::`.
  const parts = t.split(/;\s*(?=(?:files|added):)/);
  if (parts.length > 1) {
    const any = parts.map(parseSelector);
    const bad = any.find((p) => p.error);
    return bad || { kind: 'any', any };
  }
  const m = /^(files|added):\s*(.+)$/.exec(t);
  if (!m) return { error: `"${t}" is not a selector (expected "always", "files: <globs>" or "added: <regex>")` };
  if (m[1] === 'files') {
    const globs = m[2].split(',').map((s) => s.trim()).filter(Boolean);
    const bare = globs.map((g) => g.replace(/^!/, ''));
    if (globs.every((g) => g.startsWith('!')) || bare.some((g) => g === '' || g.startsWith('/'))) return { error: `"${t}": files takes globs such as *.go or .github/workflows/*.yml, relative to the repository root` };
    // A glob with a directory in it matches the whole path; one without matches the base name. `!<glob>` leaves a file out.
    const res = globs.map((g, i) => ({ re: globToRegExp(bare[i]), full: bare[i].includes('/'), not: g.startsWith('!') }));
    return { kind: 'files', globs, res };
  }
  try {
    return { kind: 'added', re: new RegExp(m[2]) };
  } catch (err) {
    return { error: `"${t}": ${err.message}` };
  }
}

/**
 * An expert's skills file: for each stage, the skills it lists in order, with their selectors.
 * Plan lines carry no selector; every other stage's lines must. Problems are returned, not thrown.
 */
function parseSkillsFile(text) {
  const stages = {};
  const problems = [];
  let stage = null;
  for (const line of String(text).split(/\r?\n/)) {
    const h = /^##\s+([a-z]+)\s*$/.exec(line);
    if (h) {
      stage = h[1];
      if (![...SKILL_STAGES, 'plan'].includes(stage)) problems.push(`"## ${stage}" is not a stage that takes skills`);
      stages[stage] = stages[stage] || [];
      continue;
    }
    if (!/^\s*-\s/.test(line) || stage === null) continue;
    const m = SKILLS_FILE_LINE.exec(line);
    if (!m) {
      problems.push(`${stage}: "${line.trim()}" is not "- <skill> (<selector>)"`);
      continue;
    }
    if (stage === 'plan') {
      if (m[2] !== undefined) problems.push(`plan: ${m[1]} has a selector; at plan a model chooses by the skill's description`);
      stages.plan.push({ name: m[1] });
      continue;
    }
    if (m[2] === undefined) {
      problems.push(`${stage}: ${m[1]} has no "(selector)"`);
      continue;
    }
    const sel = parseSelector(m[2]);
    if (sel.error) problems.push(`${stage}: ${m[1]}: ${sel.error}`);
    else stages[stage].push({ name: m[1], selector: sel });
  }
  return { stages, problems };
}

/** An expert's skills for one stage, read from its skills file. No file, or no section, is no skills. */
function skillsAt(pluginRoot, expert, stage) {
  let text = '';
  try {
    text = fs.readFileSync(path.join(pluginRoot, 'experts', expert, 'skills.md'), 'utf8');
  } catch {
    return { skills: [], problems: [] };
  }
  const parsed = parseSkillsFile(text);
  return { skills: parsed.stages[stage] || [], problems: parsed.problems.map((p) => `${expert}/skills.md: ${p}`) };
}

/** The absolute path of a skill file, with forward slashes, as a prompt names it for the expert to Read. */
const skillPath = (pluginRoot, name) => path.resolve(pluginRoot, 'experts', 'skills', name, 'skill.md').replace(/\\/g, '/');

/**
 * A skill's frontmatter fields and its body. The `description` is the cue, the plan-stage headline and
 * the when-line of a pointer; the body is what the expert reads and what checkBasis quotes against.
 */
function readSkill(pluginRoot, name) {
  const raw = fs.readFileSync(path.join(pluginRoot, 'experts', 'skills', name, 'skill.md'), 'utf8');
  const fm = stateLib.parseFrontMatter(raw, { raw: true });
  return { meta: fm.data, text: fm.body.trim() };
}

/** Changed paths and added lines, read from a unified diff. Works for any range, not only the working tree. */
function parseDiff(diff) {
  const files = new Set();
  const added = [];
  // Keywords count only in code: a document that mentions tenants or embeddings must not load those skills.
  // Documentation files are still listed, so a file selector can match them.
  let inDoc = false;
  for (const line of String(diff).split(/\r?\n/)) {
    const g = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
    if (g) {
      files.add(g[2]);
      inDoc = gates.isDocPath(g[2]);
    } else if (line.startsWith('+++ b/')) files.add(line.slice(6));
    else if (line.startsWith('+') && !line.startsWith('+++') && !inDoc) added.push(line.slice(1));
  }
  return { files: [...files], text: added.join('\n') };
}

/**
 * Paths a plan names: anything in backticks that looks like a file, and bare words that hold a
 * slash and end in an extension. Prose such as "Node.js" outside backticks is not a path.
 */
function planPaths(text) {
  const out = new Set();
  const looksLikeFile = (s) => /^[\w.\/-]*[\w-]\.[A-Za-z][A-Za-z0-9]{0,9}$/.test(s) || /^[\w.-]+$/.test(s) && /^(go\.mod|Cargo\.toml|pom\.xml|Gemfile|Dockerfile)$/.test(s);
  for (const m of String(text).matchAll(/`([^`\s]+)`/g)) if (looksLikeFile(m[1])) out.add(m[1]);
  for (const m of String(text).matchAll(/(?:^|\s)([\w.-]+(?:\/[\w.-]+)+\.[A-Za-z][A-Za-z0-9]{0,9})(?=$|[\s,.;:)])/gm)) out.add(m[1]);
  return [...out];
}

function matches(selector, { files, text }) {
  if (selector.kind === 'always') return true;
  if (selector.kind === 'any') return selector.any.some((s) => matches(s, { files, text }));
  if (selector.kind === 'added') return selector.re.test(text);
  return files.some((f) => {
    const p = f.replace(/\\/g, '/').replace(/^\.\//, '');
    const hit = ({ re, full }) => re.test(full ? p : path.posix.basename(p));
    return selector.res.some((r) => !r.not && hit(r)) && !selector.res.some((r) => r.not && hit(r));
  });
}

/**
 * The experts that review a change: each expert whose `review-when` matches its changed files or added lines. The
 * review and the commit check (G6) both ask this, so they always name the same set.
 */
function reviewExperts(available, change) {
  return available.filter((e) => e.stages.includes('review') && e.reviewWhen && matches(parseSelector(e.reviewWhen), change)).map((e) => e.name);
}

/**
 * The skills one expert gets at one stage, for one change: those its stage reference lists whose
 * selector matches, in list order, each as { name, path, when }: where to read it and its own description.
 * The text is not returned; the expert reads the file.
 */
function selectSkills(pluginRoot, expert, stage, change) {
  const out = { skills: [], problems: [] };
  const listed = skillsAt(pluginRoot, expert, stage);
  out.problems.push(...listed.problems);
  for (const s of listed.skills.filter((x) => matches(x.selector, change))) {
    try {
      out.skills.push({ name: s.name, path: skillPath(pluginRoot, s.name), when: readSkill(pluginRoot, s.name).meta.description });
    } catch {
      out.problems.push(`${expert}/skills.md names ${s.name}, which cannot be read`);
    }
  }
  return out;
}

/**
 * The skills a model may choose from at the plan stage, where no code can see the draft: for each
 * expert that plans, every skill its skills file lists at plan, with the skill's own description
 * as the headline and the path the expert reads for the ones chosen. Code still decides
 * what can be chosen.
 */
function planSkills(pluginRoot = PLUGIN_ROOT) {
  const out = {};
  const problems = [];
  for (const e of list(pluginRoot).experts.filter((x) => x.stages.includes('plan'))) {
    const listed = skillsAt(pluginRoot, e.name, 'plan');
    problems.push(...listed.problems);
    const offered = [];
    for (const { name } of listed.skills) {
      if (offered.some((x) => x.name === name)) continue;
      try {
        const sk = readSkill(pluginRoot, name);
        offered.push({ name, headline: sk.meta.description || name, path: skillPath(pluginRoot, name) });
      } catch {
        problems.push(`${e.name}/skills.md names ${name}, which cannot be read`);
      }
    }
    if (offered.length > 0) out[e.name] = offered;
  }
  return { skills: out, problems };
}

/**
 * The skills each expert that joins the tests stage gets for a plan, chosen in code from the
 * plan's file names and text, as at build. Keyed by expert; experts with nothing selected are left out.
 */
function testsSkills(pluginRoot, planText) {
  const change = { files: planPaths(planText), text: String(planText) };
  const out = {};
  const problems = [];
  for (const e of list(pluginRoot).experts.filter((x) => (x.always || []).includes('tests'))) {
    const sel = selectSkills(pluginRoot, e.name, 'tests', change);
    problems.push(...sel.problems);
    if (sel.skills.length > 0) out[e.name] = { skills: sel.skills };
  }
  return { skills: out, problems };
}


// ---- a document out of a workflow result ----

/** The five entities some installs return in markdown; `&amp;` goes last so `&amp;lt;` stays `&lt;`. */
function decodeEntities(text) {
  return text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
}

/**
 * Whether a text came back HTML-escaped as a whole: it holds an entity, and no raw `<`, `>` or
 * bare `&` anywhere (an escaped text has none, a plain one that merely mentions `&amp;` or
 * contains a `Map<string>` does). Decoding anything else would corrupt a plan about HTML.
 */
function looksEscaped(text) {
  return /&(?:amp|lt|gt|quot|#39);/.test(text) && !/[<>]/.test(text) && !/&(?!amp;|lt;|gt;|quot;|#39;)/.test(text);
}

/**
 * The plan as the user confirmed it, hashed: everything but the front matter (the gates' own state),
 * the run's state lines on the cards (status, committed, parked, carried, decision), the cards the
 * run adds itself (findings, fixup) and the `## Run status` block. A change to anything else after
 * the test plan was confirmed is a plan the user has not seen.
 */
const RUN_FIELD = /^[ \t]+(status|committed|parked|carried|decision|accepted):/i;
function confirmedLines(text) {
  const fm = stateLib.splitFrontMatter(text);
  const body = (fm ? fm.after : String(text)).replace(/^﻿/, '');
  const lines = body.split(/\r?\n/);
  const kept = [];
  let section = '';
  // The one Cards-section finder (experts/cards.js): the first heading named Cards, to the next heading.
  const cardsAt = require('./cards.js').cardsRange(lines);
  let dropCard = false;
  let inRunStatus = false;
  // The `## Known failures` section a baseline accept writes after the confirmation is left out (to the next heading of level 1 or 2).
  let inKnown = false;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const h = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l);
    if (h) {
      section = h[2].toLowerCase();
      inRunStatus = h[1].length <= 2 && section === 'run status';
      if (h[1].length <= 2) inKnown = section === 'known failures' || /^known failures in [a-z0-9][a-z0-9._-]*$/.test(section);
      if (inKnown) continue;
      dropCard = false;
      if (inRunStatus) continue;
    }
    if (inRunStatus || inKnown) continue;
    if (cardsAt && i >= cardsAt.start && i < cardsAt.end) {
      const item = /^[-*]\s+([A-Za-z0-9][A-Za-z0-9._-]*):/.exec(l);
      if (item) dropCard = runRules.RUN_ADDED.test(item[1]);
      else if (l.trim() !== '' && !/^[ \t]/.test(l)) dropCard = false;
      if (dropCard) continue;
      if (RUN_FIELD.test(l)) continue;
    }
    kept.push(l.replace(/\s+$/, ''));
  }
  return kept;
}

function confirmHash(text) {
  // Blank lines are not content: a card the run adds or removes moves them around.
  const norm = confirmedLines(text).filter((l) => l.trim() !== '').join('\n');
  return crypto.createHash('sha256').update(norm).digest('hex').slice(0, 16);
}

/**
 * The plan settings the commit check reads and the confirmed hash leaves out (front matter). Changing one
 * after the confirmation does not refuse a commit; the check names it, so a weakened check is visible.
 */
const SETTING_KEYS = ['test_command', 'volatile_paths', 'known_failures', 'full_suite_paths'];
const PER_REPO_KEY = /^(setup|check_command|test_command|test_related_command|volatile_paths|known_failures|full_suite_paths)@[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const sha8 = confirmLib.hash;

/** The plan's `confirmed_settings` as an object, or null (missing, not JSON, or not an object). */
function confirmedSettings(text) {
  try {
    const was = JSON.parse(String(stateLib.parseFrontMatter(text).data.confirmed_settings || ''));
    return was && typeof was === 'object' ? was : null;
  } catch {
    return null;
  }
}

/** The settings as they stand now, in the form `confirmed_settings:` records them. */
function settingsNow(text) {
  const data = stateLib.parseFrontMatter(text).data || {};
  const out = {};
  for (const k of SETTING_KEYS) out[k] = sha8(data[k]);
  // The setup command, the check command and the commands of each other repository are recorded only when the plan has them.
  if (String(data.setup || '').trim()) out.setup = sha8(data.setup);
  if (String(data.check_command || '').trim()) out.check_command = sha8(data.check_command);
  const perRepo = {};
  for (const k of Object.keys(data)) if (PER_REPO_KEY.test(k)) perRepo[k] = sha8(data[k]);
  if (Object.keys(perRepo).length > 0) out.perRepo = perRepo;
  return out;
}

/** Which recorded settings differ from now. A plan with no record (confirmed before this) names none. */
function settingsChanged(text) {
  const was = confirmedSettings(text);
  if (!was) return [];
  const now = settingsNow(text);
  const changed = SETTING_KEYS.filter((k) => k in was && was[k] !== now[k]);
  if (was.setup !== now.setup) changed.push('setup');
  if (was.check_command !== now.check_command) changed.push('check_command');
  // A command of another repository added, removed or changed after the confirmation. A plan confirmed with one
  // repository records none, so a command added later is named as well.
  const wasRepo = was.perRepo && typeof was.perRepo === 'object' ? was.perRepo : {};
  const nowRepo = now.perRepo || {};
  for (const k of new Set([...Object.keys(wasRepo), ...Object.keys(nowRepo)])) if (wasRepo[k] !== nowRepo[k]) changed.push(k);
  return changed;
}

const CONFIRM_AGAIN = 'show the user the change, and on their yes run present --confirm plan_confirmed and then present --confirm tests_confirmed';

/**
 * What stands between the plan and what the user confirmed of it (rules 1 and 8): a changed goal, need or run command,
 * or an open big question the user has not seen. Nothing here changes with a confirmation by code. A plan with no usable
 * record of the user's confirmation can show none of this, so it stands only while its confirmed hash still matches.
 */
function userStanding(text) {
  const data = stateLib.parseFrontMatter(text).data || {};
  const user = confirmLib.userOf(confirmLib.recordOf(text));
  if (user) {
    const changes = confirmLib.userChanges(user, confirmLib.userNow(text, confirmedLines(text)));
    if (changes.length > 0) {
      const missing = changes.some((c) => /^setup(@|$)/.test(c.command || '')) ? 'setup' : 'unchanged';
      return { ok: false, missing, reason: `the plan changed after the user confirmed it: ${changes.map((c) => c.text).join(', ')}. ${CONFIRM_AGAIN}` };
    }
  } else if (data.plan_confirmed === true || !confirmLib.isLight(text)) {
    const want = String(data.confirmed_hash || '').trim();
    const have = confirmHash(text);
    if (want !== have) return { ok: false, missing: 'unchanged', reason: `the plan changed after the user confirmed it, or has no record of what the user confirmed (confirmed_hash ${want || 'none'}, now ${have}): ${CONFIRM_AGAIN}` };
    return { ok: true };
  }
  const questions = confirmLib.newQuestions(text, user);
  if (questions.length > 0) return { ok: false, missing: 'question', reason: `the plan has an open question that only the user can answer: ${questions.join(' | ')}. Ask the user, write the answer into the plan, and take the question out of "Open questions"` };
  return { ok: true };
}

/** The tests check that stands before code confirms a test plan: `{ ok, reasons }`. A plan with no Tests section fails it. */
function testsReady(text, readFile) {
  if (require('../lib/plan-state.js').sectionsNamed(text, 'Tests').length === 0) return { ok: false, reasons: ['the plan has no Tests section'] };
  return require('./needs.js').testsCheck(text, { readFile });
}

const readerIn = (cwd) => (rel) => {
  try {
    return fs.readFileSync(path.resolve(cwd, rel), 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
};

/**
 * The one reading of the confirmation, for the run and the commit check (rules 1 and 8): both judge a plan the same way.
 * The reason names what is missing.
 *
 * Larger work needs the user's confirmation of the plan; a plan that says `tier: light` does not. The tests need a
 * confirmation and its hash. A plan that changed since is refused only for what is the user's (`userStanding`), or for
 * changed tests that fail the tests check. Otherwise the run answers `stale: true`, and code confirms it again; a commit
 * (`{ atCommit: true }`) answers ok.
 */
function checkConfirmed(text, { atCommit = false, readFile = () => null } = {}) {
  const data = stateLib.parseFrontMatter(text).data || {};
  if (data.plan_confirmed !== true && !confirmLib.isLight(text)) return { ok: false, missing: 'plan', reason: 'the plan is not confirmed (plan_confirmed is not true): the user confirms the plan first' };
  if (data.tests_confirmed !== true) return { ok: false, missing: 'tests', reason: 'the test plan is not confirmed (tests_confirmed is not true): confirm the Tests section next' };
  const want = String(data.confirmed_hash || '').trim();
  const have = confirmHash(text);
  if (!want) {
    if (atCommit) return { ok: false, missing: 'hash', reason: 'the plan has no confirmed_hash, so nothing shows it went through the confirm step: confirm the plan and tests with the confirm step (present --confirm), then commit' };
    return { ok: false, missing: 'hash', reason: 'the plan has no confirmed_hash: it was confirmed by hand, not through experts.js present --confirm tests_confirmed, so nothing shows it is the plan the user saw. Show the user the plan and confirm it again' };
  }
  const standing = userStanding(text);
  if (!standing.ok) return standing;
  if (atCommit) {
    // A verify test file may be written after the tests were confirmed (it was not there to read then), so at commit
    // the files are read again for a test that fakes the module of its own need.
    const faked = require('./needs.js').testsCheck(text, { readFile }).reasons.filter((r) => / fakes the module /.test(r));
    if (faked.length > 0) return { ok: false, missing: 'tests', reason: `a verify test fakes the code it should prove: ${faked.join('; ')}` };
  }
  if (have === want) return { ok: true, hash: have, settingsChanged: settingsChanged(text) };
  const record = confirmLib.recordOf(text);
  if (!record || record.tests !== confirmLib.testsHash(confirmedLines(text))) {
    const tests = testsReady(text, readFile);
    if (!tests.ok) return { ok: false, missing: 'tests', reason: `the plan changed after its tests were confirmed, and the tests check does not pass, so code cannot confirm them again: ${tests.reasons.join('; ')}` };
  }
  if (!atCommit) return { ok: true, hash: have, stale: true, settingsChanged: settingsChanged(text) };
  return { ok: true, hash: have, settingsChanged: settingsChanged(text) };
}

/**
 * Whether a setting of the plan (`setup`, `volatile_paths`, or one with `@<folder>`) is the one the record of the
 * confirmation holds. A plan with no record, or a record with no such key, was never confirmed with it: no. It is asked
 * for a setup command, which runs on the user's machine, and for `volatile_paths`, which the decisions check obeys.
 */
function settingConfirmed(text, key) {
  const data = stateLib.parseFrontMatter(text).data || {};
  const was = confirmedSettings(text);
  const record = was && (key.includes('@') ? was.perRepo : was);
  return Boolean(record) && record[key] === sha8(data[key]);
}

/**
 * Run the plan's `setup:` and `setup@<folder>:` commands, each in its folder, for a build outside the unattended run
 * (which runs them in run-start). A command that is not the one the user confirmed runs nothing: `needs: confirmation`.
 */
function runSetup(cwd, { plan }) {
  const text = fs.readFileSync(path.resolve(cwd, plan), 'utf8');
  const front = stateLib.parseFrontMatter(text).data || {};
  const keys = Object.keys(front).filter((k) => (k === 'setup' || k.startsWith('setup@')) && String(front[k] || '').trim());
  const unconfirmed = keys.filter((k) => !settingConfirmed(text, k));
  if (unconfirmed.length > 0) return { ok: false, needs: 'confirmation', missing: 'setup', commands: Object.fromEntries(unconfirmed.map((k) => [k, front[k]])), reason: `the plan's ${unconfirmed.map((k) => `\`${k}:\``).join(', ')} command is not the one the user confirmed, so nothing ran: show it to the user, and when the user confirms it run present --confirm plan_confirmed and then present --confirm tests_confirmed` };
  const ran = [];
  for (const k of keys) {
    const dir = k === 'setup' ? cwd : path.join(cwd, k.slice('setup@'.length));
    const done = spawnSync(String(front[k]), { cwd: dir, shell: true, encoding: 'utf8', timeout: 15 * 60 * 1000, maxBuffer: 64 * 1024 * 1024 });
    if (done.status !== 0) {
      const log = `${done.stdout || ''}\n${done.stderr || ''}${done.error ? `\n${done.error.message}` : ''}`.trim().split('\n').slice(-20).join('\n');
      return { ok: false, needs: 'setup', key: k, ran, reason: `the plan's \`${k}:\` command failed (${done.status === null ? 'cut short' : `exit ${done.status}`})`, log };
    }
    ran.push(k);
  }
  return { ok: true, ran };
}

/** `record` with the `setup@<folder>` hashes of `from` (a per-repository map) in the place of its own. */
function withRepoSetups(record, from) {
  const isSetup = (k) => k.startsWith('setup@');
  const perRepo = Object.fromEntries([...Object.entries(record.perRepo || {}).filter(([k]) => !isSetup(k)), ...Object.entries(from || {}).filter(([k]) => isSetup(k))]);
  const next = { ...record, perRepo };
  if (Object.keys(perRepo).length === 0) delete next.perRepo;
  return next;
}

/**
 * The record of a confirmation by code. It takes nothing that is the user's: the settings of an earlier record stay as
 * the user saw them, and a `setup` command or a `volatile_paths` line that no record holds is not recorded, so it is not
 * run or obeyed.
 */
function recordByCode(now, was) {
  const record = { ...now };
  for (const k of [...SETTING_KEYS, 'setup', 'check_command']) {
    if (was && k in was) record[k] = was[k];
    // A check command added after the earlier record stays out of it, so it is named as changed.
    else if (k === 'volatile_paths' || k === 'setup' || (k === 'check_command' && was)) delete record[k];
  }
  const never = was ? /^(setup|volatile_paths|check_command)@/ : /^(setup|volatile_paths)@/;
  const perRepo = { ...Object.fromEntries(Object.entries(now.perRepo || {}).filter(([k]) => !never.test(k))), ...((was && was.perRepo) || {}) };
  if (Object.keys(perRepo).length > 0) record.perRepo = perRepo;
  else delete record.perRepo;
  return record;
}

// One front-matter line. A `$` in it would be read by the replacement that writes the line.
const recordLine = (record) => JSON.stringify(record).replace(/\$/g, '\\u0024');

/**
 * Turn the plan's `plan_confirmed: false` into true. Throws when the front matter has no such key. `byCode` is the
 * confirmation of the tests that code makes.
 */
function setConfirmed(text, key, { byCode = false } = {}) {
  const fm = stateLib.splitFrontMatter(text);
  const line = new RegExp(`^${key}[ \\t]*:[ \\t]*(true|false)[ \\t]*$`, 'm');
  if (!fm || !line.test(fm.block)) throw new Error(`the document has no \`${key}:\` line in its front matter to confirm`);
  const next = fm.bom + fm.open + fm.block.replace(line, `${key}: true`) + fm.after;
  const was = confirmedSettings(next);
  const lines = confirmedLines(next);
  // The confirmation of the plan is the user's alone. It records what the user saw: the goals, the needs, the commands,
  // the open questions and the settings. `setup:` and each `setup@<folder>:` run on the user's machine, so their hashes
  // are recorded only here.
  if (key === 'plan_confirmed') {
    const record = { ...(was || {}), ...settingsNow(next), user: confirmLib.userNow(next, lines), lines: confirmLib.packed(confirmLib.lineHashes(lines)) };
    const now = settingsNow(next);
    if (!('setup' in now)) delete record.setup;
    if (!('check_command' in now)) delete record.check_command;
    if (!('perRepo' in now)) delete record.perRepo;
    for (const k of ['parts', 'cards', 'testsSeen']) delete record[k];
    return setFrontLine(next, 'confirmed_settings', recordLine(record));
  }
  // The test plan: what stood at this confirmation is what the run builds. The settings the hash leaves out are
  // recorded with it, so a later change to one is shown.
  if (key !== 'tests_confirmed') return next;
  let record;
  if (byCode) record = recordByCode(settingsNow(next), was);
  else {
    record = withRepoSetups(settingsNow(next), was && was.perRepo);
    delete record.setup;
    if (was && was.setup) record.setup = was.setup;
    // The same for `volatile_paths`: at this confirmation the user is shown the tests, not which files are left out.
    const seenBefore = was || {};
    if ('volatile_paths' in seenBefore) record.volatile_paths = seenBefore.volatile_paths;
    else delete record.volatile_paths;
    // And for the check command, once a record exists.
    if (was) {
      if ('check_command' in was) record.check_command = was.check_command;
      else delete record.check_command;
    }
    const asBefore = (k) => k.startsWith('volatile_paths@') || Boolean(was && k.startsWith('check_command@'));
    const perRepo = Object.fromEntries([...Object.entries(record.perRepo || {}).filter(([k]) => !asBefore(k)), ...Object.entries(seenBefore.perRepo || {}).filter(([k]) => asBefore(k))]);
    if (Object.keys(perRepo).length > 0) record.perRepo = perRepo;
    else delete record.perRepo;
  }
  const tests = confirmLib.testsHash(lines);
  if (was && was.user) record.user = was.user;
  record.tests = tests;
  // What approves a stop of a card: only what the user saw. Code adds none; the user's yes adds the Tests section.
  const seen = [...confirmLib.unpacked(was && was.lines), ...(byCode ? [] : confirmLib.lineHashes(confirmLib.testLines(lines)))];
  if (seen.length > 0) record.lines = confirmLib.packed(seen);
  if (was && was.accepted) record.accepted = was.accepted;
  return setFrontLine(setFrontLine(next, 'confirmed_hash', confirmHash(next)), 'confirmed_settings', recordLine(record));
}

/** The dry context pack of each card: the input a card's build would not find. */
function checkInputs(cwd, planRel, text) {
  const auto = require('./autopilot.js');
  const missingInput = [];
  for (const c of require('./cards.js').parseCards(text)) {
    try {
      const r = auto.pack(cwd, { plan: planRel, card: c.name, feature: 'plan-check', dry: true });
      if (!r.ok) missingInput.push({ card: c.name, problem: r.reason });
    } catch (err) {
      missingInput.push({ card: c.name, problem: `its context pack could not be built: ${err.message}` });
    }
  }
  return missingInput.length ? { missingInput, repair: rowOf(5).agent } : {};
}

/**
 * The confirmation of the tests by code (rule 4): the one step of it. It reads the result of the tests phase, so that a
 * big question, or an answer that cannot be read, confirms nothing. A refusal writes nothing and says what stands.
 */
function codeConfirm(cwd, { plan, result: resultFile }) {
  if (!plan) throw new Error('code-confirm needs --plan <plan file>');
  if (!resultFile) throw new Error('code-confirm needs --result <the Workflow output file of the tests phase>');
  const refuse = (needs, reason, extra = {}) => ({ ok: false, needs, reason, ...extra });
  let result = null;
  try {
    result = require('./ledger.js').unwrapResult(fs.readFileSync(path.resolve(cwd, resultFile), 'utf8'));
  } catch (err) {
    return refuse('questions', `the result of the tests phase cannot be read: ${err.message}`);
  }
  if (!result || result.ok !== true || !Array.isArray(result.decisionGaps)) return refuse('questions', 'the result of the tests phase has no usable list of questions, so nothing shows that no big question is open');
  const big = result.decisionGaps.filter((g) => !confirmLib.isSmall(g, 'kind'));
  if (big.length > 0 || result.askUser !== false) return refuse('questions', `the tests phase has a question that only the user can answer: ${big.map((g) => (g && g.gap) || JSON.stringify(g)).join(' | ') || 'see its result'}. Ask the user; the user confirms the tests after the answer`);
  const file = path.resolve(cwd, plan);
  const text = fs.readFileSync(file, 'utf8');
  if ((stateLib.parseFrontMatter(text).data || {}).plan_confirmed !== true && !confirmLib.isLight(text)) return refuse('plan', 'the plan is larger work and the user has not confirmed it: the user confirms the plan first');
  const standing = userStanding(text);
  if (!standing.ok) return refuse(standing.missing === 'question' ? 'questions' : 'user', standing.reason);
  const cardsLib = require('./cards.js');
  if (cardsLib.parseCards(text).length > 0 || cardsLib.parseNeeds(text).needs.length > 0) {
    const map = cardsLib.checkMap(text);
    if (!map.ok) return refuse('map', map.reasons.join('; '));
  }
  const named = addNamedTests(text);
  const tests = testsReady(named.text, readerIn(cwd));
  if (!tests.ok) return refuse('tests-check', `the tests check does not pass: ${tests.reasons.join('; ')}`, { reasons: tests.reasons, counts: tests.counts, repair: rowOf(4).agent });
  const next = setConfirmed(named.text, 'tests_confirmed', { byCode: true });
  fs.writeFileSync(file, next);
  return { ok: true, confirmed: 'tests_confirmed', by: 'code', counts: tests.counts, ...(named.notes.length ? { notes: named.notes } : {}), ...checkInputs(cwd, path.relative(cwd, file).split(path.sep).join('/'), next) };
}

/**
 * The plan text with each test file that a card's tests name added to that card's paths, and a note for each such file
 * that another card lists: that one is not added.
 */
function addNamedTests(planText) {
  const cardsLib = require('./cards.js');
  const { namedTestFiles } = require('./needs.js');
  const notes = [];
  let text = planText;
  for (const { name } of cardsLib.parseCards(planText)) {
    // A test file written whole, inside the project: a glob or a sentence names none.
    const files = namedTestFiles(planText, name).filter((f) => gates.isTestPath(f) && !/[\s*?{]|^\/|^[A-Za-z]:|(^|\/)\.\.(\/|$)/.test(f));
    for (const file of files) {
      const cards = cardsLib.parseCards(text);
      const own = cards.find((c) => c.name === name);
      if (cardsLib.covers(own.paths, file)) continue;
      const other = cards.find((c) => c.name !== name && cardsLib.covers(c.paths, file));
      if (other) notes.push(`card ${name} names the test file ${file}, which card ${other.name} lists, so it is not added to card ${name}`);
      else text = cardsLib.addPath(text, name, file);
    }
  }
  return { text, notes };
}

/**
 * The checks of a plan the user is about to confirm. It throws, with `refusal`, only for what run-start refuses
 * (`checkMap`). It returns what is only reported. A plan with no needs and no cards has nothing for a run to build (the
 * light tier), so neither applies to it.
 */
function checkBeforeConfirm(cwd, planText) {
  const cardsLib = require('./cards.js');
  if (cardsLib.parseCards(planText).length === 0 && cardsLib.parseNeeds(planText).needs.length === 0) return [];
  const map = cardsLib.checkMap(planText);
  if (!map.ok) {
    const reason = map.reasons.join('; ');
    throw Object.assign(new Error(`the plan is not confirmed, and nothing was written: run-start would refuse it. ${reason}`), { refusal: { ok: false, needs: 'map', reason } });
  }
  const unread = [];
  const listDir = (folder) => {
    const dir = path.join(cwd, folder);
    try {
      return fs.readdirSync(dir);
    } catch (err) {
      if (err.code !== 'ENOENT' && err.code !== 'ENOTDIR') unread.push(`the migrations in ${folder} were not checked: ${err.message}`);
      return [];
    }
  };
  const reports = cardsLib.cardReports(planText, { listDir, isTestPath: gates.isTestPath });
  return [...reports, ...new Set(unread)];
}

/**
 * Write one text field of a workflow result to a file, from the Workflow tool's complete output
 * file on disk. The notification the session gets is cut off when the result is large, so the plan
 * is never carried through the model: this reads the whole file, takes the field, decodes the
 * entities and writes it. Anything short of the full text is an error, never a partial document.
 * `confirm` sets the `plan_confirmed` (or `tests_confirmed`) line to true in what is written.
 */
function present(opts) {
  const { result: resultFile = '', field = '', from = '', confirm = '', append = false, replace = false, replaceSection = '', text: given = '', cwd = process.cwd() } = opts || {};
  if (replaceSection && append) throw new Error('present takes --replace-section or --append, not both');
  let outFile = (opts && opts.out) || '';
  const at = (p) => path.resolve(cwd, p);
  // Confirm in place: --confirm with no source stamps the plan as it is on disk and changes nothing else.
  // With no --out it is the chosen plan, so the hint the commit check prints runs as printed.
  const inPlace = Boolean(confirm) && !given && !from && !resultFile && !field && !append;
  if (inPlace && !outFile) {
    const state = stateLib.readState(stateLib.projectRoot(cwd));
    if (state.stage !== 'feature' || !state.file) throw new Error('present --confirm with no source needs to know which plan: give --out <the plan>, or pick one with `experts.js use --plan <file>`');
    outFile = path.relative(cwd, state.file).split(path.sep).join('/');
  }
  if (!outFile) throw new Error('present needs --out <file to write>');
  let text;
  if (inPlace) {
    try {
      text = fs.readFileSync(at(outFile), 'utf8');
    } catch (err) {
      throw new Error(`cannot read ${outFile}: ${err.message}`);
    }
  } else if (given) {
    text = given;
  } else if (from) {
    if (resultFile || field) throw new Error('present takes --from, or --result with --field, not both');
    try {
      text = fs.readFileSync(at(from), 'utf8');
    } catch (err) {
      throw new Error(`cannot read ${from}: ${err.message}`);
    }
    if (text.trim() === '') throw new Error(`${from} is empty, so there is no document to write`);
  } else {
    if (!resultFile) throw new Error('present needs --result <the Workflow output file> (or --from <a text file>)');
    if (!field) throw new Error('present needs --field <planMarkdown|testsMarkdown>');
    let raw;
    try {
      raw = fs.readFileSync(at(resultFile), 'utf8');
    } catch (err) {
      throw new Error(`cannot read the Workflow output file ${resultFile}: ${err.message}`);
    }
    const result = require('./ledger.js').unwrapResult(raw);
    if (result.ok !== true) throw new Error('the workflow result is not ok, so there is no document to write');
    const value = result[field];
    if (typeof value !== 'string' || value.trim() === '') throw new Error(`the workflow result has no "${field}" text`);
    text = looksEscaped(value) ? decodeEntities(value) : value;
  }
  if (append) {
    let existing;
    try {
      existing = fs.readFileSync(at(outFile), 'utf8');
    } catch (err) {
      throw new Error(`--append needs ${outFile} to exist: ${err.message}`);
    }
    // Keep the file's own line endings: appended text in a CRLF plan is CRLF, not a mix.
    const eol = existing.includes('\r\n') ? '\r\n' : '\n';
    text = `${existing.replace(/\s+$/, '')}${eol}${eol}${text.replace(/\r?\n/g, eol)}`;
  }
  // The text takes the place of the plan's section of that name, so a plan never holds two Tests sections.
  if (replaceSection) {
    let existing;
    try {
      existing = fs.readFileSync(at(outFile), 'utf8');
    } catch (err) {
      throw new Error(`--replace-section needs ${outFile} to exist: ${err.message}`);
    }
    text = require('../lib/plan-state.js').replaceSection(existing, replaceSection, text);
  }
  if (confirm) text = setConfirmed(text, confirm);
  // Before anything is written: a refused plan leaves the file as it was.
  const planReports = confirm === 'plan_confirmed' ? checkBeforeConfirm(cwd, text) : [];
  // A write over a plan must not lose a section the plan has. --append and confirm in place cannot lose one;
  // --replace says the smaller text is meant.
  if (!inPlace && !append && !replace && !replaceSection && /^PLAN-.+\.md$/i.test(path.basename(outFile)) && fs.existsSync(at(outFile))) {
    const sections = (t) => t.split(/\r?\n/).filter((l) => /^## \S/.test(l)).map((l) => l.trim());
    const has = new Set(sections(text));
    const lost = sections(fs.readFileSync(at(outFile), 'utf8')).filter((s) => !has.has(s));
    if (lost.length > 0) {
      const how = confirm ? `To confirm the plan as it is, give no source: present --confirm ${confirm} --out ${outFile}. ` : '';
      throw new Error(`this write would remove these sections from ${outFile}: ${lost.join(', ')}. Nothing was written. ${how}To add a section use --append; to write the smaller text on purpose add --replace.`);
    }
  }
  fs.mkdirSync(path.dirname(at(outFile)), { recursive: true });
  fs.writeFileSync(at(outFile), text);
  const headings = text.split(/\r?\n/).filter((l) => /^#{1,6}\s/.test(l));
  // Confirming the test plan shows, now, the input a card would not find.
  const inputs = confirm === 'tests_confirmed' ? checkInputs(cwd, path.relative(cwd, at(outFile)).split(path.sep).join('/'), text) : {};
  // A plan check the agent repairs (rule 3): a card path that no git repository of this folder holds cannot be built.
  const noRepository = require('../lib/repos.js').usedBy(cwd, require('./cards.js').parseCards(text)).outside;
  // And a cited document that does not exist and that no card writes: the run only notes it, so no card reads it.
  const missingCited = require('./cards.js').parseCards(text).length > 0 ? require('./autopilot.js').unresolvedCitations(cwd, text) : [];
  return { out: outFile, chars: text.length, bytes: Buffer.byteLength(text), lastHeading: headings.length ? headings[headings.length - 1] : '', confirmed: Boolean(confirm), appended: Boolean(append), ...inputs, ...(planReports.length ? { planReports } : {}), ...(noRepository.length ? { noRepository } : {}), ...(missingCited.length ? { missingCited } : {}) };
}

// ---- the working tree ----

function git(cwd, args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.error || r.status !== 0) throw new Error(`git ${args[0]} failed${r.stderr ? `: ${r.stderr.trim()}` : ''}`);
  return r.stdout;
}

// What the evidence is about must not change when the evidence is written, so the
// evidence directory and the plan file (which the run writes to) are outside it, wherever the plan is kept.
const BASE_EXCLUDES = [':(exclude).ultimate-workflow', ':(exclude,glob)**/PLAN-*.md'];
// The same diff text whatever the user's git config says (diff.noprefix, diff.mnemonicPrefix,
// color.diff=always, an external diff tool): skill selection reads the a/ and b/ paths.
const DIFF_FORMAT = ['--no-color', '--no-ext-diff', '--no-textconv', '--src-prefix=a/', '--dst-prefix=b/'];
const ignored = (p) => p.startsWith('.ultimate-workflow/') || /(^|\/)PLAN-[^/]*\.md$/.test(p);

function hasHead(cwd) {
  try {
    git(cwd, ['rev-parse', '--verify', 'HEAD']);
    return true;
  } catch {
    return false;
  }
}

/** The uncommitted changes as one diff, new files included, and the paths in it. */
/**
 * `volatile_paths` from the active plan: files that tools rewrite on every run, such as a
 * test-timing file or a live database. Left out of the changes, so they move no fingerprint (G6,
 * G7), reach no expert and pick no test. Comma-separated globs, `**` across folders.
 */
function volatileExcludes(cwd, planFile = '') {
  // The plan the caller was given, not whichever plan the pointer names: the evidence and the decision must judge one plan.
  const { list, byDefault } = volatileEntries(volatileValue(cwd, planFile));
  // With `[n]` git cannot read the default as the name of a folder too, so it leaves out the one file and nothing under it.
  return [...list, ...(byDefault ? [`${DEFAULT_VOLATILE.slice(0, -1)}[${DEFAULT_VOLATILE.slice(-1)}]`] : [])].map((g) => `:(exclude,glob)${g}`);
}

/** The `volatile_paths` value of the plan the caller was given, or of the plan the pointer names. */
function volatileValue(cwd, planFile = '') {
  let value = '';
  try {
    value = (planFile ? stateLib.parseFrontMatter(fs.readFileSync(path.resolve(cwd, planFile), 'utf8')).data : stateLib.readState(cwd).data).volatile_paths || '';
  } catch {
    return '';
  }
  return !planFile && defaultOffForRepo(cwd) ? [value, `!${DEFAULT_VOLATILE}`].join(',') : value;
}

/**
 * Whether `cwd` is another repository of an active run whose plan turns the default off for it (`volatile_paths@<folder>`).
 * Its own folder holds no plan: the mark that run-start wrote there names the plan of the main repository.
 */
function defaultOffForRepo(cwd) {
  let mark;
  try {
    mark = JSON.parse(fs.readFileSync(require('../lib/run-folder.js').activeFile(cwd), 'utf8'));
  } catch {
    return false;
  }
  if (!mark || !mark.main || !mark.plan) return false;
  try {
    const text = fs.readFileSync(mark.plan, 'utf8');
    const here = fs.realpathSync(cwd);
    const folder = path.relative(fs.realpathSync(mark.main), here).split(path.sep).join('/');
    return Boolean(folder) && !folder.startsWith('..') && !volatileEntries(stateLib.parseFrontMatter(text).data[`volatile_paths@${folder}`]).byDefault;
  } catch {
    // The plan of the mark cannot be read: the default stays, as in a folder with no run.
    return false;
  }
}

/** The one file that is volatile with no entry in the plan: the timing file at the top of a repository. */
const DEFAULT_VOLATILE = 'test_times.json';

/** The entries of a `volatile_paths` value. The entry `!test_times.json` turns the default off. */
function volatileEntries(value) {
  const all = String(value || '')
    .split(',')
    .map((g) => g.trim().replace(/\\/g, '/').replace(/^(!?)\.\//, '$1'))
    .filter(Boolean);
  return { list: all.filter((g) => g !== `!${DEFAULT_VOLATILE}`), byDefault: !all.includes(`!${DEFAULT_VOLATILE}`) };
}

/**
 * One `:(glob)` pattern of git as a regular expression: `**` crosses folders only when slashes or an end bound it. Git
 * compares the text before the first wildcard as it is and matches only the rest, so a `**` there counts as at the start.
 */
function gitGlobRegExp(glob) {
  let out = '';
  const rest = glob.search(/[*?[\\]/);
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      let end = i;
      while (glob[end + 1] === '*') end++;
      const bounded = end > i && (i === rest || glob[i - 1] === '/') && (end === glob.length - 1 || glob[end + 1] === '/');
      if (bounded && end === glob.length - 1) out += '.*';
      else if (bounded) {
        out += '(?:.*/)?';
        end++;
      } else out += '[^/]*';
      i = end;
    } else if (c === '?') out += '[^/]';
    else {
      const set = c === '[' ? /^\[([!^]?)(\]?[^\]]*)\]/.exec(glob.slice(i)) : null;
      if (set) {
        out += `(?!/)[${set[1] ? '^' : ''}${set[2].replace(/[\\\]^]/g, '\\$&')}]`;
        i += set[0].length - 1;
      } else {
        const literal = c === '\\' && i + 1 < glob.length ? glob[++i] : c;
        out += literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      }
    }
  }
  return new RegExp(`^${out}$`);
}

/**
 * The one matcher of a `volatile_paths` value, for code that has a file name and does not ask git. It agrees with the
 * `:(exclude,glob)` pathspec that volatileExcludes gives git: an entry also names, as written, a file or a whole folder.
 */
function volatileMatcher(value) {
  const { list, byDefault } = volatileEntries(value);
  const entries = list.map((g) => ({ g, re: gitGlobRegExp(g), folder: g.endsWith('/') ? g : `${g}/` }));
  return (file) => (byDefault && file === DEFAULT_VOLATILE) || entries.some((e) => file === e.g || file.startsWith(e.folder) || e.re.test(file));
}

/**
 * A merge that is about to be committed, described by what is new in it.
 *
 * `git commit` finishing a merge commits the index. Most of that is the other branch's commits,
 * which were reviewed where they were made; asking the experts to review them again cost a card
 * 36 files and about a million tokens, or a stop for the user. What is new is what is in neither
 * parent: Git's combined diff of the merge, empty for a clean merge, and only the resolution for
 * a conflict. It is taken from a temporary commit with both parents (one unreferenced object, with
 * a fixed identity so no configuration is read) built from the tree the index would commit.
 *
 * Returns null whenever the merge is not plainly "the index is what will be committed": no merge
 * in progress, unresolved conflicts, or tracked edits not yet staged. Callers then use the whole
 * diff against HEAD, so every doubt resolves to reviewing more.
 */
function mergeInfo(cwd, planFile = '') {
  try {
    git(cwd, ['rev-parse', '-q', '--verify', 'MERGE_HEAD']);
  } catch {
    return null;
  }
  try {
    const ex = [...BASE_EXCLUDES, ...volatileExcludes(cwd, planFile)];
    if (git(cwd, ['diff', '--name-only', '--diff-filter=U']).trim()) return null;
    const unstaged = spawnSync('git', ['diff', '--quiet', '--no-ext-diff', '--no-textconv', '--', '.', ...ex], { cwd });
    if (unstaged.status !== 0) return null;
    const tree = git(cwd, ['write-tree']).trim();
    const headTree = git(cwd, ['rev-parse', 'HEAD^{tree}']).trim();
    const who = { GIT_AUTHOR_NAME: 'ultimate-workflow', GIT_AUTHOR_EMAIL: 'uw@localhost', GIT_COMMITTER_NAME: 'ultimate-workflow', GIT_COMMITTER_EMAIL: 'uw@localhost' };
    const probe = spawnSync('git', ['commit-tree', tree, '-p', 'HEAD', '-p', 'MERGE_HEAD', '-m', 'ultimate-workflow merge probe'], { cwd, encoding: 'utf8', env: { ...process.env, ...who } });
    if (probe.status !== 0) return null;
    const shown = spawnSync('git', ['show', '--cc', '--format=', '--no-color', '--no-ext-diff', '--no-textconv', probe.stdout.trim(), '--', '.', ...ex], { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    if (shown.status !== 0) return null;
    const files = [...new Set([...shown.stdout.matchAll(/^diff --(?:cc|combined) (.+)$/gm)].map((m) => m[1]))];
    const vsHead = git(cwd, ['diff', '--name-only', '--cached', 'HEAD', '--', '.', ...ex]).split(/\r?\n/).filter(Boolean);
    return { tree, headTree, diff: shown.stdout, files, vsHead };
  } catch {
    return null;
  }
}

function workingChanges(cwd, planFile = '') {
  const merge = mergeInfo(cwd, planFile);
  if (merge) return { diff: merge.diff, files: merge.files, untracked: [], merge: { tree: merge.tree, headTree: merge.headTree, vsHead: merge.vsHead } };
  // Before the first commit there is no HEAD to diff against, and the empty tree is not an
  // object a fresh repository has. What would be committed is the index, so use that.
  const heads = hasHead(cwd);
  const EXCLUDES = [...BASE_EXCLUDES, ...volatileExcludes(cwd, planFile)];
  // A file HEAD does not have is written in ONE form, read from the working tree, whether git knows it or not,
  // so `git add` does not move the fingerprint. `--diff-filter=a` leaves the added files out of the tracked part; `--no-renames` keeps a staged
  // rename as what it is before staging, a deleted file and a new one.
  const tracked = heads
    ? git(cwd, ['diff', ...DIFF_FORMAT, '--binary', '--no-renames', '--diff-filter=a', 'HEAD', '--', '.', ...EXCLUDES])
    : git(cwd, ['diff', ...DIFF_FORMAT, '--cached', '--binary', '--', '.', ...EXCLUDES]) + git(cwd, ['diff', ...DIFF_FORMAT, '--binary', '--', '.', ...EXCLUDES]);
  const names = heads
    ? git(cwd, ['diff', '--name-only', '--no-renames', '--diff-filter=a', 'HEAD', '--', '.', ...EXCLUDES])
    : git(cwd, ['diff', '--cached', '--name-only', '--', '.', ...EXCLUDES]) + git(cwd, ['diff', '--name-only', '--', '.', ...EXCLUDES]);
  const files = names.split(/\r?\n/).filter(Boolean);
  // The names of files are read with -z and quotePath off: git otherwise writes a name with a non-ASCII byte, a quote
  // or a backslash in quotes with escapes, the file is then not found, and its content is read as "(unreadable)".
  const names0 = ([cmd, ...rest]) => git(cwd, ['-c', 'core.quotePath=false', cmd, '-z', ...rest]).split('\0').filter(Boolean);
  // The unknown files are matched here: for them git also leaves out a whole folder that a glob such as `a/*` names,
  // which it does not do for the files it knows.
  const isVolatile = volatileMatcher(volatileValue(cwd, planFile));
  const untracked = names0(['ls-files', '--others', '--exclude-standard', '--', '.', ...BASE_EXCLUDES]).filter((p) => !ignored(p) && !isVolatile(p));
  // New against HEAD and known to git: added to the index, or added with `git add -N`. One that was staged and then
  // deleted from the working tree is not listed (the diff is of the working tree).
  const added = heads ? names0(['diff', '--name-only', '--no-renames', '--diff-filter=A', 'HEAD', '--', '.', ...EXCLUDES]).filter((p) => !ignored(p)) : [];
  // In the order git lists unknown files, the bytes of the whole path, so the order does not depend on staging.
  const fresh = added.length === 0 ? untracked : [...new Set([...untracked, ...added])].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  let diff = tracked;
  for (const p of fresh) {
    files.push(p);
    let body;
    try {
      const buf = fs.readFileSync(path.join(cwd, p));
      body = buf.length > 1024 * 1024 ? `(${buf.length} bytes, sha256 ${crypto.createHash('sha256').update(buf).digest('hex')})` : buf.toString('utf8');
    } catch {
      body = '(unreadable)';
    }
    diff += `diff --git a/${p} b/${p}\nnew file\n--- /dev/null\n+++ b/${p}\n${body.split('\n').map((l) => `+${l}`).join('\n')}\n`;
  }
  return { diff, files: [...new Set(files)], untracked };
}

const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
/** The fingerprint of an empty working tree: a record under it reviewed nothing. */
const EMPTY_HASH = sha('');
/** The fingerprint of a reviewed range: of the range's own diff, never of the working tree. */
const rangeHash = (diff) => sha(`range\n${diff}`);
const fingerprint = (cwd, planFile = '') => sha(workingChanges(cwd, planFile).diff);
/**
 * What a full test run is recorded against. A merge is the tree that will be committed (its
 * combined diff can be empty while the tree still has never been tested); anything else is the
 * fingerprint of the changes.
 */
const testFingerprint = (cwd, planFile = '') => {
  const m = mergeInfo(cwd, planFile);
  return m ? `merge:${m.tree}` : fingerprint(cwd, planFile);
};

// ---- the changed-only review ----
//
// After a small fix, /ultimate-workflow:experts gives an expert whose last review covers the
// previous changes only the files that changed since, plus the files in the diff that depend on
// them; its findings elsewhere carry forward. On the CEO dashboard run a full recheck cost about
// 490k tokens per fix. The gate is not loosened: the record is still written for the current
// fingerprint. What it can miss is an effect on a file that neither changed nor visibly uses a
// changed one, so the chain is capped and a large change reviews everything.

const SNAPSHOTS = path.join(EVIDENCE, 'snapshots');
const SNAPSHOTS_KEPT = 5;
const DELTA_CHAIN_MAX = 3;
const DELTA_SHARE_MAX = 0.4;

/** One patch per file, keyed by the path after the change. */
function splitByFile(diff) {
  const out = new Map();
  for (const part of String(diff).split(/^(?=diff --git )/m)) {
    const m = /^diff --git a\/(.+?) b\/(.+)$/m.exec(part);
    if (m) out.set(m[2], part);
  }
  return out;
}

function saveSnapshot(cwd, hash, diff) {
  const dir = path.join(cwd, SNAPSHOTS);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${hash}.diff`), diff);
  const kept = fs.readdirSync(dir).filter((f) => f.endsWith('.diff'))
    .map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  for (const x of kept.slice(SNAPSHOTS_KEPT)) fs.rmSync(path.join(dir, x.f), { force: true });
}

const reEscape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Names a file offers to others: JS/TS exports and top-level Python defs and classes. */
function exportedNames(text) {
  const names = new Set();
  for (const m of text.matchAll(/^\s*export\s+(?:default\s+)?(?:async\s+)?(?:function\*?|const|let|var|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/gm)) names.add(m[1]);
  for (const m of text.matchAll(/^\s*export\s*\{([^}]*)\}/gm)) {
    for (const part of m[1].split(',')) {
      const n = part.trim().split(/\s+as\s+/).pop().trim();
      if (/^[A-Za-z_$][\w$]*$/.test(n)) names.add(n);
    }
  }
  for (const m of text.matchAll(/^(?:def|class)\s+([A-Za-z_]\w*)/gm)) names.add(m[1]);
  names.delete('default');
  return [...names].filter((n) => n.length >= 3);
}

/** Lines one patch has and the other does not: what the latest edit actually touched. */
function touchedLines(before, now) {
  const lines = (p) => new Set(String(p || '').split(/\r?\n/).filter((l) => /^[+-]/.test(l) && !/^(\+\+\+|---) /.test(l)));
  const a = lines(before);
  const b = lines(now);
  return [...b].filter((l) => !a.has(l)).concat([...a].filter((l) => !b.has(l))).map((l) => l.slice(1));
}

/** Files in the diff that use a changed file: import it, or name its exports or the custom properties it touched. */
function dependentsOf(cwd, changed, candidates, before, now) {
  const probes = changed.map((file) => {
    let text = '';
    try {
      text = fs.readFileSync(path.join(cwd, file), 'utf8');
    } catch {}
    const stem = path.basename(file).replace(/\.[^.]+$/, '');
    const cssVars = [...new Set(touchedLines(before.get(file), now.get(file)).join('\n').match(/--[a-z][\w-]*(?=\s*:)/g) || [])];
    return {
      file,
      importRe: stem.length >= 2 ? new RegExp(`(?:\\bimport\\b|\\brequire\\s*\\(|\\bfrom\\b)[^\\n]*['"\`][^'"\`\\n]*\\b${reEscape(stem)}(?:\\.[a-z]+)?['"\`]|^\\s*(?:from|import)\\s+[\\w.]*\\b${reEscape(stem)}\\b`, 'm') : null,
      names: exportedNames(text).map((n) => new RegExp(`(?<![\\w$])${reEscape(n)}(?![\\w$])`)),
      cssVars,
    };
  });
  const out = [];
  for (const cand of candidates) {
    let text;
    try {
      const buf = fs.readFileSync(path.join(cwd, cand));
      if (buf.length > 1024 * 1024) continue;
      text = buf.toString('utf8');
    } catch {
      continue;
    }
    const why = probes.find((p) => (p.importRe && p.importRe.test(text)) || p.names.some((re) => re.test(text)) || p.cssVars.some((v) => text.includes(v)));
    if (why) out.push({ file: cand, uses: why.file });
  }
  return out;
}

const UNTRACKED_HEAVY_BYTES = 200 * 1024;
const UNTRACKED_HEAVY_SHARE = 0.5;

/** Untracked files that make up most of a large diff, biggest first; null when they do not. */
function untrackedHeavy(changes) {
  const total = Buffer.byteLength(changes.diff);
  if (total < UNTRACKED_HEAVY_BYTES || !(changes.untracked || []).length) return null;
  const parts = splitByFile(changes.diff);
  const sizes = changes.untracked.filter((p) => parts.has(p)).map((p) => ({ path: p, bytes: Buffer.byteLength(parts.get(p)) }));
  const bytes = sizes.reduce((n, x) => n + x.bytes, 0);
  if (bytes / total < UNTRACKED_HEAVY_SHARE) return null;
  return { bytes, share: Math.round((bytes / total) * 100) / 100, files: sizes.length, biggest: sizes.sort((a, b) => b.bytes - a.bytes).slice(0, 5) };
}

/**
 * Whether this recheck can review only what changed since the last one, and what that is. The
 * base is the last experts check (`_recheck`); every expert it selected must have a review of
 * exactly that base, or nothing is narrowed.
 */
function computeDelta(cwd, changes) {
  if (changes.merge) return { refused: 'a merge reviews everything it adds, not a changed-only part of it' };
  const recheck = readJson(evidenceFile(cwd, 'review', '_recheck'));
  if (!recheck || !recheck.hash) return { refused: 'no earlier experts check to compare against' };
  const base = recheck.hash;
  if (base === sha(changes.diff)) return { refused: 'nothing changed since the last experts check' };
  const experts = recheck.final || [];
  if (experts.length === 0) return { refused: 'the last experts check selected no expert' };
  let chain = 0;
  // Only the experts that had findings in the review it builds on look again; the review of each other one carries to the
  // new changes (the user's decision, 2026-12-01).
  const quiet = [];
  for (const name of experts) {
    const r = readJson(evidenceFile(cwd, 'review', name));
    if (!r || r.hash !== base) return { refused: `${name}'s review does not cover the last checked changes` };
    chain = Math.max(chain, (r.delta && Number(r.delta.chain)) || 0);
    if (!Array.isArray(r.findings) || r.findings.length === 0) quiet.push(name);
  }
  if (chain >= DELTA_CHAIN_MAX) return { refused: `${DELTA_CHAIN_MAX} changed-only reviews in a row, so this one reviews everything` };
  let baseDiff;
  try {
    baseDiff = fs.readFileSync(path.join(cwd, SNAPSHOTS, `${base}.diff`), 'utf8');
  } catch {
    return { refused: 'no snapshot of the last checked changes' };
  }
  const before = splitByFile(baseDiff);
  const now = splitByFile(changes.diff);
  const changed = [...now.keys()].filter((p) => before.get(p) !== now.get(p));
  const removed = [...before.keys()].filter((p) => !now.has(p));
  const dependents = dependentsOf(cwd, changed, [...now.keys()].filter((p) => !changed.includes(p)), before, now);
  const files = [...changed, ...dependents.map((d) => d.file)];
  if (now.size > 0 && files.length / now.size > DELTA_SHARE_MAX) {
    return { refused: `${files.length} of ${now.size} files changed or depend on a change (over ${DELTA_SHARE_MAX * 100}%), so this one reviews everything` };
  }
  const head = [
    `# Changed-only review: these files changed since the experts check of ${base.slice(0, 12)}, or use a file that did.`,
    ...changed.map((p) => `#   changed: ${p}`),
    ...dependents.map((d) => `#   uses ${d.uses}: ${d.file}`),
    ...removed.map((p) => `#   removed since: ${p}`),
    '',
  ].join('\n');
  const deltaFile = path.resolve(cwd, '.ultimate-workflow', 'delta.diff');
  fs.writeFileSync(deltaFile, markerLine(markerOf(sha(changes.diff))) + head + files.map((p) => now.get(p)).join(''));
  return { delta: { base, files, changed, dependents, removed, chain: chain + 1, experts: experts.filter((n) => !quiet.includes(n)), quiet }, deltaFile };
}

/**
 * Whether the experts check has nothing to do: a review of exactly these changes is on record, by every expert the
 * changes call for (the gate's own test, rule 29). A review right before the check is that evidence. Null when
 * anything is missing, so the check runs.
 */
function reviewUpToDate(cwd, changes, pluginRoot) {
  if (changes.merge || changes.files.length === 0) return null;
  const hash = sha(changes.diff);
  const last = readJson(evidenceFile(cwd, 'review', '_recheck'));
  if (!last || last.hash !== hash) return null;
  const required = reviewExperts(list(pluginRoot).experts, parseDiff(changes.diff));
  if (required.some((n) => { const r = readJson(evidenceFile(cwd, 'review', n)); return !r || r.hash !== hash || (r.range && r.range !== 'working'); })) return null;
  const who = required.length ? `every expert they call for (${required.join(', ')})` : 'no expert, as they call for none';
  return { hash, experts: required, reason: `nothing changed since the review of ${hash.slice(0, 12)}: it covers these exact changes, by ${who}` };
}

// ---- evidence ----

const evidenceFile = (cwd, stage, name) => path.join(cwd, EVIDENCE, stage, `${name}.json`);
/** A range review's record of one expert, under the range's own fingerprint, apart from the working tree's evidence. */
const rangeEvidenceFile = (cwd, hash, name) => path.join(cwd, EVIDENCE, 'ranges', String(hash).slice(0, 16), `${name}.json`);

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
}

// ---- findings that must be resolved before a commit ----
//
// A finding with high confidence and high severity from an expert, confirmed by the skeptic (or never
// ruled on), keeps the commit blocked until it is resolved (lib/blocking.js). Resolved means one of two
// things: the code was fixed and the next review no longer reports it, or the user dismissed it and said
// why. The first needs nothing here: a fix changes the fingerprint, the review runs again, and a new
// record replaces the old one. The second is a waiver, which only a person should write.

/**
 * The file of a finding as the diff names it. An expert gives a path any way: absolute, with backslashes, or
 * with `./`, and a changed-only check compares it with the relative paths of the delta. A path outside the
 * project stays as given.
 */
function findingFile(cwd, file) {
  const raw = String(file || '');
  if (!raw) return raw;
  const drive = /^[A-Za-z]:[\\/]/.test(raw);
  if (path.isAbsolute(raw) || drive) {
    const inside = (root, target) => {
      const rel = path.relative(root, target);
      return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel.split(path.sep).join('/') : null;
    };
    const real = (p) => {
      try {
        return fs.realpathSync(p);
      } catch {
        return p;
      }
    };
    return inside(cwd, raw) || inside(real(cwd), real(raw)) || raw;
  }
  return raw.replace(/\\/g, '/').replace(/^\.\//, '');
}

// Not the line: a finding must keep its identity when unrelated edits move it. Not the whole
// sentence either, only enough of it that a re-worded repeat of the same defect often matches.
function findingId(f) {
  const what = String(f.what || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 120);
  return sha(`${f.expert}|${f.file}|${what}`).slice(0, 10);
}

const waiversFile = (cwd) => path.join(cwd, EVIDENCE, 'waivers.json');
const readWaivers = (cwd) => readJson(waiversFile(cwd)) || {};

/** Every finding in the review records, with whether it is dismissed and whether it is current. */
function allFindings(cwd, hash, names) {
  const waivers = readWaivers(cwd);
  const out = [];
  for (const name of names) {
    const r = readJson(evidenceFile(cwd, 'review', name));
    if (!r || !Array.isArray(r.findings)) continue;
    // A record counts for the working tree only when it was made of the working tree: not of a range, and not of an empty tree
    // (which reviewed nothing).
    const ofWorkingTree = (!r.range || r.range === 'working') && r.hash !== EMPTY_HASH;
    for (const f of r.findings) out.push({ ...f, waived: Boolean(waivers[f.id]), current: ofWorkingTree && r.hash === hash, ...(r.range && r.range !== 'working' ? { range: r.range } : {}) });
  }
  return out;
}

/**
 * Whether a range was reviewed and has no blocking finding open: the question before merging a run branch. The range is
 * fingerprinted by its own diff, so only a review of this very range answers it, and a later commit makes it unreviewed.
 * Lesson commits and plan commits at the end of a `a..b` range add nothing to review, so the review before them answers,
 * and `passedOver` names them.
 */
function rangeCheck(cwd, range, pluginRoot = PLUGIN_ROOT) {
  const names = list(pluginRoot).experts.map((e) => e.name);
  const [, from, to] = /^(.*[^.])\.\.([^.].*)$/.exec(range) || [];
  let hash;
  let records;
  const passedOver = [];
  for (let end = to; ; ) {
    hash = rangeHash(git(cwd, ['diff', ...DIFF_FORMAT, end ? `${from}..${end}` : range]));
    records = names.map((n) => readJson(rangeEvidenceFile(cwd, hash, n))).filter((r) => r && r.hash === hash);
    if (records.length > 0 || !end) break;
    const before = noWorkParent(cwd, end);
    if (!before) break;
    passedOver.push(git(cwd, ['log', '-1', '--format=%h %s', end]).trim());
    end = before;
  }
  const waivers = readWaivers(cwd);
  // The general review lenses are no experts. Their blocking findings of this range count too, as they do in the run.
  const lenses = readJson(rangeEvidenceFile(cwd, hash, GENERAL));
  const found = [...records, ...(lenses && lenses.hash === hash ? [lenses] : [])];
  const open = found.flatMap((r) => (Array.isArray(r.findings) ? r.findings : []).map((f) => ({ ...f, waived: Boolean(waivers[f.id]) }))).filter((f) => blocking(f) && !f.waived);
  const covers = 'the expert review of this range only: it runs no test and no check command';
  if (records.length === 0) return { ok: false, covers, range, reviewed: false, open: [], reason: `the range ${range} was not reviewed by the experts (no review of exactly this range is on record)` };
  return open.length === 0 ? { ok: true, covers, range, reviewed: true, open: [], experts: records.map((r) => r.name), ...(passedOver.length ? { passedOver } : {}) } : { ok: false, covers, range, reviewed: true, open, reason: `${open.length} blocking finding(s) (high confidence and high severity) of the review of ${range} are open` };
}

/** The findings of every range review on record: a run records its review of its range, never of the working tree. */
function rangeFindings(cwd, names) {
  let hashes = [];
  try {
    hashes = fs.readdirSync(path.join(cwd, EVIDENCE, 'ranges'));
  } catch {}
  return hashes.flatMap((hash) => names.flatMap((name) => {
    const r = readJson(rangeEvidenceFile(cwd, hash, name));
    return r && Array.isArray(r.findings) ? r.findings : [];
  }));
}

const WHERE_IDS = 'experts.js findings lists the blocking findings of the working tree; for a finding of a run, take the id from experts.js check --range <base>..<head>, which also lists the findings of a general review lens';

// The record of the blocking findings of the general review lenses, beside the records of the experts. The check of a
// range reads it, so that it agrees with the run. No commit check reads it. It holds the ids that `resolve` takes.
const GENERAL = '_general';

/** Dismiss one finding. The reason is the user's, kept as given, and shows up wherever findings do. */
function resolve(cwd, id, reason, pluginRoot = PLUGIN_ROOT) {
  if (!id) throw new Error(`resolve needs --id <finding id> (${WHERE_IDS})`);
  if (!reason || String(reason).trim().length < 5) throw new Error('resolve needs --reason with the user\'s words: a dismissal nobody can read the reason for is not a resolution');
  const names = list(pluginRoot).experts.map((e) => e.name);
  const general = (readJson(evidenceFile(cwd, 'review', GENERAL)) || {}).findings || [];
  const known = [...allFindings(cwd, null, names), ...general, ...rangeFindings(cwd, [...names, GENERAL])].find((f) => f.id === id);
  if (!known) throw new Error(`no recorded finding has id ${id} (${WHERE_IDS})`);
  const waivers = readWaivers(cwd);
  waivers[id] = { reason: String(reason).trim(), at: new Date().toISOString(), expert: known.expert, file: known.file, what: known.what };
  writeJson(waiversFile(cwd), waivers);
  return { id, expert: known.expert, file: known.file, what: known.what, reason: waivers[id].reason };
}

/**
 * Save the diff the experts will read, and fingerprint the tree it describes.
 * `range` is "working" (uncommitted changes) or any git range such as main..HEAD. The
 * fingerprint is always of the working tree, because the commit gate compares it with
 * the working tree at the moment of the commit.
 */
/** The short name of a diff that a review lane echoes, and the header line that holds it. */
const markerOf = (hash) => String(hash).slice(0, 16);
const markerLine = (marker) => `# uw-review-marker: ${marker}\n`;

/** The rules every expert follows, sent to the workflows under `skills._protocol` to be pasted in. */
function protocolText(pluginRoot = PLUGIN_ROOT) {
  const file = path.join(pluginRoot, 'experts', 'protocol.md');
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : '';
}

/** The added and removed lines of a diff. A changed line can look like a file header (`++ x`), so only the place says which it is. */
function countChangedLines(diff) {
  let inBody = false;
  let count = 0;
  for (const line of String(diff).split('\n')) {
    if (line.startsWith('diff --git ')) inBody = false;
    // The `+++` header ends the head of a file; a new file in the working tree has no `@@` line after it.
    else if (!inBody) inBody = line.startsWith('+++ ');
    else if (line.startsWith('+') || line.startsWith('-')) count += 1;
  }
  return count;
}

/**
 * Rule 31: the experts check rebuilds an old memory index before it takes the review hash, so that the review stays
 * current; the commit hook writes no file. `{}` when there is nothing to say, else what was done and what is left.
 */
function rebuildMemoryIndex(cwd) {
  const memory = require('../lib/memory.js');
  const warnings = [];
  let rebuilt = false;
  try {
    const state = stateLib.readState(cwd);
    const planText = state.stage === 'feature' && state.file ? fs.readFileSync(state.file, 'utf8') : '';
    const root = path.resolve(cwd, planText ? memory.rootOfPlan(planText) : '');
    if (!fs.existsSync(path.join(root, 'memory.md'))) return {};
    if (memory.workingProblems(root).some((p) => p.kind === 'index')) {
      memory.cli(['index', '--root', root], cwd, () => {}, (m) => { throw new Error(m); });
      rebuilt = true;
    }
    warnings.push(...memory.workingProblems(root).map((p) => p.text));
  } catch (err) {
    warnings.push(`the memory index could not be rebuilt: ${err.message}`);
  }
  return { ...(rebuilt ? { memoryIndex: 'rebuilt' } : {}), ...(warnings.length ? { memoryWarnings: warnings } : {}) };
}

function prepare(cwd, range = 'working', pluginRoot = PLUGIN_ROOT, { delta = false, feature = '', fromHeads = {} } = {}) {
  const memoryDone = delta && range === 'working' ? rebuildMemoryIndex(cwd) : {};
  // A run folder that is no repository has no changes of its own: only those of its repositories (below).
  const mainRepo = require('../lib/repos.js').isRepo(cwd);
  const changes = mainRepo ? workingChanges(cwd) : { diff: '', files: [], untracked: [] };
  // The experts check right after a review of the same changes: nothing to run and nothing new to record.
  const upToDate = delta && range === 'working' ? reviewUpToDate(cwd, changes, pluginRoot) : null;
  if (upToDate) return { upToDate: true, reason: upToDate.reason, hash: upToDate.hash, range, experts: upToDate.experts, ...memoryDone };
  let diff = range === 'working' ? changes.diff : mainRepo ? git(cwd, ['diff', ...DIFF_FORMAT, range]) : '';
  // A run of several repositories: one review reads the changes of all of them. Each one's diff names its files from
  // the run folder (`api/src/a.js`), as the plan does. `--feature` says which run; its run.json holds each repository's
  // commit at the start, and the commit the last review covered.
  const reposCovered = {};
  if (feature && range !== 'working') {
    let run = {};
    try {
      run = JSON.parse(fs.readFileSync(path.join(cwd, '.ultimate-workflow', 'run', feature, 'run.json'), 'utf8'));
    } catch {}
    const from = String(range).split('..')[0];
    const whole = Boolean(run.base) && (String(run.base).startsWith(from) || from.startsWith(String(run.base)));
    for (const [name, r] of Object.entries(run.repos || {})) {
      // A range that is not the whole run starts, in this repository, at the commit the caller names for it (the run
      // script: where this repository was when the review before this one was made), else at the one the last
      // recorded review covered, else at the base.
      const start = whole ? r.base : fromHeads[name] || (run.repoHeads && run.repoHeads[name]) || r.base;
      const dir = path.join(cwd, name);
      const head = git(dir, ['rev-parse', 'HEAD']).trim();
      reposCovered[name] = `${start}..${head.slice(0, 12)}`;
      const sub = git(dir, ['diff', ...DIFF_FORMAT, `--src-prefix=a/${name}/`, `--dst-prefix=b/${name}/`, `${start}..${head}`]);
      if (sub.trim()) diff += `${diff.endsWith('\n') || diff === '' ? '' : '\n'}${sub}`;
    }
  }
  // The working tree's own fingerprint is what snapshots and a changed-only check are keyed by; a range has its own.
  const workHash = sha(changes.diff);
  const hash = range === 'working' ? workHash : rangeHash(diff);
  // The header names the diff: each review lane echoes it, so a lane that read another checkout's diff shows.
  const marker = markerOf(hash);
  const diffFile = path.resolve(cwd, '.ultimate-workflow', 'review.diff');
  fs.mkdirSync(path.join(cwd, '.ultimate-workflow'), { recursive: true });
  fs.writeFileSync(diffFile, `${markerLine(marker)}${diff}`);
  writeJson(path.join(cwd, EVIDENCE, 'prepared.json'), { hash, range, at: new Date().toISOString() });
  // Computed before this tree's snapshot is saved; only the experts check (range working) narrows.
  const d = delta ? (range === 'working' ? computeDelta(cwd, changes) : { refused: 'a changed-only review needs range working' }) : null;
  // Untracked generated output (a capture's run files, a build folder) can swamp the diff the
  // experts read: 1.8 MB of it on a real install. Say so, and name the biggest, before anyone pays
  // to review it; ignoring it is the user's call.
  const heavy = untrackedHeavy(changes);
  saveSnapshot(cwd, workHash, changes.diff);
  const available = list(pluginRoot).experts;
  // The experts are chosen from the diff alone, and get the skills it selects.
  const change = parseDiff(diff);
  const experts = reviewExperts(available, change);
  // What the review-when selectors chose, before the security add: review.md names /code-review only when it is empty.
  const reviewSelected = [...experts];
  // A final review (any prepare that is not the check before a commit, `--delta`) always has security (the user,
  // 2026-12-02); the checks before a commit keep the selectors.
  if (!delta && !experts.includes('security') && available.some((e) => e.name === 'security' && e.stages.includes('review'))) experts.push('security');
  const skills = {};
  const skillProblems = [];
  for (const name of experts) {
    const sel = selectSkills(pluginRoot, name, 'review', change);
    skillProblems.push(...sel.problems);
    if (sel.skills.length > 0) skills[name] = { skills: sel.skills };
  }
  // The shared rules ride with the skills, because the workflow cannot read files (see protocolText).
  const changedLines = countChangedLines(range === 'working' ? changes.diff : diff);
  return {
    changedLines,
    // The files of the diff that was saved: for a range, the range's files, not whatever the working tree holds.
    hash, marker, range, diffFile, files: range === 'working' ? changes.files : change.files, available, experts, reviewSelected, codeReviewPointer: reviewSelected.length === 0, skills: { ...skills, _protocol: protocolText(pluginRoot) },
    ...(skillProblems.length > 0 ? { skillProblems } : {}),
    ...(d && d.delta ? { delta: d.delta, deltaFile: d.deltaFile } : {}),
    ...(d && d.refused ? { deltaRefused: d.refused } : {}),
    ...(heavy ? { untrackedHeavy: heavy } : {}),
    ...(Object.keys(reposCovered).length ? { repos: reposCovered } : {}),
    ...memoryDone,
  };
}

// ---- where a finding came from ----
//
// A review finding names its basis: a skill pasted into the prompt, the stage reference, or the
// model's own knowledge. A skill basis is checked here against the skills that were loaded and
// against the skill's text, so a run can say what the skills added and an invented citation shows.

const BASIS_KINDS = ['skill', 'reference', 'general'];
const normalise = (s) => String(s || '').toLowerCase().replace(/[`*|_]/g, ' ').replace(/\[(?:[RDTOG]|D, 2023)\]/gi, ' ').replace(/\s+/g, ' ').trim();

/** `ok`, `missing`, `malformed`, `unknown-skill`, `not-loaded`, `no-quote` or `quote-not-found`. */
function checkBasis(f, loaded, pluginRoot = PLUGIN_ROOT) {
  const basis = typeof f.basis === 'string' ? f.basis.trim() : '';
  if (!basis) return 'missing';
  const m = /^(skill|reference|general)(?::\s*(.+))?$/.exec(basis);
  if (!m) return 'malformed';
  if (m[1] === 'general') return 'ok';
  if (!m[2]) return 'malformed';
  if (m[1] === 'reference') return 'ok';
  const name = m[2].trim().split('#')[0].trim();
  let text;
  try {
    text = readSkill(pluginRoot, name).text;
  } catch {
    return 'unknown-skill';
  }
  if (!loaded.includes(name)) return 'not-loaded';
  const quote = normalise(f.basisQuote);
  if (quote.length < 15) return 'no-quote';
  return normalise(text).includes(quote) ? 'ok' : 'quote-not-found';
}


// ---- which skill files an agent opened ----

const slashed = (p) => String(p).replace(/\\/g, '/').toLowerCase();
const SKILL_NAME = '([a-z0-9][a-z0-9-]*)';

/** The skill a file path names: its last part is `experts/skills/<name>/skill.md`, with either slash and in any case. */
function skillOfPath(p) {
  const m = new RegExp(`(?:^|/)experts/skills/${SKILL_NAME}/skill\\.md$`).exec(slashed(p));
  return m ? m[1] : null;
}

/** This project's own transcripts: Claude Code's folder for the project under the user's `.claude/projects`. */
const transcriptRoot = (cwd) => path.join(os.homedir(), '.claude', 'projects', require('./usage.js').projectFolder(cwd));

/**
 * For each offer { expert, stage, skills }, the Reads of its skill files in the transcript of the agent that was
 * offered them: { expert, stage, reads: { <skill>: 0 or 1 } }, or `reads: null` when no transcript is linked. The root
 * is a parameter. A transcript is linked by its agent type and stage (the `.meta.json` beside it; a label with no
 * stage before a colon is of a review by hand) and by the skills
 * its prompt names, in a `SKILLS for this ...` header or as skill file paths, which must be the offered ones; a
 * transcript links to one offer only, and an offer that two transcripts fit gets null. A skill is read when any Read
 * names its file, however many times. Only offered skills are counted, and a file path is compared as text, never
 * opened.
 */
function scanReads(root, offers) {
  const audit = require('./audit.js');
  const { taskText } = require('./usage.js');
  const agents = audit.jsonlFiles(root).flatMap((file) => {
    const meta = readJson(file.replace(/\.jsonl$/, '.meta.json'));
    if (!meta || !meta.agentType) return [];
    const lines = audit.readLines(file).map((x) => x.j);
    const firstReply = lines.findIndex((j) => j.type === 'assistant');
    const prompts = lines.slice(0, firstReply < 0 ? lines.length : firstReply).filter((j) => j.type === 'user' && typeof (j.message && j.message.content) === 'string');
    if (prompts.length === 0) return [];
    const prompt = taskText(prompts[prompts.length - 1].message.content);
    const header = /SKILLS for this \w+ \(([^)]*)\)/.exec(prompt);
    const named = [...(header ? header[1].split(',').map((n) => n.trim().toLowerCase()) : []), ...[...slashed(prompt).matchAll(new RegExp(`experts/skills/${SKILL_NAME}/skill\\.md`, 'g'))].map((m) => m[1])];
    const read = new Set();
    for (const j of lines) {
      for (const t of audit.toolUses(j)) {
        const skill = t.name === 'Read' && t.input ? skillOfPath(t.input.file_path || '') : null;
        if (skill) read.add(skill);
      }
    }
    // The label's stage: `plan:genai` is plan. An expert labelled with its name alone (`genai`) is of /review or
    // /experts, whose labels carry no stage.
    const label = String(meta.description || '');
    const stage = label.includes(':') ? label.split(':')[0] : 'review';
    return [{ type: String(meta.agentType).replace(/^.*:/, ''), stage, named: new Set(named), read, used: false }];
  });
  return offers.map((o) => {
    const type = o.expert.startsWith('uw-') ? o.expert : `uw-expert-${o.expert}`;
    const fits = agents.filter((a) => !a.used && a.type === type && a.stage === o.stage && a.named.size === o.skills.length && o.skills.every((s) => a.named.has(s)));
    const hit = fits.length === 1 ? fits[0] : null;
    if (hit) hit.used = true;
    return { expert: o.expert, stage: o.stage, reads: hit ? Object.fromEntries(o.skills.map((s) => [s, hit.read.has(s) ? 1 : 0])) : null };
  });
}

/**
 * Per expert, from the review records: the skills loaded, the findings by basis, the findings
 * each skill led to, the skills loaded and never cited, and every basis that failed its check.
 * Also, for each expert and each skill, offered, read, cited and the rates (ledger.js measure). `reads` is the scan of
 * the offers (scanReads); with `root` the transcripts there are scanned; with neither, read is unknown. The skills
 * offered to the implementer, from the ledger's build rows, get a row beside the experts.
 */
function attribution(cwd, pluginRoot = PLUGIN_ROOT, { reads, root } = {}) {
  const experts = [];
  const offers = [];
  for (const { name } of list(pluginRoot).experts) {
    const r = readJson(evidenceFile(cwd, 'review', name));
    if (!r) continue;
    const findings = Array.isArray(r.findings) ? r.findings : [];
    const loaded = Array.isArray(r.skills) ? r.skills : [];
    const byBasis = Object.fromEntries([...BASIS_KINDS, 'missing'].map((k) => [k, 0]));
    const bySkill = Object.fromEntries(loaded.map((s) => [s, 0]));
    const problems = [];
    for (const f of findings) {
      byBasis[basisKind(f)] += 1;
      const s = basisSkill(f);
      const check = f.basisCheck || checkBasis(f, loaded, pluginRoot);
      if (s && check === 'ok') bySkill[s] = (bySkill[s] || 0) + 1;
      if (check !== 'ok') problems.push({ id: f.id, file: f.file, line: f.line, basis: f.basis || null, check });
    }
    const loadedAt = {};
    for (const st of STAGES) {
      const e = readJson(evidenceFile(cwd, st, name));
      if (e && Array.isArray(e.skills)) loadedAt[st] = e.skills;
    }
    experts.push({ expert: name, at: r.at, hash: r.hash, skillsLoaded: loaded, loadedAt, findings: findings.length, byBasis, bySkill, uncited: loaded.filter((s) => !bySkill[s]), problems });
    offers.push({ expert: name, stage: 'review', skills: loaded, cited: new Set(loaded.filter((s) => bySkill[s] > 0)) });
  }
  for (const row of require('./ledger.js').readAll(cwd)) {
    const skills = row.kind === 'run' && row.phase === 'build' && !isPasteEra(row.pluginVersion) && row.skillsLoaded ? row.skillsLoaded.build : null;
    if (Array.isArray(skills) && skills.length > 0) offers.push({ expert: 'uw-implementer', stage: 'build', skills, cited: new Set() });
  }
  const scanned = reads || (root ? scanReads(root, offers) : []);
  const taken = new Set();
  const measured = measure(offers.map((o) => {
    const i = scanned.findIndex((x, k) => !taken.has(k) && x.expert === o.expert && x.stage === o.stage);
    if (i >= 0) taken.add(i);
    return { ...o, reads: i >= 0 ? scanned[i].reads : null };
  }));
  const measuredRow = (name) => ({
    skills: Object.fromEntries(measured.skills.filter((m) => m.expert === name).map(({ expert, skill, ...counts }) => [skill, counts])),
    ...measured.experts[name],
    neverRead: measured.neverRead.filter((n) => n.expert === name).map((n) => n.skill),
  });
  const rows = experts.map((e) => ({ ...e, ...measuredRow(e.expert) }));
  if (measured.experts['uw-implementer']) rows.push({ expert: 'uw-implementer', skillsLoaded: offers.filter((o) => o.expert === 'uw-implementer').flatMap((o) => o.skills), ...measuredRow('uw-implementer') });
  return { experts: rows, perSkill: measured.perSkill };
}

/**
 * Turn a workflow result into evidence. The result must say it succeeded and carry an
 * `expertLane` for this stage; anything else records nothing, so a half-run cannot
 * leave behind a record that looks like a whole one.
 */
function record(cwd, stage, result, { pluginRoot = PLUGIN_ROOT } = {}) {
  if (!STAGES.includes(stage)) throw new Error(`unknown stage "${stage}" (expected ${STAGES.join(', ')})`);
  if (!result || result.ok !== true) throw new Error('the workflow result is not ok, so nothing was recorded');
  const lane = result.expertLane;
  if (!lane || lane.stage !== stage) throw new Error(`the workflow result has no expertLane for stage "${stage}"`);
  if (lane.skipped) throw new Error(`the expert lane was skipped (${lane.skipped}), so nothing was recorded`);

  const available = list(pluginRoot).experts.map((e) => e.name);
  const unknown = [...(lane.selected || []), ...(lane.ran || [])].filter((n) => !available.includes(n));
  if (unknown.length > 0) throw new Error(`Unknown expert(s): ${unknown.join(', ')}`);

  let hash = null;
  let reviewedRange = '';
  if (stage === 'review') {
    const prepared = readJson(path.join(cwd, EVIDENCE, 'prepared.json'));
    if (!prepared) throw new Error('no prepared.json: run `experts.js prepare` before the review, so the record says what was reviewed');
    hash = prepared.hash;
    if (prepared.range && prepared.range !== 'working') reviewedRange = prepared.range;
  }

  const at = new Date().toISOString();
  // Findings are kept only for experts that ran: an expert that failed has no review, so it has
  // no findings and no record, and the gate asks for the review again.
  // The path of the diff first, so the id is the same however the expert wrote the path.
  const identified = (f) => {
    const named = typeof f.file === 'string' ? { ...f, file: findingFile(cwd, f.file) } : f;
    return { ...named, id: findingId(named) };
  };
  const found = (lane.findings || [])
    .filter((f) => (lane.ran || []).includes(f.expert))
    .map(identified)
    .map((f) => (stage === 'review' ? { ...f, basisCheck: checkBasis(f, (lane.skillsLoaded && Array.isArray(lane.skillsLoaded[f.expert]) ? lane.skillsLoaded[f.expert] : []), pluginRoot) } : f));
  // A changed-only review: the expert saw only `delta.files`, so its findings on every other file
  // carry forward from the review it builds on, with their ids (and so their waivers). That base
  // must be exactly the review the delta was computed from, or nothing is recorded.
  const delta = stage === 'review' && lane.delta && Array.isArray(lane.delta.experts) ? lane.delta : null;
  const carried = {};
  if (delta) {
    const seen = new Set([...(delta.files || []), ...(delta.removed || [])]);
    for (const name of delta.experts.filter((n) => (lane.ran || []).includes(n))) {
      const prev = readJson(evidenceFile(cwd, 'review', name));
      if (!prev || prev.hash !== delta.base) throw new Error(`${name}'s review on record is not the one this changed-only review builds on (${String(delta.base).slice(0, 12)}), so nothing was recorded; run the experts check again`);
      // An older record may hold the path as the expert gave it: compare the path of the diff. The carried
      // finding keeps its id, so a dismissal of it still applies.
      carried[name] = (prev.findings || []).filter((f) => !seen.has(findingFile(cwd, f.file))).map((f) => ({ ...f, carriedFrom: delta.base }));
    }
  }
  // An expert with no finding in the review a changed-only review builds on did not look again: its review carries to these
  // changes, marked as such. It must be exactly the review the delta was computed from.
  const quiet = delta && Array.isArray(delta.quiet) ? delta.quiet.filter((n) => !(lane.ran || []).includes(n)) : [];
  for (const name of quiet) {
    const prev = readJson(evidenceFile(cwd, 'review', name));
    if (!prev || prev.hash !== delta.base || (prev.findings || []).length > 0) throw new Error(`${name}'s review on record is not a review with no finding of ${String(delta.base).slice(0, 12)}, so nothing was recorded; run the experts check again`);
  }
  for (const name of quiet) {
    const prev = readJson(evidenceFile(cwd, 'review', name));
    writeJson(evidenceFile(cwd, stage, name), { ...prev, at, hash, findings: [], delta: { base: delta.base, files: delta.files || [], removed: delta.removed || [], chain: Number(delta.chain) || 1, carried: 'no finding in the review it builds on, so it did not look again' } });
  }
  for (const name of lane.ran || []) {
    const mine = found.filter((f) => f.expert === name).concat(carried[name] || []);
    const narrowed = delta && delta.experts.includes(name);
    writeJson(reviewedRange ? rangeEvidenceFile(cwd, hash, name) : evidenceFile(cwd, stage, name), {
      stage,
      name,
      at,
      hash,
      ...(reviewedRange ? { range: reviewedRange } : {}),
      failedElsewhere: (lane.failed || []).length > 0,
      skills: lane.skillsLoaded && Array.isArray(lane.skillsLoaded[name]) ? lane.skillsLoaded[name] : [],
      ...(stage === 'review' ? { findings: mine, concerns: (Array.isArray(lane.concerns) ? lane.concerns : []).filter((c) => c && c.expert === name) } : {}),
      ...(narrowed ? { delta: { base: delta.base, files: delta.files || [], removed: delta.removed || [], chain: Number(delta.chain) || 1 } } : {}),
    });
  }
  // The mark of the working tree's last review (a changed-only check narrows from it); a range review leaves it alone.
  if (stage === 'review' && !reviewedRange) writeJson(evidenceFile(cwd, 'review', '_recheck'), { hash, final: lane.selected || [], at });
  const all = found.concat(...Object.values(carried));
  const waivers = readWaivers(cwd);
  const open = all.filter((f) => blocking(f) && !waivers[f.id]);
  // Which findings of this result the user dismissed (`resolve`), for the run's own review: it cannot make an id itself.
  // `index` is the place of the finding in the result, and file and line are as the result wrote them.
  const dismissed = (lane.findings || []).flatMap((f, index) => {
    const waiver = (lane.ran || []).includes(f.expert) ? waivers[identified(f).id] : null;
    return waiver ? [{ index, file: f.file, line: f.line, reason: waiver.reason }] : [];
  });
  // The blocking findings of the general lenses, with their ids by the same rule (the lens stands where the expert does).
  const general = (stage === 'review' && Array.isArray(lane.general) ? lane.general : [])
    .map((f, index) => ({ index, f, kept: identified(f) }))
    .filter((x) => blocking(x.f));
  const answered = Array.isArray(lane.generalRan) ? lane.generalRan : [];
  if (stage === 'review' && (general.length > 0 || answered.length > 0)) {
    const file = reviewedRange ? rangeEvidenceFile(cwd, hash, GENERAL) : evidenceFile(cwd, stage, GENERAL);
    const earlier = readJson(file);
    // A lens that was not asked, or returned nothing, may be the only one that finds its earlier blocker, so that stays.
    const kept = earlier && earlier.hash === hash && Array.isArray(earlier.findings) ? earlier.findings.filter((f) => !answered.includes(f.expert)) : [];
    const findings = [...new Map([...kept, ...general.map((x) => x.kept)].map((f) => [f.id, f])).values()];
    writeJson(file, { stage, name: GENERAL, at, hash, ...(reviewedRange ? { range: reviewedRange } : {}), findings });
  }
  const generalAnswers = general.map(({ index, f, kept }) => ({ index, id: kept.id, file: f.file, line: f.line, ...(waivers[kept.id] ? { reason: waivers[kept.id].reason } : {}) }));
  const basisProblems = found.filter((f) => f.basisCheck && f.basisCheck !== 'ok').map((f) => `${f.id} ${f.expert} ${f.file}:${f.line}: basis ${f.basis ? `"${f.basis}"` : '(none)'} is ${f.basisCheck}`);
  const concerns = stage === 'review' ? (Array.isArray(lane.concerns) ? lane.concerns.filter((c) => c && (lane.ran || []).includes(c.expert)) : []) : [];
  return { stage, recorded: [...(lane.ran || []), ...quiet], ...(quiet.length ? { carriedReviews: quiet } : {}), failed: lane.failed || [], hash, findings: found.length, open, ...(dismissed.length > 0 ? { dismissed } : {}), ...(generalAnswers.length > 0 ? { general: generalAnswers } : {}),...(stage === 'review' ? { concerns: concerns.length, ...(concerns.length > 0 ? { concernList: concerns } : {}) } : {}), ...(basisProblems.length > 0 ? { basisProblems } : {}) };
}

/**
 * The memory check of a commit (lib/memory.js): { added, existing } of the memory in the plan's
 * memory_root, when the commit touches a file of it; undefined otherwise. { error } when the memory could not
 * be read, which the commit decision lists as missing.
 */
function memoryEvidence(cwd, planFile, files) {
  try {
    const memory = require('../lib/memory.js');
    const rootDir = path.resolve(cwd, planFile ? memory.rootOfPlan(fs.readFileSync(path.resolve(cwd, planFile), 'utf8')) : '');
    const prefix = path.relative(cwd, rootDir).split(path.sep).filter(Boolean).map((d) => `${d}/`).join('');
    if (!fs.existsSync(rootDir) || !files.some((f) => f.startsWith(prefix) && memory.inScope(f.slice(prefix.length)))) return undefined;
    const lines = (args) => git(rootDir, args).split(/\r?\n/).filter(Boolean);
    // `all` and `at` (every tracked path from the repository top, and where the root sits in it) let a link that leaves the root be looked up at HEAD.
    const atHead = hasHead(cwd) ? { names: lines(['ls-tree', '-r', '--name-only', 'HEAD']), all: lines(['ls-tree', '-r', '--name-only', '--full-tree', 'HEAD']), at: lines(['rev-parse', '--show-prefix'])[0] || '', show: (f) => git(rootDir, ['show', `HEAD:./${f}`]) } : null;
    return memory.commitProblems(rootDir, atHead);
  } catch (err) {
    // The memory could not be read at all (a malformed index, say): that is reported, not allowed silently.
    return { added: [], existing: [], error: String((err && err.message) || err).split(/\r?\n/)[0] };
  }
}

// ---- the last full test run (G7) ----

/** How the commit check names the runner: forward slashes work for node on every OS. */
const verifyScript = (pluginRoot = PLUGIN_ROOT) => `node "${path.join(pluginRoot, 'hooks', 'verify.js').split(path.sep).join('/')}"`;

const RECORD_FILE = path.join('.ultimate-workflow', 'verify.json');
/**
 * The last full run's record. A file that is absent is null (never run). A file that exists and cannot be
 * read as a record (half-written, a directory) is null with a `problem`, so the check says why instead of
 * pretending no run happened.
 */
function readFullRecord(cwd) {
  const file = path.join(cwd, RECORD_FILE);
  if (!fs.existsSync(file)) return { record: null };
  try {
    const record = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!record || typeof record !== 'object') return { record: null, problem: 'verify.json does not hold a record' };
    return { record };
  } catch (err) {
    return { record: null, problem: `verify.json could not be read (${err.code || err.message})` };
  }
}

/** The user's override of the full-run check (verify.js --override), or null. */
function readOverride(cwd) {
  try {
    const o = JSON.parse(fs.readFileSync(path.join(cwd, '.ultimate-workflow', OVERRIDE_FILE), 'utf8'));
    return o && typeof o === 'object' ? o : null;
  } catch {
    return null;
  }
}

/** The commit `cwd` is at, or '' when git cannot say (a repository with no commit yet). */
function headOf(cwd) {
  try {
    return git(cwd, ['rev-parse', 'HEAD']).trim();
  } catch {
    return '';
  }
}

/** The test and check commands of a plan (the pointed plan when none is given), `repo` for another repository's keys. */
function planCommands(cwd, planFile = '', repo = '') {
  let data = {};
  try {
    const file = planFile ? path.resolve(cwd, planFile) : stateLib.readState(cwd).file;
    data = file ? stateLib.parseFrontMatter(fs.readFileSync(path.resolve(cwd, file), 'utf8')).data : {};
  } catch {}
  const key = (k) => (repo ? `${k}@${repo}` : k);
  return { test: String(data[key('test_command')] || '').trim(), check: String(data[key('check_command')] || '').trim() };
}

/** The last run of the related tests (hooks/verify.js recordRelated), or null. Read only for a card of the unattended run. */
function readRelatedRecord(cwd) {
  try {
    const record = JSON.parse(fs.readFileSync(path.join(cwd, '.ultimate-workflow', 'verify-related.json'), 'utf8'));
    return record && typeof record === 'object' ? record : null;
  } catch {
    return null;
  }
}

/**
 * What the full-suite check needs: the fingerprint of the changes and the last full run's record, or
 * the reason none applies. Computed here once; hooks/verify.js `fullEvidence` and the status report
 * call it too, so "fresh, stale, never, failed" has one source. A merge is judged on the tree it will
 * commit, not on its combined diff (which is empty for a clean merge whose tree was never tested).
 * `planFile` makes the fingerprint use that plan's volatile_paths, not the pointed plan's.
 */
function testsEvidence(cwd, changes = workingChanges(cwd), planFile = '', commands = null, { run = false } = {}) {
  const { ALWAYS_FULL } = require('../hooks/lib/selection.js');
  const onlyDocs = (files) => files.every((f) => gates.isDocPath(f) && !ALWAYS_FULL.some((re) => re.test(f)));
  const withRecord = () => {
    const { record, problem } = readFullRecord(cwd);
    const hash = testFingerprint(cwd, planFile);
    const head = headOf(cwd);
    const found = readOverride(cwd);
    const own = commands || planCommands(cwd, planFile);
    // The override is for commits by hand only: the unattended run never counts it, and says that it found one.
    const override = run ? null : found;
    const coverage = fullRunCovers({ record, problem, hash, head, testCommand: own.test, checkCommand: own.check, override });
    const ignored = run && found ? fullRunCovers({ hash, head, testCommand: own.test, override: found }).overridden : '';
    return { hash, head, record, ...(problem ? { problem } : {}), ...(override ? { override } : {}), ...(ignored ? { ignoredOverride: ignored } : {}), coverage };
  };
  if (changes.merge) {
    const m = changes.merge;
    if (m.tree === m.headTree || m.vsHead.length === 0) return { skip: 'a merge that changes nothing in the tree' };
    if (onlyDocs(m.vsHead)) return { skip: 'only documentation changed' };
    return withRecord();
  }
  if (changes.files.length === 0) return { skip: 'nothing to commit' };
  // `requirements.txt` ends in a documentation extension and still changes what the tests run against.
  if (onlyDocs(changes.files)) return { skip: 'only documentation changed' };
  return withRecord();
}

/** The tests part of the commit evidence: feature work with a test_command in the plan it was given. */
function testsPart(cwd, planFile, changes, options) {
  if (options.stage !== 'feature' || !planFile) return undefined;
  let command;
  let check;
  try {
    const data = stateLib.parseFrontMatter(fs.readFileSync(path.resolve(cwd, planFile), 'utf8')).data;
    command = data.test_command;
    check = data.check_command;
  } catch (err) {
    // The plan cannot be read, so the test command is unknown. The confirmation item says so too.
    return { command: '', script: options.script || '', unreadable: `the plan could not be read (${err.code || err.message})` };
  }
  // No command to run the full suite with: a commit that needs a full run is refused; one that needs none
  // (documentation only, nothing to commit) still comes back with its skip.
  // A card of the unattended run is committed on a passing run of its related tests; the run makes the full run once, after all the cards.
  const atEnd = options.fullAtEnd ? { fullAtEnd: true, related: readRelatedRecord(cwd) } : {};
  const own = options.run ? atEnd : { ...atEnd, ...handTests(cwd, String(command || ''), planFile) };
  const commands = { test: String(command || '').trim(), check: String(check || '').trim() };
  if (!command) return { command: '', noCommand: true, script: options.script || '', ...own, ...testsEvidence(cwd, changes, planFile, commands, { run: Boolean(options.run) }) };
  return { command: String(command), script: options.script || '', ...own, ...testsEvidence(cwd, changes, planFile, commands, { run: Boolean(options.run) }) };
}

/** What only a commit by hand is told of the tests: whether related tests ran, and the old failures on record (rule 9). */
function handTests(cwd, command, planFile) {
  const verify = require('../hooks/verify.js');
  const record = verify.readBaseline(cwd);
  const applies = verify.baselineApplies(record, cwd, command.trim(), path.basename(planFile));
  return { related: readRelatedRecord(cwd), ...(applies && record.failures.length > 0 ? { old: record.failures } : {}) };
}

/** The confirmation part: the confirmation still stands for the plan (feature work, the plan it was given). */
function confirmationPart(cwd, planFile, options) {
  if (options.stage !== 'feature' || !planFile) return undefined;
  try {
    const text = fs.readFileSync(path.resolve(cwd, planFile), 'utf8');
    const c = checkConfirmed(text, { atCommit: true, readFile: readerIn(cwd) });
    if (!c.ok) return { ok: false, missing: c.missing, reason: c.reason };
    // Rule 1: the commit shows that the agent judged the work small, and whether the user was asked.
    const light = confirmLib.isLight(text) ? { light: { asked: stateLib.parseFrontMatter(text).data.plan_confirmed === true } } : {};
    return { ok: true, settingsChanged: c.settingsChanged || [], ...light };
  } catch (err) {
    return { error: `the plan could not be read (${err.code || err.message})` };
  }
}

/**
 * What the commit decision needs, gathered once. `options`: { stage: 'feature', script } (adds the confirmation and full-suite parts; the hook, card-commit,
 * status and `check` pass it), { staleIndexOk } (a stale memory index is regenerated by the caller),
 * { run } (card-commit: the run's own levels of lib/holds.js apply; without it the commit is judged as work by hand),
 * { fullAtEnd } (card-commit of the unattended run: a passing run of the related tests covers the card).
 *
 * Each guarantee is read on its own, so one failure cannot switch the others off: a guarantee whose
 * evidence cannot be read comes back with an error of its own, and the decision lists it as missing. Only
 * a failure to look at the working tree at all (a git error) is `couldNotCheck`.
 */
function commitEvidence(cwd, planFile, pluginRoot = PLUGIN_ROOT, options = {}) {
  let changes;
  try {
    changes = workingChanges(cwd, planFile);
  } catch (err) {
    return { couldNotCheck: `the working tree could not be inspected (${err.message})` };
  }
  try {
    const experts = list(pluginRoot).experts;
    const available = experts.map((e) => e.name);
    // The memory check runs before the skips below: a commit of memory files alone is documentation only.
    let memory = memoryEvidence(cwd, planFile, changes.files);
    let staleIndex = false;
    // Rule 31: an old index is rebuilt by the caller, also one that was already old at HEAD.
    if (memory && options.staleIndexOk && !memory.error && [...memory.added, ...memory.existing].some((p) => p.kind === 'index')) {
      staleIndex = true;
      const rest = (list) => list.filter((p) => p.kind !== 'index');
      memory = { added: rest(memory.added), existing: rest(memory.existing) };
    }
    const tests = testsPart(cwd, planFile, changes, options);
    const confirmation = confirmationPart(cwd, planFile, options);
    const wrap = (ev) => ({ ...ev, ...(options.run ? { run: true } : {}), ...(options.deferExperts ? { expertsDeferred: true } : {}),...(memory ? { memory } : {}), ...(tests ? { tests } : {}), ...(confirmation ? { confirmation } : {}), ...(staleIndex ? { staleIndex } : {}) });
    if (available.length === 0) return wrap({ skip: 'no experts are installed' });
    if (changes.files.length === 0) return wrap({ skip: changes.merge ? 'a merge that adds nothing beyond its parents' : 'nothing to commit' });
    // A documentation-only change is skipped unless a selector names it (security names agent instruction files).
    if (changes.files.every((f) => gates.isDocPath(f)) && reviewExperts(experts, parseDiff(changes.diff)).length === 0) return wrap({ skip: 'only documentation changed' });

    const records = {};
    for (const name of available) {
      const r = readJson(evidenceFile(cwd, 'review', name));
      if (r && r.hash) records[name] = r.hash;
    }
    const hash = sha(changes.diff);
    // The same set the review is given, from the same diff (reviewExperts).
    const required = reviewExperts(experts, parseDiff(changes.diff));
    const current = allFindings(cwd, hash, available).filter((f) => f.current && !f.waived);
    const others = current.filter((f) => !blocking(f));
    return wrap({ hash, records, required, available, open: current.filter(blocking), ...(others.length > 0 ? { others } : {}) });
  } catch (err) {
    return { couldNotCheck: `the commit evidence could not be gathered (${err.message})` };
  }
}

/**
 * What the commit decision needs for a commit that holds the plan file alone (`commit-plan`): the confirmation and the
 * memory. The other changes of the folder are not in that commit, so no test run and no review is asked for them.
 */
function planCommitEvidence(cwd, planFile) {
  try {
    const rel = path.relative(cwd, path.resolve(cwd, planFile)).split(path.sep).join('/');
    const memory = memoryEvidence(cwd, planFile, [rel]);
    return { planOnly: true, confirmation: confirmationPart(cwd, planFile, { stage: 'feature' }), ...(memory ? { memory } : {}) };
  } catch (err) {
    return { couldNotCheck: `the commit evidence could not be gathered (${err.message})` };
  }
}

// ---- phase scripts with their arguments built in ----

/**
 * The shared sections of the phase scripts: lib/phase-shared.js holds them between `// @@section <name>` and
 * `// @@end <name>` lines. Read from the plugin only, never from the project.
 */
function sharedSections(pluginRoot) {
  // The sections of lib/phase-shared.js, and the code a phase script shares with the commands, marked where it lives.
  const text = [['lib', 'phase-shared.js'], ['experts', 'cards.js'], ['experts', 'needs.js'], ['lib', 'confirm.js'], ['lib', 'blocking.js']].map((p) => path.join(pluginRoot, ...p)).filter((f) => fs.existsSync(f)).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  const out = {};
  let key = null;
  let body = [];
  for (const line of text.split(/\r?\n/)) {
    const open = /^\/\/ @@section ([a-z-]+)\s*$/.exec(line);
    const close = /^\/\/ @@end ([a-z-]+)\s*$/.exec(line);
    if (open) {
      key = open[1];
      body = [];
    } else if (close && close[1] === key) {
      out[key] = body.join('\n');
      key = null;
    } else if (key) body.push(line);
  }
  // `hold-words` is not written in that file: it is the agent words of each row of lib/holds.js, the one home of them.
  const { ROWS } = require(path.resolve(pluginRoot, 'lib', 'holds.js'));
  out['hold-words'] = `const HOLD_WORDS = ${JSON.stringify(Object.fromEntries(ROWS.map((r) => [r.rule, r.agent])))}`;
  return out;
}

/**
 * The runnable text of a phase script: phases/<name>.js with each `// @shared <name>` line replaced by that
 * section of lib/phase-shared.js. The one function that builds it, called by stageScript (what users run) and
 * by the test loader (so tests run what users run). A phase script cannot import, so this is how code is shared.
 */
function assemblePhase(pluginRoot, phaseName) {
  const src = path.join(pluginRoot, 'phases', `${phaseName}.js`);
  const text = fs.readFileSync(src, 'utf8');
  const sections = sharedSections(pluginRoot);
  return text.replace(/^[ \t]*\/\/ @shared ([a-z-]+)[ \t]*(\r?)$/gm, (m, key, cr) => {
    if (!(key in sections)) throw new Error(`phases/${phaseName}.js asks for the shared section "${key}", which lib/phase-shared.js does not have`);
    return sections[key] + cr;
  });
}

// The Workflow tool loads a scriptPath only from a folder the session can read, never from
// the plugin's install folder, and a model that passes args has to type them out: 30-300 KB
// of skill text per phase. So the command writes a copy of the phase script into the
// project, with the arguments already inside, and runs that by path. The JSON goes from
// file to file untouched; nothing is retyped.
function stageScript(pluginRoot, cwd, phaseName, { argsFile = '', files = [], merges = [] } = {}) {
  const src = path.join(pluginRoot, 'phases', `${phaseName}.js`);
  if (!/^[a-z]+$/.test(phaseName) || !fs.existsSync(src)) throw new Error(`no phase script phases/${phaseName}.js`);
  const readJson = (p) => readJsonFile(cwd, p);
  const args = { expertsDir: path.join(pluginRoot, 'experts') };
  for (const p of merges) {
    const v = readJson(p);
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(`${p} must hold a JSON object to merge`);
    Object.assign(args, v);
  }
  for (const spec of files) {
    const at = spec.indexOf('=');
    if (at < 1) throw new Error(`--file needs key=path, got "${spec}"`);
    args[spec.slice(0, at)] = readJson(spec.slice(at + 1));
  }
  if (argsFile) {
    const v = readJson(argsFile);
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(`${argsFile} must hold a JSON object`);
    Object.assign(args, v);
  }
  // The longest time a test run may take in the foreground is the host's setting. Read here, because a phase script has
  // no `process`; only the two phases with the build loop use it.
  const timeout = String(process.env.BASH_MAX_TIMEOUT_MS || '');
  if ((phaseName === 'run' || phaseName === 'build') && /^[1-9]\d*$/.test(timeout)) args.testTimeoutMs = Number(timeout);
  // The run files of one plan have a folder of their own: the run's is that of its feature, and a phase by hand writes
  // beside its arguments file when that is in such a folder. A refused folder stops before anything is written.
  const { FEATURE, featureDir } = require('../lib/run-folder.js');
  const runRoot = path.join(cwd, '.ultimate-workflow', 'run');
  const beside = argsFile ? path.relative(runRoot, path.dirname(path.resolve(cwd, argsFile))) : '';
  const own = phaseName === 'run' ? String(args.feature || '') : FEATURE.test(beside) ? beside : '';
  const dir = own ? featureDir(cwd, own) : runRoot;
  // The tests phase writes one section for each card of the plan.
  if (phaseName === 'tests' && typeof args.plan === 'string' && args.cards === undefined) {
    try {
      args.cards = require('./cards.js').parseCards(fs.readFileSync(path.resolve(cwd, args.plan), 'utf8')).map((c) => ({ name: c.name, title: c.title || '' }));
    } catch {}
  }
  // The plan text without a Tests section: the phase checks the merged section against it.
  if (phaseName === 'tests' && typeof args.plan === 'string' && args.planText === undefined) {
    try {
      const all = fs.readFileSync(path.resolve(cwd, args.plan), 'utf8').split(/\r?\n/);
      const tests = require('./needs.js').testsRange(all);
      args.planText = (tests ? [...all.slice(0, tests.start - 1), ...all.slice(tests.end)] : all).join('\n');
    } catch {}
  }
  // The one file with the project's Gotchas: AGENTS.md, else CLAUDE.md (a bootstrapped CLAUDE.md is only a stub).
  if (phaseName === 'plan' || phaseName === 'harvest' || phaseName === 'run') {
    args.gotchasFile = ['AGENTS.md', 'CLAUDE.md'].find((f) => fs.existsSync(path.resolve(cwd, f))) || 'AGENTS.md';
  }
  // Which project files exist, so a plan reader starts only when it has something to read.
  if (phaseName === 'plan') {
    const at = (p) => fs.existsSync(path.resolve(cwd, p));
    let top = [];
    let topics = [];
    try {
      top = fs.readdirSync(cwd);
      topics = fs.readdirSync(path.resolve(cwd, 'memory')).filter((f) => f.endsWith('.md'));
    } catch {}
    args.projectFiles = {
      docs: ['PRD.md', 'CLAUDE.md', 'AGENTS.md', 'ROADMAP.md', 'progress.md'].filter(at),
      readme: top.some((f) => /^readme(\.[a-z]+)?$/i.test(f)),
      memory: at('memory.md') || topics.length > 0,
    };
  }
  // The model for the agents that only search and read (plan readers, harvest gatherers).
  if (phaseName === 'plan' || phaseName === 'harvest') {
    const reader = process.env.ULTIMATE_WORKFLOW_READER_MODEL;
    if (typeof reader === 'string' && reader.trim()) args.readerModel = reader.trim();
    else delete args.readerModel;
  }
  // A model named in the arguments file wins; the environment only fills in when there is none.
  const modelFromEnv = (envName, key) => {
    const v = process.env[envName];
    if (args[key] === undefined && typeof v === 'string' && v.trim()) args[key] = v.trim();
  };
  if (phaseName === 'build') modelFromEnv('ULTIMATE_WORKFLOW_BUILD_MODEL', 'implementerModel');
  if (typeof args.plan === 'string') {
    try {
      stateLib.setActivePlan(cwd, args.plan);
    } catch {}
  }
  if (phaseName === 'run') Object.assign(args, runArgs(pluginRoot, cwd, args));
  // The command that runs the autopilot steps, with the path written in here so no model types it.
  if (phaseName === 'harvest') args.cli = `node "${path.join(pluginRoot, 'experts', 'experts.js').replace(/\\/g, '/')}"`;
  if (phaseName === 'build' || phaseName === 'run') {
    if (phaseName === 'run') {
      modelFromEnv('ULTIMATE_WORKFLOW_BUILD_MODEL', 'implementerModel');
      modelFromEnv('ULTIMATE_WORKFLOW_RUNNER_MODEL', 'runnerModel');
    }
    delete args.verify;
    delete args.mainTests;
    let planRel = typeof args.plan === 'string' ? args.plan : '';
    let data = {};
    try {
      if (planRel) data = stateLib.parseFrontMatter(fs.readFileSync(path.resolve(cwd, planRel), 'utf8')).data;
    } catch {}
    // Arguments that name no plan: the active plan is the one the gates already follow.
    if (!planRel) {
      try {
        const active = stateLib.readState(cwd);
        if (active.stage === 'feature' && active.file) {
          planRel = path.relative(cwd, active.file);
          data = active.data;
        }
      } catch {}
    }
    // The build's rounds run the related tests and one full run at green, through the plugin's verify.js. The
    // path is chosen here so a model never types it (a Windows path would reach JSON with bare backslashes).
    // A plan of several repositories may give each its own command (`test_command@<folder>`) and none to the folder
    // itself, as a workspace folder that is no repository must: the run still tests through verify.js, with --repo,
    // and `mainTests: false` says that the folder has no suite of its own (the Cortex M0b plan, 2026-12-11).
    const ownCommand = Boolean(String(data.test_command || '').trim());
    const repoCommand = Object.keys(data).some((k) => /^test_command@./.test(k) && String(data[k] || '').trim());
    if (ownCommand || (phaseName === 'run' && repoCommand)) {
      const fwd = (p) => p.replace(/\\/g, '/');
      args.verify = `node "${fwd(path.join(pluginRoot, 'hooks', 'verify.js'))}" --plan "${fwd(planRel)}"`;
      if (!ownCommand) args.mainTests = false;
    }
  }
  // Workflow agents start in the session's first folder, which can be another checkout: every path an agent is given
  // is absolute, from the folder this command ran in. The run's own commands take its plan as given; the run
  // resolves what its agents read from `root`.
  if (phaseName === 'run') args.root = path.resolve(cwd);
  else {
    const abs = (p) => (typeof p === 'string' && p && !path.isAbsolute(p) ? path.resolve(cwd, p) : p);
    for (const k of ['diffFile', 'deltaFile', 'plan']) if (k in args) args[k] = abs(args[k]);
    if (Array.isArray(args.files)) args.files = args.files.map(abs);
  }
  const text = assemblePhase(pluginRoot, phaseName);
  const meta = /^export const meta = \{[\s\S]*?^\}\r?\n/m.exec(text);
  if (!meta || meta.index !== 0) throw new Error(`phases/${phaseName}.js does not start with its meta block`);
  const head = meta[0];
  const body = text.slice(head.length);
  const out = [
    head,
    `// Written by experts.js script from phases/${phaseName}.js, with its arguments built in. Do not edit;`,
    '// run the command again instead. Arguments passed to the Workflow call win over these.',
    `const EMBEDDED_ARGS = ${JSON.stringify(args)}`,
    'return await (async (args) => {',
    body,
    "})(Object.assign({}, EMBEDDED_ARGS, args && typeof args === 'object' && !Array.isArray(args) ? args : {}))",
    '',
  ].join('\n');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${phaseName}.js`);
  fs.writeFileSync(file, out);
  const skills = args.skills && typeof args.skills === 'object' && !Array.isArray(args.skills) ? args.skills : null;
  const skillNames = skills
    ? Object.fromEntries(Object.entries(skills).filter(([k, v]) => k !== '_protocol' && Array.isArray(v)).map(([k, v]) => [k, v.map((s) => s && s.name)]))
    : null;
  return { scriptPath: file, bytes: Buffer.byteLength(out), keys: Object.keys(args).sort(), skills: skillNames, skillProblems: args.skillProblems || [] };
}

/**
 * What the autopilot run's script needs, worked out here because the script can read nothing
 * For each card of the plan: its fields, its context pack and preflight
 * (`pack`), its build briefs and the review skills of the experts that may check it, both chosen
 * from the card's planned files and text (the card's diff does not exist yet), and the experts it is
 * held to. Skill paths go once into `skillPointers` and their when-lines into `skillWhen`; cards name them. `args` holds plan, feature and
 * an optional resume ({ card, testFiles, reason } or { all: true }).
 */
function runArgs(pluginRoot, cwd, args) {
  const autopilot = require('./autopilot.js');
  const cardsLib = require('./cards.js');
  if (typeof args.plan !== 'string' || !args.plan) throw new Error('script --phase run needs "plan" in the arguments file');
  if (typeof args.feature !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(args.feature)) throw new Error('script --phase run needs "feature" (letters, digits, dot, dash, underscore) in the arguments file');
  const planText = fs.readFileSync(path.resolve(cwd, args.plan), 'utf8');
  const available = list(pluginRoot).experts;
  const all = cardsLib.parseCards(planText);
  if (all.length === 0) throw new Error(`${args.plan} has no ## Cards section: the run builds cards (add them with experts.js card-add)`);
  // The run's base is where uw/run/<feature> started, kept for a resumed run so the review still covers every card.
  const runFile = path.join(cwd, '.ultimate-workflow', 'run', args.feature, 'run.json');
  let base = '';
  let runSaved = {};
  try {
    runSaved = JSON.parse(fs.readFileSync(runFile, 'utf8'));
    base = runSaved.base || '';
  } catch {}
  if (!base) {
    // A run folder that is no repository (a workspace of several) has no base of its own: `none`. Its repositories
    // keep their own bases in run.json.
    base = require('../lib/repos.js').isRepo(cwd) ? git(cwd, ['rev-parse', 'HEAD']).trim() : 'none';
    fs.mkdirSync(path.dirname(runFile), { recursive: true });
    // What run-start recorded there (the other repositories of the plan and their bases) is kept.
    fs.writeFileSync(runFile, `${JSON.stringify({ ...runSaved, base, plan: args.plan, feature: args.feature, at: new Date().toISOString() }, null, 2)}\n`);
  }
  const skillPointers = {};
  const skillWhen = {};
  const keep = (skills) => skills.map((s) => {
    skillPointers[s.name] = s.path;
    skillWhen[s.name] = s.when;
    return s.name;
  });
  // A card run again within the plan (--resume without --accept on a held card) starts from its
  // tests, so it gets a plain pack, not one that needs a parked diagnosis.
  const resumeCard = args.resume && typeof args.resume.card === 'string' && !args.resume.rerun ? args.resume.card : '';
  const gone = cardsLib.goneCards(all);
  const cards = all.map((c) => {
    const ownSection = autopilot.sections(planText).find((h) => /^card\s/i.test(h.title) && new RegExp(`^card\\s+${c.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9])`, 'i').test(h.title));
    const tests = autopilot.testSection(planText, c.name, all.length);
    const slice = (h) => (h ? planText.split(/\r?\n/).slice(h.start - 1, h.end).join('\n') : '');
    const text = [cardsLib.cardText(c), slice(ownSection), slice(tests)].filter(Boolean).join('\n');
    const change = { files: [...new Set([...planPaths(text), ...c.paths.filter((p) => !p.includes('*'))])], text };
    const b = briefs(pluginRoot, { planText: text }).briefs.map((x) => ({ name: x.name, text: x.text, role: x.role, skills: keep(x.skills || []) }));
    const reviewSkills = {};
    for (const e of available.filter((x) => x.stages.includes('review'))) {
      const sel = selectSkills(pluginRoot, e.name, 'review', change);
      if (sel.skills.length) reviewSkills[e.name] = keep(sel.skills);
    }
    let preflight;
    if (c.committed) preflight = { ok: true, skipped: 'committed' };
    else if (gone.has(c.name)) preflight = { ok: true, skipped: 'dropped' };
    else {
      try {
        preflight = autopilot.pack(cwd, { plan: args.plan, card: c.name, feature: args.feature, resume: resumeCard === c.name });
      } catch (err) {
        preflight = { ok: false, reason: `missing input: ${err.message}` };
      }
    }
    return { name: c.name, title: c.title, paths: c.paths, depends: c.depends || [], carried: c.carried, briefs: b, reviewSkills, preflight, ...(Array.isArray(args.verifyCards) && args.verifyCards.includes(c.name) ? { verify: true } : {}), ...(c.committed ? { committed: c.committed } : {}), ...(c.parked ? { parked: c.parked } : {}), ...(c.parked && c.decision ? { decision: true } : {}), ...(cardsLib.statusKind(c.status) === 'dropped' ? { dropped: true, dropReason: String(c.status).replace(/^dropped;?\s*/, '') } : {}) };
  });
  const fwdPath = (p) => p.replace(/\\/g, '/');
  return {
    base,
    cards,
    skillPointers,
    skillWhen,
    available,
    protocol: protocolText(pluginRoot),
    cli: `node "${fwdPath(path.join(pluginRoot, 'experts', 'experts.js'))}"`,
    command: stateLib.parseFrontMatter(planText).data.test_command || '',
  };
}

/** card-add: the plan with one more card written. Throws the refusal; the caller prints it. */
function cardAdd(o) {
  if (!o.plan) throw new Error('card-add needs --plan');
  const cardsLib = require('./cards.js');
  const file = path.resolve(o.cwd, o.plan);
  const text = fs.readFileSync(file, 'utf8');
  const carried = String(o.carried || '').split(';').map((s) => s.trim()).filter(Boolean);
  const next = cardsLib.addCard(text, {
    name: o.name,
    title: o.title,
    // Reviewers and builds often name files by absolute path; one inside the project is taken as
    // relative to it. One outside it still reaches addCard's refusal unchanged.
    paths: String(o.paths || '').split(',').map((s) => s.trim()).filter(Boolean).map((p) => {
      if (!path.isAbsolute(p)) return p;
      const rel = path.relative(path.resolve(o.cwd), path.resolve(p));
      return rel && !path.isAbsolute(rel) && !rel.split(/[\\/]/).includes('..') ? rel.replace(/\\/g, '/') : p;
    }),
    carried,
    depends: String(o.depends || '').split(',').map((s) => s.trim()).filter(Boolean),
  });
  fs.writeFileSync(file, next);
  return { ok: true, plan: o.plan, card: cardsLib.findCard(next, o.name) };
}

// ---- command line ----

function fail(message) {
  process.stderr.write(`experts.js: ${message}\n`);
  process.exit(2);
}

// Each flag sets one option: a flag with a value, or a switch (`--append`).
const VALUE_FLAGS = {
  '--plan': 'plan', '--stage': 'stage', '--id': 'id', '--reason': 'reason', '--range': 'range', '--plugin-root': 'pluginRoot', '--cwd': 'cwd',
  '--phase': 'phase', '--section': 'section', '--card': 'card', '--name': 'name', '--title': 'title', '--paths': 'paths', '--carried': 'carried',
  '--depends': 'depends', '--result': 'result', '--field': 'field', '--out': 'out', '--confirm': 'confirm', '--from': 'from',
  '--replace-section': 'replaceSection', '--from-heads': 'fromHeads', '--args-file': 'argsFile',
};
const SWITCH_FLAGS = { '--append': 'append', '--replace': 'replace', '--delta': 'delta' };

function parseArgs(argv) {
  const o = { cmd: argv[0], plan: '', stage: '', id: '', reason: '', range: 'working', pluginRoot: PLUGIN_ROOT, cwd: process.cwd(), phase: '', argsFile: '', files: [], merges: [], section: '', delta: false };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    const need = () => {
      const v = argv[++i];
      if (v === undefined) fail(`${a} needs a value`);
      return v;
    };
    if (Object.hasOwn(VALUE_FLAGS, a)) o[VALUE_FLAGS[a]] = need();
    else if (Object.hasOwn(SWITCH_FLAGS, a)) o[SWITCH_FLAGS[a]] = true;
    else if (a === '--feature' && argv[0] === 'prepare') o.feature = need();
    else if (a === '--file') o.files.push(need());
    else if (a === '--merge') o.merges.push(need());
    else fail(`unknown argument: ${a}`);
  }
  return o;
}

function main(argv) {
  const out = (v) => process.stdout.write(`${JSON.stringify(v)}\n`);
  // One JSON line, a refusal included, and exit 1 when not ok: an agent does not see the exit code.
  const verdictOut = (v) => {
    out(v);
    if (!v.ok) process.exitCode = 1;
  };
  // Subcommands that live in their own module: usage, audit, ledger, links, memory (index|check|migrate).
  const forwarded = {
    usage: () => require('./usage.js').cli(argv.slice(1), process.cwd(), out, fail),
    audit: () => require('./audit.js').cli(argv.slice(1), process.cwd(), out, fail),
    ledger: () => require('./ledger.js').cli(argv.slice(1), process.cwd(), out, fail),
    links: () => (process.exitCode = require('../lib/links.js').cli(argv.slice(1), process.cwd(), (s) => process.stdout.write(s), fail)),
    memory: () => (process.exitCode = require('../lib/memory.js').cli(argv.slice(1), process.cwd(), (s) => process.stdout.write(s), fail)),
  };
  if (Object.hasOwn(forwarded, argv[0])) {
    try {
      forwarded[argv[0]]();
      return undefined;
    } catch (err) {
      return fail(err.message);
    }
  }
  // The autopilot run's card steps: pack, handoff, park, unpark, journal, card-commit, ...
  if (require('./autopilot.js').COMMANDS.includes(argv[0])) {
    try {
      // A step agent may have changed into a card's folder under .ultimate-workflow; its paths are relative to the project.
      const here = process.cwd();
      const inRunFolder = here.split(path.sep).indexOf('.ultimate-workflow');
      return require('./autopilot.js').cli(argv, inRunFolder > 0 ? here.split(path.sep).slice(0, inRunFolder).join(path.sep) : here, out, fail);
    } catch (err) {
      return fail(err.message);
    }
  }
  const o = parseArgs(argv);
  // The gates follow the plan the commands work on: record it whenever one is named.
  if (o.plan) {
    try {
      stateLib.setActivePlan(process.cwd(), o.plan);
    } catch {}
  }
  const needPlan = () => {
    if (!o.plan) fail(`${o.cmd} needs --plan <plan file> (nothing here picks "the newest PLAN-*.md")`);
    return o.plan;
  };

  try {
    if (o.cmd === 'list') {
      const l = list(o.pluginRoot);
      if (l.problems.length > 0) process.stderr.write(`experts.js: ${l.problems.join('; ')}\n`);
      return out(l.experts);
    }
    if (o.cmd === 'brief') {
      let planText = o.plan ? fs.readFileSync(o.plan, 'utf8') : null;
      if (o.card && o.section) fail('brief takes --card or --section, not both');
      if (o.card) {
        if (planText === null) fail('brief --card needs --plan');
        const cardsLib = require('./cards.js');
        const card = cardsLib.findCard(planText, o.card);
        const text = card ? cardsLib.cardText(card) : cardsLib.headingCardText(planText, o.card);
        if (text === null) {
          const known = cardsLib.parseCards(planText).map((c) => c.name);
          fail(`no card "${o.card}" in ${o.plan} (${known.length ? `cards: ${known.join(', ')}` : 'it has no Cards section'}). Add it with: experts.js card-add --plan ${o.plan} --name ${o.card} --title <title> --paths <globs>`);
        }
        planText = text;
      }
      if (o.section) {
        if (planText === null) fail('brief --section needs --plan');
        planText = planSection(planText, o.section);
        if (planText === null) fail(`no heading containing "${o.section}" in ${o.plan}`);
      }
      const b = briefs(o.pluginRoot, { planText });
      if (b.problems.length > 0) process.stderr.write(`experts.js: ${b.problems.join('; ')}\n`);
      if (b.note) process.stderr.write(`experts.js: ${b.note}\n`);
      return out(b.briefs);
    }
    if (o.cmd === 'skills') {
      if (o.stage !== 'plan' && o.stage !== 'tests') fail('skills needs --stage plan or --stage tests --plan P (review and build choose their skills in prepare and brief)');
      if (o.stage === 'tests' && !o.plan) fail('skills --stage tests needs --plan <plan file>: the skills are chosen from it');
      const k = o.stage === 'plan' ? planSkills(o.pluginRoot) : testsSkills(o.pluginRoot, fs.readFileSync(o.plan, 'utf8'));
      if (k.problems.length > 0) process.stderr.write(`experts.js: ${k.problems.join('; ')}\n`);
      return out({ ...k.skills, _protocol: protocolText(o.pluginRoot) });
    }
    if (o.cmd === 'prepare') return out(prepare(o.cwd, o.range, o.pluginRoot, { delta: o.delta, feature: o.feature || '', fromHeads: Object.fromEntries(String(o.fromHeads || '').split(',').map((s) => s.split('=').map((x) => x.trim())).filter((x) => x.length === 2 && x[0] && /^[0-9a-f]{7,40}$/.test(x[1]))) }));
    if (o.cmd === 'fingerprint') return out({ hash: fingerprint(o.cwd) });
    if (o.cmd === 'record') {
      if (!o.stage) fail('record needs --stage plan|tests|review');
      let result;
      if (o.result) {
        // The Workflow tool's output file, whole: nothing is retyped from the (cut-off) notification.
        try {
          result = require('./ledger.js').unwrapResult(fs.readFileSync(o.result, 'utf8'));
        } catch (err) {
          fail(`record --result could not use ${o.result}: ${err.message}`);
        }
      } else {
        try {
          result = JSON.parse(fs.readFileSync(0, 'utf8'));
        } catch {
          fail('record reads the workflow result as JSON on standard input, or from the Workflow output file with --result <file>');
        }
      }
      return out(record(o.cwd, o.stage, result, { pluginRoot: o.pluginRoot }));
    }
    if (o.cmd === 'present') {
      try {
        out(present({ result: o.result, field: o.field, out: o.out || (o.confirm && !o.from && !o.result && o.plan ? o.plan : o.out), from: o.from, confirm: o.confirm, append: o.append, replace: o.replace, replaceSection: o.replaceSection || '', cwd: o.cwd }));
      } catch (err) {
        if (!err.refusal) throw err;
        // One JSON line for a refused plan, and the same words on stderr as every other refusal.
        out(err.refusal);
        process.stderr.write(`experts.js: ${err.message}\n`);
        process.exitCode = 2;
      }
      return undefined;
    }
    if (o.cmd === 'plan-state') {
      if (!o.plan) fail('plan-state needs --plan <plan file>');
      return out(require('../lib/plan-state.js').planState(fs.readFileSync(path.resolve(o.cwd, o.plan), 'utf8')));
    }
    if (o.cmd === 'resume-target') return out(require('../lib/plan-state.js').resumeTarget(o.cwd, { card: o.card || '' }));
    if (o.cmd === 'findings') {
      const names = list(o.pluginRoot).experts.map((e) => e.name);
      return out({ findings: allFindings(o.cwd, fingerprint(o.cwd), names).filter((f) => blocking(f)) });
    }
    if (o.cmd === 'resolve') return out(resolve(o.cwd, o.id, o.reason, o.pluginRoot));
    if (o.cmd === 'attribution') return out(attribution(o.cwd, o.pluginRoot, { root: transcriptRoot(o.cwd) }));
    if (o.cmd === 'script') {
      if (!o.phase) fail('script needs --phase <plan|tests|build|review|harvest>');
      return out(stageScript(o.pluginRoot, o.cwd, o.phase, { argsFile: o.argsFile, files: o.files, merges: o.merges }));
    }
    if (o.cmd === 'card-add') {
      // One JSON line with ok, a refusal included: an agent does not see the exit code.
      try {
        out(cardAdd(o));
      } catch (err) {
        out({ ok: false, reason: err.message });
        process.exitCode = 2;
      }
      return;
    }
    if (o.cmd === 'tests-check') {
      const planText = fs.readFileSync(path.resolve(o.cwd, needPlan()), 'utf8');
      return verdictOut(require('./needs.js').testsCheck(planText, { readFile: readerIn(o.cwd) }));
    }
    if (o.cmd === 'code-confirm') return verdictOut(codeConfirm(o.cwd, { plan: needPlan(), result: o.result }));
    if (o.cmd === 'setup') return verdictOut(runSetup(o.cwd, { plan: needPlan() }));
    // A card is never held for a file outside its paths, so there is nothing to name; kept so an old script still runs.
    if (o.cmd === 'scope') return out({ ok: true, card: o.card, outOfScope: [] });
    if (o.cmd === 'use') {
      if (!o.plan) return fail('use needs --plan <plan file>');
      if (!stateLib.setActivePlan(o.cwd, o.plan)) return fail(`${o.plan} is not a plan of this project: it must be a PLAN-*.md inside the project folder`);
      return out({ ok: true, plan: o.plan });
    }
    if (o.cmd === 'check' && o.range && o.range !== 'working') {
      return verdictOut(rangeCheck(o.cwd, o.range, o.pluginRoot));
    }
    if (o.cmd === 'check') {
      const evidence = commitEvidence(o.cwd, o.plan, o.pluginRoot, o.plan ? { stage: 'feature', script: verifyScript(o.pluginRoot) } : {});
      const verdict = gates.commitGate(evidence);
      const extra = { ...(verdict.notices ? { notices: verdict.notices } : {}), ...(verdict.warnings ? { warnings: verdict.warnings } : {}) };
      return verdictOut(verdict.allow ? { ok: true, ...(verdict.outcome ? { outcome: verdict.outcome, why: verdict.why } : {}), ...extra } : { ok: false, reason: verdict.reason, open: evidence.open || [], missing: verdict.missing || [], ...extra });
    }
  } catch (err) {
    fail(err.message);
  }
  return fail(`unknown command: ${o.cmd || '(none)'} (expected list, brief, skills, prepare, record, check, findings, resolve, attribution, fingerprint, script, ledger, card-add, scope, present, code-confirm, plan-state, resume-target)`);
}

module.exports = {
  confirmHash,
  confirmedLines,
  checkConfirmed,
  codeConfirm,
  setConfirmed,
  settingsChanged,
  rangeCheck,
  SETTING_KEYS,
  setFrontLine,
  STAGES,
  BUILD,
  DECLARABLE,
  BRIEF_BYTES,
  list,
  briefs,
  planSection,
  SKILL_STAGES,
  parseSelector,
  present,
  decodeEntities,
  looksEscaped,
  matches,
  parseSkillsFile,
  skillsAt,
  readSkill,
  parseDiff,
  planPaths,
  selectSkills,
  planSkills,
  testsSkills,
  ALWAYS_STAGES,
  reviewExperts,
  workingChanges,
  fingerprint,
  testFingerprint,
  mergeInfo,
  prepare,
  splitByFile,
  exportedNames,
  globToRegExp,
  volatileMatcher,
  dependentsOf,
  computeDelta,
  stageScript,
  record,
  commitEvidence,
  planCommitEvidence,
  settingConfirmed,
  runSetup,
  testsEvidence,
  planCommands,
  readOverride,
  assemblePhase,
  sharedSections,
  verifyScript,
  findingId,
  resolve,
  allFindings,
  checkBasis,
  attribution,
  skillOfPath,
  scanReads,
  transcriptRoot,
};

if (require.main === module) main(process.argv.slice(2));
