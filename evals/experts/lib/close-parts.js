'use strict';

// A fake responder of a run script answers each command step by the label of its step. The close step of a card
// (`<card>:close`, the command `card-close`) runs the three steps that were once apart, so it is answered from the
// answers of those three: the loop step of the green round, the decisions and the commit, in the order the command runs them.

const lineOf = (r) => {
  const last = r && Array.isArray(r.outputs) ? r.outputs[r.outputs.length - 1] : undefined;
  const out = last ? last.output : undefined;
  try {
    const v = typeof out === 'string' ? JSON.parse(out) : out;
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
};

/** The outputs of a step that holds the commands before its card-close (the queued notes, the status of the card) and card-close itself. */
const commandLines = (prompt) => String(prompt).split('\n').filter((l) => /^\d+\. (?!Write the file)/.test(l));

/**
 * `respond` is the whole fake of a test, overrides included. The close step is answered from the answers it gives to the
 * three steps that were once apart: the loop step of the green round, the decisions and the commit, in the order the
 * command runs them. A part that gave no JSON line ends the close there, as that part printed nothing: the commit then
 * runs on its own step, as it did when it was one.
 */
const closing = (respond) => async (call) => {
  // A responder that runs the commands itself (`runsCommands`) runs the real card-close.
  if (respond.runsCommands || !/:close$/.test(String(call.label))) return respond(call);
  const who = String(call.label).split(':')[0];
  const round = Number((/ --round (\d+)/.exec(call.prompt) || [])[1] || 0);
  const out = { ok: false, loop: null, decisions: null, commit: null, stoppedAt: null };
  const part = (role) => respond({ ...call, label: `${who}:${role}` });
  const finish = (line) => ({ outputs: commandLines(call.prompt).map((c) => ({ command: '', output: / card-close /.test(c) ? JSON.stringify(line) : '{"ok":true}' })) });
  if (round > 0) {
    out.loop = lineOf(await part(`loop-${round}`));
    if (!out.loop || out.loop.ok !== true || !['resolved', 'resolved-note'].includes(out.loop.outcome)) return finish({ ...out, stoppedAt: 'loop' });
  }
  out.decisions = lineOf(await part('decisions'));
  const d = out.decisions;
  if (!d || d.ok !== true || !Array.isArray(d.major) || d.major.length > 0 || (Array.isArray(d.broken) && d.broken.length > 0)) return finish({ ...out, stoppedAt: 'decisions' });
  out.commit = lineOf(await part('commit'));
  if (!out.commit) return finish(out);
  if (out.commit.ok !== true) return finish({ ...out, stoppedAt: 'commit' });
  return finish({ ...out, ok: true, journal: { ok: true } });
};

module.exports = { closing };
