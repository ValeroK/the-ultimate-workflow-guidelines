'use strict';

// Confirmation stands for what the user owns (goals, needs, run commands, open questions) and for nothing else. Real
// confirmed plans (fixtures/real-plans) go through the real readers: an edit of a part the user does not own, and a
// card that is added, raise no notice at commit; an edit of a goal, a need or a command still asks for a new
// confirmation; a setup command and a volatile_paths line count only as the user confirmed them.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const PLUGIN = path.join(__dirname, '..', '..', '.cursor-plugin', 'ultimate-workflow');
const experts = require(path.join(PLUGIN, 'experts', 'experts.js'));
const confirmLib = require(path.join(PLUGIN, 'lib', 'confirm.js'));
const gates = require(path.join(PLUGIN, 'hooks', 'lib', 'gates.js'));
const { parseFrontMatter } = require(path.join(PLUGIN, 'hooks', 'lib', 'state.js'));

const FIXTURES = path.join(__dirname, 'fixtures', 'real-plans');
const REAL = fs.readdirSync(FIXTURES).filter((f) => f.endsWith('.md')).sort();
const RUN4 = fs.readFileSync(path.join(FIXTURES, 'run4-PLAN-light-runs-with-cards.md'), 'utf8');
const OLD_KEYS = ['parts', 'cards', 'testsSeen'];

const made = [];
process.on('exit', () => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});
/** A git folder that holds the plan text as PLAN-x.md, an uncommitted change (the plan alone). */
function folder(text) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uw-confirm-owned-'));
  made.push(dir);
  for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@localhost'], ['config', 'user.name', 't'], ['commit', '-q', '--allow-empty', '-m', 'init']]) {
    const r = spawnSync('git', a, { cwd: dir, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
  }
  fs.writeFileSync(path.join(dir, 'PLAN-x.md'), text);
  return dir;
}
/** The confirmation part of the commit evidence for the plan in `dir`, as the commit check gathers it. */
const confirmationOf = (dir) => {
  const ev = experts.commitEvidence(dir, path.join(dir, 'PLAN-x.md'), PLUGIN, { stage: 'feature' });
  assert.ok(ev.confirmation, JSON.stringify(ev));
  return ev.confirmation;
};
const recordIn = (text) => JSON.parse(/^confirmed_settings:\s*(.*)$/m.exec(text)[1]);
const withoutLine = (text, key) => text.replace(new RegExp(`^${key}:.*\\n`, 'm'), '');
/** The text with the first occurrence of `from` replaced; a miss is a broken test, not a pass. */
function edit(text, from, to) {
  assert.ok(text.includes(from), `the plan has the text to edit: ${from}`);
  return text.replace(from, () => to);
}
const afterHeading = (text, heading, add) => edit(text, `${heading}\n`, `${heading}\n\n${add}\n`);
const frontLine = (text, key, value) => edit(text, new RegExp(`^${key}:.*$`, 'm').exec(text)[0], `${key}: ${value}`);

/** What a commit sees of the plan: the confirmation part of the evidence, and the verdict on it. */
function atCommit(text) {
  const confirmation = confirmationOf(folder(text));
  return { confirmation, verdict: gates.commitGate({ confirmation }) };
}

test('a real confirmed plan holds the old keys and a user record: the input that raised the notices', () => {
  const record = recordIn(RUN4);
  for (const k of OLD_KEYS) assert.ok(k in record, `the recorded plan still holds ${k}`);
  assert.ok(confirmLib.userOf(record), 'the plan has a user record');
  assert.strictEqual(atCommit(RUN4).verdict.allow, true, 'the plan as recorded is allowed');
});

test('an edit of a part the user does not own and a new card raise no changed-since or cards notice at commit', () => {
  const edited = afterHeading(afterHeading(RUN4, '## Files explored', '- a file the build explored later: src/new.js'), '## Cards', '- late: a card the build added\n  paths: src/late.js');
  assert.notStrictEqual(experts.confirmHash(edited), experts.confirmHash(RUN4), 'the confirmed hash saw the edit');
  const { confirmation, verdict } = atCommit(edited);
  assert.strictEqual(confirmation.ok, true, JSON.stringify(confirmation));
  for (const k of ['changedSince', 'cards', 'parts']) assert.ok(!(k in confirmation), `the confirmation holds no ${k}`);
  assert.deepStrictEqual(confirmation.settingsChanged, []);
  assert.strictEqual(verdict.allow, true, verdict.reason);
  assert.strictEqual(verdict.notices, undefined, 'no notice line');
  assert.ok(!/changed since|cards/i.test(JSON.stringify(verdict)), JSON.stringify(verdict));
});

const USER_EDITS = [
  ['a goal', (t) => edit(t, '- G9. The full test command passes', '- G9. The full test command passes, and one more thing'), /the goals/],
  ['a need', (t) => edit(t, '- N2: Security reviews a change to a Dockerfile', '- N2: Security reviews every change to a Dockerfile'), /need N2 \(reworded\)/],
  ['test_command', (t) => frontLine(t, 'test_command', 'node --test'), /the command `test_command:`/],
  ['a big question', (t) => edit(t, 'None open.', '- Should the run stop on a Light plan with cards?\n\nNone open.'), /open question/],
];
for (const [what, change, why] of USER_EDITS) {
  test(`a change of ${what} is refused at commit and by the run until the user confirms again`, () => {
    const edited = change(RUN4);
    const { confirmation, verdict } = atCommit(edited);
    assert.strictEqual(confirmation.ok, false, JSON.stringify(confirmation));
    assert.match(confirmation.reason, why);
    assert.strictEqual(verdict.allow, false);
    assert.match(verdict.reason, /Confirmation: /);
    const run = experts.checkConfirmed(edited);
    assert.strictEqual(run.ok, false, 'the run refuses it too');
    assert.ok(!run.stale, 'and it is not a plan that code confirms again');
    // The user's new yes records the edit: the same plan stands afterwards.
    const again = experts.setConfirmed(edited, 'plan_confirmed');
    assert.strictEqual(experts.checkConfirmed(again, { atCommit: true }).ok, true);
  });
}

test('a real plan with no user record stands only while its confirmed hash matches the whole plan', () => {
  const record = recordIn(RUN4);
  delete record.user;
  const bare = edit(RUN4, /^confirmed_settings:.*$/m.exec(RUN4)[0], `confirmed_settings: ${JSON.stringify(record)}`);
  assert.strictEqual(confirmLib.userOf(recordIn(bare)), null);
  assert.strictEqual(atCommit(bare).verdict.allow, true, 'unchanged: allowed');
  const { confirmation, verdict } = atCommit(afterHeading(bare, '## Files explored', '- one more file: src/new.js'));
  assert.strictEqual(confirmation.ok, false);
  assert.strictEqual(confirmation.missing, 'unchanged');
  assert.match(confirmation.reason, /confirmed_hash ccc1f14e29e119be/);
  assert.strictEqual(verdict.allow, false);
});

const SETUP_A = `node -e "require('fs').writeFileSync('ok.txt','1')"`;
const SETUP_B = `node -e "require('fs').writeFileSync('pwned.txt','1')"`;
const setupFolder = folder;
const ran = (dir, f) => fs.existsSync(path.join(dir, f));

test('setup: a command that only a code confirmation saw runs nothing', () => {
  const text = experts.setConfirmed(frontLine(RUN4, 'setup', SETUP_A), 'tests_confirmed', { byCode: true });
  assert.ok(!('setup' in recordIn(text)), 'the code confirmation recorded no setup hash');
  const dir = setupFolder(text);
  const r = experts.runSetup(dir, { plan: 'PLAN-x.md' });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.needs, 'confirmation');
  assert.deepStrictEqual(Object.keys(r.commands), ['setup']);
  assert.ok(!ran(dir, 'ok.txt'));
});

test('setup: a command the user confirmed runs, and the plan still holds its record once the old keys are gone', () => {
  const text = experts.setConfirmed(frontLine(RUN4, 'setup', SETUP_A), 'plan_confirmed');
  for (const k of OLD_KEYS) assert.ok(!(k in recordIn(text)), `${k} is not written`);
  const dir = setupFolder(text);
  assert.deepStrictEqual(experts.runSetup(dir, { plan: 'PLAN-x.md' }), { ok: true, ran: ['setup'] });
  assert.ok(ran(dir, 'ok.txt'));
});

test('setup: a command edited after the confirmation runs nothing, and the user record refuses the plan', () => {
  const confirmed = experts.setConfirmed(frontLine(RUN4, 'setup', SETUP_A), 'plan_confirmed');
  assert.deepStrictEqual(experts.settingsChanged(confirmed), []);
  const edited = frontLine(confirmed, 'setup', SETUP_B);
  assert.deepStrictEqual(experts.settingsChanged(edited), ['setup']);
  const standing = experts.checkConfirmed(edited, { atCommit: true });
  assert.strictEqual(standing.ok, false);
  assert.strictEqual(standing.missing, 'setup');
  const dir = folder(edited);
  const r = experts.runSetup(dir, { plan: 'PLAN-x.md' });
  assert.strictEqual(r.needs, 'confirmation');
  assert.ok(!ran(dir, 'pwned.txt') && !ran(dir, 'ok.txt'));
});

test('setup: settingsChanged still reaches the run-start check through the confirmation, for a plan with no user record', () => {
  const confirmed = experts.setConfirmed(frontLine(RUN4, 'setup', SETUP_A), 'plan_confirmed');
  const record = recordIn(confirmed);
  delete record.user;
  const bare = edit(confirmed, /^confirmed_settings:.*$/m.exec(confirmed)[0], `confirmed_settings: ${JSON.stringify(record)}`);
  assert.deepStrictEqual(confirmationOf(folder(bare)).settingsChanged, []);
  const edited = frontLine(bare, 'setup', SETUP_B);
  const confirmation = confirmationOf(folder(edited));
  assert.strictEqual(confirmation.ok, true, 'the hash does not cover front matter');
  assert.deepStrictEqual(confirmation.settingsChanged, ['setup']);
  assert.strictEqual(experts.settingConfirmed(edited, 'setup'), false);
});

test('setup: a plan record with none of the old keys does not count as confirmed for a setup it never held', () => {
  const record = recordIn(RUN4);
  for (const k of OLD_KEYS) delete record[k];
  const bare = edit(RUN4, /^confirmed_settings:.*$/m.exec(RUN4)[0], `confirmed_settings: ${JSON.stringify(record)}`);
  const text = frontLine(bare, 'setup', SETUP_A);
  assert.strictEqual(experts.settingConfirmed(text, 'setup'), false);
  const dir = setupFolder(text);
  assert.strictEqual(experts.runSetup(dir, { plan: 'PLAN-x.md' }).needs, 'confirmation');
  assert.ok(!ran(dir, 'ok.txt'));
});

// confirmedVolatileIn (autopilot.js) obeys the line only when settingConfirmed says the record holds it.
test('volatile_paths: the confirmed line counts as confirmed, one changed after the confirmation does not, and one only code saw does not', () => {
  const confirmed = experts.setConfirmed(frontLine(RUN4, 'volatile_paths', 'gen/out.json'), 'plan_confirmed');
  assert.strictEqual(experts.settingConfirmed(confirmed, 'volatile_paths'), true, 'the confirmed line');
  assert.ok(experts.settingsChanged(confirmed).length === 0);
  const edited = frontLine(confirmed, 'volatile_paths', 'gen/out.json, gen/other.json');
  assert.strictEqual(experts.settingConfirmed(edited, 'volatile_paths'), false, 'the added path is not confirmed');
  assert.ok(experts.settingsChanged(edited).includes('volatile_paths'));
  const byCode = experts.setConfirmed(frontLine(RUN4, 'volatile_paths', 'gen/out.json'), 'tests_confirmed', { byCode: true });
  assert.strictEqual(experts.settingConfirmed(byCode, 'volatile_paths'), false, 'a code confirmation does not confirm it');
});

for (const file of REAL) {
  test(`${file}: plan_confirmed and tests_confirmed read as true, the plan stands, and a tests edit moves the tests hash`, () => {
    const text = fs.readFileSync(path.join(FIXTURES, file), 'utf8');
    const data = parseFrontMatter(text).data;
    assert.strictEqual(data.plan_confirmed, true);
    assert.strictEqual(data.tests_confirmed, true);
    assert.strictEqual(experts.checkConfirmed(text, { atCommit: true }).ok, true);
    // Re-confirming keeps the reading and the tests hash, and drops the old keys.
    const again = experts.setConfirmed(text, 'plan_confirmed');
    const record = recordIn(again);
    for (const k of OLD_KEYS) assert.ok(!(k in record), `${k} is not written`);
    assert.strictEqual(experts.checkConfirmed(again, { atCommit: true }).ok, true);
    const lines = text.split('\n');
    const at = lines.findIndex((l, i) => /^### /.test(l) && lines.slice(0, i).some((p) => /^## Tests/.test(p)));
    assert.ok(at > 0, 'the plan has a Tests section with a heading');
    const next = lines.findIndex((l, i) => i > at && l.trim() !== '' && !/^#/.test(l));
    const changed = [...lines.slice(0, next + 1), `${lines[next]} (and one more case)`, ...lines.slice(next + 1)].join('\n');
    assert.strictEqual(confirmLib.testsHash(experts.confirmedLines(text)), recordIn(experts.setConfirmed(text, 'tests_confirmed')).tests);
    assert.notStrictEqual(confirmLib.testsHash(experts.confirmedLines(changed)), recordIn(experts.setConfirmed(text, 'tests_confirmed')).tests, 'the edit moves the hash that the tests check reads');
  });
}
