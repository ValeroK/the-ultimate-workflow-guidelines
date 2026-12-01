---
description: Build a feature or a PRD end to end with the workflow, choosing how much of it the change needs (skip, light or full), running each phase in order and stopping only for the user's confirmation of larger work, a big question, a blocking finding or a real failure. Use this for any feature request instead of calling the phases one by one.
argument-hint: "<what you want built, or a PRD to start from> | --plan <confirmed plan file> | --resume [<card> [--accept]]"
---

# Feature: the whole workflow in one command

`$ARGUMENTS` is what the user wants. `--plan <file>` naming a plan whose front matter has `tests_confirmed: true` and either `plan_confirmed: true` or `tier: light`, or `--resume [<card> [--accept]]`, is the Full tier's unattended run: on Claude Code go straight to `${CLAUDE_PLUGIN_ROOT}/phases/run.md` and follow it. Otherwise run the workflow for it from start to finish, and stop only where this file says. Each phase is run by reading its command file under `${CLAUDE_PLUGIN_ROOT}/commands/` and following it exactly, as if the user had typed it. Nothing here replaces a phase's own steps, including its ledger step.

## 1. Choose the tier, and say which

Decide from the request and the code it touches, then tell the user the tier in one line with the reason. The user can overrule it in their reply; otherwise go on.

| Tier | When | Flow |
|---|---|---|
| **Skip** | A typo, formatting, a one-line fix with an obvious cause, a pure doc edit, a rename with no behaviour change | Make the change directly. No plan, no phases. Stop here. |
| **Light** | A small feature or fix: a few files, a clear scope, no new module, contract, schema or external service. Its plan says `tier: light` | plan (no experts, no wait), tests, build, experts check |
| **Full** | A new feature with real scope, anything that changes a contract, schema, security or infrastructure, anything split into cards, a PRD or a new project | plan (with experts), tests, build per card, review, experts check, harvest |

When unsure between light and full, choose full.

**Only larger work waits** for the user to confirm the plan. Full is larger work. Never write `tier: light` on a plan to get past a confirmation.

**Diagnose first.** A bug report (a symptom of existing behaviour) is not planned as a feature because it is called a bug. Find whether the symptom happens, where and why, and record the diagnosis. The plan then has `## Situation` `bugfix`, and its one test is a failing reproduction. The model reads the request and decides; no keyword picks the situation.

**A PRD or a new project** is full, and is more than one plan. First follow the `project-bootstrap-guidelines` skill: it writes and reviews `PRD.md`, the design and `ROADMAP.md` with the user, and stops at each. Then run the full flow once per roadmap milestone, in order, each with its own `PLAN-<milestone>.md`; never one plan for the whole PRD. If `PRD.md` and `ROADMAP.md` already exist, skip the bootstrap and start at the next milestone that is not done.

## 2. Run the phases

**More than one repository.** When the request changes code in more than one repository, `plan.md` asks the user one time which is the main one, and the plan is written there with the others named in its header (`repos:`). Never write one plan in each repository for one feature, and never give a card a path that leaves the repository with `../`.

**A plan that arrives with its tests.** When `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" plan-state --plan <plan file>` says the plan has a Tests section that is not confirmed (`tests: true`, `testsConfirmed: false`), `tests.md` asks the user one question first: confirm the section as it is, or run the tests phase and replace it. Do not run the phase before the answer.

At each stop for the user, follow what `plan.md` and `tests.md` say: the document is written by code from the Workflow output file and shown in the plan view (never summarised from the cut-off completion notice), and the open questions are raised one at a time, each with the issue, what each answer changes, and the pros and cons.

**Light**
1. `plan.md`, with `"light": true` in its arguments and an empty expert list: pass `available` as `[]`, so no expert is consulted at plan. Record `experts: []` with `experts.js select --plan <plan file> --add ""`. Do not wait for a confirmation (`plan.md`, "Light work does not wait"). **Stop only for a big question, or for a setup command, which the user confirms.**
2. `tests.md`. The critics and the experts that join the tests stage (quality always does) still run: on real cards this stage caught most of the defects. Code confirms the tests ("tests confirmed by code"). **Stop only for a big question.**
3. `build.md`.
4. `experts.md`, the check before a commit.

**Full, with the Workflow tool (Claude Code):** follow `${CLAUDE_PLUGIN_ROOT}/phases/run.md` instead of the list below. It runs the same phases, stops as they do, and then builds, checks and commits every card in one unattended run on its own branch, with review and harvest at the end and one report. It is the default for the Full tier because a card-by-card main conversation was 89% of the tokens on a real project. Use the list below only when the user asks to go card by card, or the host has no Workflow tool.

**Full**
1. `plan.md`, with `"cards": true` in its arguments: the plan the user confirms has the `## Cards` section. The first card is the harness that needs the running system, when there is one. **Stop for the user's confirmation of the plan.** On Claude Code the user answers once, in the plan dialog: before plan mode, while writing is still allowed, `plan.md` asks where the run works (this folder or a new folder) and names the plan to write in `.ultimate-workflow/run/confirm-target.json` (nothing can be written in plan mode), and the plugin's hook of `ExitPlanMode` writes the confirmed plan, with `run_folder: here` or `new` in its header, from that answer. Check `plan-state` afterwards; run the confirm command yourself only when the hook did not confirm. The run then asks no folder question while the folder is as it was.
2. `tests.md`. The user confirms the plan only: code confirms the tests (`experts.js code-confirm`) and the session reports "tests confirmed by code"; it stops and asks the user only for a big question.
3. `build.md`, once per card, in order, with `brief --section "<card heading>"`.

**The build is always the build phase.** When the user wants the cards built in one go with the tests at the end, or the unattended run cannot start, run `build.md` one time for the whole plan: its test writer and its implementer run on Sonnet by default, and it ends with one full run. Never give the build to a general-purpose agent, and never start an agent for it with no model named: such an agent runs on the session model, which on an Opus session is the most costly way to write the code. If you must call an agent directly for build work, it is `uw-implementer` with the model `sonnet`.
4. `review.md` on the whole change.
5. `experts.md`, the check before a commit. When nothing changed since the review, its prepare says `upToDate` and the check runs no experts again: it only runs `check`.
6. `harvest.md`. Its proposals wait for the user, as that command says.

## 3. When to stop

Stop and hand over to the user, with what happened and what you need, only for:

- the confirmation of the plan of larger work and a big question, which are the user's and never yours. **If the host refuses the confirm command**, show the user the exact command, written for the shell they type in (PowerShell on Windows), and ask them to run it themself (`plan.md` and `tests.md` say how). Go on only when the plan header shows the confirmation, not on a reply such as "done";
- a blocking finding (high confidence and high severity) that you propose to leave open. Repair a blocking finding without a question; never dismiss one yourself;
- a build that stops: failing tests came back after their root-cause analysis, code could not read their names in 5 failed rounds, or another stop that `build.md` names (a build with no `feature` and `cli` also stops after 3 rounds);
- a gate refusal you cannot satisfy by following the phase that it names;
- a run that fails after the one retry the phase commands allow.

Anything else (choosing the next phase, the ledger step, the experts check before a commit) is yours to do without asking.

Run repeated test-and-fix loops and wide searches inside a helper agent (or a phase) and bring back only the result: a long main conversation re-sends its whole context on every call, which made main conversations 73% of the tokens on a real project. When the conversation grows long, a reminder appears; at the next stopping point suggest `/handoff` and a new session.

## 4. At the end

For a roadmap milestone, mark it done in `ROADMAP.md` and add a dated entry to `progress.md` (what was built, what was decided, what is next), so the next session starts at the next milestone.

Run `${CLAUDE_PLUGIN_ROOT}/commands/value.md` for this feature's runs, and give the user:

- what was built and where;
- the experts check result;
- what it cost: the ledger's tokens and time;
- the catches it recorded;
- any workarounds you needed.

Commit only if the user asks. The experts check has already made the commit possible. The one exception is the Full tier through `phases/run.md`: it commits each card to its own `uw/run/<feature>` branch, never to the user's, and the user merges that branch.

After the commit has landed, set `phase: done` in the plan's front matter, so the gates stop reading it and the next feature's plan is the active one. Never before the commit: the gates ignore a finished plan, so its commit would skip the experts and full-test checks.
