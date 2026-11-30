# Claude Code ExitPlanMode payload (shape from a real run, not a hook recording)

`PostToolUse.exit-plan-mode-approved.json` has the keys of the ExitPlanMode call and its approved answer as the Run 1e
transcript (2026-11) shows them: the tool input has `plan` and `planFilePath`; the answer has `plan`, `isAgent` and
`filePath` (the tool result text there is "User has approved your plan"). Paths and ids are replaced. The wrapper
fields (`tool_response` as the answer object) follow the other PostToolUse recordings; replace this file with a real
recording when one is made.
