'use strict';

// Which tests a change needs (decided 2026-10-31, 4.1.1).
//
// While the work is in progress only the tests related to the changed files run; the full suite
// runs at fixed points (the end of a build, before a commit) and whenever the narrow run cannot be
// trusted. Pure: the caller gathers the changed files, the test files and the plan's settings, so
// every rule here is testable row by row. Any doubt resolves to the full suite, which is what a
// project that configures nothing has always had.

const { isDocPath, isTestPath } = require('./gates.js');

/** More changed files than this and the change is treated as broad: full suite. */
const MAX_RELATED_FILES = 20;

// Files that can change the result of tests that import nothing from them: manifests and
// lockfiles, test runner and compiler configuration, test setup, CI. A change to one runs all.
const ALWAYS_FULL = [
  /(^|\/)package\.json$/,
  /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|deno\.lock)$/,
  /(^|\/)(pyproject\.toml|poetry\.lock|uv\.lock|Pipfile(\.lock)?|requirements[^/]*\.txt|setup\.py|setup\.cfg|tox\.ini|pytest\.ini|conftest\.py)$/,
  /(^|\/)(go\.mod|go\.sum|Cargo\.toml|Cargo\.lock|Gemfile(\.lock)?|composer\.(json|lock)|pom\.xml|build\.gradle(\.kts)?|settings\.gradle(\.kts)?)$/,
  /\.(csproj|fsproj|sln)$/,
  /(^|\/)tsconfig[^/]*\.json$/,
  /(^|\/)(vitest|vite|jest|babel|playwright|karma|mocha|webpack|rollup|esbuild)\.config\.[a-z]+$/,
  /(^|\/)(\.babelrc|\.mocharc[^/]*|jest\.setup\.[a-z]+|vitest\.setup\.[a-z]+|setupTests\.[a-z]+)$/,
  /(^|\/)\.github\//,
  /(^|\/)(\.gitlab-ci\.yml|azure-pipelines\.yml|Jenkinsfile|\.circleci\/)/,
];

/** `full_suite_paths` from the plan: comma-separated globs (`*` within a segment, `**` across). */
function parsePaths(value) {
  return String(value || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((glob) => {
      let re = '';
      for (let i = 0; i < glob.length; i++) {
        const c = glob[i];
        if (c === '*' && glob[i + 1] === '*') {
          re += '.*';
          i++;
          if (glob[i + 1] === '/') i++;
        } else if (c === '*') re += '[^/]*';
        else if (c === '?') re += '[^/]';
        else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
      }
      return new RegExp(`^${re}$`);
    });
}

/** Test code: the gates' rule plus pytest's `test_*.py`, which carries no `.test.` and may sit outside tests/. */
const isTest = (p) => isTestPath(p) || /(^|\/)test_[^/]+\.py$/.test(p);

/**
 * A name with forward slashes. A backslash is a separator on Windows only: on another `platform` it is part of the
 * name. With no `platform` it is read as a separator.
 */
const posix = (p, platform = 'win32') => (platform === 'win32' ? String(p).replace(/\\/g, '/') : String(p)).replace(/^\.\//, '');
/**
 * One argument for a shell command line, double-quoted (works on sh and cmd.exe). A file name is text from the tree, so
 * in a POSIX shell the characters it still reads between double quotes are escaped: `$(...)` and backticks would run.
 * cmd.exe reads neither, and would keep the added backslashes.
 */
const quote = (p, posixShell) => `"${p.replace(posixShell ? /[\\"$`]/g : /"/g, '\\$&')}"`;

/**
 * The language of a file, by its extension, and the language a test command runs, by its runner (5.1.0).
 * A related test must be in a language the command can run. In a repository with a Python backend and a
 * TypeScript UI, a UI test was found as a user of a changed Python file and went to pytest, which collected
 * nothing and exited 4. A file or a runner that is not listed has no language, and then nothing is left out.
 */
const LANGUAGES = [
  ['py', /\.py$/i],
  ['js', /\.(c|m)?(j|t)sx?$/i],
  ['go', /\.go$/i],
  ['rs', /\.rs$/i],
  ['rb', /\.rb$/i],
  ['jvm', /\.(java|kt|kts|scala)$/i],
  ['cs', /\.cs$/i],
  ['php', /\.php$/i],
];
const RUNNERS = [
  ['py', /\b(pytest|unittest|tox|nox)\b/],
  ['go', /\bgo\s+test\b/],
  ['rs', /\bcargo\b/],
  ['rb', /\b(rspec|rake|minitest)\b/],
  ['jvm', /\b(gradle|gradlew|mvn|mvnw)\b/],
  ['cs', /\bdotnet\b/],
  ['php', /\b(phpunit|pest)\b/],
  ['js', /\b(vitest|jest|mocha|ava|playwright|npm|npx|pnpm|yarn|bun|deno|node)\b/],
];
const languageOf = (file) => (LANGUAGES.find(([, re]) => re.test(file)) || [''])[0];
const runnerLanguages = (command) => RUNNERS.filter(([, re]) => re.test(command)).map(([language]) => language);
// Data beside the tests (fixtures, snapshots) is in a test folder and is no test.
const DATA_FILE = /\.(json|jsonl|ya?ml|toml|xml|csv|tsv|txt|md|html|snap|sql|pdf|png|jpe?g|gif|svg|bin)$/i;

/**
 * A command with runners of two languages: each part between `&&`, `||` and `;` gets the names its own runner can run,
 * and a part that gets none is left out, so that its runner does not run everything or fail on an empty list. '' when no
 * command is left, or when a part would be left out of a command with quotes or parentheses, which that can break.
 */
function commandPerRunner(template, fill, names) {
  const pieces = template.split(/(&&|\|\||;)/);
  let out = '';
  for (let i = 0; i < pieces.length; i += 2) {
    const runs = runnerLanguages(pieces[i]);
    const own = (list) => list.filter((f) => runs.length === 0 || !languageOf(f) || runs.includes(languageOf(f)));
    const wanted = [...(pieces[i].includes('{files}') ? names.files : []), ...(pieces[i].includes('{tests}') ? names.tests : [])];
    if (/\{files\}|\{tests\}/.test(pieces[i]) && own(wanted).length === 0) {
      if (/['"`()]/.test(template)) return '';
      continue;
    }
    out += (out ? pieces[i - 1] : '') + fill(pieces[i], own(names.files), own(names.tests));
  }
  return out.trim();
}

/**
 * @param {object} input
 * @param {string[]} input.changed     files changed since the last commit, untracked included
 * @param {string[]} [input.relatedTests] test files that use a changed file (found by the caller)
 * @param {object} input.data          the plan's front matter
 * @param {string} [input.platform]    the platform the command runs on (`process.platform`)
 * @param {boolean} [input.inRun]      a folder of the unattended run, which makes one full run after all the cards:
 *   there a broad change (many files, a config file, `full_suite_paths`) runs its related tests, not the full suite.
 *   In the run of the host-practice plan on this plugin, card 1 changed every agent file, and each of its four test runs was a
 *   full run of 3 minutes, on top of the run's own full run at the end.
 * @returns {{mode: 'none'|'related'|'full', reason: string, command: string, files: string[], tests: string[]}}
 */
function select({ changed = [], relatedTests = [], data = {}, platform, inRun = false } = {}) {
  const full = data.test_command ? String(data.test_command).trim() : '';
  const named = (p) => posix(p, platform);
  const all = [...new Set(changed.map(named))];
  const files = all.filter((f) => !isDocPath(f));
  const asFull = (reason) => ({ mode: 'full', reason, command: full, files, tests: [] });

  // Before the documentation filter: `requirements.txt` ends in a documentation extension.
  const config = all.find((f) => ALWAYS_FULL.some((re) => re.test(f)));
  if (files.length === 0 && !config) return { mode: 'none', reason: 'only documentation changed, or nothing did', command: '', files, tests: [] };

  const template = data.test_related_command ? String(data.test_related_command).trim() : '';
  if (!template) return asFull('no test_related_command is set in the plan');
  if (!/\{files\}|\{tests\}/.test(template)) return asFull('test_related_command has neither {files} nor {tests}, so it cannot be narrowed');

  const extra = parsePaths(data.full_suite_paths);
  const listed = files.find((f) => extra.some((re) => re.test(f)));
  const broad =
    files.length > MAX_RELATED_FILES ? `${files.length} files changed (more than ${MAX_RELATED_FILES})`
    : config ? `${config} changed, which can affect every test`
    : listed ? `${listed} matches full_suite_paths`
    : '';
  if (broad && !inRun) return asFull(broad);

  // Known runner: only tests in its language, changed ones included. Runner not known: a changed test stays,
  // and a related test must be in the language of a changed source file.
  const runs = runnerLanguages(template);
  const sourceLanguages = new Set(files.filter((f) => !isTest(f)).map(languageOf).filter(Boolean));
  const runnable = (f) => !DATA_FILE.test(f) && (runs.length === 0 || !languageOf(f) || runs.includes(languageOf(f)));
  const sameLanguage = (f) => runs.length > 0 || !languageOf(f) || sourceLanguages.size === 0 || sourceLanguages.has(languageOf(f));
  const tests = [...new Set([...files.filter(isTest).filter(runnable), ...relatedTests.map(named).filter(runnable).filter(sameLanguage)])].sort();
  if (/\{tests\}/.test(template) && tests.length === 0) return asFull('no test file uses the changed files');

  // On Windows the command runs in cmd.exe, unless the plan names a shell or the command starts one (verify.js shellFor).
  const posixShell = (platform || process.platform) !== 'win32' || Boolean(data.test_shell) || /^\s*(bash|sh)(\.exe)?\s+-c\s/.test(template);
  const list = (names) => names.map((n) => quote(n, posixShell)).join(' ');
  // A function, so that `$'` or `$&` in a name is not read as a replacement pattern.
  const fill = (part, ownFiles, ownTests) => part.replace(/\{files\}/g, () => list(ownFiles)).replace(/\{tests\}/g, () => list(ownTests));
  const command = runs.length > 1 ? commandPerRunner(template, fill, { files, tests }) : fill(template, files, tests);
  if (!command) return asFull('test_related_command cannot be narrowed to the runners of the changed files');
  const what = /\{tests\}/.test(template) ? `${tests.length} test file${tests.length === 1 ? '' : 's'}` : `${files.length} changed file${files.length === 1 ? '' : 's'}`;
  const why = broad ? `${what}; ${broad}, and the run makes the full run after all the cards` : `${what}, no config or setup changed`;
  return { mode: 'related', reason: why, command, files, tests };
}

module.exports = { select, parsePaths, isTest, ALWAYS_FULL, MAX_RELATED_FILES };
