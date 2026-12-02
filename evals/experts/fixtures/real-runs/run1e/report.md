# Run report: swiss-franc-prices

Branch `uw/run/swiss-franc-prices` from a77b904c7f31. 4 committed, 0 parked, 0 blocked. Reviewed by the experts at a736c405e873: 1 finding open. Full suite: passed. VERIFY TESTS PASSED ON FIRST RUN (nothing proved they can fail): card v1 (test_pattern_c_microdata_reads_swiss_franc_label_price; test_pattern_b_json_ld_reads_swiss_franc_label_price); card v2 (test_pattern_c_microdata_reads_swiss_zero_centimes_price; test_pattern_b_json_ld_reads_grouped_zero_centimes_price). Read them before you merge. Review: 3 confirmed. Harvest: 0 proposals.

**Reviewed by the experts at a736c405e873: 1 finding open.** Before merging: `node "/home/user/Projects/the-ultimate-workflow-guidelines/.cursor-plugin/ultimate-workflow/experts/experts.js" check --range a77b904c7f319a7c501b26b1f98c9ede3abf7feb..a736c405e873`.

These are not run to green, and a full run passes while only they fail:

- Check command of the plan: `uv run ruff check src/ tests/ scripts/ && uv run ruff format --check src/ tests/ scripts/ && uv run mypy src/` failed before this work, so its failure does not block. A new error of this command is not seen.
- Tests that failed before this work: tests/unit/test_zz_old_failure.py::test_old_failure_of_the_test_copy

| Card | Title | Outcome | Commit or branch | Pack (est.) | Tokens | Cache read | Note |
|---|---|---|---|---|---|---|---|
| 1 | Ignore an abbreviation dot after a letter in _strip_noise (fixes Fr. 19.90 -> 1990), with a regression test, variant cases, a docstring row and a CHANGELOG row | committed | 8d159269219a | 50185 | 146999 | unknown | 2 round(s) |
| 2 | Read the Swiss zero-centimes suffix (.- / .-- / .– / .— / ,-) as no decimals (fixes Fr. 19.- -> None), with a regression test, variant cases, a docstring row and an extended CHANGELOG row | committed | 3d6f4aeffbcc | 50249 | 92682 | unknown | 1 round(s) |
| v1 | Prove N1 on the real pieces: test_money plus the Pattern B and C suites green, and "Fr. 19.90" gives 19.90 through parse_price | committed | a40d7ba9f707 | 49582 | 47957 | unknown | 0 round(s) |
| v2 | Prove N2 on the real pieces: the full suite with coverage and the check_command green, and "Fr. 19.-" gives 19 through parse_price | committed | f7917ad9cd2f | 49568 | 48059 | unknown | 0 round(s) |

Pack (est.) is the estimated size of the card's context pack, in tokens. Tokens is what the card's own agents used (its fix round included), without cache reads where the host reports them apart. The run used 716785 tokens in all (from the Workflow result), the review, the harvest and the run's own steps included.
