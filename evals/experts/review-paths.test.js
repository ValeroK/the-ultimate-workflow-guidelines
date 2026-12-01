'use strict';

// F11: a staged script gives agents absolute paths, and a review lane proves it read the right diff.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { loadWorkflow } = require('../security-expert/lib/run-workflow.js');

const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const EXPERTS = path.join(PLUGIN, 'experts', 'experts.js');

const cli = (cwd, ...argv) => {
  const r = spawnSync(process.execPath, [EXPERTS, ...argv], { cwd, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};
const sh = (cwd, ...a) => {
  const r = spawnSync('git', a, { cwd, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
};

/** Folder A: a checkout with one uncommitted change, prepared. Folder B: another checkout with no change. */
function world(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uw-paths-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const [a, b] = ['a', 'b'].map((n) => {
    const dir = path.join(root, n);
    fs.mkdirSync(dir);
    sh(dir, 'init', '-q', '-b', 'main');
    sh(dir, 'config', 'user.email', 't@t');
    sh(dir, 'config', 'user.name', 't');
    fs.writeFileSync(path.join(dir, 'x.js'), '1\n');
    sh(dir, 'add', '-A');
    sh(dir, 'commit', '-q', '-m', 'base');
    return dir;
  });
  fs.writeFileSync(path.join(a, 'x.js'), '2\n');
  fs.writeFileSync(path.join(a, 'PLAN-p.md'), '# p\n');
  const prep = cli(a, 'prepare');
  fs.mkdirSync(path.join(a, '.ultimate-workflow', 'run'), { recursive: true });
  fs.writeFileSync(path.join(a, '.ultimate-workflow', 'run', 'prepare.json'), JSON.stringify(prep));
  fs.writeFileSync(path.join(a, '.ultimate-workflow', 'run', 'g.json'), JSON.stringify({ range: 'working', experts: ['security'], expertsOnly: true, recheck: false, plan: 'PLAN-p.md' }));
  const staged = cli(a, 'script', '--phase', 'review', '--args-file', '.ultimate-workflow/run/g.json', '--merge', '.ultimate-workflow/run/prepare.json');
  return { a, b, prep, staged };
}

// An agent that starts in `home`, reads the diff file named in its prompt, and echoes the marker it finds.
const agentIn = (home) => (call) => {
  const m = /saved at (\S+?)\. Read it there/.exec(call.prompt);
  if (!m) return { experts: [] };
  let text;
  try {
    text = fs.readFileSync(path.resolve(home, m[1]), 'utf8');
  } catch {
    return null;
  }
  const marker = /uw-review-marker: (\S+)/.exec(text);
  return { findings: [], lensVerdict: 'clean', diffMarker: marker ? marker[1] : '' };
};

test('prepare: diffFile is absolute and its header holds the marker prepare reports', (t) => {
  const { prep } = world(t);
  assert.ok(path.isAbsolute(prep.diffFile), prep.diffFile);
  assert.ok(typeof prep.marker === 'string' && prep.marker.length >= 8);
  assert.ok(fs.readFileSync(prep.diffFile, 'utf8').split('\n').slice(0, 3).join('\n').includes(`uw-review-marker: ${prep.marker}`));
});

test('script: every path an agent is given is absolute, resolved from the folder prepare ran in', (t) => {
  const { a, staged } = world(t);
  const embedded = JSON.parse(/^const EMBEDDED_ARGS = (.*)$/m.exec(fs.readFileSync(staged.scriptPath, 'utf8'))[1]);
  assert.strictEqual(embedded.diffFile, path.join(a, '.ultimate-workflow', 'review.diff'));
  assert.strictEqual(embedded.plan, path.join(a, 'PLAN-p.md'));
  assert.ok(embedded.files.every((f) => path.isAbsolute(f)), JSON.stringify(embedded.files));
});

test('a fake agent that starts in another checkout reads the right diff through absolute paths', async (t) => {
  const { b, staged } = world(t);
  const { result } = await loadWorkflow(staged.scriptPath)(undefined, agentIn(b));
  assert.deepStrictEqual(result.expertLane.failed, []);
  assert.deepStrictEqual(result.expertLane.ran, ['security']);
});

test('a lane that echoes the wrong marker, or none, counts as failed', async (t) => {
  const { staged } = world(t);
  for (const echoed of ['0000000000000', undefined]) {
    const { result } = await loadWorkflow(staged.scriptPath)(undefined, (call) => (/saved at/.test(call.prompt) ? { findings: [], lensVerdict: 'clean', ...(echoed ? { diffMarker: echoed } : {}) } : { experts: [] }));
    assert.ok(result.ok === false || result.expertLane.failed.includes('security'), `echo ${echoed}: ${JSON.stringify(result).slice(0, 300)}`);
  }
});
