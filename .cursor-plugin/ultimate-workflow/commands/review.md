---
description: Review the diff through four parallel lenses plus the domain experts that apply, then adversarially try to refute each finding. The review itself writes no code.
argument-hint: "[--experts-only | --no-experts] [--lenses security,performance]"
---

# Phase: review

The review has a part that code does, before the workflow, and a part the workflow does. Do the first part exactly; it is what makes the second part trustworthy.

## Before the workflow

1. **The plan file.** The one the user named. Otherwise, if exactly one `PLAN-*.md` at the repository root is not marked `phase: done`, use it. If several exist and none was named, ask which; never pick by modification time. If none exists (a bug fix, a small change), there is no plan: skip the plan steps below, and the experts are chosen from the diff alone.
2. **The range.** If the working tree has uncommitted changes (`git status --porcelain` prints anything), review those: range `working`. Otherwise review `main..HEAD`, or the range the user gave.
3. **Prepare.** Run `mkdir -p .ultimate-workflow/run`, then `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" prepare --range <range> > .ultimate-workflow/run/prepare.json`, with `--delta` before the `>` when this is the experts check (`/ultimate-workflow:experts`) and never for a full review. It saves the diff to `.ultimate-workflow/review.diff` (its first line holds a marker, `marker` in the JSON, that each lane must echo; a lane whose answer lacks it counts as failed), fingerprints the working tree so the evidence says what was reviewed, and writes JSON: `hash`, `marker`, `diffFile` (an absolute path), `files`, `available` (the experts that exist, discovered from the agents folder) and `skills` (for each expert, the skill texts its review reference selects for this diff). The script step below prints any `skillProblems`; show them to the user. If `prepare.json` has `untrackedHeavy`, untracked files (often generated output) make up most of the diff: show the user the biggest and ask whether to ignore them before the review runs, since the experts would pay to read them. If it exits with code 2, stop and show its stderr.
4. **The plan's experts.** If there is a plan file, run `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" read --plan <plan file>` and use its `effective.experts`. (`experts` is the plan's own line; `effective` narrows it to a card's set only when every changed file belongs to cards that name their experts, and otherwise is the plan's line, with `effective.reason` saying why.) Without a plan file use an empty list.
5. **Dependency audit.** If `files` includes a `package-lock.json`, a `uv.lock` or a `pyproject.toml`, run the audit, which needs network access and which a model must not improvise. List the tracked lockfiles with `git ls-files -- '*package-lock.json' '*uv.lock'`, and add a `pyproject.toml` only where no `uv.lock` sits beside it. Then run
   `git diff --name-status <base of the range, or HEAD for working> | node "${CLAUDE_PLUGIN_ROOT}/experts/deps-audit.js" --base-ref <the same base> --changed-from-stdin <those files>`
   with `> .ultimate-workflow/run/deps.json` on the end; that file becomes `deps`. If it fails or prints nothing, leave `deps` out and tell the user the audit did not run and why. Never report the dependencies as clean because the audit is missing. The audit runs whenever the files call for it, whichever experts end up selected, so an expert the diff adds will have it.

## Run the phase

1. With the Write tool, write `.ultimate-workflow/run/review.args.json`: `{ "range": "<range>", "experts": <from step 4>, "plan": "<plan file, if any>" }`, plus `rigor` and `lenses` if the user gave them (`$ARGUMENTS`), and `"expertsOnly": true` if the user passed `--experts-only` (this is what the commit check uses: only the experts run, not the four core lenses).
2. Run `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" script --phase review --args-file .ultimate-workflow/run/review.args.json --merge .ultimate-workflow/run/prepare.json`, adding `--file deps=.ultimate-workflow/run/deps.json` if the audit ran. It writes `.ultimate-workflow/run/review.js` with `available`, `skills` and `diffFile` from prepare, your arguments and `expertsDir` built in, with every path an agent is given made absolute from this folder (a workflow agent can start in another checkout), and prints its `scriptPath`, the skill names per expert and any `skillProblems`.
3. Call the **Workflow** tool once, with `scriptPath` set to the path that command printed and no `args`. Do not pass the arguments yourself and do not copy or edit the script: the tool will not load a script from the plugin's own folder, and arguments a model retypes are no longer the text the code chose.

The workflow asks the same question again of the real diff, "which of these experts apply?", and merges the answer by code: the diff can add an expert to the plan's set and can never remove one. You do not choose experts. Put `"noExperts": true` in the args file when the user passed `--no-experts` (the four core lenses only, at about a third of the cost; the record says the experts were left out by request), or if you truly cannot run `experts.js` (no shell on this host). Either way, tell the user that domain experts were not considered.

Call it once. Do not re-implement the phase inline, and do not run it a second
time because the first result was not what you expected -- these phases cost
six figures of tokens each, and a rerun is a decision for the user to make.
One exception: if the run failed before any agent started (0 agents, and an input or argument error), fix the input, rebuild the script, call the Workflow tool once more and say so, and note it in the ledger's workarounds. Any other failure stops here and goes to the user.

## After the workflow

**Work from the Workflow tool's output file, never from its completion notice.** A large result is cut off in the notice, and findings read from cut-off text are a partial list shown as whole. The notice names the output file, which holds the complete result (the phase result is under `result`). Read all of it with the Read tool, paging with `offset` and `limit` until the end; the lists below come from it. If the notice names no output file, or the file cannot be read to the end, say so and stop: never summarise the notice, and do not run the phase again.

Record the evidence, in code. The experts' lane is read from that file, not retyped:
`node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" record --stage review [--plan <plan file>] --result <the output file>`.
It writes one record per expert that ran, against the fingerprint from step 3, and adds any expert the recheck found to the plan's `experts:` line. If `expertLane.recheckFailed` is true, say so: the recheck answered nothing, so the planned experts reviewed and no expert was added. The commit is not refused for it (decided 2026-11-13), and the failure is stored in the recheck record so a later changed-only review does not narrow from it.

## Blocking findings

Only a finding with high confidence and high severity blocks. A finding with high confidence whose severity is missing or unknown blocks too, and so does one with high severity whose confidence is missing or unknown: a broken finding is never a passed one. The commit gate refuses while an expert's blocking finding is open. `record` prints them as `open`, each with an `id`; `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" findings` lists those of the working-tree review again. It does not list the findings of a run: take their ids from `experts.js check --range <base>..<head>`. A blocking finding of a general review lens (no expert) blocks no commit, but it holds the unattended run as not ready: the report of the run names its id, and `resolve` dismisses it in the same way.

- **Repair it without a question.** Change the code, then run the experts check again. The finding is resolved when the next review no longer reports it. Tell the user, in plain words, what it was, where it was and how it failed.
- **Ask the user only to leave it open.** When you propose not to repair one, or you cannot, tell the user what it is, where it is and how it fails, then stop and ask.
- **Dismiss it.** Only when the user says to, in their words: `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" resolve --id <id> --reason "<the user's words>"`. The reason is kept and shown wherever findings are listed. Never dismiss a finding on your own authority, never write a reason the user did not give, and never edit the evidence files by hand.

**Repair or list** each of the other findings: they do not block, and you do not ask about them.

## When it returns

Say which experts ran, which skills each one was given (`expertLane.skillsLoaded`; there is no cap, so `expertLane.skillsDropped` is normally empty and anything in it is worth saying), which were added by the diff beyond the plan (`expertLane.added`) and why (the recheck's reasons are in the workflow log), and any that failed. List the experts' concerns (`expertLane.concerns`: each has the expert, the worry and the reason it is not a finding; `expertLane.concernsDropped` counts items that lacked a text or a reason) under their own heading, apart from the findings. They are worries below the confidence bar or without a failure path you can show; ask the user whether each goes on the plan's follow-up list. They never block a commit. Present confirmed, refuted, and unverified findings **separately**. List the refuted ones rather than dropping them: a verifier that silently filters cannot be audited.


## Record the run in the ledger

Last, after the steps above: save the workflow's result, exactly as returned (the Workflow tool's output file, wrapper and all: `ledger add` reads the phase result out of the wrapper, so do not unwrap it by hand), to `.ultimate-workflow/run/review.result.json` (a one-liner that reads the tool's output file is the expected way, and is not a workaround; never retype or edit it), and write `.ultimate-workflow/run/review.row.json` with the Write tool: `{ "runId": "<the run id>", "agents": <number>, "tokens": <subagent tokens>, "durationMs": <milliseconds>, "plan": "<plan file, if any>", "workarounds": ["<anything you had to do that this command did not say, one line each>"] }`, the numbers from the Workflow tool's result. Leave out a number the result does not show; never estimate one. Then run `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" ledger add --phase review --row .ultimate-workflow/run/review.row.json --result .ultimate-workflow/run/review.result.json`. `/ultimate-workflow:value` reports from it.

For each confirmed finding, record a catch: `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" ledger catch --what "<the finding, one line>" --by <expert:<name> or lens:<lens>> --stage review --unique <yes when no other lens or expert reported it, else no> --confirmed "<finding id>"`.

## If the Workflow tool is unavailable

Say so plainly rather than approximating the phase by hand. The value of a
phase comes from a fresh context per role and tools scoped by subtraction;
a single agent imitating five is the thing this replaced.

On hosts with no scriptable orchestrator, the same roles are invoked directly
as agents -- see the "Running the phases here" table in
`rules/the-ultimate-workflow-guidelines.mdc`.
