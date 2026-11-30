---
description: Explore the codebase in parallel, draft a plan anchored in what already exists, and collect input from the domain experts that apply. Writes nothing.
argument-hint: "<what you want built>"
---

# Phase: plan

## Before the workflow: find out which experts exist

The workflow script cannot read the filesystem, so the list of domain experts is found here, in code, and written to a file the script is built from. Run `mkdir -p .ultimate-workflow/run`, then:

`node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" list > .ultimate-workflow/run/available.json`

It writes a JSON array, one entry per `agents/uw-expert-*.md`. An empty array is fine and means no expert is installed. If the script prints a problem on stderr, show it to the user: an expert whose file is malformed is left out of the list.

Then run `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" skills --stage plan > .ultimate-workflow/run/skills.json`. It writes a JSON object: for each expert that plans, the skills it may be given, each with a one-line headline and its text. The workflow asks which of them the draft needs, in the same call that chooses the experts, and can only pick from this list.

## More than one repository

When the request names more than one repository, or the work clearly changes code in two, ask the user one time, with the host's ask-user tool, which repository is the main one. The plan, all the cards and the run's records live in the main repository; a card may change files in the others. Give the folders you see as the options.

- This session must be in the main repository: the hooks, the plan and the run all work from the session's folder. When the user picks another folder, tell them in one line to open that folder and give the request there, and stop. Start nothing here.
- For each other repository, add to the arguments `"repos": [{ "name": "<a short name: letters, digits, dot, dash, underscore>", "place": "<its folder as seen from this one, for example ../project-status-demo>" }]`. Check each folder with `git -C <place> rev-parse --show-toplevel` first: it must be the top of a git repository, and not inside this one.
- The plan then has the header line `repos: <name>=<place>`, a `test_command@<name>` for each, and card paths with the name in front (`<name>:src/**`). When the result has a `cardsNote` about a repository that is not declared, correct the plan before the user sees it.

## Run the phase

1. With the Write tool, write `.ultimate-workflow/run/plan.args.json`: `{ "feature": "<the feature to plan, verbatim from the user>" }`, plus `"areas"` (a list of strings) if the user named some, plus `"cards": true` on the Full tier (the plan then must have a `## Cards` section), plus `"light": true` on the Light tier only (see "Who waits" below), plus `"repos"` when the change is in more than one repository (see "More than one repository" below).
2. Run `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" script --phase plan --args-file .ultimate-workflow/run/plan.args.json --file available=.ultimate-workflow/run/available.json --file skills=.ultimate-workflow/run/skills.json`. It writes `.ultimate-workflow/run/plan.js`, which is `phases/plan.js` with those arguments and `expertsDir` built in, and prints its `scriptPath` and the skill names each expert may be offered.
3. Call the **Workflow** tool once, with `scriptPath` set to the path that command printed and no `args`. Do not pass the arguments yourself and do not copy or edit the script: the tool will not load a script from the plugin's own folder, and arguments a model retypes are no longer the text the code chose.

Call it once. Do not re-implement the phase inline, and do not run it a second
time because the first result was not what you expected -- these phases cost
six figures of tokens each, and a rerun is a decision for the user to make.
One exception: if the run failed before any agent started (0 agents, and an input or argument error), fix the input, rebuild the script, call the Workflow tool once more and say so, and note it in the ledger's workarounds. Any other failure stops here and goes to the user.

## When it returns

When the plan has a `setup:` or a `setup@<name>:` line in its header, tell the user each command in the chat, in one line: it runs on their machine before the run takes its baseline, and confirming the plan confirms it. When it has a `check_command:` or a `check_command@<name>:` line, show each command in full the same way: it runs on their machine with each full test run (lint, format or type checks), and confirming the plan confirms it. This adds no stop: light work that does not wait still does not wait.

**Who waits.** Only larger work waits for the user to confirm the plan. Small work is the light tier: a few files, a clear scope, no new module, contract, schema or external service. When in doubt, the work is larger. The plan of light work has the front matter line `tier: light`, which the phase writes when the arguments say `"light": true`. Never add that line to get past a confirmation. When the work turns out to be larger, remove the line, and the plan waits.

For larger work, present the returned plan and **stop**. Do not start work until the user confirms. Two things depend on that stop: the confirmation is the product, and `plan_confirmed` is set to `true` only after the user has confirmed, never to clear a block. Nothing is written into the repository before the user accepts the plan.

**A plan that fails the structure check is not ready.** The phase checks the needs, the cards and the `depends` lines, and an agent repairs what it finds, before you see the plan. When the result is `ok: false` with `needs: "map"`, the repairs did not fix it: tell the user each of its `reasons`, do not show the plan as ready, and stop.

**Never present the plan from the Workflow tool's completion notice.** A large result is cut off in that notice (a real plan result was 62 KB and about 38 KB of it never reached the session), and a plan read from the cut-off text is a partial plan shown as whole. The notice names the Workflow tool's output file, which holds the complete result. Code writes the plan from that file, so the plan never passes through you: you pass paths. If the notice names no output file, or any command below fails, say so and stop. Never summarise the notice instead, and do not run the phase again.

1. **Write the plan, whole and decoded, to where it will be shown.** `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" present --result <the output file> --field planMarkdown --out <where>`. It reads the entire output file, takes `planMarkdown`, decodes the five HTML entities when the whole text came back escaped, and leaves a plan that merely mentions one alone (`&amp;`, `&lt;`, `&gt;`, `&quot;`, `&#39;`, `&amp;` last; writing them undecoded once corrupted a plan) and writes it. It prints the characters written and the last heading, and it exits non-zero rather than write a partial plan. `<where>` is the plan file of plan mode when it is active (its path is in the plan-mode instructions; on Claude Code call `EnterPlanMode` first if it is not, which asks the user), otherwise `.ultimate-workflow/run/plan.draft.md`.

   **Diagrams.** Claude Code's plan mode allows writing only its plan file, and no setting changes that. While it is active, put a diagram in the plan file as a fenced `mermaid` block. Once plan mode is off, the gates let a diagram through before confirmation: `.mmd`, `.mermaid`, `.puml`, `.plantuml`, `.drawio`, `.excalidraw` and `.d2` anywhere, `.html`, `.htm`, `.svg` and `.png` under a `docs` folder. Publishing a diagram as an artifact, or writing one anywhere else, waits until the plan is accepted.
   **Cards.** The output file's `cards` are the cards the plan has. When it has a `cardsNote`, correct the plan file now, before the user sees it: add each missing card with `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" card-add --plan <where> --name <card> --title "<what it does>" --paths "<globs it may change>" [--depends <cards>]`, or give a card its `paths` line. The cards are part of what the user confirms. A card added after the confirmation makes a second confirmation necessary.
   **Needs and situation.** The plan has `## Needs` (each need with its tasks and its verify card) and `## Situation` (`new`, `change` or `bugfix`). They are part of what the user confirms, so the plan view shows them: the needs, the tasks, the map from each need to its tasks, and the situation with its reason. For a `bugfix`, Diagnose first: the diagnosis is in the plan before any card. The user may overrule the situation here; after the confirmation only a changed and re-confirmed plan changes it.
2. **Tell the user what the experts did**, in a few lines, from the output file's `expertLane`: which experts were selected and why (`reasons`), whose input is in the plan (`ran`), any consult that failed (`failed`), and which skills each expert was given and why (`skillsLoaded`, `skillReasons`). The input itself is in the plan under "Expert input" and is part of what the user is confirming. If `expertLane.skipped` is set, say so plainly: no expert was consulted, and why. Do not copy the plan into chat.
3. **Raise the open questions one at a time.** Only a big question goes to the user: the result's `openQuestions`, which the plan lists under "Open questions" (an expert's are also under its "Questions for you"). It changes the goal or the behaviour the user sees, is about a new dependency, a schema, an external service or a security setting, or contradicts the request. The others are decided by the agent and listed under "Decided by the agent": do not ask them. Ask one per turn with the host's ask-user tool (`AskUserQuestion` in Claude Code, `AskQuestion` in Cursor), never as one list. For each: say what the issue is, what each answer would change, and the pros and cons of each option, with your recommendation first. Fold each answer into the plan file with a small edit, and take the question out of "Open questions", before the next question: a question left there still counts as open.
3a. **Light work does not wait.** When the plan says `tier: light`, no question is open and it has no `setup:` or `setup@<name>:` line, do not ask for a confirmation: tell the user the tier and the path of the file step 1 wrote, write the repository plan with `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" present --from <the file shown> --out PLAN-<feature>.md` (no `--confirm`; ask before replacing a plan file, as in step 5), record the run as below, and go on to the tests. A light plan with a setup command waits as steps 4 and 5 say: the command runs on the user's machine, so the user confirms it.
4. **Show it and stop.** In plan mode, call `ExitPlanMode`: the user sees the plan file in the plan view and accepts or rejects it there, and accepting is the confirmation. Where plan mode is not available, or `ExitPlanMode` cannot be used, read the file step 1 wrote (the draft file, or the plan-mode file when `ExitPlanMode` was the part that failed) and print all of it, not a summary, then ask the user to confirm in chat. A rejection or an edit request leaves `plan_confirmed` false; address it and show the plan again.
5. **On acceptance, write the repository plan** from the file that was shown, so edits the user made in the plan view are kept: `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" present --from <the file shown> --out PLAN-<feature>.md --confirm plan_confirmed`, with `<feature>` a short kebab-case name from the plan's title. If that file already exists, ask before replacing it. This is the first thing written into the repository, and it is what the gates read. The command checks the plan first. It refuses, and writes nothing, only for a plan that `run-start` would refuse: it prints `ok: false`, `needs: "map"` and a `reason` (a broken map of needs and cards, a `depends` that names no card, a cycle, two cards with one name). Then correct the file that was shown, tell the user what changed, and show it again. When it confirms and prints `planReports` (a card with no path, a migration number or file name that is taken, a test file that a later card also lists), tell the user each line: the plan is confirmed, and none of them stops. **If the host refuses this command** (an automatic permission check can refuse a confirmation that the assistant runs), write the command the user will run for the shell the user types in, as one line they can paste: on Windows that is PowerShell unless they said otherwise, with a Windows path (`cd C:\path\to\repo; node "..." present ...`), never a Git Bash path such as `/c/...`. Then, do not look for another way to set the line and do not edit the plan by hand: show the user the exact command, with the full path, and ask them to run it themself in a terminal in the project folder. Their run is the confirmation. In Claude Code, ask them to type `!` and the command in this prompt, so its output shows here. Before you go on, read the plan header and see `plan_confirmed: true`: a reply such as "done" is not proof. When the line is not set, say so and show the command again.

Then record what happened, in code and not from memory. The experts' lane is read from the output file, never retyped from the notice:

`node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" record --stage plan --plan <plan file> --result <the output file>`

It writes the `experts:` line into the plan's frontmatter, only ever adding to what is there, and leaves an evidence file for each expert that gave input. If `expertLane.skipped` was set there is nothing to record: tell the user, and do not invent an `experts:` line. No hook refuses an edit; at the commit, the experts check asks for a review. If the user says no expert applies, record that with `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" select --plan <plan file> --add ""`.


## Record the run in the ledger

Last, after the steps above: save the workflow's result, exactly as returned (the Workflow tool's output file, wrapper and all: `ledger add` reads the phase result out of the wrapper, so do not unwrap it by hand), to `.ultimate-workflow/run/plan.result.json` (a one-liner that reads the tool's output file is the expected way, and is not a workaround; never retype or edit it), and write `.ultimate-workflow/run/plan.row.json` with the Write tool: `{ "runId": "<the run id>", "agents": <number>, "tokens": <subagent tokens>, "durationMs": <milliseconds>, "plan": "<plan file, if any>", "workarounds": ["<anything you had to do that this command did not say, one line each>"] }`, the numbers from the Workflow tool's result. Leave out a number the result does not show; never estimate one. Then run `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" ledger add --phase plan --row .ultimate-workflow/run/plan.row.json --result .ultimate-workflow/run/plan.result.json`. `/ultimate-workflow:value` reports from it.

Record every plan run, including one the user rejected and asked to redo, or abandoned: its tokens were spent either way. Add `"abandoned": true` to the row of a run whose plan was not the one confirmed, and record it as soon as you know (before the next plan run starts), so a re-run is never missing from the ledger.

Then, for each item in the "Expert input" that corrected the draft (a defect in it, not general advice), record a catch: `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" ledger catch --what "<the defect, one line>" --by expert:<name> --stage plan`. It stays unconfirmed until a test or a measurement shows it: when one does, `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" ledger confirm --id <id> --text "<the test that went red, or the measurement>"`, and `refute` with the reason when it is not borne out.

## If the Workflow tool is unavailable

Say so plainly rather than approximating the phase by hand. The value of a
phase comes from a fresh context per role and tools scoped by subtraction;
a single agent imitating five is the thing this replaced.

On hosts with no scriptable orchestrator, the same roles are invoked directly
as agents -- see the "Running the phases here" table in
`rules/the-ultimate-workflow-guidelines.mdc`.
