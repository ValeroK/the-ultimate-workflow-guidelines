---
description: Write the confirmed tests, prove they fail, implement minimally, loop to green or escalate. The only phase that writes.
argument-hint: "<plan file; required if more than one PLAN-*.md exists>"
---

# Phase: build

## Before the workflow: the plan, then the standing briefs and their skills

1. **The plan file.** The one the user named. Otherwise, if exactly one `PLAN-*.md` at the repository root is not marked `phase: done`, use it. If several exist and none was named, ask which; never pick by modification time.
2. **The briefs.** The workflow script cannot read the filesystem, so the briefs, and the skills each one selects for this plan, are found here, in code. Run:

   `<feature>` is the name in `PLAN-<feature>.md`, or a short name for the work when there is no plan: the files of this build are in its own folder. `mkdir -p .ultimate-workflow/run/<feature>`, then `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" brief --plan <plan file> > .ultimate-workflow/run/<feature>/briefs.json`. When the plan is split into cards and this build is one of them, record the card once, with a command and not by editing the plan: `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" card-add --plan <plan file> --name <card name> --title "<what the card does>" --paths "<globs of the card's work, comma separated>" [--carried "<item; item>"]` (it adds a line to the plan's `## Cards` section, creating it when needed), then add `--card <card name>` to the brief command: the skills are chosen from that card's title, paths and carried items, so a brief another card needs (a CI job, a migration) does not load here. A plan that only has a `Card <name>` heading works with `--card` too, and `--section "<heading>"` still works as before.

   It writes a JSON array of `{ "name", "text", "skills" }`, one per expert that declares the `build` stage; `skills` holds the skill texts chosen from the files and text of the plan. An empty array is fine and means no expert has a brief. Show the user anything the script prints on stderr: a brief that is missing or too large is left out, a skill that did not fit is named, and a plan that names no file gets only the skills every build gets.

3. **The starting state of the suite: tests that already fail.** A build counts as green only when the full suite passes, so a suite that was already red could never get there, and a change that was fine would stop at the first full run. Take the baseline now, before any test or code is written, while the tree is still as the user left it. First, when the plan's header has a `setup:` line (or `setup@<folder>:` lines), run `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" setup --plan <plan file>`: it runs each command in its folder, only as the user confirmed it, since the suite may need what it installs. Never run a setup command yourself. On `needs: "confirmation"` show the user the command and stop; on `needs: "setup"` show its `log` and stop. Then: `node "${CLAUDE_PLUGIN_ROOT}/hooks/verify.js" --baseline --plan <plan file>`. If `.ultimate-workflow/baseline.json` already exists for this plan (its `plan` field), keep it and do not take another: it counts on every later commit of the same line of work, and a full run says so when it does not count.

   - The suite passes: nothing to do.
   - Tests fail and it names them: **Code records them with no question** as old and lists them in the plan under "Known failures". Show the user the list in plain words (which tests, and that they fail before this change), and go on.
   - **Stop only when the tests cannot run or the failures have no names.** No record is written. When the tests ran and named no test, read `.ultimate-workflow/verify.log`, write the failing tests one per line to `.ultimate-workflow/run/<feature>/known.txt`, show that list to the user, and on their yes run `node "${CLAUDE_PLUGIN_ROOT}/hooks/verify.js" --accept-baseline --plan <plan file> --failures-file .ultimate-workflow/run/<feature>/known.txt`. If you cannot tell which tests failed, say so and ask the user; do not guess. When the tests cannot run, say why and stop.
   - It refuses because source files have already changed: those failures could be the change's own, so none is recorded. Say so and go on: a test that fails counts as new.

   From then on a full run passes while only the recorded tests fail, and fails naming any other failing test. The commit check reads the same result and shows the recorded tests.

## Run the phase

1. With the Write tool, write `.ultimate-workflow/run/<feature>/build.args.json`: `{ "plan": "<the plan file from step 1>" }`, plus `"command"` if the user gave a verification command.

   **The loop.** Always add `"feature"` (the plan file's name without `PLAN-` and `.md`) and `"cli"` (`node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js"`, with the path written out): `experts.js loop-step` then judges every round, as in the unattended run, and code decides whether the loop goes on, ends or stops for a decision, with the failure text cut and the cut said. With both, there is no round limit while the failing tests change. Without them, the build stops after 3 rounds, stops when new tests pass before the code, and asks the user about a test dispute. With both, code compares the names of the failing tests that `verify.js` recorded, not the failure text that an agent copied. At the first repeat of a list, the diagnosis of that round is the root-cause step: why exactly these tests fail, with evidence, why the earlier attempts did not fix it, and a different fix, which the next round follows or says why not. The build stops when a list that was seen before comes back after that, and the stop shows the analysis (it is also in `flags`). A round that changes no file and fails the same tests as the round before stops the build at once. When code cannot read the names (no `verify.js` run as the last test run of the round, or a runner it does not know: "verify did not run or could not read the failing tests"), the build stops after 5 such rounds, with the root-cause step after the 2nd, and at once at the second such round in a row that changed no file. A code round or a diagnosis that names a fix only a person can make (`humanAction`: a refused edit of a protected file such as `.claude/**`, a denied permission, a step the environment rule forbids) stops the build at once; the stop starts with that action. Show it to the user as the one thing to do. So give `command` or a `test_command` whose failures have names. A new test that passes before the code gets one repair pass of the tester; a test that still passes is flagged as not proven, with the reason. No test change and no dispute about a test stops the build: the result lists the reason of each changed test (`testReasons`) and each flag (`flags`). A diagnosis of kind `wiring` lets the agent write the connection between pieces that each work, and `experts.js loop-note` records that choice.

   **One build for a plan with cards.** A plan split into cards can be built here in one go, with no `brief --section`: the tests of every card, then the implementation, then one full run. Use this, never an agent of your own, when the user wants one build with the tests at the end.

   **The model.** The test writer and the implementer run on Sonnet by default, and the diagnosis on the session model. To change that, add `"implementerModel"` and/or `"diagnoserModel"` here (`inherit` means the agent's default; `sonnet`, `opus`, `haiku` or a `claude-*` id), or set `ULTIMATE_WORKFLOW_BUILD_MODEL` for the implementer; a value in this file wins. Never edit the generated `build.js` to set it. In the unattended run, the agents that only run a command that reads or checks are a third role (a step that changes state stays on the build model): on Haiku by default, changed with `run-start --runner-model` or `ULTIMATE_WORKFLOW_RUNNER_MODEL`.

   **Resuming after a stop at the test step.** If an earlier build stopped because some new tests passed before the implementation, and the user has decided those are acceptable (for example a guard shown rejecting a bad sample), add `"resumeAt": "implement"`, `"resumeReason": "<the user's decision, in their words>"`, `"testFiles": [<the test files already written>]` and `"command"`. The test step is skipped on record and the result says so. Never use it without the user's decision.
2. Run `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" script --phase build --args-file .ultimate-workflow/run/<feature>/build.args.json --file briefs=.ultimate-workflow/run/<feature>/briefs.json`. It writes `.ultimate-workflow/run/<feature>/build.js` with those arguments built in, and prints its `scriptPath`.
3. Call the **Workflow** tool once, with `scriptPath` set to the path that command printed and no `args`. Do not pass the arguments yourself and do not copy or edit the script: the tool will not load a script from the plugin's own folder, and arguments a model retypes are no longer the text the code chose.

**While it runs, end your turn.** The Workflow tool returns at once and the run goes on in the background; the host sends a task notification when it finishes, and that wakes the session. So after the call, tell the user the build is running (and how long a build of this size usually takes) and end your turn. Do not poll the journal, the agent transcripts or `git status`, and do not arm periodic progress checks: each one is another turn that re-sends the whole conversation, and a build of an hour or more costs a hundred of them. If the user asks for updates at an interval, give them and say what they cost; if nothing has arrived well past the time you gave, look once.

Domain experts do not write code. If the plan has an "Expert input" section, the workflow tells the implementer that its constraints are requirements. A standing brief is different: it applies to every build, whether or not the expert was selected at plan time, and it says how to write, never what to build. The experts check the result at review, against what they required.

Call it once. Do not re-implement the phase inline, and do not run it a second
time because the first result was not what you expected -- these phases cost
six figures of tokens each, and a rerun is a decision for the user to make.
One exception: if the run failed before any agent started (0 agents, and an input or argument error), fix the input, rebuild the script, call the Workflow tool once more and say so, and note it in the ledger's workarounds. Any other failure stops here and goes to the user.

## When it returns

Report what landed and whether verification is green. Name each entry of `flags`, and each changed test with its reason from `testReasons`; read `git status` for a changed test with no reason, and say that its reason is missing. When it is green with known failures, say first how many and name them, with the time they were recorded (the full run's output says "N known failures ... and 0 new" and lists them). If the list is not the one you showed at the start, say so plainly. Say which briefs and skills were loaded (`briefsLoaded`, `skillsLoaded`), so it is visible when none were. If the run escalated, present the blocker with options and **stop** -- do not pick one. Never report green without having seen the verification output.


There is no file-boundary check after a build: a file outside a card's paths is not reported and does not stop the build. A choice the plan does not state is in the result's `decisions`; say it.

## Record the run in the ledger

Last, after the steps above: save the workflow's result, exactly as returned (the Workflow tool's output file, wrapper and all: `ledger add` reads the phase result out of the wrapper, so do not unwrap it by hand), to `.ultimate-workflow/run/<feature>/build.result.json` (a one-liner that reads the tool's output file is the expected way, and is not a workaround; never retype or edit it), and write `.ultimate-workflow/run/<feature>/build.row.json` with the Write tool: `{ "runId": "<the run id>", "agents": <number>, "tokens": <subagent tokens>, "durationMs": <milliseconds>, "plan": "<plan file, if any>", "workarounds": ["<anything you had to do that this command did not say, one line each>"] }`, the numbers from the Workflow tool's result. Leave out a number the result does not show; never estimate one. Then run `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" ledger add --phase build --row .ultimate-workflow/run/<feature>/build.row.json --result .ultimate-workflow/run/<feature>/build.result.json`. `/ultimate-workflow:value` reports from it.

Record any defect the build itself found that was not in the plan or the tests (a broken check, an environment bug, a wrong assumption the tests exposed): `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" ledger catch --what "<the defect>" --by build-agent --stage build --confirmed "<what showed it>"`.

When a test written for a recorded catch went red against the first implementation for the reason the catch names, confirm it: `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" ledger confirm --id <id> --text "<the test and its failure>"`.

## If the Workflow tool is unavailable

Say so plainly rather than approximating the phase by hand. The value of a
phase comes from a fresh context per role and tools scoped by subtraction;
a single agent imitating five is the thing this replaced.

On hosts with no scriptable orchestrator, the same roles are invoked directly
as agents -- see the "Running the phases here" table in
`rules/the-ultimate-workflow-guidelines.mdc`.
