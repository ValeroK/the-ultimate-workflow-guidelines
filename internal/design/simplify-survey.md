# Simplification survey: what does not pay for itself

Date 2026-12-01. Branch `uw/fix/verify-passes-first`, read-only. Paths are under `.cursor-plugin/ultimate-workflow/`
unless marked. Not analysed (another agent is changing them): plan confirmation, the run folder, old failures (rule 9).

## 0. Inputs and the facts the ranking rests on

**Size today.** Shipped JS 19,981 lines without tests (autopilot.js 4,124; experts.js 2,685; run.js 1,546;
phase-shared.js 1,424; verify.js 1,146; manifests.js 1,066). Markdown 163,794 words. 50 shared skills (4,164 lines,
455 KB), 9 expert folders (1,866 lines of references), 9 expert agents (435 lines). Main-session texts (commands,
run.md, SKILL.md) 132 KB, about 33k tokens. The suite has 2,414 tests.

**Where Run 2a's tokens went (plan 128k + tests 208k + run 678k = 1.015M):**

| Part | Agents | Tokens | Share of the feature |
|---|---|---|---|
| Plan: code reader, synthesise, repair, plan:developer, plan:quality | 5 | 128k | 13% |
| Tests: draft 27k, tests:quality 46k, 4 critics 101k, merge 35k | 7 | 208k | 21% |
| Cards: write tests, attempt, repair, close, tests-before | 12 | 290k | 29% |
| Run review: recheck, correctness, security, developer, quality, refute, record, paths | 8 | 179k | 18% |
| Review fixes and fix-up re-review (developer, quality, refute, record) | 7 | 102k | 10% |
| Full suite and its repair loop | 7 | 72k | 7% |
| Settle, stop notice, harvest | 3 | 35k | 3% |

Review-related work is 281k (28% of the feature, 41% of the run). An experts check by hand adds 300-460k more.

**What found something real.**
- Target-project runs (8 ledgers, Runs 1 to 2a): every catch came from quality (12), developer (6), the test
  critics (5), the correctness lens (1) and one build agent. No other expert ever joined; the price parser did not
  call for them.
- This repo's own ledger (24 experts checks, 21.6M tokens, about 900k each on average, 320-560k recently):
  205 review catches. quality 68 and developer 47 (56%); genai 22, softarch 22, architect 15, security 14, devops 11;
  core lenses 6. 105k tokens per catch. `unique` is `unknown` on every catch, so no expert is shown to have caught
  what another lane missed.
- Skill basis: of 28 findings that record a basis, 3 cite a skill (test-craft twice, failure-handling once),
  18 the stage reference, 7 general knowledge. 2 of 50 skills were ever cited.
- Evals (`evals/experts/results/README.md`): on 7 "hard" sets a plain Sonnet reviewer reached the ceiling in 6; the
  one difference was one knowledge case. A plain Haiku reviewer also found every architect-hard case. On real defects
  (`developer-real`) the expert found the same 4 of 8 cases and raised 3 false positives against 0. No expert showed a
  recall gain beyond noise. No "expert without skills" arm was ever run, so the skills are unmeasured.

**Host defaults that exist** (Claude Code): plan mode and its approval dialog; hooks; worktrees (`EnterWorktree`,
`isolation: worktree`); subagents with a named model; permission and auto modes; `/code-review`, `/simplify`,
`/security-review`; auto-compact; Notification hooks; `/cost` and transcripts; CLAUDE.md and auto-memory.

## 1. Ranked candidates

Value = saving x confidence / risk. "Holds" says whether a holds rule changes (the user decides).
Token savings are per feature like Run 2a unless marked. They are estimates from the per-agent numbers, not
measurements.

| # | Candidate | Saving per feature | Lines saved | Confidence | Risk | Holds |
|---|---|---|---|---|---|---|
| 1 | Review and experts check are one step | 300-460k (by hand) | ~150 | high | low | no |
| 2 | Drop the shared skills, skill selection, basis and attribution | 30-60k + smaller scripts | ~5,000 (4,200 md) | high | low | no |
| 3 | Two fixed reviewers (+ security by file glob) for the 9 selected experts | 30-60k run; ~50% of each experts check | ~2,500 | med-high | med | no (29 wording) |
| 4 | Tests written in the plan stage; one critic pass | 100-130k + 1 Workflow call + ~10 main turns | ~500 | medium | med | no |
| 5 | Drop the value ledger, catches, attribution and usage reports | 10-20 main turns | ~900 + 3 commands | high | low | no |
| 6 | Harvest only on request | ~20-25k | ~500 | high | low | 26, 32 |
| 7 | Main texts: one short feature text, phase texts shrink with 1-6 | ~15k tokens of context per main turn | ~600 md | high | low | no |
| 8 | Claude Code only: drop Cursor/Gemini rules, adapters, mirror tests | 0 | ~1,500 | high | low tech, product call | no (AGENTS.md constraint) |
| 9 | Drop multi-repo plans | 0 | ~400-600 | medium | low-med | 6 |
| 10 | Desktop notices, context band, `/handoff` go to host defaults | ~8k per stop | ~300 | high | low | no |
| 11 | Drop `deps-audit.js` | 2-3 main turns per lockfile review | ~500 | medium | low-med | no |
| 12 | Plugin memory index to host memory (CLAUDE.md, auto-memory) | 15-25k where memory.md exists | ~700 | medium | med | 31 |
| 13 | One rule 11 loop for cards, fixes and the full run | 0 | ~200 | medium | med | no |
| 14 | Tiers: skip and workflow (no separate light flow) | a few main turns | ~150 | medium | med | 1 |
| 15 | Park, resume and drop-card through git state, not records | ~1 runner per stop | ~400 | low-med | high | 7, 22, 23 |
| 16 | Rules 15-20 detectors become report notes for the review | 0 | ~1,300 | low | high | 15-20 |

### 1. Review and experts check are one step
- **Now:** Full by hand runs `review.md` (4 lenses + experts + refute) and then `experts.md` (experts again, with
  `--delta`), `commands/feature.md:47-48`. P8 (`upToDate`) is chosen but only skips when nothing changed. The by-hand
  check carries its own text (`commands/experts.md`, 29 lines), `prepare --delta`, `computeDelta` (experts.js:1350, 48
  lines), `_recheck` carry-forward in `record` (102 lines), and the G6 message names a separate command.
- **Simpler:** one `review` command: the reviewers on the working changes, then `record`. G6 asks for "a review of
  the exact changes"; a re-review after a change covers only the files changed since (the delta code stays, the
  separate command goes). The run's own review is that review. Host default for a quick by-hand review:
  `/code-review` can stand in for the core lenses where no plan is open.
- **Saving:** one experts pass per by-hand feature, 300-460k (this repo spent 21.6M on 24 checks).
- **Risk:** rule 29 still holds (a review of the exact tree exists). No real fault came from dropping the second pass;
  the second pass re-found the review's findings. Low.
- **Holds:** none.

### 2. Drop the shared skills, skill selection, basis checks and attribution
- **Now:** 50 skills (`experts/skills/*`, 4,164 lines) pasted into expert and implementer prompts by globs and
  regexes (`experts/<x>/skills.md`, `parseSkillsFile` 35, `parseSelector` 29, `selectSkills` 29 lines in experts.js;
  `skillBlock`, `reviewSkillsFor` run.js:300). Findings carry `basis` and `basisQuote`, checked by `checkBasis`
  (experts.js:1678-1705) and reported by `attribution` and `/expert-attribution`. The plan script was 350 KB in Run 1
  because every plan skill is embedded. Up to 32 KB per expert per stage.
- **Simpler:** each fixed reviewer's agent file holds its short checklist. Keep the one cited skill (test-craft) as
  the quality reviewer's reference. No selectors, no basis, no quote check, no attribution command.
- **Saving:** about 4-8k tokens per expert agent (7 such agents in Run 2a: plan 2, tests 1, review 2, fix-up 2), so
  30-60k per feature; smaller staged scripts; one main command gone. Lines: ~4,200 md + ~450 JS + docs
  (`docs/expert-playbook.md`, catalogue, skills survey) + `skills-injection.test.js`.
- **Risk:** 3 of 28 findings cite a skill; the held-out eval with skills shows no gain and no harm. No rule or real
  fault asked for skills. Low.
- **Holds:** none.

### 3. Two fixed reviewers (+ security by glob) instead of 9 selected experts
- **Now:** 9 expert agents (`agents/uw-expert-*.md`), each with 4 stage references (`experts/<x>/references/*.md`) and
  `applies:` front matter; selection by the synthesis agent (plan.js expert branch, ~110 lines), a `recheck` agent at
  review that can only add (phase-shared.js:1004-1013, `recheckPrompt`), `effectiveExperts` (experts.js:946, 47 lines),
  card-level expert lists, `review-when-skills` joins, concerns (`collectConcerns`), per-expert evidence files and the
  narrowing rule (`lib/run-rules.js`). The 9 descriptions sit in every session's agent list (~1.3k tokens).
- **Simpler:** two reviewers that always run at plan, review and fix-up: **developer** (correctness, craft, simplicity:
  absorbs the correctness, simplicity and surgical-scope lenses) and **quality** (tests, oracles: absorbs the
  test-coverage lens and the test critics' question). **security** joins by a fixed file and diff glob in code
  (auth, secrets, CI, dependency, agent config files), no model choice. One refute pass stays (rule 30). Host
  default: subagents with a named model; `/security-review` for a by-hand security look.
- **Saving:** in Run 2a: recheck 10k, two lenses merge into the two reviewers (correctness 36k, security 12k), so
  ~30-60k. In this repo's checks: 8-10 agents to 3-4, about half of 300-460k each. Lines: 6 agent files (~290), ~27
  references (~1,400), selection and recheck code (~500), the `applies:` parser and its tests, docs (~1,000).
- **Risk:** domains that the scrapper runs never touched (data migrations, frontend, genai). Evidence for them is only
  this repo's own checks, where none is shown unique, and evals where none beat the plain reviewer. Rules 16-17
  already stop migrations and sensitive files in code, which covers the worst data and security cases without an
  expert. Medium. A middle form keeps the 9 agent files as optional lenses chosen by file globs in code, with no
  selection agent and no recheck.
- **Holds:** rule 29 says "an expert review"; read it as "the review". No rule change needed, but tell the user.

### 4. Tests written in the plan stage; one critic pass
- **Now:** a second Workflow call (`phases/tests.js`, 483 lines): draft, tests:quality, 4 critics (coverage,
  edge-cases, oracle-quality, runnability), merge, `testsCheck` repair; then `tests.md` (74 lines) in the main session:
  present, append, tests-check, code-confirm, record, ledger, catches (9-12 commands). 208k in Run 2a, 110-195k before.
- **Simpler:** the synthesis writes the Tests section with the cards (one schema). One adversarial agent then reads
  plan plus tests with all four angles in one prompt (the critics found G3 twice in Run 1d: the angles overlap), and
  the two reviewers of #3 review the plan and its tests in the same pass. Code runs `checkMap` and `testsCheck` and
  repairs once. `code-confirm` stays (rule 4). The user confirms once, in the plan dialog (host default).
- **Saving:** draft + merge + 3 critics + the separate tests expert, about 100-130k; one Workflow call, one presentation
  and ~10 main turns. Lines ~300 of tests.js, tests.md mostly gone, the "plan arrives with tests" question
  (feature.md:31) gone.
- **Risk:** the tests stage holds the system's best real record: 11 catches of silent wrong values (critics 5,
  quality 6) in Runs 1c-2a. Keeping one critic and the quality reviewer keeps both sources; losing the 4-way
  independence is the cost. Medium; measure on one real run.
- **Holds:** none (rule 4: code confirms tests; rule 10 unchanged).

### 5. Drop the value ledger, catches, attribution and usage reports
- **Now:** after each phase the main session copies the result, writes `*.row.json` by hand, runs `ledger add` and one
  `ledger catch` per finding (`commands/*.md` "Record the run in the ledger", 5 files); `feature.md:72-78` runs
  `value.md` at the end. Code: `experts/ledger.js` 324, `experts/usage.js` 239, `attribution` + `checkBasis`, commands
  `value.md`, `expert-attribution.md`; tests `ledger.test.js`, `ledger-fixed.test.js`.
- **Simpler:** the run report prints tokens and agents from the Workflow result (it already does,
  `run.js totals`). By-hand cost: the host's `/cost` and transcripts. Keep the review records the gate reads.
- **Saving:** 10-20 main turns per by-hand feature; ~900 lines; 2 commands.
- **Risk:** this design work used the ledger to count catches by expert. The same counts can be read from the review
  evidence files when needed. No rule. Low.
- **Holds:** none.

### 6. Harvest only on request
- **Now:** the run ends with a harvest agent (19-25k), a harvest branch (`harvestBranch` 85, `openHarvests` 53 lines),
  `phases/harvest.js` 203, `uw-harvester.md` 78, `harvest.md` 42, the `harvest-proposals` section, `one-harvest.test.js`.
- **Simpler:** `/harvest` is a command the user runs; the run report ends with one line that offers it. Host default:
  Claude Code's auto-memory keeps lessons without a phase.
- **Saving:** ~20-25k per run (3%), ~500 lines.
- **Risk:** lessons not proposed when the user forgets. No real fault. Low.
- **Holds:** 26 ("the harvest waits") and 32 ("approval of harvest proposals") lose their harvest part.

### 7. Main-session texts
- **Now:** a Full run reads SKILL.md (232 lines), feature.md (82), run.md (109), plan.md (91), tests.md (74): about 27k
  tokens, sent again on every main turn. Five paragraphs repeat almost word for word across 5 command files
  (03-plan-review.md "Duplicated logic"). SKILL.md repeats AGENTS.md's principles and the tier table.
- **Simpler:** after 1-6: feature.md (~50 lines: tier, plan mode, run), run.md (~40), review.md (~30), build.md for
  card-by-card. SKILL.md keeps the four principles and a pointer.
- **Saving:** ~15k tokens of context per main turn (mostly cache reads) across 30-60 turns; ~600 md lines.
- **Risk:** low; G3 text sweep still applies. **Holds:** none.

### 8. Claude Code only
- **Now:** `rules/*.mdc` (8 files, 364 lines; F7 ships this repo's orders to every Cursor project), Cursor and Gemini
  tables in `hooks/lib/adapters.js` (270 lines), `canBlockWrite` (F8: a silent pass on Cursor), `mirrors.test.js`
  (1,119 lines, much of it text sync for the mirrors), Cursor manifests. Cursor registers no hooks and has no
  Workflow tool, so it gets prose only.
- **Simpler:** ship for Claude Code; keep the skills folder, which other hosts can read as plain skills.
- **Saving:** 0 tokens per run; ~1,500 lines; closes F7 and F8.
- **Risk:** technically low. It contradicts the AGENTS.md hard constraint ("five host apps") and the repo layout
  (`.cursor-plugin/` for marketplace sparse checkout). A product decision for the user. **Holds:** none.

### 9. Drop multi-repo plans
- **Now:** `lib/repos.js` 107, the `repos:` header, 26 references in autopilot.js, 7 in run.js, 7 in experts.js,
  setup per repository in run-start, branches and baselines per repository, `plan.md:20-24` question, `repos.test.js`.
- **Simpler:** one plan per repository; a feature over two repositories is two plans.
- **Saving:** 0 tokens; ~400-600 lines; one setup question.
- **Risk:** no real run used it. Low-medium. **Holds:** rule 6 ("the main repository" question) and rule 7's
  per-repository checks.

### 10. Notices, the context band and `/handoff` to host defaults
- **Now:** `notify` and `desktopNotify` (autopilot.js:1034-1128, ~95 lines) with a runner agent per notice
  (`stopped:notify` 8k in Run 2a; warning, over-budget, parked, blocked); the UserPromptSubmit band
  (`hooks/lib/context.js` 75 + gate.js:33-54); `commands/handoff.md` 37.
- **Simpler:** the report says it; the host's Notification hook and its own "waiting for input" signal tell the user;
  auto-compact handles context.
- **Saving:** ~8k per stop, ~300 lines, one hook event. **Risk:** low (the desktop notice was never confirmed seen).
- **Holds:** none.

### 11. Drop `deps-audit.js`
- **Now:** 465 lines that query npm and PyPI for changed lockfiles; three main commands in `review.md:16-18`.
- **Simpler:** rule 15 already stops on any new package or source the plan does not state; the security reviewer
  (by glob on lockfiles) or `/security-review` reads the rest.
- **Saving:** 2-3 main turns per review with a lockfile; ~500 lines with tests. **Risk:** low-medium (supply-chain
  facts the model cannot see offline). No real run touched a lockfile. **Holds:** none.

### 12. Plugin memory index to host memory
- **Now:** `lib/memory.js` 545, `lib/links.js` 93, `memory.md` index with `read_when` headers, rebuild in `prepare`
  (experts.js "memoryIndex"), the commit gate's memory item, the plan's memory reader, `memory-protocol.md` (101).
- **Simpler:** gotchas in AGENTS.md or CLAUDE.md, the host's auto-memory for the rest; packs cite only those files.
- **Saving:** 15-25k per plan where memory.md exists (none of the test projects); ~700 lines.
- **Risk:** this repo and bootstrapped projects use the layout. Medium. **Holds:** rule 31 goes.

### 13. One rule 11 loop
- **Now:** `buildLoop` (phase-shared.js:350, 482 lines, 12 mutable variables), `fixInLoop` (run.js:743) and a partial
  copy in `fullSuiteCheck` (run.js:903, 155 lines).
- **Simpler:** one loop function used three times. **Saving:** ~200 lines, 0 tokens. **Risk:** medium (rules 11, 22,
  27 are guarded by the slowest tests). Batch 5 was not chosen; listed for completeness. **Holds:** none.

### 14. Tiers: skip and workflow
- **Now:** skip, light, full. Light writes `tier: light`, skips plan experts and the wait, and still runs tests and an
  experts check; code writes and removes the tier line (plan.js:459-463); the gate reads it.
- **Simpler:** with the host plan dialog as the confirmation, "light" is "the workflow with one card": the user
  approves in the dialog in one click. Skip stays.
- **Saving:** a few main turns, ~150 lines. **Risk:** medium: rule 1 says small work does not wait.
  **Holds:** rule 1 changes.

### 15. Park, resume and drop-card through git state
- **Now:** `park` 78, `unpark` 49, `dropCard` 43, `planRestore` 43, `saveRunWork` 36, `parkCard`, `parkJournal`,
  run.json, active.json, saved.json, dropped.json, `fix-hold`, `held-edits.js`, and ~15 resume branches in `startRun`
  (340 lines, 40 returns).
- **Simpler:** a stop ends the Workflow; resume re-runs from the plan's card statuses and the branch. **Saving:** ~400
  lines. **Risk:** high: rule 7 (never lose work) and real faults F5/F6 live here. Not recommended now.
  **Holds:** 7, 22, 23.

### 16. Rules 15-20 detectors become notes
- **Now:** `lib/manifests.js` 1,066 (13 formats), `lib/risks.js` 260, `detectDecisions` (247 lines).
- **Simpler:** list changed manifests, migrations and sensitive files in the report; the review judges. Host default:
  permission and auto modes already refuse some sensitive writes. **Saving:** ~1,300 lines, 0 tokens.
- **Risk:** high: these are the user's stops; A15/A16 were "not recommended". **Holds:** 15-20.

### Smaller items (fold into the batches above)
- `review:record` (11k) and `review:paths` (7k) are two runners in a row: one command.
- `review-fixups` re-reviews fixes with every expert and a refute (72k): with #3 only the reviewer whose finding was
  fixed re-reads the fixed files; the "must stay" experts check of test-only fixes is kept.
- `uw-runner` saves only ~1k per step (status review); the runner count, not the persona, is the cost.
- The holds "Known limits" section (about 50% of `holds.md`) shrinks with #9, #12 and the run-folder change.
- The SessionStart brief is sent in projects that do not use the workflow (gates.js:338-344): send it only where a
  `PLAN-*.md` exists.

## 2. Totals, if 1-11 are done

| | Run 2a now | Simple plugin (estimate) |
|---|---|---|
| Plan + tests | 336k, 12 agents, 2 Workflow calls | ~150k, ~5 agents, 1 call |
| Run | 678k, 37 agents | ~520k, ~27 agents (review 281k to ~170k, no harvest, no notice runner) |
| By-hand experts check | 300-460k | 0 after a review of the same tree |
| Whole feature | ~1.0M (+0.3-0.46M by hand) | ~0.67M (-33%; -50% or more by hand) |
| Shipped JS | 19,981 | ~16,000 (-20%) |
| Markdown (plugin) | ~164k words | ~85k words (skills, references, Cursor mirrors gone) |

These assume #3 and #4 do not lower what the run catches. Check that on one real run before cutting further.

## 3. Proposed simple plugin

**Steps**
1. **Choose:** skip (just do it) or workflow. A bug is diagnosed first.
2. **Plan** (one Workflow call): code reader, synthesis writes the plan with cards and their tests, one critic attacks
   the tests, developer and quality review plan and tests, code checks the map and the needs and repairs once.
3. **Confirm:** the host plan dialog. One ExitPlanMode hook records it. Code confirms the tests (rule 4).
4. **Run** (one Workflow call, worktree under `.claude/worktrees/`): per card write tests, prove red, build, loop to
   green by rule 11, decisions check, commit. Then one review (developer, quality, security by glob, one refute),
   fixes, a full run with the check command, the report.
5. **By hand** (card by card, when asked): `build`, then `review` on the working tree, then commit through the gate.
6. **Harvest:** only when the user asks.

**Agents (6):** uw-explorer (reader), uw-critic, uw-implementer, uw-runner, uw-expert-developer, uw-expert-quality
(+ uw-expert-security by glob). The reviewer persona folds into the experts; refute is a reviewer prompt.

**Stops:** the plan dialog for larger work (1); a big question (2); start stops that protect work (7); per card the
rule 11 repeat, a new dependency or source (15), a migration edit or data removal (16), a sensitive file (17), a new
host (19), a major choice (21), two cards with one cause (22), a run commit refusal (24); a blocking finding the agent
wants to leave open (30); commit only when asked (32).

**Rules that remain:** 1-5, 7-25, 27, 28, 30, 32, 33 as today (9 as the other agent rewrites it); 6 without the
main-repository question; 26 without harvest; 29 as "a review of the exact changes"; 31 removed with the memory
index. Must-stay items of the design map are all kept (rule 27 reads command output, AUTH, fix-before/after, the
second full run, tests-before, the baseline, the test-only fix re-review).

**Commands:** `feature`, `build`, `review`, `harvest`. Gone: `plan` and `tests` as separate commands (inside
`feature`), `experts`, `value`, `expert-attribution`, `handoff`.

## Decisions (the user, 2026-12-01)

1. **Experts and skills:** keep as they are. Later, look at how to make better use of the skills.
2. **Review and experts check:** one step. The review records the evidence the commit gate reads; a change after it needs a new review.
3. **Tests stage:** keep as it is.
4. **Ledger, reports and harvest:** keep. Add a task: review the latest runs' ledgers and the experts' contributions, and use them to improve the plugin.
5. **Cursor:** keep, and fix F7 (the Cursor rule ships this repo's own orders). F8 stays, because Cursor hooks are not registered.
6. **Multi-repo:** keep the ability (a plan can touch a few repos or a workspace). Design the simplest way to handle it.
7. **Notices:** use the host's defaults. Drop the plugin's own stop notices and the context reminder. /handoff stays, because the user starts it.
