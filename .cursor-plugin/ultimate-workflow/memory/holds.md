---
description: What stops the workflow, what is only a note or a warning, and why. Decided by the user, one hold at a time.
read_when:
  paths:
    - hooks/lib/gates.js
    - experts/autopilot.js
    - phases/**
    - commands/**
  keywords:
    - a hold
    - a stop
    - needs-decision
    - park
    - gate
    - confirmation
    - adding or removing a check
updated: 2026-11-26
---
# Holds: what stops the workflow

**The principle:** focus on the plan and on the right tests. The build covers the tests and achieves the goals of the plan. A plan gives a high-level view. It cannot list every change.

**Before you add a stop:** a new stop needs the user's decision. When no rule here asks for a stop, use a note.

**Levels.** *Stop*: the work waits. *Repair*: the agent or code repairs it and goes on. *Warning*: shown at the moment, the work goes on. *Note*: written in the report.

**Big question** (used below): it changes the goal or the behaviour the user sees, or it is about a new dependency, a schema, an external service or a security setting, or it contradicts the request. A question about behaviour that the request, the plan or a document of the project already answers is not big.

## Plan and tests

| # | Rule |
|---|---|
| 1 | Only larger work waits for the user to confirm the plan. Small work is the light tier: a few files, a clear scope, no new module, contract, schema or external service. When in doubt, the work is larger. |
| 2 | Only a big question goes to the user. The agent decides the others and lists them in the plan. |
| 3 | The plan structure check keeps all its rules. It runs before the user sees the plan, and the agent repairs the plan. |
| 4 | Code confirms the tests. Only a big question goes to the user. It adds the test files that a card's tests name to the card's paths; a file that another card lists is a note. |
| 5 | No size check of plan claims. A test covers a size goal. The agent repairs missing build input. A cited document that does not exist and that no card writes is a note: it parks no card. |
| 6 | Setup questions stay: replacing a plan file, each bootstrap document. |
| 33 | The plan can name a check command (`check_command:`: lint, format, types). The user confirms it as a command the run executes. Code runs it with each full test run, and a full run counts only when it ran this command (rule 28). In a run, a failure goes to the repair of the full run, and the run is never ready while it fails. By hand it is a warning (rule 28). A command that failed before the work is recorded and does not block; the report says that its new errors are not seen. A command that cannot run stops the start of the run. |

## Start of a run

| # | Rule |
|---|---|
| 7 | Stop when the user's work is at risk or the run cannot work (wrong folder or branch, a session folder that does not hold every repository the cards use, uncommitted files in the run folder at a first start, another active run, a folder link into another checkout, unsafe restore of parked work, no git author, old git, failed setup command). Uncommitted files in the user's own checkouts do not stop a run: the run never switches them. On a restart, save uncommitted changes of the run's own folder to a side branch, name it, and go on. Stop when the folder is not proven to be the run's own, or the save is not safe. Delete nothing. |
| 8 | Ask for a new confirmation only when goals, needs or a command the run executes change, or for a big question. Code confirms changed tests again. The structure check still runs. |
| 9 | Tests that fail on each repository's base at run start are old: code records them, shows them at the top of the report and they do not block; stop only when tests cannot run or failures have no names. A related run is judged against the same list as a full run, and passes when only listed tests fail. It does not excuse a test that the Tests section of a running card names, and it records nothing as old. Old failures excuse nothing when the test command stopped before its last part (`first && second`): the tests after it did not run. |

## Each card

| # | Rule |
|---|---|
| 10 | A new test that passes before the code: the tester gets one repair pass. Then build, report "not proven" with the reason, and the final review checks it. A pinned test and a passing verify test stay allowed. |
| 11 | No round limit while the failing tests change. Code compares the list of failing test names from the test run, not error text. When a list repeats, the agent analyses the reasons, states the root cause and plans a different fix before it tries again. Stop when a list that was seen before comes back after that; the stop shows the analysis. When code cannot read the names, stop after 5 failed rounds. Two more stops: a round that changes no file and fails the same tests as the round before, and a second round in a row that changes no file and whose names code cannot read. A fix that only a person can make (a refused edit of a protected file, a denied permission, a step the environment rule forbids) stops the card at once, and the status and the report name the action in one line. A resume of the card marks that stop as handled by the user, and it is not given to the card again. |
| 12 | No test change stops the build. Code finds each changed test. The report lists it with its reason, and the final review checks it. |
| 13 | A dispute that is only about a test never stops the build: repair it and flag it in the report. |
| 14 | The agent may install the listed dependencies of the project inside the run's own folder: those that the last commit lists and those that the confirmed plan names. This limit is an instruction to the agent; code does not enforce it. It must not link or change anything outside it. It starts and stops the project's app only with the `App start:` and `App stop:` commands under `## New tools` of the confirmed plan (rule 8 covers a change of one), and never touches the containers of another checkout. Stop when it cannot repair the problem inside these limits. The report lists each repair. Code cannot fully enforce this: a package setup script can act outside the folder. |
| 15 | Stop only for a new dependency or a new package source that the plan does not state, forced versions included. The plan states each tool, package or binary to install in `## New tools`, with its install command; the user approves them all once, with the plan, and a light plan with a new tool waits for that approval (the user, 2026-12-14: an overnight build waited 5 hours for routine approvals). Other manifest changes are notes. Repair a broken manifest. A source that changes only in a lockfile is a note. Code reads each common manifest format. When it cannot prove that a change adds no new package or source, it stops on that change when the plan does not state it. |
| 16 | Stop only for an edit of an existing migration, or a change that removes data. Other schema changes are notes. Code only finds common data removal commands. A removal only in the rollback function of a new migration is a note; when code cannot tell which function holds it, stop. |
| 17 | Stop only for sensitive files: real environment files, package access settings, code approval rules, automated workflows, security settings. Example environment files and container files are notes, and the final review checks them. |
| 18 | A new environment variable is a note. The report lists it under "check before release". |
| 19 | Stop for a new external host that the plan does not name. |
| 20 | A deletion or rename stops only for a migration or a sensitive file of rule 17, when no plan line asks for it. Others are notes. |
| 21 | A choice that the agent marks major stops the card. The agent can mark any choice. The card's choices are those its last round lists; each round is shown the choices declared before it. Its instructions must not give a note as an example of major. **With rule 13:** a major change of the behaviour, the flow or the goals is marked major, also when a test dispute led to it. A choice only about a test is not. |
| -- | An exported or public name that the work adds, changes, removes or renames is a note. |
| 22 | Two cards in a row with the same real cause stop the run. For red tests, the same cause is the same list of failing test names. Never compare only the start of a message. |
| 23 | A card waits for the cards it depends on. |
| 24 | Run commit: when only the test result is out of date, run the tests again and retry one time. A failed test, a second file change, a wrong branch, a git refusal and mixed old edits stop the card. A card that changed no file closes with no commit: a task card only when no file at all is changed and the tests it named in its own targeted file passed at this commit. |

## End of a run

| # | Rule |
|---|---|
| 25 | No file limit on the full-suite fix. List each extra file with its reason; a review of the fix checks it. It reads what changed since the last complete check, and when that is small, only the experts whose selector names it read it. |
| 26 | The final review and the harvest wait until no card is held. |
| 27 | Keep the safety stops of the final repairs. Use rule 11, not a limit of tries. Never show a run as ready with red tests or uncommitted repairs. A review fix that needs a decision, declared or found by code, is no stop: its edit goes to `uw/held/<feature>-<n>`, its files go back, and the other fixes go on. Stop only when its files are also in a fix that waits for its commit, or they cannot be set aside safely. The report names the finding, the decision and the branch; a blocking finding stays open. |

## Commit and work by hand

| # | Rule |
|---|---|
| 28 | One check decides whether a full test run covers the changes. It counts only a passing run of the plan's test command, and of its check command when it has one, on the same tree. By hand, a missing or old full test result is a warning. Run commits still need tests (rule 24). By an explicit instruction the user may override the check for one tree, for a commit by hand only; the override is recorded and the commit check says so. A run never counts an override: it needs a passing full run, and its report notes an override it found. |
| 29 | By hand, a commit needs an expert review of the exact changes when an expert's selector (`review-when`) names them. A change that no selector names needs none. A final review always has security. |
| 30 | Only a finding with high confidence and high severity blocks. The agent can repair it without a question; it asks only to leave it open. It repairs or lists the others. |
| 31 | The memory check never stops. Rebuild an old index, in a run and by hand. Warn about what cannot be repaired. |
| 32 | Keep these questions: "do you want a plan?" for a feature, approval of the proposals of a harvest that the user asked for, commit only when the user asks. The lessons of a run and of `/ultimate-workflow:feature` are committed with no question: the merge is their approval. A lesson that cannot be written is refused by itself, with its reason in the report, and the others are committed. A lesson never changes the text of an agent, a command or a skill, and `check --range` names the lesson commits it passed over. Work committed after the review and before `run-finish` is not recorded as reviewed. |

## Accepted risk

Rules 11, 12 and 13 together let a build weaken a test until it passes. The report and the final review are the only checks. So both must get every test change.

## Known limits of the code

- **Rule 1:** code cannot judge the size of work. The agent writes `tier: light`; the report and the commit show it.
- **Rule 9:** a run also stops when its branch already holds work and the tests fail: no failure can then be shown to be old. By hand, the first full run records nothing when the branch holds commits that the default branch does not have, or when code cannot tell the default branch (no `origin/HEAD`, and not exactly one of `main` and `master`). A failure that is not recorded only warns at commit.
- **Rules 10, 11 and 13:** a build by hand with no `feature` and `cli` stops after 3 rounds, stops when new tests pass before the code, and asks the user about a test dispute.
- **Rule 11:** code takes the names from the record that `verify.js` writes for a failed run (`.ultimate-workflow/verify-failed.json`). It trusts them only when they account for every failure and no file changed after that run. It knows the failure lines of node:test, TAP, pytest, jest, Go and Cargo; the failures of another runner count as unreadable. A loop gets one root-cause step for a repeated list; after it, any list seen before stops the loop. A red round whose tree (the commit and the changes, as the failed run recorded it) and failing tests are those of the red round before changed no file, and stops the loop at once. A round with no failed run of `verify.js` says "verify did not run or could not read the failing tests"; two unreadable rounds in a row on the same tree (the commit and the changes of each repository, read by code at the loop step) stop the loop too. A fix that only a person can make is named by the agent (`humanAction` of the code round or of the diagnosis): code cannot tell a refused edit or a forbidden step by itself, so an agent that does not name it still runs the rounds above. The unreadable rounds are counted over the whole loop, and the second one gets a root-cause step too. **A loop can still go on with no end** when each round has a list that is new: test names that change each time (a random or time value in a name), or other tests that fail each time. When an agent chooses which tests to run (a plan with no related command), another choice also gives another list. A test is known by its printed name only, so two tests with one name in two files count as one.
- **Rule 12:** code finds a changed test by its path (test names and folders, snapshots, fixtures, test data, `conftest.py`). It misses other files that a test reads. Tests that the build adds before the code, in a new file or in a file that was there, are the planned ones and are not listed. For a file that was there this holds only while the change removes and edits no line and adds no skip mark: an added line that changes an older test in another way is not seen. A damaged record of test changes is reported as unreadable and is not written over: later entries go to `test-changes.unsaved.json` (the same for the extra files of rule 25).
- **Rule 30:** when only confirmed findings keep a run from recording its review, the run saves the review. A resume on the same committed work records the saved review again, so that a dismissal still matches its finding, and asks no reviewer and starts no fix. A new commit makes the resume review again. A review with a finding that got no verdict is not saved.
- **Rules 16 to 19:** code knows only common data removal forms; a security setting by its file name and format, not one inside program code; environment reads in JavaScript and Python only; a host only in an `http` or `https` URL. It does not read test files or volatile files for variables and hosts.
- **Rule 22:** a card that stopped on red tests is compared by its list of failing names only; with unreadable names it matches no card. Any other park is compared by its whole reason without punctuation. Numbers stay, and only a hash (7 or more of 0-9a-f, with a letter) is taken out. So two reasons with one real cause and another time, round or line number count as different.
- **Run folder:** a run always works in its run folder `<session folder>/.claude/worktrees/uw-<feature>`, which mirrors the session folder: one worktree for each repository the cards use, at the same place. The root repository's `info/exclude` names the nested repository folders. A tool that looks in parent folders (Node package lookup, some lint and type settings) can then read files or installed packages of the session folder, so a missing `setup:` step may not show. A tool of the main checkout that reads hidden folders can see the run's files. Delete a finished run folder with `git worktree remove`.
- **Rule 33:** a check has no failure names. So an old failing check excuses the whole command, and a repeat is counted as unreadable under rule 11. `check --range` reads the expert review only: it runs no check and no test. With a check command in the plan, a test command that you type directly records no passing full run: run `verify.js --full`. A run start tries the check command also when it keeps the record of the old tests.
- **Rules 28 to 31:** a commit by hand is not checked when no plan is open, or several are open and none is chosen. The hook does not see every commit that a script builds at run time.
- **Rule 28:** only the main session runs the override (`verify.js --override --reason "<the user's words>"`), on the user's explicit instruction, and it refuses while a run is active in the folder. A run never counts an override. Code cannot tell who typed the command, so by hand an agent that sets out to cheat can still run it or write its record.
