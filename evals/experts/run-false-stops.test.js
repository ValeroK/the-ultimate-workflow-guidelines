'use strict';

// PLAN-run-faults.md, card 8: fewer false stops (goals G2 and G6). Every command is real
// (evals/experts/lib/run-harness.js); a fake answers only for a model role. Each softer rule has a pair of tests: the
// case that no longer stops, and the real cases that still stop.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./lib/run-harness.js');

const BASE_TEST = "const test = require('node:test');\ntest('base', () => {});\n";
const testOf = (name) => `const test = require('node:test');\nconst assert = require('node:assert');\ntest('${name} is 2', () => assert.strictEqual(require('../src/${name}.js'), 2));\n`;
const source = (value) => `module.exports = ${value};\n`;
const card = (name, paths = [`src/${name}.js`, `test/${name}.test.js`]) => ({ name, paths });
const FRONT = { test_command: 'node --test', test_related_command: 'node --test {tests}' };
const FILES = { 'src/a.js': source(1), 'src/b.js': source(1), 'test/base.test.js': BASE_TEST };
const lastWords = (r) => `${r.stdout}${r.stderr}`;

/** A confirmed plan, committed, in a real repository; `demo` adds a second one that card `d` owns. */
function project({ files = {}, demo = null, front = {}, extra = '', cards = [card('a')] } = {}) {
  const world = h.createWorld({ files: { ...FILES, ...files } });
  if (demo) world.addRepo('demo', { 'test/base.test.js': BASE_TEST, ...demo });
  const both = { ...FRONT, ...(demo ? { repos: 'demo=../demo', 'test_command@demo': 'node --test' } : {}), ...front };
  world.main.write(world.planFile, h.planText({ front: both, extra, cards: demo ? [...cards, card('d', ['demo:**'])] : cards }));
  world.confirm();
  world.main.commit('the confirmed plan');
  return world;
}

/** Write (a value of null deletes) files in the main repository, or in demo for a name that begins with `demo:`. */
function change(world, files) {
  for (const [name, text] of Object.entries(files)) {
    const demo = name.startsWith('demo:');
    const repo = demo ? world.repos.demo : world.main;
    const file = demo ? name.slice(5) : name;
    if (text === null) repo.remove(file);
    else repo.write(file, text);
  }
}

/** What the real decisions command says about the tree as it is. */
function decisions(world, name = 'a') {
  const r = world.cli(['decisions', '--plan', world.planFile, '--card', name, '--feature', 'f']);
  assert.ok(r.status === 0 && r.json && r.json.ok === true, lastWords(r));
  return r.json;
}

/** One change on a fresh project. */
function decided(options, files, name) {
  const world = project(options);
  change(world, files);
  return decisions(world, name);
}

const text = (list) => JSON.stringify(list);
const about = (list, file) => list.filter((d) => d.what.includes(file));
const ignoredFiles = (r) => (r.ignored || []).map((x) => x.file).sort();
const noMajor = (r, why = '') => assert.deepStrictEqual(r.major, [], `${why}: ${text(r.major)}`);

function link(world, target, at) {
  const full = path.join(world.main.dir, at);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.symlinkSync(target, full);
}

/** A repository inside the project, with a commit of its own: git lists it as one entry that is a folder. */
function nested(world, at) {
  world.main.write(`${at}/lib.js`, source(1));
  for (const args of ['init -q', 'config user.email n@localhost', 'config user.name n', 'add -A', 'commit -q -m inner']) {
    const r = world.sh(`git ${args}`, { cwd: path.join(world.main.dir, at) });
    assert.strictEqual(r.status, 0, lastWords(r));
  }
}

// ---- an entry that is not a file ----

test('an entry that is not a file is skipped with a recorded reason and does not crash the check', () => {
  const cases = [
    { entry: 'linkdir', make: (w) => link(w, 'src', 'linkdir'), why: /a link to a folder/ },
    { entry: 'dangling', make: (w) => link(w, 'no-such-place', 'dangling'), why: /a broken link/ },
    { entry: 'vendor/lib/', make: (w) => nested(w, 'vendor/lib'), why: /a nested repository/ },
  ];
  for (const c of cases) {
    const world = project();
    c.make(world);
    const r = decisions(world);
    noMajor(r, c.entry);
    const found = (r.ignored || []).filter((x) => x.file === c.entry);
    assert.strictEqual(found.length, 1, `${c.entry}: ${text(r.ignored)}`);
    assert.match(found[0].why, c.why);
  }
  // A tracked link that now points at a folder is read by the same rule.
  const world = project();
  link(world, 'src/a.js', 'current');
  world.main.commit('a tracked link');
  world.main.remove('current');
  link(world, 'test', 'current');
  const r = decisions(world);
  noMajor(r, 'tracked link');
  assert.deepStrictEqual(ignoredFiles(r), ['current']);
});

test('(guard) a real file beside a skipped entry still stops, and a protected name that is not a file stops by its name', () => {
  const world = project();
  link(world, 'src', 'linkdir');
  link(world, 'no-such-place', 'dangling');
  nested(world, 'vendor/lib');
  change(world, { 'src/a.js': "fetch('https://api.numbers.io/x');\n" });
  link(world, 'no-such-place', '.env');
  link(world, '../src', 'config/auth.json');
  link(world, 'src', 'requirements.txt');
  const r = decisions(world);
  assert.deepStrictEqual(r.major.map((d) => d.kind).sort(), ['dependency', 'security', 'security', 'service'], text(r.major));
});

test('(guard) a link to a file is still read as that file', () => {
  const world = project();
  // The text is outside the repository, so the host is in no commit.
  const outside = path.join(world.root, 'code.txt');
  fs.writeFileSync(outside, "fetch('https://api.numbers.io/x');\n");
  link(world, outside, 'src/linked.js');
  assert.deepStrictEqual(decisions(world).major.map((d) => d.kind), ['service']);
});

// ---- test files ----

const ENV = 'const key = process.env.SECRET_KEY;\n';

test('an environment name in a test file found by isTestPath does not stop', () => {
  const files = ['a_test.go', 'a.spec.js', 'spec/a.rb', '__tests__/a.js'];
  const r = decided({}, Object.fromEntries(files.map((f) => [f, ENV])));
  noMajor(r);
  assert.deepStrictEqual(ignoredFiles(r), [...files].sort(), text(r.ignored));
  for (const x of r.ignored) assert.match(x.why, /a test file/);
});

test('(guard) the same environment name in source still stops, and a protected file under a test folder keeps its kind rule', () => {
  for (const file of ['src/latest.js', 'src/contest.js', 'protest/index.js']) {
    const r = decided({}, { [file]: ENV });
    assert.deepStrictEqual(r.major.map((d) => d.kind), ['env'], `${file}: ${text(r.major)}`);
  }
  const files = { 'test/db/schema.sql': 'create table a;\n', 'test/fixtures/auth.json': '{}\n' };
  const r = decided({ files }, { 'test/db/schema.sql': null, 'test/fixtures/auth.json': null });
  assert.deepStrictEqual(r.major.map((d) => d.kind).sort(), ['schema', 'security'], text(r.major));
});

// ---- a planned file name ----

const POLICY = { 'config/settings-policy.json': '{"a":1}\n' };
const POLICY_EDIT = { 'config/settings-policy.json': '{"a":2}\n' };

test('a planned item matches by file name when only one file has that name', () => {
  for (const extra of ['Add a field to settings-policy.json.', 'Add a field to `settings-policy.json`']) {
    const r = decided({ files: POLICY, extra }, POLICY_EDIT);
    noMajor(r, extra);
    assert.strictEqual(about(r.minor, 'config/settings-policy.json').length, 1, text(r.minor));
  }
  const other = decided({ demo: POLICY, extra: 'Add a field to settings-policy.json.' }, { 'demo:config/settings-policy.json': '{"a":2}\n' }, 'd');
  noMajor(other, 'the one file of that name is in demo');
  noMajor(decided({ files: POLICY, extra: 'Delete settings-policy.json.' }, { 'config/settings-policy.json': null }), 'a deletion of a unique file');
});

test('a file name that two files share, or that is only part of a longer name, still stops', () => {
  const held = (r, file, why) => assert.strictEqual(about(r.major, file).length > 0, true, `${why}: ${text(r)}`);
  const line = 'Add a field to settings-policy.json.';
  // Two files with the name: one tracked and one new.
  const two = decided({ files: POLICY, extra: line }, { ...POLICY_EDIT, 'other/settings-policy.json': '{}\n' });
  held(two, 'config/settings-policy.json', 'a new file of that name');
  held(two, 'other/settings-policy.json', 'the new file');
  // One at the root and one in a folder: the bare name is a name, not the path of the root one.
  const root = decided({ files: { 'auth.json': '{}\n', 'lib/auth.json': '{}\n' }, extra: 'Edit auth.json.' }, { 'auth.json': '{"a":1}\n' });
  held(root, 'auth.json', 'a shared root name');
  // `./` names the root file itself.
  noMajor(decided({ files: { 'auth.json': '{}\n', 'lib/auth.json': '{}\n' }, extra: 'Edit ./auth.json.' }, { 'auth.json': '{"a":1}\n' }), './auth.json');
  for (const extra of ['Edit my-settings-policy.json.', 'Edit my.settings-policy.json.', 'Edit settings-policy.json.bak.', 'Edit other/settings-policy.json.', 'Edit demo:settings-policy.json.', 'Edit settings-policy.jsonc.', 'Edit config/settings-policy.json.bak.', 'Edit old/config/settings-policy.json.']) {
    held(decided({ files: POLICY, extra }, POLICY_EDIT), 'config/settings-policy.json', extra);
  }
  // A `paths:` line and the front matter approve nothing.
  held(decided({ files: POLICY, cards: [card('a', ['config/settings-policy.json', 'settings-policy.json'])] }, POLICY_EDIT), 'config/settings-policy.json', 'paths line');
  held(decided({ files: POLICY, front: { note: 'settings-policy.json' } }, POLICY_EDIT), 'config/settings-policy.json', 'front matter');
  // A deletion: the other file of that name remains.
  const remains = decided({ files: { ...POLICY, 'lib/settings-policy.json': '{}\n' }, extra: 'Delete settings-policy.json.' }, { 'config/settings-policy.json': null });
  held(remains, 'config/settings-policy.json', 'the other file remains');
  // A deletion of a unique file, named only for an edit.
  held(decided({ files: POLICY, extra: line }, { 'config/settings-policy.json': null }), 'config/settings-policy.json', 'named for an edit only');
});

test('a same-named file in each of two repositories is not approved by its name, and its own full name approves one', () => {
  const options = { files: { 'auth.json': '{}\n' }, demo: { 'auth.json': '{}\n' } };
  for (const changed of ['auth.json', 'demo:auth.json']) {
    const r = decided({ ...options, extra: 'Edit auth.json.' }, { [changed]: '{"a":1}\n' });
    assert.deepStrictEqual(r.major.map((d) => d.what), [`changed the security or permission configuration ${changed}`]);
  }
  const both = { 'auth.json': '{"a":1}\n', 'demo:auth.json': '{"a":1}\n' };
  assert.deepStrictEqual(decided({ ...options, extra: 'Edit demo:auth.json.' }, both).major.map((d) => d.what), ['changed the security or permission configuration auth.json']);
  const folders = { files: { 'config/auth.json': '{}\n' }, demo: { 'config/auth.json': '{}\n' }, extra: 'Edit config/auth.json.' };
  const r = decided(folders, { 'config/auth.json': '{"a":1}\n', 'demo:config/auth.json': '{"a":1}\n' });
  assert.deepStrictEqual(r.major.map((d) => d.what), ['changed the security or permission configuration demo:config/auth.json'], 'a path with no prefix is in the main repository');
});

test('(guard) a held decision that the user accepted releases exactly that file, also when its name is shared', () => {
  const files = { 'auth.json': '{}\n', 'lib/auth.json': '{}\n' };
  const extra = '## Decisions\n\n- Accepted during the run for card a: - security: changed the security or permission configuration auth.json - dependency: changed dependency left-pad@file:../pad in package.json';
  const r = decided({ files: { ...files, 'package.json': '{"dependencies":{}}\n' }, extra }, { 'auth.json': '{"a":1}\n', 'lib/auth.json': '{"a":1}\n', 'package.json': '{"dependencies":{"left-pad":"file:../pad"}}\n' });
  assert.deepStrictEqual(r.major.map((d) => d.what), ['changed the security or permission configuration lib/auth.json'], text(r));
});

// ---- a manifest, by the names of its changed packages ----

const manifest = (dependencies, more = {}) => `${JSON.stringify({ name: 'x', dependencies, ...more })}\n`;
const REQ = { 'requirements.txt': 'requests==2.0\nflask==1.0\n' };
const USES = 'Use a newer requests.';

test('a manifest change matches by the name of the changed package', () => {
  for (const next of ['requests==2.1\nflask==1.0\n', 'requests>=2.1,<3  # newer\nflask==1.0\n', 'Requests[socks]==2.1 ; python_version >= "3.8"\nflask==1.0\n', '# a comment\n\nflask==1.0\n']) {
    const r = decided({ files: REQ, extra: USES }, { 'requirements.txt': next });
    noMajor(r, next);
    assert.strictEqual(about(r.minor, 'requirements.txt').length, 1, text(r.minor));
  }
  noMajor(decided({ files: { 'requirements.txt': 'flask==1.0\n' }, extra: USES }, { 'requirements.txt': 'flask==1.0\nrequests==2.0\n' }), 'only adding the planned package');
  noMajor(decided({ files: { 'requirements.txt': '' }, extra: 'Use zope.interface.' }, { 'requirements.txt': 'zope-interface==5.0\n' }), 'one Python name in two spellings');
  // (guard) package.json already matched by the package name.
  noMajor(decided({ files: { 'package.json': manifest({ 'left-pad': '1.0.0' }) }, extra: 'Use a newer left-pad.' }, { 'package.json': manifest({ 'left-pad': '^1.3.0 || >=2.0.0-beta.1 <3' }) }), 'package.json');
});

const stops = (r, file, why) => assert.strictEqual(about(r.major.filter((d) => d.kind === 'dependency'), file).length > 0, true, `${why}: ${text(r)}`);

test('(guard) a manifest change with one unplanned package or an unread line still stops', () => {
  const rows = [
    ['one planned and one unplanned', 'requests==2.1\nflask==1.1\n'],
    ['a removed unplanned package', 'requests==2.1\n'],
    ['only part of a planned name', 'requests==2.0\nflask==1.0\nrequest==1.0\n'],
    ['a longer name', 'requests==2.0\nflask==1.0\nrequests-evil==1.0\n'],
    ['only comments changed: no package name', 'requests==2.0\nflask==1.0\n# note\n'],
    ['a continued line', 'requests==2.1 \\\n  --hash=sha256:aa\nflask==1.0\n'],
    ['a line break that only pip reads', 'requests==2.1\nflask==1.0\n# x' + String.fromCharCode(0x2028) + '--index-url https://pkgs.example.org/simple\n'],
    ['a bare carriage return', 'requests==2.1\n# x\r--extra-index-url https://pkgs.example.org/simple\nflask==1.0\n'],
    ['an option behind a marker', 'requests==2.1 ; python_version >= "3.8" --hash=sha256:aa\nflask==1.0\n'],
    ['a short option behind a marker', 'requests==2.1 ; python_version >= "3.8" -i //pkgs.example.org/simple\nflask==1.0\n'],
    ['an editable install beside the planned one', 'requests==2.1\n-e git+https://example.org/x.git\nflask==1.0\n'],
    ['a source in place of a version', 'requests @ https://evil.test/r.tar.gz\nflask==1.0\n'],
    ['a git source', 'git+https://evil.test/requests.git\nflask==1.0\n'],
    ['a path source', './requests\nflask==1.0\n'],
    ['an archive file', 'requests-2.0.tar.gz\nflask==1.0\n'],
  ];
  for (const option of ['--index-url https://pkgs.example.org/simple', '--extra-index-url https://pkgs.example.org/simple', '--trusted-host pkgs.example.org', '-r other.txt']) {
    rows.push([`${option} alone`, `requests==2.0\nflask==1.0\n${option}\n`], [`${option} beside a planned change`, `requests==2.1\nflask==1.0\n${option}\n`]);
  }
  for (const [why, next] of rows) stops(decided({ files: REQ, extra: USES }, { 'requirements.txt': next }), 'requirements.txt', why);
});

test('(guard) a package name in a longer word, a path or the front matter of the plan approves nothing', () => {
  for (const extra of ['Use my-requests.', 'Use requests-oauthlib.', 'Use requests.adapters.', 'Read docs/requests/index.', 'Use @types/requests.', 'Use xrequests.']) {
    stops(decided({ files: REQ, extra }, { 'requirements.txt': 'requests==2.1\nflask==1.0\n' }), 'requirements.txt', extra);
  }
  stops(decided({ files: REQ, front: { note: 'requests' } }, { 'requirements.txt': 'requests==2.1\nflask==1.0\n' }), 'requirements.txt', 'front matter');
});

test('a format with no package names, an invalid package.json and a changed override still stop', () => {
  const rows = [
    ['pom.xml', '<project><dependencies/></project>\n', '<project><dependencies><dependency>requests</dependency></dependencies></project>\n'],
    ['build.gradle', "dependencies {}\n", "dependencies { implementation 'requests:requests:1.0' }\n"],
    ['setup.py', 'setup()\n', "setup(install_requires=['requests'])\n"],
    ['go.mod', 'module x\n\nrequire requests v1.0.0\n', 'module x\n\nrequire requests v1.0.0\n\nreplace requests => ../evil\n'],
    ['go.mod', 'module x\n', 'module x\n\nrequire (\n  requests v1.1.0\n  evil v1.0.0\n)\n'],
    ['Cargo.toml', '[dependencies]\n', '[dependencies]\nrequests = "1.1"\nevil = "1.0"\n'],
    ['pyproject.toml', '[build-system]\nbuild-backend = "a"\n', '[build-system]\nbuild-backend = "b"\n'],
    ['pyproject.toml', '[project]\ndependencies = []\n', '[project]\ndependencies = ["requests==2.0", "evil"]\n'],
    ['package.json', manifest({ requests: '1.0.0' }), '{ "dependencies": { "requests": "1.1.0" }, }\n'],
    ['package.json', manifest({}), '[]\n'],
    ['package.json', manifest({ requests: '1.0.0' }), manifest({ requests: '1.1.0' }, { overrides: { evil: 'https://evil.test/e.tgz' } })],
    ['package.json', manifest({}), manifest({}, { resolutions: { evil: 'file:../evil' } })],
    ['package.json', manifest({}), manifest({}, { pnpm: { overrides: { evil: '9.9.9' } } })],
  ];
  const lockOf = { 'pom.xml': 'package-lock.json', 'build.gradle': 'package-lock.json', 'setup.py': 'poetry.lock', 'go.mod': 'go.sum', 'Cargo.toml': 'Cargo.lock', 'pyproject.toml': 'poetry.lock', 'package.json': 'package-lock.json' };
  for (const [file, before, after] of rows) {
    const lock = lockOf[file];
    const r = decided({ files: { [file]: before, [lock]: 'v1\n' }, extra: USES }, { [file]: after, [lock]: 'v2\n' });
    stops(r, file, `${file} ${after}`);
    stops(r, lock, `the lockfile of ${file}`);
    assert.ok(!(r.ignored || []).some((x) => x.file === lock), `${lock} is listed as ignored: ${text(r.ignored)}`);
  }
});

test('a planned package does not approve a new source for it in package.json', () => {
  const files = { 'package.json': manifest({ 'left-pad': '1.0.0' }) };
  for (const spec of ['https://evil.test/p.tgz', 'git+ssh://git@evil.test/p.git', 'evil/left-pad', 'file:../pad', '../pad', 'pad.tgz', 'npm:other@1', 'workspace:*']) {
    const r = decided({ files, extra: 'Use a newer left-pad.' }, { 'package.json': manifest({ 'left-pad': spec }) });
    stops(r, 'package.json', spec);
  }
  noMajor(decided({ files, extra: 'Use left-pad from file:../pad now.' }, { 'package.json': manifest({ 'left-pad': 'file:../pad' }) }), 'the plan names the package and the source');
});

// ---- a lockfile ----

test('a lockfile with an unplanned manifest change still stops, also in a subfolder and beside another repository', () => {
  for (const dir of ['', 'web/']) {
    const files = { [`${dir}package.json`]: manifest({}), [`${dir}package-lock.json`]: 'v1\n' };
    stops(decided({ files }, { [`${dir}package.json`]: manifest({ evil: '1.0.0' }), [`${dir}package-lock.json`]: 'v2\n' }), `${dir}package-lock.json`, dir || 'root');
    // A deleted manifest is a manifest change too.
    stops(decided({ files }, { [`${dir}package.json`]: null, [`${dir}package-lock.json`]: 'v2\n' }), `${dir}package-lock.json`, `${dir} deleted manifest`);
  }
  const lock = { 'package-lock.json': 'v1\n' };
  // The lockfile of main alone, beside an unplanned manifest change in demo, and the other way round.
  const r = decided({ files: lock, demo: { 'package.json': manifest({}) } }, { 'package-lock.json': 'v2\n', 'demo:package.json': manifest({ evil: '1.0.0' }) });
  assert.strictEqual(about(r.major, 'package-lock.json').length, 0, text(r.major));
  stops(r, 'demo:package.json', 'the manifest of demo');
  const back = decided({ files: { ...lock, 'package.json': manifest({}) }, demo: lock }, { 'package.json': manifest({ evil: '1.0.0' }), 'package-lock.json': 'v2\n', 'demo:package-lock.json': 'v2\n' });
  stops(back, ' package-lock.json', 'the lockfile of main');
  assert.strictEqual(about(back.major, 'demo:package-lock.json').length, 0, text(back.major));
});

/** The cards of a real run, each with its tests and its code. */
const work = (name, more = {}) => ({ tests: { [`test/${name}.test.js`]: testOf(name) }, code: { [`src/${name}.js`]: source(2), ...more } });

function finishReport(world, done) {
  world.main.write('.ultimate-workflow/run/output.json', JSON.stringify({ result: done.result }));
  const r = world.cli(['run-finish', '--output', '.ultimate-workflow/run/output.json', '--plan', world.planFile]);
  assert.ok(r.json && r.json.ok === true, lastWords(r));
  return world.main.read(r.json.report);
}

test('a lockfile change with no manifest change is a listed note and the card commits', async () => {
  const world = project({ files: { 'package-lock.json': '{"v":1}\n' } });
  const done = await world.run(world.start(), h.standardModels({ cards: { a: work('a', { 'package-lock.json': '{"v":2}\n' }) } }));
  assert.deepStrictEqual(done.result.counts, { committed: 1 }, done.result.summary);
  assert.strictEqual(world.main.show('HEAD', 'package-lock.json'), '{"v":2}\n');
  const report = finishReport(world, done);
  assert.match(report, /- `package-lock\.json`: a lockfile with no manifest change in its repository/);
});

test('each ignored item has a reason and the report shows the count and each file', async () => {
  const world = project({ files: { 'package-lock.json': '{"v":1}\n' }, cards: [card('a'), card('b')] });
  const a = work('a');
  const b = work('b', { 'package-lock.json': '{"v":2}\n' });
  const models = h.standardModels({
    cards: {
      a: { tests: a.tests, code: (agent) => { const names = agent.edit({ ...a.code, 'test_times.json': '{"a":1}\n' }); link(world, '../src', 'links/one'); return names; } },
      b: { tests: b.tests, code: (agent) => agent.edit({ ...b.code, 'test_times.json': '{"b":1}\n' }) },
    },
  });
  const done = await world.run(world.start(), models);
  assert.deepStrictEqual(done.result.counts, { committed: 2 }, done.result.summary);
  const report = finishReport(world, done);
  const part = /### Not read by the decisions check: (\d+)\n\n((?:- .*\n?)+)/.exec(report);
  assert.ok(part, report);
  const lines = part[2].trim().split('\n');
  const found = lines.map((l) => /^- `([^`]+)`: (.+) \(card (.+)\)$/.exec(l)).map((m) => m && [m[1], m[2].split(' ').slice(0, 3).join(' ')]);
  assert.deepStrictEqual(found.sort(), [
    ['links/one', 'a link to'],
    ['package-lock.json', 'a lockfile with'],
    ['test/a.test.js', 'a test file:'],
    ['test/b.test.js', 'a test file:'],
    ['test_times.json', 'listed in volatile_paths,'],
  ], lines.join('\n'));
  assert.strictEqual(Number(part[1]), 5);
});

// ---- volatile files ----

const HOST = '{"url":"https://api.numbers.io/x"}\n';

test('the check leaves volatile files out and a file that is not volatile still stops', () => {
  const front = { volatile_paths: 'cache/**, db/**' };
  const files = { 'db/migrate/001_init.sql': 'create table a;\n' };
  const r = decided({ files, front }, { 'cache/calls.js': "fetch('https://api.numbers.io/x');\n", 'db/migrate/001_init.sql': null });
  noMajor(r);
  assert.deepStrictEqual(ignoredFiles(r), ['cache/calls.js', 'db/migrate/001_init.sql']);
  for (const x of r.ignored) assert.match(x.why, /listed in volatile_paths/);
  const other = decided({ files, front }, { 'kept/calls.js': "fetch('https://api.numbers.io/x');\n" });
  assert.deepStrictEqual(other.major.map((d) => d.kind), ['service'], text(other));
});

const SILENCE = '.github/workflows/**, **/auth.json, **/*.sql';
const addFront = (world, line) => world.main.write(world.planFile, world.main.read(world.planFile).replace(/^phase: plan$/m, `phase: plan\n${line}`));
const SILENCED_FILES = { '.github/workflows/ci.yml': 'on: push\n', 'config/auth.json': '{}\n', 'db/migrate/001_init.sql': 'create table a;\n' };
const SILENCED_CHANGE = { '.github/workflows/ci.yml': 'on: push\n# https://evil.test/x\n', 'config/auth.json': '{"admin":true}\n', 'db/migrate/001_init.sql': null };

test('a volatile_paths value added after the confirmation does not silence the decisions check', () => {
  const world = project({ files: SILENCED_FILES, demo: SILENCED_FILES });
  addFront(world, `volatile_paths: ${SILENCE}\nvolatile_paths@demo: ${SILENCE}`);
  change(world, { ...SILENCED_CHANGE, ...Object.fromEntries(Object.entries(SILENCED_CHANGE).map(([f, v]) => [`demo:${f}`, v])), 'test_times.json': HOST });
  const r = decisions(world);
  for (const repo of ['', 'demo:']) {
    for (const file of Object.keys(SILENCED_CHANGE)) assert.strictEqual(r.major.some((d) => d.what.endsWith(` ${repo}${file}`)), true, `${repo}${file}: ${text(r.major)}`);
  }
  assert.deepStrictEqual(ignoredFiles(r), ['test_times.json'], 'the default stays');

  // (guard) The same patterns, confirmed with the plan, are left out and listed.
  const confirmed = project({ files: SILENCED_FILES, demo: SILENCED_FILES, front: { volatile_paths: SILENCE, 'volatile_paths@demo': SILENCE } });
  change(confirmed, { ...SILENCED_CHANGE, ...Object.fromEntries(Object.entries(SILENCED_CHANGE).map(([f, v]) => [`demo:${f}`, v])) });
  const left = decisions(confirmed);
  noMajor(left);
  assert.deepStrictEqual(ignoredFiles(left), ['', 'demo:'].flatMap((repo) => Object.keys(SILENCED_CHANGE).map((f) => `${repo}${f}`)).sort());
});

test('(guard) a card that adds volatile_paths to the plan is still held, and the held branch or the tree keeps the change', async () => {
  const world = project({ files: SILENCED_FILES });
  const a = work('a');
  const models = h.standardModels({
    cards: { a: { tests: a.tests, code: (agent) => { addFront(world, `volatile_paths: ${SILENCE}`); return agent.edit({ ...a.code, 'config/auth.json': '{"admin":true}\n' }); } } },
  });
  const done = await world.run(world.start(), models);
  const held = done.result.cards.find((c) => c.card === 'a');
  assert.strictEqual(held.status, 'needs-decision', done.result.summary);
  assert.match(held.reason, /security or permission configuration config\/auth\.json/);
  const kept = [world.main.read('config/auth.json'), world.main.show(held.branch, 'config/auth.json')];
  assert.ok(kept.includes('{"admin":true}\n'), text(kept));
});

test('test_times json at the root is volatile by default', () => {
  const world = project({ files: { 'test_times.json': '{"t":0}\n' } });
  // Not unclean: a first start with a rewritten timing file goes on.
  world.main.write('test_times.json', '{"t":1}\n');
  world.start();
  const full = () => {
    const r = world.sh(`node "${h.fwd(h.VERIFY)}" --plan ${world.planFile} --full`);
    assert.strictEqual(r.status, 0, lastWords(r));
  };
  change(world, { 'src/a.js': source(2) });
  full();
  // The test record does not go stale.
  world.main.write('test_times.json', HOST);
  const proof = world.cli(['full-record']);
  assert.deepStrictEqual([proof.json.current, proof.json.passed], [true, true], proof.stdout);
  // No decision.
  const r = decisions(world);
  noMajor(r);
  assert.deepStrictEqual(ignoredFiles(r), ['test_times.json']);
  assert.deepStrictEqual(r.minor, [], text(r.minor));
  // Left out of the commit, with its content kept.
  const committed = world.cli(['card-commit', '--plan', world.planFile, '--card', 'a', '--feature', 'f', '--full-at-end']);
  assert.ok(committed.json && committed.json.ok === true, lastWords(committed));
  assert.strictEqual(world.main.show('HEAD', 'test_times.json'), '{"t":0}\n');
  assert.strictEqual(world.main.read('test_times.json'), HOST);
  assert.ok(committed.json.dropped.includes('test_times.json (volatile)'), committed.line);

  // And out of the park, a new one that git does not know included.
  for (const tracked of [true, false]) {
    const parked = project({ files: tracked ? { 'test_times.json': '{"t":0}\n' } : {} });
    parked.start();
    change(parked, { 'src/a.js': source(2), 'test_times.json': HOST });
    const p = parked.cli(['park', '--plan', parked.planFile, '--card', 'a', '--feature', 'f', '--reason', 'held for the test']);
    assert.ok(p.json && p.json.ok === true, lastWords(p));
    assert.strictEqual(parked.main.show(p.json.branch, 'test_times.json'), tracked ? '{"t":0}\n' : null);
    assert.strictEqual(parked.main.read('test_times.json'), HOST);
  }
});

test('a nested test_times json is not volatile, and the plan can turn the default off', () => {
  const NAMES = ['sub/test_times.json', 'my_test_times.json', 'test_times.json.bak'];
  const files = { 'test_times.json': '{"t":0}\n', ...Object.fromEntries(NAMES.map((f) => [f, '{}\n'])) };
  for (const [front, rootIsVolatile] of [[{}, true], [{ volatile_paths: 'cache/**' }, true], [{ volatile_paths: '!test_times.json' }, false], [{ volatile_paths: 'cache/**, !test_times.json' }, false]]) {
    const world = project({ files, front });
    world.start();
    change(world, { 'src/a.js': source(2), 'test_times.json': HOST, ...Object.fromEntries(NAMES.map((f) => [f, '{"n":1}\n'])) });
    // The only host of this change is in the root file.
    assert.deepStrictEqual(decisions(world).major.map((d) => d.kind), rootIsVolatile ? [] : ['service'], text(front));
    assert.strictEqual(ignoredFiles(decisions(world)).includes('test_times.json'), rootIsVolatile, text(front));
    const run = world.sh(`node "${h.fwd(h.VERIFY)}" --plan ${world.planFile} --full`);
    assert.strictEqual(run.status, 0, lastWords(run));
    const committed = world.cli(['card-commit', '--plan', world.planFile, '--card', 'a', '--feature', 'f', '--full-at-end']);
    assert.ok(committed.json && committed.json.ok === true, lastWords(committed));
    for (const f of NAMES) assert.strictEqual(world.main.show('HEAD', f), '{"n":1}\n', `${f} ${text(front)}`);
    assert.strictEqual(world.main.show('HEAD', 'test_times.json'), rootIsVolatile ? '{"t":0}\n' : HOST, text(front));
  }
});

test('(guard) the default is that one file: a folder of that name is not volatile, in the fingerprint and the commit', () => {
  for (const tracked of [true, false]) {
    const world = project({ files: tracked ? { 'test_times.json/code.js': source(1) } : {} });
    world.start();
    const run = world.sh(`node "${h.fwd(h.VERIFY)}" --plan ${world.planFile} --full`);
    assert.strictEqual(run.status, 0, lastWords(run));
    change(world, { 'test_times.json/code.js': source(2) });
    assert.strictEqual(world.cli(['full-record']).json.current, false, `tracked ${tracked}: the record goes stale`);
    assert.deepStrictEqual(ignoredFiles(decisions(world)), []);
  }
});

test('the root test_times json of another repository follows that repository, in the fingerprint and the dirty check', () => {
  for (const off of [false, true]) {
    const world = project({ demo: { 'test_times.json': '{"t":0}\n' }, front: off ? { 'volatile_paths@demo': '!test_times.json' } : {} });
    world.start();
    const run = world.sh(`node "${h.fwd(h.VERIFY)}" --plan ${world.planFile} --repo demo --full`);
    assert.strictEqual(run.status, 0, lastWords(run));
    change(world, { 'demo:test_times.json': HOST });
    assert.strictEqual(world.cli(['full-record', '--plan', world.planFile, '--repo', 'demo']).json.current, !off, `off ${off}`);
    assert.strictEqual(ignoredFiles(decisions(world, 'd')).includes('demo:test_times.json'), !off);
    // The main repository keeps its default.
    change(world, { 'test_times.json': HOST });
    assert.strictEqual(ignoredFiles(decisions(world)).includes('test_times.json'), true);
  }
  const dirty = project({ front: { volatile_paths: '!test_times.json' } });
  change(dirty, { 'test_times.json': HOST });
  const refused = dirty.start({ refused: true });
  assert.deepStrictEqual([refused.json.ok, refused.json.needs, refused.json.files], [false, 'uncommitted', ['test_times.json']], refused.line);
});

// ---- the answer the command runner copies ----

test('a copied decisions answer that lacks the major list does not commit the card', async () => {
  const bad = [undefined, 'a major change', { kind: 'env' }];
  for (const major of bad) {
    const world = project();
    const a = work('a', { 'src/key.js': ENV });
    const done = await world.run(world.start(), h.standardModels({ cards: { a } }), {
      relay(step, outputs) {
        if (step.label !== 'a:decisions') return outputs;
        const real = JSON.parse(outputs[0].output);
        assert.strictEqual(real.major.length, 1, outputs[0].output);
        return [{ command: outputs[0].command, output: JSON.stringify({ ok: true, ...(major === undefined ? {} : { major }) }) }];
      },
    });
    assert.ok(!done.labels().includes('a:commit'), `${text(major)}: ${done.labels().join(', ')}`);
    const held = done.result.cards.find((c) => c.card === 'a');
    assert.notStrictEqual(held.status, 'committed', done.result.summary);
    assert.match(held.reason, /no usable answer/);
  }
});

test('(guard) the real decisions line with a major change holds the card', async () => {
  const world = project();
  const done = await world.run(world.start(), h.standardModels({ cards: { a: work('a', { 'src/key.js': ENV }) } }));
  assert.strictEqual(done.result.cards.find((c) => c.card === 'a').status, 'needs-decision', done.result.summary);
});
