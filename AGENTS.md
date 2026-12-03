# AGENTS.md

This repo *is* the `ultimate-workflow` plugin: skills, phase commands, scoped agents, and gates (on by default since 4.1.0).

The **shippable plugin** lives at `.cursor-plugin/ultimate-workflow/` (so Cursor marketplace sparse-checkout actually materializes it — see `memory/cursor-install.md` there). This file is the always-on root doc for working **in this git repo**. `CLAUDE.md` is a one-line stub that imports it; Cursor reads this file natively. It is an **index, deliberately thin** — always-loaded text is paid for on every turn whether it is relevant or not, so only what has **no retrieval cue** belongs here. See `.cursor-plugin/ultimate-workflow/memory/context-boundary.md` before adding to it.

## Principles

- **Think before coding.** State assumptions. Ask when unclear. Name tradeoffs rather than picking silently. Truth over agreement — do not reflexively affirm a framing you can see a gap in.
- **Simplicity first.** The minimum that solves the problem. Nothing speculative.
- **Surgical changes.** Every changed line traces directly to the request.
- **Goal-driven execution.** Define what "done" looks like in verifiable terms, then loop until it is. **Never fake success** — no silent fallback, swallowed error, or skipped assertion to make something look finished. If it cannot be done, stop and say so through the host's ask-user tool.
- **Talk in Simplified Technical English (ASD-STE100).** Short sentences, active voice, one idea in each sentence, the same word for the same thing. When you ask the user a question, give five parts: the concern, the options, the pros and cons of each option, your recommendation, and the effect of each answer.

Full text, with the reasoning behind each: `.cursor-plugin/ultimate-workflow/skills/the-ultimate-workflow-guidelines/SKILL.md`.

## Workflow

Understand → **plan** (confirm) → **test plan** (confirm) → **implement** → blocker protocol → **harvest** → **hand off**.

Entry point: `/ultimate-workflow:feature <request>` runs the whole loop at the right tier. Phase commands: `/ultimate-workflow:plan`, `:tests`, `:build`, `:review`, `:harvest`; `:experts` is the pre-commit expert check. Each runs in a fresh context and stops; only `build` writes. `/handoff` writes a session handoff document and is user-triggered only.

A confirmation stop is real. Only larger work waits for the user to confirm the plan, only a big question goes to the user, and code confirms the tests. What else stops, warns or notes is in `.cursor-plugin/ultimate-workflow/memory/holds.md`. The plan lives on disk as `PLAN-<feature>.md`, which survives a trimmed conversation in a way chat history does not. Favour concision over polish in it.

## When to skip

Three tiers, chosen by `/ultimate-workflow:feature` (or by you when running phases by hand):

- **Skip** -- typos and formatting, single-line fixes with an obvious cause, pure-doc edits, trivial renames with no behavioural change. Just make the change.
- **Light** -- a small, clear change of a few files with no new module, contract, schema or external service: plan without experts, tests, build, experts check; with a `## Cards` section, on Claude Code only, the unattended run of the Full tier instead.
- **Full** -- everything else, and any PRD or new project: plan with experts, tests, build per card, review, experts check, harvest. A PRD runs the bootstrap first, then the full tier once per roadmap milestone.

When in doubt, take the bigger tier.

Equally, do not bog down on a trivial reversible decision: decide, flag it, move on.

## Where things live

| Read when | File |
|---|---|
| Adding, changing or removing a check that stops, warns or notes: gates, the unattended run, a phase or a command | `.cursor-plugin/ultimate-workflow/memory/holds.md` |
| Deciding what belongs in always-on context; editing this file, `memory.md`, `SKILL.md`, or `rules/*.mdc` | `.cursor-plugin/ultimate-workflow/memory/context-boundary.md` |
| Adding or changing a stop, a warning, a note or a question; a card is held or parked | `.cursor-plugin/ultimate-workflow/memory/holds.md` |
| Touching `hooks/**`, adapters, the commit check, `status.js`; a gate is not firing; adding a host | `.cursor-plugin/ultimate-workflow/memory/hooks-and-gates.md` |
| Touching `phases/*.js` or `agents/uw-*.md`; adding a phase; `parallel()` returned nothing | `.cursor-plugin/ultimate-workflow/memory/workflows-authoring.md` |
| Building a new expert or its skills end to end (scope, sources, research, compare, skills, verify, measure) | `docs/expert-playbook.md` |
| Adding a domain expert (an `agents/uw-expert-*` agent and one reference per stage), changing how experts are offered, consulted or gated, or deciding whether a domain deserves one | `docs/adding-an-expert.md` |
| Touching `experts/experts.js`, `experts/skills/**`, an expert's `skills.md` or a selector; which expert uses which skill | `docs/adding-an-expert.md` (Shared skills), `docs/expert-catalogue.md` |
| Judging or vetting an expert, ours or someone else's | `docs/what-a-good-expert-looks-like.md` |
| Expert eval runs and their results | `evals/experts/results/README.md` |
| Editing `SKILL.md`, `rules/*.mdc`, `references/`, or `agents/` | `.cursor-plugin/ultimate-workflow/memory/mirrors.md` |
| Marketplace sources, `/add-plugin`, release ZIP, empty Cursor install | `.cursor-plugin/ultimate-workflow/memory/cursor-install.md` |
| A feature has landed and its lessons need a home | `.cursor-plugin/ultimate-workflow/skills/the-ultimate-workflow-guidelines/references/memory-protocol.md` |
| Designing agent orchestration; arguing model versus harness | `research/new-sdlc-with-vibe-coding.md` |
| What the project is and why the architecture is what it is (the PRD predates the experts; for those see the catalogue) | `PRD-graph-orchestration.md`, `docs/expert-catalogue.md` |

Plugin `memory.md` is the full index inside the payload. Read it at the start of any non-trivial task and open whatever its cues match.

## Hard constraints

- **No `package.json`, no build step, no dependency.** The one-command, no-install path across five host apps and three operating systems is the criterion that decided this architecture — it is why the Python plus LangGraph plus MCP design in `PRD-graph-orchestration.md` section 7 was rejected. Tests use `node:test` and `node:assert` from the standard library for exactly this reason.
- **Simple, on the host's defaults (the user, 2026-12-01).** Use the host's own way first: plan mode and its dialog, hooks, worktrees. A new stop, question, file, command or fallback needs a fault seen in a real run and the user's yes. Prefer a change that removes more than it adds. A test checks behaviour against recorded host data (`evals/host/`) or a real run's files, not invented input or wording.
- **No emojis in code.** They break Windows terminals and corrupt pipelines. Prose and docs are fine.
- **Verify with `node --test ".cursor-plugin/ultimate-workflow/hooks/**/*.test.js" "evals/**/*.test.js" mirrors.test.js`.** Quoted, so Node expands the globs rather than the shell. `mirrors.test.js` sits at the repo root and neither glob reaches it, so the shorter form skips the mirror-drift check entirely and goes green locally while CI goes red.

## Gotchas

> Defensive one-liners only, and only those with no topical cue. Subsystem-specific warnings live in the `memory/` topicals above. Threshold and format: `.cursor-plugin/ultimate-workflow/skills/the-ultimate-workflow-guidelines/references/memory-protocol.md`.

- **Don't do backslash string surgery through `node -e` or a heredoc.** The pipeline collapses a doubled backslash before Node sees it, so a replacement meant to emit `C:\\Users` emits `C:\Users` — invalid inside a JSON string. This corrupted a test file, a BOM-stripping regex, a directory of recorded fixtures, and an eval assertion, each time silently until something downstream failed to parse. Use the Write or Edit tools, or write the script to a file first. (Discovered 2026-08-26, hit 5x)
- **Don't assert on `stderr` from `execFileSync`.** It returns stdout alone and forwards the child's stderr to the parent's, so `result.stderr` is `undefined` and every stderr assertion passes vacuously against a green suite. This voided all of them in `.cursor-plugin/ultimate-workflow/hooks/status.test.js`, including the one claiming to prove no stack trace escapes. Use `spawnSync`, which captures both. (Discovered 2026-08-28)
- **Don't run `node --test <dir>`.** Node resolves a directory argument as a module path and dies with `MODULE_NOT_FOUND`, not as a search root. Use the quoted glob above. (Discovered 2026-08-25)
- **Don't move the plugin payload back to the repo root.** Cursor marketplace sparse-checkout only keeps `/.cursor-plugin/` and `/.claude-plugin/`; a root-level `rules/`/`agents/` install looks present and is empty. (Discovered 2026-08-29)
- **Take screenshots with the Playwright MCP, never the browser MCP or a `browser-use` subagent.** The `cursor-ide-browser` namespace is advertised in the tool catalog but its calls are rejected mid-session, and `browser-use` is built on top of it, so delegating a capture burns a whole agent run and returns no images. (Local environment, not a plugin behaviour: keep it out of `rules/*.mdc`. Discovered 2026-09-01, hit 2x)
- **Playwright can only write under `$HOME`; an absolute `/tmp/` path is refused outright.** Allowed roots are `~/.playwright-mcp` and `~`, so `/tmp/shot.png` fails with "outside allowed roots" and a bare `shot.png` lands in `$HOME` *root* rather than in `.playwright-mcp`. Capture to a relative name, then `mv` it where you want it, or you will litter the home directory — this is how six stray PNGs got there. (Discovered 2026-09-01)

---

*These guidelines are working if: fewer unnecessary changes in diffs, fewer rewrites due to overcomplication, and clarifying questions arriving before implementation rather than after a mistake.*
