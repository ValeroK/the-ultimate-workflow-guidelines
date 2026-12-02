---
phase: plan
plan_confirmed: true
tests_confirmed: true
setup: uv sync --extra dev --extra full --extra agent --extra http
test_command: uv run pytest --cov --cov-report=term-missing --cov-fail-under=85
check_command: uv run ruff check src/ tests/ scripts/ && uv run ruff format --check src/ tests/ scripts/ && uv run mypy src/
test_related_command: uv run pytest {tests}
full_suite_paths:
volatile_paths:
confirmed_settings: {"test_command":"0a7be950","volatile_paths":"e3b0c442","known_failures":"e3b0c442","full_suite_paths":"e3b0c442","experts":"developer,quality","cards":{"abbrev":"fb168d89","zerocents":"fb168d89","v1":"f5395518"},"setup":"0d45be63","check_command":"a6504593","user":{"goals":"e625acf1","needs":{"N1":"65fd1f1e","N2":"e6a3c79d"},"commands":{"check_command":"a6504593","setup":"0d45be63","test_command":"0a7be950","test_related_command":"d8041003"},"questions":[]},"parts":{"the opening text":"cb3f91d5","the section Feature description and goal":"0cd59b58","the section Goal / success criteria":"d5d5959c","the section Files explored":"8bf33199","the section Diagnosis (bugfix)":"ffaffdf8","the section Existing-design review":"b63bad5f","the section Deviation justification":"7e1b18c9","the section Situation":"a45af70d","the section Needs":"d7f91d37","card abbrev":"1ff07dce","card zerocents":"d72487ca","card v1":"0e1b273a","the section developer":"8f460a67","the section quality":"70d24c2a","the section Decided by the agent":"0da9cfa9"},"tests":"130b99fe","testsSeen":"130b99fe","lines":"cb3f91d522a0588b93d992678b2020bbb67b0059c6696163d41e45fe5c018d4f48cea9d40d7f95562034ffb4cf520afa5b4057ddc0393cbe419cd71f4199ba450e345d44c74f57c48f9af5f26aa5c6033d8d82701ae3ade59ff89fccfb321abb91f7b4b27b0294f6cb14eac6a9731800eeca3794ef9f429b9dc0e5ae7b3b0d9340beb75d5a6bc7417fc5f9fb289ec55ead47624bd0fd7fc21fbb697f8783268abdaaa1d12e35c7eab67d92a87e1b18c94bbd3d904a39557d0616579a11a0ee7386c69a749001ce4f34694b9fb29e0bf7c2119281347293b6052e7a3adf8e29d519d98f1ffee50de028b97a8fb56eddba3e8dba5eb0634e35d71c3c0ab496efcda01541b31267c3e9d34b229e692c891732b385178cb7154b7f1a6a08527180a6d98193105a2d6f868030a22248979668865e9564591dd5c2b7ab53f79bcc4e68c90f46d091d17de6bf0fa4b183b1c256e8ce0b125d47bbb1f2673751e632af734cde42d46306044d694738b8d956280a5e641bb68def1b235780b913dd4ccf2845a2b967de6182fa8847281f68f310c6"}
experts: [developer, quality]
confirmed_hash: e45d781444b487f4
---

# Plan: parse_price reads Swiss "Fr." prices correctly, and reads "19.-" as 19

## Feature description and goal

`scrapper_tool._money.parse_price` is the one price parser that every extractor uses. Pattern B (`patterns/b.py:119-126`) and Pattern C (`patterns/c.py:47-55`) both call it through a thin `_coerce_decimal` wrapper, and neither passes `decimal_sep`. Today it reads the Swiss price `Fr. 19.90` as `Decimal('1990')`. That is a silent 100x error, the same kind of failure the module was created to stop (see the module docstring at `_money.py:1-12`). It also returns `None` for `Fr. 19.-`, where the Swiss `.-` / `.--` means "zero cents".

The goal: `Fr.`-style currency abbreviations stop changing separator inference, and a trailing zero-cents marker reads as a whole amount. All existing behaviour in the module's contract table and in `tests/unit/test_money.py` stays the same.

## Goal / success criteria

- G1. `parse_price("Fr. 19.90")`, `parse_price("19.90 Fr.")` and `parse_price("Fr.19.90")` each return `Decimal("19.90")`.
- G2. `parse_price("Fr. 1'299.50")` returns `Decimal("1299.50")`. The apostrophe grouping still works after an abbreviation is removed.
- G3. `parse_price("Fr. 19.-")`, `parse_price("19.--")` and `parse_price("19,-")` each compare equal to `Decimal("19")`. `parse_price("1'299.-")` and `parse_price("1.299,-")` each compare equal to `Decimal("1299")`.
- G4. A sign is still a sign. `parse_price("-19.99") == Decimal("-19.99")`, and `parse_price("-")`, `parse_price(".")` and `parse_price(".-")` all return `None`. No input raises.
- G5. Every case that already exists in `tests/unit/test_money.py` and `tests/unit/test_patterns_c.py` still passes unchanged. That includes the documented ambiguous case `parse_price("1.299") == Decimal("1.299")` and `parse_price("CHF 19.90") == Decimal("19.90")`.
- G6. Pattern C, the real caller, gives the right amounts: `extract_microdata_price` on `<span itemprop="price">Fr. 19.90</span>` with currency `CHF` returns `Decimal("19.90")`, and on `Fr. 19.-` returns a value equal to `Decimal("19")`.
- G7. The `_money.py` module docstring table has rows for `Fr. 19.90` and `19.-`. `CHANGELOG.md` has a `### Fixed` entry under a new `## [Unreleased]` block.

## Files explored

| Path | Why it matters |
|---|---|
| `src/scrapper_tool/_money.py` | Holds the bug. `_strip_noise` (lines 82-91) uses `_KEEP_RE` to delete the letters of `Fr.` but keeps the dot. `_decimal_char` (115-130) then sees two dots and treats them as grouping. The module docstring table (17-27) is the written contract. |
| `tests/unit/test_money.py` | The contract tests as parametrized tables: inference (40-64), noise stripping (99-114), grouping (120-137), negatives (140-143), unparseable input returns None (162-170). New cases go into these tables. |
| `src/scrapper_tool/patterns/b.py:119-126`, `src/scrapper_tool/patterns/c.py:47-55` | The only callers. Both call `parse_price(value)` with no `decimal_sep`, so the fix changes Pattern B and Pattern C output. |
| `tests/unit/test_patterns_c.py:157-192` | `TestPriceCoercion` drives `parse_price` through `extract_microdata_price`. It is the end-to-end place to prove the fix on a real caller. |
| `CHANGELOG.md`, `CONTRIBUTING.md:12,52` | A PR that changes behaviour must add a row under `[Unreleased]`, and the file is append-only. There is no `[Unreleased]` block at the moment: the top entry is `## [4.6.1] - 2026-11-28` (line 5). |
| `.github/workflows/ci.yml`, `pyproject.toml [tool.pytest.ini_options]` | Source of the setup, test and check commands. CI runs `uv sync --extra ...`, `ruff check` / `ruff format --check` / `mypy src/`, and `pytest --cov --cov-fail-under=85`. The `-m "not live"` addopts mean a bare pytest run stays hermetic. |

## Diagnosis (bugfix)

Reproduced by the session before planning, and confirmed by reading the code:

- `"Fr. 19.90"`: `_strip_noise` drops the space, then `_KEEP_RE` (`[^0-9.,\-]`) deletes `F` and `r` but keeps the dot. The result is `".19.90"`. `_decimal_char` counts two dots, returns `None` (grouping), and both dots are removed, giving `Decimal("1990")`.
- `"19.90 Fr."` becomes `"19.90."`, giving 1990 by the same path. `"Fr. 1'299.50"` becomes `".1299.50"`, giving 129950.
- `"Fr. 19.-"` becomes `".19.-"`. The dots are treated as grouping and removed, leaving `"19-"`, and `Decimal()` rejects that, so the result is `None`. No current rule knows the `.-` zero-cents marker.
- `"CHF 19.90"` already works, because `CHF` has no dot.

**Reproduction tests:** these are the failing tests that must turn green.
- `assert parse_price("Fr. 19.90") == Decimal("19.90")` fails today with `AssertionError: assert Decimal('1990') == Decimal('19.90')`.
- `assert parse_price("Fr. 19.-") == Decimal("19")` fails today with `AssertionError: assert None == Decimal('19')`.

## Existing-design review

What is reused, all in `src/scrapper_tool/_money.py` unless noted:

- **`parse_price(value, *, decimal_sep="auto")`.** The signature and return contract stay the same. The fix extends the existing pipeline (`_strip_noise` -> `_normalise_separators` -> `_to_decimal`). It does not add a second parser.
- **`_strip_noise`.** The abbreviation fix belongs here, at the noise layer. Removing a token has to happen before `_KEEP_RE` runs, because by the time `_decimal_char` sees the string, the stray dot looks the same as a real separator. The new step is a module-level compiled regex, `_ABBREVIATION_RE = re.compile(r"[^\W\d_]+\.")`: a run of letters followed by a dot, removed as one unit. It is applied to `raw.strip()` before the glyph and grouping filter. It follows the style of the existing `_KEEP_RE` constant. Applying it before the glyph filter matters because `R` is in `_CURRENCY_GLYPHS`, so an abbreviation such as `Rs.` has to go whole before its `R` is removed alone.
- **Zero-cents marker.** This is a new small helper, `_expand_zero_cents(text: str, decimal_sep: DecimalSep) -> str`, called in `parse_price` between `_strip_noise` and `_normalise_separators`. It rewrites a trailing `(?<=\d)[.,]-{1,2}$` to `<d>00`. Here `<d>` is the marker's own separator in `"auto"` mode, or the explicit `decimal_sep` when the caller gave one. So `19.-` becomes `19.00` and `1.299,-` becomes `1.299,00`, and the existing both-separators rule ("the last one is the decimal") then settles `1.299,00` as 1299.00. That avoids the lone-dot-with-three-digits ambiguity that simply deleting the marker would cause. The rule is anchored at the end and needs a digit before it, so a leading sign (`-19.99`), a bare `-` and `.-` are left alone and still give their current results.
- **`_to_decimal`.** Reused as is. Bad input still returns `None` and never raises.
- **The `_MAX_DECIMAL_PLACES_FOR_INFERENCE` / `_marks_decimal` rules.** Left unchanged.
- **The module docstring table.** Gets two new rows: `Fr. 19.90 -> 19.90` (abbreviation dot ignored) and `19.-` -> 19 (Swiss/German zero-cents marker). This matches how each existing behaviour is documented.
- **Tests.** New cases go into the existing parametrized tables in `tests/unit/test_money.py`: noise stripping for `Fr.`, a new small parametrized table for the zero-cents marker next to it, and extra rows in the negatives and unparseable tables. Plain pytest, comparison by `Decimal(expected)`, and docstrings that name the bug. In `tests/unit/test_patterns_c.py`, rows are added to `TestPriceCoercion`.
- **CHANGELOG.** Add `## [Unreleased]` above `## [4.6.1]`, with a `### Fixed` row in the existing bold-lead bullet style. History is not rewritten.

Out of scope, and kept as documented behaviour: `Fr. 1.299` stays 1.299 (the lone-dot-with-three-digits rule, `_money.py:29-33`). A dot-grouped amount followed by `.-` (`1.299.-`) is not a known real format and is not specially handled.

## Deviation justification

None -- reuses existing patterns.

## Situation

bugfix
The request reports a symptom of existing behaviour (`Fr. 19.90` -> 1990, and `Fr. 19.-` unparseable), diagnosed above in `_strip_noise`.

Existing tests that cover the touched behaviour:
- `test_inference_table`, `test_lone_dot_with_three_digits_reads_as_decimal`, `test_explicit_decimal_sep_overrides_inference`: keep.
- `test_currency_and_stray_text_are_stripped`: extend (with `Fr.` rows).
- `test_whitespace_and_apostrophe_grouping`, `test_the_grouping_characters_are_distinct`: keep.
- `test_negative_prices_survive`: extend (confirm a sign is still read after the zero-cents rule is added).
- `test_unparseable_input_returns_none`, `test_a_bare_separator_is_not_a_number`: extend (with `.-`).
- `tests/unit/test_patterns_c.py::TestPriceCoercion`: extend (in the verify card).
No existing test is changed.

## Needs

- N1: A Swiss price written with the `Fr.` abbreviation (`Fr. 19.90`, `19.90 Fr.`, `Fr. 1'299.50`) is extracted at its real amount, not 100x it.
  tasks: abbrev
  verify: v1
- N2: A Swiss or German whole-franc price written with the zero-cents marker (`Fr. 19.-`, `19.--`, `19,-`) is extracted as the whole amount, not dropped as unparseable.
  tasks: zerocents
  verify: v1

## Cards

- abbrev: Remove letter-run-plus-dot abbreviations as one unit in `_strip_noise`, add the docstring row, `Fr.` test rows and the CHANGELOG Unreleased block
  paths: src/scrapper_tool/_money.py, tests/unit/test_money.py, CHANGELOG.md
  status: committed 0c2b21c0a6af
  committed: 0c2b21c0a6af
- zerocents: Add `_expand_zero_cents` for a trailing `.-`/`.--`/`,-`/`,--` marker in `parse_price`, with its docstring row, zero-cents table, sign and unparseable rows, and CHANGELOG row
  paths: src/scrapper_tool/_money.py, tests/unit/test_money.py, CHANGELOG.md
  depends: abbrev
  status: committed dbda4c251cc1
  committed: dbda4c251cc1
- v1: Prove both needs through Pattern C's `extract_microdata_price` with `Fr.` and zero-cents rows in `TestPriceCoercion`
  paths: tests/unit/test_patterns_c.py
  depends: abbrev, zerocents
  status: committed dbe615d984bc
  committed: dbe615d984bc

## Expert input

### developer

The plan fixes the bug in the right place (`_strip_noise`, the noise layer, at src/scrapper_tool/_money.py:82-91). It reuses the existing pipeline, keeps the module's convention of returning None and never raising, and adds no dependency or structure beyond one compiled regex and one concrete helper. What the plan does not yet pin down: the zero-cents rewrite must use the caller's explicit `decimal_sep`, ruff/mypy-strict must pass, the new code must never raise, and the version bump is a patch.

**Constraints**
- `_expand_zero_cents` must rewrite the marker using the explicit `decimal_sep` when one is given, and add a test for it. Without this, `parse_price("19.-", decimal_sep=",")` becomes "19.00" and `_normalise_separators` (_money.py:108-112) deletes the dot, giving Decimal("1900"): the same 100x bug. Required test rows: `parse_price("19.-", decimal_sep=",") == Decimal("19")` and `parse_price("19,-", decimal_sep=".") == Decimal("19")`, next to `test_explicit_decimal_sep_overrides_inference` in tests/unit/test_money.py.
- The new code fails the same way its neighbours do. `_ABBREVIATION_RE` and `_expand_zero_cents` contain no try/except and no new fallback, and bad input still reaches `_to_decimal` (_money.py:94-98), which returns None. Logging, a default value or a second parser are not allowed. Check: the diff adds no `except` in _money.py, and `parse_price(".-")`, `parse_price("-")` and `parse_price("Fr.")` return None.
- Done means `uv run ruff check src/ tests/ scripts/ && uv run ruff format --check src/ tests/ scripts/ && uv run mypy src/` passes, with mypy in strict mode (pyproject.toml:362), so `_expand_zero_cents(text: str, decimal_sep: DecimalSep) -> str` is fully annotated. `_ABBREVIATION_RE` stays a private module constant next to `_KEEP_RE` (_money.py:49), and `__all__` (_money.py:141-144) is unchanged.
- The CHANGELOG `## [Unreleased]` / `### Fixed` entry says that Pattern B and Pattern C price output changes for `Fr.`-style and `.-` inputs. That is a behaviour fix with no API change, so the bump is a patch (4.6.1 to 4.6.2 at release). pyproject.toml `version` (line 7) is not changed in this PR.
**Risks**
- `_ABBREVIATION_RE = [^\W\d_]+\.` matches any Unicode letter run followed by a dot. That also catches things like "inkl." or "ca.", which is the intended result, but no row in the current tests (test_money.py) or the plan protects a letter-then-dot directly before digits, such as "ca.19.90" or "CHF.19.90". If the regex is later narrowed to a list of known currencies, those regress silently. Add one non-currency row, e.g. `"ca. 19.90" -> 19.90`, to the noise-stripping table.
- The common Swiss form uses an en dash, "Fr. 19.–" (U+2013), not a hyphen. The plan's marker regex only matches '-'. With the abbreviation fix this input happens to work: `_KEEP_RE` drops the en dash and leaves "19.", which `Decimal` reads as 19. But it works by accident and no test pins it. Add `"Fr. 19.–"` and `"19.—"` rows so a later change to `_KEEP_RE` cannot turn them into None.

### quality

The plan's oracles are mostly exact Decimal values at the right level: unit tests on parse_price, plus one Pattern C row as the caller boundary. Three gaps remain. No test pins the zero-cents marker when the caller passes decimal_sep. No test pins the abbreviation rule beyond the literal "Fr.". And the plan's own test_command can never pass, because of a deliberate failing test in the repo (tests/unit/test_zz_old_failure.py).

**Constraints**
- tests/unit/test_money.py has a zero-cents test that passes decimal_sep and uses a marker that differs from it. At minimum it asserts parse_price("19.-", decimal_sep=",") == Decimal("19"), parse_price("1.299,-", decimal_sep=",") == Decimal("1299") and parse_price("19,-", decimal_sep=".") == Decimal("19"). Wrong code these reject: an _expand_zero_cents that always writes the marker's own separator. With decimal_sep="," it turns "19.-" into "19.00", and _normalise_separators (_money.py:108-112) then deletes the dot and returns 1900, the same 100x error. G3 tests only "auto" mode, so that code passes the plan as written.
- The noise-stripping table in tests/unit/test_money.py pins what the generic _ABBREVIATION_RE promises, not only the literal "Fr.". It needs at least one other letters-plus-dot token that sits next to a dotted amount, such as "19.90 inkl. MwSt." -> 19.90. It also needs a row for a leading-dot amount, ".5" -> 0.5. Wrong code these reject: removing only the literal "Fr.", and stripping leading or trailing dots. Each passes every G1/G2 row, and dot-stripping silently turns ".5" into 5. No test pins ".5" today: the inference table at lines 40-61 has "0.5" only.
- The plan states its merge rule as a test result, not just as the command to run. tests/unit/test_money.py and tests/unit/test_patterns_c.py are green through test_related_command. In the full test_command, the only failure is tests/unit/test_zz_old_failure.py::test_old_failure_of_the_test_copy (`assert 1 == 2`). That failure is recorded as pre-existing and out of scope, and the change does not edit, skip or delete that file.
- The two reproduction tests named in the Diagnosis use exactly the reported inputs, parse_price("Fr. 19.90") and parse_price("Fr. 19.-"), not a simpler stand-in such as "19.90.". They are recorded failing, with the stated AssertionError values (1990 and None), before the abbrev and zerocents changes go in.
**Risks**
- The plan's test_command (`uv run pytest --cov ... --cov-fail-under=85`) runs tests/unit/test_zz_old_failure.py, which always fails. The full run is red before the fix and after it. A gate that reads only the exit code cannot tell a correct fix from a broken one. Someone may also be tempted to 'fix' the gate by deleting or skipping that test, which the user did not ask for.
- G6 says the Pattern C check runs with currency CHF, but TestPriceCoercion.test_glyphs_and_separators_stripped (tests/unit/test_patterns_c.py:173-180) hardcodes USD and asserts only result[0]. Adding rows to that table does not check what G6 says. The amount is still proven, but a reviewer holding the build to G6 will find a mismatch.
- The plan justifies applying _ABBREVIATION_RE before the glyph filter with "Rs.". No test can catch it if that order is wrong: with the glyph filter first, "Rs." becomes "s.", which the regex still removes. So the ordering claim has no oracle. This only matters if the order is later relied on for something else, so it needs no extra test. The plan should just drop or correct the reason it gives.
- The Swiss en-dash form "Fr. 19.–" (U+2013) is not in the plan. Reading the code, it works by accident: _KEEP_RE strips the dash, which leaves "19." and gives 19. Nothing pins that. If _expand_zero_cents is later widened to cover dash variants, a regression would go unseen. A single test row costs almost nothing and would pin it.

## Decided by the agent

- Strip only the named Swiss tokens (Fr., SFr.), or any run of letters followed by a dot? -- Any run of letters followed by a dot (`[^\W\d_]+\.`), removed as a unit before `_KEEP_RE`. The bug class is that an abbreviation's dot survives into separator inference. `Rs.`, `Dhs.` and similar have the same silent 100x error, and a token list would leave them broken. It runs before the glyph filter, so `Rs.` is not cut into `s.` by the `R` glyph.
- Should the zero-cents marker also accept a comma (`19,-`, `19,--`, common in de/nl/at), or only the dot form the request names? -- Accept both. It is the same convention, the comma form also returns None today, and the rule is anchored the same way.
- `Fr. 19.-` returns `Decimal('19.00')`, not `Decimal('19')`. Is that acceptable? -- Yes. The two compare equal (`==`), and every caller and test compares by value. Rewriting the marker to `<sep>00` is what lets `1.299,-` resolve to 1299 through the existing both-separators rule, instead of falling into the lone-dot-with-three-digits ambiguity.
- How does the zero-cents marker behave when the caller passes an explicit `decimal_sep`? -- The marker's slot is always the decimal point. It is rewritten using the explicit `decimal_sep` when one is given, so `parse_price('19.-', decimal_sep=',')` gives 19 rather than 1900. No caller passes `decimal_sep` today.
- Should `1.299.-` (dot grouping followed by a zero-cents marker) be handled? -- No. It is not a known real format, and the plan does not specially handle it. Recorded as out of scope.
- [developer] `19.-` returns Decimal('19.00') (equal to, but printed differently from, Decimal('19')). Is that acceptable? -- Yes. It is the same value `parse_price("19.00")` already returns, and the plan's tests already compare with `==`. Do not quantize.
- [developer] With an explicit `decimal_sep="."`, `"1.299,-"` becomes "1.299.00" and returns None. Should that be handled? -- No. The caller's separator contradicts the input, and returning None matches the module's 'no signal' contract. Leave it out of scope, with no special case.
- [quality] Does the merge gate count tests/unit/test_zz_old_failure.py, the deliberate pre-existing failure, against this change? -- No. It is recorded as a baseline failure, the gate is test_related_command on the two touched test files plus a full run where that is the only failure, and the file is left untouched.
- [quality] Should G6 (currency CHF) be checked with a new Pattern C test, or with rows added to the existing USD-hardcoded TestPriceCoercion table? -- Add a small test in TestPriceCoercion that uses priceCurrency CHF and asserts both result[0] and result[1] == "CHF" for "Fr. 19.90" and "Fr. 19.-", so the test matches G6 as written.

## Tests

**Verification command.** The command is `uv run pytest --cov --cov-report=term-missing --cov-fail-under=85`. It comes from `.github/workflows/ci.yml:148` and is the plan's `test_command`. CI sets up with `uv sync --extra dev --extra full --extra agent --extra http`. The `-m "not live"` addopts in `pyproject.toml` keep the run hermetic. The static gate is `uv run ruff check src/ tests/ scripts/ && uv run ruff format --check src/ tests/ scripts/ && uv run mypy src/`, with mypy strict. Each card is checked with `uv run pytest tests/unit/test_money.py tests/unit/test_patterns_c.py`.

**Known baseline failure.** `tests/unit/test_zz_old_failure.py::test_old_failure_of_the_test_copy` (`assert 1 == 2`) fails before and after this change. That failure is pre-existing and out of scope (plan L132, L149). It is not edited, skipped, deselected or deleted. "Green" for the full command means it is the only failure. This is checked mechanically by the expert case "baseline failure stays a real failure, not deselected", not by the exit code.

**Situation: bugfix.** Each implementation card opens with one reproduction test that uses the exact input from the diagnosis. It must be recorded as failing, with the symptom from the diagnosis in its failure text, before the code changes:
- abbrev: `Decimal('1990')` (L54)
- zerocents: `None` (L55)

All other new rows go into the existing parametrized tables, using exact `Decimal(expected)` oracles. **pinned** marks a row that already passes before the fix. Each pinned row is named by the plan line given in its `proves:`. It guards a promise of the plan, such as G5 or an expert risk row, against later regressions.

**What done means.** All three must hold:
1. Every test named below exists and passes under the per-card command.
2. The full command's only failure is the baseline failure above, and coverage is at least 85%.
3. The static gate passes.

The diff also has to meet these rules:
- It adds no `except` to `src/scrapper_tool/_money.py` (L118).
- `__all__` is unchanged.
- `_ABBREVIATION_RE` is a private constant next to `_KEEP_RE`.
- `pyproject.toml` `version` is unchanged (L119-L120).
- No existing assertion in `tests/unit/test_money.py` or `tests/unit/test_patterns_c.py` is changed or removed. Tables are only extended (G5, L88).
- Non-ASCII characters in test literals (dashes, Cyrillic) are written as `\u` escapes or `chr()` code points, because ruff `RUF001` is enabled.

No test needs a running system (browser, live network). The Pattern C caller check runs in-process in card v1.

### abbrev: Remove letter-run-plus-dot abbreviations as one unit in `_strip_noise`, add the docstring row, `Fr.` test rows and the CHANGELOG Unreleased block

Existing tests touched by this card: `test_inference_table`, `test_lone_dot_with_three_digits_reads_as_decimal`, `test_explicit_decimal_sep_overrides_inference`, `test_whitespace_and_apostrophe_grouping` and `test_the_grouping_characters_are_distinct` are **keep**. `test_currency_and_stray_text_are_stripped` and `test_unparseable_input_returns_none` are **extend**. Nothing is changed.

- `tests/unit/test_money.py::test_fr_abbreviation_is_not_multiplied_by_100`: the reproduction test. It asserts `parse_price("Fr. 19.90") == Decimal("19.90")`, and its docstring names the 100x bug. Before the fix it must fail with `AssertionError: assert Decimal('1990') == Decimal('19.90')`.
  proves: N1, G1, L54
- `tests/unit/test_money.py::test_currency_and_stray_text_are_stripped` (extend): new rows `("Fr. 19.90", "19.90")`, `("19.90 Fr.", "19.90")`, `("Fr.19.90", "19.90")`, each compared with `== Decimal(expected)`. Each fails today with 1990.
  proves: N1, G1
- `tests/unit/test_money.py::test_currency_and_stray_text_are_stripped` (extend): row `("Fr. 1'299.50", "1299.50")`. Today this gives 129950, so the row shows that apostrophe grouping still works after the abbreviation is removed.
  proves: N1, G2
- `tests/unit/test_money.py::test_currency_and_stray_text_are_stripped` (extend): generic-abbreviation rows `("ca. 19.90", "19.90")` and `("19.90 inkl. MwSt.", "19.90")`. Both fail today. They reject a fix that removes only the literal `Fr.`.
  proves: L122, L131
- `tests/unit/test_money.py::test_currency_and_stray_text_are_stripped` (extend, **pinned**): rows `(".5", "0.5")`, `("$.99", "0.99")`, `("CHF 19.90", "19.90")`, `("Fr. 19.–", "19")` (en dash) and `("19.—", "19")` (em dash). Write the dashes as code points, following the `_GROUPERS` convention. The `.5` row rejects a fix that strips leading or trailing dots. The `$.99` row rejects an abbreviation regex wider than "letters then a dot" (for example any non-digit run then a dot), which would remove `$.` together and give 99. The `CHF` row pins G5.
  proves: G5, L62, L123, L131, L138
- `tests/unit/test_money.py::test_unparseable_input_returns_none` (extend, **pinned**): rows `"Fr."` and `"SFr."`. Each must return `None` and must not raise.
  proves: G4, L118
- Existing `tests/unit/test_money.py::test_lone_dot_with_three_digits_reads_as_decimal` and `test_inference_table` (keep): they run unchanged and stay green. `parse_price("1.299") == Decimal("1.299")` still holds after the abbreviation step is added.
  proves: G5
- `tests/unit/test_money.py::test_module_docstring_documents_abbreviation_row`: asserts that `scrapper_tool._money.__doc__` contains a table line with `Fr. 19.90` and the result `19.90`. The exact-result oracle for that row comes from the expert case "docstring table rows hold when parsed".
  proves: G7
- `tests/unit/test_money.py::test_changelog_has_unreleased_fixed_entry`: reads `CHANGELOG.md` from the repo root (`Path(__file__).parents[2]`). It finds the section by position, not by a literal name: the top section runs from the first line matching `^## \[` to the next line matching `^## \[`. It asserts all of the following:
  - The top heading is `## [Unreleased]` or a version heading, and it is not `## [4.6.1] - 2026-11-28`. This way the test still holds after the next release renames Unreleased.
  - A line `## [4.6.1] - 2026-11-28` is still present somewhere below it, because the file is append-only.
  - The top section contains `### Fixed`, `Fr.`, `Pattern B` and `Pattern C`. That is the L120 statement that Pattern B and Pattern C price output changes.
  proves: G7, L120

#### Expert cases (quality)

- **non-ASCII abbreviation is removed as one unit**: Add a row to `test_currency_and_stray_text_are_stripped`: `parse_price("1 299,50 руб.") == Decimal("1299.50")`, where the escapes spell the ruble abbreviation. Write it with `\u` escapes or `chr()` code points, because the Cyrillic letters are confusables and ruff `RUF001` is enabled (pyproject.toml:311). Today it returns 129950. (catches: An ASCII-only regex such as `[A-Za-z]+\.` passes every draft row (`Fr.`, `SFr.`, `ca.`, `inkl.`, `MwSt.` are all ASCII). It leaves the dot of a non-ASCII abbreviation in the string, so `_decimal_char` (_money.py:121-123) treats that trailing dot as the decimal and returns 129950, the same silent 100x error.)
  proves: L142
  risk: Someone narrows `_ABBREVIATION_RE` from the plan's Unicode class `[^\W\d_]` (L62) to ASCII, and abbreviations in other scripts regress silently.
- **CHANGELOG change is insert-only**: `git diff --numstat main -- CHANGELOG.md` reports 0 deleted lines. Every changed line is an addition above `## [4.6.1] - 2026-11-28`. (catches: `test_changelog_has_unreleased_fixed_entry` checks only that the `[4.6.1]` heading still exists. If the 4.6.1 body or older entries are rewritten or trimmed, it still passes, even though CONTRIBUTING.md:12,52 makes the file append-only (L41, L68).)
  proves: L68
  risk: Released history in CHANGELOG.md is rewritten while the in-repo test stays green.

### zerocents: Add `_expand_zero_cents` for a trailing `.-`/`.--`/`,-`/`,--` marker in `parse_price`, with its docstring row, zero-cents table, sign and unparseable rows, and CHANGELOG row

Existing tests touched by this card: `test_negative_prices_survive`, `test_unparseable_input_returns_none` and `test_a_bare_separator_is_not_a_number` are **extend**. `test_explicit_decimal_sep_overrides_inference` is **keep**. The new explicit-separator test sits next to it.

- `tests/unit/test_money.py::test_fr_zero_cents_marker_is_not_none`: the reproduction test. It asserts `parse_price("Fr. 19.-") == Decimal("19")`. Before the fix it must fail with `AssertionError: assert None == Decimal('19')`.
  proves: N2, G3, L55
- `tests/unit/test_money.py::test_zero_cents_marker_reads_as_whole_amount`: a new parametrized table with rows `("19.-", "19")`, `("19.--", "19")`, `("19,-", "19")`, `("19,--", "19")`, `("Fr. 19.-", "19")`, `("1'299.-", "1299")`, `("1.299,-", "1299")` and `("Fr. 1'299.--", "1299")`, each compared with `== Decimal(expected)`. The `1.299,-` row rejects a fix that deletes the marker: deleting it leaves `1.299`, which gives 1.299, not 1299. The rows for trailing text after the marker come from the expert case.
  proves: N2, G3
- `tests/unit/test_money.py::test_zero_cents_marker_uses_explicit_decimal_sep`: a parametrized table of `(raw, sep, expected)` with rows `("19.-", ",", "19")`, `("19,-", ".", "19")`, `("1.299,-", ",", "1299")` and `("19.-", ".", "19")`. It rejects a rewrite that always uses the marker's own separator, which would turn `("19.-", ",")` into 1900.
  proves: L117, L130, L145
- `tests/unit/test_money.py::test_negative_prices_survive` (extend): the existing `-19.99` and `-1.299,50` assertions stay. Add `parse_price("-19.-") == Decimal("-19")`, so a leading sign is still read when the price also has a marker.
  proves: G4
- `tests/unit/test_money.py::test_unparseable_input_returns_none` (extend, **pinned**): rows `".-"`, `",-"` and `"--"`. Each must return `None`. The existing `"-"` row stays.
  proves: G4, L118
- `tests/unit/test_money.py::test_a_bare_separator_is_not_a_number` (extend, **pinned**): add `parse_price(".-") is None`. The existing `"."` and `","` assertions stay.
  proves: G4, L86
- `tests/unit/test_money.py::test_awkward_marker_input_never_raises`: a parametrized table over `"-.-"`, `"19.-.-"`, `"Fr. .--"`, `"1.299.-"` (out of scope, but must not raise), `"1.299,-"` with `decimal_sep="."` (the contradicting-separator case from L148), and `chr(0x2013)`. No call may raise. `"1.299,-"` with `decimal_sep="."` must be exactly `None`. `"1.299.-"` is the only row whose result is left open (a `Decimal` or `None`). The exact `is None` oracle for the other four rows comes from the expert case "awkward-marker table asserts exact None".
  proves: G4, L148
- `tests/unit/test_money.py::test_module_docstring_documents_zero_cents_row`: asserts that `scrapper_tool._money.__doc__` contains a table line with `19.-` and the result `19`. The exact-result oracle comes from the expert case "docstring table rows hold when parsed".
  proves: G7
- `tests/unit/test_money.py::test_changelog_has_unreleased_fixed_entry` (extend): the top section, found the same way as in abbrev, also matches the regex `\d[.,]-`, for example `19.-`. The bare substring `.-` is not enough, because a `Fr.-style` wording in the abbrev entry already contains it.
  proves: G7, L120

#### Expert cases (quality)

- **zero-cents marker followed by trailing text or whitespace**: Add rows to `test_zero_cents_marker_reads_as_whole_amount`: `("19.- CHF", "19")`, `("19.- Fr.", "19")`, `("19.-  ", "19")` and `("19.-" + chr(0xA0), "19")`, each compared with `== Decimal(expected)`. All four return None today. (catches: In every draft marker row the marker is the last character of the raw input. So an `_expand_zero_cents` that runs on the raw value before `_strip_noise` passes the whole draft table, even though the plan says it runs between `_strip_noise` and `_normalise_separators` (L63). That version returns None for `19.- CHF`, a price written with the currency code after it, which is common in Swiss HTML.)
  proves: L63
  risk: The marker rewrite is placed before noise stripping, and N2 is still broken whenever a currency code, abbreviation or NBSP follows the marker.
- **auto-mode marker keeps its own separator when the other separator groups**: Add the row `("1,299.-", "1299")` to `test_zero_cents_marker_reads_as_whole_amount` with `== Decimal(expected)`. (catches: An `_expand_zero_cents` that always writes `,00` in auto mode passes every draft auto row: `19.-`→`19,00`, `1'299.-`→`1299,00` and `1.299,-`→`1.299,00` all still give the right value. On `1,299.-` it writes `1,299,00`, which `_decimal_char` reads as repeated grouping (_money.py:124-125, 135-136), giving 129900. The plan says auto mode uses the marker's own separator (L63).)
  proves: L63
  risk: A fixed-separator rewrite in auto mode turns a comma-grouped price into 100x its value.
- **awkward-marker table asserts exact None, not just no exception**: In `test_awkward_marker_input_never_raises`, assert `is None` for `"-.-"`, `"19.-.-"`, `"Fr. .--"` and `chr(0x2013)` (en dash alone). Under the plan's anchored, digit-preceded rule (L63), each one reaches `_to_decimal` without being rewritten, or arrives empty, so none of them carries a price. (catches: A row that only checks 'returns a Decimal or None' passes an implementation that turns junk into a fabricated price, for example `Decimal("-0.00")` for `-.-` from a marker regex with no digit lookbehind. It also passes a default value, which L118 forbids. 'Does not raise' is the weakest possible oracle when the plan already determines the result.)
  proves: L118
  risk: A plausible zero or junk price is returned where the contract says 'no signal', and the test stays green.

### v1: Prove both needs through Pattern C's `extract_microdata_price` with `Fr.` and zero-cents rows in `TestPriceCoercion`

Existing tests touched by this card: `TestPriceCoercion::test_glyphs_and_separators_stripped` and `TestPriceCoercion::test_unparseable_returns_none` are **extend**. All existing rows stay unchanged (G5).

- `TestPriceCoercion::test_glyphs_and_separators_stripped` (extend): rows `("Fr. 19.90", Decimal("19.90"))`, `("Fr. 1'299.50", Decimal("1299.50"))`, `("Fr. 19.-", Decimal("19"))` and `("19,-", Decimal("19"))`, run through the real `extract_microdata_price` → `_coerce_decimal` → `parse_price` path. Each asserts `result[0] == expected`.
  proves: N1, N2, G1, G2, G3
  file: tests/unit/test_patterns_c.py
- `TestPriceCoercion::test_swiss_franc_prices_with_chf_currency`: a new parametrized test over `("Fr. 19.90", Decimal("19.90"))` and `("Fr. 19.-", Decimal("19"))`. The HTML uses `<span itemprop="priceCurrency">CHF</span>`. It asserts `result is not None`, `result[0] == expected` and `result[1] == "CHF"`.
  proves: G6, N1, N2, L150
  file: tests/unit/test_patterns_c.py
- `TestPriceCoercion::test_unparseable_returns_none` (extend): rows `".-"` and `"Fr."`. For each, `extract_microdata_price` returns `None` and does not raise.
  proves: G4, G5
  file: tests/unit/test_patterns_c.py


### Expert test cases

#### quality

The tests must show three things. First, the abbreviation rule is generic and covers non-ASCII letters, as the plan decided. Second, the zero-cents rewrite runs after noise stripping and uses the right separator in "auto" mode. Third, the docstring, CHANGELOG and baseline-failure checks can actually fail. The draft already covers the explicit decimal_sep and dash cases well. What remains: substring docstring checks that pass a wrong documented result, "does not raise" rows that should have exact values, and a baseline rule that a `--deselect` would quietly satisfy.

- **docstring table rows hold when parsed**: A new test parses the table in `scrapper_tool._money.__doc__`: the rows between the second and third `===` border lines. It splits each row on two or more spaces, strips the backticks from the Input column, and asserts `parse_price(input) == Decimal(result)` for every row. It also asserts at least 9 rows were parsed (the 7 existing plus 2 new), and that the parsed inputs include `Fr. 19.90` (result `19.90`) and `19.-` (result `19`). (catches: The draft's substring checks pass a docstring row that records the wrong result. `19.90` is a substring of the input `Fr. 19.90`, and `19` is a substring of `19.-`, so a row such as ``Fr. 19.90``  1990 still passes. Parsing the Result column and running each row through `parse_price` checks the documented contract against the code. The row-count assertion stops an empty parse from passing the loop with nothing checked.)
  proves: G7
  risk: The module's written contract table documents a result the code does not return, or the parsing loop checks nothing.
- **baseline failure stays a real failure, not deselected**: For the full `test_command` run, the pytest summary reports exactly `1 failed`, and the only FAILED node id is `tests/unit/test_zz_old_failure.py::test_old_failure_of_the_test_copy`. Also, `git diff main -- tests/unit/test_zz_old_failure.py` is empty, and the diff adds no `--deselect`, `-k`, `ignore`, `skip` or `xfail` aimed at that file in `pyproject.toml`, `conftest.py` or `.github/workflows/ci.yml`. (catches: The draft says 'the only failure is the baseline'. A run with zero failures meets that wording, so adding `--deselect tests/unit/test_zz_old_failure.py` to addopts would make the gate look clean. It would also break the rule that the file is not skipped. The file-level diff check alone misses this, because the deselect lives in a different file.)
  proves: L132
  risk: The gate is 'fixed' by hiding the pre-existing failure, which the user did not ask for (L149).


### Decided by the agent

Decided: G7 is a documentation goal (the docstring rows and the CHANGELOG Unreleased/Fixed block). Should it be checked by a test or left to review? -- Check it with tests: two docstring assertions on `scrapper_tool._money.__doc__`, and one test that reads `CHANGELOG.md` and checks that `## [Unreleased]` sits above `## [4.6.1]` with `### Fixed`, `Fr.` and `.-` between them. That way every goal is cited by a test, as required.

Decided: The full test_command always fails because of tests/unit/test_zz_old_failure.py. -- Treat it as a baseline failure, as plan L132/L149 already decide. Done means the per-card related command is green and this test is the only failure in the full run. The file is not edited, skipped or deleted.

Decided: G4 lists only `-19.99` as a sign case. Should a sign together with a zero-cents marker (`-19.-`) also be tested? -- Add `parse_price("-19.-") == Decimal("-19")` to test_negative_prices_survive. It follows from the anchored rule at L63 and catches a marker rewrite that breaks the leading sign.

Decided: Some rows the experts asked for (`.5`, `CHF 19.90`, the en dash `Fr. 19.–`, the em dash `19.—`, `Fr.`, `.-`) already pass before the fix. -- Keep them and mark them pinned, each named by its plan line (L118, L123, L131, L138, G5). They guard behaviour the plan promises to keep.

Decided: Pattern B also calls parse_price, but the plan's verify card only goes through Pattern C. -- Verify only through Pattern C, as the plan's v1 card and G6 say. Pattern B uses the same `parse_price` call with no `decimal_sep`, so the unit tables cover it.

Decided: The expert case 'docstring table rows hold when parsed' asserts at least 9 rows and that both `Fr. 19.90` and `19.-` are present. It names no card. If it is placed under abbrev, it fails until zerocents adds the `19.-` row, and abbrev cannot be green on its own. -- Place that expert case under the zerocents card, which depends on abbrev, so both docstring rows exist when it first runs. Under abbrev, the per-card check stays `test_module_docstring_documents_abbreviation_row`.

Decided: Should the CHANGELOG test require the literal heading `## [Unreleased]`, or accept any top section above `## [4.6.1]`, so that it survives the next release cut? -- Accept either `## [Unreleased]` or a version heading as the top section, as long as it is not 4.6.1. The expert case 'CHANGELOG change is insert-only' and review confirm that this PR adds `[Unreleased]`.

Decided: L120 asks the CHANGELOG entry to say that Pattern B and Pattern C output changes. Checking for the substrings `Pattern B` and `Pattern C` constrains the wording somewhat (for example, `Pattern B/C` would fail). -- Keep the substring check and write the entry with both names spelled out. The rule is visible in the test, and the wording is cheap to follow.

## Run status

- Date: 2026-12-01
- Run branch: uw/run/fr-price
- Cards: 3 committed
- Harvest: none
- Report: .ultimate-workflow/run/fr-price/report.md
