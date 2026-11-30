## Run commands (experts/autopilot.js and its lib modules)

All paths are under `.cursor-plugin/ultimate-workflow/` unless they start with `phases/` or `/home`. Line numbers are of
the working tree on branch uw/fix/verify-passes-first (2026-11-30). Git and file counts are static counts from the code,
not measured. Agent and token numbers are measured, from the Run 1 output files (`run.result.json`).

### Files

| File | Lines | Comment + blank (approx) | Purpose |
|---|---|---|---|
| experts/autopilot.js | 3,679 | 893 | Every command of the unattended run that touches git or files (31 commands plus `journal add/compact`), and the run report. |
| lib/manifests.js | 1,066 | 133 | Rule 15: strict readers for 13 manifest formats, and the compare that finds new packages, sources, forced versions. |
| lib/risks.js | 260 | 54 | Rules 16, 17, 19: sensitive file kinds, data-removal words, rollback-function ranges, URL hosts. |
| lib/save-work.js | 218 | 60 | Rule 7: save the run folder's uncommitted work to `uw/saved/<feature>-<n>` and put files back. |
| lib/run-folder.js | 130 | 36 | Rule 7: the one reader of `folder`/`branch` in run.json; `folderRefusal` for every run command. |
| lib/run-rules.js | 118 | 50 | Pure helpers: experts narrowing, short park reason, `git apply` conflict text, card tokens, resume object. |
| lib/repos.js | 107 | 35 | The `repos:` header of a plan of several repositories. |
| lib/folder-links.js | 93 | 28 | Rule 7: folder links that leave the run folder for another checkout. |
| lib/test-guard.js | 93 | 24 | Counts of tests, asserts and skips (autopilot uses `count` only, autopilot.js:3451). |
| lib/links.js | 93 | 22 | Broken links in memory files. Not used by autopilot.js. |
| lib/pack.js | 86 | 27 | Pure size, budget and drop logic of a context pack. |
| lib/held-edits.js | 80 | 21 | `held-edits.json`: uncommitted files no commit may take (fix edits, files there before a fix). |
| lib/holds.js | 59 | 18 | The table of rules 1-33 (`ROWS`, `KIND_RULES`, `rowOf`). |
| lib/git-fs.js | 57 | 19 | `git()`, `real`, `who`, `worktreesOf`, `lstatOrNull`, `pruneEmpty`. |
| lib/blocking.js | 13 | 9 | Rule 30: which finding blocks. |

### Step map

The order is the order of a first run. Every command prints one JSON line (autopilot.js:3659-3669). In a run the
workflow script cannot run a command, so each command line is run by a "runner" agent (phases/run.js:183-217). Each
runner agent costs about 8-10k tokens, whatever the command (Run 1 labels: `1:start` 8,060 on Haiku, `1:commit` 8,396 on
Sonnet).

- **run-place** (feature.md, before a first start)
  - Reads: the plan, `active.json`, `git worktree list` (autopilot.js:2619-2651).
  - Does: 1. checks the plan file name (planFileOf, 1714). 2. lists uncommitted files (dirtyFiles first start, 2624). 3. reads the active mark. 4. recommends `here` or `folder`.
  - Writes: nothing.
  - Starts: git status, worktree list, rev-parse.
  - Rules: 7 (advice only).
- **run-worktree** (feature.md, when the user picks a new folder)
  - Reads: the plan, its confirmation (2577), `git worktree list` (insideHome, 2545).
  - Does: 1. refuses a bad branch name, a folder or branch that exists (2572-2583). 2. `git worktree add -b uw/run/<feature>` (2588). 3. copies the plan, deletes the original only when it is untracked and byte-equal (movePlan, 2605-2611). 4. in Claude Code adds `.claude/worktrees/` to info/exclude (2554-2560).
  - Writes: a worktree, a branch, the plan copy, info/exclude.
  - Rules: 1 and 8 (plan must be confirmed), 7 (deletes nothing, refuses existing folder).
- **run-start** (feature.md; also `--resume`, `--resume-card`, `--accept`, `--take-over`). startRun, 2881-3196, 322 lines, 40 return points.
  - Reads: the plan about 12 times plus once per card in stageScript (2892, 2895, 2904, 2995, 3002, 3091, 3106, 3149, 3163, 3167, and setStatus per pending card at 3153-3156, each a read and a write); run.json 2 times in the same function (3079 and 3181) plus once in folderRefusal; baseline records; memory files.
  - Does: 1. old git (2885). 2. run folder check (2888). 3. confirmation (2892). 4. needs map (2895). 5. plugin is another checkout (2897). 6. other active run (2898). 7. git author in each repository (2901, 2921). 8. setup command confirmed (2906-2908). 9. repository checks and uncommitted files (2916-2951). 10. on resume: merge or rebase in progress, proof that the folder is the run's own, save safety (2958-2974). 11. `verify.startRecord` (2977). 12. switch or create the run branch (2979-2993). 13. confirmation again on the run branch (2995). 14. resume of one card: dropped card, held branch (3001-3017). 15. save uncommitted work to a side branch (3020-3029, saveRunWork 2782). 16. `.gitignore` line, committed (3030-3036). 17. branches in other repositories (3038-3047). 18. folder links again (3051). 19. setup command per repository, links and dirty check after each (3056-3069). 20. last dirty check on resume (3070-3076). 21. baseline per repository: verify.js --baseline, or kept record plus the check command (3083-3104). 22. resume: unpark or re-run within the plan, acceptDecision, resume notice (3109-3146). 23. code re-confirms a stale test plan (3149-3152). 24. cards with no status become pending (3153). 25. writes args, memory warnings, run.json, active marks; resets desktop-notices (3157-3191). 26. stageScript builds `run.js`, which runs `pack` for each card (preflight) (3192-3194).
  - Writes: run branch(es), `.gitignore` commit, `uw/saved/*` branch, saved.json, run.json, active.json (each repository), run.args.json, memory-warnings.json, the plan (statuses, confirmation), `run.js`, context.md per card.
  - Starts: `node hooks/verify.js --baseline` (full suite) per repository unless a record is kept (2740-2764); `--check-only` for the check command (2767); the plan's `setup:` shell command (3060). About 30-40 git processes.
  - Rules: 1, 8 (confirmation, code re-confirm), 7 (all the start stops and the side-branch save), 9 (baseline), 33 (check command tried), 23 (dropped cards and dependents), 31 (memory warnings recorded).
- **pack** (inside run-start via experts.js:2219; again in phases/run.js:355 after an input repair; dry at plan time, experts.js:743)
  - Reads: the plan, every cited doc (size only), AGENTS.md, CLAUDE.md, every memory/*.md (matchingTopicals, 161-169), `git log` of a parked branch on resume (writeParkedMd, 491).
  - Does: 1. plan sections that every card needs (203). 2. the card's own section and test section (204-217). 3. cited docs: `required` or `pointer` (227-232, lib/pack.js:630). 4. topicals, handoffs of dependencies, journal (233-243). 5. assemble with the budget (264).
  - Writes: cards/<card>/context.md.
  - Rules: 5 (missing input fails the preflight; the script repairs once, run.js:349-358).
- **card-status** (run.js:385 `start`, run.js:605 `blocked by`)
  - Reads/writes: the plan (read 2, write 1).
  - Starts: one runner agent per card (`1:start`, 8.1k tokens).
  - Rules: 23 (blocked by).
- **notify** (run.js:381 warning, 383 over-budget, 306 parked, 274 stopped, 610 blocked, 1354 finished; run-start resume notice 3145)
  - Reads: the reason file.
  - Does: appends notifications.md and .jsonl; a desktop notice only for needs-decision, stopped, finished, once per card and kind, at most 10 (991-1046).
  - Starts: one runner agent for each warning and each over-budget notice. In Run 1 all three cards were over budget: three `budget` agents, 24,623 tokens, to append one line each to a file.
  - Rules: none (it only tells).
- **test-snapshot** (run.js:442, with the test-guard snapshot in `tests-before`)
  - Reads: the plan; `git diff`, `ls-files`, `cat-file` per test file.
  - Writes: cards/<card>/tests-written.json.
  - Rules: 12 (the tests as the build wrote them, so later changes are found).
- **loop-step** (phase-shared.js:312-321, once per round of a card or a fix)
  - Reads: loop.json; `verify-failed.json` of each repository (takes it away, 3288-3303); the plan when `--plan`; testFingerprint per repository (a full `workingChanges`, about 5 git processes).
  - Does: judges the round: resolved, continue (with `analyse`), or decision (3341-3401).
  - Writes: loop.json.
  - Rules: 11 (names compared, root-cause step, 5 unreadable rounds), 22 (the hash the script compares, run.js:284).
- **loop-note** (phase-shared.js:328-332; flags of rules 5, 10, 11, 12, 13, 14)
  - Reads/writes: agent-decisions.json, read whole and written whole each time, not atomically (3404-3417).
  - Starts: one runner agent per note. In Run 1b rule 10 flagged 10 tests: `1:unproven-1` to `1:unproven-10`, ten agents, 91,734 tokens (9.7% of that run), one line each.
  - Rules: 5, 10, 11, 12, 13, 14 (LOG_RULES, 3268).
- **decisions** (run.js:500, again at 511 after a manifest repair)
  - Reads: the plan (approved lines only, 1231); `git diff --name-status`, `ls-files` per repository; `git show HEAD:<file>` per changed file; `git grep` per new host; `ls-tree` and `ls-files` once (filesOfRun, 1238); the declared choices file.
  - Does: judges rules 15-21 and the function rule for each changed file (1299-1442); reads manifests (lib/manifests.js compare) and migrations (lib/risks.js).
  - Writes: decision-notes.json, files.json (`ignored`), cards/<card>/decisions.md.
  - Starts: one runner agent (Haiku, 9.4k).
  - Rules: 15, 16, 17, 18, 19, 20, 21, function rule; the level comes from `rowOf(rule).run` (1283).
- **card-commit** (run.js:526 through commitStep, run.js:88; also each fix commit)
  - Reads: run.json (folderRefusal), the plan about 9 times (cardOf, otherRepos, leftOutOfCommit x2, placesOf, and inside commitEvidence: testsPart, confirmationPart, effectiveExperts, volatileExcludes), test records, held-edits.json, artifacts record.
  - Does: 1. extra-files list read first (1846). 2. branch check (1853). 3. other repositories: branch, mixed held edits, G7 records (1856-1890). 4. the commit gate `commitEvidence` + `commitGate` (1896-1898); `workingChanges` runs twice here (once in commitEvidence, once in testsEvidence through testFingerprint, experts.js:1861-1866). 5. memory index rebuild (1912-1919). 6. sort the work again after the gate (1925). 7. broken manifest refusal (1929-1934). 8. on `--retried` the whole decisions check again (1937-1941). 9. delete test artifacts, unstage (1945-1950). 10. verify card with no file (1951-1961). 11. commit other repositories, then the main one with the plan (1971-1999). 12. test changes from the staged diff (1968-1991). 13. plan fields up to 4 writes (1986-2009). 14. handoff (2012). 15. extra files record (2014).
  - Writes: commits, the plan, test-changes.json, extra-files.json, files.json, decision-notes.json (commit notes), handoff.md, the commit stamp.
  - Starts: one agent on the implementer model (not rerun-safe, run.js:167). No test run (it reads records); the script runs the tests again for the rule 24 retry (run.js:101-108). About 30 git processes.
  - Rules: 24 (refusals and the one retry), 28 (G7 in a run is a stop), 12, 15 (broken manifest), 25, 31, 1 and 8 (confirmation part), 29/30 deferred to the final review (`deferExperts`).
- **handoff** (inside card-commit, 2012; also a command)
  - Reads: `git diff --name-status` and the full diff of the range, decisions.md.
  - Writes: cards/<card>/handoff.md.
  - Rules: 21 (minor choices passed on); missing claims are a note.
- **journal add / compact** (run.js:322-334, run by the journal agent)
  - Reads/writes: journal.md.
  - Starts: the journal agent itself (implementer model, 10.9k-19.2k per card), which runs `git diff` and the command.
  - Rules: none.
- **park** (run.js:291-320, with notify in the same agent)
  - Reads: run.json (folderRefusal), the plan, `rev-parse` per name try and repository (1563), work files, artifacts, files.json.
  - Does: commits the work with a temporary index (commitOf, 374), makes the branch, puts the files back (putBack, 651), writes parked.md and plan fields, commits the plan (1550-1620).
  - Writes: `uw/parked/<feature>/<card>[-n]` in each repository, parked.md, the plan (parked, status, decision) and its commit, files.json, held-edits.json.
  - Rules: 21 (needs-decision), 22 (the caller compares reasons), 7 (deletes only unchanged test artifacts).
- **run-state** (run.js:950 `settle:state`; 1270 `--hold-review`; 1281 `--record`; harvestBranch 2168 `intend`)
  - Reads: run.json; the head of each repository; for read mode: held edits, fullProven per place (a full fingerprint), the flag records (reviewRecordLines, 3559).
  - Does: four jobs in one command: read, intend a harvest name, hold a review, record (2057-2108).
  - Writes: run.json; review-held-lane.json.
  - Rules: 26, 27 (fullOwed, held edits), 30 (saved review replay).
- **fix-before / fix-after / fix-hold / run-paths** (run.js:705-726, before and after each fix of the review and of the full run)
  - Reads: the plan, fix-before.json, run.json (runFilesOf, 740), git status, held-edits.json; fix-after also runs the decisions check on the changed files (831).
  - Writes: fix-before.json, held-edits.json, decision-notes.json, files.json.
  - Starts: one runner agent each. Run 1: 2 `tree-before` and 2 `tree-after` (34,247 tokens); Run 1b: 3 and 3 (51,561).
  - Rules: 25 (outside files), 27 (major in a repair stops, held edits), 15-20 through decisions.
- **full-record** (run.js `full-suite:proof`)
  - Reads: verify.json and a fingerprint of the tree.
  - Rules: 27, 28.
- **harvest-branch** (run.js:1255)
  - Reads: run.json 2 times (2121, and again inside runState intend, 2059), the proposals, files at the tip.
  - Writes: run.json, commits on `uw/harvest/<feature>` from a temporary index.
  - Rules: 32 (proposals reach memory only on a branch the user merges).
- **unpark** (inside run-start --resume --accept, 3126; also a command)
  - Reads: the held branch, every repository's dirty files, the parked patch.
  - Does: works out every restore with a temporary index before writing any (517-557, 1645-1657).
  - Rules: 7 (unsafe restore stops, old git).
- **drop-card**, **commit-plan** (by hand)
  - drop-card: clears plan fields, blocks dependents, writes dropped.json, commits the plan (1677-1711). Rule 23.
  - commit-plan: runs the commit gate on the plan alone (1732-1757). Rules 8, 31.
- **run-finish** and **run-report** (feature.md after the Workflow call)
  - Reads: the Workflow output, active marks, run.json (3228; and twice more inside the report: oldFailures 2326, planNotes 2274), the plan, every run record, the ledger (3251, all rows to count catches).
  - Does: removes the active marks, writes report.md, adds a ledger row, writes and commits the Run status block.
  - Writes: run.result.json, report.md, ledger.jsonl, the plan and its commit.
  - Starts: `git for-each-ref` twice for the same list (openHarvestBranches, 2500), fullProven, commitPlan.
  - Rules: the report lists the notes of 1, 7, 8, 9, 10, 12, 15-21, 25, 27, 30, 31, 33.

**Counts for one run (Run 1: 3 cards, 2 review fixes, single repository).** Static estimate from the code.

| What | Count per run | Where most come from |
|---|---|---|
| git processes | about 300 | card-commit about 30 each, run-start 30-40, loop-step and fix steps about 5-12 each |
| `git status --porcelain` | about 15-20 | `uncommitted` (2697) and `held-edits.uncommittedFiles` (held-edits.js:31), 3-5 per fix step |
| full working-tree diff (`workingChanges`) | about 15 | testFingerprint in loop-step, card-commit (2 per commit), run-state, full-record, run-finish |
| plan file reads | about 80 (writes about 20) | run-start about 15, card-commit about 9, each `writePlanField` reads it again (948) |
| `parseCards` of the plan | about 40 | cardOf, otherRepos (359), leftOutOfCommit (687), fixAfter (824), writeRunStatus |
| run.json reads | about 20 | folderRefusal in every holding command, run-start 2, runFilesOf, runState, harvestBranch 2, report 2, finish 1 |
| full test suite | 2 | baseline at run-start, the one full run at the end |
| related test runs | about 10 | 2-3 per card by the agents, v1 `confirm-passed`, one per fix round |
| runner agents | 37 of 56 agents | 329k of 817,662 tokens (40%) |

The git, plan and run.json work costs about 1-3 seconds of a run. It is not worth a refactor for speed. The cost of a
run is the runner agents: Run 1 spent about 329k tokens (40%) on agents that run a command and copy one line, Run 1b
about 412k of 946,825 (43%). The candidates below go after that.

### Redundant work at run time

1. **One agent per loop note.** phase-shared.js:407-410 calls `flag` per test, and each `flag` starts its own runner for
   one `loop-note` (phase-shared.js:380). Run 1b: 10 agents, 91,734 tokens, for 10 lines in agent-decisions.json.
2. **One agent per file-only notice.** run.js:377-383 starts an agent for each pack warning and each over-budget notice.
   Both kinds are file-only (autopilot.js:992): the agent only appends a line. run-start has these facts already,
   because it ran every pack (experts.js:2219). Run 1: 3 agents, 24,623 tokens. Run 1b: 2 agents, 16,626.
3. **The pack puts the whole CHANGELOG in every card.** The plan has no `### Card` headings, so `perCard` is false
   (autopilot.js:226) and every cited document is `required` (lib/pack.js:630-632). CHANGELOG.md of the test project is
   159,028 bytes (about 40k tokens). Each Run 1 pack is about 42k tokens against a 15k budget, though only card 2 changes
   the CHANGELOG. The plan even gives line hints (`CHANGELOG.md (~1773, ~2305)`). This also causes the over-budget
   notices of item 2. How much of it the agents really read is not known; card 1 `write-tests` and `attempt-1` were 48.6k
   and 48.0k, card 2 23.9k and 22.5k.
4. **`decisions` then `card-commit`, two agents.** run.js:500 and 526. card-commit already runs the same decisions check
   on a retry (autopilot.js:1937-1941), already refuses a broken manifest (1929-1934), and the script already parks
   needs-decision on its `major` answer (run.js:527). Run 1: 3 `decisions` agents, 28,132 tokens.
5. **Three agents around each fix.** `tree-before`, `loop-N`, `tree-after` (run.js:707, 661, 714). The tree-after of one
   finding and the tree-before of the next are back to back. Run 1: 6 agents (51,195 tokens), Run 1b: 9 (77,912).
6. **Tail steps that code could do in run-finish.** `harvest:branch`, `settle:record` and `finished:notify` (run.js:1255,
   1281, 1354) run after every agent decision is made; run-finish (autopilot.js:3203) runs right after and reads the
   same result. Run 1: 28,011 tokens.
7. **Neighbour commands in separate agents.** `settle:state` then `review:prepare` (run.js:950, 991); `full-suite:run`
   then `full-suite:proof`. About 17k per run. (Shared with the review area.)
8. **`card-status running`.** One Haiku agent per card (run.js:385), only so that a crash leaves `running` in the plan.
   run-start uses that only to name interrupted cards (3106-3107). Run 1: 24,474 tokens.
9. **Journal of the last card.** run.js:540 runs a 10-19k journal agent after the last card too, when no later card can
   read it. Run 1 `v1:journal` 10,864; Run 1b 10,735.
10. **Inside commands (cheap, listed for completeness).** `workingChanges` twice in one card-commit (experts.js:1861-1866
    via commitEvidence and testsEvidence); run.json read twice in startRun (3079, 3181); `openHarvestBranches` twice
    in one expression (2500); each `writePlanField` re-reads the plan (948), card-commit writes it up to 4 times
    (1986-2009); `confirmationOf` 3 times in startRun (needed, see below).

### Duplicated logic across files

| What | Places |
|---|---|
| Names of cards the run adds | autopilot.js:172 `/^(fixup|findings|full-suite)(-|$)/i`; lib/run-rules.js:9 `/^(findings|fixup)(-\d+)?$/i`. They disagree on `full-suite` and on the suffix. |
| Feature name rule | autopilot.js:32; lib/run-folder.js:17; phases/run.js:150 |
| Same path | lib/run-folder.js:23 (case-insensitive on Windows); lib/save-work.js:26 and lib/folder-links.js:21 (path.relative); lib/repos.js:44 (`same`) |
| Checkouts of a repository | lib/run-folder.js:87-92 (failure ignored); lib/folder-links.js:28-32 (failure throws, bare left out) |
| Uncommitted files | autopilot.js:2697 (with the run excludes); lib/held-edits.js:31-34 (no excludes) |
| Current branch | autopilot.js:66; lib/save-work.js:28; lib/run-folder.js:121 |
| Put files back as HEAD has them | autopilot.js:651-664 (park); lib/save-work.js:203-216 (save, also checks the files did not change) |
| Commit built in a temporary index | autopilot.js:374-386 (commitOf); lib/save-work.js:147-178; autopilot.js:2175-2193 (harvest); autopilot.js:517-524 (planRestore read-tree) |
| Commit identity | lib/git-fs.js:52 `who()` honours the environment; autopilot.js:2143 harvest hard-codes it |
| Unicode line breaks | autopilot.js:1183; lib/manifests.js:24 |
| Readers of run.json | autopilot.js:78 (null on damage); 2059 runState (throws); 2274 planNotes (says so in the report); 3228 runFinish (ignores); lib/run-folder.js:54 (broken state) |
| Append-only JSON records | readFilesLog 880 (atomic rename); readNotes 2203 (atomic); readLog 3274 (raw throw, plain write at 3415); readList/addToList 3502-3525 (`.unsaved.json` beside); saved.json at 2798 (`jsonFile || []`: a damaged record is overwritten); dropped.json at 1707 (throws after the plan was already changed at 1700-1705) |
| "Clear held fields of a card" | autopilot.js:1700-1701, 1958-1959, 1987-1989, 3117 |
| Verify card name | autopilot.js:1954 `/^v\d*$/`; phases/run.js:128 |
| Test file test | autopilot.js:3422 TEST_ORACLE; hooks/lib/gates.js isTestPath; phases/run.js:621 isTestFile |
| Harvest branch name rule | autopilot.js:2033 and 2123 |
| Front matter parse | `require('../hooks/lib/state.js').parseFrontMatter` 8 times in autopilot.js |
| Log kinds to rules | autopilot.js:3268-3269 (LOG_RULES, FLAG_KINDS) beside lib/holds.js:55 (KIND_RULES) |

### Complexity hotspots

| Function | Place | Lines | Note |
|---|---|---|---|
| startRun | autopilot.js:2881 | 322 | 40 return points; first start and resume interleaved; dirtyFiles 6 times, linkedOut 3+ times |
| detectDecisions | autopilot.js:1216 | 247 | 12 closures; one loop body of 70 lines (1354-1422) |
| cardCommit | autopilot.js:1835 | 184 | 18 return points; 8 option flags across card-commit and commitEvidence |
| runReport | autopilot.js:2413 | 104 | one array literal of 55 lines (2451-2505) |
| pack | autopilot.js:180 | 101 | resume, adhoc, dry modes |
| harvestBranch | autopilot.js:2115 | 88 | |
| park | autopilot.js:1550 | 78 | |
| runState | autopilot.js:2057 | 58 | four jobs in one command by flags (read, intend, hold-review, record) |
| parseToml | lib/manifests.js:193 | 118 | hand-written TOML parser |

Flag soup: run-start takes `--resume`, `--resume-card`, `--resume-reason`, `--accept`, `--take-over` and three model
flags (3629-3634); card-commit takes `--full-at-end`, `--retried`, `--test-reasons`, `--extra-files`, `--claimed`.
State is spread over about 20 files of the run folder (run.json, active.json in each repository, files.json,
decision-notes.json, agent-decisions.json, test-changes.json and `.unsaved`, extra-files.json, saved.json, dropped.json,
notifications.md and .jsonl, desktop-notices/, memory-warnings.json, fix-before.json, review-held-lane.json, journal.md,
cards/<card>/ with 6-10 files), plus `.ultimate-workflow/held-edits.json` and the verify records, plus 5 card fields in
the plan (status, parked, decision, committed, accepted), plus 4 ref families (uw/run, uw/parked, uw/saved, uw/harvest).
autopilot.js requires experts.js lazily 20 times, because experts.js requires autopilot.js (experts.js:738, 2168).

### Proposed split of autopilot.js

No rule change. 0 tokens per run (code is not sent to agents). Lines stay about the same (+60 for requires and exports).
The gain is that each check has one file, which G1 asks for. autopilot.js keeps `cli`, `COMMANDS` and the exports, so
experts.js:2337 and the tests keep working. mirrors.test.js:928 reads the text of autopilot.js and must name the new file.

| New file | From autopilot.js | Lines |
|---|---|---|
| run/plan-text.js | 1-170: helpers, sections, testSection, summaryOf, matchingTopicals | 170 |
| run/pack.js | 171-337: pack, handoff | 165 |
| run/tree.js | 339-372, 560-719, 2697-2710: work files, stage, unstage, leftOutOfCommit, dirtyFiles | 230 |
| run/park.js | 373-558, 1543-1711: commitOf, held branch, planRestore, park, unpark, drop-card | 355 |
| run/fixes.js | 720-872: fix-before, fix-after, fix-hold, run-paths | 155 |
| run/records.js | 874-946, 2198-2231, 3272-3277, 3498-3556: every run record | 180 (120 after A11) |
| run/plan-write.js | 948-975, 1462-1541, 1713-1757: plan fields, accept, run status, commit-plan | 155 |
| run/notify.js | 977-1080 | 105 |
| run/decisions.js | 1082-1460: decisions check and the function rule | 380 |
| run/commit.js | 1818-2016, 3419-3496: card-commit and test changes | 280 |
| run/start.js | 2512-3196 less tree helpers: run-place, run-worktree, run-start, baseline | 670 |
| run/end.js | 2018-2196, 3198-3261: run-branch, run-state, harvest-branch, run-finish | 245 |
| run/report.js | 2232-2510 | 280 |
| run/loop.js | 3263-3417, 1759-1816: loop-step, loop-note, journal | 215 |
| autopilot.js | 3581-3679: commands table, cli, exports | 100 |

### lib/manifests.js and lib/risks.js

- **manifests.js without a rule change.** The file is already table-driven (TOOLS 373-405, READERS 937-951, shared
  walkKeys 311 and tableDep 338). Per section: JSON 71, Python requirements 35, go.mod 35, TOML parser and its three
  formats 264, XML parser and three formats 186, setup.cfg 41, Gemfile 109, Gradle 146, compare 131. I found no cut
  above about 30 lines that keeps every reading. A split into `lib/manifests/<format>.js` makes it easier to read, not
  smaller.
- **manifests.js with a rule change (rule 15).** (a) Drop the readers of the program-like formats Gradle, Gemfile and
  setup.cfg: about 295 lines (28%). Rule change: "Code reads each common manifest format" narrows. Any change of those
  files then stops the card unless the plan quotes the changed lines (`unproven`, 975). (b) Replace all readers with a
  line check (a new line that the plan does not quote stops): about 900 lines saved. Rule change: "Other manifest
  changes are notes" no longer holds; every version bump and script edit stops. Neither saves run tokens. I do not
  recommend either.
- **risks.js without a rule change.** Nothing big. Dropping the Ruby branch of rollback ranges (100-107, 219) saves
  about 15 lines; a Rails `def down` with a drop then stops, which rule 16 allows ("when code cannot tell, stop"). It
  only changes a Known limits line.
- **risks.js with a rule change (rule 16).** Drop the rollback-function finder (63-229, about 165 lines, 63% of the
  file). Rule change: "A removal only in the rollback function of a new migration is a note" goes; then nearly every new
  migration with a `down` stops. Not recommended.

### Refactor candidates

| id | Change | Files | Est. lines saved | Est. tokens saved per run | Risk | Rule change? |
|---|---|---|---|---|---|---|
| A1 | `loop-note --notes-file <list>` writes many notes in one call; `flag` collects the notes of a step and sends them in one runner step (or the script batches the commands in one `runSteps`) | autopilot.js:3404, phase-shared.js:377-410 | +10 | Run 1b 83k (9 of 10 agents); 0 in Run 1 | low | no |
| A2 | A cited document is `required` only when the card's section, tests or paths name it; else a pointer with its line hints. Not every cited doc when `perCard` is false | lib/pack.js:630, autopilot.js:226-229 | 0 | Run 1 about 25k (no over-budget notices) plus any CHANGELOG reads, up to about 40k per agent that reads it whole | low-med | no |
| A3 | run-start writes the file-only notices (pack warning, over-budget) from the preflight packs; the script starts no agent for them | autopilot.js:3192-3195, run.js:377-383 | -5 | Run 1 24.6k, Run 1b 16.6k | low | no |
| A4 | card-commit takes `--declared`, runs the decisions check first (with feature, so it records the notes) and answers `major`, `minor`, `broken`; the script drops the `decisions` step and repairs a broken manifest on card-commit's answer | autopilot.js:1835-1941, run.js:500-527 | about 15 | Run 1 28k, Run 1b 19.5k | med | no |
| A5 | A `fix-step` command (or a flag of fix-after) that runs loop-step and, when the loop ends, fix-after with the right `--unresolved` in code; the script runs tree-after of one finding and tree-before of the next in one step | autopilot.js:782, 3341; run.js:661, 705-726 | +20 | Run 1 25k, Run 1b 42k | med | no |
| A6 | run-finish does harvest-branch, run-state --record and the finished notice from the result; the script returns what they need | autopilot.js:3203-3261, run.js:1255, 1281, 1354 | about 10 | 28k | med: with no run-finish, no record and no notice | no |
| A7 | Batch neighbour commands in one runner step: run-state with prepare; the full run with full-record | run.js:950, 991, full-suite steps | 0 | about 17k | low | no |
| A8 | Drop `card-status running`; run-start finds an interrupted card from its folder (tests-before.json or loop.json, status pending) | run.js:385, autopilot.js:3106 | about 5 | Run 1 24.5k | med: the plan does not show `running` during a card | no |
| A9 | No journal agent after the last card (or a code-made entry: files and rounds from card-commit) | run.js:540, autopilot.js:1760 | 0 | about 11k | low | no |
| A10 | Split autopilot.js as in the table above | autopilot.js, mirrors.test.js:928 | -60 | 0 | low-med | no |
| A11 | One helper for the append-only run records (atomic write, a damaged record is never read as empty and never written over); fixes saved.json (2798) and the order in drop-card (1700-1707) | autopilot.js:880, 2203, 2798, 3274, 3502-3555, 1707 | about 50 | 0 | low | no (it protects the report of rules 7 and 12) |
| A12 | One temporary-index commit builder in git-fs.js for park, save, harvest; harvest uses `who()` | autopilot.js:374, 2143-2193; save-work.js:147-178 | about 30 | 0 | low-med | no |
| A13 | One definition of the cards the run adds | autopilot.js:172, run-rules.js:9 | 2 | 0 | low (first check which is right; fixes are no cards now, run.js:615-617) | no |
| A14 | LOG_RULES and FLAG_KINDS move to lib/holds.js beside KIND_RULES (G1) | autopilot.js:3266-3269, holds.js:55 | 0 | 0 | low | no |
| A15 | manifests.js: drop the Gradle, Gemfile and setup.cfg readers | manifests.js:639-933 | about 295 | 0 | med | yes: rule 15 "reads each common manifest format" narrows; those changes stop unless the plan quotes the lines |
| A16 | risks.js: drop the rollback-function finder | risks.js:63-229 | about 165 | 0 | high | yes: rule 16, a removal in a new migration's rollback stops |

A1 to A9 together cut about 135k tokens of Run 1 (17%) and about 230k of Run 1b (24%). They are all command or script
changes with no rule change. Most of them are a few lines in phases/run.js plus a small option in autopilot.js.

Outside this area, but the same cost: each runner agent has a floor of about 8k tokens whatever the command (the
uw-implementer agent type with all its tools). A runner type with only Bash and Write might lower that floor for all
37 runner agents. That is for the agents area to measure.

### Looks redundant but is needed

- `confirmationOf` 3 times in startRun (2892, 2995, 3149): before the switch, on the run branch (the plan there can
  differ), and the stale check after the writes. Rules 1 and 8.
- `dirtyFiles` at several moments of startRun (2940, 2945, 2964, 3022, 3066, 3074): the switch, the restore and each
  setup command can make files appear. Rule 7.
- `linkedOut` before setup, after the checkout, after each setup command (2927, 3051, 3063). Rule 7 (the folder link
  fault of a real run, folder-links.js:4-6).
- `mainUnproven` asked before the switch (2958): after the switch the branch proves nothing. Rule 7.
- `holdFolder` in park, unpark, drop-card, card-commit, commit-plan, run-finish: each can be run by hand in the wrong
  folder. Rule 7 (run folder).
- `oldGitReason` in both run-start (2885) and unpark (1629): unpark can be run by hand.
- unpark works out every restore before it writes any (1645-1657): a refusal leaves every tree as it was. Rule 7.
- heldBranch refuses any branch the plan line does not name exactly (426-436): the `parked:` line is not in the
  confirmed hash, so a guessed name could restore someone else's work.
- harvestBranch checks the recorded name (2121-2128): run.json is in the working tree, where an agent can write it.
- `run-state --intend` writes the name before the branch (2069, 2168): a crash leaves no `-2` branch.
- card-commit sorts the work twice (1868, 1925): the memory index it rebuilds is one of the files.
- card-commit runs the decisions check again on a retry (1937): the test run of the retry can write files. Rule 24.
  With A4 this becomes the one check and the extra pass goes away by itself.
- fix-after judges what test runs wrote even for a held fix (827-831): another fix's commit could take it. Rule 27.
- testChanges are recorded after each repository's commit (1980): a later failure keeps the record. Rule 12 and the
  Accepted risk paragraph of holds.md.
- The damaged-record rules of files.json, decision-notes.json and the lists: a record that cannot be read must never
  look empty, or a test change would leave the report. A11 must keep that.
- notifications.jsonl is the source of the report's warnings (warningNotices, 2253): A3 must still write it.
- loop-step takes the failed record away as it reads it (3297): no round reads an older round's run. Rule 11.
- The baseline full run at run-start and the full run at the end are two different facts (rule 9 old failures, rule
  27 ready to merge). A kept baseline is already reused (baselineKept, 2812).
- desktopNotify passes texts only as data (1053-1080): file names of the repository reach it.
