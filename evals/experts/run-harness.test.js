'use strict';

// PLAN-run-faults.md, card 0. The real run.js and the real command steps in temporary repositories (evals/experts/lib/
// run-harness.js); only the model roles are fakes. Three tests are KNOWN REDS until their fix: R2 and R3 (card 3) and
// E1 part A (card 2).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./lib/run-harness.js');

const BASE_TEST = "const test = require('node:test');\ntest('base', () => {});\n";
const testOf = (name, value) => `const test = require('node:test');\nconst assert = require('node:assert');\ntest('${name} is ${value}', () => assert.strictEqual(require('../src/${name}.js'), ${value}));\n`;
const source = (value) => `module.exports = ${value};\n`;
const card = (name, extra = {}) => ({ name, paths: [`src/${name}.js`, `test/${name}.test.js`], ...extra });
const work = (name) => ({ tests: { [`test/${name}.test.js`]: testOf(name, 2) }, code: { [`src/${name}.js`]: source(2) } });
const FRONT = { test_command: 'node --test', test_related_command: 'node --test {tests}' };
const FILES = { 'src/a.js': source(1), 'src/b.js': source(1), 'test/base.test.js': BASE_TEST };

/** The experts named by the review whose labels start with `<tag>:`, once each. */
const lensesOf = (done, tag) => [...new Set(done.calls.map((c) => new RegExp(`^${tag}:([a-z-]+)(:retry)?$`).exec(c.label)).filter(Boolean).map((m) => m[1]))]
  .filter((n) => !['prepare', 'record', 'recheck', 'refute'].includes(n))
  .sort();

/** The core lenses the first review called: its agents of the general reviewer, without the one that checks the findings. */
const coreLensesOf = (done) => [...new Set(done.calls.filter((c) => c.agentType.endsWith(':uw-reviewer') && /^review:/.test(c.label)).map((c) => c.label.replace(/^review:|:retry$/g, '')))]
  .filter((n) => n !== 'refute')
  .sort();

const finding = (file, what) => ({ file, line: 1, what, howItFails: 'the value it returns is wrong', confidence: 'high', severity: 'high' });

test('harness: a two-card run commits both cards through the real commands', async () => {
  const world = h.createWorld({ files: FILES, plan: h.planText({ front: FRONT, cards: [card('a'), card('b')] }) });
  const started = world.start();
  const base = world.main.head();
  const done = await world.run(started, h.standardModels({ cards: { a: work('a'), b: work('b') } }));

  assert.strictEqual(done.result.ok, true, JSON.stringify(done.result));
  assert.deepStrictEqual(done.result.counts, { committed: 2 }, done.result.summary);
  assert.strictEqual(world.main.branch(), 'uw/run/f');
  const commits = world.main.git('log', '--reverse', '--format=%H', `${base}..uw/run/f`).split('\n');
  assert.strictEqual(commits.length, 2, world.main.git('log', '--oneline', `${base}..HEAD`));
  assert.deepStrictEqual(world.main.filesOf(commits[0]), ['PLAN-f.md', 'src/a.js', 'test/a.test.js']);
  assert.deepStrictEqual(world.main.filesOf(commits[1]), ['PLAN-f.md', 'src/b.js', 'test/b.test.js']);

  const plan = world.main.read('PLAN-f.md');
  const committed = [...plan.matchAll(/^ {2}committed: (\S+)$/gm)].map((m) => m[1]);
  assert.deepStrictEqual(committed, commits.map((c) => c.slice(0, 12)), plan);

  const record = JSON.parse(world.main.read('.ultimate-workflow/verify.json'));
  assert.deepStrictEqual({ mode: record.mode, passed: record.passed, head: record.head, command: record.command }, { mode: 'full', passed: true, head: commits[1], command: 'node --test' });
  const proof = world.cli(['full-record']);
  assert.deepStrictEqual({ current: proof.json.current, passed: proof.json.passed }, { current: true, passed: true }, proof.stdout);

  // The last card's own commit cannot hold its sha, so the plan is the one file the script leaves changed. run-finish,
  // the step that ends a run, commits it, and the tree is then clean.
  assert.deepStrictEqual(world.main.status(), [' M PLAN-f.md']);
  world.main.write('.ultimate-workflow/run/output.json', JSON.stringify({ result: done.result }));
  const finished = world.cli(['run-finish', '--output', '.ultimate-workflow/run/output.json', '--plan', 'PLAN-f.md']);
  assert.strictEqual(finished.json && finished.json.ok, true, finished.stdout + finished.stderr);
  assert.deepStrictEqual(world.main.status(), []);
  assert.deepStrictEqual(world.main.filesOf('HEAD'), ['PLAN-f.md']);
});

test('harness: a node test command in the temporary repository runs as a normal run', () => {
  const had = process.env.NODE_TEST_CONTEXT;
  process.env.NODE_TEST_CONTEXT = 'child-v8';
  let world;
  try {
    world = h.createWorld({ files: { 'src/a.js': source(1), 'test/a.test.js': testOf('a', 2) }, plan: h.planText({ front: { test_command: 'node --test' }, cards: [card('a')] }) });
  } finally {
    if (had === undefined) delete process.env.NODE_TEST_CONTEXT;
    else process.env.NODE_TEST_CONTEXT = had;
  }
  const full = () => world.sh(`node "${h.fwd(h.VERIFY)}" --plan PLAN-f.md --full`);
  const record = () => JSON.parse(world.main.read('.ultimate-workflow/verify.json'));

  // The source is changed, so the failure is not recorded as old (rule 9).
  world.main.write('src/a.js', source(3));
  const red = full();
  assert.notStrictEqual(red.status, 0, red.stdout + red.stderr);
  assert.match(red.stdout, /a is 2/);
  assert.strictEqual(record().passed, false);

  world.main.write('src/a.js', source(2));
  const green = full();
  assert.strictEqual(green.status, 0, green.stdout + green.stderr);
  assert.strictEqual(record().passed, true);
});

// The suite of E1 does what real ones do: it rewrites its timing file on every run, and it writes the lockfile again from
// the manifest (as npm and cargo do).
const SUITE = [
  "const fs = require('fs');",
  "const { spawnSync } = require('child_process');",
  "const manifest = JSON.parse(fs.readFileSync('package.json', 'utf8'));",
  "fs.writeFileSync('package-lock.json', JSON.stringify({ lockfileVersion: 3, packages: manifest.dependencies || {} }) + '\\n');",
  "fs.writeFileSync('times.json', JSON.stringify({ run: String(process.hrtime.bigint()) }) + '\\n');",
  "process.exit(spawnSync(process.execPath, ['--test', ...process.argv.slice(2)], { stdio: 'inherit' }).status);",
  '',
].join('\n');
const manifest = (dependencies) => `${JSON.stringify({ name: 'demo', version: '1.0.0', dependencies })}\n`;

test('E1 part A: park a card, commit a second card with a rewritten volatile file and a changed lockfile, resume the first, and no change is lost', async () => {
  const world = h.createWorld({
    files: { ...FILES, 'suite.js': SUITE, 'package.json': manifest({}), 'package-lock.json': '{"lockfileVersion":3,"packages":{}}\n', 'times.json': '{"run":"0"}\n' },
    plan: h.planText({
      front: { test_command: 'node suite.js', test_related_command: 'node suite.js {tests}', volatile_paths: 'times.json' },
      cards: [card('a'), card('b', { title: 'add the dependency left-pad', paths: ['src/b.js', 'test/b.test.js', 'package.json'] })],
    }),
  });
  const { main } = world;
  // Each loss, with the step that lost it: one run shows all of them.
  const lost = [];
  const same = (step, what, actual, expected) => {
    if (actual !== expected) lost.push(`${step}: ${what} is ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
  };
  const atStep = {};
  const second = work('b');
  const models = h.standardModels({
    cards: {
      // A major choice the plan does not state: the real decisions check holds the card, with its work parked.
      a: { ...work('a'), answer: { decisions: [{ what: 'keeps the result in a cache file', major: true }] } },
      b: { tests: second.tests, code: { ...second.code, 'package.json': manifest({ 'left-pad': '1.3.0' }) } },
    },
  });
  const done = await world.run(world.start(), models, {
    before(step) {
      if (step.label === 'a:park') atStep.park = main.read('times.json');
      if (step.label === 'b:close') atStep.commit = { times: main.read('times.json'), lock: main.read('package-lock.json') };
    },
    relay(step, outputs) {
      if (step.label === 'a:park') same('after the park', 'times.json in the tree', main.read('times.json'), atStep.park);
      if (step.label === 'b:close') {
        const committed = JSON.parse(outputs[0].output).commit;
        assert.strictEqual(committed.ok, true, outputs[0].output);
        atStep.second = main.head();
        same('the commit of card b', 'package-lock.json in the commit', main.show('HEAD', 'package-lock.json'), atStep.commit.lock);
        same('after the commit of card b', 'package-lock.json in the tree', main.read('package-lock.json'), atStep.commit.lock);
        same('after the commit of card b', 'times.json in the tree', main.read('times.json'), atStep.commit.times);
      }
      return outputs;
    },
  });
  const statuses = Object.fromEntries(done.result.cards.map((c) => [c.card, c.status]));
  assert.deepStrictEqual(statuses, { a: 'needs-decision', b: 'committed' }, done.result.summary);
  assert.notStrictEqual(atStep.park, '{"run":"0"}\n', 'the test run rewrote the volatile file before the park');
  assert.match(atStep.commit.lock, /left-pad/, 'the test run changed the lockfile before the commit of card b');
  const held = done.result.cards.find((c) => c.card === 'a').branch;
  const parked = Object.fromEntries(['src/a.js', 'test/a.test.js'].map((f) => [f, main.show(held, f)]));
  assert.deepStrictEqual(parked, { 'src/a.js': source(2), 'test/a.test.js': testOf('a', 2) });

  const timesBefore = main.read('times.json');
  const resumed = world.start({ resumeCard: 'a', accept: true, refused: true });
  if (!resumed.answer || resumed.answer.ok !== true) lost.push(`the resume of card a: run-start refused it: ${resumed.line}`);
  else {
    for (const [file, bytes] of Object.entries(parked)) same('after the resume', file, main.exists(file) ? main.read(file) : null, bytes);
    same('after the resume', 'times.json in the tree', main.read('times.json'), timesBefore);
    main.git('merge-base', '--is-ancestor', atStep.second, 'HEAD');
  }
  assert.deepStrictEqual(lost, [], `E1: changes were lost:\n${lost.join('\n')}`);
});

test('R2: a small change gets the smaller review in a run with the real prepare step', async () => {
  const world = h.createWorld({ files: FILES, plan: h.planText({ front: FRONT, cards: [card('a')] }) });
  const started = world.start();
  const done = await world.run(started, h.standardModels({
    // The build also writes a file that no card path covers.
    cards: { a: { tests: work('a').tests, code: { ...work('a').code, 'docs/stray.js': 'module.exports = 1;\n' } } },
    findings: { correctness: [finding('docs/stray.js', 'the stray module returns the wrong value')] },
    fix: { 'docs/stray.js': 'module.exports = 2;\n' },
  }));
  assert.deepStrictEqual(done.result.counts, { committed: 1 }, done.result.summary);
  assert.strictEqual(done.result.review.ran, true, JSON.stringify(done.result.review));
  assert.strictEqual(done.result.review.findings.length > 0, true, 'the finding on the stray file was confirmed');

  assert.deepStrictEqual(
    { coreLenses: coreLensesOf(done), fixedFiles: [...new Set((done.result.review.fixed || []).map((f) => f.file))] },
    { coreLenses: ['correctness', 'security'], fixedFiles: ['docs/stray.js'] },
    'R2: a small change must get the core lenses correctness and security only, and a file of the diff outside every card path must count as a file of the run'
  );
});

test('R3: the check of a review fix asks only the expert whose lens raised the finding', async () => {
  const world = h.createWorld({ files: FILES, plan: h.planText({ front: { ...FRONT, experts: '[developer, quality]' }, cards: [card('a')] }) });
  const started = world.start();
  const done = await world.run(started, h.standardModels({
    cards: { a: work('a') },
    findings: { quality: [finding('src/a.js', 'no test holds the value')] },
    fix: { 'src/a.js': `// the value the test holds\n${source(2)}` },
  }));
  assert.deepStrictEqual(done.result.counts, { committed: 1 }, done.result.summary);
  assert.deepStrictEqual(lensesOf(done, 'review').filter((n) => ['developer', 'quality'].includes(n)), ['developer', 'quality'], 'both planned experts reviewed the run');
  assert.deepStrictEqual((done.result.review.fixed || []).map((f) => f.lens), ['quality'], JSON.stringify(done.result.review));

  assert.deepStrictEqual(lensesOf(done, 'review-fixups'), ['quality'], 'R3: only the expert whose lens raised the fixed finding checks the fix');
});

test('harness: each command step runs for real and a command that fails reaches the script as it failed', async () => {
  const world = h.createWorld({ files: FILES, plan: h.planText({ front: FRONT, cards: [card('a')] }) });
  const started = world.start();
  let printed = null;
  const done = await world.run(started, h.standardModels({
    cards: { a: { tests: work('a').tests } },
    // The code round says green and never ran the tests, so the real commit check has no record of a passing run.
    override: (agent) => (agent.label === 'a:attempt-1' ? { green: true, filesChanged: agent.edit(work('a').code), summary: 'claims green' } : undefined),
  }), {
    before(step) {
      // What the process prints, asked on its own before the harness runs the step: a refused commit changes no file of the tree.
      // The close step runs the commit as its last part, so the same command with `card-commit` is asked.
      if (step.label === 'a:close') printed = world.sh(step.commands[0].replace(' card-close ', ' card-commit '));
    },
  });

  assert.ok(printed, 'the run reached the commit step');
  assert.strictEqual(printed.json.ok, false, printed.stdout);
  assert.strictEqual(printed.json.gate, 'G7', printed.stdout);
  const ran = done.commands.find((c) => c.label === 'a:close');
  assert.strictEqual(ran.status, printed.status);
  // The close step names the part that stopped it and holds that part's own line.
  assert.strictEqual(ran.json.stoppedAt, 'commit');
  assert.strictEqual(ran.json.loop.outcome, 'resolved');
  assert.strictEqual(ran.json.decisions.ok, true);
  assert.deepStrictEqual({ ok: ran.json.commit.ok, gate: ran.json.commit.gate, reason: ran.json.commit.reason }, { ok: false, gate: 'G7', reason: printed.json.reason });
  // The script's own words hold the reason the process printed.
  const [held] = done.result.cards;
  assert.strictEqual(held.status, 'parked', JSON.stringify(held));
  assert.strictEqual(held.reason, `the commit was refused: ${printed.json.reason}`.trim().replace(/\s*\r?\n\s*/g, ' '));
  // The markers: the file the park step writes for its command, and the files the commands made themselves.
  assert.strictEqual(world.main.read('.ultimate-workflow/run/f/cards/a/park-reason.txt'), `the commit was refused: ${printed.json.reason}`);
  assert.match(world.main.read('.ultimate-workflow/run/f/notifications.md'), /\*\*parked\*\* card a: the commit was refused/);
  assert.ok(world.main.git('rev-parse', '--verify', 'refs/heads/uw/parked/f/a'));
});

test('harness: an agent label that is no known model role and no command step fails the test', async () => {
  const world = h.createWorld({ files: FILES });
  const models = h.standardModels();
  const meta = "export const meta = {\n  name: 'x',\n}\n";
  const run = (body) => h.runSource(world, `${meta}${body}`, models);
  const names = (label) => (err) => err.message.includes(`"${label}"`) && /no known model role and no command step/.test(err.message);

  await assert.rejects(run("await agent('p', { label: 'nobody:knows' })\nreturn { ok: true }"), names('nobody:knows'));
  // The host's parallel() makes a thrown error null, and a script may catch one: the run fails all the same.
  await assert.rejects(run("await parallel([() => agent('p', { label: 'nobody:knows' })])\nreturn { ok: true }"), names('nobody:knows'));
  await assert.rejects(run("try { await agent('p', { label: 'nobody:knows' }) } catch {}\nreturn { ok: true }"), names('nobody:knows'));
  // A reviewer label that names no lens and no expert is unknown too.
  await assert.rejects(run("await parallel([() => agent('p', { label: 'review:nobody' })])\nreturn { ok: true }"), names('review:nobody'));

  const stepOf = (prompt) => run(`return await agent(${JSON.stringify(prompt)}, { label: 'a:step', schema: { required: ['outputs'] } }).catch(() => ({ ok: true }))`);
  const unreadable = (why) => (err) => err.message.includes('"a:step"') && /cannot read the command step/.test(err.message) && why.test(err.message);
  await assert.rejects(stepOf('Context.\n\nPlease run the checks.'), unreadable(/no list of shell commands/));
  await assert.rejects(stepOf('Context.\n\nRun each of these shell commands with the Bash tool, one per Bash call, in order. For each, report its last line.\n\n'), unreadable(/not command 1/));
  const marker = path.join(world.main.dir, 'ran.txt');
  await assert.rejects(stepOf('Context.\n\nFirst:\n1. Write the file ran.txt with the Write tool. Its whole content is between the markers, exactly, nothing added:\n<<<CONTENT\nx'), unreadable(/not closed/));
  assert.ok(!fs.existsSync(marker), 'nothing of a step that cannot be read is done');
});

test('briefs by role: the test writer gets the test brief and test skills, the code writer the code brief and code skills', async () => {
  const world = h.createWorld({ files: FILES, plan: h.planText({ front: FRONT, cards: [card('a')] }) });
  const done = await world.run(world.start(), h.standardModels({ cards: { a: work('a') } }));
  assert.strictEqual(done.result.ok, true, JSON.stringify(done.result));
  const prompt = (label) => String(done.calls.find((c) => c.label === label).prompt);
  const tests = prompt('a:write-tests');
  const code = prompt('a:attempt-1');
  const SKILL = (name) => new RegExp(`SKILLS for this card \\([^)]*\\b${name}\\b`);
  assert.match(tests, /STANDING BRIEF, from quality\./);
  assert.match(tests, SKILL('test-craft'));
  assert.doesNotMatch(tests, /from [^.]*developer/);
  assert.doesNotMatch(tests, SKILL('typescript-craft'));
  assert.doesNotMatch(tests, SKILL('surgical-change'));
  assert.match(code, /STANDING BRIEF, from developer\./);
  assert.match(code, SKILL('typescript-craft'));
  assert.doesNotMatch(code, /from [^.]*quality/);
  assert.doesNotMatch(code, SKILL('test-craft'));
});
