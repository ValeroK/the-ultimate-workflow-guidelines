## Hooks, gates and the test runner

All paths are under `.cursor-plugin/ultimate-workflow/` unless they start with `docs/` or `evals/`. I measured on a copy of
the testrun project (one modified source file, one open plan `PLAN-testrun.md`, pytest suite), in the scratchpad
(`h-measure/proj`). I counted git calls with a PATH shim and plan-file opens with `strace -e openat`.

### Files

| File | Lines | Comment+blank (approx) | Purpose |
|---|---|---|---|
| hooks/hooks.json | 57 | 0 | Registers `gate.js` for 5 Claude Code events. Bash is the only matcher. |
| hooks/gate.js | 305 | 86 | The one hook entry point: it reads stdin, works out the project root, sends the event to dispatch, judges commits per target folder, records typed full runs, adds the context-size reminder. |
| hooks/status.js | 181 | 39 | A read-only report: the stage, the reminders, what the commit check would say now, the last stamp. |
| hooks/verify.js | 1115 | 270 | The test runner: related or full runs, `--if-stale`, the baseline, the check command (rule 33), the records, the lock, artifacts. |
| hooks/lib/adapters.js | 267 | 97 | Turns host payloads into one event shape and back (Claude, Cursor, Gemini). |
| hooks/lib/commit-target.js | 265 | 46 | A small shell tokenizer: which folder each `git commit` in a command acts in. |
| hooks/lib/context.js | 75 | 23 | Reads the context size from the transcript tail, for the reminder band. |
| hooks/lib/dispatch.js | 106 | 46 | Pure routing: brief, commit verdict to deny/allow/say, typed full run to `verified`. |
| hooks/lib/gates.js | 409 | 165 | `commitGate` (G6, G7, confirmation, memory), `sessionBrief`, `reminders`, path predicates. |
| hooks/lib/selection.js | 144 | 55 | Pure choice: full, related or none, plus the language filter. |
| hooks/lib/state.js | 339 | 136 | Front matter, which plan is chosen, the stage, the project root, the commit stamp, the gates on/off switch. |
| lib/holds.js | 59 | 18 | The table of rules 1-33: run and hand levels, user and agent words. |
| experts/experts.js (used parts) | 2560 | n/a | `workingChanges` 1154-1196, `testFingerprint` 1209, `testsEvidence` 1861, `commitEvidence` 1942-1994, `check` 2482-2487. |

### Step map

#### Registration (hooks.json)
- Claude Code registers PreToolUse(Bash), PostToolUse(Bash), PostToolUseFailure(Bash), UserPromptSubmit and SessionStart. All five run `gate.js` (hooks/hooks.json:3-55). `registration.test.js:96-108` pins this exact set.
- **Stop and SubagentStop are not registered.** Since 5.1.0 nothing speaks at turn end (registration.test.js:99-101). The adapter still maps both to `stop` (adapters.js:29-30), and dispatch returns allow for it (dispatch.js:103).
- **Cursor: nothing is registered.** Gates run on Claude Code only. Cursor, Codex and Gemini get the prose workflow (memory/hooks-and-gates.md:55, docs/gates.md:162). The Cursor and Gemini tables stay in the adapter as a record of what was measured (adapters.js:13-44). I did not verify whether Cursor loads `hooks/hooks.json` from a plugin on its own. If it does, the PascalCase event names and `${CLAUDE_PLUGIN_ROOT}` would probably leave it inert.
- Gate ids still alive: **G6** (experts, gates.js:164-196) and **G7** (full tests, gates.js:313-336). The confirmation item and the memory item have no G id (gates.js:290-297, 228-233). G1-G5 were removed in 5.0.0.

#### Every hook process (gate.js main, 259-294)
- Reads: stdin (a 5 s guard, gate.js:60-70) and `ULTIMATE_WORKFLOW_GATES` (state.js:286-295).
- Does:
  1. It parses the payload and strips a BOM (adapters.js:77-80), then normalizes it (adapters.js:124-176).
  2. `projectRoot(from)` walks up the folders. At each level it runs a `readdir` and two `exists` checks (state.js:243-254).
  3. `contextReminder` runs only for a prompt (gate.js:33-54).
  4. A commit goes to `judgeCommits`. Any other event goes to `dispatch(ev, readState(cwd))` (gate.js:276-280).
  5. It turns `say` into context and adds the reminder (gate.js:283-288), then answers in the host's shape with the event name of the event that fired (gate.js:293).
- Loads: all modules at the top, including `experts/experts.js` and `hooks/verify.js` (gate.js:18-26). That is 24 plugin .js files on every event, even one that never uses them.
- On error it exits 0 and blocks nothing (gate.js:302-305).

#### SessionStart (Claude Code, every session start in every project)
- Reads: `readState(cwd)`, which opens the plan file 3 times (strace).
- Does: `dispatch` returns `{context: sessionBrief(state)}` (dispatch.js:52, gates.js:345-366).
- Writes: nothing.
- Injects: **663 characters** with one open plan and **569** with none (measured). That is about 150-170 tokens, once per session start. The brief is also sent in projects that do not use the workflow (gates.js:338-344, a deliberate choice).
- Rules: 32 ("ask whether the user wants a plan", holds.js:51).

#### UserPromptSubmit
- Reads: the last 256 KB of the transcript (context.js:20-38), the band file in `os.tmpdir()/ultimate-workflow-reminders` (gate.js:41-45), and `readState` (3 plan opens, which nothing uses: dispatch returns allow for `prompt`, dispatch.js:103).
- Does: it reminds once per 600k band (context.js:18, 57-61).
- Writes: the tmp band file.
- Injects: **0 characters** on most turns. **266 characters** once per 600k band (context.js:63-66).

#### PreToolUse(Bash), not a commit (most tool calls, including every subagent Bash call)
- Reads: `projectRoot` and `readState` (3 plan opens). It does not use the state: dispatch returns allow (dispatch.js:54-57, 103).
- Does: `commitTarget.isCommitCommand` tokenizes the command (commit-target.js:261-263).
- Git calls: 0. Output: 0 characters.
- Measured: **35 ms** on average, against 21 ms for bare node with stdin. About 40% of the extra time is module loading (experts.js and verify.js take about 11 ms).

#### PreToolUse(Bash), a `git commit` (gate.js judgeCommits 190-232)
- Reads: the targets of the command (commit-target.js:251-258). For each target folder it calls `readState`, then `experts.commitEvidence` (gate.js:164-170). That gathers: the working-tree diff (experts.js:1154-1196), the memory evidence (1805-1819), the tests part with the baseline and the related record (1881-1905), the confirmation (1917-1929), the effective experts, the review records and the findings (1967-1990).
- Does:
  1. `dispatch` → `gates.commitGate` → `checkRecord` (dispatch.js:70-91).
  2. In a folder outside the shell's project it runs everything under `withoutRepositoryPrograms` (gate.js:98-138). A refusal for tests or experts whose changed file uses a disabled filter becomes could-not-check (gate.js:145-155, 172-177).
  3. One refusal refuses the whole command (gate.js:222-227).
- Writes: `.ultimate-workflow/commit-check.json`. This happens only for a workflow project (gate.js:182-184, state.js:302-312).
- Starts: **15 git calls** and **14 plan opens** per target (measured). The working-tree diff is computed **twice**: once in commitEvidence:1945, and again inside testsEvidence→testFingerprint→fingerprint→workingChanges (experts.js:1866, 1203-1211). The git log shows the same 6-command block twice and `rev-parse MERGE_HEAD` three times.
- Answers: deny (exit 2) with the reason, measured at **776 characters** for one G6 item plus two warnings. An allowed commit with warnings, exempt or could-not-check gives `say` as context (dispatch.js:82-86).
- Measured: **85 ms** in total.
- Rules: 1, 4, 8 (confirmation, gates.js:290-297); 9 (old failures shown, gates.js:243-244); 28 (the tests level is read from the table, gates.js:247); 29 and 30 (G6, gates.js:164-196, levels hard-coded); 31 (memory warns, gates.js:228-233); 33 (through the record's `passed`, verify.js:1069).
- On Cursor (if it were registered), `canBlockWrite('cursor') === false` turns the deny into `{kind:'allow', note, reason}` (dispatch.js:89). gate.js prints only `say`, never `note` or `reason` (gate.js:283). So **a refused commit would go through with no message at all**. Also, the Cursor measurement was about Write. Whether Cursor honours a Shell deny was never measured (adapters.js:47-56).

#### PostToolUse(Bash) and PostToolUseFailure(Bash)
- Reads: `recordTypedRun` → `commitTarget.read` → `judge` → `readState` + `dispatch` (gate.js:238-257). Then `dispatch(ev, readState(cwd))` runs **again** (gate.js:279). That is 6 plan opens.
- Does: `verifyKind` decides whether the command is full, related or none (dispatch.js:26-33). A full typed `test_command` gets passed or failed from the event, `ok` and `opts.failed` (dispatch.js:94-101). gate.js never passes `opts.failed`.
- Writes: `verify.json` through `verify.recordFull` (gate.js:250). It skips a `verify.js` command (gate.js:246), and it skips a pass when `check_command` is set (rule 33, gate.js:248).
- Git calls: 0 for a normal command, about 7 for a typed full run (the fingerprint). Measured at **34 ms**.

#### verify.js modes (main 846-1111)
- **`--help`/`-h`**: prints the usage and exits 0 (verify.js:854-857). **`--json`**: runs itself again and then prints `{ok}` (847-852). An unknown argument exits 2 (858-861).
- **Plan and data**: `--plan` is read directly. Otherwise `readState(cwd).data` (863-877). `--repo` takes the keys `@repo` and that folder (880-899). There must be a `test_command` (900-903).
- **`--baseline`** (captureBaseline 595-655): it refuses when source has changed (`sourceChanges` 538-543). Under the lock it runs the suite and `check_command`, then writes `verify.log`. It records `baseline.json` (green, or the recognised names minus the names the plan names, `recordOld` 380-399), or `baseline-unrecorded.json`, and `check-baseline.json` (rule 33, 561-566). It writes the `## Known failures` section into the plan (461-475). Rules 9 and 33.
- **`--baseline --check-only`** (tryCheck 572-589): runs `check_command` only.
- **`--accept-baseline [--failures-file]`** (664-705): the user names the old failures (rule 9, honour step).
- **`--targeted-file`** (926-944): one command line, recorded as related.
- **`--full --if-stale`** (948-959): skips the run when `verify.json` has passed, has the same fingerprint, the same `test_command` and the same `check_command`. 13 git calls, 251 ms, 99 characters of output (measured).
- **default / related** (969-978): `workingChanges` + `relatedTests` (git ls-files + `dependentsOf`, 812-821) → `selection.select` (selection.js:105-142).
- **`--full`**: the full suite.
- **The run itself** (984-1039):
  1. It takes the lock (`acquireLock`, waits up to 1200 s, 737-774).
  2. `snapshot` before (a full diff).
  3. `mayRecord`: an automatic baseline on the first full run by hand, using `ofRun`, `holdsRunWork` and `branchCommits` (987-997, 331-343).
  4. `beforeTests` (3 git calls) → run (output saved to `verify.log`, the conversation gets `shortOutput`: failure lines plus the last 30 or 80 lines, 707-719) → `check_command` on a full run (1028-1035) → `noteArtifacts` (3 git calls).
- **The verdict** (1042-1110): it judges against an accepted baseline (`baselineStatus` 420-429, `judge` 440-453). It writes **`verify-failed.json`** with the names and a fingerprint, or removes it on a pass (`noteFailure` 43-55, 1074). `loop-step` reads it for the repeat stop (rule 11). It writes `verify.json` (full) or `verify-related.json` (related) (780-800, 1075-1086). It prints the volatile-file hint (`rewriteHint` 193-205).
- **Measured cost**:
  - `--full`: 26 git calls (3 full diffs), 21 plan opens, 3,294 characters of output on a pass. Most of it was 30 tail lines of pytest warnings.
  - related: 32 git calls (4 full diffs), 27 plan opens, 1,150 characters.

#### `experts.js check` and status.js
- `check` calls `commitEvidence` + `commitGate`, the same as the hook (experts.js:2482-2487). commands/experts.md:10 runs `verify.js --full --if-stale` first.
- status.js calls `commitEvidence` + `commitGate` (status.js:33-34). It also calls `testsEvidence(workingChanges)` (status.js:65), which is a **third** working-tree diff in one report, and `effectiveExperts` again (status.js:41).

#### Run-side callers in my area
- `card-commit` (autopilot.js:1838-1930): its own G7 for the other repositories (1872-1890), then `commitEvidence({run, deferExperts, staleIndexOk, fullAtEnd})` + `commitGate` + `writeCommitStamp` (1896-1900).
- `fullSuiteCheck` (phases/run.js:790-843):
  1. **One uw-implementer agent only to type `verify.js --full`** (798-801).
  2. Then a **second agent** (`runSteps`, run.js:183-208) only to type `experts.js full-record` (809).
  3. A failed run is repeated once (837-842), which means two more agents.

### Redundant work at run time

| # | What | Evidence | Rough cost |
|---|---|---|---|
| R1 | The working-tree diff is computed twice per commit evidence | experts.js:1945 and 1866 (via testFingerprint 1209-1212, fingerprint 1203). The git shim shows the 6-command diff block twice per commit. | 7 git calls, about 25-40% of each commit check, `experts.js check`, `card-commit` and `status.js` (status: 3 times). Time only. |
| R2 | verify.js diffs the tree 3 times (full) or 4 times (related) | `snapshot` before (986), `select`'s `workingChanges` (971, the same tree as the snapshot), `testFingerprint` in `recordRun` (782) and `noteFailure` (46), `snapshot` after in `rewriteHint` (194). The after-snapshot and the record fingerprint are the same tree. | 6-14 git calls per verify run. Time only. |
| R3 | The plan file is opened again and again | 3 opens per non-commit hook event, 6 on PostToolUse, 14 per commit check, 21-27 per verify run. `volatileValue` re-reads it for every `workingChanges` (experts.js:1025-1033, called at 1160 and 1176), and testsPart, confirmationPart and effectiveExperts each read it (1885, 1920). | ms. A small cost, but it also means several readers can each see a different version of the plan if it changes mid-check. |
| R4 | A non-commit PreToolUse and a prompt read state that nothing uses | gate.js:279 + dispatch.js:54-57, 103. Also all modules load eagerly (gate.js:21-22). | About 14 ms of the 35 ms on every Bash call of every agent. A run with about 1,000 Bash calls (56 agents) spends about 15 s on this. 0 tokens. |
| R5 | PostToolUse runs `readState` + `dispatch` twice | gate.js:244 (via judge 159) and 279 | ms |
| R6 | **An agent started only to run `verify.js --full`, then a second agent only to run `full-record`** | run.js:798-801 and 809. Each agent is a command-runner, about 11k tokens (BRIEF). It happens once per full check, and twice when it fails and is repeated (837-842). | About 22k tokens per full check, about 44k on a fail and repeat |
| R7 | The commit check runs twice for a commit by hand | `/ultimate-workflow:experts` runs `experts.js check` (commands/experts.md, experts.js:2482), then the hook judges the same commit again (gate.js:276). This is intended: the hook is the backstop. | Time only (about 85 ms) |
| R8 | A passing verify prints 30 tail lines into the agent's context | `shortOutput` keeps 30 lines on code 0 (verify.js:711). Measured 3,294 characters on a green full run, almost all of it runner warnings. Implementers run `verify.js` after each change (run.js:361). | About 700 tokens per green run that an agent reads. With 10-20 runs per feature, about 7-15k tokens. |
| R9 | `isCommitCommand` tokenizes the same command 3 times or more per commit | gate.js:276, 164, dispatch.js:54 (and `commitTargets` inside judgeCommits 193) | Negligible |

### Duplicated logic across files

1. **"Does a passing full run cover the tree now?"** is written 6 times, with 4 different definitions:
   - gates.js:313-336 `testsItem`: passed + fingerprint. It does not compare the command, the check command or HEAD.
   - verify.js:955 `--if-stale`: passed + fingerprint + same `test_command` + same `check_command`.
   - status.js:61-74 `fullVerifyReport`: passed + fingerprint.
   - autopilot.js:2665-2678 `fullRecord`: passed + fingerprint + `head` equal.
   - autopilot.js:2041-2048 `fullProven`: passed + fingerprint + `sameWork(head)`.
   - autopilot.js:1873-1889: other repositories, full or related, passed + fingerprint.

   Consequence: once `check_command` is added to a plan, `--if-stale` runs the suite again, but G7 still accepts the old record (which has no check). The run's `fullRecord` also accepts a record made with another `test_command`. That is a possible rule 33 gap. I have not tested it.
2. **G7 wording and fix command**: gates.js:316-335 and autopilot.js:1883 (its own "Gate G7: no passing test run covers ..." text).
3. **How the verify script is named**: gate.js:58 `VERIFY_SCRIPT`, experts.js:1824 `verifyScript`, verify.js:227 `SELF`, and autopilot.js:1896 passes the bare `'verify.js'` as `script`. So a G7 refusal in the run names no path.
4. **"Is this command verify.js"**: the regex at dispatch.js:14 and again at gate.js:246.
5. **The run-commit facts are passed as three flags that always come together**: `run`, `deferExperts` and `staleIndexOk` are set only at autopilot.js:1896 and read at experts.js:1955 and 1962 and gates.js:236 and 254. They are one fact ("this is the run"). Their levels are already in the table: rule 29 `run: null`, rule 31 `run: 'repair'` (holds.js:47, 49).
6. **Levels hard-coded in commitGate instead of read from lib/holds.js** (plan goal G1). Only rule 28 reads its level (gates.js:247). These are fixed in code: confirmation is always "missing" (rules 1, 4, 8, gates.js:239-240), G6 is always "missing" (rules 29, 30, 257-261), memory is always a warning (rule 31, 233), and the deferral is a flag (rule 29 run=null).
7. **"Commit check: could not check / not checked (exempt)" sentences** are built in four places: dispatch.js:59, 66, 74, 82, 84 and gate.js:216.
8. **Text that describes a removed stop (G3, verify before finishing)**: commands/build.md:40, phases/run.md:59 and docs/gates.md:66 ("to G3 it still reads as a full verification"). adapters.js:221 also mentions a G4 escalation. These go against plan goal G3. The command texts are loaded into a session each time they are used.
9. **Two commit detectors** (gates.js:134-147 plain split, commit-target.js:251-263 tokenizer). This is deliberate. See "needed".

### Complexity hotspots
- `verify.js main` (846-1111): **265 lines**. It mixes argument checks, plan and repository resolution, `--if-stale`, mode choice, the lock, the auto-baseline, the run, the check command, the baseline verdict, three record writers and about 15 print branches. It has 12 flags in `parseArgs` (825).
- `commit-target.js tokenize` (22-141): 120 lines in one character loop. `read` (177-245): 68 lines.
- `captureBaseline` (verify.js:595-655): 60 lines with 5 exits.
- `commitGate` (gates.js:226-273): 48 dense lines with about 12 optional evidence fields (`skip`, `tests.skip`, `run`, `confirmation.light`, `tests.old`, `others`, `expertsDeferred`, `planOnly`, `expertsError`, `settingsChanged`, `changedSince`, `cards`, `parts`).
- `commitEvidence` (experts.js:1942-1994) and its option bag `{card, stage, script, staleIndexOk, run, deferExperts, fullAtEnd}`.
- `withoutRepositoryPrograms` (gate.js:98-138) changes `process.env` globally and restores it afterwards.
- State is spread over many files: `verify.json`, `verify-related.json`, `verify-failed.json`, `verify.log`, `verify.lock`, `baseline.json`, `baseline-unrecorded.json`, `check-baseline.json`, `test-artifacts.json` (verify.js:29-37, 79, 222-226), `commit-check.json`, `active-plan` (state.js:116, 302), and the tmp reminder band (gate.js:41). That is 12 record files for one area.
- Dead code paths in production code:
  - gates.js `toProjectPath`, `isDiagramPath` and `isRunPath` (66-120). `isRunPath` has no caller and no test.
  - adapters.js `notice` and `stopBlock` responses (239-255), `backgroundTasks`/`agentId`/`agentType`/`status` (166-175), and the `afterEdit`/`preCompact` events.
  - dispatch `opts.failed` (99) is never passed.
  - The comment at state.js:5 still speaks of "five gates".

### Refactor candidates

| id | Change | Files | Est. lines saved | Est. tokens saved per run | Risk | Rule change? |
|---|---|---|---|---|---|---|
| H1 | One `fullRunCovers(cwd, {plan, mode, needHead})` in experts.js returns `{covered, why, record}`. `testsItem`, `--if-stale`, `status.js`, `fullRecord`, `fullProven` and the card-commit check for other repositories all use it. It also compares `test_command` and `check_command` everywhere. | gates.js, verify.js, status.js, autopilot.js, experts.js | 40-60 | 0 directly. It removes the G7 versus `--if-stale` disagreement, which can cost a refused card and a repeat. | med | yes: rule 28/33. G7 and the run's full-run proof then also need the same commands (stricter). The level does not change. |
| H2 | `fullSuiteCheck` starts one runner agent for `verify.js --full --json`, and verify prints the `full-record` verdict (current, passed, head) in its JSON line. Or it uses one `runSteps` with both commands. Drop the second agent. | run.js:798-811, verify.js:847-852, autopilot full-record | 10-20 | **about 11k per full check, about 22k on fail and repeat** | low | no (code still reads the record, not the agent's word) |
| H3 | Compute the diff once per evidence: `testsEvidence` takes `changes` and computes `hash = changes.merge ? 'merge:'+tree : sha(changes.diff)` instead of calling `testFingerprint` again. Pass the plan text or volatile value down so `workingChanges` reads the plan once. | experts.js:1154-1211, 1861-1896, status.js:65 | 5-10 | 0 (about 7 git calls and about 30 ms per check, status, card-commit and `--if-stale`) | low | no |
| H4 | In verify.js, reuse one before-snapshot for `select` and one after-snapshot for `recordRun`, `noteFailure` and `rewriteHint`. | verify.js:971-986, 1074-1088, 43-46, 780-783 | 5-10 | 0 (6-14 git calls per verify run) | low | no |
| H5 | A fast path in gate.js. For `preTool` with no commit, and for `prompt`, return before `readState`. Load `experts.js` and `verify.js` lazily inside `judge` and `recordTypedRun`. Do one `readState` on PostToolUse. | gate.js:18-26, 238-280 | about 5 (moves code) | 0 (about 14 ms × every Bash call of every agent) | low | no |
| H6 | A passing run prints the summary and the last 5 lines only (the tail stays on a failure, and the whole output stays in `verify.log`). | verify.js:707-719 | about 2 | **about 7-15k** (about 700 tokens per green run read by an agent) | low | no |
| H7 | commitGate reads every item's level from `rowOf` (rules 1/4/8 confirmation, 29/30 experts, 28 tests, 31 memory). Replace `run` + `deferExperts` + `staleIndexOk` with the one `run` flag. Deferral = `rowOf(29).run === null`, index rebuild = `rowOf(31).run === 'repair'`. | gates.js:226-273, experts.js:1942-1962, autopilot.js:1896 | 10-15 | 0 | med | no (the levels stay the same; this is G1 "one home") |
| H8 | Remove the text that describes the removed G3 stop and the G4 escalation. | commands/build.md:40, phases/run.md:59, docs/gates.md:66, adapters.js:221 | about 3 sentences | about 100 per session that loads build or run | low | no (it removes text about a stop that no longer exists, goal G3) |
| H9 | Remove dead hook code: `isRunPath`, `isDiagramPath` and `toProjectPath` (if only tests use them), the `notice` and `stopBlock` kinds, the unused normalize fields, `opts.failed`. Keep the Cursor and Gemini event tables and the BOM strip as the measured record. | gates.js, adapters.js, dispatch.js + tests | 80-120 (with tests) | 0 | low | no |
| H10 | Build the hand-commit messages (exempt, could-not-check, unread folder) in one function. | dispatch.js:55-91, gate.js:214-217 | 10 | 0 | low | no |
| H11 | Fix or remove the Cursor "detect-only" path. As written, a refused commit there is allowed with no message (dispatch.js:89, gate.js:283). Turn the reason into `say`, or delete the branch while Cursor stays unregistered. | dispatch.js:89, gate.js:283 | 1-3 | 0 | low | no (Cursor is not registered; if it ever is, this fixes a silent pass) |

### Looks redundant but is needed
- **Two commit detectors.** The tokenizer follows `cd`, `-C` and `--work-tree`. The plain split is the floor, so detection is never weaker than before (commit-target.js:241-257).
- **`withoutRepositoryPrograms` and `filteredChange`.** The check runs before the command, so a planted repository must not run code from the check (gate.js:90-155). A disabled filter turns into could-not-check, not a false refusal.
- **PostToolUseFailure registration and the 3 failure signals.** A non-zero exit was recorded as a plain PostToolUse (dispatch.js:97-99, fixtures/claude-code/PostToolUse.18.json).
- **Echoing `hookEventName`.** The host throws away a result with the wrong name (adapters.js:219-224).
- **The BOM strip** (adapters.js:77-80). It is the Cursor fault that failed open.
- **The commit stamp.** It is the only sign that the hook is live (state.js:297-312, status.js:160).
- **Before and after snapshots and the artifact records in verify.js.** The volatile-file hint (4.2.1) needs them, and so does the fault where a run committed a report its own tests wrote (verify.js:72-78). H4 merges the calls, not the two points in time.
- **The lock** (verify.js:732-774). Overlapping suites failed tests that depend on timing.
- **`verify-failed.json` written by code.** Rule 11: the repeat stop compares names that code recorded, not names an agent copied (verify.js:34-37).
- **The baseline guards** (`sourceChanges`, `holdsRunWork`, `branchCommits`, `planNames`). Rule 9: never record a test that the plan names or that the work must repair (verify.js:209-220, 331-340, 351-362).
- **`check_command` inside the full run and gate.js:248.** Rule 33: a typed `test_command` without the check is not a full run.
- **The command and check equality in `--if-stale`.** Keep it. H1 extends it, it does not drop it.
- **The `full-record` proof after the runner agent.** The record decides, not the agent (run.js:808). H2 keeps the proof and drops only the extra agent.
- **The hook re-judging a commit after `experts.js check`.** The hook is the backstop for work by hand (R7).
- **`contextReminder` state in `os.tmpdir()`.** A project that does not use the workflow gets no files (gate.js:29-32).
- **The brief in every project.** It is an owner decision (5.1.0). The model decides the type of each request (gates.js:338-344), rule 32.
