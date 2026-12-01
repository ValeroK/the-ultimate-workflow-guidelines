---
description: "Draft a test plan, add the cases the selected domain experts need, then attack it from four angles: could an implementation pass all of this and still be wrong? Writes nothing."
argument-hint: "<plan file>"
---

# Phase: tests

## A plan that already has a Tests section

Run `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" plan-state --plan <plan file>` first. When it says `tests: true` and `testsConfirmed: false`, the plan arrived with its tests (written by hand, or by another tool). Ask the user one question with the host's ask-user tool, before anything else runs:

- **Confirm the section as it is.** No phase runs and no agent is used. First run `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" tests-check --plan <plan file>` and show the count of tests for each card. When its `ok` is false, show the user each of its `reasons` with the section, and do not confirm until the user says to confirm with these reasons or the file is fixed and the check has run again. The check informs the user's decision: the user may confirm a section that fails it. Code never confirms such a section. Show the section, and on the user's yes run `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" present --confirm tests_confirmed --plan <plan file>`. If `missingCardSections` is not empty, say which cards have no part first: the run parks such a card.
- **Run the tests phase and replace the section.** The critics and the experts attack the tests (about seven agents), and the section they return takes the place of the one in the plan.

When the phase runs on such a plan, write its section with `present ... --replace-section Tests` in place of `--append`: a plan never gets a second `## Tests` section. When `testsSections` is more than 1, say so and use `--replace-section Tests`, which leaves one.

## Before the workflow

The plan file is the one the user named. Otherwise, if exactly one `PLAN-*.md` at the repository root is not marked `phase: done`, use it. If several exist and none was named, ask which; never pick by modification time.

Find the experts, in code:

1. `mkdir -p .ultimate-workflow/run`, then `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" list > .ultimate-workflow/run/available.json` writes the available experts as JSON.
2. `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" read --plan <plan file>` prints the experts the plan selected. Pass its `experts` as `experts`. If the plan has none recorded (`present` is false), pass an empty list and tell the user that planning did not record a decision.
3. `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" skills --stage tests --plan <plan file> > .ultimate-workflow/run/skills.json` writes, for each expert that joins the tests stage, the skill texts chosen from the plan. Show the user anything it prints on stderr.

An expert marked `always: [tests]` (the quality expert) joins this stage whether or not the plan selected it, because every test plan is about tests. The workflow adds it and reports it in `expertLane.added`.

## Run the phase

1. With the Write tool, write `.ultimate-workflow/run/tests.args.json`: `{ "plan": "<plan file>", "experts": <the plan's experts, from step 2> }`, plus `"angles"` if the user gave some (a list of short angle names, or one comma-separated text). The plan's cards are read from the plan by the next command; do not pass them.
2. Run `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" script --phase tests --args-file .ultimate-workflow/run/tests.args.json --file available=.ultimate-workflow/run/available.json --file skills=.ultimate-workflow/run/skills.json`. It writes `.ultimate-workflow/run/tests.js` with those arguments and `expertsDir` built in, and prints its `scriptPath`.
3. Call the **Workflow** tool once, with `scriptPath` set to the path that command printed and no `args`. Do not pass the arguments yourself and do not copy or edit the script: the tool will not load a script from the plugin's own folder, and arguments a model retypes are no longer the text the code chose.

Call it once. Do not re-implement the phase inline, and do not run it a second
time because the first result was not what you expected -- these phases cost
six figures of tokens each, and a rerun is a decision for the user to make.
One exception: if the run failed before any agent started (0 agents, and an input or argument error), fix the input, rebuild the script, call the Workflow tool once more and say so, and note it in the ledger's workarounds. Any other failure stops here and goes to the user.

## When it returns

Code confirms the tests: step 4a. Only a big question goes to the user. You stop for the user only when step 4a says that the user must decide. Never set `tests_confirmed` to clear a block.

**Never present it from the Workflow tool's completion notice.** A large result is cut off in that notice, and a section read from the cut-off text is a partial one shown as whole. The notice names the Workflow tool's output file, which holds the complete result. Code writes the section from that file, so it never passes through you. If the notice names no output file, or a command below fails, say so and stop: never summarise the notice, and do not run the phase again.

**A plan with cards needs one Tests heading for each card.** The phase is told the cards and writes a subsection for each (`### <card>: <title>`). If the result has `missingCardSections`, the unattended run would park those cards as "missing input": after step 1, add a heading for each card named there to the file that is shown and move that card's tests under it, word for word, then go on. Do not ask the user how to lay the section out, and do not rewrite a test.

1. **Write the plan and the Tests section together, whole and decoded, to where they will be shown.** The user confirms the tests against the plan they belong to, so the view holds both. First copy the plan: `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" present --from <plan file> --out <where>`; then add the section: `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" present --result <the output file> --field testsMarkdown --out <where> --append`. The second command decodes the five HTML entities when the whole text came back escaped, and leaves a section that merely mentions one alone (writing them undecoded once corrupted a plan) and exits non-zero rather than write a partial section. `<where>` is `.ultimate-workflow/run/tests.draft.md`. Do not enter plan mode for this (4.7.0): the plan was already confirmed in it, and entering it again to show the plan only prints the whole plan back into the conversation.
2. **The citations were checked inside the workflow.** The result's `testsCheck` (`ok`, `counts`, `reasons`) is the tests check on the section the workflow returns; an agent repaired what it found, at most twice. Do not run the check by hand and do not repair the section here. When `testsCheck.ok` is false, the section stayed broken after the repairs: show the user its `reasons` with the view, and code does not confirm it (step 4a).
3. **Tell the user** which experts joined because they always do (`expertLane.added`) and which skills each was given (`expertLane.skillsLoaded`). Each expert case is under its card, in "Expert cases (<expert>)"; "Expert test cases" at the end holds only a case no card owns and a failed consult. If `expertLane.failed` is not empty, say which expert's cases are missing. If `expertLane.skipped` is set, say that no expert was consulted, and why. Do not copy the section into chat.
4. **Raise only the big questions, one at a time**: the result's `openQuestions`. A big question changes the goal or the behaviour the user sees, is about a new dependency, a schema, an external service or a security setting, or contradicts the request. The others are decided by the agent and listed in the section under "Decided by the agent": do not ask them. Ask with the host's ask-user tool, one per turn, never as one list. For each: the issue, what each answer would change, the pros and cons of each option, your recommendation first. Fold each answer into the file before the next question. A result with `questionsMissing` has no usable list of questions: say so, and the user confirms the tests (steps 5 and 6).
4a. **Code confirms the tests.** First write the plan with the section from the file step 1 wrote: `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" present --from <the file shown> --out <plan file>`. Then run `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" code-confirm --plan <plan file> --result <the output file>`. It prints one JSON line. On `ok: true`, do not stop for the user: show the tests as a report with the count of tests of each card (`counts`), say "tests confirmed by code" and go on. When the answer has `missingInput`, each item names a card and the input that its build would not find. Repair each one yourself, without asking the user (add the heading, correct the cited path, write the missing note), then run the command again. On `ok: false` nothing was confirmed, and `needs` says why. `tests-check`: its `reasons` and `counts` are in the answer; repair each of the `reasons` in the plan file yourself (a test that cites no need or plan line is removed, or its need is added) and run the command again. `map`: repair the cards and needs the same way; a change of a need or a goal is the user's. `questions`: a big question is open; ask it as step 4 says, then steps 5 and 6. `plan`: larger work that the user has not confirmed. `user`: a goal, a need or a run command changed since the user confirmed the plan; show the change and ask. Code never confirms any of these three. When the host refuses `code-confirm` itself, nothing is confirmed: give the user the command of step 6 (`present --confirm tests_confirmed --out <plan file>`) as step 6 says.
5. **Show it and stop.** Only when code did not confirm and the user must. Give the user the path of the file step 1 wrote, as a link they can open, say what to look at (the Tests section at its end, and the expert cases), and ask them to confirm in chat. Never print the plan or the section into the conversation: the plan is already in it from its own confirmation, and every turn re-sends what is there. Only when the user says they cannot open the file, print the Tests section (not the plan) whole, never a summary. When already in plan mode from an earlier step, `ExitPlanMode` on that file is the same confirmation.
6. **On acceptance, write the plan with the Tests section in it**, from the file that was shown, so any edit the user made in the view (to the plan or to the tests) is kept: `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" present --from <the file shown> --out <plan file> --confirm tests_confirmed`. The file shown already holds the plan, so this replaces the plan file with the same plan plus the section; it does not append a second time. A plan that is already whole on disk is confirmed in place with no source: `present --confirm tests_confirmed --out <plan file>`; a write that would lose a section of the plan is refused. **If the host refuses this command**, write the command the user will run for the shell they type in, as one line they can paste: on Windows that is PowerShell unless they said otherwise, with a Windows path, never a Git Bash path such as `/c/...`. (An automatic permission check can refuse a confirmation that the assistant runs), do not look for another way to set the line and do not edit the plan by hand: show the user the exact command, with the full path, and ask them to run it themself in a terminal in the project folder. Their run is the confirmation. In Claude Code, ask them to type `!` and the command in this prompt, so its output shows here. Before you go on, read the plan header and see `tests_confirmed: true`: a reply such as "done" is not proof. When the line is not set, say so and show the command again.

Then record the evidence, with the experts' lane read from the output file and not retyped from the notice:
`node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" record --stage tests --plan <plan file> --result <the output file>`. `--plan` writes any expert that joined because it always does (quality) into the plan's `experts:` line, so the review and the commit check expect it too. Skip this if `expertLane.skipped` was set.


## Record the run in the ledger

Last, after the steps above: save the workflow's result, exactly as returned (the Workflow tool's output file, wrapper and all: `ledger add` reads the phase result out of the wrapper, so do not unwrap it by hand), to `.ultimate-workflow/run/tests.result.json` (a one-liner that reads the tool's output file is the expected way, and is not a workaround; never retype or edit it), and write `.ultimate-workflow/run/tests.row.json` with the Write tool: `{ "runId": "<the run id>", "agents": <number>, "tokens": <subagent tokens>, "durationMs": <milliseconds>, "plan": "<plan file, if any>", "workarounds": ["<anything you had to do that this command did not say, one line each>"] }`, the numbers from the Workflow tool's result. Leave out a number the result does not show; never estimate one. Then run `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" ledger add --phase tests --row .ultimate-workflow/run/tests.row.json --result .ultimate-workflow/run/tests.result.json`. `/ultimate-workflow:value` reports from it.

Then record what the test plan caught before any code: for each critic gap or expert case that changed the test plan because a check could not fail or a behaviour was untested, `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" ledger catch --what "<the gap, one line>" --by <critic or expert:<name>> --stage tests --unique <yes when only that critic or expert raised it, else unknown>`. It is confirmed later, when the test it added goes red on a real defect.

## If the Workflow tool is unavailable

Say so plainly rather than approximating the phase by hand. The value of a
phase comes from a fresh context per role and tools scoped by subtraction;
a single agent imitating five is the thing this replaced.

On hosts with no scriptable orchestrator, the same roles are invoked directly
as agents -- see the "Running the phases here" table in
`rules/the-ultimate-workflow-guidelines.mdc`.
