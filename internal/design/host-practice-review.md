# The plugin against Claude Code's own practice (2026-12-03)

Sources: a full inventory of plugin 5.7.2 (about 33.6k lines, tests included) and the Claude Code docs (code.claude.com: best-practices, sub-agents, workflows, hooks, permission-modes, worktrees, memory, skills, plugins, costs, code-review-local) plus Anthropic's "Effective harnesses for long-running agents". Verdicts: **Keep** (matches, or adds value the host lacks), **Simplify** (right idea, own machinery larger than needed), **Replace** (the host does it; use the host).

## Summary

The core idea matches Anthropic's guidance well:
- plan before code;
- give the agent a pass/fail check;
- a fresh reviewer that did not write the code;
- subagents for verbose work;
- cheap models for simple jobs;
- one feature at a time with a commit each;
- a human approves the merge.

Most of the weight is in places where the plugin built its own version of something the host now has: memory, usage reporting, skill loading, agent model routing, and worktree creation. The biggest cuts with the least risk are rows 3, 4, 13, 15, 16 and 17 below.

## Point by point

| # | Plugin mechanism | Claude Code practice | Verdict |
|---|---|---|---|
| 1 | **Tiers** skip / light / full, chosen by the model from a table | Best practices: plan for non-trivial work, skip planning for small changes. No tiers. | **Keep.** It is the same rule, made explicit. |
| 2 | **Plan phase**: Haiku readers, a synthesis agent, a structure check, expert input | Plan mode plus explore subagents. A spec file, then a fresh session to build. | **Keep.** It is a richer form of the same thing. The readers on Haiku match the guidance to use cheap models for search. |
| 3 | **Plan confirmation**: the ExitPlanMode dialog, then a hook writes `plan_confirmed` and a hash | The ExitPlanMode approval dialog is the approval. The plan file format is undocumented. | **Keep the dialog, simplify the rest.** Using the dialog is right. Its hook depends on the undocumented answer text ("User has approved your plan"), which is a fragility to watch. |
| 4 | **Confirmation hashes** (`confirmed_hash`, `confirmed_settings`, per-part hashes, re-confirm rules), about 500 lines | Nothing comparable. The host approves once. | **Simplify.** Keep what protects the user: setup and run commands run only as confirmed, and goals stay the user's. Drop the per-part and per-card hashes that only produce notices. This is the main source of today's re-confirm stops. |
| 5 | **TDD**: tests written and proven red first | No official TDD page. The guidance is "give Claude a check", for example a failing reproduction test first. | **Keep.** It is the strongest form of the verification principle, with a cost (see 6). |
| 6 | **Tests phase**: a draft, the quality expert, 4 critics, a merge, `tests-check`, `code-confirm` | Not in the docs. Anthropic warns that a reviewer asked to find problems always finds something. | **Keep, watch the cost.** About 330k tokens per stage. On record, the critics and quality caught real gaps, but they also raised false questions (the paths one in Run 4). |
| 7 | **Subagent definitions** (15 agents) with tool allowlists | Same, in `agents/`, with frontmatter `tools`, `model`, `maxTurns` and `isolation`. | **Simplify.** Put `model:` (haiku for uw-runner and uw-explorer, sonnet for uw-implementer) and `maxTurns` in the frontmatter, where the host reads them. Today all routing sits in code. The custom keys `applies`, `stages` and `review-when` are fine: unknown keys are ignored. |
| 8 | **Context packs**: a list of files with reasons, nothing pasted | Brief a subagent with paths and the goal; it reads what it needs. | **Keep** (it matches since the budget was removed). |
| 9 | **The unattended run**: one Workflow script, cards, park, resume, final review, full suite | Workflows are the host's tool for long fan-out. The harness post: one feature at a time, a progress file, a commit each, an end-to-end check, a human merges. | **Keep.** It is the plugin's main value and follows the harness post closely: a card is a feature, the journal is the progress file, there is a commit per card, and you merge. Two host limits to respect: a run takes no user input mid-run, and the default cap is 16 concurrent agents. |
| 10 | **Script assembly** (`@shared` pasting, `stageScript` copies, reading the full output file) | Workflow scripts are self-contained; saved scripts live in `.claude/workflows/`. | **Keep for now.** This is a workaround for real tool limits (no imports, cut-off notices). Recheck when the tool gains imports. |
| 11 | **uw-runner** agents on Haiku only to run CLI commands and copy back JSON | Scripts call agents only; there is no direct shell step. | **Keep.** It is the cheapest way to run a command inside the tool. |
| 12 | **run-worktree** makes the worktree itself, then EnterWorktree(path) | `claude --worktree`, EnterWorktree, `isolation: worktree`, `.worktreeinclude` for ignored files. | **Simplify.** For one repository, EnterWorktree can make it, and `.worktreeinclude` replaces most of `notCarried` and the `setup:` copying. Keep the plugin's own code only for the multi-repo mirror. |
| 13 | **Commit gate** on PreToolUse(Bash) git commit: G6 experts and G7 full tests | Hooks are the right place for "must always happen" rules; keep the enforced set small. The `if` filter is best-effort; use permission rules for hard limits. | **Keep, keep it small.** The gate is the right tool. 34 holds rows plus fingerprints is more than "small". The by-hand checks are already warnings; consider leaving only G6 and G7 as stops. |
| 14 | **verify.js** (1148 lines): related and full runs, baselines, fingerprints, known failures | "Give Claude a check to run"; a Stop hook can send it back to work. | **Keep.** The host has no equivalent for "a passing full run covers this exact tree". |
| 15 | **Review phase**: 4 lenses, experts, a refute pass, record and blocking rule | `/code-review` (effort levels, `--fix`, `--max-findings`) with a fresh reviewer; low effort reports only high-confidence findings. | **Simplify.** Keep the experts and the refute pass: the refute pass is Anthropic's false-positive advice in code. Consider `/code-review` as the general lens when no plan is open. The value review found the 4 lenses add little beyond correctness. |
| 16 | **Expert skills** (about 50) chosen by selectors and pasted into prompts, with basis checks and attribution | Skills: descriptions are always loaded and bodies load on demand (progressive disclosure, under 500 lines). Agents can preload skills with the `skills:` frontmatter. | **Replace in part.** Each expert agent could list its skills in `skills:` frontmatter, or the skills could become real skills the agent loads on demand, so the host does the loading. Keep selectors only if the measured citations justify them (133 loads and 1 citation at review, per the value review). |
| 17 | **Project memory** (`memory.md` index plus topicals with `read_when`, 545 lines) | CLAUDE.md under 200 lines, `@imports`, path-scoped `.claude/rules/*.md` with `paths:`, and auto memory. | **Replace.** Path-scoped rules give `read_when.paths` natively. Keep only the topical matching into packs, or drop it. |
| 18 | **SessionStart brief** (request types, offer a plan) | SessionStart additionalContext is the host's way. CLAUDE.md is for always-on guidance. | **Keep, small.** It works in every project. Keep it short. |
| 19 | **Ledger, value, attribution** | Not in the host. | **Keep, decided 2026-12-01.** It is how the plugin measures itself. Add the missing fields (version, tier, tokens per lane, refuted findings). |
| 20 | **usage.js** (sums transcripts) | `/usage`: cost, tokens by model, cache, and a breakdown by skill, subagent and plugin. | **Replace for sessions.** Keep only what `/usage` cannot give: per-run totals for the report. |
| 21 | **audit.js** fault scan | Not in the host. | **Keep.** It is a test tool for the plugin. Scope it to one session; today it scans the whole transcript and gives noise. |
| 22 | **Harvest** to a branch, user decides | Auto memory writes notes itself; CLAUDE.md edits are the user's. | **Keep.** It is the safer option, on your decision to keep. |
| 23 | **Handoff** command and per-card handoff | `/compact` with a focus, `/clear`, session resume, auto-compaction. | **Simplify.** `/handoff` is still useful across machines. The per-card handoff is for hosts without the Workflow tool, so it matters only for Cursor. |
| 24 | **Cursor and Gemini adapters**, the rules .mdc | No host equivalent. | **Keep** (decided). It costs adapters and fallback text. |
| 25 | **Multi-repo** | One session per checkout; worktrees per repo. | **Keep** (decided). It explains most of the worktree and park complexity. |
| 26 | **Permissions**: the run needs auto mode or acceptEdits, inferred from evidence | Auto mode for long runs, with a classifier; deny rules still hold; `--max-budget-usd` and `--max-turns` for headless runs. | **Keep.** Consider documenting `--max-budget-usd` and `--max-turns` for headless runs. |
| 27 | **Model routing** in code (readers and runners on Haiku, implementer on Sonnet, diagnoser inherit) | Matches the guidance. The host also reads `model:` per agent and `CLAUDE_CODE_SUBAGENT_MODEL`. | **Keep the policy, move it** to agent frontmatter where possible (see 7). |
| 28 | **Plugin packaging**: a version in plugin.json, a local marketplace | Bump `version` on each release, or omit it to use the commit SHA. `claude plugin validate`, `claude plugin eval`. | **Keep.** Add `claude plugin validate --strict` to CI. `claude plugin eval` could replace part of the home-made evals/host checks. |

## Where we go beyond the host, on purpose

These are the plugin's real value, and the host has none of them:
- confirmed setup and run commands;
- code-checked test-first;
- a full-run fingerprint behind each commit;
- parks and resume through git branches;
- the measured value ledger.

## Suggested order

1. Rows 7 and 27: move model and maxTurns into agent frontmatter. Small and safe.
2. Row 17: memory onto path-scoped rules and CLAUDE.md. A large removal.
3. Row 16: expert skills through the agents' `skills:` frontmatter or on-demand skills. Decide using the citation numbers.
4. Row 4: shrink the confirmation hashes to the user-owned parts.
5. Rows 12 and 20: EnterWorktree and `.worktreeinclude` for one repository; `/usage` for sessions.
6. Rows 13 and 15: a smaller enforced set, and `/code-review` as the general lens.
