'use strict';

// The confirmation of a plan by the user's approval in Claude Code's plan dialog (PostToolUse of ExitPlanMode). The
// approved plan, from the dialog's own plan file (`tool_response.filePath`, else `tool_response.plan`), is written with
// `plan_confirmed: true` to the file name that `planNameOf` below gives its first `# ` title. A command that a session types never confirms.

const fs = require('node:fs');
const path = require('node:path');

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

/** The plan's first `# ` title, or ''. */
const titleOf = (text) => ((/^# +(.+?)\s*#*\s*$/m.exec(String(text || '')) || [])[1] || '').trim();

/**
 * PLAN-<kebab-case of the title>.md, or '' when the title has no letter or digit. A leading "Plan:" and text in
 * brackets are left out, and the name stops at a whole word within 40 characters: it also names the run's branch and
 * folder (Run 3: "PLAN: Swiss franc prices in parse_price (Fr. 19.90, Fr. 19.-)").
 */
function planNameOf(title) {
  const bare = title.replace(/^\s*plan\b\s*[:\-–—]?\s*/i, '');
  const words = /[A-Za-z0-9]/.test(bare.replace(/\([^)]*\)|\[[^\]]*\]/g, '')) ? bare.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ') : bare;
  const kebab = words.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const cut = kebab.slice(0, 41).lastIndexOf('-');
  const short = kebab.length <= 40 ? kebab : kebab.slice(0, cut > 0 ? cut : 40);
  return short ? `PLAN-${short}.md` : '';
}

/** The approved plan's text: the dialog's plan file when it can be read, else the plan in the answer. */
function dialogPlan(response, planFile) {
  const file = (response && typeof response === 'object' && response.filePath) || planFile || '';
  if (file) {
    try {
      return fs.readFileSync(file, 'utf8');
    } catch {}
  }
  return response && typeof response === 'object' && typeof response.plan === 'string' ? response.plan : '';
}

/** The sentence for the session. Writes the plan only for an approved answer. */
function confirmFromDialog(ev, root) {
  const response = ev.toolResponse;
  if (!approved(response)) return 'The plan dialog gave no approval, so nothing is confirmed.';
  const no = (why) => `The plan is not confirmed by your answer: ${why}. Nothing was written.`;
  const text = dialogPlan(response, ev.planFile);
  if (!text.trim()) return no('the answer holds no plan');
  const title = titleOf(text);
  const out = planNameOf(title);
  if (!out) return no('the plan has no `# ` title to name its file');
  const at = path.join(root, out);
  if (fs.existsSync(at) && titleOf(fs.readFileSync(at, 'utf8')) !== title) return no(`${out} already exists and holds another plan ("${titleOf(fs.readFileSync(at, 'utf8'))}")`);
  let done;
  try {
    // The whole approved plan is what the user confirmed, so it replaces an earlier one of the same feature.
    done = require('../../experts/experts.js').present({ text, out, confirm: 'plan_confirmed', replace: true, cwd: root });
  } catch (err) {
    return no(`the write was refused (${err.refusal && err.refusal.reason ? err.refusal.reason : err.message})`);
  }
  const reports = (done && done.planReports) || [];
  return `The plan is confirmed by your answer; ${out} written.${reports.length ? ` planReports: ${reports.join('; ')}` : ''}`;
}

module.exports = { confirmFromDialog, approved, planNameOf };
