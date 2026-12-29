'use strict';

// PLAN-lighter-flow.md, card finish: rule 24, the one repair of rule 14 at the end of a run, and the code checks and stops
// of rule 27. Rule 25 and rule 11 in the final repairs are in holds-finish-repairs.test.js. Rule 26 keeps its present tests.
//
// What is real: run-start, the run script, every command step, verify.js, git and the commit check, in temporary
// repositories (lib/run-harness.js). Only the model roles are fakes. A host or a package source is only text.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const {
  h, holds, source, testOf, BASE_TEST, WHOLE, AGREED, FILES, FRONT, CARD, WORK, PLAIN, setup, diagnosis, isDiagnose, isFullFix, isReviewFix, fullFixes,
  finding, go, fixes, red, reportOf, subjects, committed, notReady, ready, isCheck,
} = require('./lib/holds-finish-world.js');

// ---- rule 24 -----------------------------------------------------------------------------------

const isCommit = (c) => / card-(commit|close) /.test(c.command);
const commitsOf = (done) => done.commands.filter(isCommit);
/** The test runs that the run itself asked for after the card was first committed: not the ones of a model role. */
const testRunsOf = (done) => {
  const from = done.commands.findIndex(isCommit);
  return done.commands.slice(from < 0 ? done.commands.length : from).filter((c) => /^a:/.test(c.label) && /verify\.js"? /.test(c.command) && !isCommit(c));
};

/** A run of one card in which `change(world, n)` runs before the n-th command step that commits the card. */
async function commitRun(change, files = PLAIN) {
  const world = setup({ files, cards: [CARD] });
  let n = 0;
  const done = await go(world, { before: ({ commands }) => { if (commands.some((c) => / card-(commit|close) /.test(c))) change(world, ++n); } });
  return { world, done };
}
const touch = (world) => world.main.write('src/a.js', `${source(2)}// written after the tests ran\n`);

test('rule 24: a card commit with only an old test result runs the tests again and retries one time', async () => {
  const { world, done } = await commitRun((w, n) => { if (n === 1) touch(w); });
  assert.deepStrictEqual(done.result.cards.map((c) => [c.card, c.status]), [['a', 'committed']], done.result.summary);
  assert.strictEqual(commitsOf(done).length, 2, 'the refused commit and the one retry');
  assert.strictEqual(testRunsOf(done).length, 1, 'exactly one new test run');
  assert.strictEqual(subjects(world).filter((s) => s === 'card a: card a').length, 1, 'one commit');
  assert.match(world.main.show('HEAD', 'src/a.js'), /written after the tests ran/);
  ready(world, done.result);
  const report = reportOf(world, done.result);
  const lines = report.split('\n').filter((l) => l.includes(holds().rowOf(24).user));
  assert.strictEqual(lines.length, 1, report);
  assert.match(lines[0], /card a.*tests ran again/);
});

test('rule 24: a result that is old again after the retry stops the card', async () => {
  const { world, done } = await commitRun((w, n) => w.main.write('src/a.js', `${source(2)}// change ${n}\n`));
  assert.deepStrictEqual(done.result.cards.map((c) => [c.card, c.status]), [['a', 'parked']], done.result.summary);
  assert.strictEqual(commitsOf(done).length, 2, 'exactly two card-commit command steps');
  assert.strictEqual(testRunsOf(done).length, 1);
  assert.match(done.result.cards[0].reason, /the commit was refused/);
  assert.ok(!subjects(world).includes('card a: card a'));
});

const REFUSALS = {
  'a failed test': {
    commits: 1, runs: 0,
    change: (w) => {
      w.main.write('src/a.js', source(3));
      w.sh(`node "${h.fwd(h.VERIFY)}" --plan PLAN-f.md`);
    },
  },
  'a failed rerun': { commits: 1, runs: 1, change: (w) => w.main.write('src/a.js', source(3)), reason: /ran again and failed/ },
  'a second file that changed': {
    commits: 2, runs: 1,
    change: (w, n) => (n === 1 ? touch(w) : w.main.write('src/b.js', source(5))),
  },
  'a wrong branch': { commits: 1, runs: 0, change: (w) => { touch(w); w.main.git('switch', '-q', '-c', 'other'); } },
  'a git refusal': {
    commits: 1, runs: 0,
    change: (w) => fs.writeFileSync(path.join(w.main.dir, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\necho refused by the hook >&2\nexit 1\n', { mode: 0o755 }),
  },
  'mixed old edits': {
    commits: 1, runs: 0,
    change: (w) => {
      w.main.write('.ultimate-workflow/run/hold.json', '["src/a.js"]');
      assert.strictEqual(w.cli(['fix-hold', '--plan', w.planFile, '--from', '.ultimate-workflow/run/hold.json']).json.ok, true);
      touch(w);
    },
  },
  'an old result together with another missing item': {
    commits: 1, runs: 0,
    change: (w) => {
      touch(w);
      w.main.write(w.planFile, w.main.read(w.planFile).replace('tests_confirmed: true', 'tests_confirmed: false'));
    },
  },
};

test('rule 24: each other refusal stops the card with no retry', async () => {
  for (const [name, row] of Object.entries(REFUSALS)) {
    const { world, done } = await commitRun(row.change);
    assert.strictEqual(commitsOf(done).length, row.commits, `${name}: card-commit steps; ${done.result.summary}`);
    assert.strictEqual(testRunsOf(done).length, row.runs, `${name}: test runs of the run`);
    assert.notStrictEqual(done.result.cards[0].status, 'committed', `${name}: ${done.result.summary}`);
    assert.ok(!world.main.git('log', '--all', '--format=%H %s').split('\n').filter((l) => l.endsWith(' card a: card a')).length, `${name}: no commit of the card`);
    if (row.reason) assert.match(done.result.cards[0].reason, row.reason, name);
  }
});

test('rule 24: the retry runs again what covered each repository, and never the whole suite for a plan with no related command', async () => {
  // No command for related tests: the retry runs the named tests of the card again.
  const named = setup({ files: PLAIN, front: { test_related_command: '' } });
  const work = { tests: WORK.tests, code: (agent) => agent.edit({ 'src/a.js': source(2) }) };
  let n = 0;
  const done = await go(named, {
    cards: { a: work },
    before: ({ commands }) => { if (commands.some((c) => / card-(commit|close) /.test(c)) && ++n === 1) touch(named); },
    override: (agent) => {
      if (!/^a:attempt-1$/.test(agent.label)) return undefined;
      const changed = agent.edit({ 'src/a.js': source(2) });
      return h.built(agent.verify({ targeted: 'node --test test/a.test.js' }), changed);
    },
  });
  assert.deepStrictEqual(done.result.cards.map((c) => c.status), ['committed'], done.result.summary);
  assert.strictEqual(testRunsOf(done).length, 1);
  assert.match(testRunsOf(done)[0].command, /--targeted-file/);
  assert.match(testRunsOf(done)[0].stdout, /node --test test\/a\.test\.js/);

  // A second repository whose result is old: its own tests run again.
  const world = h.createWorld({ files: PLAIN });
  const demo = world.addRepo('demo', { 'src/d.js': source(1), 'test/base.test.js': BASE_TEST });
  const cards = [{ ...CARD, paths: [...CARD.paths, 'demo/src/d.js'] }];
  world.main.write(world.planFile, h.planText({ front: { ...FRONT, 'test_command@demo': 'node --test' }, cards }));
  world.confirm();
  world.main.commit('the confirmed plan');
  let m = 0;
  const both = await go(world, {
    before: ({ commands }) => { if (commands.some((c) => / card-(commit|close) /.test(c)) && ++m === 1) demo.write('src/d.js', `${source(2)}// later\n`); },
    override: (agent) => {
      if (!/^a:attempt-1$/.test(agent.label)) return undefined;
      const changed = agent.edit({ 'src/a.js': source(2), 'demo/src/d.js': source(2) });
      assert.strictEqual(agent.sh(`node "${h.fwd(h.VERIFY)}" --plan PLAN-f.md --repo demo --full`).status, 0);
      return h.built(agent.sh(`node "${h.fwd(h.VERIFY)}" --plan PLAN-f.md`), changed);
    },
  });
  assert.deepStrictEqual(both.result.cards.map((c) => c.status), ['committed'], both.result.summary);
  assert.strictEqual(commitsOf(both).filter((c) => c.label.startsWith('a:')).length, 2);
  assert.strictEqual(testRunsOf(both).length, 1);
  assert.match(testRunsOf(both)[0].command, /--repo demo/);
  assert.match(demo.show('HEAD', 'src/d.js'), /later/);
});

test('rule 24: a sensitive file that the tests of the retry write is judged again and is not committed', async () => {
  // The test of the card writes .npmrc only when it runs on the later content, so only the retry writes it.
  const writer = `${testOf('a', 2)}test('writes', () => { const fs = require('node:fs'); if (fs.readFileSync('src/a.js', 'utf8').includes('written after')) fs.writeFileSync('.npmrc', 'registry=other\\n'); });\n`;
  const work = { tests: { 'test/a.test.js': writer }, code: WORK.code };
  const rows = [
    ["a card commit", /^a:(commit|close)/, {}],
    ['the commit of a review fix', /^review-fix:commit/, { correctness: [finding('src/a.js')] }],
  ];
  for (const [name, label, findings] of rows) {
    const world = setup({ files: { ...PLAIN, '.npmrc': 'audit=false\n' }, cards: [CARD] });
    let n = 0;
    const done = await go(world, {
      cards: { a: work },
      findings,
      before: (step) => { if (label.test(step.label) && step.commands.some((c) => / card-(commit|close) /.test(c)) && ++n === 1) touch(world); },
      override: (agent) => (isReviewFix(agent) ? fixes(agent, { 'src/a.js': `${source(2)}// fixed\n` }) : undefined),
    });
    assert.ok(n >= 1, `${name}: the commit step ran: ${done.labels().join(' ')}`);
    // A held card is parked with its work; the file of a fix stays in the tree, not committed.
    const kept = name === 'a card commit' ? world.main.show('uw/parked/f/a', '.npmrc') : world.main.read('.npmrc');
    assert.strictEqual(kept.trim(), 'registry=other', `${name}: the retry wrote the file`);
    assert.strictEqual(world.main.show('HEAD', '.npmrc').trim(), 'audit=false', `${name}: the file is committed`);
    if (name === 'a card commit') {
      assert.deepStrictEqual(done.result.cards.map((c) => [c.card, c.status]), [['a', 'needs-decision']], done.result.summary);
      assert.match(done.result.cards[0].reason, /security: changed the security or permission configuration \.npmrc/);
    } else {
      assert.match(String(done.result.stopped), /needs your decision.*\.npmrc/, done.result.summary);
      notReady(world, done.result, name);
    }
  }
});

test('rule 14: an env diagnosis of the full run gets one repair of the folder of the run before the run stops', async () => {
  // The full run fails until a file that git ignores is there: no change of the code is the fix.
  const READY = "require('node:test')('the tool is there', () => { const fs = require('node:fs'); if (fs.readFileSync('src/a.js', 'utf8').includes('2')) require('node:assert').ok(fs.existsSync('.ultimate-workflow/tool'), 'the tool is missing'); });\n";
  for (const works of [true, false]) {
    const world = setup({ files: { ...PLAIN, 'test/tool.test.js': READY } });
    const base = world.main.head();
    const done = await go(world, {
      override: (agent) => {
        if (isDiagnose(agent)) return diagnosis({ kind: 'env', cause: 'the tool is missing', suggestedFix: 'install the tool' });
        if (!isFullFix(agent)) return undefined;
        if (works) agent.world.main.write('.ultimate-workflow/tool', 'installed\n');
        return works ? { green: true, filesChanged: [], summary: 'installed the tool' } : red('the tool cannot be installed');
      },
    });
    assert.strictEqual(fullFixes(done).length, 1, `exactly one repair: ${done.result.summary}`);
    assert.match(fullFixes(done)[0].prompt, /environment/);
    assert.ok(fullFixes(done)[0].prompt.includes(holds().rowOf(14).agent));
    assert.deepStrictEqual(committed(world, base).sort(), ['src/a.js', 'test/a.test.js'], 'the repair commits nothing');
    if (works) {
      assert.strictEqual(done.result.stopped, undefined, done.result.summary);
      assert.match(done.result.fullSuite.text, /^Full suite: passed/);
      ready(world, done.result);
    } else {
      assert.match(String(done.result.stopped), /nothing was changed to make it pass.*the tool is missing/, done.result.summary);
      notReady(world, done.result, 'the repair did not work');
    }
  }
});

// ---- rule 27: code checks each final repair ----------------------------------------------------

const pkg = (more = {}) => `${JSON.stringify({ name: 'x', version: '1.0.0', dependencies: {}, ...more }, null, 2)}\n`;
const MIGRATION = 'db/migrations/001_items.sql';
const TOUCHING = { name: 'a', paths: [...CARD.paths, 'package.json', 'db/migrations/**'] };
// The branch itself changes the migration, the manifest and a source file.
const TOUCHING_WORK = {
  tests: WORK.tests,
  code: { 'src/a.js': source(2), [MIGRATION]: 'CREATE TABLE items (id int);\nCREATE TABLE tags (id int);\n', 'package.json': pkg({ scripts: { check: 'node --test' } }), 'src/b.js': source(7) },
};
const RISKS = {
  'a workflow file outside the files of the run': { change: { '.github/workflows/ci.yml': 'on: push\n' }, names: '.github/workflows/ci.yml' },
  'an edit of an existing migration': { change: { [MIGRATION]: 'CREATE TABLE items (id bigint);\nCREATE TABLE tags (id int);\n' }, names: MIGRATION },
  'a new unplanned dependency': { change: { 'package.json': pkg({ scripts: { check: 'node --test' }, dependencies: { 'left-pad': '1.3.0' } }) }, names: 'package.json' },
  'a new unplanned host': { change: { 'src/b.js': "module.exports = 'https://api.unplanned.test/x';\n" }, names: 'api.unplanned.test' },
  'the review fix': { change: { '.github/workflows/ci.yml': 'on: push\n' }, names: '.github/workflows/ci.yml', review: true },
};

// A change of the manifest makes the related run of the card the whole suite: here the whole-branch test counts only
// once the full run of the end has begun.
const LATE = WHOLE.replace("fs.readFileSync('src/a.js', 'utf8').includes('2')", "fs.existsSync('.ultimate-workflow/full-now')");
const markFullRun = (world) => (step) => {
  if (/^full-suite.*:run$/.test(step.label)) world.main.write('.ultimate-workflow/full-now', '');
};

test('rule 27: an undeclared sensitive change of a final repair is found by code and not committed', async () => {
  // The card adds the migration (a note); the fix then edits a migration that a commit holds.
  const files = { ...FILES, 'test/whole.test.js': LATE, 'package.json': pkg() };
  for (const [name, row] of Object.entries(RISKS)) {
    const world = setup({ files, cards: [TOUCHING] });
    const isRepair = row.review ? isReviewFix : isFullFix;
    let before = '';
    const done = await go(world, {
      cards: { a: row.review ? { tests: WORK.tests, code: { ...TOUCHING_WORK.code, 'src/c.js': AGREED } } : TOUCHING_WORK },
      findings: row.review ? { correctness: [finding('src/a.js')] } : {},
      before: markFullRun(world),
      override: (agent) => {
        if (!isRepair(agent)) return undefined;
        before = world.main.head();
        return fixes(agent, { ...row.change, ...(row.review ? { 'src/a.js': `// fixed\n${source(2)}` } : { 'src/c.js': AGREED }) });
      },
    });
    const { result } = done;
    assert.ok(before, `${name}: no repair ran: ${result.summary}`);
    assert.deepStrictEqual(committed(world, before), [], `${name}: nothing of the fix is committed`);
    // A review fix goes aside and the run goes on; a repair of the full run stops the run.
    const held = row.review ? result.review.decisions.map((d) => d.what).join('\n') : String(result.stopped);
    assert.ok(held.includes(row.names), `${name}: the reason names the file: ${held}`);
    assert.match(held, /needs your decision/, name);
    if (row.review) {
      assert.strictEqual(result.stopped, undefined, result.summary);
      const [, branch] = /on the branch (uw\/held\/f-\d+)/.exec(held) || [];
      for (const [file, text] of Object.entries(row.change)) {
        assert.strictEqual(world.main.show(branch, file).trim(), text.trim(), `${name}: ${file} is on the side branch`);
        assert.ok(!world.main.exists(file), `${name}: ${file} is not in the tree`);
      }
    } else for (const [file, text] of Object.entries(row.change)) assert.strictEqual(world.main.read(file), text, `${name}: ${file} stays in the tree`);
    notReady(world, result, name);
  }

  // The same kind of change that the plan states is committed.
  const world = setup({ files, cards: [TOUCHING], extra: '## Decisions\n\n- The fix may call api.planned.test.' });
  const base = world.main.head();
  const done = await go(world, {
    cards: { a: TOUCHING_WORK },
    before: markFullRun(world),
    override: (agent) => {
      return isFullFix(agent) ? fixes(agent, { 'src/c.js': AGREED, 'src/b.js': "module.exports = 'https://api.planned.test/x';\n" }) : undefined;
    },
  });
  assert.strictEqual(done.result.stopped, undefined, done.result.summary);
  assert.ok(committed(world, base).includes('src/b.js'));
  assert.match(world.main.show('HEAD', 'src/b.js'), /api\.planned\.test/);
  ready(world, done.result);
});

// A test run can write a file that the commit takes: a tracked file, or a new file in the paths of a card. A repair that
// causes such a write declares nothing, so code has to judge the file like each other change of the repair.
const writer = (file, text) => `require('node:test')('writes', () => { const fs = require('node:fs'); fs.mkdirSync(require('node:path').dirname('${file}'), { recursive: true }); fs.writeFileSync('${file}', ${JSON.stringify(text)}); });\n`;
const WORKFLOW = '.github/workflows/ci.yml';
const WRITTEN = {
  'a tracked workflow file': { file: WORKFLOW, text: 'on: pull_request_target\n' },
  'a new migration in the paths of a card that removes data': { file: 'db/migrations/002_drop.sql', text: 'DROP TABLE items;\n' },
};

test('rule 27: a sensitive file that a test run of a final repair wrote is judged and not committed', async () => {
  const files = { ...FILES, [WORKFLOW]: 'on: push\n' };
  for (const [name, row] of Object.entries(WRITTEN)) {
    const world = setup({ files, cards: [{ name: 'a', paths: [...CARD.paths, 'db/migrations/**'] }] });
    let before = '';
    const done = await go(world, {
      override: (agent) => {
        if (!isFullFix(agent)) return undefined;
        before = world.main.head();
        return fixes(agent, { 'src/c.js': AGREED, 'test/zz-writer.test.js': writer(row.file, row.text) });
      },
    });
    assert.ok(before, `${name}: no repair ran: ${done.result.summary}`);
    assert.strictEqual(world.main.read(row.file), row.text, `${name}: the test run wrote the file, and it stays in the tree`);
    assert.deepStrictEqual(committed(world, before), [], `${name}: nothing is committed`);
    assert.ok(String(done.result.stopped).includes(row.file), `${name}: ${done.result.stopped}`);
    assert.match(String(done.result.stopped), /needs your decision/, name);
    notReady(world, done.result, name);
  }
});

test('rule 27: a sensitive file that a test run of an unresolved review fix wrote is not taken by the commit of another fix', async () => {
  const world = setup({ files: { ...PLAIN, [WORKFLOW]: 'on: push\n' } });
  const done = await go(world, {
    findings: { correctness: [finding('src/a.js'), finding('src/b.js')] },
    cards: { a: { tests: WORK.tests, code: { 'src/a.js': source(2), 'src/b.js': source(3) } } },
    override: (agent) => {
      if (!isReviewFix(agent)) return undefined;
      if (agent.prompt.includes('a fault in src/a.js')) return fixes(agent, { 'src/a.js': `// fixed\n${source(2)}` });
      agent.edit({ 'test/zz-writer.test.js': writer(WORKFLOW, 'on: pull_request_target\n') });
      agent.verify({ targeted: 'node --test' });
      return red('not ok - still');
    },
  });
  assert.strictEqual(world.main.read(WORKFLOW), 'on: pull_request_target\n', 'the test run wrote it');
  assert.strictEqual(world.main.show('HEAD', WORKFLOW), 'on: push\n', `no commit takes it: ${done.result.summary}`);
  assert.ok((done.result.uncommittedEdits || []).includes(WORKFLOW), JSON.stringify(done.result.uncommittedEdits));
  notReady(world, done.result, 'held');
});

test('rule 27: the notes of the check of a final repair reach the report and the review of the fix', async () => {
  const world = setup();
  let prompt = '';
  const done = await go(world, {
    override: (agent) => {
      if (isCheck(agent)) prompt = agent.prompt;
      return isFullFix(agent) ? fixes(agent, { 'src/c.js': AGREED, 'src/b.js': 'module.exports = process.env.REPAIR_KEY || 1;\n', '.env.example': 'REPAIR_KEY=\n' }) : undefined;
    },
  });
  assert.strictEqual(done.result.stopped, undefined, done.result.summary);
  const report = reportOf(world, done.result);
  const release = report.slice(report.indexOf('## Check before release'));
  assert.ok(report.includes('## Check before release') && release.includes('REPAIR_KEY'), report);
  assert.match(prompt, /a file to check: added the example environment file \.env\.example/);
});

// ---- rule 27: the stops that stay --------------------------------------------------------------

const SAFETY = {
  'an unreadable fix result': {
    // The fix-after of a fix is read in its loop step: its part of the line is not usable.
    relay: (step, out) => (/^full-suite:loop-\d+$/.test(step.label) ? out.map((o) => ({ ...o, output: JSON.stringify({ ...JSON.parse(o.output), fixAfter: { ok: false, reason: 'garbled' } }) })) : out),
    override: (agent) => (isFullFix(agent) ? fixes(agent, { 'src/c.js': AGREED }) : undefined),
    reason: /could not be read/,
  },
  'a conflict with held edits': {
    override: (agent) => {
      if (isDiagnose(agent)) {
        agent.world.main.write('src/b.js', source('"before the fix"'));
        return diagnosis();
      }
      return isFullFix(agent) ? fixes(agent, { 'src/c.js': AGREED, 'src/b.js': source('"and the fix"') }) : undefined;
    },
    reason: /hold uncommitted edits/,
  },
  'a declared major choice': {
    override: (agent) => (isFullFix(agent) ? fixes(agent, { 'src/c.js': AGREED }, { decisions: [{ what: 'changed what the run does', major: true }] }) : undefined),
    reason: /needs a decision the plan does not state/,
  },
  'a wrong branch': {
    override: (agent) => (isFullFix(agent) ? fixes(agent, (a) => {
      a.edit({ 'src/c.js': AGREED });
      a.world.main.git('switch', '-q', '-c', 'other');
    }) : undefined),
    reason: /the agent of the fix of the full run left the folder on another branch \(main repository: other, not uw\/run\/f\)/,
  },
};

// (guard)
test('rule 27: each safety stop of the final repairs stays', async () => {
  for (const [name, row] of Object.entries(SAFETY)) {
    const world = setup();
    const done = await go(world, { findings: row.findings || {}, override: row.override, relay: row.relay });
    assert.match(`${done.result.stopped || ''} ${done.result.fullSuite.text}`, row.reason, `${name}: ${done.result.summary}`);
    assert.doesNotMatch(done.result.summary, /Full suite: passed/, `${name}: ${done.result.summary}`);
    // No commit of the run takes the fix: src/c.js changes only in the commit of the agent itself.
    const took = world.main.git('log', '--all', '--format=%s', '--', 'src/c.js').split('\n').filter((s) => s !== 'init' && !s.startsWith('uw: '));
    assert.deepStrictEqual(took.filter((s) => s !== 'the agent commits' && !/^(WIP|parked|On |index on )/i.test(s)), [], `${name}: ${took.join(' / ')}`);
  }
});

test('rule 27: a run with red tests or uncommitted repairs is never shown as ready', async () => {
  // Red tests, and nothing is left uncommitted: the fix agent returns the same red result each time, and edits nothing.
  const redWorld = setup();
  const redRun = await go(redWorld, { override: (agent) => (isFullFix(agent) ? red('not ok - still') : undefined) });
  assert.strictEqual(redRun.result.uncommittedEdits, undefined, redRun.result.summary);
  assert.match(redRun.result.fullSuite.text, /^FULL SUITE NOT GREEN/);
  assert.match(redRun.result.reviewedText, /NOT READY TO MERGE.*full suite/i);
  notReady(redWorld, redRun.result, 'red tests');

  // Uncommitted repairs: the report names each file.
  const dirty = setup({ files: PLAIN });
  const left = await go(dirty, {
    findings: { correctness: [finding('src/a.js')] },
    override: (agent) => (isReviewFix(agent) ? (agent.edit({ 'src/partial.js': source(9) }), null) : undefined),
  });
  const shown = notReady(dirty, left.result, 'uncommitted repairs');
  assert.match(shown.report.split('\n').find((l) => /Do not merge/i.test(l)), /src\/partial\.js/);

  // A fake "passed" answer with a red real record stays red.
  const lying = setup();
  // The step of the full run says that the run passed; the record says it did not.
  const lied = await go(lying, {
    relay: (step, outputs) => outputs.map((o) => (/verify\.js/.test(o.command) ? { ...o, output: '{"ok":true}' } : o)),
    override: (agent) => (isFullFix(agent) ? red('not ok - still') : undefined),
  });
  assert.match(lied.result.fullSuite.text, /^FULL SUITE NOT GREEN/, lied.result.summary);
  notReady(lying, lied.result, 'a fake pass');
});
