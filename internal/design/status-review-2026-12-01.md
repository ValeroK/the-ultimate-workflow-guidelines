# Status review: everything since the design map (2026-11-30 to 2026-12-01)

What changed, what was tested, how it compares with the plans, what was missed and why, and what is left.
Branch `uw/fix/verify-passes-first`. Nothing is pushed or merged.

## 1. Summary

- **Done:** three plugin versions:
  - **5.4.0**, batch 1: fewer command-only agents;
  - **5.4.1**, the fixes for faults found by real Run 1e;
  - **5.5.0**, batch 2: smaller contexts and a cleaner plan stage.
- **Checks:** every commit had a passing full test run and an experts check with no open blocking finding. The test count grew from 2,285 to 2,393, and all pass.
- **Measured in a real run (5.4.0 only):** command-only agents fell 57%, from 37 to 16, and the run phase fell 12%, from 817,662 to 716,785 tokens. All four batch 1 targets were met.
- **Not yet measured:** batch 2 has had no real run. Its targets C1–C4 are untested, and so are 5.4.1's plan-dialog hook and the folder question at plan time.
- **Cost of the whole feature did not fall yet.** In Run 1e the plan and tests stages ran on Opus, the session model, and cost 387k tokens; Run 1 ran them on Sonnet for 239k. Plan, tests and run together: Run 1 about 1.06M, Run 1e about 1.10M.
- **Code grew.** Shipped JavaScript went from 18,584 lines after the cleanup to 19,571 (+987). Batch 1 moved steps into new commands, and the fixes added protections.
- **This work cost about 9M tokens.** About 4.3M of that went on 10 experts checks, about 2.3M on implementer agents, about 1.3M on the design map and about 1.1M on Run 1e.

## 2. What changed, version by version

### 5.4.0: batch 1, fewer command-only agents (`da59659`)
Built as planned in [batch1-plan.md](batch1-plan.md):
- queued notes;
- notices written at run-start;
- `card-close`, `fix-step`, and the full suite in one step;
- the end steps in `run-finish`;
- the implementer's lessons as the journal;
- the `uw-runner` agent.

The first review raised four gaps, which were fixed before the commit:
- a lost output line is now read back from a file;
- agent text goes to files, not into a Bash runner's prompt;
- notes are written on a crash;
- a golden report test was added.

### 5.4.1: fixes from Run 1e (`3b1b505`)
- **Rule 9:** a plan line that keeps a test failing (a `--deselect` gate, or "known failure" with no repair word) no longer excuses it wrongly. My first version matched "fix" inside "fixture"; the review caught it and it was fixed.
- **The records of old failures** are code's. They are saved as git blobs, and an agent's edit is restored and reported. In Run 1e an agent had edited `baseline.json`.
- **Smaller fixes:** the claims noise is gone, `run-finish` is retried safely, and saved answers carry the run's session.
- **Plan confirmation in auto mode:** the hook of the plan dialog confirms the plan on your answer, so you no longer confirm twice.
- **The run-folder question** is asked at plan confirmation, and the run asks again only when the folder changed.

### 5.5.0: batch 2, smaller contexts and a cleaner plan stage (`bdba166`)
Built as planned in [batch2-plan.md](batch2-plan.md), 12 cards:
- **Packs:** a cited document becomes a pointer unless the card names it, and a big path file is cut to its first part.
- **Briefs and skills by role.**
- **A short green verify output.**
- **The tests stage:**
  - the tests experts' cases go under their card;
  - `tests-check` runs and repairs inside the workflow;
  - one rule for a verify card's paths.
- **Plan readers** start only when they have something to read, and the synthesis names the experts.
- **Main-session texts:** `run.md` is shorter (its inner design moved to `docs/run.md`), and so are SKILL.md and the expert descriptions.
- **Review paths:** the review gives its agents absolute paths, and each lane must echo a diff marker. This is fault F11, and it now works in a run too.
- **Leftovers and text:**
  - the 5.4.1 leftovers;
  - one Gotchas file;
  - the stale-text sweep and a wider G3 scan;
  - rule 33 inside its table;
  - the tests clean up their temp folders.

The first review raised five gaps, which were fixed before the commit:
- the marker did not reach the run's review;
- the guard read the agent-writable copy first;
- two weak tests;
- a repeated note.

## 3. What was tested

| Check | Result |
|---|---|
| Full test command before each commit (7 runs) | All passed. Final count: 2,393 tests, 2,390 pass, 0 fail, 3 skipped (the same 3 throughout). |
| New tests added | About 110, among them `run-fewer-runners`, `plan-confirm-hook`, `tests-stage`, `plan-readers`, `review-paths`, `gotchas-file` and the rule 9 and records cases. Each new test of a changed behaviour was checked to fail on the old code, except a few the agents named (written after the code, then checked by breaking the code once). |
| Experts checks | 10 runs, about 4.3M tokens: 3 for the cleanup commit, 2 for 5.4.0, 2 for 5.4.1, 3 for 5.5.0. In all, 4 blocking findings were fixed and none was dismissed. |
| Harness counts | A green card went from 6 command-only agents to 2. After the cards: 13 to 6. Golden scenario: 33 and 29 to 12 and 10. |
| Real run (Run 1e, on 5.4.0) | Targets met: 2 command-only agents per green card, 16 in all, the same note kinds as Run 1, no skipped stop. The move into `.claude/worktrees/` was approved automatically, so Run 1's fault 3 is fixed. The main checkout was unchanged. One finished notice was sent. It found 6 faults, all fixed in 5.4.1. |

## 4. Against the plans

### Batch 1 goals ([batch1-plan.md](batch1-plan.md))
| Goal | Status |
|---|---|
| B1: at most 2 command-only agents per green card | **Met** (Run 1e: 2) |
| B2: half the command-only agents after the cards | **Met** (harness: 13 to 6) |
| B3: no rule change, every note reaches the report | **Met** (golden test; Run 1e had the same note kinds) |
| B4: full tests pass | **Met** |
| B5: a real run shows the counts | **Met** (Run 1e) |

### Batch 2 goals ([batch2-plan.md](batch2-plan.md))
| Goal | Status |
|---|---|
| C1: a run like Run 1e at most 550k tokens | **Not measured** (no real run yet) |
| C2: each pack within budget, or the report names the entry | **Partly shown.** Rebuilding Run 1e's packs: v1 and v2 fell from about 50k to about 3k; cards 1 and 2 to about 43k before the big-file cut, which has a test but no real measurement. |
| C3: the experts' cases built by their card | **Code and tests done; not seen in a real run** |
| C4: no hand repair at plan and tests | **Code and tests done; not seen in a real run** |
| C5: no rule change, full tests pass, one real run | **Tests pass; the real run is still to do** |

### The design map's candidates ([README.md](README.md), section 7)
| Batch | Done | Not done |
|---|---|---|
| 1, fewer command-only agents | All 11 | – |
| 2, smaller contexts | R12/A2, R11 (most roles), T1, T8, T11, H6 | T3 (`record` prints the list), T17 (paste the expert's reference); R11 for the by-hand build and the fix agents |
| 3, planning and tests | P1, P2, P3, P4, P5, P6, part of P14 | P8 (skip the experts check after a review), P12 (harvest reader as code), P11 (your decision: keep the session model) |
| 4, main-session bookkeeping | – | P7, T2, P9, P10, T15, T16 |
| 5, one home per check | – | H1 (a rule change), H7, A14, R13, the shared rule 11 loop, A13, H3–H5 |
| 6, structure | – | A10 (split `autopilot.js`), R14, A11, A12, H9, H10, P13 |
| 7, texts | T6, T7, T9, T12, T13, H8 | T10 (the Cursor rule), T18, H11 |

### The faults of the design map
| Fault | Status |
|---|---|
| F1: experts' cases never built | Fixed in 5.5.0; not yet seen in a real run |
| F2: merge lacks the needs form | Fixed in 5.5.0 |
| F3: wrong Gotchas file | Fixed in 5.5.0 |
| F4: full-run coverage has four definitions (rule 33 at a hand commit) | **Open** (H1 needs your rule decision) |
| F5: a damaged `saved.json` is written over | **Open** (A11 not done) |
| F6: `drop-card` half-done on a damaged record | **Open** |
| F7: the Cursor rule ships this repo's orders | **Open** (T10) |
| F8: a silent pass on Cursor | **Open** (Cursor not registered) |
| F9: `totals.tokens` misses the review | **Open** (the report is still right) |
| F10: verify card paths | Fixed in 5.5.0 |
| F11: the review read the wrong project | Fixed in 5.5.0. **But your installed plugin (5.2.1), which checks this repo's commits, still has it.** Every check here needed absolute paths passed by hand. |

### The plan's goals ([PLAN-lighter-flow.md](../../PLAN-lighter-flow.md))
| Goal | Status |
|---|---|
| G1: one home per check | Better: rule 33 is inside the table and the G1 test covers rules 1–33. Still several homes for full-run coverage (F4), the gate's levels (H7) and the rule 11 loop. |
| G2: each rule has a test | Met, rules 1–33. The review notes that rule 33's title is matched by a table-layout test, not a behaviour test in a holds file. |
| G3: no text describes a removed stop | Met for the scanned texts; the scan now covers the experts' references, `docs/*.md`, the manifests and the current CHANGELOG. Older CHANGELOG sections are history and are not scanned. |
| G4: the full tests pass | Met |
| G5: a real run passes "Verification" | Partly. Run 1e covered items a–e. **Not yet run:** f (a forced held decision with its desktop notice), g (a restart that saves to a side branch), h (a run command from the main checkout). Also open: whether you saw the desktop notice. |

### The finish point you agreed (2026-11-28)
- **"No known fault can lose work, skip a required stop or call an unsafe result ready":**
  - The agent edit of the old-failures record is now restored. The guard can still be defeated by an agent that sets out to do it (it can edit `active.json` or `.git`). The experts rated that a hardening gap, not a finding.
  - F4 (rule 33 at a hand commit) is open.
  - Fault J (`2.5 kg 19.-` read as 2519 and called ready in Runs 1–1d) has not been checked again.
- **"Tests pass; the last review has no high-confidence, high-severity finding":** met for 5.5.0.

## 5. What was missed, and why

1. **My cost estimates were too low, three to seven times for the experts checks.** The narrowing of a check is refused when more than 40% of the files changed, which was true of every batch. The plugin's own plan named 8 experts until you cut it to 4. Batch 2's checks still ran 5 or 6 experts, because the recheck adds genai and devops whenever prompts or docs change.
2. **552k tokens were wasted on a wrong-project review** (fault F11). Agents start in this session's first folder, the scrapper-tool copy, and the review gave them relative paths. It's fixed in 5.5.0, but not in the installed 5.2.1 that checks this repo.
3. **The run phase fell 12%, not the estimated 22–28%:**
   - writers and review cost more in Run 1e: the packs were 50k, and the review fixed missing expert cases again;
   - `uw-runner` saved only about 1k per step;
   - steps that commit must stay on Sonnet.

   Batch 2 addresses the first two causes; that is unmeasured.
4. **Whole-feature cost did not fall,** because the plan and tests stages ran on Opus in Run 1e (P11, which you chose to keep). C1 counts the run phase only, so a whole-feature target would need P11 or a Sonnet session.
5. **Code size grew by about 1,000 lines.** The work aimed at tokens, not size, and each new protection adds code. Size cuts are in batches 5 and 6, and in the rule-changing cuts (A15, A16), which are not recommended.
6. **Two expert decisions became my choices without a test of their effect:**
   - the 4.8.0 frozen expert files were re-recorded, because a test ties them to the live files, so their "4.8.0" label is now misleading;
   - the by-hand build keeps one brief for all writers, because two tests pin it.
7. **Not yet seen live:** the plan-dialog hook (built from a transcript, not a recorded hook event), the folder question at plan time, the review marker in a real run, and all of batch 2.
8. **The suite filled /tmp** (10,836 leftover folders) and failed one agent's runs. You approved deleting them, and the tests now clean up.

## 6. What is left

**Next, to finish batch 2:**
1. **A real run on 5.5.0**, the Run 1 request in a fresh copy, with targets C1–C4. It also checks the plan-dialog hook, the folder question and the review marker live.

**Open faults, by weight:**
2. F4: one definition of "a full run covers this tree" (H1). This is a rule change for rules 28 and 33, so it needs your decision.
3. Fault J: check whether the review now catches `2.5 kg 19.-`, without changing the request (watch only).
4. F5 and F6: safe writes of the run records (A11).
5. The open medium items:
   - a restore note of a second card is merged into the first;
   - rule 33 has no behaviour test in a holds file;
   - the guard can be defeated by an agent that sets out to do it (accepted risk, or a stronger design);
   - the store in the git dir is keyed only by feature, and is never cleaned.
6. Update the installed plugin from 5.2.1, so this repo's own commits get the F11 fix. That's a release or merge decision for you.

**Plan's verification items not yet run:** G5 f, g and h, and whether you saw the desktop notice.

**Later batches (from the design map):**
- **4:** less bookkeeping in the main session, about 30 fewer turns per feature by hand.
- **5:** one home per check (G1).
- **6:** structure, such as splitting `autopilot.js`. No token saving.
- **Text left:** the Cursor rule (T10, F7), T18, H11; P8 (skip the experts check right after a review, 82–98k each time); P12.
- **Older items:** Run 3 (Telegram), the-ceo schedule branch, PLAN-lighter-flow still not marked done, and a merge or release.

## 7. Your decisions on the open items (2026-12-01)

1. **F4, full-run coverage:** one piece of code decides it. A full run counts only when it covers the change and the existing tests (no regressions), with the plan's own test and check commands. An explicit instruction from you can override it by hand.
2. **F5 and F6:** fix both now with one safe writer for run records (A11). It stops on a damaged file, and `drop-card` checks everything before it changes the plan.
3. **The records guard:** accept the risk, and write it down as a known limit.
4. **Medium items:** fix (a), each card keeps its own restore note. (b), the store key and cleanup, and (c), a rule 33 behaviour test, stay open.
5. **Installed plugin:** install 5.5.0 now, so this repo's own checks get the F11 fix.
6. **Verification f, g, h:** automated tests only, with no live check.
7. **Fault J:** dropped. It is the test project's bug, and a test run judges only the plugin.
   The real run on the new version comes after these fixes, so one run measures everything.
8. **After that run:** R15 (no verify card that only runs the full suite and checks) and P8 (skip the experts check right after a review of the same changes). Batches 4 and 5 are not chosen.
