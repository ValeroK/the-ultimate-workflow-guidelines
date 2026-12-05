# Plan draft: tests that test the plugin

Status: draft, not confirmed. Sources:
- [test-inventory.md](test-inventory.md), the classification of all 2,414 tests;
- the headless-mode answers from the Claude Code docs (2026-12-01);
- real Run 2a on 5.6.0 (2026-12-01, `~/uw-testrun/scrapper-tool-run2`).

## Why

The suite has 2,414 tests and passes, but real runs keep finding faults it does not see:
- **What it doesn't model.** The harness models git and the plugin's commands, but neither the host (Claude Code) nor the model. Fake agents always behave, run in the test's own folder, and never meet plan mode, auto mode or a permission prompt.
- **What the 16 real-run faults show:**
  - 8 could have been caught by plain cross-checks, fault injection or real-layout fixtures;
  - 7 come from host or model behaviour the suite does not model at all;
  - in 5 cases a test held the fault in place (F1, F3, F7, F11, and today's plan confirm).
- **Where the tests and time go:**
  - About 440 tests assert an English phrase. Only about 10 test a host contract, and just 2 read a real recorded host payload.
  - 42% of test-file changes since 2026-11-15 only re-edited tests to match new step labels or wording. No test failed first on a new bug before a real run found it.
  - The whole-run harness files take 79% of test time.

## Real Run 2a on 5.6.0 (the price-bug request, auto mode, "this folder")

| Target | Result |
|---|---|
| C1 at most 550k tokens for the run | **Missed: 678,476** (Run 1e: 716,785). Plan 128k, tests 208k (Opus); whole feature about 1.015M, against 1.10M. |
| C2 packs within budget | **Met:** 8.5k, 8.7k and 2.6k, against about 50k in Run 1e. |
| C3 expert cases built by their card | Partly. The review fixed one correctness finding. An experts finding remains: the auto-mode behaviour of `1.299.-` is not pinned by a test. |
| C4 no hand repair of plan or tests | **Missed:** the plan confirmation fell back to a confirm by hand, and you had to say "You run it". |

**New plugin faults:**
- **R2-a: the old failing test was excluded again, so the run ended "not ready".** This is the third time; Run 1e had the same fault. `planNames` (hooks/verify.js:360) treats any plan line that names a failing test as "the work must repair it", unless the line uses words from a fixed list. The plan said "pre-existing and out of scope" and "the only FAILED node id is …", and neither phrase is in the list. A word list will always miss the next phrasing.
- **R2-b: the plan confirm hook could not work.** The target file had to be written in plan mode, which allows writing only its plan file. Fixed on branch `uw/fix/plan-confirm-before-plan-mode` (5.6.1, `46b6041`, dry-checked, not merged).
- **R2-c: report noise:**
  - "Test not proven" for tests the plan marks pinned, each listed twice;
  - "Test changed, reason: missing" (as in Run 1);
  - interface notes for private functions.
- **R2-d:** auto mode denied 2 commands, both confirm attempts.

R15 behaved right: the verify card had its own tests and was kept. The folder question came at plan time.

## Cards

| Card | Change |
|---|---|
| **audit** | `experts.js audit --session <transcript.jsonl> [--debug <log>] [--run <run dir>]`. It reads a real run's files and flags known fault signs: a hook "not confirmed", an auto-mode denial, a second confirm by the user, a hand edit of the plan or a record, an agent writing under `.ultimate-workflow/`, packs or tokens over target, a stop, a "not ready". It prints JSON and a short table. It runs after every real run and every smoke run, and Run 2a is its first fixture. |
| **host-recordings** | A test-only recorder hook that copies each hook input to a file, used in smoke runs. It records the ExitPlanMode, AskUserQuestion and Bash payloads, a plan-mode write refusal and an auto-mode denial (from the debug log) into `evals/host/`. The hook tests read these, not invented payloads. |
| **host-sim** | The harness models the host: each agent starts in a set folder (not the test's), plan mode refuses every write except the plan file, some commands are refused as auto mode refuses them, and a permission prompt can stand in the way. Adversarial fake roles: an agent edits records, ignores a prompt rule, or returns a 50k pack. |
| **real-plans** | The plans and Tests sections of real runs (Run 1, 1e and 2a) become fixtures for the code that reads plans: `planNames`, `redundantCards`, `testsCheck`, `checkMap`, the cards and needs parsers. R2-a would have failed here. |
| **smoke** | A headless `claude -p --plugin-dir` run on a tiny fixture repo. A test-only PreToolUse hook answers AskUserQuestion and ExitPlanMode (allow plus `updatedInput`, as the docs describe). The run covers plan, confirm, folder question, tests and run-start, then the audit runs on it. It starts with a short check of the points the docs leave open: does a hook's answer approve ExitPlanMode headless, and does the full hook input reach the debug log? |
| **old-failure** | Fix R2-a by structure, not words: a failing test is "work must repair" only when the plan puts it in the work, meaning a card's test list or a card's `paths` covers its file. Otherwise it is recorded as old, as rule 9 says. Tested on the real plans. |
| **report-noise** | Pinned tests are not "not proven"; one line per test; a test change carries its reason; no interface note for a private name. |
| **cleanup** | Remove about 280 tests: about 180 prose pins (keep one structural check per text), about 60 duplicates, about 25 constant re-asserts, about 10 weak "does not throw" checks and 3 skips. Remove `mirrors.test.js:75` (it forces F7). Split `holds-finish` and `holds-loop` so wall time follows. Whole-run tests assert outcomes (committed, stopped and why, report lines), not step labels or command strings, so a refactor stops editing 15–25 test files. The 20 tests in section 5 of the inventory stay. |
| **confirm-merge** | Merge 5.6.1 (the confirm fix) after this run, with a guard against a stale target file (an age or session check), and the experts check. |

## Done when

- The audit flags every fault of Runs 1e and 2a from their files.
- Each of the 16 real-run faults has a test that fails on the code that had it, or the plan says why it cannot.
- No test writes a file that the host would refuse to let the plugin write.
- The smoke run passes and its audit is clean.
- The suite is about 280 tests smaller, and wall time is under about 150 s.
- One real run of the same request: the audit is clean, C1–C4 are reported, and R2-a does not recur.

## Must stay

No holds rule changes except where a decision below says so. The tests that guard rules 7, 9, 11, 17, 22, 24, 27, 28–30 and 33 stay (inventory section 5).

## Decisions (the user, 2026-12-01)

1. **Old failures are settled at plan time.** The plan has a `## Known failures` section, confirmed with the plan, and code uses only that list to tell old failures from work, never words on other lines. My reading, to be checked in the build:
   - code fills the list before the confirmation, from a run of the test command (the plan stage already runs setup);
   - the user sees and confirms it with the plan;
   - a failure that appears later and is not on the list is the work's.

   This changes rule 9's "that the plan names" to "that is not on the plan's confirmed Known failures list", a rule text change.
2. **Cleanup: all of it.** Remove about 280 tests, split `holds-finish` and `holds-loop`, and have whole-run tests check outcomes, not step labels. The 20 rule-guarding tests stay.
3. **Smoke run on Sonnet, before each real run and each release commit.** About 100–250k tokens each.
4. **One batch for everything:** 5.6.1 (the confirm fix, plus a stale-target guard), the old-failure change, report noise, audit, host recordings, host simulator, real-plan fixtures, smoke run and cleanup. One experts check per commit, then one real run.

## Simplification (the user, 2026-12-01, later; replaces decisions 1, 3 and part of 4)

"This plugin should be simple and straightforward." Use Claude Code's defaults:

1. **Confirmation:** the plan dialog's approval is the confirmation, and one ExitPlanMode hook records it, naming `PLAN-<title>.md` from the dialog's plan. Removed: the folder question, the target file and its guard, and the fallback confirm command.
2. **Where a run works:** always a worktree under `.claude/worktrees/`. The "this folder" mode is removed.
3. **Old failures:** whatever fails on the base tree at run start, before the run changes anything, is old. Removed: the word list and the plan-time list. Rule 9 becomes one sentence.
4. **Tests:** keep the real recordings (`evals/host/`), a small audit script, the real-plan fixtures and the cleanup of about 280 tests. Removed: the host simulator, the misbehaving fake agents and the smoke run.

## Open questions

None.
