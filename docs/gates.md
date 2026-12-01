# The commit check

The five phase commands make ordering structural: you cannot skip a step that has not been started. The commit check covers the other case — **ad-hoc work in a repo that has a plan**, where nobody ran a phase at all.

Since 5.0.0 there is **one blocking check, at `git commit`**. Everything before the commit reminds and never refuses: no edit is blocked, no turn is stopped from ending, and no hook writes your plan file, with one exception: on Claude Code the hook of `ExitPlanMode` confirms the plan on the user's own answer in the plan dialog (below). The check is **on by default**. Set `ULTIMATE_WORKFLOW_GATES=off` (or `0`, `false`, `no`) to turn it off; unset or anything else means on. Run `node hooks/status.js` to see what it would say about a commit now and when it last ran.

## What it checks

The decisions behind each stop, warning and note, and the known limits of the code, are in `memory/holds.md` in the plugin. By hand a commit is refused only for the confirmation and the experts review; the tests and the memory warn. The refusal lists each missing item with one fix command:

| Item | By hand | In the unattended run |
|---|---|---|
| Confirmation | **Refuses.** The tests are confirmed (`tests_confirmed`, with a `confirmed_hash`). Larger work also needs the user's confirmation of the plan (`plan_confirmed`); a `tier: light` plan needs none, and the commit shows that the agent judged the work small. A changed plan asks again only when the goals, the needs or a command that a run executes changed, or a new question is open under "Open questions"; a plan with no record of what the user confirmed asks again when it changed. Other changes are listed, and changed tests must pass the tests check | The same |
| G7 | Tests: **warns** when no passing full run covers these changes (none, old, failed, or no `test_command`). Old failures on record are shown | **Refuses.** A card needs a passing run of its related tests, or a full run, on exactly its changes |
| G6 | Experts: **refuses** until the domain experts re-checked and reviewed exactly these changes and no blocking finding is open. The plan records which experts apply (`experts: []` counts). Only high confidence with high severity blocks; a missing or unknown value on one scale blocks. Other findings are listed | Left to the run's one review. A blocking finding left open means the run is not ready |
| Memory | **Warns** (a stale index, a broken link, an invalid header). The experts check rebuilds an old index before its review; the hook writes no file | Rebuilds an old index and commits it; warns about the rest |

Documentation-only and empty commits are exempt from the first three. Each commit ends in one of four outcomes, printed by the hook, by `status.js` and by `card-commit`: **checked**; **deferred** (only `card-commit` on a run branch: confirmation and tests passed, and the experts part is left to the run's one review); **exempt**, with the reason (documentation only, nothing to commit, no plan is open, several plans and none chosen); or **could not check** (a git error). By hand the last two let the commit through and say so; in the unattended run could-not-check parks the card. The check is a strong backstop, not a proof: it does not see a commit that a script builds at run time, and the steps that speak for the user (confirm, dismiss a finding) are honour rules in the command text.

Plan settings the confirmation hash leaves out (`test_command`, `volatile_paths`, `known_failures`, `full_suite_paths`, and a shortened `experts` line) are recorded at confirmation, and the check names one that changed since.

**Paths in this document** (`node hooks/verify.js`, `node hooks/status.js`, `experts/experts.js`) are given from the plugin folder. In a project, use the full path: since 5.1.0 every hint the hook prints carries it.

## Known failures (the baseline)

`verify.js --baseline`, before any test or code is written, records the tests that already fail, with no question. A test that a card writes or must make pass is not recorded; a plan line that names a test as a known, old, baseline or deselected failure does not count as naming it, and a line where the name is the argument of `--deselect` never does, whatever else it says. Nothing is recorded from a tree with changed source. By hand, the first full run also records them by itself, but not when the branch holds commits that the default branch (`origin/HEAD`, else the one of `main` and `master`) does not have, or when code cannot tell that branch. The run does this at start and shows the list at the top of its report; by hand the commit warning shows it. The user is asked only when failures have no names (`--accept-baseline --failures-file <file>`); tests that cannot run stop the work. The list counts for its plan, with the same test command, on every later commit of the same line of work; a test that is not on the list still fails the run. When the list does not count, the full run says which rule failed. In a run the records (`baseline.json`, `check-baseline.json`) are the code's: `run-start` saves each as a git blob and keeps the ids in `run.json` and in a copy outside the work tree (`uw-records/<feature>.json` in the main checkout's git dir, which the guard reads first; `run.json`'s copy is only the fallback when that one is missing), and `verify.js`, `loop-step`, `card-close`, `card-commit`, `full-record` and `fix-step` put back a record that differs from its blob, and the report notes that an agent changed it, or that a record could not be checked because git cannot read its blob. `verify.js --repo` runs that check from the plan's folder, for every repository of the run, before it moves to the repository's folder. The run's files under `.ultimate-workflow/` are never claimed as the card's work.

## Related tests

`verify.js` without `--full` runs the tests related to the change. Since 5.1.0 a related test must be in a language the test command runs (pytest: Python; vitest, jest, node and the package managers: JavaScript and TypeScript; `go test`: Go; cargo: Rust; and so on). For a runner the plugin does not know, a related test must be in the language of a changed file.

## The session brief, and the reminders

Since 5.1.0 the hooks say nothing at the end of a turn and add to a prompt only the context-size reminder (below). One time in each session (the `SessionStart` hook, in every project) the model gets a short brief: decide the type of each new request. A small fix is done with no talk about a plan. For a feature or a change of requirements the assistant asks one time if the user wants a plan, and runs `/ultimate-workflow:feature` on a yes. For a new project it offers the same command. Open plans are named by file name, to be spoken about only when the request is about one. The model decides, because it reads the request and a hook sees only files; the decision is not exact, and `evals/plan-offer/` measures it.

The reminders (the plan is not confirmed yet, the test plan is not confirmed yet, code changed since the last full test run, several plans are open and none is chosen) are printed by `node hooks/status.js` on request. The commit check names whatever is missing.

## Which plan

The plan the check reads is chosen, not guessed. One open plan is the plan. With several open plans and no pointer none is chosen: a commit goes through unchecked and says so, until you pick one with `experts.js use --plan <file>` (the commit message prints the command with its full path; any `experts.js` command given `--plan` picks it too). A plan marked `phase: done` is closed.

Documentation (`.md`, `.txt`) never counts as code. Neither do diagrams, because a plan often needs one before it is confirmed: diagram sources (`.mmd`, `.mermaid`, `.puml`, `.plantuml`, `.drawio`, `.excalidraw`, `.d2`) anywhere, and rendered diagrams (`.html`, `.htm`, `.svg`, `.png`) only under a folder named `docs`. A diagram still counts as a change for the related tests, G6 and G7.

### Cards in a plan

A plan split into cards lists them in a `## Cards` section, one bullet per card, written by the plan phase as part of the plan the user confirms (5.1.1), or by `experts.js card-add`:

```
- 8a: Command Deck routes
  paths: dashboard/src/app/skills/**, README.md
  carried: an item left over from the card before; another
```

`brief --card 8a` chooses the briefs and skills from that entry (a plan with only a `Card 8a` heading still works; names are matched whole, so `8` is not `8a`). Since 5.3.0 there is no file-boundary check: a file outside a card's paths is not reported and stops nothing. The `scope` command stays so that an old script still runs; it prints an empty list.

### Concerns

The experts' protocol used to say to leave out anything rated below 8, so a worry that was real but not provable went into the one-sentence `lensVerdict` and nowhere the gate or the user would see it (the quality expert's "one real hole" on card 9 of the re-wash). At review an expert now lists such a worry in `concerns`, at most three, each with the reason it is not a finding. `review.js` keeps the items that have both a text and a reason, counts the rest in `expertLane.concernsDropped`, and ignores a core lens's. `record` stores them in the expert's evidence and prints them, the ledger's review row counts them, and the review and experts commands list them for the user. A concern never blocks a commit; judging the open catches in the ledger is not part of this.

### Experts per card

A card may carry its own experts: `experts: [frontend, quality]` under its entry, written with `card-add --experts frontend,quality` (or `--experts none` for the empty list). The plan's `experts:` line stays the default and the ceiling: a card's names must be installed experts that are also in that line, and `card-add` refuses anything else. Which set applies is worked out from the changed files at the moment of use, not from a pointer: leave out the plan, `.ultimate-workflow/` and test files, and if every remaining file is covered by the paths of cards that all carry the field, the commit is held to the union of those cards' experts. A file no card covers, a card with no field, a field that is not a subset, or no Cards section gives the plan's line, unchanged, so an edit outside the card brings the full panel back by itself. `experts.js read --plan P` prints both (`experts`, `effective` with its `source`, `cards` and `reason`), `status.js` shows the narrowing, and the G6 message names the card. The limit: the field is written by the session, so a card with a wide `paths` glob and a narrow field can still under-review; the subset rule and the visibility are the guard, not proof. The recheck can still add experts, and the experts kept from the last check are added to the set, never taken from it.

### One full run, not three

A passing `verify.js --full` is recorded with the fingerprint of the changes it covered, and G7 accepts it for exactly those changes. Staging does not move the fingerprint (5.2.1): a new file has the same form before and after `git add`, so the full run and the experts check can be made before or after the files are staged. `verify.js --full --if-stale` asks for a full run only when none covers the current changes, otherwise the suite runs as usual. One check (`lib/coverage.js`) answers this for G7, `--if-stale`, the status report and the run: the record must be a passing full run of the plan's own `test_command` and, when the plan has one, its `check_command`, on exactly the current changes. The user may override it for one tree with `verify.js --override --reason "<the user's words>"`, only by an explicit instruction and for a commit by hand: the commit check then says "overridden: <reason>", and a new change makes it stale. A run never counts an override; its report notes one it found, and `--override` refuses while a run is active. A skipped run says so and writes nothing, and to G3 it still reads as a full verification. `/ultimate-workflow:experts` uses it, so the build's last full run, the experts check and the commit do not each run the suite. `verify.js` also works at the project root now, so a run started in a subfolder leaves its record where G7 looks. A build whose arguments name no plan takes its verify command from the active plan; before, it got none and its closing full run never happened.

### Merges (4.2.1)

Committing a merge used to ask the experts to review everything the other branch brought in, which was reviewed where it was made: 36 files and about a million tokens on one card, or a stop for the user. Now, while a merge is being committed (`MERGE_HEAD` exists, no unresolved conflicts, tracked files in the working tree equal to the index), the changes the gates look at are the merge's **combined diff**: what is in neither parent. A clean merge has none, so G6 has nothing to review; a hand-resolved conflict shows only the resolution. If anything is unclear (an unresolved conflict, an edit not yet staged), the whole diff against HEAD is used, so doubt means reviewing more. A changed-only recheck is refused during a merge.

The experts check right after a review of the same changes runs no experts again: when the last recheck and every expert the commit needs already reviewed exactly this fingerprint, `prepare --delta` says `upToDate` and the check only runs `experts.js check`. Any change after the review makes it run as usual.

G7 still applies, on the **tree** that will be committed: a merge's combined diff can be empty while its tree has never been tested. A merge whose tree equals HEAD's, or differs only in documents, needs no run.

To see what is new in a merge before committing, in PowerShell with the merge staged:

```
$c = git commit-tree (git write-tree) -p HEAD -p MERGE_HEAD -m tmp
git show --cc --format= $c
```

`git merge` that commits by itself is not seen by the hooks, which only see `git commit`.

**Files a test run rewrites.** After a run, `verify.js` names any file the run rewrote that the plan does not list, with the exact `volatile_paths:` line to add. A refusal from G6 (stale evidence) and a G7 warning or refusal (moved fingerprint) point at `volatile_paths` too, since a fingerprint that moved with no code edit is usually such a file.

### The long-conversation reminder (4.2.0)

Not a gate: on each prompt the hook reads the last turn's context size from the end of the transcript, and past 600k tokens (and again every further 600k; 80k from 4.7.0 to 5.0.1, 150k before) adds one line suggesting `/handoff` and a new session. It never blocks, runs in any repository while the gates are on, and keeps its state in the system temp folder. `ULTIMATE_WORKFLOW_CONTEXT_REMINDER` sets the size in tokens; `0` turns it off.

### Which tests run when (4.1.1)

Until 4.1.1, every check asked for the whole suite, so a one-line change waited for every test. Now `node hooks/verify.js` decides from the uncommitted changes:

| Situation | What runs |
|---|---|
| While working (each build round) | Only the tests related to the change: `test_related_command` from the plan, with `{files}` (the changed files) or `{tests}` (the changed test files and the tests that import or use a changed file) |
| No `test_related_command`, a template with neither placeholder, no git, or no related test found | The full suite (as before 4.1.1) |
| A manifest or lockfile, compiler or test-runner config, test setup, CI file, a path in `full_suite_paths`, or more than 20 files changed | The full suite |
| The end of a build | The full suite, once (`verify.js --full`); the build's round is green only if it passed |
| A card of the unattended run | The related tests only; the card is committed on a passing related run of exactly its changes |
| The unattended run, after its review and the review fixes | The full suite, once, in one step with the read of its record (the verdict). A failing run is made one more time, then fixed in the loop with no file limit; each extra file is listed with its reason and a review checks the fix. A run with red tests or uncommitted repairs is never shown as ready |
| Before a commit by hand | A warning when no passing full run exists at the current fingerprint of the changes |
| Only documentation changed | Nothing |

Files that tools rewrite on every run (a test-timing file, a live database) go in the plan's `volatile_paths` (comma-separated globs, 4.1.2). They are left out of the changes everywhere, so a test run that rewrites them makes neither G6's experts review nor G7's full run stale. Run the full tests before the experts check (`/ultimate-workflow:experts` does), so nothing the tests write lands after the review.

The gates read the plan the commands last worked on: `experts.js` records it in `.ultimate-workflow/active-plan` whenever it is given `--plan`, and so does every phase script (4.1.2). With one open plan that plan is read with no pointer; with several and none recorded, none is chosen (see "Which plan").

Only a real full run counts for G7: `verify.js --full`, or `test_command` as the whole last command (after `cd x &&`). `npm test -- one.test.ts` or `npm test | tail` narrow or mask the run, so they never satisfy G7. The model never passes a file list: the changed files come from git. Examples of `test_related_command`: `npx vitest related --run {files}`, `npx jest --findRelatedTests {files}`, `pytest {tests}`, `node --test {tests}`.

They are **completely inert** in a repo with no `PRD.md` and no `PLAN-*.md`, so trivial work in an unmanaged project is never blocked. They fail open: an internal error blocks nothing.

Set `plan_confirmed` to `true` only after the user has confirmed the plan, and only through the confirm command. `tests_confirmed` is set by `experts.js code-confirm`, or by the confirm command on the user's yes. Setting either by hand to clear a block defeats the only thing the gate does.

Since 5.4.1, on Claude Code the user confirms the plan once, in the plan dialog. Before `EnterPlanMode` (plan mode allows writing only its plan file) the session writes `.ultimate-workflow/run/confirm-target.json` (`out`: `PLAN-<name>.md`, `run_folder`: `here` or `new`, and optionally `from`: the plan file it shows). The `PostToolUse` hook of `ExitPlanMode` (`hooks/gate.js`) runs the same code as `present --from <the plan file shown> --out <out> --confirm plan_confirmed` only when the dialog's answer is an approval, and of the same plan file when the target has a `from`, and says so in one line. The fallback command takes `--run-folder here|new`, so the answer is kept. A rejected plan, a missing or mismatched target, or a target that is not a `PLAN-<name>.md` confirms nothing, and the hook says why. A command line that a session types is never the source. Where the hook does not run (Cursor, an older install), the session falls back to the command, and the user runs it if the host refuses it. The answer to the run-folder question is written into the plan with the confirmation, so the run asks it again only when the folder changed since (uncommitted changes, another run) or the plan has no `run_folder`.

## The unattended run: folder, setup, checks and notices (5.3.0)

The run works in its own worktree (the default place is in `memory/holds.md`, known limits), and its commands stop in any other folder. On a restart, uncommitted work of that folder is saved to a side branch, `uw/saved/<feature>-<n>`, and the run goes on. A card stops only for the risks in `memory/holds.md`; every other change is a note in the report. There is no round limit while the failing tests change: code compares their names, the first repeat brings a root-cause analysis before the next try, and a card stops when failing tests seen before come back after that, or after 5 rounds whose failing tests code cannot name. Run start checks the git identity, `setup:` and `setup@<name>:`, and folder links into another checkout. The confirmation refuses a plan that run start would refuse. The decisions check lists what it did not read. A held decision and a stop send a desktop notice when they happen, and one notice comes at the end. Details: `phases/run.md` in the plugin.

## Why it is on by default

In 3.x the gates were opt-in, because a default-on mechanism that fails open invisibly is worse than an opt-in one somebody chose: a hook that never loaded, a hook that crashed, and a hook that correctly allowed everything all look identical from outside. 4.1.0 turned them back on once a silent no-op could be made visible, and real runs showed agents drifting off the workflow when nothing held them to it. 5.0.0 kept that and removed everything that blocked during work: thirteen checks became one, because blocks during work stopped sessions for things they did not do or could not fix.

The sign that the hook is really loaded is the **commit-time stamp**, `.ultimate-workflow/commit-check.json`, written only when the check runs on a commit. If you commit and `status.js` still says "Last commit check: none yet", the hook is not registered. **Hook config is read at host startup**: restart after installing or updating. A `.ultimate-workflow/heartbeat.json` left by 4.x is ignored and can be deleted.

## Check it is actually running

```bash
node hooks/status.js
```

Reports the stage, the reminders a turn would get now, whether a commit would pass and what is missing, the last full test run, and when the check last ran.

### For scripts and CI

```bash
node hooks/status.js --json
```

Exit is always 0, so it stays usable under `set -e`.

```jsonc
{
  "gates":    "enabled|disabled",
  "stage":    "none|bootstrap|feature",
  "file":     "/abs/path/PLAN-feature.md",   // null at stage none, or when several plans are open and none is chosen
  "state":    { "plan_confirmed": false },   // the plan's front matter, present keys only
  "reminders": ["The plan is not confirmed yet. ..."],
  "fullVerify": "never|fresh|stale|failed|n/a", // the last full test run, for G7
  "lastCheck": { "outcome": "checked|refused|exempt|could-not-check", "missing": [], "at": "..." }, // null before the first commit
  "leftoverHeartbeat": false,                // a 4.x heartbeat.json that can be deleted
  "experts":  {                              // null outside a feature
    "decided": true, "selected": ["security"], "available": ["architect", "developer", "quality", "security", "softarch"],
    "openFindings": 0,                       // blocking findings still open
    "commit": { "allowed": false, "reason": "Gate G6: ...", "missing": ["experts"] }
  }
}
```

Treat the key names as a contract. The human report and this object are rendered from one computed value, so they cannot disagree with each other.

## Claude Code only, and why

**Cursor, Codex CLI, Gemini CLI, and claude.ai get the workflow as prose.** The checkpoints are observed, not enforced.

That scope is measured, not assumed. On Cursor 3.17.19 a pre-edit hook returning `deny` is honoured for reads and **ignored for writes**: the file is created, and the following event reports success, so the model is never even told it was blocked. Shipping gates there would look like enforcement while providing none. The unattended run's `card-commit` and `experts.js check` ask the same commit check on every host.

The Codex and Gemini hook contracts are documented and look nearly identical to Claude Code's, but neither has been exercised against a real payload. Every defect found on the hosts that *were* exercised — a UTF-8 byte-order mark that makes payload parsing throw, absolute paths defeating test-file detection, `workspace_roots` in place of `cwd` — was invisible in the documentation and failed open.

Until someone records real payloads with `internal/hook-dev/record.js`, those hosts get prose. Prose that works is better than enforcement that silently doesn't.

## One plan for several repositories (5.2.0)

A feature that changes more than one repository has one plan, in the main repository. The user picks the main one when the plan is made. The plan's header names the others, and gives each its own commands:

```
repos: demo=../project-status-demo
test_command: uv run pytest
test_command@demo: npm test
test_related_command@demo: npx vitest related --run {files}
```

A card path in another repository carries its name: `demo:src/lib/**`. A path with no name is in the main repository. A card may have paths in more than one repository. `card-add` refuses a name the header does not declare, and a path that leaves its repository.

In the unattended run:

- `run-start` makes `uw/run/<feature>` in each repository a card names, and refuses, before it makes any branch, when one of them has uncommitted changes, another run's mark, or no test command.
- A card runs the tests of each repository it changed (`verify.js --plan <plan> --repo <name>`), and `card-commit` commits in each, the main repository last. The plan's card line holds each commit: `committed: 1a2b3c4 demo=5d6e7f8`.
- Two commits are not one step. When a later one fails, nothing is undone: the card is parked, and the reason says which repository has a commit.
- A parked card's work is on `uw/parked/<feature>/<card>` in each repository that had changes.
- The full suite after the review runs in each repository that got a commit, and one review reads the changes of all of them.
- The plan, the run's records, the journal, the report and the harvest are in the main repository only.

By hand, the commit check works in the main repository as before. Another repository has no plan of its own, so a commit made there by hand is not checked.