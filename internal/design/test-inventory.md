# Test inventory: what the suite checks, what it costs, what it missed

Branch `uw/fix/verify-passes-first` (5.6.0), read-only. One full run on 2026-12-01 from the repo root with a JSON
reporter: **2,414 tests in 122 files, 2,411 pass, 0 fail, 3 skipped, 0 todo.** Wall time 266 s (the machine was busy;
195 s is normal). Summed test time is 2,441 s on 12 cores. The run left no temp folders behind (`/tmp` checked before and after).

## 1. Totals

### By kind (primary kind of each file)

| Kind | Files | Tests | Test time (s) | Share of time |
|---|---|---|---|---|
| (d) whole run with fake model roles (`lib/run-harness.js`, phase scripts with a fake agent) | 30 | 740 | 1,924 | **79%** |
| (c) real command (CLI, hook, git) on a temp repo | 37 | 740 | 465 | 19% |
| (b) pure unit of a function | 32 | 648 | 33 | 1.4% |
| (a) text pinning (.md/.mdc/docs, mirrors) | 16 | 227 | 9 | 0.4% |
| (f) frozen fixtures or golden files | 5 | 31 | 9 | 0.4% |
| (e) host contract (a real recorded payload or behaviour) | 2 | 28 | 2 | 0.1% |

Most files mix kinds, so the count **by test** differs. A per-test pass (static signals plus duration) gives:
about 440 tests that assert an English phrase of 4+ words (699 asserts), about 860 (b), 680 (c), 390 (d), 40 (f) and
**about 10 (e)**. Only **2 tests read a real recorded host payload**: `hooks/lib/adapters.test.js:95` (PreToolUse.16.json) and
`evals/experts/plan-confirm-hook.test.js:99` (subagent-git-commit.json). The ExitPlanMode payload that
`plan-confirm-hook.test.js` is built on is "shape from a real run, not a hook recording" (`fixtures/claude-code/plan-mode/README.md`).
Seven of the eight root recordings in `fixtures/claude-code/` (PreToolUse.15/.18, PostToolUse.15/.16/.18, Stop.1,
UserPromptSubmit.1) are read by no test at all, and neither are six of the seven `workflow/` recordings.

### Where the time goes
- The 30 (d) files use 83% of the summed test time. The 120 tests over 5 s take half of all test time.
- **Wall time is limited by one file:** `holds-finish.test.js` runs its 17 tests one after another for 240 s, and
  `holds-loop.test.js` takes 192 s. Removing tests elsewhere saves CPU, not wall time, unless these two get faster or are split.
- Slowest tests: `holds-loop.test.js:388` 41 s, `plan-checks.test.js:102` 40 s, `holds-finish.test.js:377` 40 s, `:299` 33 s,
  `:438` 26 s, `:177` 26 s, `run-folder.test.js:317` 23 s, `holds-hand.test.js:164` 22 s, `holds-decisions.test.js:364` 21 s.

## 2. Every file

Path prefixes: `H/` = `.cursor-plugin/ultimate-workflow/hooks/`, `E/` = `evals/experts/`, `S/` = `evals/security-expert/`.
Time = the file's tests added up (they run one after another inside a file). Mix = per-test kinds from the heuristic
(a = phrase or prompt pin, a·src = pins the JS source text, d = >1.5 s in a harness file, c = >150 ms).

| File | Tests | Time s | Kind | Mix |
|---|---|---|---|---|
| H/baseline.test.js | 36 | 19.7 | c | c28,b7,a1 |
| H/lib/adapters.test.js | 20 | 0.0 | e | b19,e1 |
| H/lib/commit-target.test.js | 23 | 14.3 | c | c23 |
| H/lib/dispatch.test.js | 36 | 0.7 | b | b30,a3,c2,e1 |
| H/lib/gates.test.js | 40 | 0.0 | b | b38,a1,e1 |
| H/lib/review-findings.test.js | 3 | 0.0 | b | b3 |
| H/lib/root.test.js | 9 | 0.8 | c | a4,b3,c2 |
| H/lib/selection.test.js | 16 | 0.0 | b | b13,a2,f1 |
| H/lib/state.test.js | 41 | 0.0 | b | b37,a4 |
| H/registration.test.js | 7 | 0.0 | b | b7 |
| H/status.test.js | 18 | 5.3 | c | c11,b5,a2 |
| H/verify.test.js | 14 | 9.6 | c | c13,b1 |
| evals/autopilot/e2e.test.js | 3 | 0.0 | f | b3 |
| evals/expectations.test.js | 7 | 0.0 | b | b7 |
| E/active-plan.test.js | 6 | 1.4 | c | a3,c2,b1 |
| E/agent-names.test.js | 4 | 0.1 | b | b2,a·src1,a1 |
| E/autopilot-fixes.test.js | 44 | 16.9 | b | c29,b13,a1,f1 |
| E/autopilot.test.js | 81 | 56.6 | c | c75,b3,a2,a·src1 |
| E/build-brief.test.js | 10 | 0.4 | a | a7,b2,c1 |
| E/card-experts.test.js | 20 | 3.2 | c | b10,c8,a2 |
| E/cards.test.js | 22 | 2.0 | c | a7,b7,c7,a·src1 |
| E/commit-contract.test.js | 58 | 87.4 | c | c46,f9,b2,a1 |
| E/concerns.test.js | 11 | 0.4 | a | b7,a2,a·src1,c1 |
| E/contract.test.js | 59 | 3.2 | b | a49,b8,c1,f1 |
| E/cookbook.test.js | 18 | 1.1 | b | b11,a4,c3 |
| E/delta.test.js | 18 | 3.5 | c | c10,a5,b3 |
| E/docs.test.js | 26 | 0.1 | a | a14,b9,a·src2,f1 |
| E/eval/corpus.test.js | 12 | 0.1 | f | b9,f3 |
| E/eval/gen.test.js | 21 | 3.8 | b/f | b12,c6,f1,a1,a·src1 |
| E/eval/run.test.js | 19 | 0.2 | b | b17,a2 |
| E/eval/score.test.js | 20 | 0.0 | b | b20 |
| E/experts.test.js | 66 | 11.0 | c | b36,c24,a6 |
| E/feature.test.js | 8 | 0.0 | a | b4,a4 |
| E/finding-path.test.js | 7 | 1.2 | b | c4,b3 |
| E/frontmatter.test.js | 3 | 0.0 | f | f3 |
| E/full-at-end.test.js | 83 | 7.5 | d | b40,a35,c8 |
| E/gotchas-file.test.js | 3 | 4.6 | d | c1,a1,d1 |
| E/guidance.test.js | 3 | 0.0 | a | a3 |
| E/harness.test.js | 14 | 13.9 | c | c11,d3 |
| E/harvest.test.js | 26 | 7.6 | a | c17,a5,b3,f1 |
| E/holds-core.test.js | 13 | 53.0 | d | d7,c3,a2,b1 |
| E/holds-coverage.test.js | 10 | 18.2 | d | b5,d4,c1 |
| E/holds-decisions.test.js | 39 | 137.7 | d | d24,c12,b2,a1 |
| E/holds-finish.test.js | 17 | 239.7 | d | d17 |
| E/holds-hand-e2e.test.js | 3 | 7.4 | c | d3 |
| E/holds-hand.test.js | 16 | 101.4 | c | d11,c3,a2 |
| E/holds-loop.test.js | 26 | 192.3 | d | d19,c4,b2,a1 |
| E/holds-plan.test.js | 29 | 61.7 | d | c13,d10,a5,b1 |
| E/holds-review-fixes.test.js | 18 | 85.1 | d | d11,c4,b3 |
| E/holds-run-e2e.test.js | 7 | 59.4 | d | d7 |
| E/holds-start.test.js | 38 | 116.5 | d | d24,c14 |
| E/hook-events.test.js | 7 | 8.0 | f | c6,b1 |
| E/lanes.test.js | 23 | 0.1 | b | b18,a5 |
| E/ledger-fixed.test.js | 8 | 0.0 | b | b7,a1 |
| E/ledger.test.js | 8 | 0.4 | c | b5,a2,c1 |
| E/links.test.js | 24 | 2.8 | c | b10,c8,a6 |
| E/lint-profiles.test.js | 5 | 0.0 | a | b4,a1 |
| E/loop.test.js | 25 | 21.3 | d | c18,d5,b2 |
| E/measure-experts.test.js | 2 | 0.0 | b | b2 |
| E/measure.test.js | 6 | 0.4 | f | f3,b1,a1,c1 |
| E/memory-gate.test.js | 16 | 2.3 | c | c10,a3,b3 |
| E/memory-match.test.js | 17 | 0.0 | b | b15,a2 |
| E/memory.test.js | 41 | 2.2 | c | b28,c9,a4 |
| E/merge.test.js | 11 | 6.2 | c | c9,b1,a1 |
| E/needs-flow-e2e.test.js | 16 | 20.8 | d | c10,d5,b1 |
| E/needs-phases.test.js | 5 | 0.0 | a | a4,b1 |
| E/needs.test.js | 17 | 0.0 | b | b15,a2 |
| E/one-harvest.test.js | 8 | 3.4 | c | c5,a·src2,f1 |
| E/one-resume.test.js | 2 | 0.0 | b | b1,a1 |
| E/one-review.test.js | 12 | 0.3 | b | b7,a·src2,c1,f1,a1 |
| E/pack-budget.test.js | 18 | 4.5 | c | c12,b4,a2 |
| E/plan-cards.test.js | 12 | 0.1 | a | a7,b5 |
| E/plan-checks.test.js | 28 | 46.2 | d | c15,d11,b1,a1 |
| E/plan-confirm-hook.test.js | 8 | 1.6 | e | c4,b2,a1,e1 |
| E/plan-readers.test.js | 8 | 0.2 | a | a4,b3,c1 |
| E/plan-state.test.js | 23 | 10.7 | c | c11,a6,b6 |
| E/present.test.js | 21 | 2.9 | c | a12,c6,b3 |
| E/protocol.test.js | 7 | 0.1 | a | a4,a·src2,b1 |
| E/range-review.test.js | 5 | 2.9 | c | c5 |
| E/replay.test.js | 10 | 4.7 | d | c8,a2 |
| E/repos.test.js | 59 | 65.4 | c | c26,d21,b9,a3 |
| E/review-paths.test.js | 4 | 1.3 | c | c4 |
| E/rewash.test.js | 14 | 3.5 | c | a7,c4,b2,d1 |
| E/run-batch.test.js | 24 | 24.4 | d | c10,b7,d5,a·src1,a1 |
| E/run-environment.test.js | 7 | 4.5 | c | c7 |
| E/run-false-stops.test.js | 25 | 64.2 | d | d18,c7 |
| E/run-fewer-runners.test.js | 48 | 132.1 | d | d40,c6,f2 |
| E/run-folder.test.js | 30 | 65.8 | d | c17,d10,a3 |
| E/run-full-fix.test.js | 28 | 127.9 | d | d28 |
| E/run-harness.test.js | 8 | 21.5 | d | d6,c1,a1 |
| E/run-inputs.test.js | 6 | 0.3 | c | a3,b3 |
| E/run-no-lost-work.test.js | 28 | 98.4 | d | d23,c5 |
| E/run-notices.test.js | 18 | 54.2 | d | d10,b4,c3,a1 |
| E/run-phase.test.js | 69 | 0.8 | d | b36,a31,c1,f1 |
| E/run-real-faults.test.js | 4 | 1.3 | c | c3,b1 |
| E/run-records.test.js | 13 | 0.4 | c | b11,a1,c1 |
| E/run-resume.test.js | 33 | 115.8 | d | d24,c9 |
| E/run-review-findings.test.js | 23 | 69.7 | d | d18,b2,c2,a1 |
| E/run-review-wiring.test.js | 9 | 32.5 | d | d9 |
| E/run-rules.test.js | 8 | 0.4 | b | b5,a3 |
| E/run-setup-checks.test.js | 14 | 28.2 | d | d7,c5,a2 |
| E/run-targeted-repo.test.js | 9 | 19.5 | d | c5,d4 |
| E/run-wiring.test.js | 4 | 3.9 | c | c3,d1 |
| E/selection.test.js | 4 | 0.0 | a | a2,b2 |
| E/shared-blocks.test.js | 10 | 1.3 | b | b6,c3,a1 |
| E/skills-injection.test.js | 78 | 0.4 | b | b58,a20 |
| E/stage-script.test.js | 9 | 1.1 | c | a4,c3,b2 |
| E/staging.test.js | 13 | 3.1 | c | c11,b2 |
| E/tests-cards.test.js | 27 | 2.4 | b | b15,a7,c5 |
| E/tests-stage.test.js | 12 | 0.3 | d | a7,b4,c1 |
| E/tokens.test.js | 16 | 1.3 | c | b10,c4,a2 |
| E/verify-fresh.test.js | 12 | 3.2 | c | c8,a2,b2 |
| evals/lib/score.test.js | 18 | 0.0 | b | b10,a8 |
| S/agent.test.js | 7 | 0.0 | a | b4,a3 |
| S/checklist.test.js | 23 | 0.0 | a | b21,a2 |
| S/deps-audit.test.js | 29 | 0.3 | b | b28,a1 |
| S/prompts.test.js | 9 | 0.0 | b | b7,a2 |
| S/provenance.test.js | 10 | 0.0 | a | b5,a5 |
| S/review-fanout.test.js | 32 | 0.1 | b | b25,a7 |
| S/runs.test.js | 4 | 0.1 | b | b4 |
| S/score.test.js | 10 | 0.0 | b | f10 |
| mirrors.test.js | 62 | 0.3 | a | a38,b22,a·src2 |

## 3. Waste candidates

Counts are estimates from greps and samples; the examples were read.

### 3.1 Duplicate assertions (about 60 tests)
- **Whole-run copies of per-rule tests.** `holds-run-e2e.test.js` (7 tests, 59 s) runs the needs N1-N6 as whole runs that
  repeat rule tests found elsewhere: `:404` rule 27 red full suite = `holds-finish.test.js:438`; `:444` rule 24 retry =
  `holds-finish.test.js:119`; `:314` rule 11 = `holds-loop.test.js:257-388`. `holds-finish.test.js:377` and `:438` ("final repairs
  follow rule 11", 66 s together) re-prove the rule 11 loop that `holds-loop.test.js` proves.
- **The full-run-at-end flow is tested in three places:** `full-at-end.test.js:143-196`, `run-phase.test.js` (the review and
  full-suite cases, about 69 tests with a stub agent) and `holds-finish.test.js`. All three use the same fake agent.
- **commitGate cases are tested at three layers with the same inputs:** `H/lib/gates.test.js:281` / `:287` (skip, "nothing to commit") and
  `H/lib/dispatch.test.js:295-296` (the same skips through dispatch), then `commit-contract.test.js` through the real hook.
- **mirrors.test.js checks the same thing several times:** phase counts at `:304`, `:357`, `:381`, `:403` and `:501`; the always-on index at `:64`, `:75` and `:115`.
- **The "1 card committed" happy path:** `assert.deepStrictEqual(done.result.counts, { committed: 1 })` appears 31 times.
  Each one is a whole harness run (2-8 s) whose only extra check is one small difference.

### 3.2 Text pins on prose, not a contract (about 180-220 tests)
About 440 tests (699 asserts) pin a phrase of 4+ words. Roughly half of them pin text that an agent or the user reads in a
.md file or a prompt. Code never reads that text. The other half pin messages that code prints (stop reasons, report lines).
Those are closer to a contract, but they also break whenever the wording changes.
- `mirrors.test.js:1097` pins "If the host refuses (this|the confirm) command" and "ask them to run it themself" in three commands.
- `mirrors.test.js:75` pins "no `package.json`", "no emojis in code" and `node --test` in **both** always-on files. This
  **forces fault F7**: the Cursor rule that ships to users has to carry this repo's own orders.
- `mirrors.test.js:216`, `:226`, `:349`, `:1105` (the count "nine experts" plus a sentence of SKILL.md).
- `holds-decisions.test.js:803` (rule 21) pins three sentences of the declaring prompts and drives `build.js` with a fake agent to read them.
  Same at `:826` (the schema descriptions).
- `holds-plan.test.js:587` (rule 6) and `:598` (rule 32) "(guard)" tests pin phrases in shipped text.
- `guidance.test.js:23` (`/every \d+ minutes/` is not in build.md), `:28` ("separate command", `&&`), `concerns.test.js:159`,
  `lint-profiles.test.js:29`, `feature.test.js` (8), `docs.test.js` (26: README, site and vetting-guide wording, `:87` "ten properties", `:104` "twelve checks").
- The prompt-pin family: `tests-cards.test.js:39`, `run-setup-checks.test.js:459`, `run-phase.test.js:416`, `full-at-end.test.js:125/137/347/469/673`
  check that a prompt *asks* for something. The header of `needs-phases.test.js` admits it: "A code test cannot check how a model reads a rule."
- **Keep the text pins that tie a text to code:** links and paths that exist (`mirrors.test.js:115`, `:357`, `:773`), the
  manifests and the release zip (`:631-692`), the holds table that matches `lib/holds.js` (`holds-core.test.js:241`), and the merge
  prompt that names the rules `testsCheck` enforces (`tests-stage.test.js:127`, the F2 fix).

### 3.3 Re-asserting a constant (about 25 tests)
- `mirrors.test.js:239` (the version 5.6.0 in five files; the release checks this anyway), `:1105` (`agents.length === 9`).
- The export or key lists that every refactor edits: `needs-phases.test.js:154` (`Object.keys(needsLib)`),
  `shared-blocks.test.js:41` (section names), `eval/score.test.js:235` (threshold keys), `stage-script.test.js` (printed keys, edited in bdba166),
  `concerns.test.js` (`required: ['findings','lensVerdict','diffMarker']` as a regex on the source).
- `mirrors.test.js:965` (a list of removed names that must not appear) and `holds-plan.test.js:554` ("lib/claims.js is gone").
- Hashes pinned twice on purpose (`eval/corpus.test.js`, `eval/gen.test.js`). Cheap, but each one is a constant.
- **About 40 tests read JS source as text** (`run-full-fix.test.js` 13 reads, `run-resume.test.js` 12, `autopilot.test.js` 10,
  `holds-start.test.js` 8, `one-review.test.js` 5). Example: `one-review.test.js:122` pinned `diffFile: '.ultimate-workflow/review.diff'` in `run.js` (see F11).

### 3.4 Very slow tests that add little (about 15 tests; about 300 s of CPU)
- `holds-loop.test.js:388` (41 s): two whole runs with 13 attempts each. The same test then proves the rule with the pure
  `rounds()` over 30 lists (`:405-408`). Keep the pure part and one run with 4-5 attempts.
- `plan-checks.test.js:102` (40 s): each "accepted" plan is built to completion with 2 cards. Checking that run start accepts it would be enough.
- `run-full-fix.test.js:283` (15 s): **path equality** ("two relative paths match only when they are equal") is proved by three whole runs.
  This belongs in a unit test of the matcher.
- `holds-finish.test.js:299` (33 s): one run, then four more whole runs, one for each bad review answer (`CHECKS`). `:333` (21 s) does the same.
- `holds-decisions.test.js:364` (21 s): manifest formats through the `decisions` command. The parser could be unit-tested, with one command case kept.
- `run-folder.test.js:317` (23 s) and `:283` loop over every run command. One table-driven call per command would do.

### 3.5 Only oracle is "does not throw" or "exit 0" (about 10 tests)
- `H/registration.test.js:26` (hooks.json parses: every other test there reads it anyway), `H/status.test.js:127`.
- `stage-script.test.js:40` compiles each phase script. Keep it: the scripts cannot be `require`d, so this is their syntax check.
- Exit 0 only, with no check of the effect: `links.test.js:117`, `:130`, `memory.test.js:324`, `H/baseline.test.js:176`, `:182`,
  `tests-cards.test.js:225`, `:352`. Most are the positive half of a pair, so they are fine but thin.

### 3.6 Skipped or todo (3 tests)
- `H/lib/adapters.test.js:115`, `:149` and `:157` are skipped: "no recorded cursor payloads". They are skipped on every run, because no Cursor
  recording exists. Either record Cursor or delete them; they are the only Cursor host contract (F8).

### Estimate
About **280 tests are removable** (prose pins about 180, duplicates about 60, constants about 25, weak about 10, skips 3), and
**about 15 slow tests should be rewritten smaller**. That saves about 350 s of the 2,441 s CPU (about 14%). Wall time drops by
about 30-60 s only if `holds-finish.test.js` and `holds-loop.test.js` shrink or are split, because they set the critical path.

## 4. Real value: could a test have caught the real-run faults?

The pattern: the harness models git and the commands for real, but it models **neither the host nor the model**.
Fake agents run in the test's own folder and may write any file. They always answer in the expected shape, inputs are toy-sized,
and the permission prompts and the plan-mode limit do not exist there. Five faults were not only missed: **a test held the faulty
behaviour in place** (F1, F3, F7, F11 and the plan-confirm fault).

| Fault | Source | Caught by a test? Why not |
|---|---|---|
| F1 experts' cases never built | code/spec | No. The pre-5.5 fixture in `tests-cards.test.js:134-143` wrote expert cases under one global `#### Expert cases` heading, the faulty shape, and no test followed a case into a card's pack or build. A pure test could have caught it. Now `tests-stage.test.js:92`. |
| F2 merge prompt lacks the needs form | model | No. The fake merge always returned a valid section, so `tests-check` never failed in a test. A cross-check (the prompt names every rule the checker enforces) would have caught it. Now `tests-stage.test.js:127/135`. |
| F3 Gotchas read from CLAUDE.md | code/layout | No. `harvest.test.js:103`, `:194-220` put the Gotchas in CLAUDE.md, the code's own assumption. No fixture used the bootstrapped `@AGENTS.md` stub. Now `gotchas-file.test.js`. |
| F4 four definitions of full-run coverage | code | No. Each place had its own tests, and the record fixtures had no `command` (7fff9ba had to add `command: 'npm test'` to `gates.test.js` and `full-at-end.test.js`). A test that gives the same records to all four would have caught it. Now `holds-coverage.test.js:107`. |
| F5 damaged `saved.json` written over / F6 half-done `drop-card` | code | No damaged-file cases existed. Catchable by fault injection. Now `holds-start.test.js:1046`, `:1059`. |
| F7 Cursor rule ships this repo's orders | text | **Forced by `mirrors.test.js:75`**, which requires both always-on files to carry this repo's constraints. Still open. |
| F8 silent pass on Cursor | host | No. The Cursor contract tests are skipped (`adapters.test.js:115/149/157`) because nothing was recorded. Cannot be caught without a recording. |
| F9 `totals.tokens` misses the review | code | No test compared the total with the sum of its parts. Easy to catch with a unit test. Open. |
| F10 verify-card paths: prompt vs `cards.js` | text vs code | No. The prompt text and the checker were tested apart. Feeding the prompt's own example to the checker catches it. Now `tests-stage.test.js:214/220`. |
| F11 relative paths; agents start in another folder | host | **No, and the bug was pinned:** `one-review.test.js:44` and `:122` (pre-5.5: `diffFile: '.ultimate-workflow/review.diff'` in run.js) and `stage-script.test.js:79` (`embedded.diffFile === '.ultimate-workflow/review.diff'`). Harness agents run in the test's folder, so a relative path always resolved. Now `review-paths.test.js:80` models an agent that starts in another checkout: the first host-behaviour model in the suite. |
| 2026-12-01 plan confirm: `confirm-target.json` cannot be written in plan mode | host | **No, and the setup does the impossible write:** `plan-confirm-hook.test.js:24-31` writes `TARGET` with `world.main.write` before the dialog event. No test models "plan mode allows only the plan file". The payload comes from a transcript, not a recording. |
| Auto mode refuses `present --confirm` | host | No test can model the classifier. The only "test" is the prose pin `mirrors.test.js:1097`, which checks that a fallback sentence exists, not that the flow works without the command. |
| Permission prompts (Run 1 fault 3: the worktree move asked for approval) | host | No model of host permissions in the harness. Seen only in the real run. |
| An agent edited `baseline.json` (Run 1e) | model | No, until a fake agent was made adversarial: `holds-start.test.js:614`, `:632`. Good pattern: more fakes should misbehave on purpose. |
| Packs over budget (50k in Run 1e) | model/data | No. `pack-budget.test.js` uses toy documents, and nothing measures a pack built from real project files. C2 is still "partly shown". |
| Experts' cases not built (status-review 5.3) | model | Same as F1. The harness fake implementer builds exactly what the card lists. |
| Status-review 5.1, 5.3-5.5: cost estimates, a 12% instead of 22-28% saving, Opus cost, code size | measurement | Not test matters. The harness counts agents, not tokens. A real run is the only oracle. |
| Status-review 5.6: frozen 4.8.0 files re-recorded | test design | A test ties the "frozen" files to the live ones (`frontmatter.test.js`, `commit-contract.test.js`, f9), so they must be re-recorded whenever the live files change. That defeats the point of freezing them. |
| Status-review 5.8: suite filled /tmp (10,836 folders) | hygiene | Fixed (`lib/tmp-dirs.js`); this run left none. No test guards it; a check at the end of the suite could. |

**Conclusion.** There are 16 distinct faults in this table (measurement and hygiene rows left out). A test could have caught 8
of them (F1-F6, F9, F10) with ordinary means: cross-checks, fault injection, a fixture with the real project layout. None of
these needed a whole-run harness. Deleting a pin would have caught F7. The other 7 come from host or model behaviour that
the suite does not model at all. Two cheap models would cover several of them:
(1) a **host simulator** in `run-harness.js`: agents start in a set folder, plan mode refuses every write except the plan
file, and some commands are refused as in auto mode; (2) **adversarial fake roles**: an agent that edits records, ignores a
prompt rule, or returns a 50k pack.

## 5. Tests that must stay (they guard the rules in memory/holds.md)

| # | Test | Guards |
|---|---|---|
| 1 | `holds-start.test.js:302` an unsafe save stops and deletes nothing | rule 7, "never loses work" |
| 2 | `holds-start.test.js:263` a folder not proven to be the run's own stops and changes nothing | rule 7 |
| 3 | `holds-start.test.js:1046` a damaged record of saved work stops and is not written over | rule 7 / F5 |
| 4 | `holds-start.test.js:827` a restart never records a failure that the run made | rule 9 |
| 5 | `holds-start.test.js:614` an agent edit of baseline.json is restored and reported | rule 9, records guard |
| 6 | `holds-loop.test.js:286` a list seen before, back after the analysis, stops the card | rule 11 |
| 7 | `holds-loop.test.js:325` untrusted names never count as progress; stop after 5 | rule 11 |
| 8 | `holds-loop.test.js:715` two cards in a row with the same list stop the run | rule 22 |
| 9 | `holds-finish.test.js:733` red tests or uncommitted repairs are never shown as ready | rule 27 |
| 10 | `holds-finish.test.js:563` an undeclared sensitive change of a final repair is not committed | rules 17, 27 |
| 11 | `holds-finish.test.js:119` an old test result at card commit: retry once | rule 24 |
| 12 | `holds-decisions.test.js:446`, `:527`, `:633` migration edit, sensitive file, new host stop | rules 16, 17, 19 |
| 13 | `holds-plan.test.js:638` a changed plan with no usable confirmation asks again | rule 8 |
| 14 | `holds-plan.test.js:519` code never confirms the tests of an unconfirmed larger plan | rules 1, 4 |
| 15 | `holds-coverage.test.js:107`, `:166` one coverage answer; a run never counts an override | rules 28, 33 |
| 16 | `holds-hand.test.js:281` only a high-confidence, high-severity finding blocks | rule 30 |
| 17 | `run-no-lost-work.test.js:279` a record from an earlier run deletes nothing | rule 7 |
| 18 | `run-resume.test.js:515` a missing or forged park record never moves a resume to another branch | rule 7 |
| 19 | `run-full-fix.test.js:539` never "passed" while the pass depends on uncommitted fix edits | rule 27 |
| 20 | `review-paths.test.js:80` an agent in another checkout reviews the right diff | rule 29 / F11 (host model) |

Also keep: `holds-core.test.js:241` (the holds table equals `lib/holds.js`, the G1 anchor), `commit-contract.test.js:207`
(a failed full run is never shown as passed), `stage-script.test.js:40` (syntax check of the phase scripts), and the mirrors
packaging checks `mirrors.test.js:631-773`.

## 6. Git history since 2026-11-15

`git log --since=2026-11-15`: 28 commits and 236 changes to a test file. **98 of the 236 (42%) edit existing tests and add
none.** About 350 removed lines were text or regex asserts (155 of them in 5ffdc1d, "fewer stops").

| Commit | Kind | Test files | Edit only | What changed in the tests |
|---|---|---|---|---|
| 869f1de fix faults of the real unattended run | **bug fix** | 26 | 4 | Mostly new regression tests (+6,710 lines). Real catch value. |
| 3b1b505 5.4.1 fixes from Run 1e | **bug fix** | 7 | 1 | New tests: records guard, rule 9 lines, plan-dialog hook. |
| 7fff9ba 5.5.1 coverage + safe records | bug fix | 8 | 5 | The 5 edits only add `command: 'npm test'` to record fixtures (`gates.test.js`, `full-at-end.test.js`, `dispatch.test.js`, `loop.test.js`, `autopilot.test.js`): the fixtures were under-specified. |
| da59659 5.4.0 batch 1 (no behaviour change) | refactor | 25 | 18 | **Churn.** Step labels and command names: `/ card-commit /` became `/ card-(commit|close) /` and `tree-after` became `full-suite:loop-N` (`holds-finish`, `run-notices`, `run-review-wiring`, `run-review-findings`, `holds-loop`, `run-full-fix`). 59 asserts were rewritten. |
| bdba166 5.5.0 batch 2 | mixed | 40 | 24 | **Mostly churn.** `guidance.test.js:20` flipped from `match(/G3/)` to `doesNotMatch(/G3/)`, `concerns.test.js` gained `'diffMarker'` in a source regex, `needs-phases.test.js:154` got a new export list, and `stage-script.test.js` got new key lists. The F11 fix rewrote the tests that had pinned relative paths (`one-review.test.js:44/122`, `stage-script.test.js:79`). |
| e4f3a59 5.3.0 cleanup | refactor | 19 | 14 | Churn: names and paths (`holds-core`, `holds-loop`, `shared-blocks`, `repos`). |
| 5ffdc1d 5.3.0 fewer stops | rule change | 47 | 14 | Expected: the rules changed. 155 text asserts were removed, many of them prose pins of the old stops. |
| 600abe1 5.6.0 (R15, P8) | rule change | 6 | 2 | `holds-hand-e2e`, `needs-phases`: wording and lists. |
| fba93c3, d6284db (cards 4 and 3) | feature | 10, 2 | 5, 0 | 53 and 14 removed text asserts: prompts rewritten. |

**Churn signal.** The edit-only files that come back again and again are the (d) files that match **step labels, command
strings and prompt text** (`holds-finish`, `holds-loop`, `run-notices`, `run-review-*`, `full-at-end`, `needs-phases`, `stage-script`).
Each refactor of the run script edits 15-25 test files without changing any behaviour. The bug-fix commits mostly *added* tests,
and only for faults a real run had already found. No commit in this period shows a test failing first on a new bug before a real run.

## 7. Suggested cleanup, in order

1. **Delete or merge the prose pins (about 180).** Keep one structural check per text (each command names its script, its links
   exist, the holds table equals `lib/holds.js`). Remove `mirrors.test.js:75` first: it forces F7.
2. **Delete the duplicates (about 60):** `holds-run-e2e.test.js` (keep N3 restart and N5 host as the only whole-run smoke
   tests), `holds-finish.test.js:377/438`, the commitGate copies in `dispatch.test.js`, and the repeated phase-count tests in mirrors.
3. **Shrink the 15 slow tests** (section 3.4). Move matchers and parsers into unit tests. Split `holds-finish.test.js` and
   `holds-loop.test.js` into two files each, so the wall time follows.
4. **Stop matching step labels and command strings** in (d) tests. Ask the harness for outcomes (committed, stopped and why,
   report entries), so that refactors stop editing tests.
5. **Add what real runs showed is missing (about 15 tests):** a host simulator in `run-harness.js` (agent start folder,
   plan-mode write limit, refused commands, permission prompt), adversarial fake roles, real recordings for ExitPlanMode
   and Cursor, and one pack built from real project files. Then wire the 13 unused recordings in `fixtures/claude-code/` into tests.
