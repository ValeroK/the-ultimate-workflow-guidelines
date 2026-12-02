'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const PAYLOAD = path.join(ROOT, '.cursor-plugin', 'ultimate-workflow');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// The README and the docs make claims about the expert flow. These check that the claims
// point at things that exist and agree with each other, so they cannot drift quietly.

const README = read('README.md');
const VETTING = read('docs/what-a-good-expert-looks-like.md');

test('every /ultimate-workflow: command the README names exists', () => {
  const named = [...new Set([...README.matchAll(/\/ultimate-workflow:([a-z-]+)/g)].map((m) => m[1]))];
  assert.ok(named.includes('experts'));
  for (const name of named) {
    assert.ok(fs.existsSync(path.join(PAYLOAD, 'commands', `${name}.md`)), `the README names /ultimate-workflow:${name}, which has no command file`);
  }
});

test('the README links to docs that exist', () => {
  const links = [...README.matchAll(/\]\((docs\/[^)#]+)\)/g)].map((m) => m[1]);
  assert.ok(links.includes('docs/adding-an-expert.md'));
  assert.ok(links.includes('docs/what-a-good-expert-looks-like.md'));
  assert.ok(links.includes('docs/gates.md'));
  for (const l of links) assert.ok(fs.existsSync(path.join(ROOT, l)), `the README links to ${l}, which does not exist`);
});

test('the gates doc lists G6 and the experts key of the status JSON, and the status JSON really has it', () => {
  const gates = read('docs/gates.md');
  assert.match(gates, /\| G6 \|/);
  assert.match(gates, /"experts":\s+\{/);
  const status = fs.readFileSync(path.join(PAYLOAD, 'hooks', 'status.js'), 'utf8');
  assert.ok(status.includes('experts: expertsReport'));
});

// ---- the vetting guide ------------------------------------------------------------------

test('every path the vetting guide mentions exists or is a labelled placeholder', () => {
  const refs = [...VETTING.matchAll(/`((?:agents|experts|phases|evals|docs|vendor|hooks)\/[A-Za-z0-9_./<>*-]+)`/g)].map((m) => m[1]);
  assert.ok(refs.length >= 4);
  for (const ref of refs) {
    if (/<|\*|\.\.\./.test(ref)) continue;
    const candidates = [path.join(ROOT, ref), path.join(PAYLOAD, ref)];
    assert.ok(candidates.some((c) => fs.existsSync(c)), `the guide points at ${ref}, which does not exist`);
  }
});

test('the vetting guide names the contract rules by what the contract really checks', () => {
  const contract = fs.readFileSync(path.join(ROOT, 'evals', 'experts', 'lib', 'contract.js'), 'utf8');
  assert.ok(contract.includes('BYTE_BUDGET = 60 * 1024'), 'the guide says 60 KB');
  assert.match(VETTING, /60 KB/);
  assert.ok(contract.includes('DECLARED_TOOLS'));
  assert.match(VETTING, /DECLARED_TOOLS/);
});

// ---- the public site mirrors the README's experts section --------------------------------

const SITE = read('docs/index.html');

test('the site links to the expert docs, and they exist next to it', () => {
  for (const f of ['adding-an-expert.md', 'what-a-good-expert-looks-like.md']) {
    assert.ok(SITE.includes(`href="${f}"`), `the site never links to ${f}`);
    assert.ok(fs.existsSync(path.join(ROOT, 'docs', f)), `${f} is not next to the site`);
  }
});

test('the site\'s flow diagram has the same lines as the README\'s', () => {
  const lines = (text) => text.split('\n').map((l) => l.replace(/&[a-z]+;/g, '').trim()).filter((l) => /YOU|refused until|can only ADD|stale|requirements|a model is asked/.test(l));
  const fromReadme = lines(README.slice(README.indexOf('## Domain experts'), README.indexOf('What you see:')));
  const fromSite = lines(SITE.slice(SITE.indexOf('<h2>Domain experts</h2>'), SITE.indexOf('</pre>', SITE.indexOf('<h2>Domain experts</h2>'))));
  assert.ok(fromReadme.length >= 6);
  assert.deepStrictEqual(fromSite, fromReadme);
});

