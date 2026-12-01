'use strict';

// The confirmation of a plan by the user's answer in the plan dialog (ExitPlanMode). The only source is the host's
// PostToolUse event of that dialog; a command that a session types never confirms. The session names, before plan
// mode (where nothing else can be written), what to write: `.ultimate-workflow/run/confirm-target.json` with `out`
// (PLAN-<name>.md), optionally `run_folder` (here or new) and optionally `from` (the plan file it shows). Without
// `from` the plan file of the dialog is written; with it, the event confirms only an approval of that same file.

const fs = require('node:fs');
const path = require('node:path');

const TARGET = path.join('.ultimate-workflow', 'run', 'confirm-target.json');

const textOf = (response) => {
  if (response === null || response === undefined) return '';
  if (typeof response === 'string') return response;
  try {
    return JSON.stringify(response);
  } catch {
    return '';
  }
};

/** Did the user approve the plan? A rejection, an error or no answer is not an approval. */
function approved(response) {
  if (response === null || response === undefined) return false;
  if (typeof response === 'object' && (response.is_error === true || response.isError === true || response.error)) return false;
  if (/User has approved your plan/i.test(textOf(response))) return true;
  if (typeof response === 'string') return false;
  return typeof response.filePath === 'string' && response.filePath !== '';
}

/** The sentence for the session. Writes the plan only for an approved answer for the file the target names. */
function confirmFromDialog(ev, root) {
  const response = ev.toolResponse;
  if (!approved(response)) return 'The plan dialog gave no approval, so nothing is confirmed.';
  const shown = (response && typeof response === 'object' && response.filePath) || ev.planFile || '';
  const no = (why) => `The plan is not confirmed by your answer: ${why}.`;
  let target;
  try {
    target = JSON.parse(fs.readFileSync(path.join(root, TARGET), 'utf8'));
  } catch (err) {
    return no(err && err.code === 'ENOENT' ? `there is no ${TARGET.replace(/\\/g, '/')}, so the plan to write is not named` : `${TARGET.replace(/\\/g, '/')} cannot be read`);
  }
  const from = target && typeof target.from === 'string' ? target.from : '';
  const out = target && typeof target.out === 'string' ? target.out : '';
  if (!out) return no('the confirm target has no `out`');
  if (!shown) return no('the answer names no plan file');
  if (from && path.resolve(root, from) !== path.resolve(root, shown)) return no(`the plan that was shown (${shown}) is not the plan the target names (${from})`);
  if (path.basename(out) !== out || !/^PLAN-.+\.md$/i.test(out)) return no(`the target's out (${out}) is not a PLAN-<name>.md file name`);
  const runFolder = target.run_folder === undefined ? '' : String(target.run_folder);
  if (runFolder && !/^(here|new)$/.test(runFolder)) return no(`run_folder is "${runFolder}", not here or new`);
  try {
    require('../../experts/experts.js').present({ from: from || shown, out, confirm: 'plan_confirmed', runFolder, cwd: root });
  } catch (err) {
    return no(`the write was refused (${err.refusal && err.refusal.reason ? err.refusal.reason : err.message}). Nothing was written`);
  }
  try {
    fs.rmSync(path.join(root, TARGET), { force: true });
  } catch {}
  return `The plan is confirmed by your answer; ${out} written.`;
}

module.exports = { confirmFromDialog, approved, TARGET };
