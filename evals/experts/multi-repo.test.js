'use strict';

// One plan for several repositories (internal/design/multi-repo-design.md). The session folder is the root, card paths
// are plain paths from it, and a path's repository is the nearest folder with `.git` at or above it. The run folder
// `<root>/.claude/worktrees/uw-<feature>` mirrors the root: one worktree on `uw/run/<feature>` for each repository the
// cards use. Every test runs the real commands on temporary repositories.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const CLI = path.join(PLUGIN, 'experts', 'experts.js');
const VERIFY = path.join(PLUGIN, 'hooks', 'verify.js');
const GATE = path.join(PLUGIN, 'hooks', 'gate.js');
const cards = require(path.join(PLUGIN, 'experts', 'cards.js'));
const tmpDirs = require('./lib/tmp-dirs.js');

const envOf = (gates) => {
  const e = { ...process.env, ULTIMATE_WORKFLOW_GATES: gates ? 'on' : '' };
  delete e.NODE_TEST_CONTEXT;
  return e;
};
const cli = (dir, args, gates = false) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8', env: envOf(gates) });
const json = (r) => {
  const last = r.stdout.trim().split(/\r?\n/).pop();
  assert.ok(last && last.startsWith('{'), `no JSON line; stdout: ${r.stdout} stderr: ${r.stderr}`);
  return JSON.parse(last);
};
const git = (dir, ...a) => {
  const r = spawnSync('git', a, { cwd: dir, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${a.join(' ')} in ${dir}: ${r.stderr}`);
  return r.stdout.trim();
};
const write = (dir, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};
const read = (dir, rel) => fs.readFileSync(path.join(dir, rel), 'utf8');
const verify = (dir, ...a) => spawnSync(process.execPath, [VERIFY, '--plan', 'PLAN-two.md', ...a], { cwd: dir, encoding: 'utf8', env: envOf(true) });

/** A test command that passes and prints a count the plugin reads. */
const TEST_JS = (name) => `console.log('ok 1 - ${name}::works\\n# tests 1\\n# pass 1\\n# fail 0');\n`;

/** A git repository with one commit, at `dir`. */
function repo(dir, name) {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@localhost');
  git(dir, 'config', 'user.name', 't');
  git(dir, 'config', 'core.autocrlf', 'false');
  write(dir, '.gitignore', '.ultimate-workflow/\n');
  write(dir, 't.test.js', TEST_JS(name));
  write(dir, 'src/keep.js', 'module.exports = 1;\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
  return dir;
}

/** A confirmed plan: `front` adds header lines, `list` is `[name, paths]` for each card. */
function plan(front, list) {
  return `---
phase: build
plan_confirmed: false
tests_confirmed: false
${front.join('\n')}
experts: []
---

# PLAN: two

## Cards

${list.map(([name, paths]) => `- ${name}: card ${name}\n  paths: ${paths.join(', ')}`).join('\n')}

## Tests

${list.map(([name]) => `### ${name}: card ${name}\n\n- it works`).join('\n\n')}
`;
}

const confirm = (root) => {
  for (const key of ['plan_confirmed', 'tests_confirmed']) json(cli(root, ['present', '--confirm', key, '--plan', 'PLAN-two.md']));
};

/** A workspace folder that is no repository, holding the repositories `api` and `web`. */
function workspace(list = [['a', ['api/src/**']], ['b', ['web/src/**']]]) {
  const root = fs.realpathSync(tmpDirs.make('uw-workspace-'));
  repo(path.join(root, 'api'), 'api');
  repo(path.join(root, 'web'), 'web');
  write(root, 'PLAN-two.md', plan(['test_command@api: node t.test.js', 'test_command@web: node t.test.js'], list));
  confirm(root);
  return { root, run: path.join(root, '.claude', 'worktrees', 'uw-two') };
}

/** A repository with a nested repository `demo` in it; the root's `info/exclude` does not name it yet. */
function nested() {
  const root = fs.realpathSync(tmpDirs.make('uw-nested-'));
  repo(root, 'main');
  write(root, 'PLAN-two.md', plan(['test_command: node t.test.js', 'test_command@demo: node t.test.js'], [['main', ['src/main/**']], ['both', ['src/both/**', 'demo/src/both/**', 'demo/test/**']]]));
  git(root, 'add', 'PLAN-two.md');
  git(root, 'commit', '-q', '-m', 'the plan');
  repo(path.join(root, 'demo'), 'demo');
  confirm(root);
  return { root, run: path.join(root, '.claude', 'worktrees', 'uw-two') };
}

const worktree = (root) => json(cli(root, ['run-worktree', '--plan', 'PLAN-two.md', '--feature', 'two']));
const start = (run, ...extra) => json(cli(run, ['run-start', '--plan', 'PLAN-two.md', '--feature', 'two', ...extra]));
const branchOf = (dir) => git(dir, 'rev-parse', '--abbrev-ref', 'HEAD');
/** What "unchanged" means for a checkout of the user: its HEAD, its branch, its status and the bytes of its files. */
function checkout(dir) {
  const files = {};
  const walk = (rel) => {
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const at = rel ? `${rel}/${e.name}` : e.name;
      if (e.name === '.git' || at === '.claude' || at === '.ultimate-workflow') continue;
      if (e.isDirectory()) walk(at);
      else files[at] = read(dir, at);
    }
  };
  walk('');
  return { head: git(dir, 'rev-parse', 'HEAD'), branch: branchOf(dir), status: git(dir, 'status', '--porcelain'), files };
}

test('a workspace folder that is no repository: run-worktree makes a worktree of each repository at the same place, and run-start starts there', () => {
  const w = workspace();
  const made = worktree(w.root);
  assert.equal(made.ok, true, JSON.stringify(made));
  assert.equal(made.folder, w.run);
  assert.deepStrictEqual(made.repos, ['api', 'web']);
  assert.equal(made.planMoved, true, 'the plan moves to the run folder');
  assert.ok(!fs.existsSync(path.join(w.run, '.git')), 'the run folder of a workspace is no repository');
  for (const name of ['api', 'web']) {
    assert.equal(branchOf(path.join(w.run, name)), 'uw/run/two', name);
    assert.equal(read(path.join(w.run, name), 'src/keep.js'), read(path.join(w.root, name), 'src/keep.js'), `${name}: the same file at the same place`);
  }
  const s = start(w.run);
  assert.equal(s.ok, true, JSON.stringify(s));
  assert.deepStrictEqual(s.repos.map((r) => [r.name, r.dir, r.baseline.taken]), [['api', path.join(w.run, 'api'), true], ['web', path.join(w.run, 'web'), true]]);
  // A card of one repository commits there, and the plan, which is in no repository, records it.
  write(w.run, 'api/src/x.js', 'module.exports = 2;\n');
  assert.equal(verify(w.run, '--repo', 'api').status, 0);
  const c = json(cli(w.run, ['card-commit', '--plan', 'PLAN-two.md', '--card', 'a', '--feature', 'two', '--full-at-end'], true));
  assert.equal(c.ok, true, JSON.stringify(c));
  assert.deepStrictEqual(git(path.join(w.run, 'api'), 'show', '--name-only', '--format=', 'HEAD').split('\n'), ['src/x.js']);
  assert.equal(cards.findCard(read(w.run, 'PLAN-two.md'), 'a').committed, `api=${c.repos[0].commit}`);
  // The review of the run reads each repository's changes by their plan paths; the folder itself has none.
  const p = JSON.parse(cli(w.run, ['prepare', '--range', 'none..HEAD', '--feature', 'two']).stdout);
  assert.deepStrictEqual(p.files, ['api/src/x.js']);
  assert.match(fs.readFileSync(p.diffFile, 'utf8'), /^diff --git a\/api\/src\/x\.js b\/api\/src\/x\.js$/m);
});

test('a repository with a nested repository: its info/exclude names the nested folder, and each gets a worktree', () => {
  const n = nested();
  assert.notEqual(spawnSync('git', ['check-ignore', '-q', 'demo/x'], { cwd: n.root }).status, 0, 'the fixture: nothing names demo yet');
  const made = worktree(n.root);
  assert.equal(made.ok, true, JSON.stringify(made));
  const exclude = read(n.root, '.git/info/exclude');
  assert.match(exclude, /^\/demo\/$/m);
  assert.match(exclude, /^\.claude\/worktrees\/$/m);
  assert.equal(branchOf(n.run), 'uw/run/two');
  assert.equal(branchOf(path.join(n.run, 'demo')), 'uw/run/two');
  assert.deepStrictEqual(git(n.run, 'status', '--porcelain').split('\n').filter((l) => l && !l.endsWith('PLAN-two.md')), [], 'the root worktree does not see the nested one');
  assert.equal(start(n.run).ok, true);
});

test('work committed in another repository after the review is not recorded as reviewed', () => {
  const { finishRun } = require(path.join(PLUGIN, 'experts', 'autopilot.js'));
  const n = nested();
  assert.equal(worktree(n.root).ok, true);
  assert.equal(start(n.run).ok, true);
  const demo = path.join(n.run, 'demo');
  const heads = { '': git(n.run, 'rev-parse', 'HEAD'), demo: git(demo, 'rev-parse', 'HEAD') };
  const result = { feature: 'two', summary: 'S. OLD', reviewedText: 'OLD', reviewed: { head: '@@HEAD@@', open: 0 }, finish: { record: { review: true, open: 0, heads } } };
  assert.notEqual(finishRun(n.run, result).patch.reviewed, null);
  write(demo, 'src/late.js', 'module.exports = 1;\n');
  git(demo, 'add', '-A');
  git(demo, 'commit', '-q', '-m', 'by hand');
  const { done, patch } = finishRun(n.run, result);
  assert.equal(done.record, undefined);
  assert.equal(patch.reviewed, null);
  assert.match(patch.summary, /^S\. NOT REVIEWED: work was committed after the review of demo [0-9a-f]+$/);
});

test('a session in a linked worktree with a nested repository that the main checkout does not have: the run starts with it', () => {
  const n = nested();
  const linked = path.join(path.dirname(n.root), `${path.basename(n.root)}-linked`);
  git(n.root, 'worktree', 'add', '-q', '-b', 'side', linked);
  fs.renameSync(path.join(n.root, 'demo'), path.join(linked, 'demo'));
  write(linked, 'PLAN-two.md', read(n.root, 'PLAN-two.md'));
  try {
    const made = worktree(linked);
    assert.equal(made.ok, true, JSON.stringify(made));
    const s = start(made.folder);
    assert.equal(s.ok, true, JSON.stringify(s));
    assert.deepStrictEqual(s.repos.map((r) => r.name), ['demo']);
  } finally {
    fs.rmSync(linked, { recursive: true, force: true });
  }
});

test('a card path in no git repository: present names it for the agent to repair, and run-worktree refuses it', () => {
  const w = workspace([['a', ['api/src/**']], ['notes', ['docs/notes.md']]]);
  const r = json(cli(w.root, ['present', '--confirm', 'tests_confirmed', '--plan', 'PLAN-two.md']));
  assert.deepStrictEqual(r.noRepository, ['docs/notes.md (card notes)']);
  const refused = worktree(w.root);
  assert.deepStrictEqual([refused.ok, refused.needs], [false, 'repos'], JSON.stringify(refused));
  assert.match(refused.reason, /docs\/notes\.md \(card notes\)/);
  assert.ok(!fs.existsSync(path.join(w.root, '.claude')), 'nothing was made');
  // A plan whose paths are all in repositories has nothing to repair.
  const fine = workspace();
  assert.equal(json(cli(fine.root, ['present', '--confirm', 'tests_confirmed', '--plan', 'PLAN-two.md'])).noRepository, undefined);
});

test('the user\'s own checkouts are never switched or written, at start and at resume, and their uncommitted files stop nothing', () => {
  const w = workspace();
  write(w.root, 'api/src/mine.js', 'my own work\n');
  const before = ['api', 'web'].map((name) => checkout(path.join(w.root, name)));
  assert.equal(worktree(w.root).ok, true);
  assert.equal(start(w.run).ok, true);
  write(w.run, 'web/src/left.js', 'left by a run that died\n');
  const resumed = start(w.run, '--resume');
  assert.equal(resumed.ok, true, JSON.stringify(resumed));
  assert.deepStrictEqual(resumed.saved, { branch: 'uw/saved/two-1', files: ['web/src/left.js'] });
  assert.deepStrictEqual(['api', 'web'].map((name) => checkout(path.join(w.root, name))), before);
  assert.ok(!fs.existsSync(path.join(w.run, 'api', 'src', 'mine.js')), 'an uncommitted file of the user is not carried');
});

test('a commit inside the run folder is judged by the run plan; a commit in the user\'s own checkout has no plan to judge it', () => {
  const n = nested();
  assert.equal(worktree(n.root).ok, true);
  assert.equal(start(n.run).ok, true);
  const hook = (command) => spawnSync(process.execPath, [GATE], { input: JSON.stringify({ hook_event_name: 'PreToolUse', cwd: n.run, tool_name: 'Bash', tool_input: { command } }), encoding: 'utf8', env: envOf(true) });
  // The run folder holds a change with no test record: the plan's check refuses it.
  write(n.run, 'src/main/m.js', 'module.exports = 2;\n');
  write(n.run, 'demo/src/both/b.js', 'module.exports = 2;\n');
  const inside = hook(`git -C ${path.join(n.run, 'demo')} commit -am x`);
  assert.equal(inside.status, 2, inside.stdout);
  assert.match(JSON.parse(inside.stdout).hookSpecificOutput.permissionDecisionReason, /Gate G\d/);
  write(n.root, 'demo/src/keep.js', 'module.exports = 3;\n');
  const outside = hook(`git -C ${path.join(n.root, 'demo')} commit -am x`);
  assert.equal(outside.status, 0, outside.stdout);
});

/** The nested layout, started, with card `both` committed in the two repositories. */
function committedBoth() {
  const n = nested();
  assert.equal(worktree(n.root).ok, true);
  assert.equal(start(n.run).ok, true);
  write(n.run, 'src/both/a.js', 'module.exports = 1;\n');
  write(n.run, 'demo/src/both/b.js', 'module.exports = 2;\n');
  assert.equal(verify(n.run, '--full').status, 0);
  const refused = json(cli(n.run, ['card-commit', '--plan', 'PLAN-two.md', '--card', 'both', '--feature', 'two', '--full-at-end'], true));
  assert.deepStrictEqual([refused.ok, refused.gate, refused.repo], [false, 'G7', 'demo'], JSON.stringify(refused));
  assert.match(refused.reason, /verify\.js --plan PLAN-two\.md --repo demo/);
  assert.equal(verify(n.run, '--repo', 'demo').status, 0);
  const c = json(cli(n.run, ['card-commit', '--plan', 'PLAN-two.md', '--card', 'both', '--feature', 'two', '--full-at-end', '--claimed', `${path.join(n.run, 'demo', 'src', 'both', 'b.js')},src/both/a.js`], true));
  assert.equal(c.ok, true, JSON.stringify(c));
  return { ...n, commit: c };
}

test('card-commit commits in each repository, the plan records each commit, and the handoff names the files by their plan paths', () => {
  const t = committedBoth();
  assert.deepStrictEqual(git(path.join(t.run, 'demo'), 'show', '--name-only', '--format=', 'HEAD').split('\n'), ['src/both/b.js']);
  assert.deepStrictEqual(git(t.run, 'show', '--name-only', '--format=', 'HEAD').split('\n').sort(), ['PLAN-two.md', 'src/both/a.js']);
  assert.equal(cards.findCard(read(t.run, 'PLAN-two.md'), 'both').committed, `${t.commit.commit} demo=${t.commit.repos[0].commit}`);
  assert.deepStrictEqual(t.commit.missingClaims, [], 'an absolute path in the run folder is its plan path');
  const h = read(t.run, t.commit.handoff);
  assert.match(h, /- added src\/both\/a\.js/);
  assert.match(h, /- added demo\/src\/both\/b\.js/);
});

test('the review diff names each file of each repository by its plan path, with no banner', () => {
  const t = committedBoth();
  const run = JSON.parse(read(t.run, '.ultimate-workflow/run/two/run.json'));
  const p = JSON.parse(cli(t.run, ['prepare', '--range', `${run.workBase}..HEAD`, '--feature', 'two']).stdout);
  assert.match(p.repos.demo, new RegExp(`^${run.repos.demo.base}\\.\\.[0-9a-f]{12}$`));
  assert.deepStrictEqual(p.files.filter((f) => f.startsWith('src/both') || f.startsWith('demo/')).sort(), ['demo/src/both/b.js', 'src/both/a.js']);
  const diff = fs.readFileSync(p.diffFile, 'utf8');
  assert.match(diff, /^diff --git a\/demo\/src\/both\/b\.js b\/demo\/src\/both\/b\.js$/m);
  assert.match(diff, /^\+\+\+ b\/demo\/src\/both\/b\.js$/m);
  assert.doesNotMatch(diff, /=== repository|[ab]\/demo:/);
  // A later review starts, in the nested repository, where the last review ended.
  const rec = json(cli(t.run, ['run-state', '--feature', 'two', '--record', '--review', '--open', '0']));
  write(t.run, 'demo/src/both/later.js', 'module.exports = 3;\n');
  git(path.join(t.run, 'demo'), 'add', '-A');
  git(path.join(t.run, 'demo'), 'commit', '-q', '-m', 'later');
  const moved = json(cli(t.run, ['run-state', '--feature', 'two']));
  assert.equal(moved.reposMoved, true);
  const later = JSON.parse(cli(t.run, ['prepare', '--range', `${moved.reviewedHead}..HEAD`, '--feature', 'two']).stdout);
  assert.match(later.repos.demo, new RegExp(`^${rec.repoHeads.demo}\\.\\.`));
  assert.deepStrictEqual(later.files, ['demo/src/both/later.js']);
});

test('park and unpark keep the work of each repository by its folder', () => {
  const n = nested();
  assert.equal(worktree(n.root).ok, true);
  assert.equal(start(n.run).ok, true);
  write(n.run, 'src/both/a.js', 'module.exports = 1;\n');
  write(n.run, 'demo/src/both/b.js', 'module.exports = 2;\n');
  write(n.run, 'demo/test/b.test.js', 'x\n');
  const p = json(cli(n.run, ['park', '--plan', 'PLAN-two.md', '--card', 'both', '--feature', 'two', '--reason', 'not green: red three times']));
  assert.equal(p.ok, true, JSON.stringify(p));
  assert.deepStrictEqual(p.repos.map((x) => [x.repo, x.files]), [['demo', 2]]);
  assert.equal(git(path.join(n.run, 'demo'), 'status', '--porcelain'), '');
  assert.match(git(n.run, 'log', '-1', '--format=%B', p.branch), /^Parked-repos: demo$/m);
  const u = json(cli(n.run, ['unpark', '--plan', 'PLAN-two.md', '--card', 'both', '--feature', 'two']));
  assert.equal(u.ok, true, JSON.stringify(u));
  assert.deepStrictEqual(u.repos, ['demo']);
  assert.ok(u.testFiles.includes('demo/test/b.test.js'), JSON.stringify(u.testFiles));
  assert.equal(read(n.run, 'demo/src/both/b.js'), 'module.exports = 2;\n');
});

test('a start that stops halfway keeps what it made and names it; run-start in the run folder makes the rest', () => {
  const w = workspace();
  // A lock on the branch name lets the check pass and makes git refuse the second worktree.
  const lock = path.join(w.root, 'web', '.git', 'refs', 'heads', 'uw', 'run', 'two.lock');
  write(path.dirname(lock), path.basename(lock), '');
  const half = worktree(w.root);
  assert.deepStrictEqual([half.ok, half.needs, half.made], [false, 'worktree', [path.join(w.run, 'api')]], JSON.stringify(half));
  assert.match(half.reason, /Made and kept: .*api/);
  assert.match(half.reason, /run run-start in the run folder/);
  assert.equal(branchOf(path.join(w.run, 'api')), 'uw/run/two');
  assert.ok(!fs.existsSync(path.join(w.run, 'web')));
  assert.ok(fs.existsSync(path.join(w.run, 'PLAN-two.md')), 'the plan is in the run folder');
  // The cause is still there: run-start says so and removes nothing.
  const again = start(w.run);
  assert.deepStrictEqual([again.ok, again.needs], [false, 'repos'], JSON.stringify(again));
  assert.equal(branchOf(path.join(w.run, 'api')), 'uw/run/two');
  fs.rmSync(lock);
  const s = start(w.run);
  assert.equal(s.ok, true, JSON.stringify(s));
  assert.equal(branchOf(path.join(w.run, 'web')), 'uw/run/two');
  assert.deepStrictEqual(s.repos.map((r) => r.name), ['api', 'web']);
});

test('full-record --repo and verify.js --repo take the repository by its folder in the run folder', () => {
  const t = committedBoth();
  const before = json(cli(t.run, ['full-record', '--plan', 'PLAN-two.md', '--repo', 'demo']));
  assert.deepStrictEqual([before.current, before.passed, before.repo], [false, false, 'demo']);
  assert.equal(verify(t.run, '--repo', 'demo', '--full').status, 0);
  assert.ok(fs.existsSync(path.join(t.run, 'demo', '.ultimate-workflow', 'verify.json')), 'the record is in that repository');
  const after = json(cli(t.run, ['full-record', '--plan', 'PLAN-two.md', '--repo', 'demo']));
  assert.deepStrictEqual([after.current, after.passed], [true, true]);
  const none = verify(t.run, '--repo', 'web');
  assert.equal(none.status, 2);
  assert.match(none.stderr, /no card of the plan PLAN-two\.md has a path in a repository at the folder "web"/);
});

test('a restart save that fails in a later repository leaves no side branch in any, and changes no file', () => {
  const autopilot = require(path.join(PLUGIN, 'experts', 'autopilot.js'));
  const root = fs.realpathSync(tmpDirs.make('uw-save-'));
  const places = ['a', 'b'].map((name) => {
    const dir = path.join(root, name);
    fs.mkdirSync(dir);
    git(dir, 'init', '-q', '-b', 'main');
    git(dir, 'config', 'user.email', 't@example.com');
    git(dir, 'config', 'user.name', 't');
    write(dir, 'x.txt', 'base\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'base');
    write(dir, 'x.txt', `work in ${name}\n`);
    return { name, dir };
  });
  // A lock on the side branch's name makes git refuse to write it in the second repository.
  write(places[1].dir, '.git/refs/heads/uw/saved/f-1.lock', '');
  const out = autopilot.saveRunWork(places[0].dir, { feature: 'f', places, dirty: places.map((p) => ({ ...p, files: ['x.txt'] })) });
  assert.ok(out.stop, JSON.stringify(out));
  assert.strictEqual(out.saved, undefined);
  assert.match(out.stop.reason, /uw\/saved\/f-1 could not be written/);
  assert.strictEqual(git(places[0].dir, 'for-each-ref', 'refs/heads/uw/'), '');
  for (const p of places) assert.strictEqual(fs.readFileSync(path.join(p.dir, 'x.txt'), 'utf8'), `work in ${p.name}\n`, 'no file was put back');
  assert.ok(!fs.existsSync(path.join(places[0].dir, '.ultimate-workflow', 'run', 'f', 'saved.json')), 'nothing is recorded as saved');
});
