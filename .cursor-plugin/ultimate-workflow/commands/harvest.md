---
description: Read the plan, the diff, and what is already recorded; propose what is worth keeping. Writes nothing.
argument-hint: "[feature name]"
---

# Phase: harvest

Optional feature name. If empty, harvest the current branch against its merge base. Harvest normally runs before the commit, so the readers also read the uncommitted work (`git status`, `git diff HEAD`, new files) whatever the range is: an empty `origin/main..HEAD` does not mean there is nothing to learn from.

1. `<feature>` is the feature name, or the branch name (with each `/` as `-`) when there is none: the files of this harvest are in its own folder. With the Write tool, write `.ultimate-workflow/run/<feature>/harvest.args.json`: `{ "scope": "<the feature name, or the current branch>" }`, plus `"range"` if the branch's merge base is not `origin/main` (for example `<merge base>..HEAD`).
2. Run `mkdir -p .ultimate-workflow/run/<feature>` if needed, then `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" script --phase harvest --args-file .ultimate-workflow/run/<feature>/harvest.args.json`. It writes `.ultimate-workflow/run/<feature>/harvest.js` with those arguments built in, and prints its `scriptPath`.
3. Call the **Workflow** tool once, with `scriptPath` set to the path that command printed and no `args`. Do not pass the arguments yourself and do not copy or edit the script: the tool will not load a script from the plugin's own folder, and arguments a model retypes are no longer the text the code chose.

Call it once. Do not re-implement the phase inline, and do not run it a second
time because the first result was not what you expected -- these phases cost
six figures of tokens each, and a rerun is a decision for the user to make.
One exception: if the run failed before any agent started (0 agents, and an input or argument error), fix the input, rebuild the script, call the Workflow tool once more and say so, and note it in the ledger's workarounds. Any other failure stops here and goes to the user.

## When it returns

Present the proposals grouped by destination and **stop**. Apply nothing without the user accepting it -- a proposal you have to accept is a proposal you actually read. This stop is for a harvest that the user asked for: the lessons step of `/ultimate-workflow:feature` commits the proposals and does not stop here.

**Present them from the Workflow tool's output file, never from its completion notice.** A large result is cut off in the notice, and proposals read from cut-off text are a partial list shown as whole. The notice names the output file, which holds the complete result (the phase result is under `result`). Read all of it with the Read tool, paging with `offset` and `limit` until the end. If the notice names no output file, or the file cannot be read to the end, say so and stop: never summarise the notice, and do not run the phase again.


## After the proposals are applied

Once the accepted proposals are applied, run `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" memory index` (add `--root <folder>` when memory.md is not in the project root) so memory.md lists every topical, then `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" memory check` and fix what it reports. A new topical starts with a header (`description`, `read_when.paths`, `read_when.keywords`); never edit memory.md between its markers by hand.

## Record the run in the ledger

Last, after the steps above: save the workflow's result, exactly as returned (the Workflow tool's output file, wrapper and all: `ledger add` reads the phase result out of the wrapper, so do not unwrap it by hand), to `.ultimate-workflow/run/<feature>/harvest.result.json` (a one-liner that reads the tool's output file is the expected way, and is not a workaround; never retype or edit it), and write `.ultimate-workflow/run/<feature>/harvest.row.json` with the Write tool: `{ "runId": "<the run id>", "agents": <number>, "tokens": <subagent tokens>, "durationMs": <milliseconds>, "plan": "<plan file, if any>", "workarounds": ["<anything you had to do that this command did not say, one line each>"] }`, the numbers from the Workflow tool's result. Leave out a number the result does not show; never estimate one. Then run `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" ledger add --phase harvest --row .ultimate-workflow/run/<feature>/harvest.row.json --result .ultimate-workflow/run/<feature>/harvest.result.json`. `/ultimate-workflow:value` reports from it.

## If the Workflow tool is unavailable

Say so plainly rather than approximating the phase by hand. The value of a
phase comes from a fresh context per role and tools scoped by subtraction;
a single agent imitating five is the thing this replaced.

On hosts with no scriptable orchestrator, the same roles are invoked directly
as agents -- see the "Running the phases here" table in
`rules/the-ultimate-workflow-guidelines.mdc`.
