# Host recordings

Real payloads that Claude Code sent to hooks, and what it showed the model, while running the ultimate-workflow
plugin headless. Tests of the plugin's hooks should be built on these files, not on assumptions about the host.

## How they were recorded

- Date: 2026-12-01. Claude Code CLI **2.1.323** (`claude --version`), model `sonnet` (claude-sonnet-5-5) for every run.
- Plugin: `.cursor-plugin/ultimate-workflow` at bfd4d3d (branch `uw/fix/verify-passes-first`).
- The smoke harness that made them (`evals/smoke/`) was removed in 5.7.0; its paths below are kept as a record.
- Fixture: `evals/smoke/fixture` (a Node project: `src/price.js` with a bug, `test/price.test.js`, and
  `test/old.test.js`, which fails on purpose), made a git repo, with `evals/smoke/settings.template.json` as its own
  `.claude/settings.json`: the recorder hook (`evals/smoke/hooks/recorder.js`) on PreToolUse, PostToolUse,
  PostToolUseFailure, PermissionRequest and PermissionDenied (matcher `*`), UserPromptSubmit, SessionStart, Stop and
  SubagentStop; and the answerer hook (`evals/smoke/hooks/answerer.js`) on PreToolUse for `AskUserQuestion|ExitPlanMode`.
- Full-tier run (`node evals/smoke/run-smoke.js`, "run 2"):
  `claude -p --plugin-dir <plugin> --model sonnet --permission-mode auto --strict-mcp-config --mcp-config <mcp.json>
  --permission-prompt-tool mcp__perm__approve --debug-file <log> --output-format stream-json --verbose
  "/ultimate-workflow:feature Use the full tier. Fix cartTotal in src/price.js: ..."`, stopped once `commands/tests.md`
  was read after the plan dialog. "Run 1" was the same without the three MCP flags (`--no-prompt-tool`).
- Probes: short `-p` runs with `--max-turns`: plan mode asked to write `notes.txt` (`probe-plan`, `probe-plan2`); auto
  mode asked to run `experts.js present --from <plan> --out PLAN-x.md --confirm plan_confirmed` (`probe-auto`);
  plan mode with `--permission-prompt-tool` and no answerer hook (`probe-ppt`).
- Sanitized with `evals/host/sanitize.js`: fixture repo path -> `<REPO>`, its encoded form (the
  `~/.claude/projects/<key>` folder name) -> `<REPO-KEY>`, the scratch folder -> `<SCRATCH>`, home -> `<HOME>`,
  session ids -> `<SESSION>`. Everything else is exact (prompt ids, tool_use ids and message uuids are kept).
- `*.transcript.json` are lines of the `stream-json` output; `*.debug.txt` are lines of `--debug-file`.

## What the recordings show

1. **Without a permission host, `-p` mode has no dialog tools.** `ToolSearch select:AskUserQuestion,EnterPlanMode,ExitPlanMode`
   returns `matches: []`; debug: `ToolSearchTool: select failed — none found: AskUserQuestion, EnterPlanMode, ExitPlanMode`.
   The answerer hook never runs; the plugin shows the plan in chat and ends the turn.
   (`post-tool-use.tool-search.dialog-tools-absent.no-prompt-tool.json`, `dialog-tools-absent.no-prompt-tool.debug.txt`,
   `stop.plan-shown-in-chat.no-prompt-tool.json`)
2. **Any `--permission-prompt-tool` makes them exist**, and then the PreToolUse answerer answers AskUserQuestion and
   ExitPlanMode (decision `{"source":"hook","reason_type":"hook"}`); the prompt tool was never called. EnterPlanMode
   needs no answer in auto mode (`{"source":"config"}`). (`pre/post-tool-use.ask-user-question.json`,
   `ask-user-question.transcript.json`, `pre/post-tool-use.enter-plan-mode.json`, `pre/post-tool-use.exit-plan-mode.json`,
   `exit-plan-mode.transcript.json`, `answerer-output.jsonl`)
3. **AskUserQuestion Post**: `tool_input.answers` maps the question text to the chosen label; the model sees
   `Your questions have been answered: "<q>"="<label>". ...`.
4. **ExitPlanMode Post**: `tool_input` is `{}` (empty), `permission_mode` is already `auto`, and `tool_response` is
   `{plan, isAgent, filePath}` with `filePath` under `<HOME>/.claude/plans/`. The Pre event has `tool_input.plan` and
   `planFilePath`, with `permission_mode: plan`.
5. **The plugin's hook confirmed the plan headless**: gate.js returned
   `additionalContext: "The plan is confirmed by your answer; PLAN-cart-total-qty.md written."`, the model got it as a
   `<system-reminder>` attachment, and `PLAN-cart-total-qty.md` has `plan_confirmed: true` and `run_folder: here` (5.6.1 named the file from a target the session wrote; 5.7.0 names it from the plan's title).
   (`exit-plan-mode.plugin-hook.debug.txt`, `exit-plan-mode.plugin-hook.session-attachment.jsonl`, `PLAN-cart-total-qty.header.md`)
6. **Plan mode refusal** of a Write outside the plan file: PreToolUse runs, then PermissionRequest
   (`permission-request.write.plan-mode.json`), then the tool result
   `Cannot write to <REPO>/notes.txt while in plan mode.` with `is_error: true`, and the result's `permission_denials`
   lists it. No PostToolUse and no PostToolUseFailure fire. Debug: `Write tool permission denied`.
   (`pre-tool-use.write.plan-mode-outside-plan-file.json`, `plan-mode-refusal.transcript.json`, `plan-mode-refusal.debug.txt`)
   Asked less firmly, the model refused by itself and wrote the plan file instead (`pre/post-tool-use.write.plan-file.json`).
7. **Bash inside plan mode** (entered from auto) still runs, through the auto classifier: the plugin's `present --out
   <plan file>` was allowed (`pre-tool-use.bash.in-plan-mode.json`).
8. **Auto mode allowed the confirm command** when the user asked for it: decision
   `{"decision":"accept","source":"config","reason_type":"classifier"}` in `tool_result_meta`; debug has
   `Slow permission decision: 2754ms for Bash (mode=auto, behavior=allow)` and no line with the word `classifier` for
   Bash (only `Skipping auto mode classifier for Read/Write`). No auto-mode denial was seen in any run.
   (`auto-mode.confirm-command.transcript.json`, `auto-mode.confirm-command.debug.txt`)
9. **PostToolUseFailure** for a Bash command that exits non-zero: `error: "Exit code 2\n..."`, `is_interrupt: false`,
   no `tool_response`. (`post-tool-use-failure.bash.json`)
10. **`--permission-prompt-tool` alone answers ExitPlanMode**: called with `{tool_name, input: {plan, planFilePath}, tool_use_id}`;
    returning `{"behavior":"allow","updatedInput":...}` gives `User has approved your plan. ...`. A PermissionRequest
    hook event fires first. (`permission-prompt-tool.exit-plan-mode.calls.jsonl`, `permission-request.exit-plan-mode.json`,
    `post-tool-use.exit-plan-mode.via-prompt-tool.json`)
11. **Workflow tool in `-p`**: Pre has only `scriptPath`; Post's `tool_input` also carries the whole resolved `script`
    (about 357 kB) and `tool_response.status` is `async_launched`. The turn then ends (Stop fires), and the run resumes
    with a UserPromptSubmit whose prompt is the `<task-notification>`. (`pre-tool-use.workflow.json`,
    `post-tool-use.workflow.async-launched.json`, `stop.while-workflow-runs.json`, `user-prompt-submit.task-notification.json`)
12. Others: `session-start.json`, `user-prompt-submit.feature.json`, `pre/post-tool-use.bash.json`,
    `pre/post-tool-use.write.confirm-target.json`, `subagent-stop.uw-explorer.json`, `stop.after-plan-mode-refusal.json`.

## Claude Code 2.1.332: an expert's own transcript (2026-12-03)

Recorded from an interactive session (Opus 5.5) running `/ultimate-workflow:feature`, plan phase run `wf_fe25ed4c-77b`
(plugin 5.7.2 at 81cf5f8), sanitized with `sanitize.js --repo <repo>`. Copied from
`~/.claude/projects/<key>/<session>/subagents/workflows/<run>/agent-<id>.jsonl` and its `.meta.json`.

13. **A Workflow expert agent's transcript** (`claude-code-2.1.332/subagent.uw-expert-genai.plan.jsonl`): the first
    line is the prompt (the skill `agent-loops-and-tools` was pasted, this was before skill pointers), then the
    agent's tool calls as `tool_use` blocks. It holds 3 distinct `Read` calls (9 lines, with repeats) with absolute `file_path` values under `<REPO>`,
    some with `offset` and `limit`. Its `.meta.json` names `agentType` (`ultimate-workflow:uw-expert-genai`), the
    workflow `description` (`plan:genai`), `workflowPhase`, and the `model` it ran on (`claude-opus-5-5`, with
    `modelNotNamed: true`: the phase passed no model and the agent has no frontmatter `model:`).
