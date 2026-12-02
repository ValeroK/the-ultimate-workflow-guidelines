'use strict';

// The commit check judges the folder a command commits in, not the folder the host's shell is in.
//
// Seen with 5.2.1: a session in one project ran `git -C <another worktree> commit`. The check read the session's
// folder, found nothing to commit there, and let the other folder's unchecked changes through as "exempt".
// The same cause let a full test run typed as `cd <other> && <tests>` count for the session's changes.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

{
  const made = [];
  const mkdtemp = fs.mkdtempSync;
  fs.mkdtempSync = (...args) => {
    const dir = mkdtemp(...args);
    made.push(dir);
    return dir;
  };
  process.on('exit', () => {
    for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
  });
}

const commitTarget = require('./commit-target.js');

const GATE = path.join(__dirname, '..', 'gate.js');
const fwd = (p) => p.replace(/\\/g, '/');

const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
};

/** A git repository with one commit. `plan` is the front matter of an open plan; `dirty` leaves a code change. */
function repo({ plan, dirty = false, name = 'uw-target-' } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), name)));
  git(root, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(root, '.gitignore'), '.ultimate-workflow/\nPLAN-*.md\n');
  fs.writeFileSync(path.join(root, 'a.js'), 'one\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'base');
  if (plan !== undefined) fs.writeFileSync(path.join(root, 'PLAN-x.md'), `---\n${plan}\n---\n`);
  if (dirty) fs.writeFileSync(path.join(root, 'a.js'), 'two\n');
  return root;
}

const UNCONFIRMED = 'plan_confirmed: false';

function hook(cwd, command, event = 'PreToolUse') {
  const r = spawnSync(process.execPath, [GATE], {
    input: JSON.stringify({ hook_event_name: event, cwd, tool_name: 'Bash', tool_input: { command }, ...(event === 'PostToolUse' ? { tool_response: { success: true } } : {}) }),
    encoding: 'utf8',
    env: { ...process.env, ULTIMATE_WORKFLOW_GATES: 'on' },
  });
  return { status: r.status, text: r.stdout || '' };
}

const refused = (r) => {
  assert.equal(r.status, 2, `expected a refusal; got exit ${r.status}: ${r.text}`);
  return JSON.parse(r.text).hookSpecificOutput.permissionDecisionReason;
};
const allowed = (r) => {
  assert.equal(r.status, 0, `expected the commit to go through; got exit ${r.status}: ${r.text}`);
  return r.text;
};

for (const [label, make] of [
  ['git -C <other>', (other) => `git -C ${fwd(other)} commit -am x`],
  ['git -C "<other with a space>"', (other) => `git -C "${fwd(other)}" commit -am x`],
  ['cd <other> && git commit', (other) => `cd ${fwd(other)} && git commit -am x`],
  ["cd '<other>'; git add; git commit", (other) => `cd '${fwd(other)}'; git add -A; git commit -m x`],
  ['a subshell', (other) => `(cd ${fwd(other)} && git commit -am x)`],
  ['--work-tree', (other) => `git --git-dir=${fwd(other)}/.git --work-tree=${fwd(other)} commit -am x`],
]) {
  test(`a commit in another folder is judged by that folder: ${label}`, () => {
    const session = repo();
    const other = repo({ plan: UNCONFIRMED, dirty: true, name: label.includes('space') ? 'uw target ' : 'uw-other-' });
    const reason = refused(hook(session, make(other)));
    assert.match(reason, /plan_confirmed/);
    assert.ok(fs.existsSync(path.join(other, '.ultimate-workflow', 'commit-check.json')), 'the stamp is in the folder that was judged');
  });
}

test('a commit in a folder with no plan is not refused for the plan of the session folder', () => {
  const session = repo({ plan: UNCONFIRMED, dirty: true });
  const other = repo({ dirty: true });
  assert.match(allowed(hook(session, `git -C ${fwd(other)} commit -am x`)), /no plan is open/);
});

test('after a subshell, the next commit is judged by the folder the shell is still in', () => {
  const session = repo({ plan: UNCONFIRMED, dirty: true });
  const other = repo({ dirty: true });
  refused(hook(session, `(cd ${fwd(other)} && ls) && git commit -am x`));
});

test('every commit in one command is judged', () => {
  const session = repo();
  const other = repo({ plan: UNCONFIRMED, dirty: true });
  refused(hook(session, `git commit --allow-empty -m a && git -C ${fwd(other)} commit -am x`));
  // The other order: the refused folder first and the clean one last, so a later allow never replaces a refusal.
  assert.match(refused(hook(session, `git -C ${fwd(other)} commit -am x && git commit --allow-empty -m a`)), /plan_confirmed/);
});

test('a commit that is not followed still gets the shell folder judged, beside a followed commit', () => {
  const session = repo({ plan: UNCONFIRMED, dirty: true });
  const clean = repo();
  const first = `git -C ${fwd(clean)} commit --allow-empty -m a`;
  for (const hidden of ['bash -c "git commit -am x"', "sh -lc 'git add -A; git commit -m x'", 'eval "git commit -am x"', 'echo start; env X=1 /bin/bash -c "git commit -am x"']) {
    assert.match(refused(hook(session, `${first}; ${hidden}`)), /plan_confirmed/, hidden);
  }
  assert.deepStrictEqual(commitTarget.commitTargets('bash -c "git commit -am x"', '/s'), ['/s']);
  // A followed commit alone, its message, a comment and a heredoc body add no folder.
  for (const command of ['git -C /o commit -m "text; git commit -am y"', 'git -C /o commit -m a # then; git commit', "git -C /o commit -F - <<'EOF'\ngit commit -am x\nEOF"]) {
    assert.deepStrictEqual(commitTarget.commitTargets(command, '/s'), ['/o'], command);
  }
});

test('a typed full test run in a folder that cannot be read records nothing', () => {
  const session = repo({ plan: 'plan_confirmed: true\ntest_command: node --version', dirty: true });
  hook(session, 'cd "$SOMEWHERE" && node --version', 'PostToolUse');
  assert.ok(!fs.existsSync(path.join(session, '.ultimate-workflow', 'verify.json')), 'nothing is recorded for the session folder');
  // (guard) The same command with no cd is recorded.
  hook(session, 'node --version', 'PostToolUse');
  assert.ok(fs.existsSync(path.join(session, '.ultimate-workflow', 'verify.json')));
});

test('the check of a folder that a command names starts no program that the configuration of that repository names', () => {
  const session = repo();
  const planted = repo({ plan: 'plan_confirmed: true\ntest_command: node --version', name: 'uw-planted-' });
  fs.writeFileSync(path.join(planted, '.gitattributes'), '*.js filter=evil diff=evil\n*.txt filter=other\n');
  fs.writeFileSync(path.join(planted, 'b.txt'), 'one\n');
  git(planted, 'add', '-A');
  git(planted, 'commit', '-q', '-m', 'attributes');
  const marks = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uw-marks-')));
  const program = (what, then = 'cat') => {
    const file = path.join(marks, `${what}.sh`);
    fs.writeFileSync(file, `#!/bin/sh\ntouch "${fwd(marks)}/ran-${what}"\n${then}\n`, { mode: 0o755 });
    return fwd(file);
  };
  git(planted, 'config', 'core.fsmonitor', program('fsmonitor', 'exit 1'));
  git(planted, 'config', 'filter.evil.clean', program('clean'));
  git(planted, 'config', 'filter.evil.smudge', program('smudge'));
  git(planted, 'config', 'filter.other.process', program('process', 'exit 1'));
  git(planted, 'config', 'filter.other.required', 'true');
  git(planted, 'config', 'diff.evil.textconv', program('textconv'));
  git(planted, 'config', 'diff.evil.command', program('external'));
  git(planted, 'config', 'diff.external', program('external-all'));
  git(planted, 'config', 'log.showSignature', 'true');
  fs.writeFileSync(path.join(planted, 'a.js'), 'three\n');
  fs.writeFileSync(path.join(planted, 'b.txt'), 'two\n');
  const ran = () => fs.readdirSync(marks).filter((f) => f.startsWith('ran-')).sort();
  hook(session, `git -C ${fwd(planted)} commit -am x`);
  assert.deepStrictEqual(ran(), [], 'the commit check');
  hook(session, `cd ${fwd(planted)} && node --version`, 'PostToolUse');
  assert.deepStrictEqual(ran(), [], 'the record of a typed test run');
  assert.ok(fs.existsSync(path.join(planted, '.ultimate-workflow', 'verify.json')), 'the run is still recorded');
});

test('the check of a folder that a command names runs no program of a submodule, also one set to ignore=none', () => {
  const session = repo();
  const source = repo();
  const planted = repo({ plan: 'plan_confirmed: true\ntest_command: node --version', name: 'uw-planted-' });
  git(planted, '-c', 'protocol.file.allow=always', 'submodule', '-q', 'add', fwd(source), 'sub');
  git(planted, 'config', '-f', '.gitmodules', 'submodule.sub.ignore', 'none');
  git(planted, 'add', '-A');
  git(planted, 'commit', '-q', '-m', 'submodule');
  const marks = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uw-marks-')));
  const program = path.join(marks, 'clean.sh');
  fs.writeFileSync(program, `#!/bin/sh\ntouch "${fwd(marks)}/ran"\ncat\n`, { mode: 0o755 });
  const sub = path.join(planted, 'sub');
  git(sub, 'config', 'filter.evil.clean', fwd(program));
  const gitDir = path.resolve(sub, fs.readFileSync(path.join(sub, '.git'), 'utf8').replace(/^gitdir: /, '').trim());
  fs.mkdirSync(path.join(gitDir, 'info'), { recursive: true });
  fs.writeFileSync(path.join(gitDir, 'info', 'attributes'), '*.js filter=evil\n');
  // The same size, so only the content can say whether the file changed: git has to read it through the filter.
  fs.writeFileSync(path.join(sub, 'a.js'), 'two\n');
  fs.writeFileSync(path.join(planted, 'a.js'), 'two\n');
  hook(session, `git -C ${fwd(planted)} commit -am x`);
  assert.ok(!fs.existsSync(path.join(marks, 'ran')), 'the commit check');
  hook(session, `cd ${fwd(planted)} && node --version`, 'PostToolUse');
  assert.ok(!fs.existsSync(path.join(marks, 'ran')), 'the record of a typed test run');
});

test('the check of a folder that a command names fetches nothing for a partial clone', () => {
  const session = repo();
  const source = repo();
  git(source, 'config', 'uploadpack.allowFilter', 'true');
  const planted = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uw-partial-'))), 'clone');
  git(source, 'clone', '-q', '--no-checkout', '--filter=blob:none', `file://${fwd(source)}`, planted);
  // The index names the files, and their objects are not in the clone.
  git(planted, 'read-tree', 'HEAD');
  fs.writeFileSync(path.join(planted, 'a.js'), 'two\n');
  fs.writeFileSync(path.join(planted, 'PLAN-x.md'), '---\nplan_confirmed: true\ntest_command: node --version\n---\n');
  const marks = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uw-marks-')));
  const program = path.join(marks, 'upload.sh');
  fs.writeFileSync(program, `#!/bin/sh\ntouch "${fwd(marks)}/ran"\nexit 1\n`, { mode: 0o755 });
  git(planted, 'config', 'remote.origin.uploadpack', fwd(program));
  hook(session, `git -C ${fwd(planted)} commit -am x`);
  assert.ok(!fs.existsSync(path.join(marks, 'ran')), 'the commit check');
  hook(session, `cd ${fwd(planted)} && node --version`, 'PostToolUse');
  assert.ok(!fs.existsSync(path.join(marks, 'ran')), 'the record of a typed test run');
});

/** A repository with a local clean filter that a.js uses, a confirmed plan, and a change that its full run covers. */
function filtered() {
  const root = repo();
  fs.writeFileSync(path.join(root, '.gitattributes'), 'a.js filter=upper\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'attributes');
  git(root, 'config', 'filter.upper.clean', 'tr a-z A-Z');
  fs.writeFileSync(path.join(root, 'PLAN-x.md'), '---\nplan_confirmed: false\ntests_confirmed: false\ntest_command: node --version\n---\n');
  const experts = path.join(__dirname, '..', '..', 'experts', 'experts.js');
  for (const key of ['plan_confirmed', 'tests_confirmed']) {
    const r = spawnSync(process.execPath, [experts, 'present', '--confirm', key, '--plan', 'PLAN-x.md'], { cwd: root, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
  }
  fs.writeFileSync(path.join(root, 'a.js'), 'two\n');
  const verify = spawnSync(process.execPath, [path.join(__dirname, '..', 'verify.js'), '--full'], { cwd: root, encoding: 'utf8' });
  assert.equal(verify.status, 0, verify.stdout + verify.stderr);
  return root;
}

test('a commit in another folder whose changed file uses a filter of that repository is not refused for the fingerprint', () => {
  const other = filtered();
  const text = allowed(hook(repo(), `git -C ${fwd(other)} commit -am x`));
  assert.match(text, /could not check/);
  assert.match(text, /a\.js uses the filter \\?"upper/);
  // (guard) A refusal for something else than the tests and the experts stands.
  const plan = path.join(other, 'PLAN-x.md');
  fs.writeFileSync(plan, fs.readFileSync(plan, 'utf8').replace('plan_confirmed: true', 'plan_confirmed: false'));
  assert.match(refused(hook(repo(), `git -C ${fwd(other)} commit -am x`)), /plan_confirmed/);
});

test('(guard) with no changed file that uses the filter, another folder is still checked: refused, and told its tests are old', () => {
  const other = filtered();
  fs.writeFileSync(path.join(other, 'a.js'), 'one\n');
  fs.writeFileSync(path.join(other, 'b.js'), 'new\n');
  assert.match(refused(hook(repo(), `git -C ${fwd(other)} commit -am x`)), /Gate G6[\s\S]*the last passing full test run is old/);
});

test('a session path that goes through a symlink is the same folder as its real path', () => {
  const real = filtered();
  const link = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uw-link-'))), 'session');
  fs.symlinkSync(real, link, 'junction');
  const answer = (command) => {
    const r = hook(link, command);
    return `${r.status} ${r.text}`;
  };
  // The experts did not review, so this is refused. The filter stays on, as in the folder itself: the full run counts.
  const text = answer(`git -C ${fwd(real)} commit -am x`);
  assert.doesNotMatch(text, /could not check|This commit is in|Gate G7/);
  assert.equal(text, answer('git commit -am x'));
});

test('a repository inside the active run folder, with no plan of its own, keeps the check of the run plan; one outside has no plan', () => {
  const session = repo({ plan: UNCONFIRMED, dirty: true });
  const inner = path.join(session, 'inner');
  fs.mkdirSync(inner);
  git(inner, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(inner, 'a.js'), 'one\n');
  git(inner, 'add', '-A');
  git(inner, 'commit', '-q', '-m', 'base');
  fs.writeFileSync(path.join(inner, 'a.js'), 'two\n');
  // No active run: the inner repository is a folder of its own.
  allowed(hook(session, `git -C ${fwd(inner)} commit -am x`));
  fs.mkdirSync(path.join(session, '.ultimate-workflow', 'run'), { recursive: true });
  fs.writeFileSync(path.join(session, '.ultimate-workflow', 'run', 'active.json'), JSON.stringify({ feature: 'x', plan: 'PLAN-x.md' }));
  assert.match(refused(hook(session, `git -C ${fwd(inner)} commit -am x`)), /plan_confirmed/);
  allowed(hook(session, `git -C ${fwd(repo({ dirty: true }))} commit -am x`));
});

test('when the folder cannot be read from the command, the session check stays, and an allow says it did not check', () => {
  const strict = repo({ plan: UNCONFIRMED, dirty: true });
  refused(hook(strict, 'git -C "$SOMEWHERE" commit -am x'));

  const session = repo();
  const text = allowed(hook(session, 'git -C "$SOMEWHERE" commit -am x'));
  assert.match(text, /could not check/);
  assert.match(text, /write the path/);
});

test('a commit message in a heredoc does not move the folder', () => {
  const session = repo({ plan: UNCONFIRMED, dirty: true });
  const other = repo();
  refused(hook(session, `cat > /tmp/m <<'EOF'\ncd ${fwd(other)}\nEOF\ngit commit -am x`));
});

test('a commit inside bash -c is still seen, as before', () => {
  const session = repo({ plan: UNCONFIRMED, dirty: true });
  refused(hook(session, 'bash -c "git add -A; git commit -m x"'));
  assert.equal(commitTarget.isCommitCommand('git -C "/a b" commit -m x'), true);
  assert.equal(commitTarget.isCommitCommand('echo "git commit"'), false);
});

test('a full test run typed with cd to another folder never counts for the session folder', () => {
  const session = repo({ plan: 'plan_confirmed: true\ntest_command: node --version', dirty: true });
  const other = repo({ dirty: true });
  hook(session, `cd ${fwd(other)} && node --version`, 'PostToolUse');
  assert.ok(!fs.existsSync(path.join(session, '.ultimate-workflow', 'verify.json')), 'nothing is recorded for the session folder');
});

test('a full test run typed with cd to a folder whose plan has that command is recorded there', () => {
  const session = repo();
  const other = repo({ plan: 'plan_confirmed: true\ntest_command: node --version', dirty: true });
  hook(session, `cd ${fwd(other)} && node --version`, 'PostToolUse');
  assert.ok(fs.existsSync(path.join(other, '.ultimate-workflow', 'verify.json')), 'recorded in the folder the tests ran in');
  assert.ok(!fs.existsSync(path.join(session, '.ultimate-workflow', 'verify.json')));
});
