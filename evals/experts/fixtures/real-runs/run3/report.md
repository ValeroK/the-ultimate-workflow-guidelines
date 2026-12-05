# Run report: plan-swiss-franc-prices-in-parse-price-fr-19-90-fr-19

Branch `uw/run/plan-swiss-franc-prices-in-parse-price-fr-19-90-fr-19` from 609e2aad5c94. 3 committed, 0 parked, 0 blocked. Reviewed by the experts at 68af257008bd: 0 findings open. Full suite: passed. VERIFY TESTS PASSED ON FIRST RUN (nothing proved they can fail): card v1 (TestSelectorSwissFranc::test_label_dot_price_via_selectors; TestSelectorSwissFranc::test_zero_cents_price_via_selectors; TestSelectorSwissFranc::test_split_currency_markup_via_selectors). Read them before you merge. Review: 0 confirmed. Harvest: 0 proposals.

**Reviewed by the experts at 68af257008bd: 0 findings open.** Before merging: `node "<plugin-repo>/.cursor-plugin/ultimate-workflow/experts/experts.js" check --range 609e2aad5c94f83c1bca6c8e10892a811221e24e..68af257008bd`.

These are not run to green, and a full run passes while only they fail:

- Check command of the plan: `uv run ruff check src/ tests/ scripts/ && uv run ruff format --check src/ tests/ scripts/ && uv run mypy src/` failed before this work, so its failure does not block. A new error of this command is not seen.
- Tests that failed before this work: tests/unit/test_zz_old_failure.py::test_old_failure_of_the_test_copy

| Card | Title | Outcome | Commit or branch | Pack (est.) | Tokens | Cache read | Note |
|---|---|---|---|---|---|---|---|
| 1 | Remove the abbreviation dot after a letter in _strip_noise before glyph stripping, with the Fr. 19.90 reproduction test, the label cases, a docstring row and the changelog entry | committed | ee48dd43870f | 8778 | 99360 | unknown | 1 round(s) |
| 2 | Strip a trailing zero-cents suffix (\[.,\]-+) after _KEEP_RE, with the Fr. 19.- reproduction test, the suffix, negative and None cases, a docstring row and the changelog line | committed | 0c51225be5b4 | 8686 | 96598 | unknown | 1 round(s) |
| v1 | Prove both through Pattern C extract_via_selectors on HTML whose price element reads Fr. 19.90 and Fr. 19.- with default_currency CHF | committed | 68af257008bd | 3252 | 42666 | unknown | 0 round(s) |

Pack (est.) is the estimated size of the card's context pack, in tokens. Tokens is what the card's own agents used (its fix round included), without cache reads where the host reports them apart. The run used 446840 tokens in all (from the Workflow result), the review, the harvest and the run's own steps included.

## Notes, warnings and flags

- card v1: Choice of the agent that the plan does not state: declared: the verify test TestSelectorSwissFranc::test_label_dot_price_via_selectors passed on its first run
- card v1: Choice of the agent that the plan does not state: declared: the verify test TestSelectorSwissFranc::test_zero_cents_price_via_selectors passed on its first run
- card v1: Choice of the agent that the plan does not state: declared: the verify test TestSelectorSwissFranc::test_split_currency_markup_via_selectors passed on its first run
- card v1: Test not proven, it passed before the code: TestSelectorSwissFranc::test_label_dot_price_via_selectors
- card v1: Test not proven, it passed before the code: TestSelectorSwissFranc::test_zero_cents_price_via_selectors
- card v1: Test not proven, it passed before the code: TestSelectorSwissFranc::test_split_currency_markup_via_selectors
- card 2: Test changed during the build: tests/unit/test_money.py (edited); reason: missing

## Claims

- none

## Files the run deleted or left out

### Deleted by the run: made new by a test run and not changed since

- none

### Left out: listed in volatile_paths, the content stays in the folder

- none

### Left out: edits of a fix, or files uncommitted before one. They stay in the folder

- none

### Deleted by the work (a rename deletes the old name)

- none

### Not read by the decisions check: 2

- `tests/unit/test_money.py`: a test file: its environment names, hosts and exported names are not read (card 1, 2)
- `tests/unit/test_patterns_c.py`: a test file: its environment names, hosts and exported names are not read (card v1)

## Decisions made by the agent

- none

## Review

0 confirmed, 0 refuted, 0 unverified (609e2aad5c94f83c1bca6c8e10892a811221e24e..HEAD). Findings of low confidence, and findings outside the run's files, are listed here and not fixed.
Open findings: 0. Of them, 0 block the merge: only a finding of high confidence and high severity blocks, or one with a value that is missing.

## Harvest

0 proposals.

Nothing was pushed.
