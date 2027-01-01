# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [5.10.3] - 2027-01-01

- **A repeat review of a small fix asks fewer experts.** When a complete check has read the earlier fixes and the full test run needs one more fix of at most 600 changed lines, only the experts whose `review-when` names that change read it. With no such expert, the correctness lens reads it. Security reads it only when the change is in its area; the review of the whole branch always has security, as before. In a real run five experts read 10 new lines for 359k tokens.

## [5.10.2] - 2026-12-31

- **A lesson can correct a line.** The harvester names the old text in `replaces`, and the new text takes its place. When the file does not hold the old text exactly once, the lesson is not written and the report says why. Before, each lesson was added: in a real run the old sentence stayed in `AGENTS.md` beside its correction, and a docs test failed.

## [5.10.1] - 2026-12-30

- **A repeat review reads only what is new.** When the full test run needs a fix after the review fixes were checked, the experts now read what changed since that check, not all the fixes again. When that check was not complete, or the plan has several repositories, they read all the fixes as before. In a real run the second check read 483 changed lines for about 18 new ones and used 644k tokens, 6% of the run.

## [5.10.0] - 2026-12-29

Fewer false stops of the unattended run, from its real runs of December 2026.

- **A lost answer does not stop finished work.** `card-close` and `park` save their answer, and the run reads it or asks one more time. `card-close` on a card that the run branch already holds returns that commit. An agent that ends without its answer, for example at its turn limit, parks its card and the run goes on, and a reviewer is asked one more time; before, it ended the run.
- **A review fix that needs a decision waits on its own.** It goes to a branch `uw/held/<feature>-<n>`, and the other fixes go on. The report names the finding, the decision and the branch, and the run is not ready while a blocking finding is open.
- **Plans do not overwrite each other.** The run files of a plan are in `.ultimate-workflow/run/<feature>/`, and each new run folder is directly under `.claude/worktrees/` of the main checkout.
- **Cards close with the right information.** On a resume the card reads the user's answer first, and a stop for a person that the user handled is not given to it again. A card with passing tests and no changed file closes as done. The report shows parks for each commit.
- **Fewer parks for reasons outside the work.** Known old failures do not fail a related run, a missing cited document is a note, a test run can be longer than 10 minutes (host setting `BASH_MAX_TIMEOUT_MS`), and an agent can start and stop the app with the commands that the plan names. One related command with runners of two languages runs both.
- **Lessons are in the same pull request.** They are the last commits of the run branch, one for each file, and only traps, reasons and open faults are kept. No `uw/harvest/` branch is made. A lesson never changes the text of an agent, a command or a skill. A lesson that cannot be written does not keep the others out. Work that is committed between the review and `run-finish` is reported as not reviewed.

- **An old failure hides no other tests.** With `first && second`, one accepted old failure in the first suite passed the run although the second suite never started, in 5.9.0 also for a full run. Now such a run does not pass, and run start says how to write the command. Code sees only `&&` and `|| exit` in the text of the command: a suite that is skipped inside `make test` or `npm test`, or by an earlier `&&` of a longer command, is still not seen.
- **Fewer questions.** A question about behaviour that the request, the plan or a project document already answers does not go to the user.

Not merged: the overlapping reviewers. A replay of 5 past reviews found 7 of 19 known findings with the merged ones, so all reviewers stay. The counts are in `evals/experts/results/README.md`. The code has about 470 lines more than 5.9.0; the plan's goal was fewer.

## [5.9.0] - 2026-12-14

- **The implementer edits files only with Edit and Write.** `agents/uw-implementer.md` forbids shell writes (`python3` heredoc, `sed -i`, `cat >>`, `tee`, `echo >`), formats with the project's own script or local binary (`pnpm fmt`, `pnpm exec prettier`, never `npx` or `pnpm dlx`), and runs each allowed command on its own, never chained with an edit. Shell writes made the host ask for approval and stalled an unattended superpose build.

- **New tools are approved with the plan.** Every plan has a `## New tools` section: each tool, package or binary the work must install, with its install command and why, or "None.". The user approves them all once, with the plan, so a build does not stop overnight to ask for an install. A light plan with a new tool waits for that approval. A tool the build needs that the plan does not name still stops once (holds rule 15). From an overnight superpose build that waited 5 hours for routine approvals.

## [5.8.2] - 2026-12-11

Release of the 5.8.1 changes from main; no code changes.

## [5.8.1] - 2026-12-11

Fixes from the Cortex M0b run on 5.8.0 (a plan of three repositories in a workspace folder that is no repository).

- **A fix only a person can make.** A code round or a diagnosis that names such a fix in `humanAction` (an edit of a protected file such as `.claude/**` that was refused, a permission the host or its classifier denied, a step the environment rule forbids, such as to recreate a container) stops the card at once, held for the user with no decision. Its reason, and so its plan status and its report line, starts with `needs a person:` and the action. The full run does the same and gets no fix round. Card b.13.ci had run 5 rounds against a refused edit of `.claude/settings.json`, and card v.hello 3 rounds against a container the run may not recreate.
- **No readable run, nothing changed.** A red round with no failed run of `verify.js` says "verify did not run or could not read the failing tests" in place of "verify.js recorded no failed run". Two unreadable rounds in a row on the same tree stop the card at the second; the limit of 5 unreadable rounds stays for a loop that changes files.
- **A folder with no test command of its own.** A plan with `test_command@<folder>` for each repository and no `test_command` gets `verify.js` in the run: each card is tested with `--repo <folder>`, is committed with the related-test record (no G7 refusal for a missing full run), and the full run at the end is made in each repository only. Before, the build agents got no test command, the commit gate asked for a full run that nothing made, and the full run at the end was skipped.
- **card-close runs once.** A `card-close` that runs again in the same session after its answer said ok prints that answer and changes nothing. A second run had found nothing to commit, and the run parked a committed card.
- **A bare `--resume` keeps held cards held.** A card held for a decision of the user is not run again from its tests by `--resume`; the report names it with both commands, and only `--resume <card>` (with or without `--accept`) settles it.

## [5.8.0] - 2026-12-05

Four changes from the host-practice review, built by the plugin's own unattended run, and the fixes that run showed.

- **Agent frontmatter.** Every agent has `maxTurns`. uw-runner and uw-explorer run on Haiku, and uw-implementer on Sonnet. The routing in code stays as the override.
- **Expert skills as pointers.** A phase prompt lists each chosen skill as its path and one line on when to read it, and no longer pastes its text. `experts.js attribution`, the `expert-attribution` command and the ledger report give, for each expert and skill, offered, read (a Read of the pointer path in the agent's own transcript) and cited (a basis that passes its check), the offered-to-read and read-to-cited rates, and the skills never read. Rows of earlier versions are listed apart as paste-era. A skill counts as read once per offer, however many times its file is read, and an expert of `/review` or `/experts` (labelled by name alone) is matched as a review.
- **Fewer notices.** The parts, cards and tests-seen records and their commit and run-report notices are removed; a goals, needs or command change still asks for a new confirmation.
- **`/code-review` only when nothing else reviews.** `prepare` writes the review-when selection before security is added, and `review.md` names `/code-review` only with no plan and an empty selection.

Run fixes:

- **Test time in a run.** Inside the unattended run a broad change (many files, a config file, `full_suite_paths`) runs its related tests, since the run makes one full run after all the cards. Test runs get a 10-minute Bash timeout.
- **Read-only plugin folder.** The rule names the folder of the plugin that runs the build, and a card's paths guide its work without limiting it.
- **A round that changed nothing.** The loop stops when a round changes no file and the same tests fail as in the round before.
- **A loop stop is not a decision.** A loop stop or a git failure parks with `park --stop`: the card waits for the user but holds no decision, and `--resume <card>` brings its work back with the stop reason as background.
- **Decisions of the last round.** Each round is shown the choices declared before it and lists those its work still holds, so a major choice a later green round undid no longer parks the card.

## [5.7.2] - 2026-12-02

Fixes from the real run on scrapper-tool (a dependency update, light tier on 5.7.1, audit clean).

- **A new verify test file.** The tests check no longer refuses a verify test whose `file:` names a test file that is not written yet when the file is in the verify card's own paths. The run removed four `file:` lines to get past it. A missing file outside those paths is still refused. At commit, the verify test files are read again for a test that fakes the module of its own need, since such a file may be written after the confirmation.
- **Setup in the light tier.** `build.md` runs the plan's `setup:` commands before it takes the baseline, through the new `experts.js setup --plan <file>`. It runs each command in its folder only as the user confirmed it (as `run-start` does), and stops on a changed command or a failure. The light tier had no step that ran them, so the session ran them by hand.
- **`ledger catch --by critic:<angle>`** counts as a critic catch, with the angle in front of what was caught. It was refused five times in the run.

## [5.7.1] - 2026-12-02

Fixes from real Run 3 on 5.7.0 (447k tokens, ready, audit clean).

- **Plan name.** The plan file, branch and run folder are named from the dialog's title without a leading "Plan:" and without text in brackets, and stop at a whole word within 40 characters. Run 3 got `PLAN-plan-swiss-franc-prices-in-parse-price-fr-19-90-fr-19.md`; now `PLAN-swiss-franc-prices-in-parse-price.md`.
- **Report noise.** A verify test that passed on its first run is said in the summary and as "not proven", and no longer a third time as an agent decision. A test change gets its planned reason also when the plan's test rows name no file but the file is in the card's paths ("reason: missing" in Run 3).

## [5.7.0] - 2026-12-01

A simpler plugin on Claude Code's own defaults, after real Run 2a on 5.6.0. By the user's decision, rule 9 and the run-folder limit of `memory/holds.md` changed, and the function rule's row names exported or public names only.

### Changed

- **The plan dialog is the confirmation.** The user approves the plan in Claude Code's plan dialog, and the hook of `ExitPlanMode` writes it, with `plan_confirmed: true`, to `PLAN-<kebab-case of its first # title>.md`, from the dialog's own plan file (or the plan in its answer). A `PLAN-` file of that name that holds another plan is left alone, and the hook says so. Where there is no plan dialog (Cursor), the plan is shown in chat and the user runs the confirm command.
- **A run always works in its own worktree** under `.claude/worktrees/` of the session folder. `run-worktree` makes it; there is no folder question.
- **Old failures (R2-a, rule 9):** every test that fails on the base tree when the run starts is old. Code records it with no question, shows it at the top of the report, and it does not block. No plan line decides this, so the old test that Run 2a's plan named in its own words is recorded as old. By hand, the first full run records them as before.
- **Review and experts check are one step (the user's decision 2).** A review of the working changes (`/ultimate-workflow:review`) records the evidence the commit gate (G6) reads, so a commit by hand follows it with no experts check. A change after the review needs a new review. `/ultimate-workflow:experts` stays as the cheap re-review after a small fix: it reviews only the files changed since the review, with only the experts that had findings in it, and the review of each other expert carries to the new changes (`record` names them in `carriedReviews`). The Full list of `feature.md`, the tier tables and the G6 message no longer name a second experts pass. Rule 29 is unchanged.
- **Notices on the host's defaults (the user's decision 7).** The plugin sends no notice of its own: no desktop notice, no `notifications.md` or `.jsonl`, no `notify` command, no runner step per notice (`stopped:notify`, the park, blocked and warning notices), no finished notice from `run-finish`, and no PushNotification at the end. Claude Code says when a session waits. Everything a notice said is in `report.md`: a stop, each held card with its command, the cards blocked behind one, and the warnings of the context packs (kept in `run.json`). The context-size reminder and its `UserPromptSubmit` hook are gone (`hooks/lib/context.js`, `ULTIMATE_WORKFLOW_CONTEXT_REMINDER`); the host's auto-compact handles a long conversation. `/handoff` stays.

- **Skills at review (value review, decision 1).** The developer's three `always` skills (`surgical-change`, `simplification`, `engineering-principles`) and its language craft skills (`python-craft`, `typescript-craft`, `react-craft`, `go-craft`, `rust-craft`, `java-craft`) load at build only, by its `skills.md`. At review they loaded 133 times and were cited once. `test-craft`, `failure-handling` and the other review skills stay.
- **Only the quality expert adds cases at the tests stage (decision 2).** The tests stage takes the experts marked `always: [tests]`, and no other; the plan's expert list no longer reaches it. The critics, the draft, the merge, `tests-check` and `code-confirm` stay. All 11 tests-stage catches on record came from quality and the critics.
- **Security reviews every final review (the user, 2026-12-02).** A prepare with no `--delta` (the run's review, `/ultimate-workflow:review`) adds security; the check before a commit keeps the selectors. Security's selector also names agent instruction files, action files, log calls with request or user data, IAM and network words, and unsafe deserialization. A commit of documents alone is skipped only when no selector names them. Rule 29: a commit by hand needs a review only when a selector names its changes.
- **Review experts come from the diff alone (decision 4).** Each expert's agent file has a `review-when:` selector (the `skills.md` syntax, with `!<glob>` to leave a file out): code → developer, tests → quality, auth, secrets, input, dependencies, CI or hooks → security, IaC, Docker or CI → devops, model calls and prompts → genai, schemas, migrations and queries → data, UI files → frontend, contracts and imports → softarch, queues and cloud services → architect. `prepare` picks the set (`experts`), the review runs it, and the commit gate (G6) asks for the same set, computed the same way, for the exact changes. Gone: the recheck agent at review (and its "can only add" rule), the plan's `experts:` line as an input to the review or the gate, `record` writing that line, `select --add`, `read --plan`, `card-add --experts` and the per-card narrowing of G6 (`effectiveExperts`), the kept experts of the last check (`keep`), and `review-when-skills`. The plan phase still asks a model which experts give input to the plan.

### Changed: one plan for several repositories, on worktrees (the user's decision, 2026-12-01)

By the user's decision, rules 6, 7 and 9 of `memory/holds.md` changed (design: `internal/design/multi-repo-design.md`).

- **The session folder is the root.** One repository, a repository with nested repositories, or a folder (git or not) that holds several. Card paths are plain paths from it (`api/src/**`), and a path's repository is the nearest folder with `.git` at or above it. Gone: the `repos:` header, the `name:` path prefixes, the main-repository question of `commands/plan.md` (rule 6), and the name parsing of `lib/repos.js`, `cards.js` (`splitPath`) and `phases/plan.js`.
- **A card path in no git repository** is a plan check that the agent repairs before the user sees the plan: `present` prints `noRepository`. `run-worktree` and `run-start` refuse such a plan (rule 7).
- **The run folder mirrors the root.** `run-worktree` makes `<root>/.claude/worktrees/uw-<feature>` with one worktree on `uw/run/<feature>` for each repository the cards use, at the same relative place. It checks every repository before it makes any. A start that stops halfway keeps what it made and names it (`needs: "worktree"`, `made`); `run-start` in the run folder makes the rest. The root repository's `info/exclude` names the nested repository folders. The user's own checkouts are never switched: the in-place checkout, the `.gitignore` commit in the other repositories and the sibling folder `<repo>-uw-<feature>` are gone. Uncommitted files in the user's checkouts no longer stop a run (rule 7).
- **Per repository.** `test_command` is the root repository's; `test_command@<folder>`, `setup@<folder>`, `check_command@<folder>`, `test_related_command@<folder>` and `volatile_paths@<folder>` are the others'. Records and baselines are per repository, and failures on each repository's base at run start are old (rule 9). A resume saves the work of each repository of the run folder on one side branch name; parks stay per repository, keyed by folder. A park with no record of its repositories is refused: the 5.2.x fallback is gone.
- **Commit gate.** A commit in a repository inside the active run folder is judged by the run's plan; one in any other repository with no plan of its own has none (`gate.js`, no `declaredBy`).
- **Review.** Each repository's diff is `git -C <run>/<folder> diff --src-prefix=a/<folder>/ --dst-prefix=b/<folder>/`: paths come out as plan paths, with no regex tagging and no banner. The run script, the context pack, `run-paths` and the handoff translate no path.
- **A run folder that is no repository** (a workspace) has no commit of its own: its plan is not committed, a card commits only in its repositories, and the harvest proposals stay in the report.

### Fixed: the Cursor rules shipped this repository's orders (F7)

- The always-on Cursor rule (`rules/the-ultimate-workflow-guidelines.mdc`) no longer carries this repository's hard constraints ("no `package.json`", its test command), gotchas or memory topicals into every user's project. `mirrors.test.js` now forbids them there instead of forcing them.
- The six on-demand rules (`rules/uw-*.mdc`) are gone: each pointed at one of this repository's own `memory/` topicals and fired on paths such as `hooks/**` in a user's project. This repository reaches the topicals through `AGENTS.md`. `mirrors.test.js` forbids a shipped rule that names one.

### Fixed: report noise (R2-c)

- A test that the plan pins for a card (a `pinned:` line, or every entry of the test in the card's tests marked pinned) is not reported as "Test not proven, it passed before the code".
- Each not-proven test is said once, in the notes.
- A test change with no reason from the agent takes the card's planned tests in that file as its reason, so the report no longer says "reason: missing" for a planned row added to a table.
- No "Function or exported name change" note for a private name: a Python function with a leading underscore, or a JavaScript function that is not exported.

## [5.6.1] - 2026-12-01

A fix from a real Full-tier run on Claude Code. No rule of `memory/holds.md` changed.

### Fixed: the plan dialog confirms the plan again

- Claude Code's plan mode allows writing only its plan file, so the confirm target that `commands/plan.md` wrote right before `ExitPlanMode` was never written, and the dialog confirmed nothing. `plan.md` now writes the draft, asks the run-folder question (`run-place` reads `.ultimate-workflow/run/plan.draft.md`) and writes `.ultimate-workflow/run/confirm-target.json` before `EnterPlanMode`, while writing is still allowed. `feature.md`, `phases/run.md` and `docs/gates.md` say so.
- The target's `from` is optional (`hooks/lib/plan-confirm.js`). With none, the hook writes the plan file the dialog shows; with one, it still confirms only that same file. Approval only, the `out` check and the `run_folder` check stay.
- `experts.js present` takes `--run-folder here|new`, and the fallback command in `plan.md` step 5 passes it, so the user's run-folder answer is not lost.

## [5.6.0] - 2026-12-01

Two savings chosen by the user (status review 2026-12-01, item 8). No rule of `memory/holds.md` changed.

### Changed: no card that only runs the full suite and the checks (R15)

- The plan prompt tells the planner never to write a verify card whose only work is to run the full suite and the checks: the run ends with one full run of the test command and the check command, which does exactly that. In Run 1 such a card cost about 100k tokens (8 agents).
- `run-start` drops such a card when the plan has one anyway (`needs.js redundantCards`): no file of its own (a glob names none), no test of its own under `## Tests`, nothing else in its title or `### Card` text, nothing that depends on it, and a test command (and a check command when it names checks). Its `status:` line, `droppedAtStart` in the answer of `run-start`, and the report say it was dropped at run-start and why. A card that names a file, a test or a goal of its own is built as before. No user turn is needed.

### Changed: no second experts pass right after a review of the same changes (P8)

- `experts.js prepare --delta [--plan <plan file>]` answers `upToDate: true` with the reason, and writes nothing, when the last recheck and every expert it selected, and every effective expert of the plan, already reviewed exactly this fingerprint. `commands/experts.md` then skips the workflow, the record and the ledger step and runs `check`; `commands/feature.md` and `docs/gates.md` say so. A change after the review, an expert with no review at this fingerprint, or a recheck that had no answer makes the check run as before. Rule 29 still holds: the review on record is the expert review of the exact changes. The unattended run needs no change: its experts check after the review runs only after a fix was committed.

## [5.5.1] - 2026-12-01

One check for full-run coverage, safe run records, and the restore notes of each card. Rules 28 and 33 of `memory/holds.md` changed, by the user's decision (2026-12-01): one check decides coverage, and the user may override it.

### Changed: one check for full-run coverage (rules 28 and 33)

- `lib/coverage.js fullRunCovers` is the only answer to "does a passing full run cover this tree?". The commit check (G7), `verify.js --full --if-stale`, `status.js`, and the run's `card-commit` (other repositories), `full-record` and the report all call it. A full run counts only when it passed, ran the plan's own `test_command` and, when the plan has one, its `check_command`, on the same tree. Before, G7 took any passing full run on the same tree, whatever its command.
- `verify.js --override --reason "<the user's words>"` records the user's override for the tree and commit as they are, for commits by hand only. The commit check then counts that tree as covered and says `overridden: <reason>`. A new change makes it stale, and an empty reason is refused. An unattended run never counts an override: it needs a passing full run, its report notes "an override was found and ignored", and `--override` refuses while a run is active in the folder. Only the user's explicit instruction allows it; `SKILL.md`, `commands/experts.md`, `phases/run.md` and the implementer say so.
- A `test_command` typed directly is recorded as the plan's test command, so it still counts.
- `status.js` shows a full run that passed with another command, and an override.

### Fixed

- A damaged `saved.json` (the side branches a restart saved) stopped nothing and was written over. Now the restart stops, names the file and changes nothing (F5).
- `drop-card` read `dropped.json` after it had changed the plan, so a damaged file left a half-done drop. Now it reads everything first, and a damaged file stops it with the plan unchanged (F6).
- One reader and writer for the run's records (`lib/run-records.js`): a damaged file stops with its name and never reads as empty; every write is a temporary file renamed into place.
- When two cards each restored a record of old failures, the second card's note was merged into the first's. Each card now keeps its own note, through to the report.

### Known limit

- The records guard can still be defeated by an agent that sets out to cheat, for example by editing `.ultimate-workflow/run/active.json` or files inside `.git`. The user accepted this risk; `memory/hooks-and-gates.md` and `docs/run.md` say so.

## [5.5.0] - 2026-12-01

Smaller contexts and a cleaner plan stage. A run does the same work; no rule in `memory/holds.md` changed (rule 33 moved to a table under "Plan and tests", with its words as they were).

### Changed: what each agent reads

- The context pack of a card holds a cited document as a pointer with its line range, unless the card's own section, tests or paths name it; only then it is required. A big path file is cut to its first part. A required entry that is too large for the budget is named in the report.
- Briefs and skills go by role: the test writer gets the test skills, the code writer the code skills.
- A green verify run prints its count lines and the last lines; the whole output stays in `verify.log`. A failing run prints as before.
- The plan readers start only when they have something to read (a docs reader with no docs, a memory reader with no memory, are not started). There is no separate agent that selects the experts: the synthesis names them.
- Every card has a `paths` line, a verify card too (its test files). The plan prompt, `cardsNote` and the confirm check use one rule for it.
- `phases/run.md` is shorter. What the run does inside is in `docs/run.md`; the main session reads only what it acts on.
- `SKILL.md` is shorter, with one copy of the memory protocol (`references/memory-protocol.md`). Each expert has a short `description` for the host's agent list, and an optional `applies:` key with the "Applies when / Not for" text, which `experts.js list` joins to it for selection. `docs/expert-templates.md` and `docs/adding-an-expert.md` show the key.

### Changed: tests

- The cases of the tests experts are written under their card in the Tests section by code, and are checked against the critics' cases in the merge. The drafter is no longer told to put them under a subheading.
- The tests stage checks the section with `tests-check` inside the workflow, and an agent repairs a failure there. The merge gets the needs form.

### Changed: the review

- The review gives its agents absolute paths, and a diff marker with which each lane shows that it read the right diff (a review that read another project's diff is found).

### Fixed

- The leftovers of 5.4.1: a `--deselect` gate is never read as a test the work must repair; the guard of the records of old failures trusts the ids kept in the git directory, not only `run.json`, and says when a record cannot be checked; `verify.js --repo` runs the guard from the plan's folder.
- One Gotchas file. Code resolves it (`AGENTS.md` if it exists, else `CLAUDE.md`) and tells the plan reader, the harvest and the run's harvest; the harvester and the memory protocol say the same. A bootstrapped project, whose `CLAUDE.md` is only the `@AGENTS.md` stub, had its Gotchas missed.
- Text of stops that no longer exist is gone: the turn-end check that waited for a running workflow, a second confirmation for a card added later, a gate on diagram edits, an expert's question that always goes to the user (rule 2: only a big one does), the claim that a prompt gets nothing from the hooks (the 600k reminder is added), the manifests' "lifecycle gates" (there is one commit check), and the run's worktree "beside the repository" in the current docs.
- `agents/uw-implementer.md` no longer says to stop after two attempts or to leave a wrong test failing: it reports what it tried, code decides whether the loop goes on, and it repairs a wrong test when the prompt allows, with the reason.
- `SKILL.md` counts nine experts and gives one way to read an expert's skills by hand, the same as the Cursor rule.
- The G3 scan of `mirrors.test.js` also reads the experts' references, `experts/protocol.md`, the manifests, every `docs/*.md` and the current CHANGELOG section, with patterns for these phrases. The G1 test checks that every rule of `holds.md`, 1 to 33, sits in a table and equals `lib/holds.js`.
- The tests remove their temporary folders when a test file is done.

## [5.4.1] - 2026-11-30

Fixes from a real run of 5.4.0. No rule in `memory/holds.md` changed.

### Fixed

- A test that a plan line names as a known, old, baseline or deselected failure (for example in a `--deselect` gate) is no longer taken as a test the work must repair, so it is recorded as old and not excused.
- The records of old failures (`baseline.json`, `check-baseline.json`) are the code's. `run-start` saves each as a git blob and keeps the ids in `run.json`; `verify.js`, `loop-step`, `card-close`, `card-commit`, `full-record` and `fix-step` put back a record that an agent changed, and the report notes it. The env rule of every editing role says that files under `.ultimate-workflow/` are written only by code.
- The Claims section of the report no longer lists the run's own files (`.ultimate-workflow/...`) as claimed but not in the diff.
- `run-finish` writes its record of finished parts after the report, the ledger row and the plan status, each a part of its own, so a retry redoes only what did not finish. A result that is not ok sends its notice and adds its ledger row once.
- A saved answer of `card-close` or `fix-step` carries the session id of the start that made it, and `answer-read` ignores one of an earlier session.
- On Claude Code the user confirms the plan once. The plugin's hook of `ExitPlanMode` (`PostToolUse`) writes the confirmed plan from the user's answer in the plan dialog, from the plan file and the name that the session wrote to `.ultimate-workflow/run/confirm-target.json` before the dialog. A rejected plan, a missing target or another plan file confirms nothing and the hook says why. Before this, the session ran `present --confirm plan_confirmed` itself, which an automatic permission check could refuse so that the user had to paste it. The old text stays for hosts without the hook.
- The run-folder question (this folder or a new folder) is asked with the plan's confirmation, right before `ExitPlanMode`, and the answer is written in the plan as `run_folder: here` or `new`. `run-place` prints `ask: false` and `chosen` when the field is set and the folder is still clean with no other run; it asks as before when the field is missing or the folder changed since (`askWhy`). The user no longer stays for a third stop.

## [5.4.0] - 2026-11-30

Fewer agents that only run commands. A run does the same work and keeps every note, notice and decision; no rule in `memory/holds.md` changed.

### Changed: a run starts fewer command agents

- Notes are queued and written with the next step that runs a command, not by an agent of their own. What is still queued at the end is written by `run-finish`.
- The notices of the start of a run (a warning, a pack over its budget) are sent by `run-start`. A card no longer starts agents for its start, its budget or its warnings.
- A green card ends in one step, `close`, instead of the loop step, the decisions step and the commit step. A card that needs another round still runs those steps.
- The fix step reads the tree after a fix in the same step that judges the round.
- The full suite is one step: the run and the read of its record.
- `run-finish` does the end steps: the harvest branch, the run-state record, the notes that are left and the one finished notice. It does each part once per result: a second call on the same result sends no second notice, makes no second branch and writes no notes again, rebuilds `report.md` and exits 0. A part that failed is done again by the next call, and the parts that finished are not.
- The journal agent is gone. The implementer's lessons are the journal: it writes them to `cards/<card>/lessons.txt` itself.
- `card-close` and `fix-step` save their whole answer in the card folder before they print it. A line that the runner loses is read back with `answer-read`; a card whose outcome cannot be read at all is parked with a reason that says so and names the branch to check.
- Text that an agent wrote (lessons, the reason of a test that is not proven, a dispute of the code round, the account of a repaired input) is no longer put in the prompt of a command step: the agent saves it to a file and the step gets the path.
- When the run script fails, the notes still queued are written by one last step before the error goes on.
- A new agent, `uw-runner`, runs the commands of a step. Only `uw-implementer` edits the project.

### Harness counts

- A green card: 6 runners before, 2 now.
- After the cards: 13 before, 6 now.
- A whole run: about 22 before, about 8 now.

## [5.3.0] - 2026-11-26

Fewer stops. The workflow is now built around the plan and the right tests. Each stop, warning and note was decided one at a time; the list is in `memory/holds.md` in the plugin.

### Added: a check command

- A plan can name `check_command:` (lint, format, types). You confirm it with the plan. It runs with each full test run. In a run, the run is not ready while it fails. By hand it is a warning. A check that failed before the work is recorded and does not block; its new errors are then not seen.
- A check command that cannot run stops the start of a run, also on a resume. A test command typed directly then records no passing full run, and a later yes to the tests still names a changed check command.

### Fixed after the first real runs

- In Claude Code, the run folder of a plan with one repository is under `.claude/worktrees/`, so the move into it needs no approval just before the unattended run. Git ignores that place in your clone only.
- At the first start of a run, the session asks once where the run works: on its new branch in this folder, or in a new folder on that branch. `run-place` says what it found and recommends one; a new folder is for a folder where other work goes on.
- The plan moves into a new run folder instead of being copied, so a merge of the run branch no longer meets an old copy of the plan. A plan that is committed in the old folder stays there.
- The plan confirmation shows the full check command, as it shows the setup command.
- A verify card that writes no test file and only runs tests that exist is committed when they pass on the first run, with the usual note in the report. It was parked as "tests did not fail first", so the run was never reviewed. When such a card changes no file, it is recorded as verified with no commit (`status: verified`), the review goes on, and a card that depends on it can start.
- After a resume, the report lists the cards an earlier session committed, and says whether a recorded full run covers the branch.
- When the host refuses the confirm command, the session goes on only when the plan header shows the confirmation, not on a reply such as "done".
- A fix after the review keeps its card's commit in the plan and gets its own commit title, so the report and the harvest name the right commit.
- `verify.js` shows its usage for `--help` and refuses an unknown argument. Before, it ran tests.
- `check --range`: a later review clears an old blocker of a general lens only when that lens answers again, and a blocker that a fix took no longer stays. The answer says that it covers the expert review only.
- A first yes to the tests no longer approves `volatile_paths`. A `develop` key alone is approved only when the plan states it with its value.
- A fix of a finding that asks only for a test changes no source; if it must, it is a major choice.
- Report: a private Python name is not called exported, the resume line shows only when a card waits, and the recorded old failures are no longer noted at each card.

**Before you update**

- **An old confirmed plan may need to be confirmed again at commit** or at run start. A plan confirmed by an earlier version has no record of what you confirmed. It stands only while it has not changed since that confirmation.
- **A changed run command asks again.** A change of `test_command`, `test_related_command`, `setup`, their `@<name>` forms or `repos` after your confirmation needs a new one.
- Restart the host after the update.

### Changed: when you are asked

- Only larger work waits for you to confirm the plan. Small work (`tier: light` in the plan) does not wait, except for a `setup:` command.
- Only a big question comes to you: it changes the goal or the behaviour you see, is about a new dependency, a schema, an external service or a security setting, or contradicts your request. The assistant decides the others and lists them.
- Code confirms the tests.
- A changed plan asks again only for changed goals, needs or run commands, or a new big question. The report or the commit lists the other changes.
- The size check of plan claims (`claims`, `measure:` lines) is removed.

### Changed: a commit by hand

- Two things refuse: a missing confirmation, and a missing expert review of the exact changes.
- A missing, old or failed full test run now warns. So does a memory problem; the experts check rebuilds an old memory index.
- Only a finding with high confidence and high severity blocks (a finding with one of the two high and the other missing or unknown blocks too). The assistant repairs it without a question and asks only to leave it open.
- Tests that already fail are recorded with no question and shown. You are asked only when failures have no names.
- The hook judges the folder a command commits in, not the folder of the shell.

### Changed: the unattended run

- The plan states needs and a situation, and each test cites what it proves. The plan is checked before you see it.
- The run works in its own worktree beside the repository. It can run a `setup:` command that you confirm, and it stops on a folder link into another checkout. A restart saves uncommitted work of that folder to `uw/saved/<feature>-<n>` and goes on.
- A card has no round limit while its failing tests change. Code compares the names of the failing tests that the test run recorded. At the first repeat of a list the root cause is analysed before the next try, and the card stops when tests seen before fail again after that; the stop and the report show the analysis. When code cannot read the names, the card stops after 5 failed rounds. A new test that passes first gets one repair pass, then is reported as not proven. No test change or test dispute stops a card; each is in the report and goes to the final review.
- A card stops only for these, when the plan does not state them: a new dependency or package source; an edit of an existing migration or a data removal; a sensitive file; a new external host; a deletion or rename of a migration or sensitive file; a major choice of the agent. Other changes are notes in one report section, with environment variables under "Check before release". Only plan lines that you saw or accepted approve a stop.
- When only a test result is out of date at a commit, the tests run again and the commit is tried once more. What it takes is then checked again for the stops above.
- A card has no experts check of its own. The branch is reviewed one time, the confirmed findings are fixed, and then the full suite runs one time. No fix-up cards are added. The fix of the full suite has no file limit; each extra file is listed and reviewed, and each final fix is checked for the stops above.
- A run with red tests, uncommitted repairs or an open blocking finding is never shown as ready.
- Desktop notices tell you of a held decision and of a stop when they happen.
- When a blocking finding stays open, the review is saved: a resume with no new commit does not review again, so your dismissal still applies.
- The report says of each finding whether the run fixed it, its severity, and whether it blocks. Its commands name the plugin's own file, so they work in any project.
- The check before a merge (`check --range`) now also blocks on a blocking finding of a general reviewer, as the run does.
- Your yes to changed tests no longer records a changed `volatile_paths` line: confirm the plan for that.
- Tests that a card adds to an existing test file as planned are no longer listed as changed tests.
- A new web address in a part of a package file that the question does not show gets its own question. A package that comes from a source is shown with that source. A package file that was already unreadable before the change, such as a template, is no longer treated as broken.
- The release ZIP leaves out test files.

### Known limits

- A build can weaken a test until it passes (no round limit, and no stop for a test change). The report and the final review are the only checks. Code finds a changed test by its path, so it misses other files that a test reads.
- A loop in which each round fails other tests does not end by itself and can use many tokens. This includes test names that hold a random or time value.
- A build by hand without `feature` and `cli` still stops after 3 rounds, stops when new tests pass before the code, and asks you about a test dispute.
- Code knows only common data removal forms, finds a security setting by file name, reads environment variables only in JavaScript and Python, and finds a host only in an `http` or `https` URL. It does not read test files or volatile files for these.
- The agent may install the dependencies that the last commit lists, or that the confirmed plan names, in the run folder. This is an instruction: code does not enforce it. Code also cannot fully enforce the folder limit: a package setup script can act outside it.
- By hand, untested code can be committed.
- Code cannot judge whether work is small: the agent writes `tier: light`.

## [5.2.1] - 2026-11-22

Three faults of the commit gate and the value ledger, found during the work on 5.2.0.

**Before you update: commit or park the changes you have open.** A project with a staged new file or a staged rename, and a full run or an experts check already on record for it, needs one new full run and one new experts check after the update, because the fingerprint of such a tree is made in a new form. A tree with nothing open is not affected.

### Fixed

- **`git add` no longer moves the fingerprint of the changes.** A file that git did not know was written into the fingerprint in a form of its own, and a staged one came from `git diff`. So `git add` of a new file changed the fingerprint of content that had not changed, and the commit gate asked for a new full run and a new experts check (about one million tokens for the first commit of 5.2.0). A file that HEAD does not have now has one form, read from the working tree, whether it is unknown to git, staged, or added with `git add -N`. A staged rename is read as before staging: a deleted file and a new one. A tree with no staged new file and no staged rename has the same fingerprint as in 5.2.0, so the records on disk stay valid. After the update, a tree with a staged new file needs one new full run and one new experts check.
- **A finding is recorded with the path of the diff.** An expert sometimes names the file of a finding with an absolute path, with backslashes, or with `./`. The record kept it as given, and a changed-only experts check compared it with the relative paths of the delta: no match, so a finding whose file was checked again was carried forward, and the gate held a corrected finding as open until the user dismissed it. The path is now made relative before the id of the finding is made, so the same finding has the same id however the path was written. A record written before 5.2.1 is compared by the same rule and keeps its id, so a dismissal of it still applies. A path outside the project, and a path with a repository name, stay as given. The names of new files are read with `-z`, so a name with a non-ASCII byte, a quote or a backslash is read from the working tree, not as "(unreadable)". A dismissal made under 5.2.0 for a finding with an absolute path applies to that finding while it is carried; when an expert reports the same fault again in a full check, the id is the new one, and the gate asks for one more dismissal.
- **A finding that a fix-up card corrected is a confirmed catch in the value ledger.** Each review finding of a run became a catch with the status "open", and it stayed open after a fix-up card of the same run corrected it and committed. The result of a run now lists the findings its committed fix-up cards took (`review.fixed`, with the card and its commit), and the ledger counts each as confirmed with the evidence `fixed by the card <name>, commit <sha>`. A catch that the user confirmed or refuted is not changed. A fix-up card that was parked confirms nothing.

## [5.2.0] - 2026-11-19

One plan for several repositories, cheaper run steps, and the corrections that four real runs on sample projects asked for. This version holds everything that was prepared as 5.1.1, which was never released.

### Added

- **One plan for several repositories.** A feature that changes more than one repository has one plan, in the main repository, which the user picks when the plan is made. The plan's header names the others (`repos: demo=../project-status-demo`) and gives each its own commands (`test_command@demo`, `test_related_command@demo`). A card path in another repository carries its name (`demo:src/lib/**`), and a card may have paths in more than one repository. `card-add` refuses a name the header does not declare. New code is in `lib/repos.js`.
  - `run-start` makes `uw/run/<feature>` in each repository a card names, takes a baseline in each with its own command, and writes the run's mark in each. Everything that can refuse the run is checked in every repository before a branch is made in any: a place that is missing, not the top of a git repository, or inside another; uncommitted changes; another run's mark; no test command.
  - A card is checked in each repository it changed: `scope` and `decisions` read each, `verify.js --plan <plan> --repo <name>` runs the tests of one, and `card-commit` needs a passing record in each before it commits anything. It commits the other repositories first and the main one last; the plan's card line holds each commit (`committed: 1a2b3c4 demo=5d6e7f8`). Two commits are not one step: when a later one fails nothing is undone, the answer says which repository has a commit, and the card is parked (the user's decision, 2026-11-19).
  - `park` puts the card's work on `uw/parked/<feature>/<card>` in each repository that had changes and resets each; `unpark` brings each back.
  - After the cards, the full suite runs in each repository that got a commit, and each record is read by code (`full-record --plan <plan> --repo <name>`). One review reads the changes of all the repositories: the diff of each other one follows the main one under a line that names it, with its files named as the plan names them, so a finding and its fix-up card carry the repository (`prepare --range <r> --feature <feature>`). `run-state` records the commit of each repository at the review, so a resume reviews again when one of them moved.
  - The plan phase takes `"repos"`: each reader is told the folders, one reader reads each other repository, and the plan gets the header line and the path prefixes. `plan.md` tells the session to ask the user one time which repository is the main one (an instruction). `docs/gates.md` has the section "One plan for several repositories".
  - Limits: by hand, a commit in another repository is not checked, because it has no plan of its own. A `measure:` line measures the main repository only. The plan, the run's records, the journal, the report and the harvest are in the main repository only.
- **`experts.js plan-state --plan <plan>`** says what a plan has: the two confirmations, the cards, whether it has a Tests section (and how many), and which cards have no part in it. It reads the plan with the run's own rules (`sections` and `testSection` of `experts/autopilot.js`), so it and the run cannot disagree.
- **`experts.js resume-target [--card <card>]`** names the run a resume means, from the folder of the session only: the feature, the plan (the one `run-start` was given, recorded in the run's `run.json`), the card's status, and the state of each other repository. With no run there, no card of that name, or more than one answer, it says what the folder has and the session asks (`needs: "folder"` or `"choice"`). A real session, started in another folder, had searched the other projects for the card and run there.

### Changed

- **The run's command steps run on Haiku.** In a real run 35 of 55 agents only ran one command and copied its last line, at about 11,000 tokens each on the build model. A step whose commands only read or check now runs on Haiku by default (`ULTIMATE_WORKFLOW_RUNNER_MODEL`, `run-start --runner-model`; `inherit` is the session model). When such a step's answer has no JSON line it runs one more time on the build model, and the result lists the steps that did (`stepsRunAgain`). A step that changes state (a commit, a park, a new card, a record, a notice) cannot run a second time, so it stays on the build model: a line that a cheaper model copied wrongly could make a commit that succeeded read as refused. The agents that write the tests, the code and the journal are unchanged.
- **A plan that arrives with its tests.** A session ran the whole tests phase (seven agents, about 178,000 tokens) on a plan that already had a Tests section, and the phase added a second one with opposite values for one test. `tests.md` and `feature.md` now tell the session to run `plan-state` first and ask one question: confirm the section as it is, with no phase, or run the phase and replace it (instructions). `present --replace-section Tests` puts the new section in place of the old one, leaves one when the plan had two, and keeps every other byte.
- **The byte budget of `experts/` is removed** (the maintainer, 2026-11-19). The run's code lives there too, and the budget was raised for it each time it grew. Each expert is still capped at 60 KB, each skill at 16 KB, and the release ZIP at 2 MB.
- **The unattended run: related tests for each card, the full suite one time after the cards.** Until 5.1.0 every card ended with a full run, and the card commit needed it. Now a card runs `verify.js` (the related tests, or the full suite when the change needs it: a lockfile, test setup, more than 20 files) and is committed on a passing related run of exactly its changes. The run then makes the full run one time after all the cards, and one time more after the review's fix-up cards. A full run that fails gets one card, `full-suite`, with the failing tests carried to it; that card ends with a full run of its own. If it cannot make the suite pass it is parked, and the review and the harvest wait for it as for any card. The result and the summary say `Full suite: passed` or `FULL SUITE NOT GREEN`. The price: a regression outside a card's related tests shows after the cards, not at the card that caused it.
- **By hand nothing changes.** A commit still needs a passing full run on exactly its changes, and the build phase still ends with one full run. `verify.js` records a related run in its own file (`.ultimate-workflow/verify-related.json`); only `card-commit --full-at-end`, which the run passes, reads it.
- **After a full run that fails, the failed tests first.** The implementer is told to correct the cause, run only the tests that failed until they pass, and then make the full run one more time. Ten failed full runs in the two days were each followed by the whole suite again.
- **Wrong tests go back to the tester, all in one pass.** In three runs, one hold in four was "the test is wrong, the code is right", and each time the user resumed and the tests were changed to agree with the plan. Now, when the diagnosis of a failed round says a test is wrong, it reads every test of the card against the plan and names all the wrong ones, each with the line of the plan. They all go back to the tester in one pass, one time for each card. The tester verifies each named test: it corrects one that does not agree with the plan, removes one that the change does not need, leaves and reports one that is right, and does the same for the other tests of those files. The aim is that the files hold the tests the change needs, and only those. The plan decides, never the code: a test is not changed or removed because the code fails it. Then the code round continues with the full account: the cause, each test the tester was sent with its verdict, and each change with what it asserted, what it asserts now and the line of the plan. A tester that changes nothing, or a diagnosis with no line of the plan, parks the card as before. Each corrected or removed test is in the card's minor decisions, and the result of the run says `TESTS CORRECTED BY THE RUN: ...`, with what code counted before and after (`lib/test-guard.js`: fewer tests, fewer assertions, a new skip mark), so the user reads them before the merge. The counts are shown and stop nothing. By hand nothing changes: the build phase still stops for the user.
- **The test writer writes the tests the Tests section names, and no others.**

### Fixed

- **Found by the first real run, on a sample project, before the release.** (1) `card-commit --full-at-end` read the option as one with a value, so it took `--claimed` as that value and every card was parked at its commit with "unexpected argument". No unit test gave the two options together, as the run does; one does now, in a real repository. (2) A test of the confirmed Tests section contradicted the plan. The card left it out and said so only in its own answer, and the report did not show it. The test writer now lists such a test in `notWritten`, and the result of the run says `LEFT OUT BY A CARD: ...` with each test not written and each piece of work left undone, which are also in the card's minor decisions. (3) From the second run, which went through all its steps (three cards, the full suite from the record, the review, a fix-up card, the harvest): the result said `LEFT OUT BY A CARD` for "no lint command was run" and "I did not stage or commit". Only a test that was not written is said in the result now; the rest stays in the minor decisions. (4) A fix-up card wrote the test of its finding and the report said it changed that test file "outside its paths". The test file a card wrote for its own work is not reported. (5) From the third run, made to reach the tester pass inside a run: two tests did not agree with the plan, the code round changed them itself, the round was green, and nothing went back to the tester. The code round is now told that the tests are not its work. And code sees it: the test files are recorded before the first code round (`lib/test-guard.js` keeps a copy of each), and when a round that reports green changed one, the tester verifies those tests against the plan, with the file as it was before, before the round counts. A change the plan supports stands; when the tester puts a test right, the code runs again with the full account. The result says `changed by the code round, verified by the tester`. (6) The diagnosis is told which plan the tests are read against. (7) A session started in another folder was given `--resume slug`, searched the other projects, found a parked card with that name and ran there. A resume is of the run in the folder of the session: with none there, the session asks and does not search.
- **What the real runs of 5.2.0 showed (2026-11-20 to 2026-11-22, two pairs of sample repositories).** (1) A plan of three cards over two repositories ran through all its steps: the run branch in each repository, the card of the second repository committed there, the card of both committed in both with both commit ids in the plan, the full suite read from the record of each repository, one review of both diffs, a fix-up card, the harvest. 4 cards, 63 agents, 1.05 million tokens, 8.5 minutes. (2) No command step on Haiku had to run again on the build model (`stepsRunAgain` was empty in three runs). (3) A plan that arrived with a Tests section was recognised: the session asked the user to keep it or replace it and wrote no second section. (4) `--resume` from a folder with no run stopped at the answer of `resume-target`, asked for the folder and read no other project. One earlier try reached another folder through a stale `.ultimate-workflow/active-plan` pointer that a session started in the wrong folder had written; with the pointer gone the answer was the right one. (5) A commit refused in the second repository (a test hook) parked the card with the repository and the cause in its reason, kept its work on the parked branch there, and blocked the card that depends on it; after the hook was removed, `--resume label` brought the work back, committed it, built the blocked card in both repositories and ran the review and the harvest. Corrected from these runs: a claimed file of another repository named as a path from the main one (`../demo/test/a.js`) or as an absolute path was reported as "claimed but not in the diff"; the report named only the main repository for the merge and now says that the run branch is in each other repository too; an agent tried `verify --repo main`, and the card is now told that the files with no name are tested with no `--repo`. Known and not corrected: the value ledger keeps a review catch as open after its fix-up card committed.
- **Fewer cards held for no reason.** From the holds of three runs: (1) a URL that is a name, not a call, held cards as "calls the external host" (`"$schema": "https://json-schema.org/..."` in schema files, the OOXML namespace `schemas.openxmlformats.org`). A host that only publishes identifiers, and a line that declares a schema dialect, an id, an XML namespace or a doctype, is now recorded as minor. A remote `$ref` is still held. (2) A new migration held two cards whose own paths were `migrations/versions/**`. A new schema or migration file under a path of the card that names that place is now minor; a changed one is still held. (3) The plan phase is told that a step which only checks or reports is not a card: a card with no code was stopped because its tests could not fail first.
- **The full run of the unattended run is read from the record.** The run took "the full suite passed" from the answer of the agent that ran the command. It now reads the record that `verify.js` wrote (`experts.js full-record`): the result counts only when the record is of the same commit and the same changes. A pass that the agent reports and the record does not show is `FULL SUITE NOT GREEN: the full run is not proven`. The record of a full run now holds the commit (`head`).
- **The run journal has one entry for each card.** In five run journals, a card that was parked and tried again had three or four entries, 23% to 29% of the lines of a long journal repeated an earlier line, and an entry that a later one called false stayed for the next cards to read. `journal add` now replaces the earlier entries of the card and keeps one line of the last park (`Earlier attempt, parked <time>: ...`). The journal agent is told how the run works (the tests come from an earlier step, the full suite runs at the end), not to run the tests, and not to write about the tools of the machine: one run had "the tests were already in the tree, so the card was not red-first" nine times.
- **One run at a time in a folder.** A second `run-start` in a folder where a run was active made its branch from the first run's branch and checked it out, so the first run's agents committed to the wrong branch. `run-start` now writes a mark (`.ultimate-workflow/run/active.json`), `run-finish` removes it, and a `run-start` for another feature is refused (`needs: "other-run"`) while the mark is there and that run's branch is checked out. `--take-over` starts in spite of it, for a run that stopped and will not continue. Parallel runs in one folder are not supported.
- **The cards are part of the plan the user confirms.** The cards were added by hand after the confirmation of the plan. In one session a plan reached the unattended run with no `## Cards` section: the run refused to start, the cards were added, and the plan needed a second confirmation. The plan phase now writes the section (name, title, `paths`, `depends`), the Full tier makes it required (`"cards": true`), and the result lists the cards it read and has a `cardsNote` when the section is missing or a card has no paths. The commands tell the session to correct that before the user sees the plan.
- **The claims check reads a `measure:` line with a note after the number**, such as `<= 5000 (4,300 now)` or `<= 5000 bytes`. A unit (`5 KB`, `5k`) is still not understood. **A claim on a file that a card of the plan creates** is shown as not measured yet (`pending`, with the cards that write there) and does not stop the confirmation. A glob that matches no file and that no card writes to is still not understood.
- **The tests phase writes one section for each card.** The unattended run finds a card's tests by a heading that starts with the card's name. In one session a seven-card plan got a test plan written by test file, with the card only named in the text, so every card would have parked as "missing input". `experts.js script --phase tests` now reads the cards from the plan, the drafter and the merge are told the exact headings, and the result lists `missingCardSections` when one is not there; `tests.md` says to add the headings and move the text, not to ask the user for a layout.
- **The build stays in the build phase.** In that session the user chose to test at the end, and the build went to a general-purpose agent with no model named, which ran on the session model (Opus) and not on the implementer's Sonnet. `feature.md` and `build.md` now say: one build for the whole plan is the build phase, never a general-purpose agent, never an agent with no model.
- **A fix-up card gets its pack on a resume.** A resume builds the pack of every card with no `--adhoc`, so a fix-up card that was held for a decision parked again as "missing input: no test-plan section", and the user committed it by hand. A card with a name the run gives (`fixup`, `findings`, `full-suite`), carried items and no section of its own is now treated as added by the run.
- **A run step works from the project folder.** A step agent that had changed into a card's folder under `.ultimate-workflow` ran `journal add` there, and the step's path was looked for under that folder (ENOENT, four times in two days; the card's journal lines were lost). The run's commands now use the folder that holds `.ultimate-workflow`.
- **`present --confirm <flag> --plan <file>` confirms that plan in place.** Sessions typed `--plan`, which every other command takes, and got "present needs --out".
- **`angles` may be a list.** A list stopped the tests script before any agent ran.
- **The confirm command is written for the user's shell.** When the host refuses the confirm command and the user must run it, the command is written for PowerShell on Windows. A Git Bash path (`cd /c/...`) did nothing in a PowerShell terminal, and the user ran a second command.

## [5.1.0] - 2026-11-15

The model decides the type of work. The hooks say it one time, at session start, and add nothing to a prompt.

### Changed (read this before updating)

- **No workflow text on a prompt or at the end of a turn.** Until 5.0.1 each prompt got a stage line and reminders whenever a `PLAN-*.md` or an unconfirmed `PRD.md` was open in the project, also in a session that had no relation to that plan (a session about a television got "next: write and confirm the plan" on every prompt, because three old plans were open). The hook decided from files; it cannot know what a request is about. Now a prompt gets nothing from the workflow (the context size reminder stays), and nothing is said at the end of a turn. The commit check still says everything that is missing, and `node hooks/status.js` lists the reminders on request.
- **One brief at session start** (`gates.sessionBrief`, about 90 words, in every project): decide the type of each new request. A small fix is done with no talk about a plan. For a feature or a change of requirements the assistant asks the user one time if they want a plan, and runs `/ultimate-workflow:feature` on a yes. For a new project it offers the same command. Open plans are named by file name, to be spoken about only when the request is about one. This is also the answer to a gap in 5.0.0: requirements typed in chat with no plan open went straight to code. It is a model decision, so it is not exact; `evals/plan-offer/` holds the prompts it is measured with.
- **Hooks registered:** `SessionStart` is new, `Stop` is gone (the hook says nothing there now). **Restart the host after updating.**
- **Cursor** gets the same instruction in its always-on rule, and the skill carries it for every host.

### Fixed

- **The reminder to start a new session came too early.** Its default was 80k tokens of context, and a session with many tools and skills starts at 40k to 60k, so it came after little work. The default is now 600k, and again at every further 600k. A model with a smaller context window never reaches it; `ULTIMATE_WORKFLOW_CONTEXT_REMINDER` sets a lower size (`0` is off).
- **A hint names `experts.js` by its full path.** Hints said `node experts/experts.js ...`, a path from the plugin folder. In a project the shell resolves it from the project folder, where the file is not, so the command ran only in this repository. The commit check, the reminders and `status.js` now print the full path of the `experts.js` that ships with the plugin (`gates.EXPERTS_CLI`). Two texts keep the short form on purpose, because they are written into files a project commits: the marker line in `memory.md` and one note in a harvest result.

- **An accepted baseline no longer expires at the first commit.** The list of known failures counted at one commit only. A run commits after each card, so the next full run counted every known failure as new and the card parked; in one real run this stopped the work twice, and with it the commit by hand of a two-line test fix (the run refuses changed files, and the commit check refused the commit). The list now counts for the plan it was accepted for (recorded in `baseline.json`), with the same test command, on every later commit of the same line of work. A test that is not on the list still fails the run. `run-start` uses the same rule, so it keeps a list the user accepted by hand. A baseline accepted before 5.1.0 has no plan recorded and keeps the old rule.
- **A list that does not count is explained.** The full run now says which rule failed (another test command, another plan, a commit that is not part of this line of work) and names the step that takes a new list. Before, it only counted every failure as new.
- **A related test must be in a language the test command runs.** In a repository with a Python backend and a TypeScript UI, `verify.js` gave a `.test.tsx` file to pytest, which collected nothing and exited 4, so every card ran its tests by hand. Known runners (pytest, vitest, jest, node, the package managers, `go test`, cargo and others) get tests in their own language only; for a runner the plugin does not know, a related test must be in the language of a changed file.
- **Confirm in place.** `experts.js present --confirm <flag>` with no source stamps the plan as it is on disk and changes nothing else; with no `--out` it is the chosen plan. So the hint the commit check prints now runs as printed (it stopped with "present needs --out"). Before, a confirmation needed a source file, and a session that gave an old draft wrote it over the plan: the Tests and Cards sections were gone, and `tests_confirmed` and the test command were the draft's.
- **A write over a plan that would lose a section is refused.** `present --out PLAN-x.md` compares the `##` headings; when the new text lacks one the plan has, nothing is written and the message names the lost sections. `--append` and confirm in place cannot lose one; `--replace` writes the smaller text on purpose.
- **When the host refuses the confirm command.** An automatic permission check of the host can refuse a confirmation that the assistant runs. `plan.md`, `tests.md` and `feature.md` now say what to do: show the user the exact command and ask them to run it themself.

### Removed

- `gates.phasePointer` and the `workflowsAvailable` probe in `gate.js`: nothing reads them now.

## [5.0.1] - 2026-11-14

### Fixed

- **A local file of the host app no longer stops the baseline.** `verify.js --baseline` refused to run when any source file had changed, and an untracked `.claude/launch.json` (written by the Claude desktop app for its preview) counted as one, so an unattended run stopped at its start and asked the user. The baseline now leaves out `.claude/launch.json`, `.claude/*.local.*` and `.claude/worktrees/`. Shared files under `.claude` (hooks, agents, commands) still count.

## [5.0.0] - 2026-11-13

A smaller plugin: one blocking check, at commit, with reminders everywhere else, and one copy of each thing that used to exist two to four times. It includes the 4.8.0 work below, which was never released on its own. The plan is `internal/plans/PLAN-simplify.md`.

### Changed (read this before updating)

- **One blocking check, at `git commit`.** It asks four things and lists every missing one with one fix command each: the plan and the test plan are confirmed through the confirm step (a `confirmed_hash` exists); a full test run passed on exactly these changes; the domain experts reviewed exactly these changes with no high-confidence finding open; memory is not newly broken by the commit. The hook, the unattended run's `card-commit`, `status.js` and `experts.js check` all ask the same function.
- **Nothing else blocks.** An edit is never refused and a turn can always end. The old checks for editing before the plan or tests are confirmed, for finishing a turn with unverified changes and for three failed verification rounds are reminders now (start and end of a turn), computed from the plan, so no hook writes your plan file. The plan keys `dirty`, `verify_rounds`, `last_verify`, `escalated` and `gate_violation` are no longer written; old ones are ignored.
- **Three outcomes, always printed:** checked, exempt (documentation only, nothing to commit, no plan is open, several plans and none chosen) or could not check (a git error; by hand the commit goes through and says so, in the run the card parks).
- **No plan is guessed by modification time.** One open plan is the plan. With several open plans and no pointer a commit goes through unchecked and says so, until you pick one with `node experts/experts.js use --plan <file>`. This is a behaviour change: a second unfinished plan switches the check off until a plan is picked.
- **The heartbeat is gone.** `.ultimate-workflow/heartbeat.json` is no longer read or written (delete it). The sign that the hook is really loaded is `.ultimate-workflow/commit-check.json`, written only at a commit and shown by `status.js`. `status.js --json` has new keys (`gates`, `reminders`, `lastCheck`, `leftoverHeartbeat`).
- **Restart the host after updating.** `hooks.json` now matches Bash only; a host that was not restarted still sends the old events and gets no block.
- **A commit needs a plan confirmed through the confirm step** (a plan with no `confirmed_hash` is refused; a Known failures section does not move the hash). A card added to a confirmed plan, or changed plan text, is not refused at commit: it is a reminder to confirm again, and the reminder names the cards added since the confirmation and the cards whose paths or experts changed (the test plan's confirmation records each card with a short hash; a plan confirmed earlier has no record and names none). Plan settings the hash leaves out (`test_command`, `volatile_paths`, `known_failures`, `full_suite_paths`, a shortened `experts` line) are recorded when the test plan is confirmed (`confirmed_settings`) and named when one changed; never a refusal.
- **The run reviews once.** The unattended run no longer checks the experts on every card (owner decision 2026-11-14: a per-card check cost about 0.9M tokens each, 11 to 22M for 12 cards, against about 1.5M for one review of the whole branch, and it caused most of the stuck cards). A card is now: context pack, tests (seen failing), implementation, scope, the decisions check, then `card-commit`. `card-commit` on a run branch runs the commit check's confirmation, full-suite and memory parts and reports the experts part as **deferred to the run's review**, a fourth outcome that is never a refusal; the hook and by-hand commits are judged as before. After every card is settled the run reviews `<base>..HEAD` once with the same code as the by-hand review (`reviewRange`: recheck, core lenses and experts in parallel, one verify pass; an agent that returns nothing is asked once more), records it, makes fix-up cards for confirmed high and medium findings (at most 4), then runs ONE experts-only check over the fix-up commits. What is still open goes in the report; there is no second fix round. `run.json` records `reviewed: { head, at, open }`, and the report, the result and the finished notice say "Reviewed by the experts at <head>: N findings open" or "NOT REVIEWED: <why>" (a parked card, for example), and never invite a merge when not reviewed. A resume that settles the cards runs the review then. Removed with it: the per-card fix round and `card-commit --fixed-round`, the carry of a non-blocking finding to a later card (`card-field`), the separate findings card, `run-state --findings` (a `run.json` that holds `pendingFindings` is still read; the field is ignored), the `stillPresent` field of the findings schema and the card status `fixed-in-round`. Per card the agents go from 9 (11 with three experts, one more with a finding to refute) to 7.
- **A review of a range is recorded under the range, not the working tree.** `prepare --range A..B` fingerprints the range's own diff and `record` writes it under `.ultimate-workflow/experts/ranges/<hash>/`, so its findings are never open for a working-tree commit (before, any range review showed as open whenever the tree was clean). A record made under the empty-tree fingerprint reviews nothing and is never open. New: `experts.js check --range A..B` says whether that exact range was reviewed with no high finding open; run it before merging a run branch (the report names the ranges).
- **A recheck of the experts that answers nothing no longer refuses the commit.** It is named as failed in the report.
- **A feature is harvested once:** `uw/harvest/<feature>`, no `-2`. The name is written to `run.json` before the branch is made; a second call returns it. A recorded name that is not that name is an error.
- **One front-matter parser and one writer, one Cards-section reader, one shared file for the phase scripts** (`lib/phase-shared.js`, put in by `experts.js assemblePhase` both when a script is staged and when a test loads it). Expert selection is asked once, at plan; the review recheck only reports which experts' areas the diff touches and code adds them.

### State files

- No state file was removed except the heartbeat, and no old file stops being read. The measure script now counts kinds, not names: the plan's own front matter, `verify.lock` and `verify.log` (a lock and a log) are not state, files in one folder (the experts evidence: records, `prepared.json`, `waivers.json`, `_recheck.json`) count once, and the heartbeat counts only where a module writes it. Counted that way 4.8.0 had 8 kinds and 5.0.0 has 8 (the commit-check stamp replaces the heartbeat). Going lower needs a decision not taken here: folding `baseline.json`, or the commit-check stamp, into `verify.json`.

### Fixed

- A plan with a byte-order mark or a space after a fence was written as confirmed and read as unconfirmed.
- `prepare --range` listed the files of the working tree, not of the range.
- The preflight of a run parked a card for a backticked word with no folder that does not exist; it is a warning now. The run refuses to start when the plugin is another checkout of the same repository.

### Added

- **The assistant talks to the user in Simplified Technical English (ASD-STE100)**, and every question it asks has five parts: the concern, the options, the pros and cons of each, a recommendation, and the effect of each answer. The rule is in `AGENTS.md`, the always-on Cursor rule and the workflow skill (principle 5 and "How to stop and ask"). New projects get it in their own `AGENTS.md` from the bootstrap template.
- The value report shows, per expert, runs, catches, confirmed catches and an estimated cost. No expert or skill was removed.

### Differences the owner accepted (2026-11-13)

These differ from what a reader of the plan would expect; each is on purpose.

- **A plan with an empty or missing `test_command` is refused at commit** (owner decision 2026-11-13): the refusal says to set `test_command` in the plan's front matter and run the full suite. A documentation-only commit is still exempt.
- **A memory that cannot be read at all lets the commit through, with a warning** that the memory check did not run.
- **Bootstrap commits are still judged by the experts check** (no full-run check, as before); the PRD and design confirmations are reminders.
- **A plan with no `confirmed_hash` is refused at commit** (it must go through the confirm step: `present --confirm`), and **a hash that no longer matches the plan is allowed with a reminder** to re-confirm when convenient (owner decision 2026-11-13). The unattended run still refuses either at its start.
- **Harvest branches have no `-2` or `-3`:** a feature is harvested once; an open 4.8.0 `-N` branch is still recognised.
- **A recheck that answers nothing does not refuse the commit;** it is named as failed and stored in the recheck record.
- **The review is one function used by both flows:** `reviewRange` in `lib/phase-shared.js` (the recheck that can only add, the core lenses and experts in parallel, one verify pass) is called by `phases/review.js` and by `phases/run.js`, and `run.js` holds none of its code. It is not a card-by-card check any more (see "The run reviews once"). The concerns of the run's review are trimmed, and a concern without text and reason is dropped, as in the by-hand review.
- **Journal entries over 15 lines are cut to their first 15 with a warning,** not refused.

### Going back

Going back to 4.8.0 after using this version: a plan made without the old keys reads fine (they were optional), and a `uw/harvest/<feature>` branch with no `-N` is a valid name there. Restart the host.

## [4.8.0] - 2026-11-11

Memory reaches the cards that need it, and cannot silently drift. Taken from the review of RinDig/icm-architect (MIT): generated index files, links that must resolve, a size budget for a step's context. Nothing is copied; the new code is Node only, in `lib/`.

### Added

- **A header on every topical.** `memory/<topic>.md` starts with front matter: `description`, `read_when.paths` (globs relative to the folder that holds `memory.md`), `read_when.keywords`, `updated`. A fixed subset, no YAML library.
- **The list in `memory.md` is generated** from those headers, between `<!-- uw:memory-index:start ... -->` and `<!-- uw:memory-index:end -->`: `node experts/experts.js memory index`. Text outside the markers is never touched. `memory check` verifies the index and every relative link in `AGENTS.md`, `CLAUDE.md`, `memory.md` and `memory/**/*.md` (`links` checks the links alone); `memory migrate` writes the headers and markers for an existing project.
- **Cards pick topicals from the headers** (path globs and whole-word keywords), not from the sentence in `memory.md`; a topical with no header still matches through its old line.
- **Harvest writes the header of a new topical and regenerates the index in the same commit**, so a new topical cannot be orphaned. A proposal may add or remove cue paths and keywords. A project that is not migrated gets one commit of its own on its first harvest branch, "harvest: migrate memory to headers"; dropping the branch leaves the project as it was.
- **A commit that newly leaves the index stale or breaks a link is refused**, with the command that fixes it; problems already at `HEAD` are only warnings. The autopilot regenerates a stale index itself. A commit from your own terminal is not seen by the hooks.
- **A context pack states its size and stays within a budget** (`pack_budget:` in the plan, default 15,000 tokens; only topicals are dropped), lists a plan-cited document as a pointer unless the card's section, tests or paths name it, and ends with a do-not-load list. `phases/run.md` tells plan authors to name a card's documents in its own section.

### Changed

- `mirrors.test.js` runs `memory check --root .cursor-plugin/ultimate-workflow` in place of its two memory tests; this repo's own memory is migrated.
- Merging two harvest branches can conflict in the generated block of `memory.md`: take either side, run `memory index`, commit.
- A harvest refuses a new topical under a folder that has no tracked `memory.md` when the project keeps one elsewhere, naming the reason; a project with no `memory.md` at all still gets a plain file, as before.
- A header with an empty list item (`-` alone) is invalid, so an empty cue cannot stand in for the required path or keyword.
- With `memory_root:`, a link from a memory file to a file outside that folder is checked against `HEAD` like any other, so a commit that breaks it is refused.

### Fixed (the unattended run)

The first unattended run of a real plan met faults in the plugin itself. These are fixed here; the plan is `internal/plans/PLAN-run-fixes.md`.

- **The commit check judges the card being committed.** When two cards share a file and name different experts, `card-commit --card A` asks for A's experts, not for those of every card that lists the file. A commit by hand still asks for all of them, and a card the run adds itself is held to the experts of the plan cards that cover its files.
- **An expert that returns nothing is asked once more.** If it fails again, the card is parked with the expert's name and is never committed. The refute and recheck agents get the same single retry.
- **A card the run adds goes inside the card list**, so the plan's confirmed hash holds when the plan has `### Card` subsections under `## Cards`. A refused `card-add` prints its reason as one JSON line.
- **There can be more than one fix-up card**: one per plan card the confirmed review findings fall under, at most four per run, each with a free name (`fixup`, `fixup-2`, ...). One that parks does not stop the others. Text an agent wrote (a finding's file, a title, the carried items, a stop reason) reaches the commands through files, never on a command line.
- **A second harvest gets its own branch**: `uw/harvest/<feature>-2`, `-3` and so on. A later harvest is told the open branches and to drop what they already hold.
- **The review, the fix-up cards, the findings card and the harvest wait until no card is parked**, held for a decision or blocked. They run once, on the resume that settles the last one, and the review and the harvest are recorded apart, so only the half that failed is run again.
- **A park reason is whole in the report.** The plan's `status:` and `parked:` lines are cut at a word end and name `parked.md`, which holds the whole text. `unpark` on a conflict names the files in conflict.
- **One desktop notification per run**, at the end, naming every card parked, held or blocked. Every notice is still written to `notifications.md`. This replaces a notice per blocker as it happens: a card that needs a decision early in a long run is seen at the end.
- **`phases/run.md` says what the code does**: a card can be parked after one round when the diagnosis says the test or the plan is wrong, and after two when the same failure comes back; the `.gitignore` line is committed only when the line was missing.
- **The gates follow a plan in a subfolder.** The active-plan pointer may hold a relative path under the project root (`internal/plans/PLAN-x.md`); a path that leaves the root is ignored. There is no folder search.
- **`experts.js claims` measures a plan's size claims before the tests are confirmed**: each card's context pack against the budget, and each `- measure: bytes <glob> <= <number>` line with the size now, the room left and the cards that write under it. A line it cannot read is reported as not understood, never as passing, and the tests command stops to ask.
- **The run report shows what each card cost**: the columns Pack (est.), Tokens and Cache read. A card with no number shows "unknown", never 0. The host gives one number per agent today, so Cache read is "unknown" until it reports the split.

## [4.7.1] - 2026-11-11

Four faults the first unattended run on a real plan met (the memory-index plan, kept in `internal/plans/`). Each has a test that fails without its fix.

### Fixed

- **Bare `--resume` ran no parked card.** `phases/run.js` kept a resume only when it named a card, so `{ all: true }` was dropped and a parked card stayed parked, with every card behind it blocked again. `phases/run.md` already said that every card not committed runs again from its tests; now it does.
- **A plan kept in a subfolder had every card's commit refused by Gate G6.** The change fingerprint left out `PLAN-*.md` at the repository root only. With the plan in `internal/plans/`, `record --stage review` wrote the plan's `experts:` line after the evidence was taken, the fingerprint moved, and `card-commit` refused. The plan is now left out wherever it is kept.
- **A refused commit could lose its reason.** When the agent's report of `card-commit` held no line that parsed as JSON, the card was parked with "card-commit printed nothing". The step now asks for the JSON line of each command, and when none parses, the park reason carries what the command did print.
- **One notice for the cards blocked behind a parked card.** Six cards behind one parked card were six desktop notifications that said the same thing, on every run. There is now one, naming the cards and the command for the card they wait on. Each card still gets its `blocked by` status line in the plan.

### Known limits

- The hooks and `volatile_paths` still read the active plan from the repository root only (`hooks/lib/state.js`). A run with its plan in a subfolder works, because the run's commands are given `--plan`, but `volatile_paths` in such a plan is not read.

## [4.7.0] - 2026-11-09

### Release steps

Before tagging, besides the full suite, check that every commit of the release loads on its own, so a bisect never lands on a commit that does not parse (one did on `feat/autopilot` before it was folded):

```bash
for c in $(git rev-list --reverse origin/main..HEAD); do for f in $(git diff-tree --no-commit-id --name-only --diff-filter=AM -r "$c" -- '*.js'); do git show "$c:$f" > /tmp/uw-check.js && node --check /tmp/uw-check.js || echo "FAIL $c $f"; done; done
```

It prints nothing when every changed `.js` file parses at its own commit.

### Added

- **The Full tier of `/ultimate-workflow:feature` runs the whole plan unattended, after two confirmations.** There is no separate `/run` command: `feature.md` follows `phases/run.md` (also for `--plan <confirmed plan>` and `--resume [<card>]`). The user confirms the plan and the test plan (one Tests subsection per card) once; the run then makes one Workflow call and presents one report. The run builds every card in plan order once its `depends` are committed: a context pack written by code (`experts.js pack`: the plan's shared sections, the card and its tests, the documents the plan cites, `AGENTS.md`, the memory topicals whose cue matches the card, the handoffs of its dependencies, the run journal), tests proven red, up to three implementation rounds with a fresh diagnosis after each failure, scope from git, the experts on the card's own diff, and a commit through `experts.js card-commit`, which runs the commit gates' own checks (G7 and G6) in code before anything is staged. Everything is committed to `uw/run/<feature>`, never to the user's branch, and nothing is pushed. Hosts without the Workflow tool keep one card per session.
- **Decisions the plan does not state are the user's.** Before a card is committed, `experts.js decisions` compares its diff and the implementer's own list of choices (a new `decisions` field in the build result) with the plan. A major one (a dependency in any manifest or lockfile, a schema or migration, an external host or environment variable, a removed or renamed exported name, security or permission configuration, a file deleted or renamed outside the card's paths) that the plan does not name holds the card as `needs-decision`: its work on the parked branch, the decision in the card's `decision:` line, the user notified, the independent cards go on. `--resume <card> --accept` writes the decision into the plan's Decisions and continues the card; `--resume <card>` runs it again told to stay within the plan. Minor choices go into the handoff and the report.
- **`--resume <card>` without `--accept` is safe and says what it did.** The held decision stays in the plan until the card commits (`card-commit` clears it) or is held again, so a second `run-start` without `--accept` takes the same path and never brings the unaccepted work back. A card that cannot be done within the plan goes back to `needs-decision` with the decision and why, instead of a plain park that hides it. A card that commits within the plan says in the report that its held work on the parked branch is superseded (the branch is kept for reference). `run-start` fires a `resumed` notice. The run's own files named in the plan (the report in `## Run status`) are no longer read as cited documents, and a resume pack rebuilds `parked.md` from the parked commit when the run folder is gone.
- **Blockers are notified when they happen.** A parked card, a card held for a decision, a card blocked by one, a stopped run, and the end of the run (with counts) each produce a notice naming the card, the reason and the command to run: appended to `.ultimate-workflow/run/<feature>/notifications.md` and fired as a desktop notification on the session's machine (Windows toast, `osascript`, `notify-send`; `ULTIMATE_WORKFLOW_NOTIFY=off` skips it). After `run-finish` the main session sends one PushNotification, which reaches a phone over Remote Control; nothing inside a running workflow can.
- **The run starts only from the plan the user confirmed.** Confirming the test plan (`present --confirm tests_confirmed`) records `confirmed_hash` in the plan's front matter: a hash of the plan as the user saw it, leaving out the run's own state (card status lines, the findings and fix-up cards, `## Run status`). `run-start` refuses, before it creates a branch, when `plan_confirmed` or `tests_confirmed` is not true, when there is no hash (flags set by hand), or when the plan changed since; each refusal says which.
- **Confirmed review findings are fixed, not only reported.** The fix-up card after the review takes every confirmed high and medium finding in a file some card of the run could change (its paths or a test file it wrote), as Decision 2 already did for the experts' non-blocking findings. Low findings, and findings outside the run's files, stay in the report (`review.leftInReport` counts them). A real run had ended with two confirmed medium findings in its own files, reported and left.
- **The plan shows every card's status as it happens.** Each card in `## Cards` gets a `status:` line written by code on every transition: `pending`, `running` (before any work, so a run that dies inside a card leaves it there and `run-start --resume` names it), `committed <sha>`, `fixed-in-round <sha>`, `parked <branch>; <reason>`, `blocked by <card>`, `resumed`; the findings and fix-up cards too (`experts.js card-status`, checked against that list). The plan goes into the card's own commit, a park adds a plan-only commit on the run branch, and `run-finish` writes a `## Run status` block (date, run branch, cards per status, harvest branch, report) and commits the plan, so the plan on `uw/run/<feature>` always matches git.
- **A fix round in the card before it parks.** When the experts check on a card's diff finds a blocking finding in the card's own files (under its paths, or a test file its build wrote), the implementer gets one more round in the card to write the missing test or the fix (proved red where it is new behaviour, full suite green), and a fresh experts check runs on the new diff. The card parks only if a finding is still blocking after that, the round is not green, or a blocking finding is in a file the card may not touch. The round, its findings and its outcome are in the report under "Fix rounds" and in the ledger's run row. Three of four real runs of a small plan had parked a card on a missing test that one more round would have written.
- **Parked cards.** A card that cannot be finished (red after three rounds, tests that pass before the code, a blocking expert finding, a refused commit, a missing input) is committed with its failing tests and diagnosis to `uw/parked/<feature>/<card>` (`experts.js park`, built from a temporary index, no checkout), the tree goes back to the last good commit, the plan's card entry records `parked:`, and the run goes on with the cards that do not depend on it. Two parks in a row for the same reason stop the run. `--resume <card>` brings the work back (`experts.js unpark`) and continues at the implementation with the tests already written.
- **The run journal.** After every card a fresh agent writes at most 15 lines of lessons from the diff and the failures (`experts.js journal add`); every later card's context pack lists it. Past 200 lines the oldest entries are summarised, never dropped. It is never promoted to project memory on its own.
- **Non-blocking expert findings are fixed, not left.** A finding whose file is under a later card's paths is carried to that card (`card-field --carried`) and its expert checks whether that card fixed it; every other one, and every one not fixed, goes to one findings card that runs before the review. A confirmed blocking review finding over the whole run gets one fix-up card through the same loop.
- **Harvest to a branch.** The run's harvest commits its proposals to `uw/harvest/<feature>`, one commit per destination file (`experts.js harvest-branch`), instead of stopping for acceptance; `harvest.js` takes `mode: 'branch'` for the same. The interactive `/ultimate-workflow:harvest` is unchanged.
- **The main conversation does the same few steps whatever the plan's size.** `experts.js run-start` is everything before the one Workflow call: the run branch, the `.ultimate-workflow/` ignore line committed on it by code, the baseline (a red suite stops there for the user's decision), the context packs and the script. It also resumes: `--resume-card` checks the run branch out and brings the parked work back. `experts.js run-finish` is everything after: it keeps the output file, writes the report from it, and adds the ledger row with the agents, tokens and duration the file holds. Recorded end-to-end (`evals/autopilot/`): a four-card run's main conversation was 552,136 tokens against 541,776 for one card (1.02x), ten turns each, every card committed.
- **A run-added card for a missing test is finished by its test.** When every item carried to the findings card or the fix-up card is about a missing test, and its new tests pass against code that is already right, the card goes on to the full run with those tests (`testsOnly` in the report) instead of being parked as "tests did not fail first". A card for a real defect whose tests pass first is still parked.
- `experts.js handoff` (what a card left, from git, with any claimed test file the diff does not have), `run-branch`, `run-report` (the final report, written from the Workflow output file), `ensure-ignored`; `cards.js` reads `depends`, `parked` and `committed`; `card-add --depends`.
- A recorded payload of a workflow agent's own `git commit` (`fixtures/claude-code/workflow/PreToolUse.subagent-git-commit.json`, Claude Code 2.1.318), held by G7 in a test.

### Changed

- `phases/build.js`: the test-write, implement and diagnose loop is one marked block that `phases/run.js` carries; a test holds the two copies equal. A failed build's result now also names its test files.
- The long-conversation reminder defaults to 80k tokens of context (was 150k). `ULTIMATE_WORKFLOW_CONTEXT_REMINDER` still sets it.
- The tests phase no longer enters plan mode to show the plan with its Tests section, and no longer prints either into the conversation: it gives the user the file to open.
- **G3: a write under `.ultimate-workflow/run/` no longer marks the tree dirty.** It is the plugin's own scratch folder (already exempt from G2); the run writes its journal lines and harvest file there after the last card, and that made G3 ask for a test run of a tree the run had just verified. `card-commit` and `park` also clear `dirty`, since the tree they leave is a commit whose full run passed.
- Not every commit is seen by the PreToolUse hook any more: `card-commit` runs the G7 and G6 checks itself, and `park`, `harvest-branch` and the ignore-line commit skip them on purpose (failing tests on a parked branch, proposals on a side branch, the plugin's own housekeeping). See `memory/hooks-and-gates.md`.

### Fixed

- **Review and experts-check findings reach the value ledger.** They were recorded as a count on the run row and never as catches, so `/ultimate-workflow:value` showed no review at all (8 catches, 7 open, on the report that found it). Every finding that survived the skeptic is now a catch, by lens or expert, at the review stage, open until settled; a repeat is not added twice. A `run` row carries its cards and every card's findings.
- **`usage` finds sessions started in a parent folder.** A session opened in `~/Projects` that worked in `~/Projects/app` is stored under the parent's folder; it is now counted, with or without `--match`, when the `cwd` it records is inside the project (`fromParentFolders` says how many).
- **Readers are counted as readers.** Claude Code now opens every workflow agent's prompt with a "computed task" frame, so the prompt patterns anchored at the start never matched and plan and harvest readers were counted as other agents. The frame is taken off first, and the agent type the host records beside each transcript decides when the prompt does not.
- **A `bash -c '...'` test command works on Windows.** `verify.js` ran it through cmd.exe, which does not know single quotes, so it failed on quoting every time. A command that is exactly `bash -c '<script>'` (or `sh -c`) now runs through that shell with the script as one argument, and `test_shell: bash` in the plan runs any command through bash.
- **An abandoned or re-run plan run is recorded** in the ledger with `abandoned: true`, so its tokens are not missing; the report counts them apart.
- Later cards are held to an expert that an earlier card's recheck added. `record --plan` writes it into the plan's experts line, so the commit gate asks for it from then on; the cards after it started from the list fixed when the script was built, and G6 refused them. A card that names its own experts keeps them. Found in the four-card end-to-end run.
- A test file a build reported by its absolute path is no longer listed as "claimed but not in the diff".
- The harvest lands when the harvester names a file by its absolute path. `harvest-branch` refused every such proposal, so a real run's lessons never reached `uw/harvest/<feature>`; a path inside the project is now taken as relative to it, and one outside it is still refused.
- The fix-up card runs when the review names its file by absolute path. `card-add` refused the path, and the run then tried to park a card the plan never had and stopped. `card-add` now takes an absolute path inside the project as relative, and a findings or fix-up card that cannot be added is recorded as not started, without a park and without stopping the run.
- A card parked on a blocking finding says which finding, in the report and in the plan's `parked:` and `status:` lines (park kept only the reason's first line, a heading ending in a colon).
- The run report lists the findings card once. It is in the result's cards and again as `findingsCard`, and "Out of scope and claims" and "Fix rounds" read both.
- With a confirmed plan the run starts without a third stop. A real headless session read the code, predicted the experts' finding and stopped to ask, and also stopped because it could not see its own permission mode; `phases/run.md` now says the confirmed plan goes straight to `run-start`, and the mode is judged by whether this session's commands ran without a prompt.
- `.ultimate-workflow/` is added to the project's `.gitignore` on the first run, so git-based secret scanners skip the run's own files (the scanner that flagged them is the project's, not this plugin's).

## [4.6.2] - 2026-11-07

### Changed

- **Experts get every skill that matches the change.** At review each expert was limited to its first two matching skills, in `skills.md` order rather than by relevance, and at every stage an expert's skills were limited to 40 KB in total (56 KB for frontend and the developer). Both limits are removed: the selectors alone decide what loads. A change that matches many skills now costs more tokens per expert call. Each skill file is still held to 16 KB, and the build brief to its own size limit.

## [4.6.1] - 2026-11-07

### Changed

- **Diagrams can be written before the plan is confirmed.** G1, G2, G6 and the bootstrap gates allowed only `.md` and `.txt`, so an architecture diagram for a plan under review was refused. They now also allow diagram sources (`.mmd`, `.mermaid`, `.puml`, `.plantuml`, `.drawio`, `.excalidraw`, `.d2`) anywhere, and `.html`, `.htm`, `.svg` and `.png` under a `docs` folder; editing one does not make G3 ask for a test run. The plan command says to put a diagram in the plan file as a `mermaid` block while Claude Code's plan mode is on, since that mode allows only its plan file.

## [4.6.0] - 2026-11-06

### Fixed

- **A large phase result no longer turns into a summary.** The Workflow tool's completion notice is cut off when the result is large (a real plan result was 61,970 bytes and about 38 KB of it never reached the session), so the model presented part of the plan. The commands now work from the Workflow output file, which always holds the whole result: `experts.js present` writes the plan (or the Tests section) from it, decoded and whole, or fails; `plan` and `tests` show it in the host's plan view (`ExitPlanMode`) and print it in full where there is none; `review` and `harvest` read the file to the end; `record --result` reads the experts' lane from the file instead of a retyped copy. Accepting the plan in the plan view is the confirmation and sets `plan_confirmed`.
- The plan result no longer returns the experts' input a second time (`expertInput` is removed; the same text is in `planMarkdown` under "Expert input"). Sizes of the Workflow output file: 61,970 bytes before (four experts) and 27,404 bytes after on a smaller two-expert run, so the two are not like for like. The notice is still cut off (7,603 characters on that run); the plan now reaches the user through the file, not the notice.
- **Gate G2 no longer blocks the plugin's own run files.** With the plan accepted and the tests not yet confirmed, G2 refused the Write of `.ultimate-workflow/run/plan.row.json` and `tests.args.json`, which the commands write themselves, so the tests phase could not start without a workaround. `.ultimate-workflow/run/` is now exempt, in every stage; the evidence folders under `.ultimate-workflow/` (experts, snapshots) stay gated, and a path with `.` or `..` segments does not qualify. Found in a real run.
- **A suite that was already red no longer stops every build.** A build counted as green only when the whole suite exited 0, so a repo with failing tests could never finish, and the commit check had the same rule. The build command now takes a baseline before it writes anything (`verify.js --baseline`: the full suite once, on the untouched tree), shows the failing tests to the user, and counts them only after the user accepts (`--accept-baseline`, recorded in the plan under "Known failures"). A full run then passes when only those tests fail, and fails naming any other. It never passes a failure it cannot recognise, an unaccepted baseline, a different test command, or a baseline from another commit. Tests are recognised from node:test, TAP, pytest, go, cargo and jest output. Every pass that relies on the accepted list prints the tests and the time they were accepted again, and the record carries that time, so an accept nobody meant to give shows up in the build report. The hints the baseline prints name the real script path.
- **Tests no longer assume LF line endings, a case-sensitive filesystem or one path separator.** On a Windows checkout 13 tests failed on a clean main: temp git repos built under `core.autocrlf=true` and then read with git's system config off, LF-only patterns applied to CRLF files, a `SKILL.md` written beside `skill.md` (the same file on Windows and, by default, on macOS), and a `\` against `/` comparison. The tests now pin `core.autocrlf` in their own repos, accept `\r?\n`, use a nested folder for the case test and compare paths with one separator. The product code was not affected.

- **Harvest now sees the uncommitted work.** It runs before the commit, so its default range (`origin/main..HEAD`) was empty and it proposed nothing from work that had not been committed yet. The history reader now also reads `git status` and `git diff HEAD`, including new files, whatever the range.

### Changed

- The tests stop shows the plan and the Tests section together in the plan view, and confirms them as one document.
- Open questions at the plan and tests stops (the plan's and the experts') are raised one at a time, each with the issue, what each answer changes, and the pros and cons.

## [4.5.0] - 2026-11-05

### Added

- **Experts per card.** A card may carry `experts: [..]` (`card-add --experts`), a subset of the plan's own line. The commit is held to that set when every changed file (leaving out the plan, the tool folder and tests) is covered by cards that name their experts, and to the plan's line otherwise, so an edit outside the card restores the full panel. `read --plan` prints `effective`, `status.js` shows the narrowing, and the G6 message names the card.
- **Concerns.** The experts' protocol no longer says to leave out anything rated below 8; at review such a worry goes in `concerns` (at most three, each with the reason it is not a finding) instead of only in the lensVerdict. Items without a text or a reason are dropped and counted. The evidence, the ledger and the review and experts commands carry them; they never block a commit.

Tests: `evals/experts/card-experts.test.js`, `evals/experts/concerns.test.js`.

## [4.4.0] - 2026-11-04

Released together with 4.5.0: there is no v4.4.0 tag.

From the re-wash trace: the same suite ran again and again on unchanged code.

### Added

- **`verify.js --full --if-stale`** runs the full suite only when no passing full run of the plan's `test_command` covers the current changes; otherwise it says so and writes nothing. `/ultimate-workflow:experts` uses it.

- **Cards in a plan, written by a command.** `experts.js card-add` writes a card (`name`, `title`, `paths`, `carried`) into the plan's `## Cards` section, `brief --card` reads it (names are matched whole; a `Card N` heading still works), and `scope` lists the changed files that no card path covers, from git and not from the agent's report. Before, the card heading and the carried items were typed into the plan by hand before every build, and a file belonging to the next card could be edited without anyone seeing.

### Changed

- **The build command says to end the turn after launching the workflow and not to poll.** The host sends a task notification when the run finishes, and G3 waits for a running workflow since 4.3.0, so there is nothing to watch. In the re-wash, 5-minute progress checks over a 9-hour build were about a hundred turns, each re-sending a 150k-token conversation.
- **The experts command says `record`, `check` and `git commit` are separate commands.** The commit gate judges the whole command before any part runs, so a `record` chained before the commit was refused.

### Fixed

- **`verify.js` works at the project root.** Started in a subfolder it read the plan and wrote its record there, where G7 never looks; `--plan` paths are relative to the root.
- **A build whose arguments name no plan gets its verify command from the active plan.** Before, `experts.js script` left it empty, so the build's closing full run never happened.

Tests: `evals/experts/verify-fresh.test.js`, `evals/experts/cards.test.js`, `evals/experts/guidance.test.js`.

## [4.3.0] - 2026-11-04

From the re-wash trace (cards 8a to 11, `.ultimate-workflow/session-trace.md`) and `internal/plans/PLAN-run-records.md`: fewer hand steps, and gates that act on facts the host reports.

### Fixed

- **The gates find the project root first.** A hook fires in whatever folder the host's shell is in, and the plan was read from exactly that folder, so from a subfolder every gate saw no plan and allowed, and the heartbeat was written into the subfolder, where a test guarding that tree failed on it in every worktree. `gate.js` and `status.js` use the nearest ancestor holding a plan or a `.git` entry; a stray `.ultimate-workflow` folder is deliberately not a marker.
- **`ledger add` takes the Workflow wrapper and refuses what is not a phase result.** The commands say to save the result as returned, but it was read as the phase result itself, so a successful build became a row with `ok:false`, `green:false` and `rounds:null`. The wrapper's `result` is used now, and a file with no boolean `ok` is refused with nothing appended.

### Added

- **G3 defers while a workflow is running.** The Stop payload's `background_tasks` lists running background work; while it holds a workflow, G3 steps aside for that Stop, so it no longer forces a verify of half-built code. It applies again at the first Stop after the workflow ends. A recorded gate violation still blocks, and a missing or malformed list defers nothing. The deferral is recorded in the heartbeat and shown by `status.js` (`deferral` in `--json`). Payloads recorded from Claude Code 2.1.316 are in `fixtures/claude-code/workflow/`.
- **The build's model is a setting.** `implementerModel` and `diagnoserModel` in `build.args.json` (`inherit`, `sonnet`, `opus`, `haiku` or a `claude-*` id), and `ULTIMATE_WORKFLOW_BUILD_MODEL` for the implementer; a bad value is refused before any agent starts.

### Changed

- **The build's test writer and implementer run on Sonnet by default** (the diagnosis stays on the session model). Set `implementerModel: "inherit"` to keep the session model.

Tests: `hooks/lib/workflow-defer.test.js`, `hooks/lib/root.test.js`, `evals/experts/run-records.test.js`.

## [4.2.1] - 2026-11-03

From card 7 of the re-wash: a merge of origin/main (36 files, all reviewed on main) was refused by G6, and the experts had to be run again or the user had to commit by hand.

### Fixed

- **A merge reviews only what is new in it.** While a merge is being committed, the changes the gates look at are its combined diff (what is in neither parent): empty for a clean merge, only the resolution for a conflict. Unresolved conflicts or unstaged edits fall back to the whole diff. A changed-only recheck is refused during a merge. `experts.mergeInfo`.
- **G7 judges a merge by its tree.** A full run is recorded against the tree that will be committed, so a clean merge's empty diff cannot make one merge's test run cover another. A merge whose tree equals HEAD's, or differs only in documents, is not held.

### Added

- **A test run names the files it rewrote.** After a run, `verify.js` lists tracked or new files the run changed that the plan does not list, with the `volatile_paths:` line to add; the G6 and G7 refusals for a fingerprint that moved point at `volatile_paths` too. In the re-wash `test_times.json` forced a recheck of 815k tokens with nothing to find, after `volatile_paths` had been added to the plugin.

Tests: `evals/experts/merge.test.js`, each safeguard mutation-checked.

## [4.2.0] - 2026-11-02

Spend fewer tokens where they are really spent. On the-ceo since 2026-10-28 (15.35B tokens, from the transcripts): main conversations 73%,
hand-started helper agents 18%, build agents 5%, experts checks 4%; 97% of all of it was context re-sent on every turn. The ledger had shown the experts
at 85%, because it counted workflow agents only and not the re-sent context.

### Added

- **A reminder when a conversation grows long.** Past 150k tokens of context, and again every further 150k, the prompt hook adds one line suggesting `/handoff` and a new session. Never blocks. `ULTIMATE_WORKFLOW_CONTEXT_REMINDER` (tokens, `0` off). `hooks/lib/context.js`.
- **`experts.js usage`, and `/ultimate-workflow:value` uses it:** reads Claude Code's transcripts and reports main conversations and agents apart, by role, with new input, cache write, cache read and output, grouped into `phases` (main conversations, experts check, build, readers, other agents) with each one's share of the total, and which model ran each phase and role (tokens per model). The value report takes its cost from these only: it never reports the ledger's tokens as a share (they cover workflow agents only and leave out the re-sent context, which had shown the experts check at 86% when the transcripts showed about 5%), and it computes the cost per confirmed unique catch from the transcripts. `experts/usage.js`.

### Changed

- **The agents that only search and read run on Haiku:** the plan's area readers and harvest's three gatherers (`model: haiku`, `effort: low`); one that returns nothing is retried on the session model. Nothing that decides, writes, reviews or judges changed model. `ULTIMATE_WORKFLOW_READER_MODEL` (`inherit` to turn it off).
- **Test runs print a summary, the failure lines and the tail;** the whole output goes to `.ultimate-workflow/verify.log`. `ULTIMATE_WORKFLOW_VERIFY_FULL_OUTPUT=1` streams it as before.
- **The workflow says to run long test-and-fix loops and wide searches in a helper agent**, and bring back only the result (skill, Cursor rule, `/feature`).

Tests: `evals/experts/tokens.test.js`.

## [4.1.2] - 2026-11-01

Fixes from the re-wash value report (36 runs; the experts checks were 85% of the tokens).

### Fixed

- **A file that tools rewrite no longer makes the checks stale.** The plan's `volatile_paths` (comma-separated globs) is left out of the changes everywhere they are read: the G6 and G7 fingerprints, the experts' diff, the related-test selection. In the re-wash, `test_times.json` was rewritten by every green test run and the live database by the workforce, so the experts' evidence kept going stale (wf_0a32826c, wf_d1344de4). With 4.1.1's G7, a full test run after the experts check would have staled it on every commit. `/ultimate-workflow:experts` now runs `verify.js --full` first.
- **At review, skills load from keywords in code, not in documents.** A document's added lines no longer count for `added:` selectors. Nine skills (multi-tenancy, AWS messaging, RAG, agent loops and others) loaded on every review of the UI rework and were never cited. Plan, tests and build selection, which read the plan's text, are unchanged.
- **A finished plan stops steering the gates.** A plan with `phase: done` is ignored; the newest plan not done is the active one. The newest plan by time was a closed one, which demanded the frontend expert on a change with no UI (wf_4b7e2093). `/feature` marks a plan done after its commit lands, never before.
- **The gates follow the plan the commands work on.** A hook gets no arguments, so the gates guessed the plan by modification time. Now `experts.js` records the plan in `.ultimate-workflow/active-plan` whenever it is given `--plan`, and so does every phase script; the gates read that first, and fall back to the newest unfinished plan. A pointer to a missing or finished plan is ignored.
- **The build never commits.** Its agents are told never to stage or commit; one tried to commit part of a card and was refused by G6 (wf_bee713be).
- **One test run at a time.** `verify.js` waits while another run holds `.ultimate-workflow/verify.lock` and takes over a lock left by a dead run; two overlapping runs had failed timing-sensitive tests (wf_4f7aeb20). Runs that bypass `verify.js` are not covered.

Tests: `evals/experts/rewash.test.js`, every safeguard mutation-checked.

## [4.1.1] - 2026-10-31

### Changed

- **The tests the change needs, not the whole suite after every edit.** Since 4.1.0 turned the gates on, G3 asked for the full `test_command` at the end of every turn, and each build round ran it too, so a one-line change waited for every test. `node hooks/verify.js` now decides from the uncommitted changes: only the related tests (`test_related_command` in the plan, with `{files}` or `{tests}`) while working; the full suite when there is no related command, no git or no related test, when a manifest, lockfile, compiler or runner config, test setup, CI file or a `full_suite_paths` path changed, or more than 20 files did. G3 accepts a passing related run. The build's rounds run it, and a round is green only after one full run passes (`verify.js --full`). The plan proposes `test_related_command`; a plan without it behaves as before. `hooks/lib/selection.js`, `hooks/verify.js`.
- **`npm test -- one.test.ts` no longer counts as the full suite.** The verify command was matched by substring; now only `verify.js --full`, or `test_command` as the whole last command, is a full run (`dispatch.verifyKind`).

### Added

- **G7: no commit until a passing full test run covers the current changes.** The full suite runs once here instead of at every turn end. A full run is recorded with the fingerprint of the changes in `.ultimate-workflow/verify.json`; an edit after it makes it stale. Docs-only and empty commits are exempt (a `requirements.txt` change is not docs); no `test_command`, no check. `status.js` shows `fullVerify` (never, fresh, stale, failed). Tests: `hooks/lib/selection.test.js`, `hooks/verify.test.js`, `dispatch.test.js`, `status.test.js`, `evals/experts/stage-script.test.js`, each safeguard mutation-checked.

## [4.1.0] - 2026-10-30

### Changed

- **The gates are on by default again.** `ULTIMATE_WORKFLOW_GATES` unset now means on; `off`, `0`, `false` or `no` turns every gate off (it used to need `on`). They are still inert in a repo with no `PRD.md` and no `PLAN-*.md`, still fail open, and `hooks/status.js` shows whether they are live. Why they were off in 3.x and why that changed: `docs/gates.md`.
- **Three tiers instead of "when to skip".** Skip (typo, one-line fix, doc edit, rename), light (plan without experts, tests, build, experts check) and full (plan with experts, tests, build per card, review, experts check, harvest). A PRD or new project is full, runs the bootstrap first and then the full tier once per roadmap milestone. In the workflow skill, the Cursor rule, `AGENTS.md` and the README.
- **The running-system harness comes first.** When a plan splits the work into cards and a check needs the running system (a browser capture, an integration or end-to-end harness), the plan and test-plan prompts make that harness the first card, so later cards are verified against it. On the CEO dashboard run it was card 3 and found four defects card 2 had already committed.
- **A recheck cannot drop the experts still on this work.** `prepare` prints `keep` with the last experts check's experts when its snapshot and the current diff share at least one file (decided 2026-10-29), and `review.js` keeps them selected; the recheck can still add. After a commit and an unrelated new change nothing carries over. The changed-only recheck uses the same path.
- **`prepare` warns when untracked files make up most of a large diff** (`untrackedHeavy`, over 200 KB and half the bytes), naming the biggest, and the review command asks the user whether to ignore them first. On a real install 1.8 MB of capture output was about to be reviewed.
- **Plan and tests markdown that comes back HTML-escaped is decoded before it is shown or written**, `&amp;` last. Seen on a real install.
- **Copying a workflow result from the tool's output file with a one-liner is the expected way**, said so in the ledger step, so it is no longer logged as a workaround.
- **The tests and build commands record their own catches:** each critic gap or expert case that changed the test plan, and each defect the build found. On the first real card all 16 catches were at tests or build, where nothing had asked for them.
- **One retry for a run that started no agent.** The five phase commands keep "call it once", with one exception: a run that failed before any agent started (an input or argument error) is fixed and run once more, said so and noted in the ledger's workarounds.

### Added

- **`/ultimate-workflow:feature`, the whole workflow in one command.** Give it a request or a PRD; it picks the tier, says which, runs the phase commands in order by following their own files, and stops only for the two confirmations, an open high-confidence finding, a build that escalates after three rounds, a gate refusal it cannot satisfy, or a failure after the one retry. It ends with the value report for the feature. `commands/feature.md`. A finished roadmap milestone is marked done in `ROADMAP.md` and `progress.md`, so the next session starts at the next one. `HOW-TO-USE.md` is the one-page guide: what to type for a new project and for a feature.

- **A value ledger and `/ultimate-workflow:value`.** Every phase command now ends by appending one line to `.ultimate-workflow/ledger.jsonl` (local, like the evidence): the session's numbers from the Workflow result (run id, agents, tokens, duration, workarounds) and, from the phase's own saved result, the experts, skills, review findings by basis and uncited skills, whether the review was a delta, the cases each expert added at tests (a new `casesAdded` in the tests lane), and the build's rounds and briefs. Catches are recorded and later confirmed or refuted with `experts.js ledger catch|confirm|refute` (the plan command records each expert correction to the draft; the review command each confirmed finding; the build confirms one when its test goes red). `/ultimate-workflow:value` reports totals per phase, catches by stage and origin, the experts' unique precision (confirmed over judged), skill citation rates and skills never cited, and the workarounds. Code records and adds up; whether a catch was unique or real stays the user's or the session's call. `experts/ledger.js`, `evals/experts/ledger.test.js`. On the CEO dashboard run all of this was kept by hand.

- **A changed-only experts recheck before a commit.** `/ultimate-workflow:experts` now runs `prepare --delta`: when the last experts check covers the earlier changes, each of its experts reviews only the files that changed since, plus the files in the diff that import a changed file or use one of its exported names or the custom properties it touched; its findings on every other file carry forward with their ids, waivers and blocking. The commit gate is unchanged: the record is still for the current fingerprint. A full review runs instead after 3 changed-only reviews in a row, when the changed and dependent files exceed 40% of the diff's files, when there is no snapshot of the base, or when an expert's review does not cover it; an expert the recheck adds, and the recheck itself, always read the full diff. On a changed-only recheck the last check's experts stay selected even when the recheck answers nobody (it can still add), so the expert that reviewed the earlier changes always sees the fix. On the CEO dashboard run every fix-and-recheck loop cost about 490k tokens. Known limit: an effect on a file that neither changed nor visibly uses a changed one is not re-read. `evals/experts/delta.test.js`, with mutation checks for the carry-forward, the base check and the dependents.

## [4.0.2] - 2026-10-29

### Fixed

- **The phase commands can start their workflow on a real install.** The Workflow tool refuses a `scriptPath` in the plugin's install folder ("scriptPath must be a script path this tool returned, or a file you can already read"), so every command's `${CLAUDE_PLUGIN_ROOT}/phases/<x>.js` failed, and sessions copied the script by hand with the arguments retyped, up to 294 KB of skill text. `experts.js script --phase <x>` now writes `.ultimate-workflow/run/<x>.js`, the phase script with its arguments built in from the files the command already produced (`--file key=path`, `--merge path`, `--args-file path` for the small ones), and prints its path; the commands call the tool with that path and no `args`. `harvest` now gets an object (`scope`, `range`) instead of the raw argument string. `plan` accepts `areas` as a list as well as a comma-separated string; a list crashed the run before any agent started. Tested in `evals/experts/stage-script.test.js`; `mirrors.test.js` refuses a command that points the tool at the plugin folder.

### Changed

- **At review each expert gets at most two skills,** its first two matches in `skills.md` order; the rest are named in `skillProblems` (decision 2026-10-29). On the CEO dashboard run 15 of 16 loaded review skills went uncited on two cards, and a planted-defect ablation (core lenses, experts without skills, experts with skills, two runs each) found no difference from the skills. Plan, tests and build are unchanged.
- **`/ultimate-workflow:review --no-experts`** runs the four core lenses only, at about a third of the cost, and says the experts were left out by request.
- **`rtl-and-direction` at review needs a direction signal** (`dir=`, `rtl`, `direction:`, `:dir(`, `<bdi`, `unicode-bidi`), not physical sides alone (decision 2026-10-29). On an app with no RTL support, `ml-4` or `left-2` loaded it on nearly every diff. An RTL app's change that only adds physical sides no longer loads it.
- **A stopped build can resume at the implementation, on record.** `build` takes `resumeAt: "implement"` with `resumeReason` (the user's decision), `testFiles` and `command`; it skips the test step and the result says `resumedAt`. Before, two cards needed a hand-edited copy of `build.js`.
- **`experts.js brief --section "<card heading>"`** chooses the briefs and skills from one card of a plan split into cards. Before, the devops brief loaded on cards 1 and 2 because card 3 adds a CI job.
- **Experts report a defect they can show now, not later.** In a real review the frontend expert saw that focus might not reach the opened phone drawer and left it for a later browser test; a core lens reported it instead. `experts/protocol.md` now says to report it and name the stage that will measure it.
- **`commands/plan.md` no longer says `plan_confirmed` "is not yours to set".** It contradicted the skill, which says to set it once the user has confirmed and never to clear a block; the command now says the same.

## [4.0.1] - 2026-10-28

Fixes three faults that only appeared on a real plugin install; local runs and every test passed. On 4.0.0 the phase commands could not run as designed.

### Fixed

- **Agents are called by their plugin name.** Claude Code registers a plugin's agents as `ultimate-workflow:uw-*` and has no bare names, but the phase scripts asked for `uw-explorer`, `uw-reviewer` and the expert names as listed, so every phase failed with "agent type not found". Each script now carries one identical block (`AGENT_NAMESPACE`, default `ultimate-workflow:`, and `agentName()`) and every `agentType` goes through it; `args.agentNamespace: ""` keeps local runs, which use the `.claude/agents/` copies, working. The shared test harness refuses a bare name, and `evals/experts/agent-names.test.js` checks that the blocks are identical, that the namespace equals `plugin.json`'s name, that no `agentType` bypasses `agentName()`, and that every named agent exists.
- **The phase scripts moved from `workflows/` to `phases/`.** Claude Code registers every script in a plugin's `workflows/` folder as a named workflow under the same names as the commands, so `/ultimate-workflow:plan` ran `plan.js` directly: the user's text arrived as a plain string and the command's expert setup (`experts.js list`, `experts.js skills`) never ran, which skipped the experts. In `phases/` the scripts are reached only through the commands. The commands, tests, memory topicals, rules, AGENTS.md, README and `docs/adding-an-expert.md` follow; `mirrors.test.js` now refuses a `workflows/` folder in the payload. Historical records keep the old path.
- **A run without skills is no longer silent.** Before, a missing `args.skills` consulted the experts with no skills and nothing said so, which made attribution meaningless. `plan` and `tests` now skip the experts and say why; `review` refuses to run.

### Changed

- `memory/workflows-authoring.md` records the two install-only gotchas (bare agent names, `workflows/` auto-registration).

## [4.0.0] - 2026-10-22

**Breaking, with the gates on:** a `git commit` is refused until the domain experts have reviewed the current changes (Gate G6, below), and a source edit until the plan records which experts apply. With the gates off, nothing that worked in 3.1 changes.

### Added

- **Domain experts that take part from the plan onward.** An expert is `agents/uw-expert-<name>.md` plus one reference per stage it joins; the plugin finds it by scanning the agents folder, so adding one edits no registry, router, workflow or command. A model is asked which experts apply at plan time and again on the real diff before a commit; code merges the answer so it can only add. Selected experts add constraints to the plan, cases to the tests, and review the diff against both. The first expert is security (`plan.md`, `tests.md`, `review.md`, plus a dependency audit script).
- **`/ultimate-workflow:experts`**, the quick check before a commit: re-ask, run the experts, record the evidence.
- **Gate G6** (opt-in, with the other gates): no source edit before the plan records which experts apply (`experts: []` counts), and no `git commit` until the experts have re-checked and reviewed the current changes. Evidence is tied to a fingerprint of the uncommitted changes, so any later edit makes it stale. A high-confidence expert finding keeps the commit refused until it is fixed or the user dismisses it with their reason (`experts.js resolve`). `status.js` reports the experts state.
- **A build stage for experts: a standing brief loaded on every build.** An expert that declares `build` ships `references/build.md` (at most 4 KB, not counting its Skills section, checked by the contract). `experts.js brief --plan` prints them with their skills, `commands/build.md` passes them to `build.js`, and the implementer gets them in the test-writing and implementing prompts whether or not the expert was selected at plan time. The brief says how to write and never what to build, and the plan wins on any disagreement. No expert runs as an agent at build, and nothing is recorded or gated for it.
- **Nine experts.** `architect` (plan, review: how services, queues, data stores and AWS resources fit together), `softarch` (plan, review: module boundaries and dependency direction), `developer` (plan, build, review: craft in new or rewritten production code; a finding names a concrete cost), `quality` (plan, tests, build, review: whether tests, evals and gates can fail; it always joins the tests stage, see below), `security` (plan, tests, review), `devops` (plan, build, review: see below), `frontend` (plan, tests, review: accessibility, real data, the web on phones, tablets and desktops, motion), `genai` (plan, tests, review: model calls, agent loops and tools, retrieval, Bedrock and AgentCore) and `data` (plan, tests, review: schema changes, queries, stores; its first skill is erasure and retention).
- **The developer expert combined with 22 upstream developer agents**: three new categories (change outside the task, a list that must be edited in step, a test that cannot fail) and five method rules. Remeasured on the held-out split of the general review corpus with its skills: saturated (17 of 18, 18 of 18, 18 of 18 runs for plain, upstream skill and expert), so no gain shown and no loss.
- **Expert evals** (`evals/experts/eval/`, `evals/experts/corpus/`): six frozen blind corpora (architect, softarch, developer, quality, a general `review` corpus and a generation corpus for the build brief) with hash pins, a runner that builds blind reviewer and judge tasks, a scorer with thresholds fixed before any run, gold sets for judge calibration, and recorded results. Deterministic parts are tested and mutation-checked; no model is called in CI.
- **Fifty shared expert skills, chosen in code and pasted into the prompt** (`experts/skills/<name>/skill.md` with a `NOTICE.md`). The architect uses eight (`lambda-event-sources`, `aws-messaging`, `step-functions`, `api-gateway`, `multi-tenancy`, `caching-and-latency`, `alarms-and-slos`, `aws-well-architected`); the developer thirteen (`engineering-principles`, `failure-handling`, `simplification`, `surgical-change`, `dependency-discipline`, `python-`, `typescript-`, `go-`, `rust-`, `java-` and `react-craft`, `telemetry-in-code`, `web-performance`); quality three (`test-craft`, `test-gates`, `eval-integrity`); security two (`ci-workflow-security`, `personal-data-exposure`); DevOps six; the software architect four; frontend nine; genai four; data one. The full table is `docs/expert-catalogue.md`. In two smoke runs an expert told to open the skill whose cue matched opened none, so a stage reference gives each skill a selector (`files:`, `added:` or `always`) and code chooses: from the diff at review (`experts.js prepare`), from the plan at build and tests (`experts.js brief --plan`, `experts.js skills --stage tests --plan`). At plan, where no code sees the draft, the call that chooses the experts must also name the skills it needs from an offered list. The lanes report `skillsLoaded`; at most 40 KB per expert per stage (56 KB for frontend and the developer, by decision), and what does not fit is reported. Each skill was built by comparing upstream agents and skills (ECC, anthropics, addyosmani, obra/superpowers, mattpocock, wshobson, trailofbits, vercel, agency-agents and others) and restating the parts that add a specific check. Details: `docs/adding-an-expert.md#shared-skills`. Measured only at review, on a saturated corpus.
- **`aws-well-architected`, the architect's skill**, built from a research pass on the AWS pages (2026-10-20): the Well-Architected best practices a change can show, each with its ID, what it looks like in Terraform, CloudFormation, SAM or CDK, and when it does not apply; plus verified facts with their source and date (NAT data processing, free gateway endpoints for S3 and DynamoDB, cross-zone charges, the DR tiers' RPO and RTO bands, SQS `MaximumConcurrency`, the Lambda 900-second limit, the dead-letter alarm). Selected by infrastructure file names or AWS code in the added lines (a selector may now join `files:` and `added:` with `; `), and offered at plan. The process and organisation practices, the Security pillar (the security expert's) and vendor headline figures are left out. The Generative AI Lens part of the research is kept in `docs/research/` for the Generative AI expert, which merges the catalogue's agent-system and AI/LLM entries. Not measured: the architect corpus is saturated, so infrastructure cases are needed.
- **The architect combined with 19 upstream architect agents, and two more skills.** Seven new review categories (a call cycle between services, a remote call per item, timeouts and pools that cannot fit, a write to two places with no way back, two versions during a rolling deploy, moving existing data without a check, replay with side effects), plan questions for the load numbers, blast radius, consistency and how existing data moves, and two skills: `lambda-event-sources` and `step-functions`, with each fact tagged by its source (AWS's developer guides as published on GitHub, the maintainer's live check, or AWS's 2026 toolkit marked unverified). Messaging semantics and multi-tenancy are deferred with research prompts. Details: `docs/experts/architect.md`. Not measured.
- **The architect's second research pass: four more skills.** After sweeping the whole catalogue, `aws-messaging` (SQS, SNS, EventBridge and Kinesis semantics), `api-gateway` (timeouts by API type, payload limits, the shared throttle, what HTTP APIs lack), `multi-tenancy` (the architect owns tenancy: isolation model, tenant context, enforcement where data is read, shared resources, noisy neighbours, lifecycle) and `caching-and-latency`, plus additions to `lambda-event-sources` and `step-functions` and three plan lines against over-building. Every AWS number checked against AWS's own developer guides as last published on GitHub; where a 2026 source differs, both are given. Not measured.
- **The DevOps engineer** (`devops`, plan, build, review): what an infrastructure change replaces or destroys (Terraform, CloudFormation, SAM, CDK), state, builds and deploys that cannot be repeated, promotion and deploy concurrency, migration order in the pipeline, rollbacks a change breaks, container signals and health, Kubernetes rollouts. Six skills: `terraform-change-safety`, `cloudformation-and-cdk`, `kubernetes-manifests`, `pipelines-and-deploys`, `release-safety`, `containers`; every number checked against the vendor's documentation as published on GitHub (GitHub, Docker, Kubernetes, HashiCorp, AWS CDK in 2026; CloudFormation as of 2023). Its build brief joins a build only when the plan names infrastructure, pipeline, container or manifest files or describes such a change: a build brief with no `always` skill is now conditional. CI workflow security stays with security, gates with quality, and the architect's Operability check was narrowed to rollback as a design question. Skill selectors now accept paths (`.github/workflows/*.yml`, `**/` across directories). Details: `docs/experts/devops.md`. Not measured.
- **The software architect combined with 20 upstream sources, and three skills** (`protobuf-compat`, `schema-evolution`, `module-boundaries`): which side a changed field is on, removal without deprecation, a published package without its version bump, two copies of a contract out of step, and a boundary rule loosened in the same change that crosses it. Every fact checked live by the maintainer before the skills were written (the playbook's new step 6b). Details: `docs/experts/softarch.md`. Not measured.
- **Byte budgets:** `experts/` without skills is now 60 KB of code plus 40 KB per expert; the skills library has no total budget (the 16 KB per-skill cap stays; the per-expert, per-stage cap was raised from 32 KB to 40 KB the same day, by decision).
- **`always: [tests]`** in an agent file: the expert joins the tests stage whether or not the plan selected it. The quality expert has it, because every test plan is about tests; `record --stage tests --plan` then writes it into the plan's `experts:` line, so the review and the commit check expect it too. The quality expert also gained a build brief for the agent that writes the tests.
- **The frontend and accessibility expert's skills** (2026-10-22): `semantics-and-aria`, `visual-accessibility`, `ui-on-real-data`, `responsive-and-devices`, `rtl-and-direction` and `motion` at review; `worst-case-data` at tests; and Emil Kowalski's design guidance as `motion-craft` and `interface-design`, offered at plan only and never a finding. The expert now owns the web on every device. Built from the maintainer's live checks of WCAG 2.2, MDN, the HTML and CSS specifications and the libraries' own pages (blocks G and K).
- **The generative AI expert's skills** (2026-10-22): `model-calls`, `agent-loops-and-tools`, `rag-retrieval`, `bedrock-and-agentcore`. Model-specific rows name the models the vendor page named on the day they were checked (block D).
- **Observability, web performance and privacy as skills under existing experts**, not new experts (maintainer decisions 2026-10-21): `alarms-and-slos` (architect), `telemetry-in-code` and `web-performance` (developer), `personal-data-exposure` (security), `erasure-and-retention` (data). Legal questions (lawful basis, consent, retention periods, transfers) are plan questions for a person, never findings.
- **The DevOps skills' second round** from the live check of block B: two shipped rows corrected (Helm's default hook delete policy; express-mode rollback), the confirmed missing items added, and the rows the value test cut removed.
- **docs/adding-an-expert.md** (the tested recipe, with the goal, the decision record of what was measured and what was only reasoned) and **docs/what-a-good-expert-looks-like.md** (how to judge and vet an expert).

- **Where a finding came from.** Every expert finding at review names its basis (`skill:<name>` with the row it rests on, `reference:<category>`, or `general`); `record` checks a skill basis against the skills loaded in that run and the skill's text, and `/ultimate-workflow:expert-attribution` (`experts.js attribution`) reports per expert the skills loaded at each stage, findings by basis, and skills loaded but never cited. Self-reported, so it shows what a finding claims; the A0, A2, A3 ablation shows what the skills add.

### Removed

- The path-keyword router (`experts/route.js`) and the hardcoded expert registry in `workflows/review.js`. Selection is a model's judgement with the list in front of it; the path router selected the security expert for 7 of 12 seeded cases, and the model for 12 of 12 (one expert, one run each, diff only).

### Measured, and what it shows

Against a plain reviewer, same model, blind judge (`evals/experts/results/README.md`):

- **Written corpora are saturated.** The developer found 6 of 6 seeded defects against 4 of 6 on its first held-out split; every later written set, the "hard" sets included, was found in full by the plain reviewer, even with Haiku as the reviewer. They cannot tell the arms apart.
- **Real defects, mined from fix commits** (`developer-real`, 8 cases): the expert found the same 4 as the plain reviewer and raised 3 false positives in 18 benign runs against 0. On real code its rules have so far added noise, not catches.
- Selection: a model picked the security expert for 12 of 12 seeded diffs and 5 of 6 harmless look-alikes.
- Not measured: devops, frontend, genai, data, and every skill written on 2026-10-22.

### Known gaps

- Selection by a model has been measured once, on one expert. The gate has not been exercised in a real Claude Code session: hook firing on `Bash`, and whether the model follows the command text, are untested there. Overlap between experts and the core reviewers, and between the architect and softarch experts and the explorer and critic agents, is undecided. Skills at build, tests and plan, and expert input at plan and tests, are unmeasured. There is no total cap on what all build briefs and their skills add to a build (about 28 KB today).
- Gate G6 has been tested by its unit and contract tests only; its first real Claude Code session is still to come.
- Facts still being checked: block F (the data expert's other skills wait on it) and prompt L (rows in shipped skills that rest on a community source or our own reasoning). Rows not yet checked are tagged [T] or [O] in each skill and are prompts to check, not findings on their own.

## [3.1.0] - 2026-10-06

### Added

- **Five architecture skills**: `system-architect-engineering-guidelines`, `greenfield-architecture-guidelines`, `modularity-and-evolution-guidelines`, `distributed-systems-resilience-guidelines` and `operability-guidelines`. Language-agnostic design guidance loaded by description, with an ADR template, a smell-to-pattern reference and quality-attribute scenarios.
- **Cross-references:** the workflow skill's plan step and the bootstrap skill's Phase 2 now point to the matching architecture skills, so they are reachable from the process skills and not only by description match. The README and the walkthrough page list them, and a test fails if the page misses a skill.
- **Eval suites** for them as one 42-case suite under `architecture-evals/` (tags `quality`, `trigger`, `hard`; excluded from the release ZIP, which stays at about 160 KB), with recorded results at `evals/results/architecture-skills/`. Fire rate on held-out prompts rose from 53% to 100% after rewriting the descriptions; answer quality over a no-skill baseline is small (+0.09 on the quality suite, -0.03 on the hard probes). A pre-registered rule said to fold three of the skills; the maintainer kept them and the decision is recorded.

### Known gaps

- The architecture claims in the skills were written from recall and cross-read against a Gemini fact-check that rests partly on secondary sources; see `research/architecture-claims-check.md`. No Cursor `.mdc` twin exists for the new skills.

## [3.0.2] - 2026-08-30

### Fixed

- **Three references inside the shipped payload were dead for installed users.** All of them resolved from the repo root, so nobody working in the repo could see them — the only reader affected was the one who could not report it. `memory.md` linked a research summary that is deliberately not shipped (the entry already said so in prose, and now stops contradicting itself with a hyperlink); `memory/context-boundary.md` pointed at a `memory-protocol.md` path the v3.0.1 restructure invalidated; and `memory-protocol.md` named `references/memory-template.md` while sitting inside `references/` itself.
- **Three root-doc paths left behind by the restructure**, two of them in the always-on `AGENTS.md` and one in `docs/gates.md`, which told a reader to run `hooks/dev/record.js` at a path that no longer exists.

### Added

- **`mirrors.test.js` guard: no shipped file may reference a path that does not resolve inside the payload.** This is the class the v3.0.1 restructure created, and nothing caught it.

  The first version of the guard only flagged paths that still resolved at the repo root, on the theory that those were the move's leftovers. Reintroducing a real defect left it green — two of the three findings pointed at paths resolving under no root at all. A guard that passes against the bug it was written for is worse than none, because it certifies what it cannot see. Broadened, then mutation-tested against each finding.

  It carries three filters, each with its reasoning recorded: placeholders (`memory/<topic>.md`), template examples a skill tells the *user* to create (`memory/auth.md`), and leading-dot directories. That last one matters — `.ultimate-workflow/heartbeat.json` resolved here only because this repo has a heartbeat file from dogfooding, the kind of coincidence that turns a check into a liar.

## [3.0.1] - 2026-08-29

### Fixed

- **Cursor `/add-plugin` delivered an empty plugin.** Marketplace clones use a sparse-checkout that only keeps `/.cursor-plugin/` and `/.claude-plugin/`, so root-level `rules/`, `agents/`, `skills/`, and `commands/` never landed on disk. The shippable tree now lives at `.cursor-plugin/ultimate-workflow/`; both marketplaces use a relative `source` pointing there; the release ZIP is built from that directory. Documented in `memory/cursor-install.md`. **Reinstall** the plugin on both Claude Code and Cursor after pulling this change.
- **`commands/tests.md` frontmatter** — unquoted `:` in the description broke Claude's YAML parser (`claude plugin validate`), so the command loaded with empty metadata.

### Changed

- Verify command and CI globs: `".cursor-plugin/ultimate-workflow/hooks/**/*.test.js"`.
- `mirrors.test.js` asserts Cursor sparse-cone inclusion and simulated ZIP membership for the nested payload.

## [3.0.0] - 2026-08-28

The gates in this release were built to answer "the model ignores the workflow"
with enforcement: five lifecycle hooks that block a bad edit. They were never
published on their own -- measuring them changed the answer before they shipped,
so they arrive here already demoted to a backstop.

Seven of the nine defects found in that work were in the vendor wire surface, not
the logic -- a UTF-8 BOM that makes payload parsing throw, absolute paths defeating
test-file detection, `workspace_roots` where `cwd` was expected -- and each failed
*open and silently*. Three separate routes led to "installed, enforcing nothing,
looking identical to working". A mechanism with that failure mode should not be on
by default.

The alternative turned out to be structural rather than defensive. **If each phase
is its own invocation with its own fresh context and its own tools, ordering is not
policed -- a phase you have not started cannot be skipped.** That is what this
release is.

### BREAKING

- **Gates are opt-in.** Set `ULTIMATE_WORKFLOW_GATES=on` to enable them. Absent or any other value means off. Anyone relying on gates firing by
  default must set this, or they will silently get nothing -- which is exactly the
  failure mode being fixed, so it is called out here rather than buried.


- **`CLAUDE.md` is a thin index**, 240 lines to 49. 1220 of its 2769 words were
  byte-identical to `SKILL.md`. If you copied it into your own project, the
  standalone artifact is now `skills/the-ultimate-workflow-guidelines/SKILL.md` --
  the `curl` line in the README points there.

- **The plugin is renamed from `the-ultimate-workflow-guidelines` to `ultimate-workflow`.** The plugin name namespaces every component it ships, so commands and skills are now `ultimate-workflow:<name>` instead of `the-ultimate-workflow-guidelines:<name>`. Reinstall once:

  ```
  /plugin uninstall the-ultimate-workflow-guidelines
  /plugin install ultimate-workflow
  ```

  The repository, the marketplace entry, and the GitHub URL are unchanged, so `/plugin marketplace add ValeroK/the-ultimate-workflow-guidelines` still works. Done now because the old name already produced `the-ultimate-workflow-guidelines:the-ultimate-workflow-guidelines` in the skill list, and the workflows planned for v3.0.0 would have made it worse.

- **Workflow gates are on by default.** Five lifecycle hooks now enforce the workflow rather than describing it: no source edit before a confirmed plan, no implementation before confirmed tests, no turn completion while code is unverified, a hard cap of three failing verify rounds, and a per-prompt stage pointer. They are inert in any repository without a `PRD.md` or `PLAN-*.md`, and `ULTIMATE_WORKFLOW_GATES=off` disables them entirely. They fail open: any internal error exits 0 and blocks nothing.

### Added

- **Five phase commands** -- `/ultimate-workflow:plan`, `:tests`, `:build`,
  `:review`, `:harvest`. Each runs in a fresh context, does one job, and stops.
  **Only `build` can write**; the other four return proposals you apply, which is
  deliberate -- a proposal you have to accept is a proposal you actually read.
- **Five scoped agent definitions** under `agents/`. Tool restriction is subtraction,
  and it is a hard refusal that also covers the deferred tool registry -- verified,
  not assumed. Four carry Cursor's `readonly: true` as well; `uw-implementer` carries
  neither and is the only writer. `mirrors.test.js` asserts that invariant.
- **`evals/`** -- a trajectory scorer plus eight context-boundary fixtures. The gap
  named by Google's Day 1 paper: tests cover deterministic behaviour, nothing covered
  trajectory or tool choice, and without both the practice is vibe coding regardless
  of how good the prompts read. `evals/results/README.md` records what the recorded
  runs do and do not support -- at length, because the headline number flatters this
  change more than the evidence does.
- **`memory/`** -- four topicals loaded on cue: `context-boundary`, `hooks-and-gates`,
  `workflows-authoring`, `mirrors`.
- **`mirrors.test.js`** -- heading parity, line caps, and command-surface coverage
  across the hand-copied files. A documented divergence list with no check is a
  comment, not a control, which is how the drift it now catches happened.
- **`research/`** -- Google's May 2026 paper on agentic engineering, with a summary.

### Removed

- **The two no-emoji hooks are gone**, along with their registrations. `hooks/hooks.json` now registers `gate.js` and nothing else, and `ALLOW_EMOJIS=1` no longer does anything. Nothing blocks a write containing emoji any more.

  The rule survives as a standing instruction, once per host, in `CLAUDE.md` and the Cursor always-on rule — and narrowed from "no emojis anywhere" to **"no emojis in code"**. Code is where the breakage is: a terminal rendering a source file, a pipeline parsing output. Prose was never the problem, and the blanket version had the project enforcing against its own public page, which carries four principle icons by design.

  If you relied on the hook to keep emoji out of files, it is no longer there.

### Changed

- **Context is split by cue, not by length.** The rule: *keep what has no cue, move
  what has a cue.* Retrieval fails when the trigger is an absence, so a hard
  constraint nothing prompts you to look up stays always-on. Cursor's
  `alwaysApply: false` rules are the direct analogue of `memory/` and got the same
  treatment.
- **Cursor gets the workflow as prompts, and the rule file says what that costs.**
  Cursor has subagents but no scriptable orchestrator, so the phases are invocations
  you sequence, the round cap is a number you honour rather than a counter, and
  ordering is advisory. It keeps fresh context per phase, one narrow job per agent,
  and the artifact on disk. Stated per layer instead of implying parity.
- **`hooks/status.js`** distinguishes never-ran / live / stale / disabled. Every gate
  writes a heartbeat, because a hook that never loaded, a hook that crashed, and a
  hook that correctly allowed everything are otherwise indistinguishable.

### Fixed

- `coerce()` now unescapes what `format()` escaped. A double-quoted value had its
  backslashes doubled on every write, corrupting a Windows `test_command` a little
  more each time the gates touched the file -- and they touched it on every edit.
- Tool paths are relativised against `cwd` before classification. Matching the raw
  absolute path silently disabled the tests-first gate for any project under a
  directory named `test`, and judged scratchpad edits elsewhere on disk against this
  repository's plan. Invisible to a green 52-test suite, because those tests used
  relative paths.
- The Stop gate fails open when no verify command is configured. The shipped template
  carried `test_command: ""`, which made that gate permanently unsatisfiable.
- `hookEventName` is echoed from the payload rather than hardcoded, so the escalation
  is not silently discarded by the host.
- `looksLikeShellWrite` is deleted. It matched heredocs, arrow functions, and
  `2>/dev/null` -- so every `git commit -F -` looked like a source write.
- `progress-template.md` shipped a date regex with its backslashes eaten, and a
  literal `YYYY-MM-DD` placeholder that left a bootstrapped project permanently
  un-handed-off.

### Known limitations

- **Fan-out costs real money.** Measured on this repository: `/harvest` 158k tokens,
  `/review` 460k, `/plan` 481k. Roughly a million tokens for a feature before
  implementation starts. Weigh that against what they find -- `/review` located four
  real defects in code with 136 green tests -- and treat them as once-per-feature.
- **The eval baseline is one run per cell across eight fixtures.** It supports "no
  detected regression" and nothing stronger. Three of the four pre-restructure
  failures are files that did not exist yet, and most pass conditions were authored
  after one arm's output was visible. Written down in `evals/results/README.md`
  rather than left for a reader to discover.
- **Gates remain Claude Code only.** On Cursor 3.17.19 a pre-edit `deny` is honoured
  for reads and ignored for writes: the file is created and the next event reports
  success, so the model is never told it was blocked. The Codex and Gemini contracts
  are documented and look nearly identical to Claude Code's, but neither has been
  exercised against a real payload. Every defect on the hosts that *were* exercised
  was invisible in documentation. Until someone records payloads with
  `hooks/dev/record.js`, those hosts get prose.

## [2.6.0] - 2026-08-15

### Added
- **`/handoff` command** (`commands/handoff.md`) — writes a session handoff document so a fresh agent can pick up in-flight work. Produces `HANDOFF-<topic>.md` covering purpose/background, tools and how to run them, policies and schemas, a **suggested skills** section, current state, open issues, and candidate next steps. It references existing artifacts (`PLAN-<feature>.md`, `PRD.md`, `progress.md`, commits, PRs) by path rather than restating them, briefs the next agent without ordering it to start work, redacts secrets and PII, and takes an optional argument scoping the doc to the next session's focus. `disable-model-invocation: true` keeps it user-triggered only.
  - `commands/` lives at the plugin root, which both [Claude Code](https://code.claude.com/docs/en/plugins-reference) and Cursor auto-discover — one file serves both hosts. Included in the full-plugin ZIP; not in the per-skill ZIPs, since a command is a plugin-level component.
  - Wired into both skills (and their `rules/*.mdc` + root `AGENTS.md` mirrors): the workflow skill gains **step 7, "Hand off at end of session"**, and the bootstrap skill's **Phase 4** covers sessions that end before bootstrap completes. Both note the by-hand fallback for single-skill installs.
  - Affected files: new `commands/handoff.md`; `skills/the-ultimate-workflow-guidelines/SKILL.md`, `skills/project-bootstrap-guidelines/SKILL.md`, `rules/the-ultimate-workflow-guidelines.mdc`, `rules/project-bootstrap-guidelines.mdc`, `AGENTS.md`, `README.md`.

### Changed
- **Cross-tool root files: `AGENTS.md` (content) + thin `CLAUDE.md` import stub.** The bootstrap skill now produces `AGENTS.md` at the project root, plus a two-line `CLAUDE.md` containing just `@AGENTS.md`. Cursor reads `AGENTS.md` natively (per [Cursor docs](https://cursor.com/docs/rules)); Claude Code reads `CLAUDE.md` only and pulls the same content in via its `@`-import syntax (per [Claude Code memory docs](https://code.claude.com/docs/en/memory)). One source of truth, no drift. Affected files: bootstrap `SKILL.md`, both `rules/*.mdc`, workflow `SKILL.md`, root `AGENTS.md` (renamed from the old `CLAUDE.md`), new minimal root `CLAUDE.md`, template renamed to `references/agents-md-template.md`, memory/progress templates, root `memory.md`, `README.md`, and the now-removed `CURSOR.md` (folded into README). **Migration for existing users:** projects bootstrapped before this release have a `CLAUDE.md` with full content at root. Rename it to `AGENTS.md` (`git mv CLAUDE.md AGENTS.md`), then create a new two-line `CLAUDE.md` containing only `@AGENTS.md`. Cursor will pick up `AGENTS.md` immediately; Claude Code will import it via the stub.
- **Principles & Workflow — partner-mindset and anti-fake-success additions**, mirrored across `SKILL.md`, `AGENTS.md`, and `rules/the-ultimate-workflow-guidelines.mdc`:
  - **Think Before Coding** now includes "truth over agreement" — don't reflexively affirm the user's framing; name gaps in their reasoning.
  - **Goal-Driven Execution** gains a "Don't fake success" paragraph — no silent fallbacks, swallowed errors, or skipped assertions when the task can't actually be accomplished; stop and surface via the host's ask-user tool.
  - **How to stop and ask** gains two counter-balances: don't bog down on trivial reversible decisions (decide, flag, move on), and treat user rejection/skip of a tool call as a signal to ask why before retrying.
  - **Workflow step 2** explicitly favors concision over polish in `PLAN-<feature>.md` ("sacrifice grammar for density if it helps").
  - **Workflow step 5 (blocker protocol)** adds "reconsider applicable guidance" — re-scan `memory.md` and project rules/`AGENTS.md` for entries that match the new direction before resuming.

## [2.3.2] - 2026-04-29

### Fixed
- `/plugin marketplace add ValeroK/the-ultimate-workflow-guidelines` followed by install would not register the plugin. Two root causes:
  - `marketplace.json` plugin entry used `source: "./"` (the marketplace's own root), which is not a supported source shape per the [Claude Code marketplace docs](https://code.claude.com/docs/en/plugin-marketplaces#plugin-sources). Switched to the `github` source shape (`{"source":"github","repo":"ValeroK/the-ultimate-workflow-guidelines"}`).
  - `plugin.json` had a `skills` array pointing at individual skill directories. Per the [plugin manifest schema](https://code.claude.com/docs/en/plugins-reference#plugin-manifest-schema), `skills` must point at a parent directory. Removed the field — the default auto-discovery from `skills/<name>/SKILL.md` already finds both skills.

### Removed
- Unused `id` top-level field from `marketplace.json` (not in the documented schema).

## [2.3.1] - 2026-04-29

### Added
- `CHANGELOG.md` (this file).
- `.github/workflows/validate.yml` — PR-time JSON-syntax check on all three manifests and a version-consistency assertion across the four version slots.

### Fixed
- Reconciled drift between `.claude-plugin/plugin.json`, `.cursor-plugin/plugin.json`, and `.claude-plugin/marketplace.json`: identical `description` and `keywords` everywhere, and `homepage` + `repository` now present in the Claude manifest (previously only in the Cursor one).

### Changed
- `memory.md` placeholder comment collapsed from a six-line example block to a one-line pointer to the entry-shape template.

## [2.3.0] - 2026-04-29

### Added
- `memory.md` slim-index + lazy topical-file pattern, with template under `skills/the-ultimate-workflow-guidelines/references/memory-template.md`. Topical knowledge ("how X works", "why we picked Y") lives in `memory/<topic>.md` and is read on demand when the task touches the topic. Defensive one-liners ("beware X") still go to `CLAUDE.md` `## Gotchas`.
- Dual Claude + Cursor plugin ZIP as a release asset (`the-ultimate-workflow-guidelines-plugin.zip`) — same archive installs into both ecosystems.

### Changed
- `README.md` and the project-explainer copy rewritten to cover the slim-index + lazy-load memory pattern and clarify the Gotchas vs Memory distinction.

## [2.2.0] - 2026-04-24

### Added
- `LICENSE` file (MIT-with-Attribution) and `.gitignore`.
- Claude Desktop install path via release ZIPs.

### Changed
- Switched license declaration to MIT-with-Attribution (`LicenseRef-MIT-Attribution`) across `plugin.json` and SKILL.md frontmatter.

### Removed
- Unreferenced `EXAMPLES.md`.

## [2.1.1] - earlier

### Removed
- Multica promo and X link from README header.

## [2.1.0] - earlier

### Added
- Initial dual-ecosystem layout (Cursor rules under `rules/`, Agent Skills under `skills/`).
- README and `CURSOR.md` install instructions for both ecosystems.

### Changed
- Rebranded to `the-ultimate-workflow-guidelines`.
- Added the explicit Workflow section (plan-first, test-first, blocker protocol) and the sibling `project-bootstrap-guidelines` skill.

## Earlier history

For commits prior to `v2.1.0`, see `git log`. Highlights include the original Cursor-plugin migration, the marketplace manifest, and the first round of plugin-structure fixes.

[3.0.1]: https://github.com/ValeroK/the-ultimate-workflow-guidelines/releases/tag/v3.0.1
[3.0.0]: https://github.com/ValeroK/the-ultimate-workflow-guidelines/releases/tag/v3.0.0
[2.6.0]: https://github.com/ValeroK/the-ultimate-workflow-guidelines/releases/tag/v2.6.0
[2.3.2]: https://github.com/ValeroK/the-ultimate-workflow-guidelines/releases/tag/v2.3.2
[2.3.1]: https://github.com/ValeroK/the-ultimate-workflow-guidelines/releases/tag/v2.3.1
[2.3.0]: https://github.com/ValeroK/the-ultimate-workflow-guidelines/releases/tag/v2.3.0
[2.2.0]: https://github.com/ValeroK/the-ultimate-workflow-guidelines/releases/tag/v2.2.0
[2.1.1]: https://github.com/ValeroK/the-ultimate-workflow-guidelines/releases/tag/v2.1.1
[2.1.0]: https://github.com/ValeroK/the-ultimate-workflow-guidelines/releases/tag/v2.1.0
