# Brief for every batch 1 implementer

Repo: /home/kv/Projects/the-ultimate-workflow-guidelines (branch uw/fix/verify-passes-first, clean at f1f4ab9 plus
the work of earlier batch 1 steps). Shipped plugin: .cursor-plugin/ultimate-workflow. Work ONLY in this repo; never
cd elsewhere. Do not commit, branch, stash or reset.

Read first: internal/design/batch1-plan.md (goal, cards, must-stay list, choices, the user's decisions),
internal/design/01-run-flow.md and 02-run-commands.md (step map with file:line, token numbers).

Hard rules:
- No memory/holds.md rule changes. Every note, flag, notice and decision still reaches the report. Code reads each
  command's own JSON line, never an agent's word (rule 27). AUTH stays in every runner prompt. A step that commits,
  parks, adds a card or writes the journal does not run twice and stays on the implementer model (RERUN_SAFE logic).
- Workflow scripts (phases/*.js) cannot import; shared code is pasted in via `// @shared <name>` and `@@section`
  blocks (lib/phase-shared.js, assembled by experts/experts.js). Keep that mechanism.
- Keep comments short; do not add history comments ("used to", dates).
- Update shipped text that describes a step you change (phases/run.md, commands/*.md, docs/gates.md at repo root) in
  the same plain style. mirrors.test.js pins some phrases: keep it passing.
- Tests: node:test and node:assert only. Whole-run tests go through evals/experts/lib/run-harness.js (a fake answers
  only model roles; commands run for real). For each change add a test that counts runner agents by label (or by
  schema STEPS) and asserts the new number, plus a test that the moved note/notice/decision still reaches report.md.
  A new test must fail on the old code (check it with git stash-free means: e.g. run it before your code change).
- Run related tests while working: `node --test evals/experts/<file>.test.js`. At the end run the full command from
  the repo root and report its totals:
  node --test ".cursor-plugin/ultimate-workflow/hooks/**/*.test.js" "evals/**/*.test.js" mirrors.test.js
  (about 3-4 minutes; run it in the foreground with a long timeout). It must end with 0 failures.

Report back (at most 300 words): what you changed (files), the runner count before and after in your harness test,
tests added and deleted, the full-test totals, and anything you could not do or decided yourself.
