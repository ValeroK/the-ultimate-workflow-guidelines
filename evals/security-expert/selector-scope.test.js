'use strict';

// Security's `review-when` against real git diffs: Docker and CI files and Terraform IAM resources name security
// on the check before a commit (`--delta`, the selectors alone); a changelog line or an unrelated resource does not.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const experts = require(path.join(PLUGIN, 'experts', 'experts.js'));

const made = [];
process.on('exit', () => {
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});
const git = (cwd, ...a) => {
  const r = spawnSync('git', a, { cwd, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
};
/** prepare on a fresh repository with one committed base whose working tree adds these files. */
function prepared(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uw-scope-'));
  made.push(dir);
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 't');
  fs.writeFileSync(path.join(dir, 'README.md'), '# x\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
  }
  return experts.prepare(dir, 'working', PLUGIN, { delta: true });
}

test('selector scope: a Dockerfile or a .gitlab-ci file in the working tree names security', () => {
  const cases = {
    Dockerfile: 'FROM node:22\n',
    'services/api/Dockerfile': 'FROM node:22\n',
    'Dockerfile.prod': 'FROM node:22\n',
    'api.dockerfile': 'FROM node:22\n',
    '.gitlab-ci.yml': 'build:\n  script: [make]\n',
    '.gitlab-ci.yaml': 'build:\n  script: [make]\n',
  };
  for (const [f, text] of Object.entries(cases)) {
    const p = prepared({ [f]: text });
    assert.ok(p.experts.includes('security'), `${f}: ${JSON.stringify(p.experts)}`);
  }
});

test('selector scope: an AWS or a Google Terraform IAM resource names security', () => {
  const cases = [
    'resource "aws_iam_role" "r" {\n}\n',
    'resource "google_project_iam_member" "m" {\n}\n',
  ];
  for (const text of cases) {
    const p = prepared({ 'infra/main.tf': text });
    assert.ok(p.experts.includes('security'), `${text.trim()}: ${JSON.stringify(p.experts)}`);
  }
});

test('selector scope: a changelog line, a non-IAM resource and an unrelated change do not name security', () => {
  const cases = {
    'CHANGELOG.md': '- the selector now names aws_iam_role resources\n',
    'infra/main.tf': 'resource "aws_s3_bucket" "b" {\n}\n',
    'src/a.js': 'module.exports = 1;\n',
  };
  for (const [f, text] of Object.entries(cases)) {
    const p = prepared({ [f]: text });
    assert.ok(!p.experts.includes('security'), `${f}: ${JSON.stringify(p.experts)}`);
  }
});
