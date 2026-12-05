# Plan draft: batch 1, fewer runner agents

Status: draft, not confirmed. Source: [README.md](README.md) section 7, batch 1. Evidence: [01-run-flow.md](01-run-flow.md) and [02-run-commands.md](02-run-commands.md).

## Goal

A run starts far fewer agents that only run node commands, and it decides and records exactly what it does today.

- B1. A green card in one round starts at most 2 runner agents (today 6). The writers stay as they are.
- B2. The steps after the cards (review records, the full suite, harvest, the end) start at most half the runners they start today.
- B3. No holds rule changes. Every note, flag and notice still reaches the report. Code still reads each command's own output.
- B4. The full test command passes.
- B5. One real run of the same request as Run 1 shows the new counts and the tokens, compared with Run 1 (37 runners, 329k runner tokens, 817,662 in all).

## What changes

| Card | Change | Ids | Run 1 saving (est.) |
|---|---|---|---|
| notes | The notes of rules 10, 11 and 13 (unproven, dispute, root cause, test record, repair note) are queued and sent with the next runner step. All the notes of one step go in one `loop-note --notes-file` call. The wiring note stays on its own, because the loop reads it. | R1, A1 | 0–17k (Run 1b: 83–92k) |
| start-notices | `run-start` writes the pack-warning and over-budget notices from the packs it builds. The per-card `warning` and `budget` steps go. The `card-status running` command joins the `tests-before` step. | R2, A3, A8 | 49k |
| card-close | A new command, `card-close`: loop-step (green), then decisions, then card-commit only when decisions finds no major item and no broken manifest. It prints one JSON line with the three answers. The script keeps every branch it has today: repair a manifest, park on a major item, the rule 24 retry. | R3, A4 | 43k |
| verify-once | A verify card whose tests all passed first gets its record from the `tests-before` step, not from a second run of the same tests. | R4 | 9k |
| fix-step | In the fix loop, one command runs loop-step and, when the loop has ended, fix-after and the next fix-before. | R8, A5 | 25k (Run 1b: 42k) |
| full-suite | The full suite and `full-record` run in one runner step, not in a Sonnet agent plus a runner. On a pass, the final prepare and record join that step. The other adjacent pairs join too: settle with prepare, and record with the first fix-before. | R7, H2, A7, R9 | 52k |
| end | `run-finish` does the harvest branch, the run-state record and the finished notice. The script returns what they need. | R6, A6 | 28k |
| journal | See question 3. | R5, A9 | 11–34k |
| runner-agent | A new agent `uw-runner`: Bash and Write only, with a short prompt. All runner steps use it. A step that cannot run twice stays on the implementer's model. | R10, T4 | not measured; estimated 1–3k per runner |
| verify-run | One real run, and the report of its counts against Run 1. | – | – |

All together: about 180–230k fewer tokens in a run like Run 1 (22–28%). This is an estimate until the real run.

## What must stay (from the maps)

- Code reads the command's own JSON line, never the agent's word (rule 27).
- `AUTH` goes in every runner prompt.
- A step that commits, parks, adds a card or writes the journal does not run twice, and it stays on the implementer's model.
- A runner step with no JSON line runs once more, when every command in it can run twice.
- decisions comes before card-commit (rules 15–21). fix-before and fix-after go around each fix (rules 15–20, 25). `tests-before` comes before the rounds (rule 12).
- The second full run before a diagnosis, and the experts check of test-only fixes (rules 12, 25).
- A park sends its notice when the park happens (Verification f).

## Choices I made (small; change any at confirmation)

1. **Specific commands, not a generic batch runner.** `card-close` and `fix-step` each hold their own condition. A generic "run these until one says stop" command would be shorter, but its stop rules would be harder to test per rule.
2. **A queued note is sent at most one step later.** When the run fails before that step, the note is in the result's `flags`, as it is today when a note write fails.
3. **`card-status running` moves into `tests-before`.** The plan shows "running" after the tests are written, not before. A resume treats a card killed during write-tests as not started. Its files are uncommitted, so rule 7 saves them to a side branch.
4. **No change to the writer agents, the review agents or the harvest agent.** Those belong to batches 2 and 3.

## Tests

- Through the real run script with the run harness (`evals/experts/lib/run-harness.js`). A fake answers only for a model role.
- Each changed step has a test that counts the runner agents by label. Example: `cost: a green card in one round starts 2 runner agents`.
- A test that the output is the same: the same plan run before and after (the stored `report.md` of a harness run) gives the same notes, flags, decisions, commits and notices. Only the agent count differs.
- Each must-stay item keeps its present test. A new test covers each moved item: a queued note reaches the report; a failed `card-close` part gives its own reason; `run-finish` sends the finished notice once.

## Decisions (the user, 2026-11-30)

1. **Commit first.** The fix batch and the cleanup get an experts check and one commit on `uw/fix/verify-passes-first` before batch 1 starts. Batch 1 then has its own diff and its own review.
2. **The end steps move to `run-finish`.** The finished notice, the run-state record and the harvest branch are done there. When the main session stops before `run-finish`, the notice and the record wait for a resume.
3. **The implementer writes the journal.** WROTE and BUILT gain a `lessons` field (at most 10 lines). Code writes it with `journal add` in the close or park step. The journal agent goes. A card parked before any implementer answer gets a code-made entry: its reason, rounds and files.
4. **The real run has targets.** Done when:
   - a green card in one round starts at most 2 runners;
   - the run starts at most 20 runners in all;
   - the report has the same kinds of notes as Run 1;
   - no stop is skipped.
   A missed target is reported, not hidden.

## Open questions

None.
