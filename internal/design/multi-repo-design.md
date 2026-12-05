# Design: the simplest multi-repo plan (2026-12-01)

Status: proposal, waiting for the user's decision.

## Today
- About 400–500 lines across lib/repos.js, autopilot.js, run.js, experts.js, cards.js, plan.js, verify.js and gate.js.
- One test case only (`hooks/lib/commit-target.test.js`). No real run has used it.
- How it works: a `repos: name=../place` header, `name:` path prefixes, and the rule 6 question "which is the main repository". run-start switches the user's own checkouts of the other repos to `uw/run/<f>` **in place**, commits a `.gitignore` line there, and puts the run in a sibling folder `<repo>-uw-<f>`.
- This breaks the decision "a run always works in a worktree under `.claude/worktrees/`".

## What Claude Code gives
- `--add-dir` and `additionalDirectories` give access only: they make no worktree and do not change the cwd.
- `claude -w`, `EnterWorktree` and `isolation: worktree` cover only the session folder's repo.
- A hook's `cwd` is the session folder, not the target of a tool call, so the repo of a commit still comes from the command (`commit-target.js` already does this).

## Proposal: the session folder is the root; the run folder mirrors it
- **Root.** The folder the session runs in: one repo, a repo with nested repos, or a workspace folder (git or not) holding several repos. Work that touches a repo outside the root uses the existing stop: open the common parent folder.
- **Plan.** Lives in the root as today. No `repos:` header and no prefixes: card paths are plain paths from the root (`api/src/**`). A path's repo is the nearest folder with `.git` at or above it, inside the root.
- **Run folder.** `<root>/.claude/worktrees/uw-<f>/`. For each repo the cards use, run `git worktree add -b uw/run/<f> <run>/<same relative path> HEAD`. Every plan path then means the same file in the run folder.
  - All repos are checked first, then created.
  - A partial start is kept and named, never removed.
  - Nested repo folders go into the root repo's `info/exclude`.
  - **The user's own checkouts are never switched.**
- **Tests and records.** `test_command` for the root repo, and `test_command@<folder>` (plus `setup@`, `check_command@` and so on) for the others. Records and baselines are per repo. Failures on each repo's base at start are old.
- **Commit gate.** "The plan declares this repo" becomes "this folder is inside the active run folder".
- **Review.** Per repo: `git -C <run>/<folder> diff --src-prefix=a/<folder>/ --dst-prefix=b/<folder>/ base..HEAD`. Paths come out as plan paths, with no regex tagging.
- **Resume.** The same command, in the run folder. Per-repo saves and parks stay. The 5.2.x park fallback goes.
- **Questions to the user:** none beyond the plan dialog.

## Net
- Deleted: about 250–300 lines (name parsing, prefixes, in-place checkout, the sibling folder, path translation, the old park fallback, the rule 6 question text).
- Added: about 60–80 lines.
- **Net: about −180 to −220 lines.**

## Risks
| Risk | How the design avoids it |
|---|---|
| Lost work in the user's repos | Never switched or written. A worktree with changes is never removed. |
| A commit in the wrong repo | Each worktree has its own `.git`. The gate takes the folder from the command. |
| The root repo records a nested repo | `info/exclude` |
| A half-made start | Check everything first; keep and name what was made |

## Holds changes (the user decides)
- Rule 6: drop "the main repository".
- Rule 7: "wrong folder" also covers a session folder that does not hold every repo the cards use. Uncommitted files in the user's other repos no longer stop a run.
- Rule 9: "each repository's base at run start".

## New pieces that need the user's yes (AGENTS.md)
- One plan check that the agent repairs: "path X is in no git repository".
- One small write: the nested folders in the root repo's `info/exclude`.
