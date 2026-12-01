---
description: Before a commit - re-ask which domain experts apply to the real changes (it can only add), run them, and record the evidence the commit gate checks. Writes nothing to the code.
argument-hint: "[--plan <plan file>]"
---

# Phase: experts (the check before a commit)

This is the review command with only the domain experts running, which is fast enough to do before every commit. When the commit gate refuses a `git commit` with "Gate G6", this is the command it means; run it without asking the user, then commit again.

**First, when the plan has a `test_command`, run the full tests:** `node "${CLAUDE_PLUGIN_ROOT}/hooks/verify.js" --full --if-stale`. (`verify.js --override` is only for the user's explicit instruction to override the full test check; never run it on your own.) It does nothing, and says so, when a passing full run (the build's last one, for example) already covers these exact changes. **A red result does not block** a commit by hand: show it to the user and go on with the check. The commit then shows a warning. Run the tests before the review, because a test run that rewrites files after the experts have reviewed makes their review stale and costs a whole recheck. Files a test run always rewrites belong in the plan's `volatile_paths`.

Then read `${CLAUDE_PLUGIN_ROOT}/commands/review.md` and follow it exactly, with these differences:

- the range is always `working` (the uncommitted changes);
- step 3's prepare is `prepare --range working --delta > .ultimate-workflow/run/prepare.json` (the `--delta` is required here). It first rebuilds an old memory index, so that the review covers the new index: when it prints `memoryIndex`, say that memory.md was rebuilt; show each line of `memoryWarnings` (a memory problem never blocks a commit). When the last experts check covers the earlier changes, it narrows each of those experts to the files that changed since and the files in the diff that use them, and their findings on other files carry forward. Tell the user which: `delta` (the files, and the chain count) or `deltaRefused` (the reason it reviews everything this time). Nothing else changes: the record is still for the current changes. Add `--plan <plan file>` after `--delta` when there is a plan. When it prints `upToDate`, a review of these exact changes is already on record (right after `review.md`, for example) by the recheck and by every expert the commit needs: say so with its `reason`, skip the workflow, the record and the ledger step, and go straight to `check` below. Any change since that review makes it run as usual;
- pass `"expertsOnly": true`, so the four core lenses do not run;
- the plan file is the one in `$ARGUMENTS`, or the single `PLAN-*.md` at the root not marked `phase: done`, or none.
- the experts are the `effective` set from `read`, and you tell the user which ran and why: `effective.source` is `cards` when the change sits inside cards that name their experts (say which cards), or `plan` (say `effective.reason`, for example a file no card covers, which brings the whole plan's list back). The commit gate holds the commit to the same set;
- the ledger step uses `--phase experts`, and records no catches.

Run `record`, `check` and `git commit` each as a separate command, never chained with `&&` or `;`. The commit gate judges the whole command before any part of it runs, so a `record` chained in front of `git commit` cannot satisfy it and the commit is refused (it cost a round trip in the re-wash).

`record` also prints `concerns` (a count) and `concernList`: worries the experts could not call findings, each with its reason. Show them to the user and offer the follow-up list; they never block the commit.

If `record` printed open findings (high confidence and high severity), do not run `check` yet and do not commit: follow "Blocking findings" in the review command. Repair each one without a question, then run this check again. Ask the user only to leave one open. You may not skip this because the commit was the goal.

When the evidence is recorded and nothing is open, confirm it with `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" check [--plan <plan file>]`. It prints `{"ok":true}` and exits 0 when the commit gate would allow a commit now, and prints the reason and exits 1 when it would not. Report that result. If it is blocked, the reason names what is missing; do not commit, and do not edit evidence files by hand.

Any change to the code after this runs makes the evidence stale: the gate will ask for this again, which is intended.
