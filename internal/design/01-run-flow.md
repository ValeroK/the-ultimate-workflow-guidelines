## The unattended run (Workflow tool)

All paths are under `.cursor-plugin/ultimate-workflow/` unless they say otherwise. "Run 1" is the parse-price-fr run
(`/home/kv/uw-testrun/scrapper-tool-uw-parse-price-fr/.ultimate-workflow/run/run.result.json`: 56 agents, 817,662 tokens,
3 cards). "Run 1b" is swiss-price (`/home/kv/uw-testrun/scrapper-tool-run1b/.claude/worktrees/uw-swiss-price/.ultimate-workflow/run/run.result.json`:
63 agents, 946,825 tokens, 2 cards). "Run 1c" is a review-only resume (`/home/kv/uw-testrun/scrapper-tool-run1c/.ultimate-workflow/run/run.result.json`:
13 agents, 277,739 tokens). The token numbers per agent come from `workflowProgress` in these files.

### Files

| File | Lines | Comment + blank (approx.) | Purpose |
|---|---|---|---|
| phases/run.md | 124 | 65 (mostly blank lines between paragraphs) | What the main session does: confirm, run-place, run-start, one Workflow call, run-finish, resume |
| phases/run.js | 1385 | 338 | The Workflow script: cards, one review, fixes, one full suite, harvest, the result |
| lib/phase-shared.js | 1384 | 357 | Sections pasted into the phase scripts: build-loop (the card loop), review-range, schemas, cover-rule |
| phases/build.js | 116 | 46 | The by-hand build: its own `runSteps`, then `buildLoop` |
| experts/experts.js (sharedSections 2016-2037, assemblePhase 2044-2052, stageScript 2059-2157, runArgs 2167-2237) | 2560 | 631 | Builds the runnable script: pastes sections, embeds all args (cards, packs, skill texts) |

### How the script is built

- `sharedSections` reads the `@@section` blocks of lib/phase-shared.js, experts/cards.js, lib/confirm.js and lib/blocking.js, and makes `hold-words` from lib/holds.js ROWS (experts/experts.js:2016-2037).
- `assemblePhase` replaces each `// @shared <name>` line with its section (experts/experts.js:2044-2052). run.js pulls in 14 sections (phases/run.js:14-32, 233-240, 337, 1240).
- `stageScript` embeds every argument as one `EMBEDDED_ARGS` JSON line and writes `.ultimate-workflow/run/run.js` (experts/experts.js:2133-2151). For `run` it calls `runArgs` (experts/experts.js:2102), which builds each card's pack and preflight at run-start (experts/experts.js:2219), its briefs and review skills (2207-2213), and stores each skill text once in `skillTexts` (2192-2196).
- Run 1's staged script is 276 KB. The args alone: skillTexts 43 KB, cards 17 KB, planBriefs 7.7 KB, available 7.1 KB, protocol 2.4 KB. This is script text, not agent tokens.

### Step map

Main session, before the Workflow call (run.md):

- **run-place** (main session, plain Bash) - run.md:31. Reads git state. Writes nothing. One question to the user.
- **run-worktree + EnterWorktree** (main session, only for a new folder) - run.md:36-38. Writes a worktree, moves the plan. Rule 7.
- **run-start** (main session, plain Bash) - run.md:42-55.
  - Does: 1. refuses unclean folder, old git, missing identity, changed setup hash, links (rule 7, 8); 2. on resume saves uncommitted work to `uw/saved/...` (rule 7); 3. runs `setup:`; 4. takes the baseline with `verify.js --baseline` (rule 9, 33); 5. writes each card's pack and preflight; 6. stages run.js (`script --phase run`).
  - Starts: `verify.js --baseline` (the whole suite, one time), git, setup commands. No agents.
  - Writes: run.json, packs (`cards/<card>/context.md`), `.ultimate-workflow/run/run.js`.
- **Workflow call** (main session, once) - run.md:59.

Inside run.js. Every `runSteps` call is one agent whose only job is to write the given files, run the given node commands and copy each last JSON line (phases/run.js:183-217). Its model is the runner model (Haiku) only when every command matches `RERUN_SAFE` (phases/run.js:167-168, 193-194); otherwise it is the implementer model (Sonnet). A runner step with no JSON line runs one more time on Sonnet (phases/run.js:202-210). "Runner" below means such an agent.

Per card (`runCard`, phases/run.js:363-542; `buildLoop`, lib/phase-shared.js:334-795):

- **repair-input** (only when the preflight failed) - phases/run.js:367-374, 349-358. Agent uw-implementer (Sonnet), REPAIRED schema; then runner `pack`; then runner `loop-note` (repair-note). Rule 5.
- **warning** (one per new pack warning) - phases/run.js:377-382. Runner `notify --kind warning` (Sonnet: notify is not rerun-safe).
- **budget** (each card whose pack is over budget) - phases/run.js:383. Runner `notify --kind over-budget` (Sonnet). Run 1: 3 agents, 24,623 tokens. The same warning was already computed at plan time (experts/experts.js:745) and at run-start (preflight).
- **start** - phases/run.js:385. Runner `card-status running` (Haiku). Its answer is not read. Run 1: 3 agents, 24,474 tokens.
- **write-tests** - lib/phase-shared.js:341-356. Agent uw-implementer (Sonnet), WROTE schema. Prompt: `locate` + EXPERT_NOTE + `brief` (standing briefs and skill texts, phases/run.js:391-393) + env rule. Returns files, red or not, targetedCommand, notWritten. Rule 10 (passing tests are a finding). Run 1: 3 agents, 109,348 tokens.
- **repair-tests** (only when new tests pass first, not a verify card) - lib/phase-shared.js:391-415. Agent uw-implementer (Sonnet), WROTE. Same `locate`+`brief` prompt again. Rule 10. Run 1b: 37,307 tokens.
- **unproven-N** (one per test that still passes) - lib/phase-shared.js:407-410, via `flag` (377-382). One runner `loop-note` for EACH test, awaited in series. Run 1b: 10 agents, 91,734 tokens.
- **tests-before** - lib/phase-shared.js:419-420, phases/run.js:441-451. Runner: `test-guard snapshot` and `test-snapshot` (Haiku). Rule 12.
- **confirm-passed** (verify card, all tests passed first) - lib/phase-shared.js:449, phases/run.js:411-415. Runner: `verify --targeted-file` (Sonnet: GUARD-free verify is not rerun-safe). It runs the same tests that write-tests ran a minute before, on the same tree, only to leave a verify.js record.
- **attempt-N** - lib/phase-shared.js:538-570. Agent uw-implementer (Sonnet), BUILT. Same `locate`+`brief` prompt each round. Rules 11, 12, 13, 14, 21. Run 1: 2 agents, 70,592 tokens.
- **dispute-N** (flags) - lib/phase-shared.js:590-592, 753. One runner `loop-note` per dispute. Rule 13.
- **loop-N** - lib/phase-shared.js:603 (green), 651 (red). Runner `loop-step` (Sonnet). Rule 11.
- **diagnose-N** (red round) - lib/phase-shared.js:664-683. Agent uw-reviewer (session model), DIAGNOSIS or root-cause schema. Rules 11, 13, 14.
- **note-root-cause-N**, **note-N** (wiring) - lib/phase-shared.js:689, 774. One runner `loop-note` each. The wiring note is read by control flow (775); the root-cause note is not.
- **correct-tests** (first dispute with named tests) - lib/phase-shared.js:725-751. Agent uw-implementer (Sonnet), CORRECTED; then runner `test-guard check` + runner snapshot again (afterTester, 525-530). Rule 13.
- **decisions** - phases/run.js:499-501. Runner `decisions --declared` (Haiku). Rules 15-21.
- **repair-manifest** (broken manifest) - phases/run.js:505-514. Agent uw-implementer (Sonnet), BUILT; then runner decisions again. Rule 15.
- **commit** - phases/run.js:524-533, `commitStep` 88-116. Runner `card-commit` (Sonnet). On `outOfDate`: runner test rerun, then runner `card-commit --retried` (rule 24). Rules 12, 24, 31.
- **park** (any failure) - phases/run.js:291-320. Runner: `park` + `notify` in one step (Sonnet). Then **journal**. Rules 22, 23.
- **journal** - phases/run.js:322-334. Agent uw-implementer (Sonnet): runs `git diff --stat`, reads the card folder, writes 10 lines, runs `journal add` (and maybe `journal compact`). Run 1: 3 agents, 34,102 tokens.

After the cards:

- **blocked:status** - phases/run.js:602-612. One runner for all blocked cards (already batched).
- **settle:state** - phases/run.js:949-959. Runner `run-state` (Haiku). Rule 26 (waiting).
- **review:prepare** - phases/run.js:991. Runner `prepare` > file, then `node -e` prints a short line (Haiku).
- **review** (`reviewRange`, lib/phase-shared.js:1022-1299). Agents: recheck uw-explorer (Sonnet, 1049-1067); core lenses (all four, or correctness + security at 600 changed lines or less, phases/run.js:993-996); one agent per reviewing expert; one refute agent (uw-reviewer). Each lens prompt gets the protocol, skills and `reviewRecord()`. Run 1: 6 agents, 159,595 tokens (recheck 29,763 found nothing to add). Rule 30.
- **review:record** - phases/run.js:1000. Runner `record --stage review` (Sonnet). Its answer gives the dismissals (markDismissed, 1011-1025). Rule 30.
- **review:paths** (absolute paths in findings) - phases/run.js:1108-1114. Runner `run-paths`.
- **review-fix** per file group - phases/run.js:1131-1169, `fixInLoop` 634-678. Runner `fix-before` (Sonnet), agent uw-implementer fix (Sonnet, BUILT), runner `loop-step` (Sonnet), [root-cause agent uw-reviewer + runner note when asked], runner `fix-after` (Sonnet). Rules 11, 15-20, 27. Run 1: 2 groups, 8 agents, 64,836 tokens; only 29,991 of them were the two fix agents.
- **review-fix:commit** - phases/run.js:1172-1187. Runner `card-commit` (Sonnet); on failure runner `fix-hold`. Rule 24, 27.
- **review-fixups** (`checkFixes`, phases/run.js:1074-1083): runner prepare, the raising experts again (Run 1: quality 26,492 + developer 33,233), runner record. Rules 12, 25.
- **full-suite:run** - phases/run.js:798-801. Agent uw-implementer (Sonnet) with its own prompt, only to run `verify --full`. Run 1: 9,727 tokens.
- **full-suite:proof** - phases/run.js:809. Runner `full-record` (Haiku). The verdict comes from here, not from the agent above (808). Rule 27, 33.
- On failure: one more full run (836-843), runner `loop-step --full-run` (848), diagnosis agent uw-reviewer (856-859), `fix-before`, `fixInLoop`, `fix-after`, `card-commit`, `checkFixes`, and the full run again (877-935). Rules 11, 14, 25, 27.
- **review-final** (`recordWhole`, phases/run.js:1028-1034, 1204-1216): runner prepare, then a SECOND runner record. Run 1: 19,886 tokens.
- **harvest** - phases/run.js:1246-1251. Agent uw-harvester (session model), PROPOSALS. Rule 26, 32.
- **harvest:branch** - phases/run.js:1255. Runner `harvest-branch` (Sonnet).
- **settle:hold-review** (blocking finding open) - phases/run.js:1264-1271. Runner `run-state --hold-review`. Rule 30.
- **settle:record** - phases/run.js:1279-1282. Runner `run-state --record` (Sonnet).
- **stopped:notify** (`tellStop`, called 4 times, sends once) - phases/run.js:268-278.
- **finished:notify** - phases/run.js:1354. Runner `notify --kind finished` (Sonnet).

Main session, after the Workflow call:

- **run-finish** (plain Bash) - run.md:93-95. Writes run.result.json, report.md, the `## Run status` block, a plan commit, the ledger row. No agent.
- **notify fallback** (only when no finished line) - run.md:97. **PushNotification** - run.md:99.

### Where Run 1's tokens went (56 agents, 817,662 tokens)

| Kind | Agents | Tokens | Share |
|---|---|---|---|
| Runners: only run node commands and copy a JSON line | 37 | 328,897 | 40% |
| Writers: write-tests 3, attempt 2, review-fix 2, journal 3 | 10 | 244,033 | 30% |
| Review: recheck, 2 lenses, 2 experts, refute; fixups 2 experts | 8 | 219,322 | 27% |
| Harvest | 1 | 25,402 | 3% |

- A runner costs 8,060 to 12,127 tokens (average 8,889), whatever it runs: the floor is the agent's own system prompt and tools. Only 14 of the 37 ran on Haiku; 23 ran on Sonnet because `loop-step`, `notify`, `card-commit`, `record`, `fix-before`, `fix-after`, `harvest-branch` and `run-state --record` are not in `RERUN_SAFE` (phases/run.js:167).
- Runners by step in Run 1: budget 3 (24,623), start 3 (24,474), tests-before 3 (26,209), loop-step 4 (32,948), decisions 3 (28,132), card-commit 4 (34,728), confirm-passed 1 (9,053), settle:state 1 (8,407), prepare 3 (26,172), record 3 + settle:record 1 (42,262), fix-before 2 (17,507), fix-after 2 (16,740), full-suite:run 1 (9,727), full-record 1 (8,306), harvest-branch 1 (10,289), finished:notify 1 (9,320).
- Run 1b: 45 of 63 agents were runners, 411,525 tokens (43%). Ten of them were `unproven-1..10`, one `loop-note` each (91,734 tokens).
- Run 1c (review only): 6 of 13 agents were runners (52,169 tokens).
- Card 1 of Run 1 went green in one round and used 9 agents, 160k tokens; 6 of them were runners (51k). The verify card v1 wrote 2 tests that passed at once and used 8 agents, 100k tokens; 6 of them were runners (52k).

### Redundant work at run time

1. **An agent per command step.** 37 of 56 agents in Run 1 only ran node commands (table above). Many come in runs of adjacent steps with no agent and no real decision between them:
   - budget -> start (phases/run.js:383-385): 2 agents per card back to back.
   - tests-before -> confirm-passed (lib/phase-shared.js:420, 449): 2 runners in a row for a verify card.
   - loop-N (green) -> decisions -> card-commit (lib/phase-shared.js:603, phases/run.js:501, 526): 3 runners in a row on every green card. Run 1: 8 agents, about 72k.
   - review-fix: loop-N -> fix-after -> next fix-before (phases/run.js:661, 1143, 1135): 3 runners between two fix agents.
   - review-fixups:record -> full-suite:run -> full-suite:proof -> review-final:prepare -> review-final:record (phases/run.js:1080, 798, 809, 1029, 1032): 5 command agents in a row when the suite passes. Run 1: 49,233 tokens.
   - harvest:branch -> settle:record -> finished:notify (phases/run.js:1255, 1281, 1354): 3 runners in a row. Run 1: 28,011 tokens. run-finish runs right after in the main session as plain node, with no agent cost.
2. **A runner for each flag.** `flag` sends one `loop-note` per item, in series (lib/phase-shared.js:377-382, 407-410, 590-592). Run 1b: 10 agents, 91,734 tokens, for 10 one-line notes. Nothing reads these notes before the report.
3. **A notice computed three times.** The over-budget warning is computed at plan time (experts/experts.js:745), again by run-start's preflight (experts/experts.js:2219), and then each card starts an agent to write it (phases/run.js:383). In Run 1 the text was the same for all 3 cards (report.md:31-33).
4. **The same tests run twice on the same tree.** For a verify card, write-tests runs its tests, then `confirm-passed` runs the same targeted tests again with no change between, only so that verify.js leaves a record (lib/phase-shared.js:447-449, phases/run.js:411-415). In Run 1 the v1 card also asked for the whole unit suite, ruff and mypy, which the end full run (with `check_command`) runs again (Run 1 log line "card v1: Verify. Run the full unit suite ...").
5. **An agent only to run the full suite.** `full-suite:run` is a Sonnet agent with its own prompt (phases/run.js:798-801). Its answer decides nothing: the record that the next runner reads decides (phases/run.js:808-819).
6. **Three `record` calls and three `prepare` calls for one review.** Run 1: review:record, review-fixups:record, review-final:record and their 3 prepares (61,880 tokens). The final record supersedes the first two when fixes were committed (phases/run.js:1204-1215). `recordWhole` does prepare and record as 2 runners (phases/run.js:1029-1032), though the lane file does not depend on prepare.
7. **The same brief and skills sent to every writer of a card.** `brief` holds the standing briefs and all chosen skill texts (phases/run.js:391-393). It goes to write-tests, repair-tests, each attempt and repair-manifest. For card 1 of Run 1 that is about 38.6k characters (~9.7k tokens: briefs 4.9k chars, skills failure-handling, python-craft, surgical-change, simplification, engineering-principles, test-craft 33.7k chars). Card 2, a CHANGELOG line, got ~24.5k characters twice. The test writer gets the code skills, and the code writer gets test-craft.
8. **Context pack ~42k against a 15k budget.** Run 1's pack for card 1 (`cards/1/context.md`) lists `CHANGELOG.md` whole: 159,028 bytes, about 40k tokens. The plan cited it with line hints (`CHANGELOG.md (~1773, ~2305)`, PLAN line 38), but a cited document is "required" for every card when the plan has no `### Card <name>` sections (lib/pack.js:26-28, experts/autopilot.js:224-229). Cards 1 and v1 do not touch the changelog. Every writer is told to read the pack "and every file it lists" (phases/run.js:395).
9. **Recheck on every run review.** The recheck (uw-explorer, implementer model) reads the whole diff: 29,763 tokens in Run 1, 30,218 in Run 1b, 34,381 in Run 1c, and in all three runs it added nothing. The experts were chosen at plan time from the same paths.
10. **The journal agent re-reads git.** Each card ends with an agent that runs `git diff HEAD~1 --stat` and reads the card folder to write 10 lines (phases/run.js:322-334): 34,102 tokens in Run 1. The implementer of the card had all of that in context. The journal of the last card is read only by the harvest, which reads the diff and the log itself (phases/run.js:1247).
11. **Loops that re-read state.** These are cheap and in JS: `nextReady` scans all cards on each call (phases/run.js:575-591), and `waitingFor` runs 3 times (941, 963, 1238). The one costly re-read is `prepare`: each call selects skills again and saves an answer "too long for the command runner to copy" (phases/run.js:221-223, 987-988), so each call needs a `node -e` wrapper.

### Duplicated logic across files

- **runSteps twice.** build.js:84-95 and run.js:183-217. The build copy has no AUTH, no runner model, no retry. It also numbers the commands after the file writes (build.js:87 `i + files.length + 1`), while run.js numbers both lists from 1 (run.js:184, 189).
- **The standing-brief text twice.** build.js:60-71 and run.js:391-393 build the same "STANDING BRIEF ... SKILLS" block in slightly different words.
- **The rule 11 loop twice.** The card loop (lib/phase-shared.js:533-778) and `fixInLoop` (run.js:634-678) each call loop-step, run the root-cause step, keep `approach`/`analysis` and build `retryNoteOf`. The full-suite path adds a third partial copy (run.js:846-863: loop-step, root cause, note).
- **How to run tests, told in four places.** `targetedRule` (lib/phase-shared.js:130), the attempt prompt (lib/phase-shared.js:541-548), `FIX_RULES` (run.js:361) and `testsOfRepos` (run.js:57-66).
- **Prepare + record, three paths.** `reviewAndRecord` (run.js:989-1004), `recordWhole` (run.js:1028-1034) and the held-review replay (run.js:1088-1097).
- **The identity of a finding.** Written as a string key in six places: run.js:1052, 1065-1066, 1207, 1228, 1266, and in markDismissed's match (run.js:1016).
- **Which commands may run twice.** `RERUN_SAFE` is a hand list of subcommand names in run.js:167, apart from the commands it describes in experts/experts.js and experts/autopilot.js.
- **covers.** lib/phase-shared.js:1348-1368 and experts/cards.js `covers`, held equal by a test (lib/phase-shared.js:1346-1347). This is already known.

### Complexity hotspots

- `buildLoop`, lib/phase-shared.js:334-795: 462 lines, one function. It holds the test step, the rule 10 repair, the verify-card short cut, the round loop, the env stop, the tester pass and the wiring note. It has 12 local mutable variables (`round`, `last`, `diagnosis`, `redHash`, `analysing`, `failedApproach`, `analysis`, `notedRound`, `correction`, `testerRan`, `guarded`, `choices`).
- `reviewRange`, lib/phase-shared.js:1022-1299: 278 lines.
- `runCard`, run.js:363-542: 180 lines. Its `loopOpts` object alone is 60 lines (400-459).
- `fullSuiteCheck`, run.js:790-936: 147 lines. It calls itself, and it sets `fixesCommitted` and `toCheck` and calls `checkFixes`, which are declared 100 lines later (run.js:928-933, 1042-1043). The full-suite step and the review step share state through these globals.
- The script top level after the cards, run.js:938-1385: about 450 lines of top-level code with no function. It has 41 module-level `let` or empty `const` values, and `stoppedBecause` is assigned at 20 places.
- The final result text, run.js:1292-1385: nested ternaries over `reviewed`, `notReady`, `agentCommitted`, `checkIncomplete` (run.js:1317-1327, 1345-1351).
- The token count: `totals.tokens` counts only agents started through `ask` (run.js:131-135). The review agents call `agent` directly (lib/phase-shared.js:1031-1035), so their tokens are missing from `totals`. The report uses the Workflow total instead, so nothing is wrong yet, but the field misleads.

### Refactor candidates

Savings are for Run 1 unless a run is named. One runner is about 8.5-8.9k tokens.

| id | change | files | est. lines saved | est. tokens saved per run | risk | rule change? |
|---|---|---|---|---|---|---|
| R1 | Queue fire-and-forget commands (the `loop-note` flags of rules 10, 11 and 13, the test-record note, the repair-note, the root-cause notes) and send them with the next runner step that must run anyway. Send all flags of one step as one command. Keep the wiring note on its own, because control flow reads it (lib/phase-shared.js:775). | lib/phase-shared.js, run.js | 10-20 | Run 1b: ~92k (10 agents); 0-17k on a clean run | low | no: each note is still written, and it stays in the result when its write fails |
| R2 | run-start writes the over-budget and pack-warning notices when it builds the packs. Delete the per-card `warning` and `budget` steps (run.js:376-383). | run.js, experts/experts.js (runArgs) or autopilot run-start | 8 | ~25k (3 agents) | low | no |
| R3 | One compound command `card-close`: loop-step green, then decisions, then card-commit only when decisions has no major and no broken manifest. It prints one JSON line with the three parts. The script keeps every branch it has today (repair-manifest, park for a major decision, rule 24 retry). | run.js, lib/phase-shared.js, experts/autopilot.js | 0 net (moves logic) | ~43k (5 agents) | med: card-commit cannot run twice, so the step stays on Sonnet, and each part's failure text must stay distinct | no, if rules 15-21 and 24 decide the same way |
| R4 | Put confirm-passed in the tests-before step, or let write-tests run its tests through `verify --targeted-file` and only check the record. This removes the second run of the same tests on the same tree. | lib/phase-shared.js, run.js | 5 | ~9k per verify card, plus one test run | low | no |
| R5 | Drop the journal agent. Add a `lessons` field (at most 10 lines) to BUILT and WROTE and write it with `journal add` in the close or park step. Smaller version: skip the journal of the last card, which only the harvest reads. | run.js, lib/phase-shared.js | 15 | ~34k (3 agents); smaller version ~11k | med: lessons come from the implementer and not from a second reader | no |
| R6 | Move harvest-branch, `run-state --record` (and `--hold-review`) and the finished notice to `run-finish`, which the main session already runs as plain node after every run. The script returns the proposals and the texts. This also replaces the notice fallback of run.md:97. | run.js, experts/experts.js, run.md | 30 (run.js) + 4 (run.md) | ~28k (3 agents) | med: these steps now need run-finish to run, but run.md already requires it | no (rule 26 unchanged) |
| R7 | Run the full suite through `runSteps`: `verify --full --json` and `full-record` in one runner, with a long-timeout line in the prompt. The diagnosis reads verify.log rather than an output the agent copied. On a pass, put recordWhole's prepare and record in the same step. | run.js | 15 | ~26k (4 agents become 1-2) | low-med: the full run is long, and the runner must wait for the background command | no: the record still decides (rule 27) |
| R8 | One compound `fix-step` in the fix loop: loop-step, and when the loop has ended, fix-after, and then fix-before of the next group. | run.js, experts/autopilot.js | 10 | ~25k (3 agents); Run 1b ~42k (5) | med: fix-after must run only when the loop ended, and its `--unresolved` flag comes from loop-step | no (rules 11, 15-20, 25, 27 unchanged) |
| R9 | Join the remaining adjacent pairs: settle:state + review:prepare (one repository), review:record + the first fix-before, and prepare + record in recordWhole and in the held-review replay. Or let `record --range` fingerprint the range itself, so that no prepare is needed only for the record. | run.js, experts/experts.js | 10 | ~26k (3 agents) | low | no |
| R10 | Add a small `uw-runner` agent (tools Bash and Write, a short definition) for runSteps, in place of uw-implementer (3.1 KB definition, 6 tools). Move the commands that are truly safe to run twice (fix-before, a notify that skips duplicates) into RERUN_SAFE, so that they run on Haiku. Take RERUN_SAFE from a table next to the commands. | agents/, run.js, experts/experts.js | 0 | not measured: maybe 1-2k per runner (~40-70k), and Haiku pricing for more of them. Measure one run first | low (a new agent type needs a host restart) | no |
| R11 | Send briefs and skills by role: test-craft and the quality brief to write-tests and correct-tests, the developer brief and code skills to the attempts. | run.js, experts/experts.js (runArgs) | 5 | ~4-6k per writer agent, so ~20-30k | med: test quality | no |
| R12 | Pack: when the plan cites a document with line hints, give the range and not the whole file. A cited document that no card section, test or path names is a pointer even when the plan has no per-card sections (lib/pack.js:26-28). This belongs to the pack area; it is listed here because it set Run 1's packs at 42k against 15k. | lib/pack.js, experts/autopilot.js | 5 | up to ~40k per writer that reads the pack (not measured: agents may not read all of it) | low-med | no |
| R13 | One `run-steps` section in phase-shared, used by build.js and run.js, with options for AUTH and the runner model. One "standing brief" builder for both. | lib/phase-shared.js, build.js, run.js | 25 | 0 | low | no |
| R14 | Split the run.js top level after the cards into functions (settle, review+fix, full suite, harvest, result) that return values, in place of the 41 module-level flags. `fullSuiteCheck` returns what it committed rather than setting `fixesCommitted`/`toCheck`. | run.js | 0-40 | 0 | med (control flow) | no |
| R15 | Plan side, not this area: no verify card whose only content is "run the full suite and the checks" when the plan has `check_command`, because the end full run does exactly that. | plan phase | 0 | one card (~100k in Run 1's v1: 8 agents) | med | possibly: check it against the rule on verify cards |

Taken together, R1-R9 remove about 20 of Run 1's 37 runners, about 180k tokens (22%), with no rule change.

### Looks redundant but is needed

- **AUTH in every runner prompt** (run.js:153-155). Without it the S0 agents refused to commit.
- **The runner copies the JSON line, and code never trusts what an agent says it did** (run.js:20-24). A refactor may merge runner steps, but the answers must still come from the command output.
- **Steps that cannot run twice stay on the implementer model** (run.js:190-194). A wrong copy of a successful commit could not be recovered.
- **The retry on Sonnet when a Haiku runner printed no JSON** (run.js:200-210). In Run 1 and Run 1b `stepsRunAgain` was empty, but a long line can be copied wrongly.
- **full-record after the full run** (run.js:808-819). The agent's pass is not proof (rule 27). R7 keeps this and only removes the extra agent.
- **The second full run before a diagnosis** (run.js:836-843). It tells an UNSTABLE test from a real failure.
- **fix-before and fix-after around every fix** (run.js:705-720). Git, not the agent, says what a fix changed (rules 15-20, 25, 27, run.md:65). R8 merges the steps but keeps both reads.
- **The experts check of the fixes, also when a fix changed only tests** (run.js:1074-1083, 1179, 932). Rule 12 (the final review checks each changed test) and rule 25 (a review checks the fix of the full run). In Run 1 it cost 59,725 tokens for test-only fixes; it narrows to the experts who raised the findings already.
- **tests-before** (lib/phase-shared.js:419-420). Rule 12 needs the record of the tests as written.
- **decisions before card-commit** (run.js:499-519). Rules 15-21. R3 merges the steps but keeps the order.
- **loop-step on a green round** (lib/phase-shared.js:603). It closes the loop record, and `--noted` checks the wiring note. R3 keeps it inside card-close.
- **One fix agent per file with all of that file's findings** (run.js:1130-1131). Two reviewers who found one gap used to get two agents.
- **park and notify in one step** (run.js:302-309). This is already batched. The notice must come when the park happens.
- **The journal for a card that has later cards** (run.js:322-334). Later cards read it in their pack (experts/autopilot.js:240). R5 changes where its text comes from, not whether it exists.
- **The baseline full run at run-start** (run.md:53). Rule 9.
