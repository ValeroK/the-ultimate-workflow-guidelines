---
description: Write the confirmed tests, prove they fail, implement minimally, loop to green or escalate. The only phase that writes.
argument-hint: "<plan file; required if more than one PLAN-*.md exists>"
---

# Phase: build

## Before the workflow: the plan, then the standing briefs and their skills

1. **The plan file.** The one the user named. Otherwise, if exactly one `PLAN-*.md` at the repository root is not marked `phase: done`, use it. If several exist and none was named, ask which; never pick by modification time.
2. **The briefs.** The workflow script cannot read the filesystem, so the briefs, and the skills each one selects for this plan, are found here, in code. Run:

   `mkdir -p .ultimate-workflow/run`, then `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" brief --plan <plan file> > .ultimate-workflow/run/briefs.json`. When the plan is split into cards and this build is one of them, record the card once, with a command and not by editing the plan: `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" card-add --plan <plan file> --name <card name> --title "<what the card does>" --paths "<globs the card may change, comma separated>" [--carried "<item; item>"]` (it adds a line to the plan's `## Cards` section, creating it when needed), then (add `--experts <names>` to narrow the experts for this card to some of the plan's own, or `--experts none`; leave it out to keep the plan's list), then add `--card <card name>` to the brief command: the skills are chosen from that card's title, paths and carried items, so a brief another card needs (a CI job, a migration) does not load here. A plan that only has a `Card <name>` heading works with `--card` too, and `--section "<heading>"` still works as before.

   It writes a JSON array of `{ "name", "text", "skills" }`, one per expert that declares the `build` stage; `skills` holds the skill texts chosen from the files and text of the plan. An empty array is fine and means no expert has a brief. Show the user anything the script prints on stderr: a brief that is missing or too large is left out, a skill that did not fit is named, and a plan that names no file gets only the skills every build gets.

3. **The starting state of the suite: tests that already fail.** A build counts as green only when the full suite passes, so a suite that was already red could never get there, and a change that was fine would stop at the first full run. Take the baseline now, before any test or code is written, while the tree is still as the user left it: `node "${CLAUDE_PLUGIN_ROOT}/hooks/verify.js" --baseline --plan <plan file>`. If `.ultimate-workflow/baseline.json` already exists and was accepted for this plan (its `plan` field), keep it and do not take another: it counts on every later commit of the same line of work, and a full run says so when it does not count.

   - The suite passes: nothing to do. It prints that there is nothing to accept.
   - Tests fail and it lists them: show the user the list in plain words (which tests, that they fail before this change, and that the build will not touch them), then ask **one** question with the host's ask-user tool: do these count as known failures? The option to accept goes first. On yes run `node "${CLAUDE_PLUGIN_ROOT}/hooks/verify.js" --accept-baseline --plan <plan file>`; it records them and lists them in the plan under "Known failures". On no, stop and tell the user the suite has to be green or the failures accepted before a build can finish. Never accept them yourself.
   - It fails but names no test: read `.ultimate-workflow/verify.log`, write the failing tests one per line to `.ultimate-workflow/run/known.txt`, show that list to the user and ask the same question; on yes run `--accept-baseline --failures-file .ultimate-workflow/run/known.txt`. If you cannot tell which tests failed, say so and ask the user; do not guess.
   - It refuses because source files have already changed: those failures could be the change's own. Tell the user and ask how to proceed.

   From then on a full run passes while only the accepted tests fail, and fails naming any other failing test. The commit check reads the same result.

## Run the phase

1. With the Write tool, write `.ultimate-workflow/run/build.args.json`: `{ "plan": "<the plan file from step 1>" }`, plus `"command"` if the user gave a verification command.

   **The loop.** Add `"feature"` (the plan file's name without `PLAN-` and `.md`) and `"cli"` (`node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js"`, with the path written out) to have `experts.js loop-step` judge every round, as the unattended run does: code decides whether the loop goes on, ends or stops for a decision, with the failure text cut and the cut said. A diagnosis of kind `wiring` lets the agent write the connection between pieces that each work, and `experts.js loop-note` records that choice. Without both, the build keeps its own round cap.

   **One build for a plan with cards.** A plan split into cards can be built here in one go, with no `brief --section`: the tests of every card, then the implementation, then one full run. Use this, never an agent of your own, when the user wants one build with the tests at the end.

   **The model.** The test writer and the implementer run on Sonnet by default, and the diagnosis on the session model. To change that, add `"implementerModel"` and/or `"diagnoserModel"` here (`inherit`, `sonnet`, `opus`, `haiku` or a `claude-*` id), or set `ULTIMATE_WORKFLOW_BUILD_MODEL` for the implementer; a value in this file wins. Never edit the generated `build.js` to set it. In the unattended run, the agents that only run a command that reads or checks are a third role (a step that changes state stays on the build model): on Haiku by default, changed with `run-start --runner-model` or `ULTIMATE_WORKFLOW_RUNNER_MODEL`.

   **Resuming after a stop at the test step.** If an earlier build stopped because some new tests passed before the implementation, and the user has decided those are acceptable (for example a guard shown rejecting a bad sample), add `"resumeAt": "implement"`, `"resumeReason": "<the user's decision, in their words>"`, `"testFiles": [<the test files already written>]` and `"command"`. The test step is skipped on record and the result says so. Never use it without the user's decision.
2. Run `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" script --phase build --args-file .ultimate-workflow/run/build.args.json --file briefs=.ultimate-workflow/run/briefs.json`. It writes `.ultimate-workflow/run/build.js` with those arguments built in, and prints its `scriptPath`.
3. Call the **Workflow** tool once, with `scriptPath` set to the path that command printed and no `args`. Do not pass the arguments yourself and do not copy or edit the script: the tool will not load a script from the plugin's own folder, and arguments a model retypes are no longer the text the code chose.

**While it runs, end your turn.** The Workflow tool returns at once and the run goes on in the background; the host sends a task notification when it finishes, and that wakes the session. So after the call, tell the user the build is running (and how long a build of this size usually takes) and end your turn. Do not poll the journal, the agent transcripts or `git status`, and do not arm periodic progress checks: each one is another turn that re-sends the whole conversation, and a build of an hour or more costs a hundred of them. G3 (verify before finishing) waits for a running workflow, so ending the turn does not force a test run on half-built code. If the user asks for updates at an interval, give them and say what they cost; if nothing has arrived well past the time you gave, look once.

Domain experts do not write code. If the plan has an "Expert input" section, the workflow tells the implementer that its constraints are requirements. A standing brief is different: it applies to every build, whether or not the expert was selected at plan time, and it says how to write, never what to build. The experts check the result at review, against what they required.

Call it once. Do not re-implement the phase inline, and do not run it a second
time because the first result was not what you expected -- these phases cost
six figures of tokens each, and a rerun is a decision for the user to make.
One exception: if the run failed before any agent started (0 agents, and an input or argument error), fix the input, rebuild the script, call the Workflow tool once more and say so, and note it in the ledger's workarounds. Any other failure stops here and goes to the user.

## When it returns

Report what landed and whether verification is green; when it is green with known failures, say how many and name them, with the time they were accepted (the full run's output says "N known failures ... and 0 new" and lists them). Accepting is a rule in this command and not something the code can check, so this is where an accept the user did not give would show: if the list is not the one the user was shown, say so plainly. Say which briefs and skills were loaded (`briefsLoaded`, `skillsLoaded`), so it is visible when none were. If the run escalated, present the blocker with options and **stop** -- do not pick one. Never report green without having seen the verification output.


There is no file-boundary check after a build: a file outside a card's paths is not reported and does not stop the build. A choice the plan does not state is in the result's `decisions`; say it.

## Record the run in the ledger

Last, after the steps above: save the workflow's result, exactly as returned (the Workflow tool's output file, wrapper and all: `ledger add` reads the phase result out of the wrapper, so do not unwrap it by hand), to `.ultimate-workflow/run/build.result.json` (a one-liner that reads the tool's output file is the expected way, and is not a workaround; never retype or edit it), and write `.ultimate-workflow/run/build.row.json` with the Write tool: `{ "runId": "<the run id>", "agents": <number>, "tokens": <subagent tokens>, "durationMs": <milliseconds>, "plan": "<plan file, if any>", "workarounds": ["<anything you had to do that this command did not say, one line each>"] }`, the numbers from the Workflow tool's result. Leave out a number the result does not show; never estimate one. Then run `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" ledger add --phase build --row .ultimate-workflow/run/build.row.json --result .ultimate-workflow/run/build.result.json`. `/ultimate-workflow:value` reports from it.

Record any defect the build itself found that was not in the plan or the tests (a broken check, an environment bug, a wrong assumption the tests exposed): `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" ledger catch --what "<the defect>" --by build-agent --stage build --confirmed "<what showed it>"`.

When a test written for a recorded catch went red against the first implementation for the reason the catch names, confirm it: `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" ledger confirm --id <id> --text "<the test and its failure>"`.

## If the Workflow tool is unavailable

Say so plainly rather than approximating the phase by hand. The value of a
phase comes from a fresh context per role and tools scoped by subtraction;
a single agent imitating five is the thing this replaced.

On hosts with no scriptable orchestrator, the same roles are invoked directly
as agents -- see the "Running the phases here" table in
`rules/the-ultimate-workflow-guidelines.mdc`.
