# Design map: where the plugin can be simpler and cheaper

Date: 2026-11-30. Code state: branch `uw/fix/verify-passes-first`, working tree with the uncommitted fix batch and cleanup.
Nothing in the plugin was changed to make this map.

## 1. How this map was made

Five read-only agents each mapped one area: every file, every step in run order, what each step reads, writes, starts and enforces, and the work done twice. Their full maps are in this folder:

| File | Area |
|---|---|
| [01-run-flow.md](01-run-flow.md) | The unattended run: `phases/run.md`, `phases/run.js`, `lib/phase-shared.js`, `phases/build.js`, script assembly |
| [02-run-commands.md](02-run-commands.md) | The run commands: `experts/autopilot.js` (31 commands) and its `lib/` modules |
| [03-plan-review.md](03-plan-review.md) | Plan, tests, review, experts check, harvest: `commands/*.md`, `phases/{plan,tests,review,harvest}.js`, `experts/experts.js` and its helpers |
| [04-hooks-gates.md](04-hooks-gates.md) | Hooks, the commit gate and `hooks/verify.js` |
| [05-texts-docs.md](05-texts-docs.md) | The text the models read (agents, skills, commands, memory), docs and mirrors |

The numbers come from the real test runs: Run 1 (parse-price-fr, 56 agents, 817,662 tokens), Run 1b (swiss-price, 63 agents, 946,825), Run 1c (review-only resume, 13 agents, 277,739), Run 1d, and Run 2 (by hand). Token counts per agent are from `workflowProgress` in each `run.result.json`. Git and file counts in 02 and 04 are measured or read from the code, as each file says.

Each candidate below keeps the id that its area file gives (R, A, P, H, T), so you can look up the evidence.

## 2. The plugin in one page

| Part | Files | Lines (code) | What it is |
|---|---|---|---|
| Main-session texts | `commands/*.md`, `phases/run.md`, `skills/the-ultimate-workflow-guidelines/SKILL.md` | about 1,300 md | What the main session reads and follows. A Full run loads about 110k characters (about 27.5k tokens), and that text is resent on every later turn. |
| Workflow scripts | `phases/*.js` + `lib/phase-shared.js` | about 3,900 | Run inside the Workflow tool. They cannot import, so `experts.js` pastes the `@@section` blocks in and embeds all arguments (Run 1's staged script: 276 KB). |
| Command layer | `experts/autopilot.js` (3,679), `experts/experts.js` (2,560), `experts/cards.js`, `needs.js`, `ledger.js`, `usage.js`, `deps-audit.js` | about 8,000 | Every decision that code makes: start, loop, decisions, commit, park, report, plan checks, review records. |
| Hooks and tests | `hooks/gate.js`, `hooks/status.js`, `hooks/verify.js`, `hooks/lib/*` | about 2,900 | The commit gate (by hand), status lines, the test runner and its records. Only Claude Code registers hooks today. |
| Shared rules | `lib/*.js` (holds, manifests, risks, memory, save-work, run-folder …) | about 3,800 | Rule tables and detectors used by the layers above. |
| Agents | `agents/*.md` (14) | | Personas: explorer, critic, reviewer, implementer, harvester, 9 experts. |

## 3. The flow, step by step (Full tier on Claude Code)

The full step lists, with file:line for each step, are in 01, 02 and 03. This is the short form.

| # | Step | Who does it | Agents | Rules |
|---|---|---|---|---|
| 1 | Choose the tier, ask "do you want a plan?" | main session | – | 1, 32 |
| 2 | Plan workflow: readers (code, docs, memory), select experts, synthesise, plan experts, structure repair | Workflow `plan.js` | about 8–10 (128k in Run 1) | 2, 3, 6 |
| 3 | `present`, the user confirms the plan, `record`, ledger rows | main session, about 13 tool calls | – | 1, 8 |
| 4 | Tests workflow: draft, 4 critics, tests experts, merge | Workflow `tests.js` | about 8 (111k in Run 1) | 4, 5 |
| 5 | `tests-check`, hand repairs, `code-confirm`, ledger rows | main session, about 13 tool calls | – | 4 |
| 6 | `run-place`, `run-worktree`, EnterWorktree, `run-start` (setup, old failures, packs, staged script) | main session, plain node | – | 7, 8, 9, 14, 33 |
| 7 | Per card: notices, status, write tests, repair pass, test snapshot, rounds (attempt, loop-step, diagnose), decisions, commit, journal | Workflow `run.js` | 8–9 per card, 6 of them runners | 10–24 |
| 8 | Review: recheck, lenses, experts, refute, record, fix per file, fix-up experts | Workflow `run.js` | 14 in Run 1 | 12, 25, 30 |
| 9 | Full suite with `check_command`, repair loop on failure | Workflow `run.js` | 2+ | 25, 27, 33 |
| 10 | Final record, harvest, harvest branch, run state, finished notice | Workflow `run.js` | 5 | 26, 32 |
| 11 | `run-finish`: report, plan status, ledger | main session, plain node | – | 27 |
| By hand | Edit, `verify.js`, experts check (review command with experts only), commit through the G6/G7 gate | main session + hook | experts only (82–98k) | 28–31 |

**A "runner"** is an agent started only to run one or more node commands and copy their last JSON line back (`runSteps`, `phases/run.js:183-217`). The script cannot run a command itself, so every command step costs a whole agent.

## 4. Where the cost is

**One run (Run 1, 817,662 tokens, a 12-line fix in 3 cards):**

| Kind | Agents | Tokens | Share |
|---|---|---|---|
| Runners (run node, copy JSON) | 37 | 328,897 | 40% |
| Writers (tests, code, fixes, journal) | 10 | 244,033 | 30% |
| Review and fix-up experts | 8 | 219,322 | 27% |
| Harvest | 1 | 25,402 | 3% |

- A runner costs 8–12k tokens whatever it runs. The floor is the implementer persona and its six tools. 23 of the 37 ran on Sonnet, because their commands are not in `RERUN_SAFE` (`phases/run.js:167`).
- In Run 1b, 45 of 63 agents were runners (43%). Ten of them each wrote one `loop-note` line (92k).
- The context pack was about 42k against a 15k budget, because the whole CHANGELOG.md (159 KB) became "required" for every card (`lib/pack.js:26-28`). That also started three over-budget notice agents (25k).

**Planning and tests (Run 1: 128k + 111k):** the memory reader costs 14–26k even where `memory.md` does not exist. Expert selection is a separate agent (15–17k). The plan and tests agents inherit the session model. On an Opus session, plan plus tests cost 70–110k more than on Sonnet.

**The main session:** about 26–30 mostly mechanical tool calls for plan plus tests (list, skills, read, retyped arguments, ledger rows, present, record). In all four real tests runs the section failed `tests-check`, and the main session repaired it by hand.

**What is cheap:** git, plan reads and file reads. A run makes about 300 git processes and 80 plan reads in 1–3 seconds. A Bash hook costs about 35 ms. The hooks add 663 characters at session start and nothing per turn. These are not worth a refactor for cost; a few are worth one for G1 (one home).

## 5. What the maps found, by theme

### 5.1 One agent per command step (the biggest cost)
Adjacent command steps with no decision between them each get their own agent:
- the over-budget notice, then card status;
- loop-step (green), then decisions, then card-commit;
- fix-after, then the next fix-before;
- record, full run, full-record, prepare, record (5 runners in a row);
- harvest-branch, run-state, then the finished notice.

The notes of rules 10, 11 and 13 each get one agent, though nothing reads them before the report. Details are in 01 "Redundant work" 1–6 and 02 A1–A9.

### 5.2 Work that is done and then lost
- **The tests experts' cases never reach the builds (fault).** `tests.js:255` puts them under one global heading, and a card's pack reads only its own section (`autopilot.js:134`). In Run 1 the review then found exactly those two missing cases, and a fix-up card built them (P1).
- **Same check on the same tree twice:**
  - A verify card runs its tests twice on the same tree (R4).
  - After a review, the experts check reviews the whole diff again (82–98k), even when nothing changed (P8).
- **Agents that add nothing:**
  - The review recheck added nothing in all three runs (29–34k each).
  - The journal agent re-reads git to write 10 lines that the implementer already knew (34k, R5).
- **A reader with nothing to read:** the memory reader runs where there is no memory file (P5).

### 5.3 Contexts that are too big
- The pack includes whole cited documents (R12/A2).
- Every writer gets all briefs and skills, the test writer included, which gets code skills (about 9.7k tokens each, R11).
- `run.md` keeps its internal design in the main context (about 5.5k tokens on every later turn, T1).
- SKILL.md holds a second copy of the memory protocol (T8).
- The nine expert descriptions sit in the agent list of every session (about 1.3k tokens per turn, T11).
- A green `verify.js` run prints about 3.3k characters of runner warnings (H6).

### 5.4 One check, several homes (against G1)
- **"Does a passing full run cover this tree?"** is answered in six places with four definitions. The commit check G7 ignores `test_command` and `check_command`; `--if-stale` compares both. This may be a rule 33 gap, and it is not yet tested (H1).
- **Duplicated loops and helpers:**
  - The rule 11 loop is written twice (the card loop and `fixInLoop`), with a third partial copy for the full run.
  - `runSteps` and the standing-brief text are written twice, in `build.js` and `run.js` (R13).
  - `RERUN_SAFE` is a hand list in `run.js`, apart from the commands it describes.
- **Levels and lists outside `lib/holds.js`:**
  - The commit gate reads levels from its own flags, not from `lib/holds.js` (H7).
  - `LOG_RULES` and `FLAG_KINDS` live outside `lib/holds.js` (A14).
- **Two different patterns** for "cards the run added" (A13).

### 5.5 Files and functions that are too large
- `autopilot.js` (3,679 lines) can split into 14 modules by check, for example decisions 380, start 670, commit 280 (A10). This costs no tokens and gives each check one file.
- `buildLoop` is one function of 462 lines with 12 mutable variables. `reviewRange` is 278 lines.
- The top level of `run.js` after the cards is about 450 lines with 41 module-level flags (R14).
- `manifests.js` (1,066 lines) and `risks.js` hold no cut above about 30 lines that keeps the rules (A15, A16).

### 5.6 Text that contradicts code or rules
The full table has 21 items (05, "Contradictions and stale text"). The important ones:
- **Removed stops still described (against G3):**
  - "G3 waits for a running workflow" (`build.md:40`, `run.md:59`).
  - "a card added after confirmation needs a second confirmation" (`plan.md:52`, against rule 8).
  - "the gates let a diagram through" (`plan.md:51`).
  - "questions are the user's decisions" in three expert plan references (against rule 2).
  - "beside the repository" (`docs/gates.md:116`, CHANGELOG:57).
- **The G3 test misses some text.** It does not scan `experts/`, other `docs/` files or the CHANGELOG, and its patterns miss most of the items above.
- **Contradicted rules:**
  - The uw-implementer's "two attempts, then stop" contradicts rule 11.
  - Its "leave it failing" contradicts rules 12 and 13.
- **Out-of-date text:**
  - Rule 33 sits outside its table.
  - SKILL.md names 6 experts; 9 ship.
  - `tests.md:54` has a garbled sentence.

## 6. Faults found (not just simplifications)

| # | Fault | Where | Effect | Touches the finish point? |
|---|---|---|---|---|
| F1 | Tests experts' cases are never built | `tests.js:255`, `autopilot.js:134` | The review finds them as missing; extra fix-up round | No unsafe result, but costly and a review dependency |
| F2 | Merge prompt lacks the needs form | `tests.js:372` | Tests section fails `tests-check` every run; main session repairs by hand | No |
| F3 | Plan explorer and harvester read Gotchas from CLAUDE.md | `plan.js:173`, `harvest.js:103, 175` | In a bootstrapped project, CLAUDE.md is only `@AGENTS.md`: no Gotchas are found | No |
| F4 | Full-run coverage has four definitions | `gates.js`, `verify.js`, `status.js`, `autopilot.js` | G7 may count a full run made with another test or check command (rule 33) | **Check first:** could let a by-hand commit pass the test check wrongly. By hand it is only a warning (rule 28), so likely not "unsafe ready" |
| F5 | A damaged `saved.json` is silently written over | `autopilot.js:2798` | The record of saved side branches can be lost (the branches stay) | **Check:** rule 7 "never loses work" |
| F6 | `drop-card` throws after it already changed the plan when `dropped.json` is damaged | `autopilot.js:1700-1707` | Half-done drop | Low |
| F7 | The always-on Cursor rule ships this repo's own orders ("no package.json", its test command) | `rules/the-ultimate-workflow-guidelines.mdc:65-89`, forced by `mirrors.test.js:64-82` | Wrong orders in every Cursor user project | Cursor is outside the agreed tests |
| F8 | On Cursor a refused commit passes with no message | `dispatch.js:89`, `gate.js:283` | Silent pass, if Cursor hooks are ever registered | Not today (not registered) |
| F9 | `totals.tokens` misses the review agents | `run.js:131-135` | The report uses the Workflow total, so it is right today; the field misleads | No (this was an "unverified" item; now confirmed) |
| F11 | The review gives agents relative paths (`diffFile`, `deltaFile`, `plan`, `files`) | `experts.js prepare` and `script --phase review` | Agents start in the session's first folder. When that is another checkout, the experts review the wrong diff and report "nothing found". Seen 2026-11-30: 5 of 8 experts read the scrapper-tool copy, 552k tokens | **Yes:** a review that read the wrong code can pass a commit. Code should pass absolute paths and check that each lane read the right diff |
| F10 | A verify card is asked for paths that the plan prompt says it need not have | `plan.js:231, 466`, `cards.js:254` | Hand edits in 3 of 4 plan runs | No |

## 7. Refactor candidates, grouped into batches

The estimates are per run like Run 1, unless marked. None changes a rule unless marked **rule change**.

### Batch 1: fewer runner agents (≈ 180–230k per run, 22–24%)
| Ids | Change |
|---|---|
| R1 / A1 | Send the notes of one step in one command (`loop-note --notes-file`), or with the next runner step. Keep the wiring note on its own (control flow reads it). |
| R2 / A3 | `run-start` writes the pack and over-budget notices; no per-card notice agents. |
| A8 | Drop `card-status running`; `run-start` finds an interrupted card from its folder. |
| R3 / A4 | `card-close`: loop-step (green), decisions, card-commit in one command, the same branches in the script. |
| R8 / A5 | `fix-step`: loop-step, then fix-after and the next fix-before when the loop ends. |
| R7 / H2 / A7 | The full suite and `full-record` in one runner, not a Sonnet agent plus a runner; join `prepare` with `record`. |
| R9 | Join the other adjacent pairs (settle with prepare, record with the first fix-before). |
| R6 / A6 | Harvest branch, run state and the finished notice move into `run-finish` (plain node in the main session). |
| R4 | A verify card's tests run once, not twice. |
| R5 / A9 | No journal agent: the implementer returns 10 lines of lessons, or at least skip the last card's journal. |
| R10 / T4 | A small `uw-runner` agent (Bash only, short prompt) in place of uw-implementer for runners. Measure on one run first. |

### Batch 2: smaller contexts
| Ids | Change | Est. saving |
|---|---|---|
| R12 / A2 | A cited document is required in a pack only when the card names it; otherwise a pointer with its line range. | 25–40k per run |
| R11 | Briefs and skills by role: test skills to the test writer, code skills to the code writer. | 20–30k per run |
| T1 | Move the inner design out of `run.md` into a doc that the report links. | about 5.5k per main turn |
| T8, T11, T14 | One copy of the memory protocol; short expert descriptions; one shared phase-driver text. | 1–2k per main turn |
| H6 | A green verify run prints a short summary. | 7–15k per run |
| T3, T17 | `record` prints the list the main session must show; the expert's stage reference is pasted with the protocol. | 8–15k per review; 1 tool turn per expert |

### Batch 3: planning and tests
| Ids | Change | Est. saving |
|---|---|---|
| P1 (+P14) | Each tests expert case goes under its card (fixes F1). | One fix-up round, 50–150k |
| P2, P3 | Give the merge the needs form; run `testsCheck` inside the workflow and repair there (fixes F2). | 2–6 main turns |
| P4 | One rule for a verify card's paths (fixes F10). | 1–3 main turns |
| P5 | Start a reader only when its file exists. | 15–26k per plan |
| P6 | Fold expert selection into synthesis. | 15–17k per plan |
| P11 | Name Sonnet for the plan and tests agents, like the build. | 70–110k on an Opus session |
| P8 | Skip the experts check when the review already covers the same changes. | 82–98k when nothing changed |
| P12 | Harvest's "existing" reader becomes code. | 15–25k per harvest |

### Batch 4: less bookkeeping in the main session
| Ids | Change |
|---|---|
| P7 | One `script` command before each phase and one `finish` command after it (present, record, ledger, code-confirm), about 30 fewer main turns per Full feature by hand. |
| T2, P9 | `ledger add` reads agents, tokens, time and catches from the Workflow output; no hand catch rows. |
| P10, T15, T16 | Dependency audit inside `prepare`; no `value.md` after a Full run; experts.md gets its own short steps. |

### Batch 5: one home per check (G1)
| Ids | Change |
|---|---|
| H1 | One `fullRunCovers` used by all six places (fixes F4). **Rule change (28/33):** stricter. A full run counts only when it used the same test and check commands. |
| H7, A14 | The commit gate and the run's log kinds read their levels from `lib/holds.js`. |
| R13 | One `run-steps` section and one standing-brief builder for `build.js` and `run.js`. |
| (01) | One rule 11 loop for cards, fixes and the full run. `RERUN_SAFE` comes from a table beside the commands. |
| A13 | One pattern for "cards the run added". |
| H3, H4, H5 | Compute each diff once; a fast path in the hook for non-commit events (time only). |

### Batch 6: structure (no token saving)
| Ids | Change |
|---|---|
| A10 | Split `autopilot.js` into 14 modules by check. |
| R14 | Split `buildLoop` and the `run.js` top level into functions that return values. |
| A11, A12 | One safe writer for run records (fixes F5, F6); one temporary-index commit builder. |
| H9, H10, P13 | Remove dead hook code (80–120 lines with tests); one message builder; shared lane-guard and question sections. |

### Batch 7: text fixes (G3)
T9 (stale stops and a wider G3 scan), T6 (implementer text follows rules 11 and 13), T7 (one Gotchas file, fixes F3), T12 (rule 33 in its table, test 1–33), T13 (nine experts), T10 (split the Cursor rule, fixes F7), T18, H8, H11 (fixes F8).

### Rule-changing cuts (each needs your decision)
| Id | Change | Saves | Advice |
|---|---|---|---|
| H1 | Stricter full-run coverage (rules 28, 33) | Removes a disagreement | Recommend yes: it closes F4 |
| R15 | No verify card that only says "run the full suite and checks" when the plan has `check_command` | About 100k in Run 1 (8 agents) | Worth a look: the end full run does the same |
| T19 | Say that the by-hand test-plan stop is a host limit, or drop it for light work (rules 1, 4 by hand) | 0 tokens, one fewer stop | Your call |
| A15 | Drop the Gradle, Gemfile and setup.cfg readers (rule 15) | About 295 lines, 0 tokens | Not recommended |
| A16 | Drop the rollback-function finder (rule 16) | About 165 lines, 0 tokens | Not recommended |

### Rough total
With batches 1–3, a run like Run 1 could drop from about 818k to about 520–580k tokens (30–35% less), and plan plus tests from about 239k to about 190k (more on an Opus session). These are estimates from the per-agent numbers, not measurements. Batch 1 should be measured on one real run before more is built on it. Lines of code change little: batches 1–4 move logic more than they delete it, and batch 6 adds about 60 lines of requires. The size work that is left is in comments (about 4,650 lines) and in the rule-changing cuts.

### Must stay (all maps agree)
- Code reads the command's own output, never an agent's report of it (rule 27).
- `AUTH` goes in every runner prompt.
- A step that cannot run twice stays on the stronger model.
- `fix-before` and `fix-after` around each fix (rules 15–20, 25).
- The second full run before a diagnosis (an unstable test).
- `tests-before` (rule 12).
- The experts check of test-only fixes (rules 12, 25).
- The baseline at `run-start` (rule 9).
- The journal of a card that has later cards. Its content can come from elsewhere.

Every candidate that merges steps must keep these.

## 8. Comparison with the plan and its goals

The plan is [PLAN-lighter-flow.md](../../PLAN-lighter-flow.md). Its goals are about the rules: fewer stops, one home per check, tests per rule. "Lighter" in the plan means fewer stops, not fewer tokens or lines. Cost and size are the later aim of this work. They are not a goal in the plan yet.

| Goal | Status now | What the map adds | Candidates that serve it |
|---|---|---|---|
| **G1** Each check has one home; gate, run, instructions and report read one table | Partly met. `lib/holds.js` holds the rows, and the report and prompts use their words. | Four homes for full-run coverage (F4). The commit gate keeps its own levels (H7). Log kinds sit outside `holds.js` (A14). The rule 11 loop and `runSteps` are written twice. Rule text is repeated in up to 7 texts (05). | H1, H7, A14, R13, the shared loop, A10 |
| **G2** Each rule has a test through the real command or run | Met for rules 1–32 (2,282 tests pass). | Rule 33 is outside the holds table check (`mirrors.test.js:1070` checks 1–32). F4 is not tested. | T12, a test for H1 |
| **G3** No removed stop stays, and no text describes one | Not met. | At least 7 texts still describe removed stops or contradict rules 2, 8 and 11 (5.6). The G3 scan misses `experts/`, other docs and the CHANGELOG. | T9, T6, H8 |
| **G4** The full test command passes | Met: 2,285 tests, 2,282 pass, 0 fail, 3 skipped (after the cleanup). | – | Keep running after each batch |
| **G5** A real run passes the Verification checks | Mostly met by Runs 1, 1b, 1c and 1d. Still open: fault J (`2.5 kg 19.-` read as 2519 and called ready), the notice the user sees, approval in manual mode. | F1 explains part of why the review had to catch planned cases. Batch 1 changes how the run starts agents, so it needs one new real run. | P1, then one real run after batch 1 |

**Against the agreed finish point** ("no known fault can lose work, skip a required stop or call an unsafe result ready"):
- **F4 and F5 need a check.** F4 may let a by-hand commit count a full run made with other commands. F5 can lose the record of a saved branch, though not the branch.
- **Fault J is still the one known "unsafe ready".** The maps did not look at it; it is in the test project's code path, not the plugin's flow.
- The other faults do not affect the finish point. They cost tokens or turns, or they sit in Cursor, which is outside the agreed tests.

**Against the plan's design table:** every stage still has its one named home: `present`, `tests-check`, the confirm reader, `run-start`, `loop-step`, `decisions`, `card-commit` and the commit check. The map finds no stage whose check moved elsewhere. The gaps are helpers that more than one home re-implements: coverage, levels and the loop.

## 9. Suggested order
1. **Faults that touch the finish point:** check F4 and F5, and fix them with H1 (your decision) and A11.
2. **Batch 7 text fixes and P1–P4:** low risk. They close G3 and the two plan and tests faults.
3. **Batch 1:** the biggest token saving. Then one real run to measure it (G5).
4. **Batches 2 and 3:** context and planning savings.
5. **Batches 4–6:** bookkeeping and structure, when the flow is stable.
