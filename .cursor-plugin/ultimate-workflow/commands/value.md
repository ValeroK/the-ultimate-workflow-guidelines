---
description: Report what the workflow cost and what the experts and skills contributed in this repository, from the value ledger - tokens and time per phase, catches by stage and origin, the experts' confirmed unique catches and their precision, review findings by basis, skills loaded and never cited, and the workarounds sessions needed. Reads the ledger only; changes nothing.
argument-hint: ""
---

# The value ledger report

Run, from the repository root:

```
node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" ledger report
```

It prints JSON from `.ultimate-workflow/ledger.jsonl`, which every phase command appends to. If it says the ledger is empty, say so: no phase has recorded a run here yet. Do not run a phase yourself.

Then run, for what the work actually cost, main conversations included:

```
node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" usage --since <the date of the ledger's first run>
```

It reads Claude Code's own transcripts for this project (add `--match <part of the folder name>` to include worktrees and other folders of the same project) and prints main conversations and agents apart, by role, with new input, cache write, cache read and output. The ledger's tokens cover workflow agents only, and not the context re-sent on every turn; the usage report covers both. If it finds no transcripts, say so and report the ledger alone.

## Report

1. **Cost:** from the usage report only. A table of `phases` (main conversations, experts check, build, readers, other agents): tokens and `share` of the total; then `cacheShare`, the share that was context re-sent on every turn. Then which model ran each step: for every phase and role, its `models` (tokens per model), so a step expected on Haiku shows whether it ran there. From the ledger take runs and time per phase, never tokens: never report the ledger's tokens as a share of anything, because they cover workflow agents only and leave out the re-sent context.
2. **Catches:** per stage (total, confirmed, refuted, open) and by origin. Then the experts' unique catches, those no draft check, critic or core lens caught: confirmed, refuted and `precision` (confirmed over confirmed plus refuted; `null` until one is judged). List the open ones with their ids, so the user can confirm or refute them. A finding that a fix-up card of the run corrected is counted as confirmed, with the commit of that card as its evidence; do not list it as open.
3. **Review:** findings by basis and `skillShare`, the share that cites a skill; then `neverCited`, the skills loaded on every review run and cited on none.
4. **Workarounds:** each with its phase and run. These are plugin problems, not the user's.

**Per expert:** from the ledger report's `perExpert`, one row for each expert that took part in a run or made a catch: runs, catches, confirmed, confirmed unique to experts, and `estimatedTokens` (a run's tokens split evenly over the experts that ran in it, so say it is an estimate) with `tokensPerUniqueCatch`. No expert or skill is removed on this evidence alone; the table is there to show the owner which ones earn their cost.

Then, in at most three sentences: where the cost went (a main conversation far larger than the agents means long sessions: suggest `/handoff` and new sessions), and whether the experts' catches and the skills' citations justify it. The cost per confirmed unique catch is `phases.expertsCheck` tokens divided by the confirmed unique catches; say it is computed from the transcripts. Two signals are worth naming: a high cost with few confirmed unique catches, and skills that load on every run and are never cited.

## Limits to state

The ledger holds what sessions recorded. A catch's origin is recorded as said. Whether a review finding was unique is counted by code (no other lane of that review named the same file within 3 lines); a catch the session records by hand carries its own answer. It cannot show what would have been caught without the plugin; that needs a comparison run. Say this once, at the end.
