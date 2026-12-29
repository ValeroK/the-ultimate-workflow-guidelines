'use strict';

const test = require('node:test');
const assert = require('node:assert');

const { select, parsePaths, MAX_RELATED_FILES } = require('./selection.js');

const VITEST = { test_command: 'npm test', test_related_command: 'npx vitest related --run {files}' };
const NODE = { test_command: 'node --test', test_related_command: 'node --test {tests}' };

test('T1 no test_related_command: the full suite, and the reason says so', () => {
  const r = select({ changed: ['src/a.js'], data: { test_command: 'npm test' } });
  assert.equal(r.mode, 'full');
  assert.equal(r.command, 'npm test');
  assert.match(r.reason, /no test_related_command/);
});

test('T2 a related command with neither placeholder cannot be narrowed: full', () => {
  const r = select({ changed: ['src/a.js'], data: { test_command: 'npm test', test_related_command: 'npx vitest related --run' } });
  assert.equal(r.mode, 'full');
  assert.match(r.reason, /neither \{files\} nor \{tests\}/);
});

test('T3 a manifest, lockfile, compiler or runner config, test setup or CI change runs the full suite', () => {
  for (const f of ['package.json', 'pnpm-lock.yaml', 'packages/web/package.json', 'tsconfig.json', 'tsconfig.build.json', 'vitest.config.ts',
    'jest.config.js', 'conftest.py', 'tests/conftest.py', 'pyproject.toml', 'requirements-dev.txt', 'go.mod', 'Cargo.lock',
    '.github/workflows/ci.yml', 'src/setupTests.ts']) {
    const r = select({ changed: ['src/a.js', f], data: VITEST });
    assert.equal(r.mode, 'full', f);
    assert.match(r.reason, new RegExp(f.replace(/[.]/g, '\\.')), f);
  }
});

test('T4 full_suite_paths: a change under a listed path runs the full suite', () => {
  const data = { ...VITEST, full_suite_paths: 'src/db/**, migrations/*.sql' };
  assert.equal(select({ changed: ['src/db/store.ts'], data }).mode, 'full');
  assert.equal(select({ changed: ['src/db/deep/x.ts'], data }).mode, 'full');
  assert.equal(select({ changed: ['migrations/001.sql'], data }).mode, 'full');
  assert.equal(select({ changed: ['src/ui/a.ts'], data }).mode, 'related');
  assert.deepEqual(parsePaths('').length, 0);
});

test('T5 more than 20 changed files is a broad change: full; 20 is still related', () => {
  const files = (n) => Array.from({ length: n }, (_, i) => `src/f${i}.ts`);
  assert.equal(MAX_RELATED_FILES, 20);
  assert.equal(select({ changed: files(20), data: VITEST }).mode, 'related');
  const r = select({ changed: files(21), data: VITEST });
  assert.equal(r.mode, 'full');
  assert.match(r.reason, /21 files changed/);
});

test('T6 {tests} with no test using the changed files: full, never an empty run', () => {
  const r = select({ changed: ['src/a.js'], relatedTests: [], data: NODE });
  assert.equal(r.mode, 'full');
  assert.match(r.reason, /no test file uses/);
});

test('T7 {tests} gets the changed tests and the tests that use a changed file, nothing else', () => {
  const r = select({ changed: ['src/a.js', 'test/b.test.js', 'test/c.test.mjs'], relatedTests: ['test/a.test.js'], data: NODE });
  assert.equal(r.mode, 'related');
  assert.deepEqual(r.tests, ['test/a.test.js', 'test/b.test.js', 'test/c.test.mjs']);
  assert.equal(r.command, 'node --test "test/a.test.js" "test/b.test.js" "test/c.test.mjs"');
});

test('{files} gets the changed files, docs left out', () => {
  const r = select({ changed: ['src/a.ts', 'README.md'], data: VITEST });
  assert.equal(r.mode, 'related');
  assert.equal(r.command, 'npx vitest related --run "src/a.ts"');
});

test('T8 only documentation changed, or nothing: nothing to run', () => {
  assert.equal(select({ changed: ['README.md', 'docs/x.md'], data: VITEST }).mode, 'none');
  assert.equal(select({ changed: [], data: VITEST }).mode, 'none');
});

test('T9 paths come out forward-slashed and quoted once, spaces kept', () => {
  const r = select({ changed: ['src\\my dir\\a.ts', './src/b.ts'], data: VITEST });
  assert.equal(r.command, 'npx vitest related --run "src/my dir/a.ts" "src/b.ts"');
});

test('on Windows a $ in a file name is escaped only for a POSIX shell: test_shell, or a bash -c command', () => {
  const changed = ['routes/$id.tsx'];
  const command = (data) => select({ changed, data, platform: 'win32' }).command;
  assert.equal(command(VITEST), 'npx vitest related --run "routes/$id.tsx"', 'cmd.exe keeps the name as it is');
  assert.equal(command({ ...VITEST, test_shell: 'bash' }), 'npx vitest related --run "routes/\\$id.tsx"');
  assert.equal(command({ ...VITEST, test_related_command: "bash -c 'npx vitest related --run {files}'" }), 'bash -c \'npx vitest related --run "routes/\\$id.tsx"\'');
});

// ---- 5.1.0: a related test must be in a language the test command runs ----
// In a repository with a Python backend and a TypeScript UI, a UI test was found as a "user" of a changed
// Python file and went to pytest, which collected nothing and exited 4. Every card then ran its tests by hand.

const PYTEST = { test_command: 'uv run pytest', test_related_command: 'uv run --frozen pytest {tests}' };

test('pytest gets Python tests only: a TypeScript test that uses a changed file is left out', () => {
  const r = select({ changed: ['scripts/harness.py', 'tests/ingest/test_harness.py'], relatedTests: ['tests/test_integrity.py', 'ui/tests/selection.test.tsx'], data: PYTEST });
  assert.equal(r.mode, 'related');
  assert.deepStrictEqual(r.tests, ['tests/ingest/test_harness.py', 'tests/test_integrity.py']);
  assert.doesNotMatch(r.command, /tsx/);
});

test('a JavaScript runner gets no Python test, also one that changed', () => {
  const data = { test_command: 'npm test', test_related_command: 'npx vitest run {tests}' };
  const r = select({ changed: ['ui/src/a.ts', 'tests/test_api.py'], relatedTests: ['ui/tests/a.test.tsx', 'tests/test_other.py'], data });
  assert.deepStrictEqual(r.tests, ['ui/tests/a.test.tsx']);
  assert.deepStrictEqual(select({ changed: ['src/a.js'], relatedTests: ['test/a.test.js', 'test/b.test.mjs'], data: NODE }).tests, ['test/a.test.js', 'test/b.test.mjs']);
});

test('go test and cargo get their own languages', () => {
  const go = select({ changed: ['pkg/a.go'], relatedTests: ['pkg/a_test.go', 'web/a.test.ts'], data: { test_command: 'go test ./...', test_related_command: 'go test {tests}' } });
  assert.deepStrictEqual(go.tests, ['pkg/a_test.go']);
  const rust = select({ changed: ['src/a.rs'], relatedTests: ['tests/a_test.rs', 'tests/test_a.py'], data: { test_command: 'cargo test', test_related_command: 'cargo test {tests}' } });
  assert.deepStrictEqual(rust.tests, ['tests/a_test.rs']);
});

test('a runner that is not known: a related test must be in the language of a changed file; a changed test always stays', () => {
  const data = { test_command: 'make test', test_related_command: './run-tests.sh {tests}' };
  const r = select({ changed: ['scripts/harness.py', 'ui/tests/changed.test.tsx'], relatedTests: ['tests/test_integrity.py', 'ui/tests/selection.test.tsx'], data });
  assert.deepStrictEqual(r.tests, ['tests/test_integrity.py', 'ui/tests/changed.test.tsx']);
});

test('a related command with two runners runs the tests of both languages', () => {
  const input = { changed: ['scripts/harness.py', 'web/src/a.ts'], relatedTests: ['tests/test_harness.py', 'web/tests/a.test.ts'] };
  const both = select({ ...input, data: { test_command: 'make test', test_related_command: 'uv run pytest {tests} && npx vitest run {tests}' } });
  assert.equal(both.mode, 'related');
  assert.deepStrictEqual(both.tests, ['tests/test_harness.py', 'web/tests/a.test.ts']);
  assert.equal(both.command, 'uv run pytest "tests/test_harness.py" && npx vitest run "web/tests/a.test.ts"', 'each runner gets its own files only');
  const one = select({ changed: ['web/src/a.ts'], relatedTests: ['web/tests/a.test.ts'], data: { test_command: 'make test', test_related_command: 'uv run pytest {tests} && npx vitest run {tests}' } });
  assert.equal(one.command, 'npx vitest run "web/tests/a.test.ts"', 'a runner with no file is left out');
  assert.deepStrictEqual(select({ ...input, data: PYTEST }).tests, ['tests/test_harness.py']);
  assert.deepStrictEqual(select({ ...input, data: { test_command: 'npm test', test_related_command: 'npx vitest run {tests}' } }).tests, ['web/tests/a.test.ts']);
});

test('a command of two runners that cannot be cut safely, or that has no runner for the change, gives the full run', () => {
  const change = { changed: ['src/a.py'], relatedTests: ['tests/test_a.py'] };
  for (const template of ['bash -c "pytest {tests} && npx vitest run {tests}"', 'uv run pytest {tests} && (cd web && npx vitest run {tests})']) {
    const r = select({ ...change, data: { test_command: 'make test', test_related_command: template } });
    assert.deepStrictEqual([r.mode, r.command], ['full', 'make test'], template);
  }
  const none = select({ changed: ['srv/main.go'], data: { test_command: 'make test', test_related_command: 'npx jest --findRelatedTests {files} && pytest {files}' } });
  assert.deepStrictEqual([none.mode, none.command], ['full', 'make test']);
});

test('a data file in a test folder is not passed to a test runner', () => {
  const data = { test_command: 'npm test', test_related_command: 'npx vitest run {tests}' };
  const beside = select({ changed: ['web/src/a.ts', 'web/src/test/fixtures/a.json'], relatedTests: ['web/src/a.test.ts'], data });
  assert.equal(beside.mode, 'related');
  assert.deepStrictEqual(beside.tests, ['web/src/a.test.ts']);
  assert.doesNotMatch(beside.command, /a\.json/);
  const alone = select({ changed: ['web/src/test/fixtures/a.json'], relatedTests: [], data });
  assert.equal(alone.mode, 'full');
  assert.equal(alone.command, 'npm test');
});

test('when the language rule leaves no test, the full suite runs, never an empty run', () => {
  const r = select({ changed: ['scripts/harness.py'], relatedTests: ['ui/tests/selection.test.tsx'], data: PYTEST });
  assert.equal(r.mode, 'full');
  assert.match(r.reason, /no test file/);
});

test('in a folder of the unattended run a broad change runs its related tests: the run makes the full run at the end', () => {
  // The run of the host-practice plan: card 1 changed every agent file, and each of its test runs was a full run.
  const many = Array.from({ length: MAX_RELATED_FILES + 1 }, (_, i) => `src/f${i}.js`);
  const cases = [
    [{ changed: many, data: VITEST }, /21 files changed/],
    [{ changed: ['src/a.js', 'package.json'], data: VITEST }, /package\.json changed/],
    [{ changed: ['src/db/store.ts'], data: { ...VITEST, full_suite_paths: 'src/db/**' } }, /matches full_suite_paths/],
  ];
  for (const [input, why] of cases) {
    assert.equal(select(input).mode, 'full', 'outside a run the broad change is still full');
    const r = select({ ...input, inRun: true });
    assert.equal(r.mode, 'related');
    assert.match(r.reason, why);
    assert.match(r.reason, /the run makes the full run after all the cards/);
  }
});

test('in a run, a change no test uses and a plan with no related command still run the full suite', () => {
  assert.equal(select({ changed: ['src/a.js', 'package.json'], relatedTests: [], data: NODE, inRun: true }).mode, 'full');
  assert.equal(select({ changed: ['src/a.js'], data: { test_command: 'npm test' }, inRun: true }).mode, 'full');
  const r = select({ changed: Array.from({ length: 25 }, (_, i) => `src/f${i}.js`), relatedTests: ['test/f0.test.js'], data: NODE, inRun: true });
  assert.equal(r.mode, 'related');
  assert.deepEqual(r.tests, ['test/f0.test.js']);
});
