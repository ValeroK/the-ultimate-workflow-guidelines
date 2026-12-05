'use strict';

// PLAN-lighter-flow.md, card verify-run: whole runs for the needs N3 (restart) and N5 (host). The other needs are proved by their rule tests.
//
// What is real: run-start, the staged run script, every command of every command step, run-finish and the report it
// writes, run-worktree, the tests phase script, git, verify.js and the commit check, in temporary repositories
// (lib/run-harness.js). A fake answers only for a model role. Each test reads the final report file.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./lib/run-harness.js');
const { rowOf } = require(path.join(h.PLUGIN, 'lib', 'holds.js'));

const source = (value) => `module.exports = ${value};\n`;
const testOf = (name, value) => `const test = require('node:test');\nconst assert = require('node:assert');\ntest('${name} is ${value}', () => assert.strictEqual(require('../src/${name}.js'), ${value}));\n`;
const BASE_TEST = "require('node:test')('base', () => {});\n";
const FRONT = { test_command: 'node --test', test_related_command: 'node --test {tests}' };
const said = (r) => `${r.stdout}${r.stderr}`;
const card = (name, extra = {}) => ({ name, paths: [`src/${name}.js`, `test/${name}.test.js`], ...extra });
const work = (name) => ({ tests: { [`test/${name}.test.js`]: testOf(name, 2) }, code: { [`src/${name}.js`]: source(2) } });
const statuses = (result) => Object.fromEntries(result.cards.map((c) => [c.card, c.status]));

const succeeds = (world, args) => {
  const r = world.cli(args);
  assert.ok(r.status === 0 && r.json && r.json.ok === true, `${args.join(' ')} (exit ${r.status}):\n${said(r)}`);
  return r.json;
};

/** The final report file of a run, as run-finish writes it from the result of the run. */
function finalReport(world, result) {
  world.main.write('.ultimate-workflow/run/output.json', JSON.stringify({ result }));
  return world.main.read(succeeds(world, ['run-finish', '--output', '.ultimate-workflow/run/output.json', '--plan', world.planFile]).report);
}

/** The lines of one section of the report. */
function section(report, title) {
  const lines = report.split('\n');
  const from = lines.indexOf(`## ${title}`);
  if (from === -1) return [];
  const to = lines.findIndex((l, i) => i > from && l.startsWith('## '));
  return lines.slice(from + 1, to === -1 ? lines.length : to).filter(Boolean);
}
/** The notes of the report: the two sections that hold them. */
const notesOf = (report) => [...section(report, 'Notes, warnings and flags'), ...section(report, 'Check before release')];

/** The summary and the report of a run that is ready to merge. */
function ready(world, result, report) {
  assert.doesNotMatch(result.summary, /NOT READY|NOT REVIEWED|NOT GREEN/, result.summary);
  assert.match(report, /Before merging: /, report);
  assert.doesNotMatch(report, /Do not merge/i, report);
  assert.match(report, /Reviewed by the experts at /, report);
}

/** The subjects of the card commits since `from`. */
const cardCommits = (world, from) => world.main.git('log', '--reverse', '--format=%s', `${from}..HEAD`).split('\n').filter((l) => /^card /.test(l)).map((l) => l.split(':')[0].slice(5));

// A new test that passes before the code, and what the tester says when its one repair pass leaves it so.
const PASSES = (name) => `require('node:test')('${name} loads', () => require('node:assert').ok(require('../src/${name}.js') !== undefined));\n`;
const passingId = (name) => `test/${name}-loads.test.js::${name} loads`;
const firstPassing = (name, beside) => (agent) => {
  agent.edit({ [`test/${name}-loads.test.js`]: PASSES(name), ...beside });
  return { filesWritten: [`test/${name}-loads.test.js`, ...Object.keys(beside)], testsFailAsExpected: true, unexpectedlyPassing: [passingId(name)], testCommand: 'node --test', targetedCommand: 'node --test', summary: 'written' };
};
const stillPassing = (name, why) => ({ filesWritten: [`test/${name}-loads.test.js`], testsFailAsExpected: false, unexpectedlyPassing: [passingId(name)], passingReasons: [{ test: passingId(name), why }], summary: 'it cannot fail' });

// ---- N3 ----------------------------------------------------------------------------------------

/** Every file of a checkout outside git's own folder and the plugin's folder, with its bytes. */
function treeBytes(dir, rel = '') {
  return fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).flatMap((e) => {
    const at = rel ? `${rel}/${e.name}` : e.name;
    // The run's own worktree lies under .claude/worktrees of the main checkout.
    if (e.name === '.git' || e.name === '.ultimate-workflow' || at === '.claude/worktrees') return [];
    return e.isDirectory() ? treeBytes(dir, at) : [[at, fs.readFileSync(path.join(dir, at)).toString('base64')]];
  }).sort();
}
const picture = (repo) => ({ head: repo.head(), branch: repo.branch(), status: repo.status(), bytes: treeBytes(repo.dir) });

test('rule 7: N3 an interrupted run restarts, saves the uncommitted work and finishes with no question', async () => {
  const cards = [card('a', { paths: ['src/a.js', 'test/a.test.js', 'test/a-loads.test.js', 'test/base.test.js'] }), card('b', { depends: ['a'] })];
  const world = h.createWorld({ files: { 'src/a.js': source(1), 'src/b.js': source(1), 'test/base.test.js': BASE_TEST }, plan: h.planText({ front: FRONT, cards }) });
  const origin = world.main;
  const made = succeeds(world, ['run-worktree', '--plan', world.planFile, '--feature', 'f']);
  const checkout = picture(origin);
  world.moveTo(made.folder);
  const head = world.main.head();

  const PARTIAL = 'module.exports = 1; // MARK-partial work of the interrupted round\n';
  const NOTES = 'MARK-untracked notes of the interrupted round\n';
  let interrupted = true;
  const models = h.standardModels({
    cards: { b: work('b') },
    override: (agent) => {
      if (agent.who === 'a') {
        if (agent.role === 'write-tests') return firstPassing('a', { 'test/a.test.js': testOf('a', 2) })(agent);
        if (agent.role === 'repair-tests') return agent.writesUnproven(stillPassing('a', 'MARK-unproven-reason'));
        if (agent.role !== 'attempt-1') return undefined;
        const changed = agent.edit({ 'src/a.js': 'const key = process.env.MARK_RESTART_KEY;\nmodule.exports = key ? 3 : 2;\n', 'test/base.test.js': "require('node:test')('the base', () => {});\n" });
        return h.built(agent.verify(), changed, { testEdits: [{ file: 'test/base.test.js', why: 'MARK-test-change-reason' }], decisions: [{ what: 'MARK-minor-decision: the key is read one time', major: false }] });
      }
      // The session dies in the code round of card b, with its work uncommitted.
      if (agent.who === 'b' && agent.role === 'attempt-1' && interrupted) {
        agent.edit({ 'src/b.js': PARTIAL, 'notes-b.txt': NOTES });
        throw new Error('MARK-the session ends here');
      }
      return undefined;
    },
  });
  await assert.rejects(world.run(world.start(), models, { maxCalls: 100 }), /MARK-the session ends here/);
  assert.deepStrictEqual(cardCommits(world, head), ['a']);
  assert.ok(world.main.status().some((l) => l.includes('notes-b.txt')), 'the work of card b is uncommitted');

  interrupted = false;
  const restarted = world.start({ resume: true });
  assert.strictEqual(restarted.answer.needs, undefined, restarted.line);
  assert.strictEqual(restarted.answer.saved && restarted.answer.saved.branch, 'uw/saved/f-1', restarted.line);
  const done = await world.run(restarted, models, { maxCalls: 100 });
  assert.deepStrictEqual(statuses(done.result), { b: 'committed' }, done.result.summary);
  assert.strictEqual(done.result.stopped, undefined, done.result.summary);
  assert.deepStrictEqual(cardCommits(world, head), ['a', 'b']);
  const report = finalReport(world, done.result);
  ready(world, done.result, report);

  const once = (...parts) => assert.strictEqual(notesOf(report).filter((l) => parts.every((p) => l.includes(p))).length, 1, `not exactly one note with ${parts.join(' and ')}:\n${report}`);
  once('MARK-minor-decision');
  once('MARK_RESTART_KEY');
  once(rowOf(12).user, 'test/base.test.js', 'MARK-test-change-reason');
  once(rowOf(10).user, passingId('a'), 'MARK-unproven-reason');
  once(rowOf(7).user, 'uw/saved/f-1');

  assert.strictEqual(world.main.show('uw/saved/f-1', 'src/b.js'), PARTIAL, 'the saved bytes are still on the side branch');
  assert.strictEqual(world.main.show('uw/saved/f-1', 'notes-b.txt'), NOTES);
  assert.deepStrictEqual(picture(origin), checkout, 'the main checkout did not change');
});

// ---- N5 ----------------------------------------------------------------------------------------

test('rule 19: N5 an unplanned host holds one card, its dependent waits and an independent card commits', async () => {
  const world = h.createWorld({ files: { 'src/a.js': source(1), 'src/b.js': source(1), 'src/c.js': source(1), 'test/base.test.js': BASE_TEST }, plan: h.planText({ front: FRONT, cards: [card('a'), card('b', { depends: ['a'] }), card('c')] }) });
  const head = world.main.head();
  const HOSTED = "const url = 'https://api.unplanned.test/x';\nmodule.exports = url ? 2 : 1;\n";
  const done = await world.run(world.start(), h.standardModels({
    cards: { a: { tests: work('a').tests, code: { 'src/a.js': HOSTED } }, c: work('c') },
  }), { maxCalls: 100 });
  assert.deepStrictEqual(statuses(done.result), { a: 'needs-decision', b: 'blocked', c: 'committed' }, done.result.summary);
  assert.match(done.result.cards.find((x) => x.card === 'a').reason, /calls the external host api\.unplanned\.test in src\/a\.js/);
  assert.deepStrictEqual(cardCommits(world, head), ['c']);
  assert.strictEqual(world.main.show('HEAD', 'src/a.js'), source(1));
  assert.strictEqual(world.main.show('uw/parked/f/a', 'src/a.js'), HOSTED, 'the held work is kept');
  // Rules 23 and 26: neither the final review nor the harvest starts, and b does not start.
  assert.deepStrictEqual(done.labels().filter((l) => /^(review|harvest)/.test(l) || l.startsWith('b:write') || l.startsWith('b:attempt')), []);
  const report = finalReport(world, done.result);
  assert.ok(section(report, 'Needs you').some((l) => l.startsWith('- a (needs-decision): ') && l.includes('api.unplanned.test')), report);
  assert.ok(notesOf(report).some((l) => l.startsWith('- card a: ') && l.includes(rowOf(19).user) && l.includes('needs your decision')), report);
  assert.match(section(report, 'Review').join('\n'), /Not run: waiting for a\b/, report);
  assert.match(section(report, 'Harvest').join('\n'), /Not run: waiting for a\b/, report);
  assert.match(report, /NOT REVIEWED/);
  assert.doesNotMatch(report, /Before merging: /, report);
});
