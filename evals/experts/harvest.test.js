'use strict';

// Harvest runs before the commit, so a commit range alone (origin/main..HEAD) is empty and the
// reader that looks at "what changed" would see nothing. It must be told to read the uncommitted
// work too. The wording of a prompt cannot be proven by a test; this keeps the instruction from
// being lost in a later edit, and checks the reader still gets the range.

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { loadWorkflow } = require('../security-expert/lib/run-workflow.js');

const SCRIPT = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow', 'phases', 'harvest.js');

async function readerPrompts(args) {
  const { calls } = await loadWorkflow(SCRIPT)(args, async (call) => {
    if (call.label === 'existing') return { gotchas: [], topicals: [], notes: '' };
    return { candidates: [] };
  });
  return Object.fromEntries(calls.map((c) => [c.label, c.prompt]));
}

test('a range the caller names is passed through, and the uncommitted work is still read', async () => {
  const prompts = await readerPrompts({ scope: 'a feature', range: 'abc123..HEAD' });
  assert.match(prompts.history, /range: abc123\.\.HEAD/);
  assert.match(prompts.history, /git diff HEAD/);
});

// ---- PLAN-memory-index, card harvest: headers for a new topical, the regenerated index, the migration ----
// PLAN-a-smaller-plugin-with-fewer-stops, card lessons (G12): the lessons are commits on the current branch.

const fs = require('node:fs');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

const REPO = path.join(__dirname, '..', '..');
const PAYLOAD = path.join(REPO, '.cursor-plugin', 'ultimate-workflow');
const CLI = path.join(PAYLOAD, 'experts', 'experts.js');
const RUN = path.join(PAYLOAD, 'phases', 'run.js');
const memory = require(path.join(PAYLOAD, 'lib', 'memory.js'));

const made = [];
process.on('exit', () => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});
const tmp = () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uw-harvest-')));
  made.push(dir);
  return dir;
};
const git = (cwd, ...a) => {
  const r = spawnSync('git', a, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
const env = { ...process.env, ULTIMATE_WORKFLOW_GATES: '' };
delete env.NODE_TEST_CONTEXT;
const cli = (cwd, ...a) => spawnSync(process.execPath, [CLI, ...a], { cwd, encoding: 'utf8', env });
const json = (r) => {
  const line = r.stdout.trim().split(/\r?\n/).pop();
  try {
    return JSON.parse(line);
  } catch {
    throw new Error(`not one JSON line: ${r.stdout} ${r.stderr}`);
  }
};
const put = (dir, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};
const get = (dir, rel) => fs.readFileSync(path.join(dir, rel), 'utf8');
// Untrimmed: a file's last newline is part of what a test may assert.
const show = (dir, rev, file) => {
  const r = spawnSync('git', ['show', `${rev}:${file}`], { cwd: dir, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git show ${rev}:${file}: ${r.stderr}`);
  return r.stdout;
};
const headOf = (dir) => git(dir, 'rev-parse', 'HEAD');
const lessonRefs = (dir) => git(dir, 'for-each-ref', '--format=%(refname)', 'refs/heads/uw/harvest/');
const times = (text, mark) => text.split(mark).length - 1;

const INTRO = '# Memory\n\nThe owner writes this part.\n\n';
const HOOKS = '---\ndescription: How enforcement works.\nread_when:\n  paths:\n    - hooks/**\n  keywords:\n    - heartbeat\nupdated: 2026-01-01\n---\n\n# Hooks\n\n## Key decisions\n\n- Fail open.\n\n## Other\n\ntext\n';
const PLAIN = '---\ndescription: A note with no decisions section.\nread_when:\n  keywords:\n    - plainword\n---\n\n# Plain\n\nbody\n';
const ONE = '---\ndescription: One cue.\nread_when:\n  paths:\n    - only/**\n---\n\n# One\n';
const OLD_HOOKS = '# Hooks\n\nLast updated 2026-01-01.\n\nbody\n';
const OLD_ENTRY = '- [memory/hooks.md](memory/hooks.md) - How enforcement works. **Read when** `hooks/**`, heartbeat.\n';

// A git project at its root: migrated (headers and markers) or not (the state before 4.8.0).
function project({ migrated = true, extra = {} } = {}) {
  const dir = tmp();
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@localhost');
  git(dir, 'config', 'user.name', 't');
  git(dir, 'config', 'core.autocrlf', 'false');
  put(dir, '.gitignore', '.ultimate-workflow/\n');
  put(dir, 'CLAUDE.md', '# Rules\n\n## Gotchas\n\n- Old one.\n');
  if (migrated) {
    const topicals = { 'memory/hooks.md': HOOKS, 'memory/plain.md': PLAIN, 'memory/one.md': ONE };
    for (const [f, t] of Object.entries(topicals)) put(dir, f, t);
    put(dir, 'memory.md', memory.renderIndex(INTRO, topicals));
  } else {
    put(dir, 'memory/hooks.md', OLD_HOOKS);
    put(dir, 'memory.md', INTRO + OLD_ENTRY);
  }
  for (const [f, t] of Object.entries(extra)) put(dir, f, t);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
  return dir;
}

function harvest(dir, feature, proposals) {
  put(dir, `.ultimate-workflow/run/${feature}/harvest.json`, JSON.stringify(proposals));
  return json(cli(dir, 'harvest-branch', '--feature', feature, '--from', `.ultimate-workflow/run/${feature}/harvest.json`));
}

// The files of a commit written to a fresh folder, so `memory check` can run on exactly that tree.
function exportTree(dir, rev) {
  const out = tmp();
  for (const f of git(dir, 'ls-tree', '-r', '--name-only', rev).split('\n')) put(out, f, show(dir, rev, f));
  return out;
}
const checks = (root) => spawnSync(process.execPath, [CLI, 'memory', 'check', '--root', root], { encoding: 'utf8' });

// Without the word in front of the colon, which names the step that made the commit.
const subjects = (dir, range) => git(dir, 'log', '--format=%s', range).split('\n').filter(Boolean).map((s) => s.split(' -> ')[0].replace(/^[\w-]+: /, ''));
const filesOf = (dir, rev) => git(dir, 'diff-tree', '--no-commit-id', '--name-only', '-r', rev).split('\n').filter(Boolean).sort();
const countSince = (dir, head) => Number(git(dir, 'rev-list', '--count', `${head}..HEAD`));
const NEW = { destination: 'memory', path: 'memory/parsing.md', text: '# Parsing\n\nHow it works.', description: 'How parsing works.', paths: ['lib/parse.js'], keywords: ['parser'], source: 'card 2', rationale: 'explains' };
const gotcha = (file, text, extra = {}) => ({ destination: 'gotcha', path: file, text, source: 's', rationale: 'r', ...extra });

test('lessons are commits on the current branch, one for each file', () => {
  const dir = project({ extra: { 'AGENTS.md': '# Agents\n\n## Gotchas\n\n- Old one.\n' } });
  const head = headOf(dir);
  const r = harvest(dir, 'f', [
    gotcha('AGENTS.md', '- LESSON-ONE beware.'),
    { destination: 'progress', path: 'progress.md', text: '- LESSON-FAULT stays open.', source: 's', rationale: 'r' },
    gotcha('AGENTS.md', '- LESSON-TWO beware.'),
    NEW,
  ]);
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(countSince(dir, head), 3, 'one commit for each destination, on the current branch');
  assert.strictEqual(git(dir, 'rev-parse', 'HEAD~3'), head, 'directly after the old HEAD');
  assert.strictEqual(git(dir, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
  assert.deepStrictEqual(['HEAD~2', 'HEAD~1', 'HEAD'].map((c) => filesOf(dir, c).join(' ')).sort(), ['AGENTS.md', 'memory.md memory/parsing.md', 'progress.md']);
  assert.strictEqual(times(get(dir, 'AGENTS.md'), 'LESSON-ONE'), 1);
  assert.strictEqual(times(get(dir, 'AGENTS.md'), 'LESSON-TWO'), 1);
  assert.match(get(dir, 'progress.md'), /LESSON-FAULT/);
  assert.match(get(dir, 'memory.md'), /memory\/parsing\.md/);
  assert.strictEqual(git(dir, 'status', '--porcelain', '--untracked-files=all'), '', 'the files in the folder equal HEAD');
  assert.strictEqual(lessonRefs(dir), '', 'no lesson branch');
});

test('a lesson for a file that is no document is refused and named', () => {
  const dir = project({ extra: { 'src/a.js': 'module.exports = 1;\n', 'requirements.txt': 'pytest\n', 'agents/x.md': '# X\n', 'real.md': '# Real\n' } });
  fs.symlinkSync('real.md', path.join(dir, 'linked.md'));
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'a link');
  const head = headOf(dir);
  const outside = `../${path.basename(dir)}-outside.md`;
  const bad = ['src/a.js', 'agents/x.md', '.claude/commands/y.md', 'requirements.txt', outside, 'linked.md'];
  const r = harvest(dir, 'f', [...bad.map((p) => gotcha(p, '- LESSON-BAD.')), gotcha('CLAUDE.md', '- LESSON-GOOD.')]);
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(countSince(dir, head), 1, 'the good lesson is committed, the others are not');
  assert.deepStrictEqual(filesOf(dir, 'HEAD'), ['CLAUDE.md']);
  assert.match(get(dir, 'CLAUDE.md'), /LESSON-GOOD/);
  assert.strictEqual(get(dir, 'src/a.js'), 'module.exports = 1;\n');
  assert.strictEqual(get(dir, 'requirements.txt'), 'pytest\n');
  assert.strictEqual(get(dir, 'real.md'), '# Real\n', 'nothing is written through the link');
  assert.ok(fs.lstatSync(path.join(dir, 'linked.md')).isSymbolicLink());
  assert.ok(!fs.existsSync(path.join(dir, outside)), 'nothing is written above the repository');
  assert.strictEqual(git(dir, 'status', '--porcelain', '--untracked-files=all'), '');
  for (const p of bad) {
    const entry = (r.refused || []).find((x) => x.path === p);
    assert.ok(entry && entry.reason, `${p} is refused with its path and a reason: ${JSON.stringify(r.refused)}`);
  }
});

test('the memory migration writes nothing through a link', () => {
  const dir = project({ migrated: false });
  const topical = git(dir, 'ls-files', 'memory/*.md').split('\n')[0];
  const target = `${dir}-target.txt`;
  fs.writeFileSync(target, 'mine\n');
  fs.rmSync(path.join(dir, topical));
  fs.symlinkSync(target, path.join(dir, topical));
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'a link');
  try {
    const r = harvest(dir, 'f', []);
    assert.strictEqual(fs.readFileSync(target, 'utf8'), 'mine\n');
    assert.ok((r.refused || []).some((x) => /through a link/.test(x.reason)), JSON.stringify(r));
  } finally {
    fs.rmSync(target);
  }
});

test('a lesson commit takes no other edit of the folder', () => {
  const agents = '# Agents\n\n## Gotchas\n\n- Old one.\n';
  const dir = project({ extra: { 'AGENTS.md': agents, 'src/a.js': 'module.exports = 1;\n' } });
  // Partly staged: one line in the index, one more only in the folder, at the place where a lesson would go.
  for (const [f, base, mark] of [['AGENTS.md', agents, '- USER'], ['src/a.js', 'module.exports = 1;\n', '// USER']]) {
    put(dir, f, `${base}${mark} staged\n`);
    git(dir, 'add', f);
    put(dir, f, `${base}${mark} staged\n${mark} not staged\n`);
  }
  put(dir, 'progress.md', 'USER text that git does not know\n');
  const head = headOf(dir);
  const mine = ['AGENTS.md', 'src/a.js', 'progress.md'];
  const state = () => ({
    index: git(dir, 'ls-files', '-s', '--', ...mine),
    folder: mine.map((f) => get(dir, f)),
    status: git(dir, 'status', '--porcelain', '--untracked-files=all', '--', ...mine),
  });
  const before = state();
  const r = harvest(dir, 'f', [
    gotcha('AGENTS.md', '- LESSON-AGENTS.'),
    { destination: 'progress', path: 'progress.md', text: '- LESSON-PROGRESS.', source: 's', rationale: 'r' },
    NEW,
  ]);
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(countSince(dir, head), 1, 'only the lesson that can be written safely');
  assert.deepStrictEqual(filesOf(dir, 'HEAD'), ['memory.md', 'memory/parsing.md']);
  assert.deepStrictEqual(state(), before, 'every byte of the user is still in the folder and the index');
  for (const f of ['AGENTS.md', 'progress.md']) {
    const entry = (r.refused || []).find((x) => x.path === f);
    assert.ok(entry && String(entry.reason).includes(f), `${f} is refused with a reason that names it: ${JSON.stringify(r.refused)}`);
  }
});

test('a new topical gets its header, memory.md lists it, and both are one commit', () => {
  const dir = project();
  const head = headOf(dir);
  const r = harvest(dir, 'f', [NEW]);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(countSince(dir, head), 1, 'the migrated project gets no migration commit');
  assert.deepStrictEqual(filesOf(dir, 'HEAD'), ['memory.md', 'memory/parsing.md']);
  const topical = show(dir, 'HEAD', 'memory/parsing.md');
  assert.ok(topical.startsWith('---\n'), 'the file starts with the header');
  const parsed = memory.parseHeader(topical);
  assert.deepStrictEqual(parsed.errors, []);
  assert.equal(parsed.header.description, 'How parsing works.');
  assert.deepStrictEqual(parsed.header.paths, ['lib/parse.js']);
  assert.deepStrictEqual(parsed.header.keywords, ['parser']);
  assert.match(topical, /# Parsing\n\nHow it works\./);
  const index = show(dir, 'HEAD', 'memory.md');
  assert.match(index, /- \[memory\/parsing\.md\]\(memory\/parsing\.md\) - How parsing works\./);
  assert.ok(index.startsWith(INTRO), 'text outside the markers is kept');
  assert.equal(checks(exportTree(dir, 'HEAD')).status, 0, 'memory check passes on the new tip');
});

test('a new topical without a description, or without paths and keywords, is refused and nothing is committed', () => {
  const dir = project();
  const head = headOf(dir);
  const noDescription = harvest(dir, 'a', [{ ...NEW, description: undefined }]);
  assert.match(noDescription.refused[0].reason, /description/);
  const noCue = harvest(dir, 'b', [{ ...NEW, paths: [], keywords: [] }]);
  assert.match(noCue.refused[0].reason, /paths|keywords/);
  const absent = harvest(dir, 'c', [{ destination: 'memory', path: 'memory/parsing.md', text: '# Parsing\n\nx', description: 'd', source: 's', rationale: 'r' }]);
  assert.match(absent.refused[0].reason, /paths or keywords/, 'missing altogether');
  assert.equal(headOf(dir), head);
});

test('add_paths merges into the header without duplicates, sets updated, and the text goes under Key decisions', () => {
  const dir = project();
  const before = new Date().toISOString().slice(0, 10);
  const r = harvest(dir, 'f', [{ destination: 'memory', path: 'memory/hooks.md', text: '- Heartbeat is written first.', add_paths: ['hooks/**', 'adapters/**'], add_keywords: ['heartbeat', 'adapter'], source: 'card 3', rationale: 'r' }]);
  assert.equal(r.ok, true, JSON.stringify(r));
  const after = new Date().toISOString().slice(0, 10);
  const text = show(dir, 'HEAD', 'memory/hooks.md');
  const { header } = memory.parseHeader(text);
  assert.deepStrictEqual(header.paths, ['hooks/**', 'adapters/**']);
  assert.deepStrictEqual(header.keywords, ['heartbeat', 'adapter']);
  assert.ok([before, after].includes(header.updated), `updated ${header.updated}`);
  assert.match(text, /## Key decisions\n[\s\S]*- Heartbeat is written first\.[\s\S]*## Other/, 'inside Key decisions, before the next heading');
  assert.match(show(dir, 'HEAD', 'memory.md'), /adapters\/\*\*/, 'the regenerated index shows the new path');
});

test('an existing topical with no Key decisions section gets the text at the end', () => {
  const dir = project();
  const r = harvest(dir, 'f', [{ destination: 'memory', path: 'memory/plain.md', text: 'Appended note.', add_keywords: ['extra'], source: 's', rationale: 'r' }]);
  assert.equal(r.ok, true, JSON.stringify(r));
  const text = show(dir, 'HEAD', 'memory/plain.md');
  assert.match(text, /body\n\nAppended note\.\n$/);
  assert.deepStrictEqual(memory.parseHeader(text).header.keywords, ['plainword', 'extra']);
});

test('two memory proposals and a gotcha: the memory files and memory.md are one commit, CLAUDE.md another', () => {
  const dir = project();
  const head = headOf(dir);
  const r = harvest(dir, 'f', [
    NEW,
    { destination: 'memory', path: 'memory/hooks.md', text: '- Another decision.', add_keywords: ['decision'], source: 's', rationale: 'r' },
    gotcha('CLAUDE.md', '- Beware the glob.'),
  ]);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(countSince(dir, head), 2);
  assert.deepStrictEqual(filesOf(dir, 'HEAD'), ['CLAUDE.md']);
  assert.deepStrictEqual(filesOf(dir, 'HEAD~1'), ['memory.md', 'memory/hooks.md', 'memory/parsing.md']);
  assert.equal(r.commits.length, 2);
});

test('a topical with no header gets the text and the report names the cues it did not get, and one refused lesson does not keep the others out', () => {
  // The shape of the lessons of a real run (2026-12-30): one of them cost the run all seven.
  const dir = project({ extra: { 'memory/broken.md': '---\nfoo: x\n---\n\n# Broken\n', 'memory/testing.md': '# Testing rules\n\n## Backend traps\n\n- Old trap.\n' } });
  const lesson = (file, text, more = {}) => ({ destination: 'memory', path: file, text, source: 's', rationale: 'r', ...more });
  const r = harvest(dir, 'f', [
    gotcha('CLAUDE.md', '- Beware x.'),
    lesson('memory/testing.md', '- A new trap.', { add_paths: ['tests/**'], add_keywords: ['pytest'] }),
    lesson('memory/one.md', '- Not written.', { remove_paths: ['only/**'] }),
    lesson('memory/broken.md', '- Not written either.'),
    lesson('memory.md', '- Never.'),
    lesson('other/memory/x.md', '- No index.', { description: 'd', keywords: ['k'] }),
    lesson('memory/hooks.md', '- Written.'),
  ]);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepStrictEqual(r.refused.map((x) => x.path).sort(), ['memory.md', 'memory/broken.md', 'memory/one.md', 'memory/testing.md', 'other/memory/x.md']);
  assert.deepStrictEqual(r.commits.flatMap((c) => c.lessons).sort(), ['- A new trap.', '- Beware x.', '- Written.']);
  assert.equal(show(dir, 'HEAD', 'memory/testing.md').trim(), '# Testing rules\n\n## Backend traps\n\n- Old trap.\n\n- A new trap.');
  assert.doesNotMatch(show(dir, 'HEAD', 'memory/one.md'), /Not written/);
  assert.doesNotMatch(show(dir, 'HEAD', 'memory/broken.md'), /Not written/);
});

test('a lesson with replaces takes the place of the old text, once; a lesson whose old text is not there once is refused', () => {
  // From a real run (2026-12-30): a corrected sentence was added at the end and the stale one stayed.
  const rules = '# Rules\n\nEvery write is a change set, except `holds` and `offers`; ask first. See $1.\n\n## Gotchas\n\n- Old one.\n- Twice.\n- Twice.\n- Run A, then B.\n';
  const lesson = (file, text, replaces, destination = 'gotcha') => ({ destination, path: file, text, replaces, source: 's', rationale: 'r' });
  for (const eol of ['\n', '\r\n']) {
    const dir = project({ extra: { 'AGENTS.md': rules.replace(/\n/g, eol) } });
    const list = [
      lesson('AGENTS.md', 'Every write is a change set, except `holds`, `offers` and `$&`;', 'Every write is a change set, except `holds` and `offers`;'),
      lesson('AGENTS.md', '- Old one.\n- And more.', '- Old one.'),
      lesson('AGENTS.md', '- Run A', '- Run A, then B.'),
      lesson('AGENTS.md', '- Changed.', '- Twice.'),
      lesson('AGENTS.md', '- Added.', ''),
      lesson('memory/hooks.md', '- Never.', '- Not there.', 'memory'),
      lesson('new.md', '- Never.', '- Not there.'),
    ];
    const r = harvest(dir, 'f', list);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepStrictEqual(r.refused.map((x) => x.path).sort(), ['AGENTS.md', 'memory/hooks.md', 'new.md']);
    assert.ok(r.refused.every((x) => /not in the file exactly once/.test(x.reason)), JSON.stringify(r.refused));
    assert.deepStrictEqual(r.commits.map((c) => c.file), ['AGENTS.md']);
    const wanted = '# Rules\n\nEvery write is a change set, except `holds`, `offers` and `$&`; ask first. See $1.\n\n## Gotchas\n\n- Old one.\n- And more.\n- Twice.\n- Twice.\n- Run A\n- Added.\n';
    assert.equal(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8'), wanted.replace(/\n/g, eol));
    const head = headOf(dir);
    harvest(dir, 'f', list);
    assert.equal(headOf(dir), head, 'a second harvest of the same lessons changes nothing');
  }
});

test('a memory lesson with replaces changes the line of the topical and keeps its header valid', () => {
  const dir = project();
  harvest(dir, 'a', [{ destination: 'memory', path: 'memory/hooks.md', text: '- A first reason.', source: 's', rationale: 'r' }]);
  const r = harvest(dir, 'b', [{ destination: 'memory', path: 'memory/hooks.md', text: '- A better reason.', replaces: '- A first reason.', add_keywords: ['better'], source: 's', rationale: 'r' }]);
  assert.deepStrictEqual(r.refused, []);
  const broken = harvest(dir, 'c', [{ destination: 'memory', path: 'memory/hooks.md', text: 'about:', replaces: 'description:', source: 's', rationale: 'r' }]);
  assert.match(broken.refused[0].reason, /header invalid/);
  const text = show(dir, 'HEAD', 'memory/hooks.md');
  assert.match(text, /- A better reason\./);
  assert.doesNotMatch(text, /A first reason/);
  assert.ok(memory.parseHeader(text).header.keywords.includes('better'));
  assert.equal(checks(exportTree(dir, 'HEAD')).status, 0);
});

test('a proposal that names memory.md is refused with a reason', () => {
  const dir = project();
  const head = headOf(dir);
  const r = harvest(dir, 'f', [{ destination: 'memory', path: 'memory.md', text: '- [x](memory/x.md) - hand written', source: 's', rationale: 'r' }]);
  assert.equal(r.refused.length, 1, JSON.stringify(r));
  assert.match(r.refused[0].reason, /memory\.md/);
  assert.equal(headOf(dir), head);
});

test('a project that is not migrated: the migration is the first commit, its tree passes memory check, the proposals follow', () => {
  const dir = project({ migrated: false });
  const head = headOf(dir);
  const r = harvest(dir, 'f', [gotcha('CLAUDE.md', '- Beware x.')]);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepStrictEqual(subjects(dir, `${head}..HEAD`).reverse(), ['migrate memory to headers', 'gotcha']);
  const first = git(dir, 'rev-list', '--reverse', `${head}..HEAD`).split('\n')[0];
  assert.match(show(dir, first, 'memory/hooks.md'), /^---\ndescription: How enforcement works\./);
  assert.match(show(dir, first, 'memory.md'), /uw:memory-index:start/);
  const out = checks(exportTree(dir, first));
  assert.equal(out.status, 0, out.stdout);
  assert.doesNotMatch(out.stdout, /not migrated/);
});

test('not migrated and no proposals: the migration commit alone; migrated and no proposals: no commit', () => {
  const old = project({ migrated: false });
  const head = headOf(old);
  const r = harvest(old, 'f', []);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(countSince(old, head), 1);
  assert.deepStrictEqual(subjects(old, `${head}..HEAD`), ['migrate memory to headers']);
  const fresh = project();
  const freshHead = headOf(fresh);
  const none = harvest(fresh, 'f', []);
  assert.equal(none.ok, true);
  assert.deepStrictEqual(none.commits, []);
  assert.equal(headOf(fresh), freshHead);
});

test('remove_paths removes the named globs; removing the last cue of a topical is refused', () => {
  const dir = project();
  const ok = harvest(dir, 'a', [{ destination: 'memory', path: 'memory/hooks.md', text: '- Moved.', add_paths: ['adapters/**'], remove_paths: ['hooks/**'], source: 's', rationale: 'r' }]);
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.deepStrictEqual(memory.parseHeader(show(dir, 'HEAD', 'memory/hooks.md')).header.paths, ['adapters/**']);
  const head = headOf(dir);
  const refused = harvest(dir, 'b', [{ destination: 'memory', path: 'memory/one.md', text: '- x', remove_paths: ['only/**'], source: 's', rationale: 'r' }]);
  assert.match(refused.refused[0].reason, /last cue/);
  assert.equal(headOf(dir), head);
});

test('the last lesson commit says how to resolve a conflict in memory.md', () => {
  const dir = project();
  harvest(dir, 'f', [NEW, gotcha('CLAUDE.md', '- Beware y.')]);
  const message = git(dir, 'log', '-1', '--format=%B', 'HEAD');
  assert.match(message, /memory\.md/);
  assert.match(message, /memory index/);
  assert.match(message, /either side/);
});

test('two branches with lessons from one tip, each adding a topical, merge to an index that lists both and passes memory check', () => {
  const dir = project();
  const other = { ...NEW, path: 'memory/other.md', description: 'Something else.', paths: ['lib/other.js'], keywords: ['other'] };
  git(dir, 'switch', '-q', '-c', 'a');
  assert.equal(harvest(dir, 'a', [NEW]).ok, true);
  git(dir, 'switch', '-q', 'main');
  git(dir, 'switch', '-q', '-c', 'b');
  assert.equal(harvest(dir, 'b', [other]).ok, true);
  git(dir, 'switch', '-q', 'main');
  git(dir, 'merge', '-q', '--ff-only', 'a');
  const merged = spawnSync('git', ['merge', '-q', '--no-edit', 'b'], { cwd: dir, encoding: 'utf8' });
  if (merged.status !== 0) {
    git(dir, 'checkout', '--ours', 'memory.md');
    git(dir, 'add', 'memory.md');
  }
  const fixed = spawnSync(process.execPath, [CLI, 'memory', 'index', '--root', dir], { encoding: 'utf8' });
  assert.equal(fixed.status, 0, fixed.stdout + fixed.stderr);
  if (merged.status !== 0) {
    git(dir, 'add', 'memory.md');
    git(dir, 'commit', '-q', '--no-edit');
  }
  const index = get(dir, 'memory.md');
  assert.match(index, /memory\/parsing\.md/);
  assert.match(index, /memory\/other\.md/);
  assert.equal(checks(dir).status, 0);
});

// ---- the two scripts and the interactive command ----

// The object literal bound to `const PROPOSALS` in a workflow script, evaluated.
function schemaOf(file) {
  const src = require('../security-expert/lib/run-workflow.js').readScript(file).split(String.fromCharCode(13)).join(''); // assembled: PROPOSALS is the shared harvest-proposals section
  const start = src.indexOf('const PROPOSALS = ');
  assert.ok(start >= 0, `${file} has PROPOSALS`);
  const end = src.indexOf('\n}\n', start);
  assert.ok(end > start, `${file}: the end of PROPOSALS`);
  return new Function(`return ${src.slice(start + 'const PROPOSALS = '.length, end + 2)}`)();
}

test('the proposal schemas of phases/harvest.js and phases/run.js are equal and carry the header fields', () => {
  const a = schemaOf(SCRIPT);
  const b = schemaOf(RUN);
  assert.deepStrictEqual(a, b);
  const props = a.properties.proposals.items.properties;
  for (const k of ['description', 'paths', 'keywords', 'add_paths', 'add_keywords', 'remove_paths', 'replaces']) assert.ok(props[k], `${k} in the schema`);
  assert.deepStrictEqual(a.properties.proposals.items.required, ['destination', 'path', 'text', 'source', 'rationale'], 'the header fields are optional in the schema');
});

// A one-card healthy run, recording every call.
const card1 = (extra = {}) => ({ name: '1', title: 'card 1', paths: ['src/1/**'], depends: [], carried: [], experts: ['quality'], briefs: [], reviewSkills: {}, preflight: { ok: true, contextFile: '.ultimate-workflow/run/f/cards/1/context.md' }, ...extra });
const runArgs = (cards) => ({ plan: 'PLAN-f.md', feature: 'f', cli: 'node "/p/experts/experts.js"', base: 'abc1234', verify: 'node "/p/hooks/verify.js" --plan "PLAN-f.md"', command: 'npm test', available: [{ name: 'quality', agent: 'uw-expert-quality', description: 'tests', stages: ['plan', 'tests', 'review'] }], expertsDir: '/p/experts', protocol: 'rules', cards });
const steps = (...lines) => ({ outputs: lines.map((l) => ({ command: '', output: typeof l === 'string' ? l : JSON.stringify(l) })) });
// The commands a step carries in front of its own (the queued notes, then the status of a card that has no tests-before step) answer first.
const withNotes = (call, r) => {
  if (!r || !Array.isArray(r.outputs)) return r;
  const lines = String(call.prompt).split('\n').filter((l) => /^\d+\. (?!Write the file)/.test(l));
  const lead = [];
  if (lines[0] && /loop-note [^\n]*--notes-file/.test(lines[0])) lead.push({ command: '', output: '{"ok":true}' }) && lines.shift();
  if (lines[0] && /card-status /.test(lines[0]) && !/:(tests-before|status)$/.test(call.label)) lead.push({ command: '', output: '{"ok":true}' });
  return lead.length ? { outputs: [...lead, ...r.outputs] } : r;
};
function healthy(calls) {
  const answer = async (call) => {
    calls.push(call);
    const [who, role] = String(call.label).includes(':') ? call.label.split(':') : [call.label, ''];
    // The full run and its records in one step: a passing run.
    if (role === 'run' && /^full-suite/.test(who)) return steps(...String(call.prompt).split('\n').filter((l) => /^\d+\. /.test(l)).map((l) => (/full-record/.test(l) ? { ok: true, current: true, passed: true } : { ok: true })));
    // One answer for each command of the step: the guard's count, then ok for the rest (card-status, test-snapshot, a targeted run).
    if (role === 'tests-before') return steps(...String(call.prompt).split('\n').filter((l) => /^\d+\. (?!Write the file)(?!.*--notes-file)/.test(l)).map((l) => (/test-guard/.test(l) ? { ok: true, files: 1 } : { ok: true })));
    if (role === 'tests-kept') return steps({ ok: true, kept: true, problems: [], changed: [], before: {} });
    if (role === 'write-tests') return { filesWritten: [`test/${who}.test.js`], testsFailAsExpected: true, summary: 'red' };
    if (/^attempt-/.test(role)) return { green: true, fullSuiteGreen: true, filesChanged: [`src/${who}/x.js`], summary: 'done' };
    // PLAN-needs-driven-flow.md, card 4: every loop command is a step `<card>:loop-<round>` or `<card>:note-<round>`; the run has no scope step.
    if (/^loop-\d+$/.test(role)) return steps({ ok: true, outcome: /--status red/.test(call.prompt) ? 'continue' : 'resolved', round: Number(role.slice(5)), rounds: Number(role.slice(5)) });
    if (/^note-\d+$/.test(role)) return steps({ ok: true, file: '.ultimate-workflow/run/f/agent-decisions.json' });
    if (role === 'prepare') return steps({ ok: true });
    if (role === 'record' && who !== 'settle') return steps({ stage: 'review', recorded: [], findings: 0, open: [] });
    if (role === 'recheck') return { experts: [] };
    if (role === 'commit') return steps({ ok: true, card: who, commit: `c-${who}`, files: 1, handoff: 'h', missingClaims: [] });
    if (role === 'decisions') return steps({ ok: true, card: who, major: [], minor: [] });
    if (role === 'journal' || role === 'carry') return steps({ ok: true });
    if (who === 'settle') return steps({ ok: true, head: 'head1', reviewedHead: '' });
    if (who === 'review') return { lensVerdict: 'ok', findings: [] };
    if (call.label === 'harvest') return { proposals: [], discarded: [] };
    throw new Error(`unexpected agent ${call.label}`);
  };
  return async (call) => withNotes(call, await answer(call));
}

test('the run harvest prompt tells the harvester to run memory check, and the commit is asked of run-finish even with no proposals', async () => {
  const calls = [];
  const { result } = await loadWorkflow(RUN)(runArgs([card1()]), healthy(calls));
  const prompt = calls.find((c) => c.label === 'harvest');
  assert.ok(prompt, 'the harvester ran');
  // Run 4: with no model named the harvester ran on the session's model (Opus, 304k tokens for one proposal).
  assert.strictEqual(prompt.model, 'sonnet', 'the harvester runs on the build model, as the review agents do');
  assert.match(prompt.prompt, /node "\/p\/experts\/experts\.js" memory check/, 'the prompt holds the command');
  assert.deepStrictEqual(result.finish.proposals, [], 'the commit step is asked for although the harvester proposed nothing, so a project can be migrated');
});

test('the lessons step asks for traps, reasons and open faults only', async () => {
  const phaseCalls = [];
  await loadWorkflow(SCRIPT)({ scope: 'a feature' }, async (call) => {
    phaseCalls.push(call);
    if (call.label === 'existing') return { gotchas: [], topicals: [], notes: '' };
    if (call.label === 'route') return { proposals: [], discarded: [] };
    return { candidates: [{ lesson: 'l', source: 's', evidence: 'e' }] };
  });
  const runCalls = [];
  await loadWorkflow(RUN)(runArgs([card1()]), healthy(runCalls));
  const route = phaseCalls.find((c) => c.label === 'route');
  const step = runCalls.find((c) => c.label === 'harvest');
  assert.ok(route && step, 'both prompts were built');
  for (const [name, prompt] of [['harvest phase', route.prompt], ['run', step.prompt]]) {
    assert.match(prompt, /\btraps?\b/i, `${name}: traps`);
    assert.match(prompt, /\breasons?\b/i, `${name}: reasons`);
    assert.match(prompt, /\bopen faults?\b/i, `${name}: open faults`);
    assert.match(prompt, /summar[^.]*what was built[^.]*not a lesson/i, `${name}: a summary is not a lesson`);
    const progress = prompt.split(/(?<=[.!?])\s+/).filter((s) => s.includes('progress.md'));
    assert.ok(progress.some((s) => /\bonly\b/i.test(s) && /open fault/i.test(s)), `${name}: progress.md only for an open fault: ${JSON.stringify(progress)}`);
  }
  const dated = /\bdated\b[^\n]*\b(entry|summary)\b|\bentry (per|for the whole) (feature|run)\b/i;
  for (const c of [...phaseCalls, step]) assert.doesNotMatch(c.prompt, dated, c.label);
  for (const line of get(PAYLOAD, 'agents/uw-harvester.md').split(/\r?\n/)) assert.doesNotMatch(line, dated, 'uw-harvester.md');
});

// ---- review findings of 2026-11-11 ----

test('not migrated, and a gotcha proposal names a topical: the later commit keeps the header the migration wrote', () => {
  const dir = project({ migrated: false });
  const r = harvest(dir, 'f', [gotcha('memory/hooks.md', '- Beware the overwrite.')]);
  assert.equal(r.ok, true, JSON.stringify(r));
  const text = show(dir, 'HEAD', 'memory/hooks.md');
  assert.match(text, /^---\ndescription: How enforcement works\./, 'the header is still there');
  assert.match(text, /- Beware the overwrite\./);
  const out = checks(exportTree(dir, 'HEAD'));
  assert.equal(out.status, 0, out.stdout);
});

test('a memory proposal for a folder with no tracked memory.md is refused: nothing would index the topical', () => {
  const dir = project();
  const head = headOf(dir);
  const r = harvest(dir, 'f', [{ ...NEW, path: 'docs/memory/parsing.md' }]);
  assert.equal(r.refused.length, 1, JSON.stringify(r));
  assert.match(r.refused[0].reason, /docs\/memory\/parsing\.md/);
  assert.match(r.refused[0].reason, /memory\.md/);
  assert.equal(headOf(dir), head);
});

test('a new topical with an empty keyword and no path is refused', () => {
  const dir = project();
  const head = headOf(dir);
  const r = harvest(dir, 'f', [{ ...NEW, paths: [], keywords: [''] }]);
  assert.equal(r.refused.length, 1, JSON.stringify(r));
  assert.equal(headOf(dir), head);
});

// Memory under a nested root (as this repo keeps it): sub/memory.md and sub/memory/*.md, nothing at the project root.
function nested({ migrated = true } = {}) {
  const dir = tmp();
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@localhost');
  git(dir, 'config', 'user.name', 't');
  git(dir, 'config', 'core.autocrlf', 'false');
  put(dir, '.gitignore', '.ultimate-workflow/\n');
  put(dir, 'CLAUDE.md', '# Rules\n');
  if (migrated) {
    put(dir, 'sub/memory/hooks.md', HOOKS);
    put(dir, 'sub/memory.md', memory.renderIndex(INTRO, { 'memory/hooks.md': HOOKS }));
  } else {
    put(dir, 'sub/memory/hooks.md', OLD_HOOKS);
    put(dir, 'sub/memory.md', INTRO + OLD_ENTRY);
  }
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
  return dir;
}

test('memory under a nested root: a new topical gets its header and the nested memory.md lists it, in one commit', () => {
  const dir = nested();
  const head = headOf(dir);
  const r = harvest(dir, 'f', [{ ...NEW, path: 'sub/memory/parsing.md' }]);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(countSince(dir, head), 1);
  assert.deepStrictEqual(filesOf(dir, 'HEAD'), ['sub/memory.md', 'sub/memory/parsing.md']);
  assert.match(show(dir, 'HEAD', 'sub/memory.md'), /- \[memory\/parsing\.md\]\(memory\/parsing\.md\) - How parsing works\./, 'the index line is relative to the memory root');
  const out = checks(path.join(exportTree(dir, 'HEAD'), 'sub'));
  assert.equal(out.status, 0, out.stdout);
});

test('memory under a nested root, not migrated: a proposal there brings the migration commit first', () => {
  const dir = nested({ migrated: false });
  const head = headOf(dir);
  const r = harvest(dir, 'f', [{ ...NEW, path: 'sub/memory/parsing.md' }]);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepStrictEqual(subjects(dir, `${head}..HEAD`).reverse(), ['migrate memory to headers', 'memory']);
  assert.match(show(dir, 'HEAD', 'sub/memory/hooks.md'), /^---\ndescription: How enforcement works\./);
  const out = checks(path.join(exportTree(dir, 'HEAD'), 'sub'));
  assert.equal(out.status, 0, out.stdout);
  assert.doesNotMatch(out.stdout, /not migrated/);
});

test('text to file: a warning of a pack made again after a repair goes to the result with its card, and never onto a command line', async () => {
  const calls = [];
  const evil = 'the plan cites `$(touch PWNED)`, which does not exist';
  const made = { ok: true, contextFile: '.ultimate-workflow/run/f/cards/1/context.md', tokens: 100, warnings: [evil] };
  const broken = { ok: false, reason: 'missing input: docs/spec.md' };
  const two = { ...card1({ preflight: broken }), name: '2', title: 'card 2', paths: ['src/2/**'] };
  const base = healthy(calls);
  const { result } = await loadWorkflow(RUN)(runArgs([card1({ preflight: broken }), two]), async (call) => {
    if (/:repair-input$/.test(call.label)) return { repaired: true, summary: 'wrote it' };
    if (/:pack$/.test(call.label)) return steps(made);
    return base(call);
  });
  assert.ok(!calls.some((c) => / notify /.test(c.prompt || '')), 'no notice step');
  for (const c of calls) for (const l of String(c.prompt || '').split('\n').filter((x) => /^\d+\. /.test(x))) assert.ok(!l.includes('$(touch PWNED)'), l);
  const packed = result.cards.filter((c) => c.pack && (c.pack.warnings || []).includes(evil));
  assert.ok(packed.length >= 1, JSON.stringify(result.cards));
});
