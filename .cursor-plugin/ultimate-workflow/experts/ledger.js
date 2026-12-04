'use strict';

// The value ledger: one append-only JSON line per phase run and per catch, in
// .ultimate-workflow/ledger.jsonl, and a report built from it in code. Code records and adds up. Whether a catch is real
// is the user's or the session's call, recorded as said. Whether a review finding was unique is counted by code: no other
// lane of the same review named the same file within 3 lines.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PHASES = ['plan', 'tests', 'build', 'review', 'experts', 'harvest', 'run'];
const STAGES = ['plan', 'tests', 'build', 'review'];
const ORIGIN = /^(expert:[a-z][a-z0-9-]*|critic(?::[a-z][a-z0-9-]*)?|draft|lens:[a-z][a-z0-9-]*|user|build-agent)$/;
const UNIQUE = ['yes', 'no', 'unknown'];

const file = (cwd) => path.join(cwd, '.ultimate-workflow', 'ledger.jsonl');
const newId = () => crypto.randomBytes(4).toString('hex');

function readAll(cwd) {
  let text = '';
  try {
    text = fs.readFileSync(file(cwd), 'utf8');
  } catch {
    return [];
  }
  return text.split(/\r?\n/).filter(Boolean).flatMap((l) => {
    try {
      return [JSON.parse(l)];
    } catch {
      return [];
    }
  });
}

function append(cwd, entry) {
  fs.mkdirSync(path.dirname(file(cwd)), { recursive: true });
  fs.appendFileSync(file(cwd), `${JSON.stringify(entry)}\n`);
  return entry;
}

const basisKind = (f) => (/^(skill|reference|general)\b/.exec(String(f.basis || '').trim()) || [])[1] || 'missing';
const basisSkill = (f) => (basisKind(f) === 'skill' ? String(f.basis).trim().slice(6).split('#')[0].trim() : null);

/**
 * The phase result inside whatever was saved. The Workflow tool's output file is a wrapper
 * ({ summary, agentCount, logs, result, ... }) and the command says to save it as returned, so the
 * wrapper is accepted and its `result` (an object, or the same object as JSON text) is used. A phase
 * result always has a boolean `ok`; anything without one is refused, because reading a wrapper as the
 * result once wrote a row with ok:false, green:false and rounds:null for a build that had succeeded.
 */
function unwrapResult(raw) {
  let r = raw;
  for (let depth = 0; depth < 3; depth++) {
    if (typeof r === 'string') {
      try {
        r = JSON.parse(r);
      } catch {
        break;
      }
    }
    if (!r || typeof r !== 'object' || Array.isArray(r)) break;
    if (typeof r.ok === 'boolean') return r;
    if (!('result' in r)) break;
    r = r.result;
  }
  throw new Error(
    'the --result file is not a phase result: it has no boolean "ok", at the top or inside a Workflow wrapper\'s "result". Save the Workflow tool\'s output file as returned.'
  );
}

/** The version of the plugin that wrote the row, or ''. */
function pluginVersion() {
  try {
    return String(JSON.parse(fs.readFileSync(path.join(__dirname, '..', '.claude-plugin', 'plugin.json'), 'utf8')).version || '');
  } catch {
    return '';
  }
}

/** The tier of the plan: `light` when its front matter says so, `full` for any other plan, '' with no plan to read. */
function tierOf(cwd, plan) {
  if (!plan) return '';
  try {
    const data = require('../hooks/lib/state.js').parseFrontMatter(fs.readFileSync(path.resolve(cwd, plan), 'utf8')).data || {};
    return String(data.tier || '').trim().toLowerCase() === 'light' ? 'light' : 'full';
  } catch {
    return '';
  }
}

/** `n / d`, or null when nothing was counted (never NaN, never 0 for no data). */
const rate = (n, d) => (d > 0 ? n / d : null);

// The first plugin version that lists skills as pointers. Rows of an earlier version, and rows with no version, are paste-era.
const POINTER_ERA = [5, 8, 0];
function isPasteEra(version) {
  const v = /^(\d+)\.(\d+)\.(\d+)/.exec(String(version || ''));
  if (!v) return true;
  for (let i = 0; i < 3; i++) if (Number(v[i + 1]) !== POINTER_ERA[i]) return Number(v[i + 1]) < POINTER_ERA[i];
  return false;
}

/**
 * Offered, read and cited for each expert and skill, and for each expert and each skill over all experts. An offer is
 * { expert, skills, reads, cited }: `reads` maps a skill to the count of Reads of its file in the agent's own transcript (a skill not in it: 0),
 * or is null when no transcript was found (read is then unknown: the offer is left out of the rates and of never-read);
 * `cited` is a Set of the skills a finding cited through checkBasis. A skill cited and not read is counted apart
 * (citedNotRead) and left out of read-to-cited.
 */
function measure(offers) {
  const tally = () => ({ offered: 0, known: 0, read: 0, cited: 0, citedNotRead: 0, citedRead: 0 });
  const add = (t, a) => Object.keys(t).forEach((k) => (t[k] += a[k]));
  const shown = (t) => ({ offered: t.offered, read: t.known ? t.read : null, cited: t.cited, citedNotRead: t.citedNotRead, offeredToRead: rate(t.read, t.known), readToCited: rate(t.citedRead, t.read) });
  const cells = new Map();
  const byExpert = {};
  for (const o of offers) {
    byExpert[o.expert] = byExpert[o.expert] || tally();
    for (const skill of o.skills) {
      const key = `${o.expert}\0${skill}`;
      const c = cells.get(key) || { expert: o.expert, skill, t: tally() };
      cells.set(key, c);
      const cited = o.cited.has(skill);
      const n = o.reads ? Number(o.reads[skill]) || 0 : null;
      c.t.offered += 1;
      if (cited) c.t.cited += 1;
      if (n === null) continue;
      c.t.known += 1;
      if (n > 0) {
        c.t.read += 1;
        if (cited) c.t.citedRead += 1;
      } else if (cited) c.t.citedNotRead += 1;
    }
  }
  const perSkill = {};
  for (const c of cells.values()) {
    add(byExpert[c.expert], c.t);
    add((perSkill[c.skill] = perSkill[c.skill] || tally()), c.t);
  }
  return {
    skills: [...cells.values()].map((c) => ({ expert: c.expert, skill: c.skill, ...shown(c.t) })),
    experts: Object.fromEntries(Object.entries(byExpert).map(([name, t]) => [name, { offeredToRead: rate(t.read, t.known), readToCited: rate(t.citedRead, t.read) }])),
    perSkill: Object.fromEntries(Object.entries(perSkill).map(([name, t]) => [name, shown(t)])),
    neverRead: [...cells.values()].filter((c) => c.t.known > 0 && c.t.read === 0).map((c) => ({ expert: c.expert, skill: c.skill })),
  };
}

const tokenMap = (m) => (m && typeof m === 'object' && !Array.isArray(m) ? Object.fromEntries(Object.entries(m).filter(([k, v]) => k && typeof v === 'number' && v >= 0)) : null);

/**
 * One phase run. `row` holds what only the session saw (run id, agents, tokens, duration,
 * workarounds); `result` is the workflow's own result, read from its file, from which the experts,
 * skills, findings and cases are taken, so nothing about them is retyped. `reads` is the transcript scan of the
 * offers (experts.js scanReads): one { expert, stage, reads } for each offer.
 */
function addRun(cwd, phase, row, rawResult, { reads = [] } = {}) {
  const result = rawResult === null || rawResult === undefined ? null : unwrapResult(rawResult);
  if (!PHASES.includes(phase)) throw new Error(`unknown phase "${phase}" (expected ${PHASES.join(', ')})`);
  if (!row || typeof row !== 'object') throw new Error('the row must be a JSON object');
  if (typeof row.runId !== 'string' || !row.runId.trim()) throw new Error('the row needs runId (the Workflow run id)');
  if (typeof row.tokens !== 'number' || !(row.tokens >= 0)) throw new Error('the row needs tokens (subagent tokens, a number from the Workflow result)');
  const lane = (result && result.expertLane) || {};
  const version = pluginVersion();
  const plan = typeof row.plan === 'string' && row.plan ? row.plan : result && typeof result.plan === 'string' ? result.plan : '';
  const tier = tierOf(cwd, plan);
  const byPhase = tokenMap(row.tokensByPhase);
  const byLane = tokenMap(row.tokensByLane);
  const entry = {
    kind: 'run',
    id: newId(),
    at: new Date().toISOString(),
    phase,
    runId: row.runId.trim(),
    tokens: row.tokens,
    ...(typeof row.agents === 'number' ? { agents: row.agents } : {}),
    ...(typeof row.durationMs === 'number' ? { durationMs: row.durationMs } : {}),
    ...(typeof row.plan === 'string' && row.plan ? { plan: row.plan } : {}),
    ...(version ? { pluginVersion: version } : {}),
    ...(tier ? { tier } : {}),
    ...(byPhase && Object.keys(byPhase).length ? { tokensByPhase: byPhase } : {}),
    ...(byLane && Object.keys(byLane).length ? { tokensByLane: byLane } : {}),
    ok: Boolean(result && result.ok),
    // A plan run the user threw away, or one run again, still cost its tokens: it is recorded, marked.
    ...(row.abandoned === true ? { abandoned: true } : {}),
    workarounds: (Array.isArray(row.workarounds) ? row.workarounds : []).filter((w) => typeof w === 'string' && w.trim()),
    experts: { selected: lane.selected || [], ran: lane.ran || [], failed: lane.failed || [] },
    skillsLoaded: lane.skillsLoaded || (result && Array.isArray(result.skillsLoaded) ? { build: result.skillsLoaded } : {}),
    ...(lane.skipped ? { skipped: lane.skipped } : {}),
  };
  if (phase === 'tests' && lane.casesAdded) entry.casesAdded = lane.casesAdded;
  if (phase === 'build' && result) {
    entry.build = { green: Boolean(result.green), rounds: result.rounds || null, briefs: result.briefsLoaded || [], ...(result.resumedAt ? { resumedAt: result.resumedAt } : {}) };
  }
  if (phase === 'review' || phase === 'experts') {
    const found = Array.isArray(lane.findings) ? lane.findings : [];
    const byBasis = { skill: 0, reference: 0, general: 0, missing: 0 };
    const cited = {};
    const loaded = lane.skillsLoaded || {};
    const { checkBasis } = require('./experts.js');
    for (const f of found) {
      byBasis[basisKind(f)] += 1;
      const s = basisSkill(f);
      // Cited only when the basis passes its check, with the quote found in the skill on disk.
      if (s && (f.basisCheck || checkBasis(f, loaded[f.expert] || [])) === 'ok') (cited[f.expert] = cited[f.expert] || new Set()).add(s);
    }
    const stage = lane.stage || 'review';
    const scanned = Object.fromEntries(Object.keys(loaded).flatMap((n) => {
      const hit = reads.find((x) => x.expert === n && x.stage === stage);
      return hit ? [[n, hit.reads && Object.fromEntries((loaded[n] || []).map((s) => [s, Number(hit.reads[s]) || 0]))]] : [];
    }));
    entry.review = {
      findings: found.length,
      byBasis,
      uncited: Object.fromEntries(Object.entries(loaded).map(([n, list]) => [n, (list || []).filter((s) => !(cited[n] && cited[n].has(s)))])),
      concerns: Array.isArray(lane.concerns) ? lane.concerns.length : 0,
      core: Array.isArray(result && result.findings) ? result.findings.filter((f) => !(lane.ran || []).includes(f.lens)).length : 0,
      ...(Object.keys(scanned).length ? { reads: scanned } : {}),
      ...(lane.delta ? { delta: { files: (lane.delta.files || []).length, chain: lane.delta.chain || 1 } } : {}),
    };
  }
  if (phase === 'run' && result) {
    entry.run = {
      feature: result.feature || null,
      counts: result.counts || {},
      cards: (result.cards || []).map((c) => ({ card: c.card, status: c.status, ...(c.build ? { rounds: c.build.rounds } : {}), ...(c.reason ? { reason: String(c.reason).slice(0, 200) } : {}), ...(c.fixRound ? { fixRound: { round: c.fixRound.round, outcome: c.fixRound.outcome || null, findings: (c.fixRound.findings || []).map((f) => `${f.expert}: ${f.file}:${f.line} ${f.what}`.slice(0, 200)) } } : {}) })),
      ...(result.stopped ? { stopped: result.stopped } : {}),
      harvest: result.harvest && result.harvest.branch ? result.harvest.branch : null,
    };
    // The run's experts checks, one lane per card, counted like an experts phase.
    const lanes = (result.expertLanes || []).map((l) => l.lane || {});
    entry.experts = { selected: [...new Set(lanes.flatMap((l) => l.selected || []))], ran: [...new Set(lanes.flatMap((l) => l.ran || []))], failed: [...new Set(lanes.flatMap((l) => l.failed || []))] };
  }
  const written = append(cwd, entry);
  // Each finding that survived the skeptic is a catch, open until the user or a test settles it; one already
  // on record is not added twice.
  for (const c of findingsAsCatches(phase, result)) {
    if (!readAll(cwd).some((e) => e.kind === 'catch' && e.key === c.key)) append(cwd, { kind: 'catch', id: newId(), at: entry.at, unique: 'unknown', status: 'open', ...c, run: entry.id });
  }
  if (phase === 'run') settleFixed(cwd, result);
  return written;
}

/** The key of a catch made from a finding: who found it, its file and the start of its text. */
const catchKey = (by, f) => crypto.createHash('sha256').update(`${by}|${f.file}|${String(f.what || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 120)}`).digest('hex').slice(0, 12);

/**
 * A finding that a committed fix-up card of the run took is a confirmed catch. The skeptic confirmed it, and a
 * correction with its test is in a commit; the commit is the evidence. The run result lists those findings
 * (`review.fixed`, phases/run.js). A catch that is not open any more (the user confirmed or refuted it) is not
 * touched, so recording the same result two times adds nothing.
 */
function settleFixed(cwd, result) {
  const fixed = result && result.review && Array.isArray(result.review.fixed) ? result.review.fixed : [];
  for (const f of fixed) {
    if (!f || typeof f !== 'object' || typeof f.what !== 'string' || typeof f.commit !== 'string' || !f.commit.trim()) continue;
    // The same finding is on record under the expert that made it, or under the lens name the review gave it.
    const names = [f.expert, f.lens].filter((n) => typeof n === 'string' && n);
    const keys = new Set(names.flatMap((n) => [catchKey(`expert:${n}`, f), catchKey(`lens:${n}`, f)]));
    const all = readAll(cwd);
    for (const c of all.filter((e) => e.kind === 'catch' && keys.has(e.key))) {
      const last = all.filter((e) => e.kind === 'settle' && e.ref === c.id).pop();
      if ((last ? last.status : c.status) !== 'open') continue;
      append(cwd, { kind: 'settle', at: new Date().toISOString(), ref: c.id, status: 'confirmed', text: `fixed by the card ${String(f.card || 'fixup')}, commit ${f.commit.trim()}` });
    }
  }
}

/** The findings a review, experts or run result holds, as catches: by whom, at which stage, and a key for duplicates. */
function findingsAsCatches(phase, result) {
  if (!result || !['review', 'experts', 'run'].includes(phase)) return [];
  const out = [];
  const add = (by, f, extra = {}) => {
    if (!f || typeof f.what !== 'string' || f.what.trim().length < 5) return;
    out.push({ what: `${f.file ? `${f.file}${f.line ? `:${f.line}` : ''} ` : ''}${f.what.trim()}`, by, stage: 'review', key: catchKey(by, f), ...(f.confidence ? { confidence: f.confidence } : {}), ...extra, file: f.file ? String(f.file).replace(/\\/g, '/') : '', line: Number(f.line) });
  };
  const lanes = phase === 'run' ? (result.expertLanes || []).map((l) => ({ lane: l.lane || {}, card: l.card })) : [{ lane: result.expertLane || {}, card: null }];
  for (const { lane, card } of lanes) for (const f of lane.findings || []) add(`expert:${f.expert}`, f, { verdict: f.status || 'unverified', ...(f.status === 'refuted' ? { status: 'refuted' } : {}), ...(card ? { card } : {}) });
  const expertNames = new Set(lanes.flatMap(({ lane }) => lane.ran || []));
  const review = phase === 'run' ? result.review || {} : result;
  for (const f of review.findings || []) if (f.lens && !expertNames.has(f.lens)) add(`lens:${f.lens}`, f, { verdict: 'confirmed' });
  for (const f of review.unverified || []) if (f.lens && !expertNames.has(f.lens)) add(`lens:${f.lens}`, f, { verdict: 'unverified' });
  // A finding the skeptic refuted is a catch too, refuted: the value report counts it against its lane.
  // The skeptic's list names an expert's finding by its `lens`, as the review's findings do.
  for (const f of review.refuted || []) {
    const who = f && (f.expert || f.lens);
    if (who) add(expertNames.has(who) ? `expert:${who}` : `lens:${who}`, f, { verdict: 'refuted', status: 'refuted' });
  }
  // The review records which general lenses answered, also when they found nothing.
  const lensesRan = lanes.some(({ lane }) => Array.isArray(lane.generalRan) && lane.generalRan.length > 0) || out.some((c) => c.by.startsWith('lens:'));
  return withUnique(out, lensesRan);
}

/**
 * Whether each finding was unique to its lane: `yes` when no other lane of the same review named the same file within
 * 3 lines, `no` when one did, `unknown` with no file or line to compare. The file and line are only used here.
 */
function withUnique(list, lensesRan) {
  const near = (a, b) => a.file && b.file && a.file === b.file && Math.abs(a.line - b.line) <= 3;
  // With no general lens in the review (an experts-only check), nobody else was asked: nothing is measured.
  return list.map(({ file: f, line, ...c }, i) => {
    if (!lensesRan || !f || !Number.isFinite(line)) return c;
    const me = { file: f, line };
    const other = list.some((o, j) => j !== i && o.by !== c.by && Number.isFinite(o.line) && near(me, o));
    return { ...c, unique: other ? 'no' : 'yes' };
  });
}

/** A catch: something an expert, a critic, a lens or the draft caught. Unconfirmed until evidence. */
function addCatch(cwd, { what, by, stage, unique = 'unknown', confirmed = '' }) {
  if (!what || String(what).trim().length < 5) throw new Error('catch needs --what with what was caught');
  if (!ORIGIN.test(String(by || ''))) throw new Error('catch needs --by: expert:<name>, critic or critic:<angle>, draft, lens:<name>, user or build-agent');
  if (!STAGES.includes(stage)) throw new Error(`catch needs --stage: ${STAGES.join(', ')}`);
  if (!UNIQUE.includes(unique)) throw new Error('--unique is yes, no or unknown');
  // critic:<angle> counts as a critic catch, with the angle in front of what was caught (a real run tried it five times).
  const angle = /^critic:(.+)$/.exec(String(by));
  if (angle) [by, what] = ['critic', `${angle[1]}: ${String(what).trim()}`];
  return append(cwd, {
    kind: 'catch', id: newId(), at: new Date().toISOString(), what: String(what).trim(), by, stage, unique,
    status: confirmed ? 'confirmed' : 'open', ...(confirmed ? { evidence: String(confirmed).trim() } : {}),
  });
}

/** Confirm or refute a catch later. Appended, so the history of the call stays readable. */
function settleCatch(cwd, id, status, text) {
  if (!['confirmed', 'refuted'].includes(status)) throw new Error('status is confirmed or refuted');
  if (!text || String(text).trim().length < 5) throw new Error(`${status === 'confirmed' ? 'confirm' : 'refute'} needs the evidence or the reason`);
  if (!readAll(cwd).some((e) => e.kind === 'catch' && e.id === id)) throw new Error(`no catch has id ${id} (experts.js ledger report lists them)`);
  return append(cwd, { kind: 'settle', at: new Date().toISOString(), ref: id, status, text: String(text).trim() });
}

/** The report's offered, read and cited: pointer-era review rows measured, the paste-era rows listed apart. */
function skillReadsOf(reviews) {
  const offersOf = (r) => Object.entries(r.skillsLoaded || {}).map(([expert, skills]) => {
    const list = skills || [];
    const uncited = (r.review.uncited && r.review.uncited[expert]) || [];
    return { expert, skills: list, reads: (r.review.reads && r.review.reads[expert]) || null, cited: new Set(list.filter((s) => !uncited.includes(s))) };
  });
  const old = reviews.filter((r) => isPasteEra(r.pluginVersion));
  const era = new Map();
  for (const o of old.flatMap(offersOf)) {
    for (const skill of o.skills) {
      const key = `${o.expert}\0${skill}`;
      const e = era.get(key) || { expert: o.expert, skill, offered: 0, cited: 0 };
      era.set(key, e);
      e.offered += 1;
      if (o.cited.has(skill)) e.cited += 1;
    }
  }
  return { ...measure(reviews.filter((r) => !isPasteEra(r.pluginVersion)).flatMap(offersOf)), pasteEra: { runs: old.length, skills: [...era.values()] } };
}

/** Everything the ledger can say, added up in code. Nothing is estimated. */
function report(cwd) {
  const all = readAll(cwd);
  const runs = all.filter((e) => e.kind === 'run');
  const catches = all.filter((e) => e.kind === 'catch').map((c) => {
    const last = all.filter((e) => e.kind === 'settle' && e.ref === c.id).pop();
    return last ? { ...c, status: last.status, evidence: last.text } : c;
  });
  if (runs.length === 0 && catches.length === 0) return { empty: true, note: 'the ledger is empty: no phase has recorded a run in this repository yet' };

  const phases = {};
  for (const r of runs) {
    const p = (phases[r.phase] = phases[r.phase] || { runs: 0, tokens: 0, durationMs: 0, workarounds: 0 });
    p.runs += 1;
    if (r.abandoned) p.abandoned = (p.abandoned || 0) + 1;
    p.tokens += r.tokens;
    p.durationMs += r.durationMs || 0;
    p.workarounds += (r.workarounds || []).length;
  }
  const total = Object.values(phases).reduce((t, p) => ({ runs: t.runs + p.runs, tokens: t.tokens + p.tokens, durationMs: t.durationMs + p.durationMs }), { runs: 0, tokens: 0, durationMs: 0 });

  const byStage = {};
  for (const c of catches) {
    const s = (byStage[c.stage] = byStage[c.stage] || { total: 0, confirmed: 0, refuted: 0, open: 0, uniqueToExperts: 0 });
    s.total += 1;
    s[c.status] += 1;
    if (c.by.startsWith('expert:') && c.unique === 'yes') s.uniqueToExperts += 1;
  }
  const byOrigin = {};
  for (const c of catches) byOrigin[c.by] = (byOrigin[c.by] || 0) + 1;
  const unique = catches.filter((c) => c.by.startsWith('expert:') && c.unique === 'yes');
  const judged = unique.filter((c) => c.status !== 'open');
  const precision = judged.length ? Math.round((unique.filter((c) => c.status === 'confirmed').length / judged.length) * 100) / 100 : null;

  const reviews = runs.filter((r) => r.review);
  const basis = { skill: 0, reference: 0, general: 0, missing: 0 };
  const skillUse = {};
  for (const r of reviews) {
    for (const k of Object.keys(basis)) basis[k] += r.review.byBasis[k] || 0;
    for (const [expert, list] of Object.entries(r.skillsLoaded || {})) {
      for (const s of list || []) {
        const key = `${expert}/${s}`;
        const u = (skillUse[key] = skillUse[key] || { loaded: 0, uncited: 0 });
        u.loaded += 1;
        if ((r.review.uncited[expert] || []).includes(s)) u.uncited += 1;
      }
    }
  }
  const findings = Object.values(basis).reduce((a, b) => a + b, 0);
  const neverCited = Object.entries(skillUse).filter(([, u]) => u.uncited === u.loaded).map(([k, u]) => ({ skill: k, loaded: u.loaded }));

  // Per expert (PLAN-simplify, card measure-experts): runs it took part in, its catches, and an estimated cost. A run's
  // tokens are not recorded per agent, so a run's tokens are split evenly over the experts that ran in it; the estimate says so.
  const perExpert = {};
  const mine = (name) => (perExpert[name] = perExpert[name] || { runs: 0, catches: 0, confirmed: 0, uniqueConfirmed: 0, estimatedTokens: 0, tokensPerUniqueCatch: null });
  for (const r of runs) {
    const ran = r.experts && Array.isArray(r.experts.ran) ? r.experts.ran : [];
    for (const name of ran) {
      const e = mine(name);
      e.runs += 1;
      e.estimatedTokens += Math.round((r.tokens || 0) / ran.length);
    }
  }
  for (const c of catches) {
    if (!String(c.by).startsWith('expert:')) continue;
    const e = mine(String(c.by).slice('expert:'.length));
    e.catches += 1;
    if (c.status === 'confirmed') {
      e.confirmed += 1;
      if (c.unique === 'yes') e.uniqueConfirmed += 1;
    }
  }
  for (const e of Object.values(perExpert)) e.tokensPerUniqueCatch = e.uniqueConfirmed > 0 ? Math.round(e.estimatedTokens / e.uniqueConfirmed) : null;

  return {
    total,
    phases,
    perExpert,
    catches: { total: catches.length, byStage, byOrigin, expertsUnique: { total: unique.length, confirmed: unique.filter((c) => c.status === 'confirmed').length, refuted: unique.filter((c) => c.status === 'refuted').length, precision }, list: catches },
    review: { runs: reviews.length, findings, byBasis: basis, skillShare: findings ? Math.round((basis.skill / findings) * 100) / 100 : null, neverCited },
    skillReads: skillReadsOf(reviews),
    workarounds: runs.flatMap((r) => (r.workarounds || []).map((w) => ({ phase: r.phase, runId: r.runId, what: w }))),
  };
}

/** `experts.js ledger <add|catch|confirm|refute|report> ...` */
function cli(argv, cwd, out, fail) {
  const sub = argv[0];
  const o = {};
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) fail(`ledger: unexpected argument ${a}`);
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) fail(`ledger: ${a} needs a value`);
    o[a.slice(2)] = v;
    i += 1;
  }
  const readJson = (p) => readJsonFile(cwd, p);
  if (sub === 'add') {
    if (!o.phase || !o.row) fail('ledger add needs --phase <phase> --row <row.json> [--result <workflow result.json>]');
    const result = o.result ? unwrapResult(readJson(o.result)) : null;
    return out(addRun(cwd, o.phase, readJson(o.row), result, { reads: laneReads(cwd, o.phase, result) }));
  }
  if (sub === 'catch') return out(addCatch(cwd, { what: o.what, by: o.by, stage: o.stage, unique: o.unique || 'unknown', confirmed: o.confirmed || '' }));
  if (sub === 'confirm' || sub === 'refute') return out(settleCatch(cwd, o.id, sub === 'confirm' ? 'confirmed' : 'refuted', o.text));
  if (sub === 'report') return out(report(cwd));
  return fail(`ledger: unknown subcommand ${sub || '(none)'} (expected add, catch, confirm, refute, report)`);
}

/** The transcript scan of the skills a review or experts result offered, from this project's own transcripts. */
function laneReads(cwd, phase, result) {
  const lane = (result && result.expertLane) || {};
  if (!['review', 'experts'].includes(phase) || !lane.skillsLoaded) return [];
  const experts = require('./experts.js');
  return experts.scanReads(experts.transcriptRoot(cwd), Object.entries(lane.skillsLoaded).map(([expert, skills]) => ({ expert, stage: lane.stage || 'review', skills: skills || [] })));
}

/** A JSON file named on the command line, relative to `cwd`; a BOM is dropped. */
function readJsonFile(cwd, p) {
  try {
    return JSON.parse(fs.readFileSync(path.resolve(cwd, p), 'utf8').replace(/^﻿/, ''));
  } catch (err) {
    throw new Error(`${p} is not readable JSON (${err.message})`);
  }
}

module.exports = { rate, isPasteEra, measure, basisKind, basisSkill, readJsonFile, PHASES, file, readAll, addRun, addCatch, settleCatch, report, unwrapResult, findingsAsCatches, cli };
