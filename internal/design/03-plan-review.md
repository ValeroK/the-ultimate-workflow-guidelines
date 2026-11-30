## Planning, tests, review, experts check and harvest (outside the unattended run)

Paths are relative to `.cursor-plugin/ultimate-workflow/` unless they start with `/`. Real numbers come from the
Workflow output files saved in `/home/kv/uw-testrun/*/.ultimate-workflow/run/{plan,tests}.result.json` (the
`workflowProgress` entries give tokens per agent) and from the ledgers. "Run 1" is
`/home/kv/uw-testrun/scrapper-tool` (plan 128,554, tests 110,621), whose plan was then built in
`/home/kv/uw-testrun/scrapper-tool-uw-parse-price-fr`. Runs 1b, 1c and 1d are the other three plan/tests pairs.

Note on "the two confirmations": in the working tree only the plan is confirmed by the user. The tests are
confirmed by code (`code-confirm`, experts/experts.js:757, rule 4). The user is asked about the tests only for a big
question or when code refuses (commands/tests.md:42, :52-53).

### Files

| File | Lines | Comment + blank (approx) | Purpose |
|---|---|---|---|
| commands/feature.md | 82 | 37 | Chooses the tier, runs the phases in order, says where to stop |
| commands/plan.md | 83 | 37 | Plan phase: expert list, script, Workflow call, present, questions, confirm, record, ledger |
| commands/tests.md | 74 | 28 | Tests phase: same shape, plus tests-check and code-confirm |
| commands/build.md | 72 | 33 | Build phase by hand (briefs, baseline, loop) |
| commands/review.md | 70 | 26 | Review: prepare, read experts, deps audit, script, record, blocking findings, ledger |
| commands/experts.md | 29 | 11 | Experts check before a commit: review.md with experts only and `--delta` |
| commands/harvest.md | 42 | 16 | Harvest: script, Workflow, show proposals, memory index/check, ledger |
| commands/value.md | 37 | 14 | Ledger and usage report |
| commands/handoff.md | 37 | 10 | Writes HANDOFF-<topic>.md |
| commands/expert-attribution.md | 32 | 11 | Skill attribution report |
| phases/plan.js | 493 | 107 | Readers, synthesis, structure repair, expert selection, expert input, questions, tier line |
| phases/tests.js | 398 | 88 | Draft, expert cases, four critics, merge, question sorting |
| phases/review.js | 116 | 44 | Argument guards, then the shared `reviewRange` (lib/phase-shared.js:1022) |
| phases/harvest.js | 202 | 68 | Three readers (plan, history, existing), one router |
| experts/experts.js | 2560 | 631 | The CLI: list, brief, skills, read, select, prepare, record, present, plan-state, script, card-add, tests-check, code-confirm, check, findings, resolve, attribution, ... |
| experts/cards.js | 498 | 130 | Cards and needs parsing, `checkMap`, `cardReports`, `addCard`, `covers` |
| experts/needs.js | 181 | 39 | `testsCheck`: citations, unit/verify level per need, goals cited, faked modules |
| experts/ledger.js | 324 | 58 | Ledger rows, catches, report, `unwrapResult` |
| experts/usage.js | 239 | 47 | Token usage from Claude Code transcripts |
| experts/deps-audit.js | 465 | 75 | Lockfile audit against npm and PyPI |
| experts/protocol.md | 19 | 17 | Rules every expert follows (pasted into each expert prompt) |
| lib/confirm.js | 185 | 59 | Hashes of what the user saw: goals, needs, commands, questions, parts, test lines |
| lib/plan-state.js | 135 | 42 | `planState`, `replaceSection`, `resumeTarget` |
| lib/memory.js | 545 | 131 | Memory headers, index, check, topical matching |

### Step map

Order of the Full tier by hand (feature.md:44-52). The Light tier is the same with no plan experts and no wait
(feature.md:36-41). The Full tier with the Workflow tool goes to phases/run.md after the tests (feature.md:42).

- **Tier choice** (main session, feature.md:10-26)
  - Reads: the request and the code it touches.
  - Does: 1. picks skip, light or full; 2. tells the user in one line; 3. for a bug report, diagnoses first.
  - Writes: nothing. Starts: nothing. Rules: 1.

- **Plan: before the workflow** (main session, plan.md:8-29)
  - Does: 1. `mkdir -p .ultimate-workflow/run`; 2. `experts.js list > available.json` (plan.md:12); 3. `experts.js skills --stage plan > skills.json` (plan.md:16); 4. Write `plan.args.json` by hand (plan.md:28); 5. `experts.js script --phase plan --args-file ... --file available=... --file skills=...` (plan.md:29). For Light, the session must instead pass `available` as `[]` by hand (feature.md:37). For more than one repository, one ask-user question and `git -C <place> rev-parse` per repository (plan.md:20-24).
  - Writes: `.ultimate-workflow/run/{available.json, skills.json, plan.args.json, plan.js}`. `script` also sets the active plan pointer when args name a plan (experts.js:2097-2101). The generated plan.js was 349,931 bytes in Run 1, because every plan skill text of every planning expert is embedded (experts.js:348-367).
  - Starts: 4 node commands, 1 Write. Rules: 6.

- **Plan workflow** (Workflow tool, phases/plan.js)
  - Does: 1. readers in parallel: `code`, `project-docs`, `memory`, one per named area, one per extra repository (plan.js:166-200); 2. `synthesise` writes the plan (plan.js:239-263); 3. structure check `checkMap` and up to 2 repair agents (plan.js:280-314, rule 3); 4. `select-experts` picks experts and skills (plan.js:346-372); 5. one agent per selected expert that plans, in parallel (plan.js:393-408); 6. code renders "Expert input", "Open questions", "Decided by the agent" (plan.js:409-455, rule 2); 7. code writes or removes `tier: light` (plan.js:459-463, rule 1); 8. code builds `cards` and `cardsNote` (plan.js:465-477).
  - Writes: nothing (result only).
  - Starts (Run 1, 7 agents, 128,554 tokens): code 22,644, project-docs 23,633, memory 14,637 (uw-explorer on Haiku through `asReader`, lib/phase-shared.js:26-37); synthesise 18,803, select-experts 15,224, plan:quality 16,108, plan:developer 17,505 (no model named, so the session model: Sonnet in Run 1, Opus in Runs 1c/1d). Run 1c (Opus, 3 area readers, 3 experts): 11 agents, 230,705. Run 1d: 5 agents with one `repair-plan` (10,626).
  - Rules: 1, 2, 3.

- **Plan: when it returns** (main session, plan.md:37-64)
  - Does: 1. `EnterPlanMode` if not active; 2. `experts.js present --result <output> --field planMarkdown --out <where>` (plan.md:49); 3. for a `cardsNote`: `card-add` or a hand edit (plan.md:52); 4. tell the user the expert lane; 5. one ask-user call per big question, each followed by a hand edit (plan.md:55); 6. `ExitPlanMode`, or print the whole plan (plan.md:57); 7. on acceptance `present --from <shown> --out PLAN-<f>.md --confirm plan_confirmed` (plan.md:58), which runs `checkBeforeConfirm` (experts.js:891, :792-815); 8. `record --stage plan --plan --result` (plan.md:62); 9. copy the output file to `plan.result.json`; 10. Write `plan.row.json` with numbers typed from the result (plan.md:69); 11. `ledger add --phase plan`; 12. one `ledger catch` per expert correction (plan.md:73). Light: `present --from ... --out PLAN-x.md` with no confirm, then `select --add ""` (plan.md:56, feature.md:37).
  - Writes: plan.draft.md or the plan-mode file, `PLAN-<f>.md` (front matter `plan_confirmed`, `confirmed_settings` JSON: settings hashes, `user`, `parts`, `lines`; experts.js:692-700), `experts:` line, `.ultimate-workflow/experts/plan/<name>.json`, `plan.result.json`, `plan.row.json`, `ledger.jsonl`.
  - Starts: 6-8 node commands, 1-2 Write, 1+N ask-user, plan-mode calls. Rules: 1, 2, 3, 6.

- **Tests: before the workflow** (main session, tests.md:8-32)
  - Does: 1. `plan-state --plan` (tests.md:10); 2. `mkdir`; 3. `list > available.json` again (tests.md:23); 4. `read --plan` and retype its `experts` into the args file (tests.md:24, :31); 5. `skills --stage tests --plan > skills.json` (tests.md:25; overwrites the plan's skills.json); 6. Write `tests.args.json`; 7. `script --phase tests`, which reads the plan again for its cards (experts.js:2080-2084).
  - Starts: 5 node commands, 1 Write. Rules: 4.

- **Tests workflow** (Workflow tool, phases/tests.js)
  - Does: 1. `draft` writes the Tests section with NEEDS_RULE and CARD_RULE (tests.js:163-178); 2. experts that join tests, quality always (`always: [tests]`, tests.js:209), add cases in parallel (tests.js:222-236); code keeps only cases with `proves` and `risk` and renders them under one global `### Expert test cases` heading (tests.js:250-255); 3. four critics in parallel: coverage, edge-cases, oracle-quality, runnability (tests.js:35, :270-287); 4. `merge` closes or declines gaps (tests.js:359-374); 5. code sorts questions (tests.js:314-334, rules 2 and 4) and computes `missingCardSections` (tests.js:143).
  - Starts (Run 1, 7 agents, 110,621): draft 16,813; tests:quality 28,003; coverage 13,668; edge-cases 11,553; oracle-quality 11,499; runnability 11,983; merge 17,102. All on the session model (uw-critic and the expert agent with no model named). Runs 1b/1c/1d: 124,346 / 195,508 (Opus) / 165,286 (Opus).
  - Rules: 2, 4.

- **Tests: when it returns** (main session, tests.md:40-64)
  - Does: 1. `present --from <plan> --out tests.draft.md`; 2. `present --result --field testsMarkdown --out draft --append` (tests.md:48); 3. move card tests under missing headings by hand when `missingCardSections` (tests.md:46); 4. `tests-check --plan <draft>` and repair each reason by hand (tests.md:49); 5. ask-user per big question; 6. `present --from <draft> --out <plan>`; 7. `code-confirm --plan --result` (tests.md:52), which unwraps the result again, runs `userStanding`, `checkMap`, `testsCheck` again and `checkInputs` (a dry context pack per card, experts.js:737-751, :775-784); 8. on a refusal, repair and rerun; 9. `record --stage tests --plan --result` (writes quality into `experts:`, tests.md:57); 10. copy result, Write row, `ledger add --phase tests`; 11. one `ledger catch` per critic gap or expert case (tests.md:64; Run 1c recorded 5).
  - Writes: tests.draft.md, the plan (`tests_confirmed`, `confirmed_hash`, `confirmed_settings`; experts.js:704-733), `.ultimate-workflow/experts/tests/<name>.json`, result/row/ledger.
  - Starts: 9-12 node commands, 1 Write, hand edits. Rules: 2, 4, 5, 8.

- **Build** (build.md) is out of this section's scope except where it reads the Tests section: the run's context pack reads a card's tests with `testSection` (experts/autopilot.js:130-138) and the shared sections, which include "Expert input" (autopilot.js:114) but not "### Expert test cases".

- **Review** (main session, review.md:10-60; shared `reviewRange`, lib/phase-shared.js:1022-1299)
  - Does: 1. choose the plan and the range (`git status --porcelain`); 2. `prepare --range <r> > prepare.json` (diff to `.ultimate-workflow/review.diff`, fingerprint, `prepared.json`, snapshot, skills per expert; experts.js:1564-1633); 3. `read --plan` for `effective.experts` (review.md:15); 4. when a lockfile changed: `git ls-files`, then `git diff --name-status | deps-audit.js ... > deps.json` (review.md:16-18); 5. Write `review.args.json` with the experts retyped; 6. `script --phase review --merge prepare.json [--file deps=...]`; 7. Workflow; 8. read the whole output file with Read, paging (review.md:35); 9. `record --stage review`; 10. per blocking finding: repair, or ask, or `resolve` on the user's words (review.md:41-49); 11. copy result, Write row, `ledger add --phase review`; 12. one `ledger catch` per confirmed finding (review.md:60).
  - Workflow agents: `recheck` (uw-explorer, reads the diff, can only add; phase-shared.js:1049-1067), 4 core lenses (uw-reviewer: correctness, simplicity, surgical-scope, test-coverage; phase-shared.js:863), one lens per reviewing expert, then one skeptic (`refute`) or one per finding at `rigor: high` (phase-shared.js:1237-1266). Experts with `review-when-skills` join by code (phase-shared.js:1070-1080).
  - Writes: review.diff, delta.diff, prepared.json, snapshots, evidence per expert and `_recheck`, `_general` (experts.js:1753-1793), plan `experts:` additions, ledger (and automatic catches, ledger.js:139-141).
  - Rules: 29, 30.

- **Experts check** (main session, experts.md)
  - Does: 1. `verify.js --full --if-stale` (experts.md:10); 2. review.md steps with range `working`, `prepare --delta` (rebuilds an old memory index first, experts.js:1544-1562, rule 31), `expertsOnly: true`, experts from `effective`; 3. `record`; 4. `check` (experts.js:2482-2487); 5. `ledger add --phase experts`.
  - Agents: recheck + the effective experts (no core lenses) + skeptic. Ledger: 4 agents / 82,489 (byhand), 3 agents / 97,524 (run1d).
  - Rules: 28, 29, 30, 31.

- **Harvest** (main session, harvest.md; phases/harvest.js)
  - Does: 1. Write `harvest.args.json`; 2. `script --phase harvest`; 3. Workflow: readers `plan` (every PLAN-*.md, harvest.js:77), `history` (git log, diff, untracked), `existing` (CLAUDE.md Gotchas, memory.md, every topical, and it runs `experts.js memory check` itself, harvest.js:101-110), all uw-harvester through `asReader`; then `route` (harvest.js:164-189); 4. show proposals and stop (harvest.md:21, rule 32); 5. after the user applies them: `memory index`, `memory check`; 6. copy result, Write row, `ledger add --phase harvest`.
  - Writes: proposals only; then the user's accepted edits, memory.md index, ledger. Rules: 31, 32.

- **value / expert-attribution / handoff**: one node command each (`ledger report`, `usage --since`, `attribution`, `fingerprint`), or a write of HANDOFF-<topic>.md. No agents.

Main-session count, plan plus tests, Full tier by hand, no question asked: about 26-30 tool calls (12 node commands
for plan, 14 for tests, 3 Writes, copies of the result, plan-mode calls), before any hand repair. Each call is a
main-conversation turn that re-sends the whole context.

### Redundant work at run time

1. **The tests stage's expert cases never reach the card builds, and the review finds them again.** tests.js:255
   appends the expert cases under one `### Expert test cases` heading after the card sections. A card's pack takes
   only its own `### <card>:` part (autopilot.js:134) plus the shared sections (autopilot.js:114), so a plan with
   cards builds without them. Run 1: the quality expert asked for `1.299.-` and padded `.-` rows
   (/home/kv/uw-testrun/scrapper-tool-uw-parse-price-fr/PLAN-parse-price-fr.md:262-277, under the global heading at
   :258). The run's review then reported exactly those two as missing and a fix-up card fixed them
   (run/parse-price-fr/report.md:78-79). Cost: a quality expert pass (23-34k per run) whose output is not built,
   plus one review fix-up round. Run 1 spent 817,662 tokens, of which the three cards took 368,262 (report.md:13-15);
   the rest is the review, its fix-ups, the harvest and the steps.

2. **The tests section fails code's own check on every real run, and the main session repairs it by hand.** All
   four tests ledger rows list it as a workaround ("Repaired tests-check reasons by hand: added proves/risk lines",
   scrapper-tool ledger; the same in 1b, 1c, 1d). One cause is in the code: the merge prompt (tests.js:359-373)
   gets `CARD_RULE` but not `NEEDS_RULE` (tests.js:151-157), so the agent that writes the final section is never told
   the `proves:`/`risk:` form that `testsCheck` demands (needs.js:135-146). The check is pure code
   (needs.js:114-173) but runs only in the main session (tests.md:49) and again inside `code-confirm`
   (experts.js:780). Cost: several main-session edit turns per run, and a repeated check.

3. **The verify card's missing paths line is repaired by hand in 3 of 4 plan runs.** NEEDS_SHAPE tells the model a
   verify card "may have no paths of its own" (plan.js:231). Then `cardsNote` asks for a paths line on every card
   with none (plan.js:466, :475-476), and `cardReports` reports "has no path" at confirm (cards.js:254). Nothing
   refuses such a card. Ledger workarounds: 1b "v1 paths", 1c "v1 verify card came back with no paths line", 1d
   "Added a paths line ... to verify card v1 per cardsNote".

4. **Plan readers that report "nothing exists".** The `memory` reader runs whether or not memory.md exists
   (plan.js:176-178). None of the four test repositories has a memory.md (Run 1 `project-docs` result: "PRD.md,
   CLAUDE.md, ROADMAP.md, progress.md, AGENTS.md, .claude/: none exist"). It still cost 14,637 / 26,291 / 16,340 /
   18,223 tokens. The `project-docs` reader also read `_money.py` in full, the code reader's ground (Run 1 result
   preview). Code already matches topicals by their headers for the run's packs (autopilot.js:161-169,
   lib/memory.js `matchTopicals`), so the same match could be done before the workflow.

5. **`select-experts` is a separate serial agent over the same draft.** It costs 15,075-16,808 tokens for one tool
   call and 2-10 s (all four runs), and resends the full draft (plan.js:352-353), which the synthesise agent wrote
   one step earlier. The draft is then sent a third and fourth time, once to each plan expert (plan.js:401-402).

6. **The quality expert at tests asks the critics' question.** Its reference says "For each draft test, ask which
   wrong implementation would still pass it" (experts/quality/references/tests.md:7). That is the question of every
   critic (tests.js:279). It always joins (tests.js:209), was the largest tests agent in Runs 1 and 1c (28,003,
   34,005), and its cases skip the merge, so they are never deduped against the critics' gaps (tests.js:193,
   :255). In Run 1d the critics found G3 on grouped input twice (coverage and oracle-quality verdicts).

7. **The experts check right after a review reviews everything again.** After `review` on `working`, `record`
   writes `_recheck` with the same hash (experts.js:1769-1771). The experts check's `prepare --delta` then refuses
   the delta with "nothing changed since the last experts check" (experts.js:1349) and the experts review the whole
   diff a second time. feature.md:51 runs the experts check after the review unconditionally. Cost: one experts
   pass, 82,489 and 97,524 tokens in the two ledgered experts checks.

8. **Mechanical main-session commands.** Per phase the session runs `list`, `skills`, `read`, writes the args file
   (retyping the experts list), `script`, `present`, `record`, copies the result, writes the row (retyping
   `agents` and `tokens` that the saved wrapper already holds as `agentCount` and `totalTokens`), and `ledger add`.
   `stageScript` could do the first four in its own process (it already reads the plan for the tests cards,
   experts.js:2080-2084), and one finishing command could do the rest. On the scrapper-tool transcripts a main
   turn averaged about 270k tokens, 96% of it cache read (`experts.js usage --since 2026-11-28 --match
   scrapper-tool`: 1,059,607,180 tokens over 3,916 main turns; this match also includes other sessions, so it is
   only an order of size).

9. **Review catches are recorded twice.** `ledger add` already turns every review finding into a catch with a
   dedupe key (ledger.js:136-141, :172-186). review.md:60 also tells the session to run `ledger catch` for each
   confirmed finding, which writes a second catch with no key (ledger.js:189-198). The tests catches (tests.md:64)
   could also be read from the result (`changesMade`, `casesAdded`) instead of one command each.

10. **The dependency audit is done by hand in three commands** (review.md:16-18) although `prepare` already has
    the changed files (experts.js:1624).

11. **Context packs built three times per card.** `code-confirm` (experts.js:784 through `checkInputs`),
    `present --confirm tests_confirmed` (experts.js:908) and `runArgs` preflight (experts.js:2219) each build every
    card's pack. CPU only, no tokens.

12. **The same checks run in several commands.** `checkMap` runs in the plan workflow (plan.js:281), at
    `present --confirm plan_confirmed` (experts.js:795), in `code-confirm` (experts.js:777) and at run-start.
    `testsCheck` runs in `tests-check` (experts.js:2469) and in `code-confirm` (experts.js:780). The output file is
    unwrapped by `present`, `record`, `code-confirm` and `ledger add` (ledger.js:51). CPU only; the cost is the
    extra main-session turns that the separate commands need.

13. **Harvest's `existing` reader is an agent doing a file listing.** It copies Gotchas verbatim and lists topicals
    (harvest.js:99-110) and runs `memory check` through Bash. lib/memory.js already parses every header. The `plan`
    reader reads every PLAN-*.md, finished ones included (harvest.js:77).

14. **Session model for plan and tests.** Synthesise, select, plan experts, draft, critics, merge and tests experts
    name no model, so they inherit the session's. On Opus sessions the same small fix cost 195,508 and 165,286 for
    tests (Sonnet: 110,621 and 124,346) and Opus agents used about twice the tokens per role (draft 32,800 against
    16,813). build.md:34 already pins its writers to Sonnet for this reason (feature.md:49).

### Duplicated logic across files

- **"A heading that starts with the card's name"**: tests.js:143 (`missingCardSections`, its own regex with an
  optional `card ` prefix), needs.js:46 and :129, autopilot.js:134 (`nameRe`, used by plan-state.js:48),
  experts.js:2202 (`runArgs` own section). tests.js:142 says it is "the same rule the run's context pack uses",
  but it is a separate regex.
- **Question sorting into open and decided**: plan.js:317-329 (`sortQuestion`, `oneLine`) and tests.js:312-334
  (`questionsOf`, a second `oneLine`). Both call the shared `isSmall` (lib/confirm.js:96).
- **Expert-lane argument guards**: plan.js:333-343, tests.js:198-206, review.js:54-72. Since `script` always builds
  the args, most branches are reachable only by a hand-built call.
- **Skill block text**: plan.js:388-392, tests.js:215-220, lib/phase-shared.js:941-945.
- **Paths of a card**: plan.js:231 (may have none) against plan.js:466/:476 and cards.js:254 (each needs one).
- **Catches**: review.md:60 by hand against ledger.js:139-141 automatic.
- **Command text repeated nearly word for word**: "Call it once..." (plan.md:32-35, tests.md:35-38, review.md:28-31,
  harvest.md:14-17, build.md:44-47); "Record the run in the ledger" (plan.md:69, tests.md:62, review.md:58,
  harvest.md:32, build.md:58); "Never present from the completion notice" (plan.md:47, tests.md:44, review.md:35,
  harvest.md:23); "If the host refuses this command" (plan.md:58, tests.md:54, feature.md:58); "which plan file"
  (tests.md:19, review.md:12, build.md:10, experts.md:17); "If the Workflow tool is unavailable" (5 files). The
  six command files that feature.md makes the session read are 59 KB (about 15k tokens), re-sent on every turn.
- **The expert list is computed three times per feature** (`list` at plan.md:12, tests.md:23, review.md:14 inside
  `prepare`), and the plan's experts are read by `read` (tests.md:24, review.md:15) and then retyped by the model
  into an args file.

### Complexity hotspots

- `main`, experts.js:2314-2492 (about 180 lines): one `if` chain of 25 subcommands, plus forwarding tables.
- `stageScript`, experts.js:2059-2157 (99 lines): per-phase special cases (tests cards, reader model, build model,
  run args, harvest cli, verify path) in one function.
- `record`, experts.js:1703-1798 (96 lines): review-only branches for delta carry-forward, range evidence,
  `_recheck`, `_general`, dismissed and basis checks inside one stage-generic function.
- `present`, experts.js:824-910 (87 lines): eight options (`result`, `field`, `from`, `confirm`, `append`,
  `replace`, `replaceSection`, `out`) and three source modes; the commands call it 5 different ways.
- `setConfirmed`, experts.js:682-734, with `recordByCode` (659-673) and `withRepoSetups` (646-652): the
  confirmation record is a JSON blob in the front matter (`confirmed_settings`) with settings hashes, `user`,
  `parts`, `lines`, `tests`, `testsSeen`, `accepted`, plus a separate `confirmed_hash`. Its meaning is spread over
  experts.js:440-734 and lib/confirm.js.
- phases/plan.js top level, 493 lines with the expert branch at 333-440 (a 5-way `if` ladder, then 95 lines of
  nested selection and rendering).
- phases/tests.js returns from four places (tests.js:180, :301, :336, :376, :385) with three result shapes.

### Refactor candidates

| id | change | files | est. lines saved | est. tokens saved per run | risk | rule change? |
|---|---|---|---|---|---|---|
| P1 | Put each expert test case under its card. Add an optional `card` (enum of the plan's card names) to TESTS_INPUT; code inserts each kept case under that card's `#### Expert cases` (with the expert's name), and keeps the global heading only for a case with no card. | phases/tests.js:43-64, :241-255 | +15 | the fix-up round of the review (Run 1: two findings and a fix-up card); est. 50-150k | low | no |
| P2 | Fix the merge prompt: give it `NEEDS_RULE` as well as `CARD_RULE`, so the final section keeps `proves:`/`risk:`. | phases/tests.js:372 | 0 | the hand repair turns seen in 4/4 runs; est. 3-6 main turns | low | no |
| P3 | Run `testsCheck` inside the tests workflow on the merged section and repair with one agent, at most twice, like the plan's structure repair. Share needs.js `testsCheck` as an `@@section` (pass `readFile` that returns null, and skip the file checks there); `script` embeds the plan text it already reads. Drop tests.md step 2: `code-confirm` already returns the reasons, so add `counts` to its output. | phases/tests.js, experts/needs.js, experts/experts.js:2080, commands/tests.md:49 | -10 md | 2-4 main turns; the check runs before the user can be asked | med | no (rules 4 and 5 already say the agent repairs) |
| P4 | Make the verify card's paths consistent: NEEDS_SHAPE asks for its test files as paths, or `cardsNote` and `cardReports` skip a card that the needs map names under `verify:`. | phases/plan.js:231, :466, experts/cards.js:254 | 0 | 1-3 main turns in 3/4 runs | low | no |
| P5 | Skip plan readers with nothing to read. `script --phase plan` checks which of PRD.md, CLAUDE.md, AGENTS.md, ROADMAP.md, progress.md and memory.md exist and embeds the matching memory topicals' paths (lib/memory.js `matchTopicals`, with the feature text). plan.js starts the `memory` reader only when memory.md exists, and folds README into the code reader when no other doc exists. | phases/plan.js:166-187, experts/experts.js:2086-2090 | +20 | 15-26k (memory) plus up to 25k (docs) per plan | low | no |
| P6 | Fold `select-experts` into `synthesise`: the PLAN schema gains `experts` and `skills`, and the synthesis prompt gets the expert list. Code still merges add-only. | phases/plan.js:139-159, :239-263, :346-372 | -25 | 15-17k and one serial step per plan | med (the author picks who checks its plan; the review's recheck still adds) | no |
| P7 | One command before and one after each phase. `script --phase X [--plan P] [--light]` computes `available`, skills, the plan's effective experts and cards itself (no `list`, `skills`, `read`, no retyped experts, `available: []` for light). `finish --phase X --result <output> [--plan P] [--out <where>]` runs `present`, `record`, `ledger add` with `agents`/`tokens`/`durationMs` taken from the wrapper (`agentCount`, `totalTokens`, `workflowProgress` times) and, for tests, `code-confirm`. Keep the plan's `present --confirm plan_confirmed` as its own command on the user's acceptance. Move the repeated paragraphs (call once, ledger, completion notice, host refuses) to one shared file. | experts/experts.js, commands/{plan,tests,review,harvest,experts,build}.md | 120-160 md lines, +80 code | 8-12 main turns per phase, about 30 per Full feature by hand | med | no |
| P8 | Skip the experts check when the review already covers the same fingerprint: experts.md first runs `experts.js check`, or `prepare --delta` returns `upToDate` when `computeDelta` finds nothing changed and every effective expert's evidence has this hash; the command then records nothing new and goes on. | commands/experts.md, experts/experts.js:1349, commands/feature.md:51 | +10 | one experts pass, 82-98k, whenever no change follows the review | low | no (rule 29 still needs a review of the exact changes, which exists) |
| P9 | Stop recording review catches by hand (ledger.js already does it); read tests catches from the result (`changesMade`, `casesAdded`) in `ledger add`. | commands/review.md:60, commands/tests.md:64, experts/ledger.js:101 | -4 md, +15 code | 3-10 main turns per feature; no double count | low | no |
| P10 | Run the dependency audit inside `prepare` when the changed files hold a lockfile (`--deps`), and pass `deps` through `script --merge`. | experts/experts.js:1564-1633, experts/deps-audit.js, commands/review.md:16-18 | -3 md, +20 code | 2-3 main turns per review with a lockfile | low-med (network inside prepare, 120 s deadline) | no |
| P11 | Name a model for the plan and tests agents, as the build does: Sonnet by default for synthesise, select, plan experts, draft, critics, merge and tests experts, changed by an argument or an environment variable; the runnability critic on the reader model. | phases/plan.js, phases/tests.js, experts/experts.js:2086-2096 | +10 | on an Opus session about 70-110k for plan plus tests (Runs 1c/1d against 1/1b) | med (quality of synthesis) | no |
| P12 | Replace harvest's `existing` reader with code: `script --phase harvest` embeds the Gotchas, each topical's header and the `memory check` warnings; the `plan` reader reads the active plan, not every PLAN-*.md. | phases/harvest.js:74-112, experts/experts.js:2104 | -10 | one reader agent per harvest (est. 15-25k) | low | no |
| P13 | Share the duplicated phase-script logic: one `lane-guard` section for the expert-lane argument checks, one `questions` section for sorting, one card-heading matcher (use `nameRe` from the run) in tests.js and needs.js. | phases/{plan,tests,review}.js, lib/phase-shared.js, experts/needs.js | 40-60 | 0 | low | no |
| P14 | Feed the tests experts' cases into the merge as a second input (after P1), so they are deduped against the critics' gaps; critics still never see them. Optionally drop the `oracle-quality` critic when quality takes part, since its question is the quality reference's. | phases/tests.js:359-374 | +5 | dropping one critic: 11-28k per tests run | med (one fewer independent angle) | no |

### Looks redundant but is needed

- **The plan's structure check runs again at confirm** (experts.js:891). The user can edit the plan in the plan view
  after the workflow, and the run would refuse a broken map (rule 3; the refusal text names run-start).
- **`code-confirm` re-runs `testsCheck`, `checkMap` and `userStanding`** although earlier steps ran them. It is the
  one place where code writes `tests_confirmed`, and the file may have been edited since (rule 4, rule 8). P3 drops
  the earlier copy, not this one.
- **`confirmed_hash` and `confirmed_settings` both.** The hash says the plan is unchanged; the settings record says
  which run command, setup or expert changed and what the user saw, so code re-confirms changed tests but never
  confirms a changed goal, need or command (rule 8; experts.js:567-585, :611-631).
- **Writing the plan from the output file with `present`, never from the notice.** A 62 KB result lost 38 KB in the
  notice (plan.md:47).
- **The review recheck** (one small agent) can only add an expert and is the only stage that sees the real diff
  for experts nobody planned (rule 29, phase-shared.js:846-858).
- **Critics never see the expert cases** (tests.js:190-193). The independence is the reason for the critics; P14
  keeps it.
- **The skeptic pass** at review (phase-shared.js:1233-1266) and returning refuted findings (review.md:53).
- **Each phase reads its own command file**; P7 shortens them but each phase keeps its stops (rules 1, 2, 32).
- **Light tier still runs the critics and quality** (feature.md:38): the ledger catches at tests came from them.
- **`record` after the review** writes the evidence the commit gate reads (rule 29) and must stay a separate
  command from `git commit` (experts.md:21).
- **Asking each big question one at a time** with a hand edit after each (plan.md:55, rule 2).
- **The memory reader is needed when memory.md exists**; P5 only skips it when there is none.
- **`--delta` refusal when nothing changed** is right for a review that has no evidence yet; P8 only skips when
  every effective expert's evidence already has this hash.
