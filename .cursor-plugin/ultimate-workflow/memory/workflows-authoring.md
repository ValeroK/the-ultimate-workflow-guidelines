---
description: How the phase scripts are built, what the runtime forbids, and what each phase costs.
read_when:
  paths:
    - phases/*.js
    - agents/uw-*.md
  keywords:
    - parallel() returned nothing
    - the expert lane
    - adding a phase
updated: 2026-10-20
---

# Authoring workflow phases

> How the phase scripts (five phases, plus the autopilot `run.js`) are built, what the runtime forbids, and what
> each one costs.

## Mental model: the script holds the sequence, the agent holds the judgement

A workflow is a JavaScript program the runtime executes **out of the conversation's context**. Only its return value reaches the session. Loops, branches, and fan-out are ordinary code; each `agent()` call is one model invocation in a fresh context.

The rule that keeps this from becoming a pile of dispersed decisions: **agents produce findings; code and humans make decisions.** Every branch is a JS conditional or a human gate. No subagent chooses what runs next.

Phases are separate invocations rather than one script because the runtime cannot take mid-run user input — the documentation says plainly that for sign-off between stages, each stage should be its own workflow. The confirmation points are the product, so the decomposition is forced, and it is also correct: each phase is independently rerunnable and independently costable.

`phases/run.js` (4.7.0) is the deliberate exception, and only after the confirmations (the user's for the plan of larger work, code's for the tests): nothing it does waits for the user, so it holds the whole card loop, the review and the harvest in one script, and the main conversation makes one call. Since 5.0.0 a card has no experts check: the run reviews the whole branch once by calling `reviewRange` (`lib/phase-shared.js`, the same function `phases/review.js` calls), then runs ONE experts-only `reviewRange` over its fix-up commits. Both calls go through `reviewAndRecord`, which prepares the range, reviews it and records the lane. A card that would need a decision is parked on a branch instead of stopping. It uses the same build-loop section of `lib/phase-shared.js` as `build.js`. The words each agent reads about a hold come from its row in `lib/holds.js` (the shared section `hold-words`); write them there only. A command that judges a card or a commit records its own notes for the report, so an agent that copies an answer badly loses none. It writes through its agents, but every commit, park and harvest commit goes through one `experts.js` command, never an agent's own git.

## Key decisions

- **In `run.js` a name never goes on a command line unless it is safe (5.3.0).** Card, feature and repository names are checked at the start; other names and texts go through `shellArg` (`lib/phase-shared.js`) or a file. Each stop of the run calls `tellStop()` after the step that can set it, so the user hears of it then; a new stop path needs that call before the next later step. The run folder, setup and confirmation checks are described in `phases/run.md`.
- **The agent definition is the single source for a role.** It loads automatically when the agent spawns, on both hosts. The workflow prompt carries only the per-invocation task. An earlier plan proposed `phases/<name>.md` as a shared source; that cannot work, because a workflow script has no filesystem access and can never read one.
- **One definition serves both hosts.** `tools:` is the Claude Code allowlist; `readonly: true` is the Cursor equivalent. Each host ignores the other's key. Verified when there were five types: all resolved on Claude Code with `readonly` present, and only `uw-implementer` can edit the project (`uw-runner` has Bash and Write, to run the commands of a script and write the files it gives). The five `uw-expert-*` agents follow the same rule.
- **Only one agent writes.** Four of five phases return proposals for a human to apply. Doc edits in particular accumulate silent noise when an agent can write them unattended, and a proposal you must accept is a proposal you actually read.
- **Refuted findings are returned, not dropped.** A verifier that silently filters cannot itself be audited, and a review that quietly discards has started lying by omission.
- **The verifier defaults to refuted when uncertain.** A false finding costs more than a missed one, because it burns trust in every true finding beside it. This is the deliberate inverse of the "default to finding 3-5 issues" pattern seen in some public agent collections — an agent given a quota meets the quota, real or not.
- **Barriers are justified only by cross-item need.** `/plan` and `/harvest` use one because synthesis and dedup genuinely need every reader's output at once. Elsewhere, pipeline.
- **Domain experts take part through a lane, and the lane is the same code in plan, tests and review (one section of `lib/phase-shared.js`, which `experts.js assemblePhase` puts into each script).** The scripts cannot read the agents folder, so the command runs `experts/experts.js list` and passes the result as `args.available`; a model answers "which of these apply" and `addOnly` merges the answer, so it can add a listed name and nothing else. The helper block is copied into each script between `// --- expert lane helpers` markers and a contract check holds the copies equal. What a lane produced is recorded from the return value (`expertLane`) by `experts.js record`, never from what the model said it did. Adding an expert is an agent file and its references; the recipe is the "adding an expert" document in the source repository's docs folder (not shipped with the plugin).
- **Skills reach an expert as text in its prompt, chosen in code.** Telling a model to open the skill whose cue matched did not get it opened (two runs of two). `experts.js prepare` (review), `experts.js brief --plan` (build) and `experts.js skills --stage tests --plan` (tests) select by the selectors in the stage reference and pass the text in `args`; the script pastes it and returns `skillsLoaded`. At plan the draft exists only inside the script, so the expert-selection call also answers which skills it needs, from `experts.js skills --stage plan`; code limits the answer to that list.

## Common operations

- **Run a phase locally**, before it is installed as a plugin: invoke the Workflow tool with `scriptPath` pointing at `phases/<name>.js`, and pass `agentNamespace: ""` in `args` so the bare names reach the `.claude/agents/` copies.
- **Add an agent type**: write `agents/uw-<role>.md`, copy it to `.claude/agents/` for local runs, and expect a delay before it resolves — a missing type fails loudly with the available list, which is the good failure mode.
- **Reconcile the local mirror**: `diff -r agents/ .claude/agents/`. The `.claude/` copy is gitignored, so CI cannot see it, and it has already drifted once — the local copy lagged the shipped one, so a behaviour recorded as validated had never actually been exercised.

## Runtime constraints

No filesystem or shell access from the script; no `import()`; `Date.now()`, `Math.random()`, and argless `new Date()` throw, because they would break resume. Up to 16 concurrent agents, 1000 per run. Subagents run in `acceptEdits` and inherit the session tool allowlist regardless of the session's permission mode.

## Gotchas (topic-specific)

- **The Workflow tool will not load a script from the plugin's install folder.** It takes a `scriptPath` only from a folder the session can read, so `${CLAUDE_PLUGIN_ROOT}/phases/<x>.js` is refused on every install, and a model that passes `args` retypes 30-300 KB of skill text. Every session worked around it by copying the script. The commands now run `experts.js script --phase <x>`, which writes `<x>.js` into the plan's folder under `.ultimate-workflow/run/` with the arguments built in from files, and call the tool with that path and no `args`; `mirrors.test.js` refuses a command that points the tool at the plugin folder. (Discovered 2026-10-29)
- **Never put the phase scripts in a folder named `workflows/`.** Claude Code registers a plugin's `workflows/` scripts as named workflows under the command names, so `/ultimate-workflow:plan` ran `plan.js` directly: the user's text arrived as a string and the command's expert setup (`experts.js list`, `skills`) never ran. That is why they live in `phases/`; `mirrors.test.js` refuses a `workflows/` folder. (Discovered 2026-10-22)
- **A phase result reaches the session as a completion notice that is cut off when the result is large.** A real plan result was about 62 KB and about 38 KB of it never reached the model, which then summarised the plan it could see. The Workflow tool's output file always holds the whole result. So a command never presents from the notice: `experts.js present` writes the document from the output file (decoded, whole, or an error), `experts.js record --result` reads the experts' lane from it, and review and harvest read the file to the end. Do not rely on a result staying small, and do not return the same text twice in a result (`expertInput` repeated the whole Expert input section). (Discovered 2026-11-06)
- **An installed plugin's agents are `ultimate-workflow:<name>`, never the bare name.** Every `agentType` goes through `agentName()`; a bare one is "agent type not found" on every user's machine while every local run and test passes, because local runs use the `.claude/agents/` copies. Shipped broken in 4.0.0 for all five phases. The test harness now refuses a bare name. (Discovered 2026-10-22)
- **A `null` from `parallel()` means that branch failed, not that it found nothing.** Merging nulls into a result list turns total failure into an empty result, byte-identical to a correct empty answer. Every script must return an explicit failure when all branches are null, and warn on partial coverage. This was reproduced in new code written while explicitly designing against it.
- **A workflow agent will not take a git action on the script's say-so.** Claude Code (2.1.318) opens every workflow agent's prompt with "[Workflow harness -- computed task] ... carries no user authority", and in the S0 spike an agent refused `git commit` and `git reset --hard` quoting it. Anything that commits, branches or resets is one `experts.js` command (`card-commit`, `park`, `harvest-branch`) the agent runs, and the gates' checks run inside it in code. The same frame broke every prompt pattern anchored at `^` in `usage.js`; read the agent type from the `.meta.json` beside the transcript instead. (Discovered 2026-11-07)
- **A workflow agent does not see exit codes.** The Bash tool output it gets has none, so a command a script relies on prints one JSON line with a boolean `ok`, and the script parses that line from the agent's report. (Discovered 2026-11-07)
- **`claude -p` stops a background workflow 10 minutes after its last turn** unless `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0` is set. Interactive sessions are not affected. (Discovered 2026-11-07)
- **Resume replays in order.** Cached results stop at the first agent that did not finish, and every agent that *started* after it re-runs even if it completed. Prefer many small agents to few long ones.
- **Beware: an agent that ends without its answer, for example at its `maxTurns`, makes `agent()` throw, not return `null`.** Outside `parallel()` that error ends the whole script: it ended a real unattended run after 12 finished cards. In `phases/run.js` call agents through `ask()`, which turns only this error into `null`, and then handle the `null` (park the card, or ask one more time). In another phase, a bare `agent()` call still ends the script. (Discovered 2026-12-29)

## Measured cost

Measured before the expert lanes existed; each selected expert adds one agent per stage it joins, plus one selection call at plan.

Per run, against this repository:

| Phase | Agents | Subagent tokens | Wall clock |
|---|---|---|---|
| `/harvest` | 4 | 158k | ~5.5 min |
| `/review` | 5 | 460k | ~18.6 min |
| `/plan` | 6 | 481k | ~8.5 min |
| `/tests` | 6 | 215k | ~13 min |
| `/build` | 2 | 115k | ~7 min |

Roughly a million tokens for a feature before implementation starts. That is the number to weigh against the defects these phases actually find — `/review` found four real ones in code with 136 green tests. Treat them as once-per-feature commands, not casual ones.
