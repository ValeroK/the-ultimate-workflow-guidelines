## Texts the models read, and the docs

Paths without a prefix are under `.cursor-plugin/ultimate-workflow/`. Repo-root files are marked `(root)`.
Token figures are characters / 4. Working tree as of 2026-11-30, branch uw/fix/verify-passes-first.

### Files

| File | Lines | Blank lines | Chars | Purpose |
|---|---|---|---|---|
| skills/the-ultimate-workflow-guidelines/SKILL.md | 300 | 104 | 27,143 | Main skill: principles, hand loop, experts, commit check, memory protocol, tiers |
| skills/the-ultimate-workflow-guidelines/references/memory-protocol.md | 101 | 34 | 7,066 | Gotchas vs memory, header, index (copy of SKILL.md:208-279 plus the header part) |
| skills/.../references/plan-template.md, memory-template.md (x2, byte-identical) | 106 / 123 | - | 4,313 / 4,131 | Document shapes |
| skills/project-bootstrap-guidelines/SKILL.md (+7 references) | 125 | 39 | 11,572 | Bootstrap PRD, design, roadmap |
| 5 architecture skills SKILL.md (+3 references) | 60-94 | - | 4,879-9,232 | Design lenses, loaded by trigger |
| commands/feature.md | 82 | 28 | 9,130 | Tier choice, phase order, stops |
| phases/run.md | 124 | 51 | 43,930 | Main-session guide to the unattended run (largest text) |
| commands/plan.md | 83 | 31 | 16,243 | Plan phase driver |
| commands/tests.md | 74 | 26 | 14,165 | Tests phase driver |
| commands/build.md | 72 | 28 | 12,698 | Build phase driver |
| commands/review.md | 70 | 24 | 11,137 | Review phase driver |
| commands/experts.md | 29 | 10 | 4,032 | Pre-commit expert check (reads review.md too) |
| commands/harvest.md | 42 | 15 | 4,527 | Harvest driver |
| commands/value.md, expert-attribution.md, handoff.md | 37 / 32 / 37 | - | 3,932 / 2,349 / 2,948 | Reports, handoff |
| agents/uw-implementer.md | 42 | 17 | 3,138 | Writer persona; also used for every command runner |
| agents/uw-reviewer.md | 57 | 24 | 4,142 | Lens / refute persona; also used for diagnosis |
| agents/uw-critic.md | 49 | 20 | 3,267 | Test-plan attacker; also used to draft and merge |
| agents/uw-explorer.md | 41 | 16 | 2,761 | Slice reader; also used to synthesise the plan and select experts |
| agents/uw-harvester.md | 78 | 30 | 5,132 | Lesson router |
| agents/uw-expert-*.md (9) | 44-51 | ~10 | 4,857-6,353 | Expert persona, lane table, what to read |
| experts/protocol.md | 19 | 9 | 2,349 | Shared expert rules (pasted by code) |
| experts/<x>/references/{plan,tests,build,review}.md (sample) | - | - | 1,511-10,390 | Stage references (Read by the expert) |
| experts/<x>/skills.md (sample: quality) | 23 | - | 1,171 | Skill selectors, read by experts.js only |
| experts/skills/* (50) | - | - | 455,486 total, 8-14k each | Pasted into expert / implementer prompts by code |
| memory/holds.md | 105 | 19 | 12,765 | The user's rules 1-33 |
| memory/hooks-and-gates.md, workflows-authoring.md, mirrors.md, context-boundary.md, cursor-install.md | 56-77 | 13-22 | 2,921-16,049 | Plugin-dev topicals (not read in a user run) |
| memory.md | 23 | 4 | 3,098 | Plugin-dev memory index |
| rules/the-ultimate-workflow-guidelines.mdc | 89 | 30 | 8,798 | Cursor always-on rule (shipped) |
| rules/project-bootstrap-guidelines.mdc | 124 | 39 | 11,507 | Cursor mirror of bootstrap SKILL.md |
| rules/uw-*.mdc (6) | 25-26 | 7 | 1,192-1,661 | Cursor on-demand pointers to memory/ |
| .claude-plugin/plugin.json, .cursor-plugin/plugin.json | 22 / 22 | 0 | 1,213 each | Manifests, same description |
| architecture-evals/README.md, hard-probes.md (+42 cases) | 79 / 40 | 19 | 4,444 / 2,607 | Skill eval suite, not read in a run |
| docs/gates.md (root) | 191 | 70 | 22,380 | Commit check and run docs |
| README.md (root) | 264 | 95 | 23,193 | Product readme |
| HOW-TO-USE.md (root) | 149 | 44 | 8,554 | User guide |
| AGENTS.md (root) / CLAUDE.md (root) | 78 / 1 | 24 / 0 | 9,493 / 11 | Repo-dev always-on doc; `@AGENTS.md` stub |
| mirrors.test.js (root) | 1,084 | 110 (+170 comment lines) | 58,858 | Text-sync and invariant tests |

### Step map

The text each model role reads in a Full-tier run on Claude Code (Run 1 shape), in order.

- **Every session, always on** (host)
  - Reads: 7 skill descriptions and 14 agent descriptions in the host's tool lists. The 9 expert descriptions alone are 462-838 chars each, ~6.2k chars (~1.5k tokens) (agents/uw-expert-*.md:3). SessionStart brief, 657 chars (hooks/lib/gates.js `sessionBrief`).
  - Does: 1. lets the model pick a skill or agent.
  - Writes: nothing.
  - Rules: 32 (ask about a plan).
- **Main session: feature request** (user types `/ultimate-workflow:feature`)
  - Reads: SKILL.md when it triggers (27,143 chars, ~6.8k tokens); commands/feature.md (9,130, ~2.3k); then phases/run.md (43,930, ~11k); commands/plan.md (16,243, ~4.1k); commands/tests.md (14,165, ~3.5k). Total ~110k chars, ~27.5k tokens, re-sent on every later main turn. Light tier instead reads feature, plan, tests, build, experts and review.md: ~67k chars plus SKILL.md, ~23.5k tokens.
  - Does: 1. chooses the tier (feature.md:10-22); 2. follows plan.md; 3. follows tests.md; 4. run-place question, run-start, one Workflow call (run.md:29-59); 5. run-finish, shows the report (run.md:85-107); 6. feature.md:68-78 also asks for value.md at the end.
  - Writes: .ultimate-workflow/run/*.args.json, *.row.json (Write tool), *.result.json (one-liner), PLAN-<feature>.md through `present`.
  - Starts: node experts.js list/skills/script/present/record/ledger add/ledger catch/code-confirm/run-place/run-start/run-finish; Workflow calls plan, tests, run.
  - Rules: 1, 2, 4, 6, 7, 8 (stops it relays), 32.
- **Plan phase agents** (plan.js)
  - Explorer slices: agents/uw-explorer.md (2,761) + slice prompts. Slice "project-docs" reads CLAUDE.md, not AGENTS.md (phases/plan.js:173).
  - Synthesiser and plan repair: also uw-explorer persona ("Reads one slice", agents/uw-explorer.md:9) for a different job (phases/plan.js:262, 299).
  - Expert selection: uw-explorer persona (phases/plan.js:367).
  - Experts at plan: agents/uw-expert-<x>.md (4.9-6.4k) + pasted protocol (2,349) + Read of experts/<x>/references/plan.md (2.3-5.2k) + pasted plan skills. ~3.5-5k tokens of text each (lib/phase-shared.js:838-843).
  - Rules: 2, 3, 5.
- **Tests phase agents** (tests.js)
  - Drafter and merger: uw-critic persona, which says "You do not fix the plan" (agents/uw-critic.md:11), used to write the draft and the merge (phases/tests.js:177, 373).
  - 4 critics: uw-critic (3,267) + angle prompt.
  - Experts at tests (quality always): agent file + protocol + references/tests.md + skills. Quality: 4,921 + 2,349 + 3,791 + test-craft 8,462 = ~19.5k chars, ~4.9k tokens.
  - Rules: 4, 10.
- **Run: implementer** (run.js, lib/phase-shared.js:355, 569)
  - Reads: agents/uw-implementer.md (3,138), build briefs (developer 3,388, devops 2,469, quality 1,511) with their skills, the context pack list (measured ~42-48k tokens against a 15k budget in Run 1, report.md lines 27-30), loop prompts.
  - Rules: 10-14, 21, 24.
- **Run: command runner** (run.js:164 `runnerOpts`)
  - Reads: agents/uw-implementer.md again (writer persona, "tests first", "two attempts"), the AUTH line (run.js:155) and the commands. Carries the six tools of the implementer (Read, Write, Edit, Glob, Grep, Bash).
  - Does: runs one node command and copies its answer.
  - Cost: ~11k tokens each, about a third of a run (BRIEF).
- **Run: diagnoser and root-cause** (lib/phase-shared.js:682, run.js:671, 858)
  - Reads: agents/uw-reviewer.md (4,142), whose verifier rule is "Default to refuted when uncertain" (agents/uw-reviewer.md:55), for a job that must find a cause.
  - Rules: 11, 22.
- **Run: review** (lib/phase-shared.js:1052-1263)
  - Recheck selection: uw-explorer persona (lib/phase-shared.js:1052).
  - Core lenses: uw-reviewer + lens prompt (CORE_LENSES, lib/phase-shared.js:863).
  - Experts at review: agent file + protocol + references/review.md (5.9-10.4k, the largest reference) + skills.
  - Verify / refute: uw-reviewer.
  - Rules: 29, 30.
- **Run: harvest** (run.js:1247-1250)
  - Reads: agents/uw-harvester.md (5,132; says Gotchas are in CLAUDE.md, :22, :69) and a run prompt that says "AGENTS.md, or CLAUDE.md when there is no AGENTS.md" (run.js:1249).
  - Rules: 26, 32.
- **By hand: harvest phase** (harvest.js)
  - Reads: uw-harvester.md + four prompts. The inventory prompt reads "the Gotchas section of CLAUDE.md" (phases/harvest.js:103); the router writes "a Gotcha in CLAUDE.md" (phases/harvest.js:175).
  - Main session then Reads the whole output file with paging (commands/harvest.md:52).
- **By hand: experts check** (commands/experts.md)
  - Reads: experts.md (4,032) and then the whole review.md (11,137) to follow it with differences (commands/experts.md:12).
  - Does: verify --full --if-stale, prepare --delta, Workflow call, Reads the whole output file (commands/review.md:38), record, check.
  - Rules: 28, 29, 30, 31.
- **Plugin-dev only** (not read in a user run)
  - memory.md, memory/*.md, AGENTS.md (root) / CLAUDE.md (root), docs/*.md, README.md, HOW-TO-USE.md, architecture-evals/*. In Cursor, rules/the-ultimate-workflow-guidelines.mdc is always on in every user project (it is shipped), and rules/uw-*.mdc fire on globs `hooks/**`, `phases/**`, `commands/**` in user projects too (rules/uw-holds.mdc:3, rules/uw-hooks-and-gates.mdc:3).

### Redundant work at run time

1. **The main session carries run internals it never acts on.** phases/run.md:61-82 (15.6k chars, ~3.9k tokens) describe what the run does inside (fix loop, approval rules, commit leave-outs, card loop, decisions, notices). The main session only makes one call and ends its turn (run.md:59). run.md:44-54 (~7k chars) list what `run-start` does; only the `needs:` answers need an action. Once read, this text is re-sent on every later main turn. run.md:71 alone is one 4.2k-char line.
2. **Ledger bookkeeping is done by the model, by hand, in each phase.** Each of plan/tests/build/review/harvest.md ends with the same block: copy the output file, Write a row.json with numbers copied from the result, run `ledger add` (plan.md:69, tests.md:62, build.md:58, review.md:~64, harvest.md:61). Then one `ledger catch` Bash call per item (plan.md:73, tests.md:64, review.md:60). The wrapper already holds `agentCount` and `totalTokens` (run1c run.result.json keys), and `record` already reads the lane. Run1c ledger: 3 plan + 5 tests catches, so 8 catch calls + 6 ledger calls = 14 main-session turns of bookkeeping, each re-sending the main context.
3. **The review result is read twice.** `record` parses the output file in code (review.md:40), and the main session also Reads the whole file with paging (review.md:38; harvest.md:52). This happens at every experts check before a commit.
4. **Command runners carry the writer persona and six tools.** run.js:164 uses `uw-implementer` for agents that only run a command. They read 3,138 chars of irrelevant instructions and get Write/Edit/Glob/Grep/Read tool definitions they never use.
5. **Experts Read their stage reference with a tool call.** The protocol is pasted, the reference is not (lib/phase-shared.js:841-843), so each expert call spends one extra tool turn (~9-12 expert calls per Full run).
6. **The experts check reads review.md whole** to apply five differences (commands/experts.md:12-19): 11k chars into the main context before each commit by hand.
7. **value.md after a Full run.** feature.md:72 runs value.md at the end; run.md:101 says show the report and add only what needs a decision, and the report already has the tokens (run1c report.md:11).
8. **The same SKILL.md memory section and memory-protocol.md** are both loaded on the harvest step (SKILL.md:208-279 and references/memory-protocol.md:10-101).

### Duplicated logic across files

- **Gotchas file name: three answers in seven texts.** AGENTS.md: SKILL.md:177, 208, 259, 267; memory.md:5, 10; memory-template.md:66. CLAUDE.md: agents/uw-harvester.md:22, 69; references/memory-protocol.md:10, 12, 27, 81, 86, 89; phases/harvest.js:103, 175; phases/plan.js:173. Both: phases/run.js:1249, experts/autopilot.js:233. The bootstrap writes CLAUDE.md as the `@AGENTS.md` stub (skills/project-bootstrap-guidelines/SKILL.md:69, 113), so a Read of CLAUDE.md finds no Gotchas. **Fault:** the plan explorer and the by-hand harvester's duplicate check miss every Gotcha of a bootstrapped project.
- **Memory protocol, four copies:** SKILL.md:208-279; references/memory-protocol.md:10-101 (which says it was taken out of always-on text on purpose, :6-8); agents/uw-harvester.md:20-48; phases/harvest.js:175 and run.js:1249 in short.
- **Rule 11 (no round limit, root cause, 5 unreadable rounds):** memory/holds.md:53, lib/holds.js row 11, phases/run.md:71, commands/build.md:30, rules/the-ultimate-workflow-guidelines.mdc:49, docs/gates.md:116 (root), CHANGELOG.md:58 (root). Contradicted by agents/uw-implementer.md:34.
- **Rules 15-21 (decisions):** memory/holds.md:57-64, lib/holds.js rows 15-21, phases/run.md:67 and :79 (twice in one file).
- **Rule 7 / run-start stops:** memory/holds.md:44, phases/run.md:40-54, :118.
- **Rule 8 (re-confirmation):** memory/holds.md:45, lib/holds.js row 8, phases/run.md:15, SKILL.md:195, docs/gates.md:13 (root). Contradicted by commands/plan.md:52.
- **Rule 9 (old failures):** memory/holds.md:46, phases/run.md:53-54, commands/build.md:17-24, docs/gates.md:26 (root).
- **Rule 30 (what blocks):** memory/holds.md:85, lib/holds.js row 30, SKILL.md:196, commands/review.md:43-49, commands/experts.md:25, commands/feature.md:59, docs/gates.md:15 (root).
- **Big question definition:** memory/holds.md:27, commands/plan.md:55, commands/tests.md:51.
- **Tier table:** feature.md:14-18, SKILL.md:294-298, rules/the-ultimate-workflow-guidelines.mdc:59-61, AGENTS.md:27-29 (root), memory/holds.md:33, commands/plan.md:41.
- **"Which plan file":** build.md:10, tests.md:19, review.md:11, experts.md:17 (and code in experts.js).
- **Phase-driver boilerplate, five copies each:** "the tool will not load a script from the plugin's own folder" (plan.md:30, tests.md:33, build.md:38, review.md:24, harvest.md:41); "Call it once" (plan.md:32-35, tests.md:35-38, build.md:44-47, review.md:28-31, harvest.md:43-46); the ledger block (above); "If the Workflow tool is unavailable" (plan.md:75-83, tests.md:66-74, build.md:64-72, review.md, harvest.md:63-71).
- **"If the host refuses this command":** feature.md:58, plan.md:58, tests.md:54; mirrors.test.js:1078-1084 forces all three to keep it. tests.md:54 is the garbled copy.
- **HTML-entity decode text:** plan.md:49, tests.md:48.
- **Two harvest prompts:** phases/harvest.js:60-200 (~7k chars) and phases/run.js:1247-1250 (~1.7k chars) route lessons with different file names.
- **Bootstrap body mirror:** skills/project-bootstrap-guidelines/SKILL.md and rules/project-bootstrap-guidelines.mdc differ today only in link form (diff of bodies). memory/mirrors.md:28 says nothing checks it.
- **Manifests:** the same 600-char description in .claude-plugin/plugin.json:3 and .cursor-plugin/plugin.json:4; mirrors.test.js:239-252 checks only the version.

### Contradictions and stale text

| # | Where | What | Against |
|---|---|---|---|
| 1 | agents/uw-implementer.md:34 | "If two attempts have not moved it, stop" (and "a fourth thing", same line) | Rule 11, memory/holds.md:53 |
| 2 | agents/uw-implementer.md:36 | "otherwise leave it failing" | Rules 12, 13; the run prompt overrides it (lib/phase-shared.js:145) |
| 3 | SKILL.md:187 | Lists 6 experts | 9 ship (agents/uw-expert-*.md; plugin.json:3 says nine) |
| 4 | SKILL.md:187 | By hand, "read the skills its experts/<name>/skills.md lists" | experts/quality/skills.md:3 "no model reads this file"; rules/the-ultimate-workflow-guidelines.mdc:45 says the skills "an expert's reference lists" |
| 5 | memory/holds.md:76-77 | Rule 33 sits after a blank line, outside its table, in "End of a run" | It is about plan, start and hand; lib/holds.js:55 puts it before 32; mirrors.test.js:1070 checks rules 1-32 only |
| 6 | commands/tests.md:54 | Garbled: "...such as `/c/...`. (An automatic permission check can refuse...), do not look..." | Correct order in plan.md:58 |
| 7 | commands/plan.md:52 | "A card added after the confirmation makes a second confirmation necessary" | Rule 8; phases/run.md:21 "A card that changes later needs no new confirmation" (G3: describes a removed stop) |
| 8 | commands/plan.md:53 | "after the confirmation only a changed and re-confirmed plan changes" the situation | Rule 8 asks again only for goals, needs or run commands (probable stale stop; confirm with the code owner) |
| 9 | commands/build.md:40; phases/run.md:59 | "G3 (verify before finishing) waits for a running workflow, so ending the turn does not force a test run" | No turn-end hook since 5.0.0 (SKILL.md:191; memory/hooks-and-gates.md:24; hooks/hooks.json has no Stop event). Describes a removed stop (G3) |
| 10 | commands/plan.md:51 | "the gates let a diagram through before confirmation... writing one anywhere else waits until the plan is accepted" | No hook refuses an edit since 5.0.0 (SKILL.md:191). Describes a removed edit block (G3) |
| 11 | docs/gates.md:116 (root); CHANGELOG.md:57 (root) | "The run works in its own worktree beside the repository" | On Claude Code the default is `.claude/worktrees/uw-<feature>` or this folder (phases/run.md:31-36; memory/holds.md:103) |
| 12 | docs/gates.md:34 (root); SKILL.md:290; memory/hooks-and-gates.md:24 | "the hooks add nothing to a prompt" / "nothing before it speaks" | The 600k reminder on UserPromptSubmit (docs/gates.md:87; SKILL.md:103; hooks/hooks.json UserPromptSubmit; hooks/lib/context.js:18) |
| 13 | experts/developer/references/plan.md:31, data/references/plan.md:31, devops/references/plan.md:31 | "**questions** are the user's decisions" (examples: a refactor bundled with a fix, a maintenance window) | Rule 2 (only a big question goes to the user). The same idea is in REMOVED_STOPS (mirrors.test.js:1021) but experts/ is not scanned (mirrors.test.js:1044-1045) |
| 14 | SKILL.md:148, :152; rules/the-ultimate-workflow-guidelines.mdc:22, :26; AGENTS.md:21 (root) | Hand loop: "Stop and ask for confirmation" of the plan and the test plan, every tier | Rules 1 and 4; SKILL.md:97 says the steps are "the loop by hand", but no text says the hand-loop test stop is a host limit |
| 15 | rules/the-ultimate-workflow-guidelines.mdc:45 | "the caps and stops below are numbers you honour" | No round cap (rule 11; the same file, :49) |
| 16 | memory/mirrors.md:34 | Expert-lane helpers "are copied; a contract test holds the three copies equal" | Now one section in lib/phase-shared.js:43-60, pasted by `@shared` |
| 17 | rules/the-ultimate-workflow-guidelines.mdc:65-89 (shipped, `alwaysApply: true`) | "No `package.json`, no build step, no dependency"; "Verify with node --test .cursor-plugin/..."; this repo's Gotchas; plugin-dev memory table | Shipped to every Cursor user project, where these are wrong. mirrors.test.js:64-82 forces it to match AGENTS.md (root) |
| 18 | agents/uw-critic.md:11, uw-explorer.md:9, uw-reviewer.md:55 | Personas for one job | Used for drafting/merging (tests.js:177, 373), plan synthesis and expert selection (plan.js:262, 299, 367; phase-shared.js:1052), and diagnosis (phase-shared.js:682; run.js:671, 858) |
| 19 | feature.md:72 vs phases/run.md:101 | Run value.md at the end vs show the report only | Extra turns after a Full run |
| 20 | .claude-plugin/plugin.json:3, .cursor-plugin/plugin.json:4 | "lifecycle gates on by default" | One commit check since 5.0.0 (docs/gates.md:5) |
| 21 | AGENTS.md (root) "Where things live" | holds.md has two rows | Plain duplicate |

G3 scan gap: mirrors.test.js:1044-1045 scans commands, agents, skills, rules, memory, run.md, memory.md, README, HOW-TO-USE, AGENTS.md, docs/gates.md and docs/index.html. It does not scan experts/**/references, experts/protocol.md, other docs/*.md or the current CHANGELOG section. Its patterns (mirrors.test.js:1018-1033) miss items 7-12 above.

### Complexity hotspots

- phases/run.md:71: one paragraph, ~4.2k chars, about ten rules (10-14, 21, 22, 24).
- phases/run.md:65 (~2.1k), :79 (~2.0k), :75 (~2.0k), :118 (~1.9k), :36 (~1.5k): one paragraph each with many branches of `needs:`.
- commands/plan.md:58 (~1.9k): confirm, host refusal, shell form and proof in one step.
- commands/build.md:30 (~1.8k), commands/tests.md:52 (~1.5k, six `needs` branches), tests.md:54 (~1.5k).
- One rule lives in three forms: memory/holds.md (user text), lib/holds.js (user and agent words), and prose in run.md/docs. No test holds holds.md and lib/holds.js to the same numbers and levels (mirrors.test.js:1064-1076 checks only test titles and the Status line).
- The always-on text for Cursor serves two readers (user projects and this repo) because mirrors.test.js:64-96 ties it to AGENTS.md (root).

### Refactor candidates

| id | change | files | est. lines saved | est. tokens saved per run | risk | rule change? |
|---|---|---|---|---|---|---|
| T1 | Split phases/run.md: keep only what the main session does (steps, the one call, `needs:` to action table, section 4, resume). Move run.md:61-82 and the description part of :44-54 to a reader doc (for example docs/run.md) that report.md links | phases/run.md, new doc, mirrors.test.js:226-229, 295-298, 339-344, 1052 | ~22k chars out of the main context (~35 long lines) | ~5.5k tokens fresh once, plus ~5.5k cache-read on every later main turn (20-40 turns: ~110-220k cache reads) | med (tests assert run.md phrases) | no |
| T2 | `ledger add --phase X --output <wf file> --run-id <id>` reads agents, tokens and duration from the wrapper and the catches from the lane in code; the model passes only workarounds. Replace the five ledger blocks and the catch steps with one line | commands/plan,tests,build,review,harvest.md; experts/ledger.js | ~25 lines, ~6k chars | ~14 main turns in run1c (row Write + ledger add per phase, 8 catch calls); each re-sends the main context | low | no |
| T3 | `record --stage review` (and a harvest equivalent) prints the full list the main session must show; drop "Read all of it with paging" | commands/review.md:38, harvest.md:52, experts.js record | ~4 lines | 8-15k tokens per review result kept out of the main context; repeats at each experts check | low | no |
| T4 | New agent `uw-runner` (tools: Bash only, ~300-char prompt: run the commands, copy the answer, no edits) for `runnerOpts` | agents/uw-runner.md (new), phases/run.js:164; mirrors.test.js:255-276 (still passes: no Write/Edit) | +15 lines | ~0.8k tokens of persona plus 5 tool schemas (est. 2-3k) per runner; ~25 runners per run: est. 50-90k (6-11% of Run 1) | low-med (runner must still be allowed to run commit commands) | no |
| T5 | Persona per real job: a `uw-diagnoser` (finds a cause, no "default to refuted"), and a writer persona for the tests draft/merge and the plan synthesis/selection; or a one-line "your role in this call" override in the agent files | agents/*.md, phases/plan.js, tests.js, lib/phase-shared.js:682, 1052, run.js:671, 858 | ~0 | small; fewer wasted rounds from a refute-biased diagnosis (not measured) | med | no |
| T6 | Align uw-implementer with rules 11 and 13: "report what you tried; code decides if the loop goes on"; "repair a wrong test when your prompt allows, and give the reason" | agents/uw-implementer.md:34, :36 | ~0 | fewer early stops inside a round (not measured) | low | no (text follows the rules) |
| T7 | One Gotchas answer: code passes the resolved file (AGENTS.md, else CLAUDE.md, as autopilot.js:233 checks) into the explorer and harvester prompts; fix the agent and reference texts | phases/plan.js:173, harvest.js:103, 175, run.js:1249, agents/uw-harvester.md:22, 69, references/memory-protocol.md:10-89 | ~0 | fixes a real miss (no Gotchas found in bootstrapped projects) | low | no |
| T8 | Drop SKILL.md:208-279 (the copy of memory-protocol.md); keep a 3-line pointer that still says "memory index" (mirrors.test.js:236) | SKILL.md | ~70 lines, ~5.1k chars | ~1.3k tokens per main turn while the skill is loaded | low | no |
| T9 | G3 sweep: fix items 7-13 and 15 of the table; extend the scan to experts/**/references, experts/protocol.md, docs/*.md and the current CHANGELOG section; add patterns for "second confirmation", "G3 waits", "gates let ... through", "beside the repository" and "questions are the user's decisions" | commands/plan.md:51-53, build.md:40, run.md:59, docs/gates.md:34, 116, CHANGELOG.md:57, SKILL.md:290, memory/hooks-and-gates.md:24, rules mdc:45, experts/*/references/plan.md:31, mirrors.test.js:1018-1047 | ~5 lines | small | low | no (removes text of stops that rules 2 and 8 and 5.0.0 removed) |
| T10 | Split the Cursor always-on rule: a user-facing rule (principles, workflow, tiers, ask format) and keep the repo-only sections in AGENTS.md (root). Move the "same hard constraints" test to AGENTS.md only. Narrow or drop the `globs` of rules/uw-*.mdc so they do not fire in user projects | rules/the-ultimate-workflow-guidelines.mdc:65-89, rules/uw-*.mdc, mirrors.test.js:64-96 | ~25 lines from the shipped rule | ~0.8k tokens per Cursor turn; removes wrong orders ("no package.json") in user projects | med | no |
| T11 | Short `description` for the 9 experts (for the host's agent list); move the "Applies when / Not for" text to a new front-matter key that `experts.js list` reads for selection | agents/uw-expert-*.md:3, experts/experts.js:83, 90 | ~0 | ~1.3k tokens on every turn of every Claude Code session with the plugin (also non-workflow sessions) | low-med (eval tests may read description) | no |
| T12 | holds.md: put rule 33 in a table under the right heading; test that holds.md numbers equal lib/holds.js ROWS and their levels; extend mirrors.test.js:1070 to 33 | memory/holds.md:76-77, lib/holds.js:55, mirrors.test.js:1064-1071 | ~0 | 0 | low | no |
| T13 | Fix SKILL.md:187 (nine experts; one way to read skills by hand, the same in SKILL.md, the Cursor rule :45 and skills.md:3) | SKILL.md:187, rules mdc:45, experts/*/skills.md:3 | ~0 | 0 | low | no |
| T14 | One phase-driver text: the "host refuses", "call it once", "script folder" and "unavailable" blocks in one short shared section that each command names, or kept short; fix the garbled tests.md:54 | commands/*.md, mirrors.test.js:1078-1084 | ~30 lines, ~5k chars over 5 files (~2k chars in the Full main context) | ~0.5k tokens per main turn | low | no |
| T15 | Full tier: no value.md run after run.md; the report holds the cost | commands/feature.md:68-78 | ~2 lines | one command read (3.9k chars) and its node calls per run | low | no |
| T16 | Experts check: give experts.md its own short steps instead of "read review.md and follow it with differences" | commands/experts.md:12-19, review.md | +10 / -0 | ~2.8k tokens per experts check | low | no |
| T17 | Paste the expert's stage reference with the protocol (code already reads the folder) instead of a Read tool call | lib/phase-shared.js:838-843, experts/experts.js protocolText | ~0 | one tool turn per expert call (~9-12 per Full run) | low | no |
| T18 | Mirror checks that cost nothing at run time: normalized body diff of bootstrap SKILL.md vs its .mdc; one manifest description; fix memory/mirrors.md:34 | mirrors.test.js, memory/mirrors.md, plugin.json x2 | ~0 | 0 | low | no |
| T19 | Hand loop: say in SKILL.md and the Cursor rule that the test-plan stop by hand is a host limit (no code confirm there), or drop it for light work | SKILL.md:148, 152; rules mdc:22, 26; AGENTS.md:21 | ~0 | 0 | low | needs the user's decision: touches rules 1 and 4 by hand |

### Looks redundant but is needed

- The per-command "If the host refuses this command" text: the confirmation is the user's (rules 1, 4), and the real Run 1 host refused it; mirrors.test.js:1078 guards it. Shorten, do not drop.
- "Never present from the completion notice" (plan.md:47, tests.md:44, run.md:91): a real result lost ~38 KB in the notice (plan.md:47). Code-written views (T3) can replace the paging, not the rule.
- Rule words in lib/holds.js and in holds.md: holds.md is the user's decision text; holds.js is the code's words for the report and agents (G1). Keep both; test that they agree (T12).
- uw-harvester.md thresholds (:34-48): the harvester has no other way to get them in its context. Keep; drop only the SKILL.md copy (T8).
- Two memory-template.md copies: the release zips each skill alone (mirrors.test.js:100-108).
- The `readonly: true` and `tools:` pair on every read-only agent: each host reads one (agents/uw-reviewer.md:14).
- Light-tier `tests.md` critics and quality expert still run: feature.md:38 ("on real cards this stage caught most of the defects").
- run.md:113 "a resume is of the run in this folder": a real session ran in another project (2026-11-19).
- run.md:8 permissions evidence rule and run.md:17 "do not review the plan first": guarded by mirrors.test.js:339-344 after a real stall.
- The run-folder known limit in holds.md:103: it is the only text that says the default place correctly; docs/gates.md:116 should point to it.
