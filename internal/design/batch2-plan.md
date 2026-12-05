# Plan draft: batch 2, smaller contexts and a cleaner plan stage

Status: draft, not confirmed. Sources: [README.md](README.md) batches 2, 3 and 7, and real Run 1e (2026-11-30).

## Why this batch

Batch 1 cut runner tokens by 57%, but Run 1e's total fell only 12% (817,662 to 716,785). The rest of the cost is in what each writer and reviewer reads, and in work the plan stage loses:

- The context pack was about 50k tokens against a 15k budget on every card, because whole cited documents are "required" (R12/A2).
- For the second time, the tests experts' cases were not built, and the review had to build them in a fix-up round (F1/P1).
- Every real run needed hand repairs at plan and tests: verify cards with no paths line, and a tests section that fails `tests-check` (P2–P4).
- Every writer gets all briefs and skills (R11).

## Goal

- C1. A run like Run 1e uses at most 550k tokens (Run 1e: 716,785).
- C2. Each card's pack is within its budget, or the report says which required entry is too large.
- C3. The tests experts' cases are built by their card; the review does not have to add them.
- C4. Plan and tests need no hand repair by the main session in a normal run.
- C5. No holds rule changes. Full tests pass. One real run of the same request shows C1–C4.

## Cards

| Card | Change | Ids | Est. saving per run |
|---|---|---|---|
| pack | A cited document is required only when the card's own section, tests or paths name it; otherwise it is a pointer with its line range. | R12, A2 | 25–40k, and the over-budget notices go |
| expert-cases | Each tests expert case is written under its card in the Tests section, and is deduped against the critics' cases in the merge. | P1, P14 | one review fix-up round, 50–150k |
| tests-merge | The merge gets the needs form; `testsCheck` runs inside the tests workflow, and an agent repairs failures there. | P2, P3 | 2–6 main turns |
| verify-paths | One rule for a verify card's paths, the same in the plan prompt, `cardsNote` and the confirm check. | P4 | 1–3 main turns |
| briefs | Briefs and skills by role: test skills to the test writer, code skills to the code writer. | R11 | 20–30k |
| verify-output | A green verify run prints a short summary; the whole output stays in verify.log. | H6 | 7–15k |
| plan-readers | Start a plan reader only when its file exists; fold expert selection into synthesis. | P5, P6 | 30–40k per plan |
| main-text | Move the run's inner design out of run.md; one copy of the memory protocol in SKILL.md; short expert descriptions. | T1, T8, T11 | 5–8k per main turn |
| review-paths | The review gives agents absolute paths, and checks that each lane read the right diff (fault F11). | F11 | prevents a wrong-project review |
| texts | Remove text that describes removed stops; widen the G3 scan; fix the implementer's "two attempts" text; one Gotchas file. | T6, T7, T9, T12, T13 | small; closes G3 |
| leftovers | Open medium items of 5.4.0 and 5.4.1: a deselect gate with "must pass"; the guard trusts run.json blob ids; `verify.js --repo` may skip the guard; check the ExitPlanMode hook payload on a live run. | – | – |
| verify-run | One real run of the Run 1 request in a fresh copy; compare with Run 1e. | – | – |

## Must stay

Everything in batch 1's must-stay list. The pack still holds what a card needs: a pointer must say where to read. The tests experts still never see the critics' cases before they answer.

## Decisions (the user, 2026-11-30)

1. **One batch.** All cards, one experts check per commit, and one real run at the end.
2. **Four experts for this plugin's own plan:** quality, developer, softarch and security. genai, devops, architect and data no longer review this plugin's commits.
3. **The real run has the C1–C4 targets.** A missed target is reported, not hidden.
4. **The plan and tests agents keep the session model.** P11 is not done.

## Open questions

None.
