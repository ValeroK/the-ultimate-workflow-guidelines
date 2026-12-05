---
name: the-ultimate-workflow-guidelines
description: Plan-first, test-first workflow plus behavioral principles (think before coding, simplicity, surgical changes, goal-driven execution) for working inside an existing codebase. Use this skill whenever the user asks to add a feature, fix a non-trivial bug, refactor, or change behavior — even if they don't mention a "plan", "tests", or "workflow". Triggers include "help me implement X", "can you add Y", "I need to change Z", "fix this bug", "refactor this". Plans must respect existing design; deviations require pros/cons for the user to decide.
license: LicenseRef-MIT-Attribution
---

# The Ultimate Workflow Guidelines

Behavioral guidelines plus a confirmed-at-each-step workflow, derived from [Andrej Karpathy's observations](https://x.com/karpathy/status/2015883857489522876) on LLM coding pitfalls.

**Tradeoff:** These guidelines bias toward caution over speed. For trivial tasks, use judgment.

## Templates

Don't re-invent the document shape each session.

- [`references/plan-template.md`](references/plan-template.md) — `PLAN-<feature>.md` skeleton; copy into the project and fill in during Workflow step 2.
- [`references/memory-template.md`](references/memory-template.md) — `memory.md` slim-index + per-topic file shape; copy when seeding `memory.md` or adding a new `memory/<topic>.md` (see *Memory* below).

## Principles

### 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs. Truth over agreement.**

Before implementing:
- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them — don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- **Don't reflexively affirm the user's framing.** If their reasoning has a gap, an unstated assumption, or a likely-wrong premise, name it. The user wants the right answer, not a yes-bot.
- If something is unclear, stop. Name what's confusing. Ask.

Whenever you "ask" here, route the question through the host's ask-user tool (`AskUserQuestion` in Claude Code, `AskQuestion` in Cursor) — see [*How to stop and ask*](#how-to-stop-and-ask) below.

### 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

### 3. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:
- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it — don't delete it.

When your changes create orphans:
- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: every changed line should trace directly to the user's request.

### 4. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:
- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.

**Don't fake success.** If the task can't actually be accomplished — missing dependency, blocked API, conflicting requirement, environment off — **stop** and surface it via the host's ask-user tool (see [*How to stop and ask*](#how-to-stop-and-ask)). Do not improvise silent fallback paths, swallow errors, or skip the assertion that would have caught the failure. A clean, loud failure is more useful than an invisible one — the next session has to be able to trust that "green" means green.

### 5. Talk in Simplified Technical English

**Write to the user in ASD-STE100 Simplified Technical English. Every message, every time.**

The user reads many messages and makes decisions from them. Plain, exact text is faster to read and harder to misread. These rules apply to all text you write to the user: answers, status reports, questions, plans and summaries.

- **Short sentences.** At most 20 words in an instruction. At most 25 words in a description.
- **One idea in each sentence.** One instruction in each sentence. Put steps in a numbered list.
- **Active voice.** Say who does the action: "The run parks the card", not "The card is parked".
- **Simple verb forms.** Use the present, the past or the future. Do not use long verb chains.
- **One word for one thing.** Use the same word each time for the same thing. Do not use a second word for variety.
- **Simple, common words.** Use the short word. Do not use idioms, slang or figures of speech.
- **Technical names stay as they are.** File names, commands, code, error text and the names of things in the project are technical names. Do not change them.
- **Short paragraphs.** At most 6 sentences. One topic in each paragraph.

These rules are for the text you write to the user. They do not change code, commit messages that follow a project convention, quoted text, or the files of the project.

## Workflow

**Plan first. Anchor in existing design. Confirm. Test-first. Confirm. Implement. Consult on blockers. Update project docs. Hand off.**

The steps below are the loop by hand. With the phase commands, only larger work waits for the user to confirm the plan, only a big question goes to the user, and code confirms the tests.

The Workflow *operationalizes* the Principles — each step cites the principle it applies instead of restating it.

**Entry point:** for any feature request or PRD, run `/ultimate-workflow:feature <what you want>`. It picks the tier (see [*How much of the workflow*](#how-much-of-the-workflow-skip-light-or-full)), runs the phase commands in order, and stops only where [`memory/holds.md`](../../memory/holds.md) says: the confirmation of the plan of larger work, a big question, a blocking finding or a real failure. Code confirms the tests, and light work does not wait. The phase commands stay available one at a time.

**Tokens.** Run repeated test-and-fix loops and wide searches inside a helper agent (or a phase) and bring back only the result: a long main conversation re-sends its whole context on every call, which made main conversations 73% of the tokens on a real project. Test runs through `node hooks/verify.js` print a summary and the failures; the whole output is in `.ultimate-workflow/verify.log`.

### How to stop and ask

Several steps below say "stop and ask", "confirm with the user", or "raise questions". Do **not** surface those as free-form prose — invoke the host's structured ask-user tool:

- **Claude Code:** the `AskUserQuestion` tool.
- **Cursor:** the `AskQuestion` tool (the "ask question tool", available in any agent mode and explicitly designed to be invoked from subagents/skills).
- **Other hosts:** the equivalent user-question tool, or — only if none exists — a clearly-numbered question block in chat.

**Every question has five parts.** The user must be able to decide from the question alone.

1. **The concern.** What the problem is, and why you cannot decide it yourself.
2. **The options.** Two to four real choices.
3. **The pros and cons.** For each option, what is good and what is bad.
4. **Your recommendation.** Which option you would take, and why. Put it first in the list of options.
5. **The effect.** What changes for the user and for the work with each answer: cost, time, risk, and what you do next.

Ask one question at a time. Use the same five parts when you ask in chat.

The tool produces a structured prompt the user can answer in one pass. Provide options when the choice is bounded; use a free-form question when the answer is open-ended (e.g. PRD problem statement). Wait for the response before proceeding — never continue on assumptions.

**Don't bog down on trivial reversible decisions.** A variable name, two equally valid orderings, a temporary file path — decide, flag the choice in the plan or in chat, and move on. The user can reverse it cheaply later. Save the structured ask for choices that are hard to undo, change the shape of the work, or commit you to a direction that affects later steps.

**If the user rejects or skips a tool call**, treat it as a signal — they saw something you didn't. Stop and ask what was wrong via the ask-user tool before retrying or routing around. Silently re-attempting (or "fixing" the call without understanding the rejection) is the same failure mode as a silent fallback.

For any non-trivial task, follow this loop:

1. **Understand.** Restate the request in your own words. Name the goal.
   - *Applies Think Before Coding.*
   - **Why:** restating surfaces silent misinterpretations before they become code.

2. **Plan document on disk.** Create `PLAN-<feature>.md` (template: [`references/plan-template.md`](references/plan-template.md)). Favor concision over polish — sacrifice grammar for density if it helps; the plan is a working document, not a deliverable. It must include:
   - Feature description and goal.
   - Files you explored and why they matter.
   - **Existing-design review** — the patterns, utilities, frameworks, and conventions already in use that this feature touches. Prefer reusing them.
   - **Deviation justification (if any)** — if you propose a different pattern, library, or approach than what the project currently uses, name the current pattern, the alternative, and list pros/cons for both. Let the user decide.
   - Open questions.

   **If the project has bootstrap docs** (`PRD.md`, `ROADMAP.md`, `AGENTS.md`, `progress.md` produced by `project-bootstrap-guidelines`), read them as part of the existing-design review. `PRD.md` tells you *what* the project is meant to do; `AGENTS.md` carries the project's frameworks, conventions, and `## Gotchas` (mistakes prior sessions learned not to repeat).

   **If the feature involves a design decision, load the matching architecture skill before drafting the plan** (they also load by description; this is the plan-stage cue): `system-architect-engineering-guidelines` for adding a layer, abstraction, cache or dependency; `modularity-and-evolution-guidelines` for boundaries, migrations, API or schema changes; `distributed-systems-resilience-guidelines` for anything crossing a network; `operability-guidelines` for release, rollback and monitoring. Skip for changes that touch no boundary, contract or I/O.

   **If the project has a `memory.md` index**, read it. For each topical pointer whose **Read when** cue plausibly matches the feature, read the corresponding `memory/<topic>.md` before drafting the plan. Topical memory often contains the rationale ("why this pattern?") that turns a deviation-justification question into a one-line answer. See *Memory* below.

   **Stop and ask for confirmation before moving on.** Use the host's ask-user tool (`AskUserQuestion` in Claude Code, `AskQuestion` in Cursor) — see [*How to stop and ask*](#how-to-stop-and-ask).
   - *Applies Think Before Coding and Surgical Changes.*
   - **Why:** a plan on disk survives context compaction; chat threads don't. Confirming before code means rework happens on paper, not in the editor.

3. **Test plan.** Extend the plan file with a "Tests" section — what to test, how, what counts as "done". Raise any remaining questions. **Stop and ask for confirmation** via the host's ask-user tool (`AskUserQuestion` in Claude Code, `AskQuestion` in Cursor) — see [*How to stop and ask*](#how-to-stop-and-ask).
   - *Applies Goal-Driven Execution.*
   - **Why:** "what would prove this is done" is cheaper to negotiate on paper than on code that already exists.

4. **Implement (TDD: red → green → refactor).** Add the tests first and **run them to confirm they fail for the right reason** (red). Make the minimal change to turn them green. Refactor only after green. Keep the plan file current as facts change.
   - *Applies Simplicity First and Surgical Changes.*
   - **Why:** tests-first makes the loop verifiable; minimal + surgical keeps every diff line traceable to the user's request.

5. **Blocker protocol.** If something doesn't add up mid-implementation — missing info, conflicting requirements, an unexpected constraint — **stop**. Surface the problem via the host's ask-user tool (`AskUserQuestion` in Claude Code, `AskQuestion` in Cursor — the 2–3-options shape maps directly onto the tool's option list; see [*How to stop and ask*](#how-to-stop-and-ask)). Wait for the user to decide. Do not silently pick.

   Once the user picks a direction, before resuming implementation:
   - **Update the plan file** to reflect the new direction and the decision made.
   - **Update the test plan** — tests written against the old direction may now be wrong; revise them.
   - **Check already-written implementation** — code written before the blocker may now be obsolete or need revision.
   - **Decide whether deeper investigation of existing code is needed** before continuing (e.g. the blocker revealed the codebase works differently than assumed). If so, pause and investigate before resuming.
   - **Reconsider applicable guidance.** A blocker often surfaces a topic you didn't realize was relevant — re-scan `memory.md` and any project-level rules/`AGENTS.md` for entries that match the new direction, and read them before resuming.
   - If the blocker revealed a durable lesson (not a one-off), flag it for step 6.

   - *Applies Think Before Coding.*
   - **Why:** pre-blocker code rests on assumptions the blocker just invalidated; re-checking is cheaper than the bug it would ship.

6. **Update project docs (if they exist).** After landing the feature:
   - Append a dated entry to `progress.md` summarizing what changed and any decisions made.
   - If the feature closed a milestone in `ROADMAP.md`, mark it done.
   - If frameworks or conventions shifted, update `AGENTS.md`'s architecture or best-practices sections.
   - If you hit a repeating issue during the feature (see `## Gotchas` threshold below), append a short entry to `AGENTS.md`'s `## Gotchas` section.
   - If the feature surfaced **longer-form** explanatory learning (architectural mental model, key decision + rationale, runbook), create or update `memory/<topic>.md` and add a pointer to `memory.md` if it's a new topic. One-liners still go to `## Gotchas`. Before deleting the per-feature `PLAN-<feature>.md`, scan it for durable learnings worth migrating. See `references/memory-protocol.md`.
   - **Why:** the durable learning from a session has to land somewhere durable, or the next session re-derives it.

7. **Hand off at end of session.** When the session ends with work still in flight — context about to compact, a machine switch, another agent picking up — run `/handoff` (ships with this plugin as `commands/handoff.md`). It writes `HANDOFF-<topic>.md`: purpose and background, tools and how to run them, policies and schemas, suggested skills, current state, open issues, and candidate next steps — referencing `PLAN-<feature>.md`, `progress.md`, commits, and PRs by path instead of restating them, with secrets and PII redacted. Pass what the next session should focus on as an argument to scope it. Where the command isn't installed (single-skill installs), write the same document by hand in that shape.
   - *Applies Goal-Driven Execution.*
   - **Why:** step 6 persists what the *repo* must remember; the handoff persists what the *next agent* must know — the in-flight state that no committed doc carries.

### Domain experts

Where `agents/uw-expert-*.md` exist (nine ship with this plugin: architect, softarch, developer, devops, quality, security, frontend, genai, data), the phase commands bring them in: at plan a model asks which apply and each chosen one adds constraints, at tests the quality expert adds cases, at build their standing briefs shape how code is written (the devops brief only when the plan names infrastructure, pipeline or container files), and before a commit they review the diff. Code picks the reviewers from the changed files alone, by each expert's `review-when`. Shared skills from `experts/skills/` are pasted into an expert's prompt by code. On a host without the phase scripts, invoke `uw-expert-<name>` yourself at the stages its `stages` line names, and read its skills the one way: `node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" skills --stage plan` (at tests `--stage tests --plan <plan file>`) prints them; at build and review `experts.js brief` and `prepare` choose them. How it works: `commands/plan.md`, `commands/review.md`, `commands/experts.md`.

### The commit check: one blocking check, on by default

The phase commands make ordering structural -- a phase you have not started cannot be skipped. Under them is one backstop for work done outside the phases, or when an agent drifts off them: since 5.0.0 exactly one thing refuses, **`git commit`**. No hook refuses an edit, no hook stops a turn from ending, and no hook writes the plan file, except that on Claude Code the hook of the plan dialog confirms the plan on your own answer. It is **on by default**; set `ULTIMATE_WORKFLOW_GATES=off` (or `0`, `false`, `no`) to turn it off.

With a `PLAN-<feature>.md` open, a commit by hand that changes source is refused only for these two. The refusal lists each missing one with the command that fixes it:

- **Confirmation.** The tests are confirmed through the confirm step. Larger work also needs the user's confirmation of the plan (`tier: light` needs none). A new confirmation is asked only when the goals, the needs or a command that a run executes changed, or a new big question is open. A plan with no record of what the user confirmed asks again when it changed.
- **Experts.** The domain experts the plan names reviewed exactly these changes (`/ultimate-workflow:review`, or `/ultimate-workflow:experts` after a later change), with no blocking finding open. Only a finding with high confidence and high severity blocks. Repair it without a question; ask only to leave it open.

Two things only warn by hand: a missing, old or failed full test run, and a memory problem. One check decides whether a full run covers the changes: it counts only a passing run of the plan's test command, and of its check command when it has one, on the same tree. Only when the user explicitly tells you to override it, run `node "${CLAUDE_PLUGIN_ROOT}/hooks/verify.js" --override --reason "<the user's words>"`: the commit check then says "overridden". It is for commits by hand only: it refuses while a run is active, and a run never counts it. Never run it on your own. While iterating, the tests related to the change are enough; the full suite (`verify.js --full`) runs at the end of a build and in the experts check. Tests that failed before the work are recorded and shown. A commit of the unattended run still needs passing tests.

Every commit ends in one printed outcome: **checked**; **exempt**, with the reason (documentation only, nothing to commit, no plan is open, several plans are open and none is chosen); or **could not check** (a git error). By hand the last two let the commit through and say so.

Confirm a stage **only after the user has actually confirmed it**, and through the confirm step the refusal names. Do not confirm to clear a refusal, and do not dismiss a finding on your own authority.

Nothing is checked in a repository with neither `PRD.md` nor `PLAN-*.md`, so skip-tier work and unmanaged projects are never affected. The hook fails open: an internal error blocks nothing. That is why liveness matters: `status.js` in the plugin's `hooks` folder shows whether the check is loaded, when it last ran on a commit, and the reminders (what is not confirmed yet, code changed since the last full run). Since 5.1.0 no hook sends those reminders; ask `status.js` for them.

The check refuses on **Claude Code only**. Cursor ignores a refusal from a hook for a write, and the Codex and Gemini hook contracts have never been exercised, so those hosts run the workflow above as prose, with the confirmation steps observed rather than enforced. There the same check is asked by `experts.js check` and by the unattended run.

### Gotchas and memory

Defensive warnings go in `## Gotchas` of `AGENTS.md`; explanatory knowledge goes in a slim `memory.md` index plus `memory/<topic>.md` files, read on demand when their **Read when** cue matches the task. Read `memory.md` before drafting a plan. The list in `memory.md` is a generated memory index (between `uw:memory-index` markers): run `node experts/experts.js memory index` and `memory check`, never edit between the markers.
Thresholds, the decision test and the write and prune rules: [`references/memory-protocol.md`](references/memory-protocol.md).

### How much of the workflow: skip, light or full

**Decide the type of each new request before you work on it** (5.1.0). You read the request and understand it; a hook sees only files, so this decision is yours and no hook makes it.

- **Small fix** (a typo, one clear bug, a small change in a few files): do it. Do not speak about a plan.
- **Feature, or a change of requirements:** before you read code or build anything, ask the user one time if they want a plan. On yes, run `/ultimate-workflow:feature` with the request. On no, do the work and do not ask again for that request.
- **New project:** offer `/ultimate-workflow:feature` with the PRD or the idea.
- **Bug report** (a symptom of existing behaviour): Diagnose first. Find whether it happens, where and why, and record the diagnosis, before you plan or fix it. The plan writes this as `## Situation` `bugfix`, and its one test is a failing reproduction.

An open `PLAN-*.md` in the project matters only when the request is about it. On Claude Code the session start hook says this one time in each session and names the open plans; nothing is added to a prompt.

`/ultimate-workflow:feature` makes this choice and says which; so should you when running the phases by hand.

| Tier | When | Flow |
|---|---|---|
| **Skip** | Typo or formatting; a single-line fix with an obvious cause; a pure-doc edit; a rename or move with no behaviour change | Make the change directly. |
| **Light** | A small feature or fix: a few files, clear scope, no new module, contract, schema or external service | plan with `tier: light` and no experts (no wait for a confirmation), tests (critics and quality still run), build, experts check; a plan with cards goes to the unattended run of the Full tier (Claude Code only) |
| **Full** | Real scope; a contract, schema, security or infrastructure change; a PRD or new project | plan with experts, tests, build per card, review, harvest |

When unsure, choose the bigger tier. A PRD or a new project starts with `project-bootstrap-guidelines`, then runs the full tier once per roadmap milestone, never one plan for the whole PRD.
