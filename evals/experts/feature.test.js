'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const P = '.cursor-plugin/ultimate-workflow/';

// 4.1.0: one command runs the workflow at a chosen tier, and the gates are on by default.
// These pin what the command promises and that no doc still tells the user the gates are opt-in.


test('HOW-TO-USE.md covers both flows and lists every command that ships', () => {
  const guide = read('HOW-TO-USE.md');
  assert.match(guide, /^## Flow A: a new project \(greenfield\)$/m);
  assert.match(guide, /^## Flow B: a feature in an existing project$/m);
  assert.match(guide, /\/ultimate-workflow:feature continue the roadmap/);
  const shipped = fs.readdirSync(path.join(ROOT, P, 'commands')).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3));
  for (const name of shipped) {
    const cmd = name === 'handoff' ? '/handoff' : `/ultimate-workflow:${name}`;
    assert.ok(guide.includes('`' + cmd + '`'), cmd);
  }
  assert.match(read('README.md'), /\[HOW-TO-USE\.md\]\(HOW-TO-USE\.md\)/);
});

// 4.1.1: related tests while working, the full suite at the end of a build and before a commit.

// PLAN-a-smaller-plugin-with-fewer-stops.md, card lessons (G12): every finished plan gets the lessons step, and the
// lessons are commits on the current branch.
test('every tier of the feature command ends with the lessons step', (t) => {
  const feature = read(`${P}commands/feature.md`).replace(/\r\n/g, '\n');
  const between = (from, to) => {
    const start = feature.indexOf(from);
    const end = feature.indexOf(to, start + from.length);
    assert.ok(start >= 0 && end > start, `feature.md has the part from ${from} to ${to}`);
    return feature.slice(start, end);
  };
  const light = between('\n**Light**\n', '\n**Full, with the Workflow tool');
  const full = between('\n**Full**\n', '\n## 3.');
  for (const [name, part, review] of [['Light', light, 'experts.md'], ['Full', full, 'review.md']]) {
    const step = part.search(/harvest-branch|lessons step/i);
    assert.ok(step > part.indexOf(review), `the ${name} part names the lessons step after its review`);
    for (const sentence of part.split(/(?<=[.!?])\s+/)) {
      if (!/lesson|proposal/i.test(sentence) || /\b(not|no|never|without)\b/i.test(sentence)) continue;
      assert.doesNotMatch(sentence, /\bwaits?\b|\baccept/i, `the ${name} part does not wait for the user: ${sentence}`);
    }
  }
  const commands = fs.readdirSync(path.join(ROOT, P, 'commands')).filter((f) => f.endsWith('.md'));
  for (const rel of [...commands.map((f) => `commands/${f}`), 'phases/run.md']) assert.ok(!read(P + rel).includes('uw/harvest/'), `${rel} names no lesson branch`);

  // The command of the Light part, run for a light plan with no cards and no run branch.
  const command = (light.match(/`[^`\n]*harvest-branch[^`\n]*`/) || [''])[0].slice(1, -1);
  assert.ok(command, 'the Light part holds the command that commits the lessons');
  const line = command.split('${CLAUDE_PLUGIN_ROOT}').join(path.join(ROOT, P).replace(/\\/g, '/').replace(/\/$/, '')).split('<feature>').join('f');
  assert.doesNotMatch(line, /[<>]/, `no other value to fill in: ${line}`);
  const from = (/--from\s+"?([^\s"]+)/.exec(line) || [])[1];
  assert.ok(from, `the command names the file of the proposals: ${line}`);

  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uw-feature-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const put = (rel, text) => {
    fs.mkdirSync(path.dirname(path.resolve(dir, rel)), { recursive: true });
    fs.writeFileSync(path.resolve(dir, rel), text);
  };
  const env = { ...process.env, HOME: dir, USERPROFILE: dir, GIT_CONFIG_NOSYSTEM: '1' };
  delete env.NODE_TEST_CONTEXT;
  const git = (...a) => {
    const r = spawnSync('git', a, { cwd: dir, env, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`);
    return r.stdout.replace(/\s+$/, '');
  };
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 't@localhost');
  git('config', 'user.name', 't');
  put('.gitignore', '.ultimate-workflow/\n');
  put('AGENTS.md', '# Rules\n\n## Gotchas\n\n- Old one.\n');
  put('src/a.js', 'module.exports = 1;\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  const plan = '---\ntier: light\nphase: build\ntests_confirmed: true\n---\n\n# Plan: f\n';
  put('PLAN-f.md', plan);
  put('src/a.js', 'module.exports = 2;\n'); // the work of the plan, not committed
  put(from, JSON.stringify({ proposals: [{ destination: 'gotcha', path: 'AGENTS.md', text: '- LESSON-LIGHT beware.', source: 'PLAN-f.md', rationale: 'r' }] }));
  const head = git('rev-parse', 'HEAD');
  const work = git('status', '--porcelain', '--untracked-files=all');

  const ran = spawnSync(line, { cwd: dir, env, shell: true, encoding: 'utf8', input: '' });
  assert.strictEqual(ran.status, 0, `${line}\n${ran.stdout}${ran.stderr}`);
  assert.strictEqual(git('rev-parse', 'HEAD~1'), head, 'one commit on the current branch');
  assert.strictEqual(git('rev-parse', '--abbrev-ref', 'HEAD'), 'main');
  assert.strictEqual(git('show', '--name-only', '--format=', 'HEAD'), 'AGENTS.md', 'the commit holds only its document');
  assert.match(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8'), /LESSON-LIGHT/);
  assert.strictEqual(git('status', '--porcelain', '--untracked-files=all'), work, 'the work of the plan is unchanged');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'PLAN-f.md'), 'utf8'), plan);
});
