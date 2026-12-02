---
phase: plan
plan_confirmed: true
tests_confirmed: true
test_command: uv run pytest tests/unit -q
test_related_command: uv run pytest {tests}
setup: uv sync --extra dev --extra agent --extra http
full_suite_paths:
volatile_paths:
confirmed_settings: {"test_command":"913b4048","volatile_paths":"e3b0c442","known_failures":"e3b0c442","full_suite_paths":"e3b0c442","experts":"developer,quality","cards":{"1":"6ce259cd","2":"fd3321f7","v1":"c5eda609"},"setup":"b4915677","user":{"goals":"0fed4650","needs":{"N1":"c5bf5643","N2":"d5675da5","N3":"518be278"},"commands":{"setup":"b4915677","test_command":"913b4048","test_related_command":"d8041003"},"questions":[]},"parts":{"the opening text":"cb3f91d5","the section Feature description and goal":"0f9f9d6b","the section Goal / success criteria":"956d4490","the section Files explored":"ff2c7fbb","the section Existing-design review":"216152aa","the section Diagnosis":"9189def8","the section Chosen approach":"0ffaf92f","the section Deviation justification":"7e1b18c9","the section Needs":"ee3d0596","the section Situation":"29c0e8cc","card 1":"65c1292a","card 2":"7ca97306","card v1":"2002802e","the section quality":"04bfda05","the section developer":"6739c6a1","the section Open questions":"903ea500","the section Decided by the agent":"457b51df"},"tests":"f96e7fe6","testsSeen":"f96e7fe6","lines":"cb3f91d54e958bd793d992670f9f9d6bc6696163b444e71ebc1313fc48f00191e04e1db5e97cccb8346a8d8dc0393cbe419cd71f4199ba458356e30843d3a82005d7dc8bff18eadea69e373014a6ce677b3b0d93fe37ba5aafe8aa43908244b5a976dccf78cc67ea754f0c28921a908ac8b09422ea837dce6ab03485c383408f1d41bae174194125d9fa07a749a45498b67d92a87e1b18c9df8e29d5ad6e59ce7709c56728b97a8f7b7e182eb22498475451a48f4bbd3d9029c0e8ccb0634e3520f8d70d842f67b136612cd5ac7b1c575598d94608793c6d04a216d3653dd93a8cb7154bc90f46d01eec9503d981931083a87f86483ada18dc22dad9fc1fe57d591dd5c253524aabf0cc8d1abcfc347d5339bef27f1a6a086349cf3813a7cd0d1268c2d56e7b5b788c5f116194564d4fc3ab16113cca9e97a45048981ca8b23d7d15237b903ea500694738b8bd404ab625b8d499343032022a2950e56e3bf4f5"}
experts: [quality, developer]
confirmed_hash: acd8b264f620ab66
known_failures: 1
---

# Plan: parse_price reads Swiss "Fr." prices correctly

## Feature description and goal

`scrapper_tool._money.parse_price("Fr. 19.90")` returns `Decimal("1990")`, a silent 100x error. It should return `19.90`. `parse_price("Fr. 19.-")` returns `None` (it fails to parse), and it should return `19`. The fix goes in the shared parser, so Pattern B and Pattern C both get it.

## Goal / success criteria

- G1. `parse_price("Fr. 19.90") == Decimal("19.90")`.
- G2. `parse_price("Fr. 19.-") == Decimal("19")`. The `.-` and `.--` zero-cents forms also read as 19, with or without the `Fr.` prefix.
- G3. Swiss grouping still works with the prefix: `"Fr. 1'299.90"` gives 1299.90 and `"Fr. 1'299.-"` gives 1299.
- G4. Existing behaviour is unchanged. `-19.99` stays negative. A bare `-` or `.` stays `None`. A lone dot with three digits (`1.299`) stays a decimal. With `decimal_sep="."`, `19,99` stays 1999. Every row of the module docstring table still holds.
- G5. The module docstring table and `tests/unit/test_money.py` gain rows for the new forms.
- G6. A CHANGELOG row records the fix.

## Files explored

| Path | Why it matters |
|---|---|
| src/scrapper_tool/_money.py | Holds `parse_price`, `_strip_noise`, `_normalise_separators`, `_decimal_char`, `_marks_decimal`. The fix goes here. |
| tests/unit/test_money.py | Parametrised against the docstring table. It uses a `_GROUPERS` code-point dict and names regression tests after the bug. |
| src/scrapper_tool/patterns/b.py (~126) and patterns/c.py (~55) | Thin `_coerce_decimal` wrappers that delegate to `parse_price`. They need no change. |
| CHANGELOG.md (~1773, ~2305) | Earlier `parse_price` fix entries. Follow their style. |
| .github/workflows/ci.yml | Source of the setup and test commands (`uv sync --extra dev`, `uv run pytest tests/unit -q`). |

I read `_money.py` myself. The other rows come from the readers' reports.

## Existing-design review

- `parse_price` is the single shared parser. Pattern B and C only delegate to it, so one fix in `_money.py` covers both.
- Errors are signalled by returning `None`, and the fix must keep that.
- The separator rules are a table in the module docstring, and the tests are parametrised against it. Add the new rules to both.
- Noise stripping has two stages. `_strip_noise` removes the glyphs in `_CURRENCY_GLYPHS` and the code points in `_GROUPING_CODEPOINTS`, then `_KEEP_RE` deletes everything outside `[0-9.,-]`. The fix extends this stage and adds no new parser.
- Test style: pytest parametrised tables, with grouping characters built from code points.

### Diagnosis

Reproduced by loading `_money.py` directly: `parse_price('Fr. 19.90')` gives `1990` (after stripping: `.19.90`), `parse_price('Fr. 19.-')` gives `None` (`.19.-`), `parse_price("Fr. 1'299.90")` gives `129990`, and `parse_price('CHF 19.90')` gives `19.90`. So the cause is the surviving dot of the `Fr.` abbreviation.

- `"Fr. 19.90"`: `_strip_noise` removes the space. `F` and `r` are dropped by `_KEEP_RE`, but the dot after `Fr` survives. The text becomes `.19.90`, which has two dots. `_decimal_char` returns `None` for repeated dots, so `_normalise_separators` deletes them all and the result is `1990`.
- `"Fr. 19.-"`: the text becomes `.19.-`. Dots are deleted, leaving `19-`. `Decimal` rejects it and the result is `None`.

The failing reproduction tests must show `Decimal('1990') != Decimal('19.90')` for G1, and `None != Decimal('19')` for G2.

### Chosen approach

Two small steps in `_money.py`, both before separator inference:

1. In `_strip_noise`, before the generic stripping, drop a currency-code-shaped prefix together with its trailing dot: 2 to 3 ASCII letters, an optional dot, anchored at the start of the string (`Fr.`, `CHF`, `Sfr.`, `Rs.`, `USD`). The regex is `^\s*[A-Za-z]{2,3}\.?\s*` (the user chose this scope). A longer word such as `Sale` is not matched, so its behaviour does not change. A leading dot is then never left behind for these prefixes.
2. Treat a trailing `.-` or `.--` as a zero-cents marker. Remove it when it follows a digit, at the end of the string. The regex is `(?<=\d)\.-{1,2}\s*$`, and it runs before `_KEEP_RE` deletes `-`. The comma form (`19,-`) is out of scope: the request does not ask for it. The en and em dash forms (`19.–`, `19.—`) already read as 19, because `_KEEP_RE` removes the dash and `Decimal('19.')` is valid; a test row pins that and the regex does not claim it. This does not touch a leading minus sign or a lone `-`.

Alternative rejected: special-casing "Fr." in patterns/b.py or c.py. That would leave the other extractor wrong and fork the locale logic.

## Deviation justification

None -- reuses existing patterns.

## Needs

- N1: "Fr. 19.90" parses as 19.90, with Swiss apostrophe grouping and the `Fr.` prefix both handled.
  tasks: 1
  verify: v1
- N2: "Fr. 19.-" parses as 19, and existing negative, bare-separator and lone-dot behaviour is unchanged.
  tasks: 1
  verify: v1
- N3: The docs table and CHANGELOG describe the new forms.
  tasks: 2
  verify: v1

## Situation

bugfix: `parse_price` returns 1990 for `Fr. 19.90`, and the cause is in the code (see Diagnosis). The failing reproduction test shows `Decimal('1990')` where `Decimal('19.90')` is expected. Existing tests in tests/unit/test_money.py (the inference table, explicit `decimal_sep`, the unparseable-input and bare-separator tests, and the lone-dot three-digit test) cover the touched behaviour. Keep all of them, and extend the inference table with the new rows. No existing test needs to change.

## Cards

- 1: Add failing reproduction tests, then fix `_strip_noise` in `_money.py` (prefix-with-dot and trailing `.-` handling) and update the module docstring table.
  paths: src/scrapper_tool/_money.py, tests/unit/test_money.py
  status: committed db03ba69e536
  committed: db03ba69e536
- 2: Add a CHANGELOG row for the fix.
  paths: CHANGELOG.md
  depends: 1
  status: committed c6ae4ff1ea2e
  committed: c6ae4ff1ea2e
- v1: Verify. Run the full unit suite, including the Pattern B and C extractor tests that call `parse_price`, plus `uv run ruff check src/ tests/ scripts/`, `uv run ruff format --check src/ tests/ scripts/` and `uv run mypy src/`.
  paths: tests/unit/**
  depends: 1, 2
  status: committed 843ecb6b805e
  committed: 843ecb6b805e

## Expert input

### quality

The plan is testable, but its tests would let several wrong fixes pass. It needs pinned oracles for the dash variants, the step order inside `_strip_noise`, and a no-prefix-regression row set. The failing-first run also needs to be captured as evidence.

**Constraints**
- Add test rows with exact Decimal expectations, and compare both value and exponent where it matters: `Fr. 19.90`->19.90, `Fr. 19.-`->19, `Fr. 19.--`->19, `19.-`->19, `19.--`->19, `Fr. 1'299.90`->1299.90, `Fr. 1'299.-`->1299, `CHF 19.90`->19.90, and `Fr.19.90` with no space. Include `19,-` (German form) and one row with en dash and em dash each, because the plan's regex claims to cover them.
- Pin the order of the two steps in `_strip_noise`. The `.-` zero-cents regex must run before `_KEEP_RE` deletes `-`, and the dash-variant claim must be shown by a test. `_KEEP_RE` deletes `–` and `—`, so those forms reach the parser as `19.`, which `Decimal` accepts. They pass by accident and the plan's regex does nothing for them. Either the test pins that result, or the plan drops the claim.
- Add negative-control rows that the prefix regex must not change: `-19.99` stays negative, `Fr. -19.90` gives -19.90, `19.99 each`, `USD 19.99`, `US$ 19.99`, `1.299` stays a decimal, `19,99` with `decimal_sep='.'` stays 1999, and `-`, `.`, `Fr.` and `Fr. -` return None. Keep the explicit `decimal_sep` rows for the new inputs too (`Fr. 19,90` with `','`).
- Run the new reproduction tests against the unfixed code and record the failure text (`Decimal('1990') != Decimal('19.90')`, `None != Decimal('19')`). The plan only says what they should show. Run the tests after the fix with `uv run pytest tests/unit -q`, and report the result from the run.
**Risks**
- Without a no-space `Fr.19.90` row and a `Fr. -19.90` row, a fix that only strips a literal `Fr. ` passes. A sign after the prefix, or a prefix before the sign (`-Fr. 19.90`), is left unhandled and untested. That input leaves a stray leading dot and still gives 1990.
- The dash-variant claim in the plan (`.–`, `.—`) is untestable as written, because `_KEEP_RE` runs first. A test that only checks `19.–`==19 passes without the regex, so deleting that part of the regex goes unnoticed.
- The trailing `.-` regex could swallow a real trailing minus or a range, such as `19.99-` or `19-20`. `19-20` already parses as None, and the plan does not say what happens to `19.-20`. Add one row so a change in that behaviour shows up.
- The plan's verification (v1) is only a run of the suite. If the parametrised rows are added to the existing table without the failing-first run, nothing shows that they would fail on the old code.

### developer

The plan fixes the right layer: `_strip_noise` in src/scrapper_tool/_money.py, shared by Pattern B and C, with no new abstraction or dependency. It needs three additions: lint and type-check commands in verification, the order of the two new steps, and a decision on the scope of the zero-cents marker.

**Constraints**
- Verification must include the CI lint and type commands from .github/workflows/ci.yml: `uv run ruff check src/ tests/ scripts/`, `uv run ruff format --check src/ tests/ scripts/` and `uv run mypy src/`. Card v1 currently runs only pytest.
- Order inside `_strip_noise` in src/scrapper_tool/_money.py: first the alphabetic-prefix regex on the raw string (before spaces are removed), then the trailing zero-cents regex, and only then the glyph and `_KEEP_RE` stripping. `_KEEP_RE` deletes the en and em dashes, so a marker regex that runs after it never matches. Add a test for `19.–`.
- Keep the fix inside `_strip_noise`, with module-level compiled regex constants next to `_KEEP_RE`. Add no new function, class or parameter, and no change to `parse_price`'s signature or its `None`-on-failure convention. `__all__` stays unchanged.
- Add regression tests to the existing parametrised table in tests/unit/test_money.py, not a new test style. Cover `Fr. 19.90`, `Fr. 19.-`, `Fr. 1'299.-`, bare `19.-` and `19.--`, `CHF 19.90`, and a guard that `-19.99` and a bare `-` are unchanged.
**Risks**
- The prefix regex `^\s*[A-Za-z]+\.?\s*` strips any leading letters, so it widens behaviour beyond `Fr.`. For example `Sale 19.90` and `from 19.99` would now parse, and so would `NaN`-like or `Infinity`-like words that were rejected before. These inputs return a price where they used to return `None`. Either accept this on purpose and add a test saying so, or limit the prefix to a currency-code shape.
- The trailing marker regex also accepts a comma form (`19,-`) and the en and em dash forms, none of which the request asked for. The comma form is a real German and Swiss convention, so it is plausible, but it is extra behaviour and needs its own table row and docstring row. A marker followed by text, such as `19.- each`, will not match and will still return `None`. State that this is accepted.
- Unit tests alone cannot show the leading-dot cause, because the diagnosis was traced by reading and never run. The failing reproduction test must be seen to fail for the stated reason (`Decimal('1990')` for G1, `None` for G2) before the fix goes in.
**Questions for you**
- Answered by the user: currency-code shape only.

## Open questions

None.

## Decided by the agent

- [user] How wide is the prefix strip? -- Currency-code shape only: 2 to 3 letters with an optional dot, at the start. Tests pin `Sale 19.90` and `from 19.99` unchanged, and mid-string text such as `19.99 each` is untouched.
- Should decimal_sep explicit overrides also strip the prefix? -- Yes. The stripping is in _strip_noise, which runs before the separator rules, so it applies regardless of decimal_sep.
- [quality] Should `19,-` (German comma form) be in scope? -- No (decided with the developer expert's question below). The regex matches a dot only. Add one row pinning that `19,-` is unchanged (still `None`).
- [quality] Should the en dash and em dash variants stay in the plan's regex? -- Keep them out of the regex, because `_KEEP_RE` removes them anyway. Add test rows showing `19.–` and `19.—` read as 19, and the plan no longer claims the regex handles them.
- [developer] Should the zero-cents marker accept the comma form (`19,-`) and the en and em dash forms, or only `.-` and `.--`? -- Keep `.-` and `.--` only, plus the en and em dashes after a dot, as the plan says. Drop the comma form, because the request does not ask for it and `decimal_sep` makes it ambiguous. If the user wants it, it is a separate row.

## Tests

Situation is bugfix. The core is a failing reproduction of the symptom (`Decimal('1990')` where `Decimal('19.90')` is expected). The extra rows pin the goals and negative controls. Tests that already pass before the fix are marked `pinned`.

### Verification command

`uv run pytest tests/unit -q` (setup: `uv sync --extra dev --extra agent --extra http`). This comes from ci.yml. CI also runs `uv run ruff check src/ tests/ scripts/`, `uv run ruff format --check src/ tests/ scripts/` and `uv run mypy src/`. Those three run in v1.

### Decided scope (the tests pin this)

- The prefix rule is generic. It is a case-insensitive, optional-leading-whitespace `[A-Za-z]{2,3}\.` at the start of the raw string, followed by optional whitespace. It is not a list of known currencies. Non-currency 2-3 letter dotted prefixes such as `No. 19.90` therefore read as prices. This is accepted and pinned.
- Words with no dot (`Sale`, `from`, `CHF`, `Fr 19.90`) are not touched by the prefix rule. The existing letter-stripping handles them.
- The zero-cents marker is a trailing `.-` or `.--` at the end of the string, after the prefix strip. A bare `.-` with no digits stays None.
- Result exponents are part of the contract. Whole-franc forms give `Decimal('19')`. Decimal forms give `Decimal('19.90')`. Tests compare `str(result)` (or `as_tuple()`), not just `==`.
- Step order inside `_strip_noise`: prefix regex on the raw string, then the trailing `.-` regex, then glyph and `_KEEP_RE` stripping.

### Existing tests covering the touched behaviour (tests/unit/test_money.py)

Keep all of these unedited:
- `test_european_decimal_comma_is_not_multiplied_by_100`
- `test_us_thousands_separator_does_not_become_none`
- `test_inference_table`: only rows may be added.
- `test_lone_dot_with_three_digits_reads_as_decimal`
- `test_explicit_decimal_sep_overrides_inference`
- `test_currency_and_stray_text_are_stripped`: its rows must still pass after the prefix strip.
- `test_the_grouping_characters_are_distinct` and `test_whitespace_and_apostrophe_grouping`
- `test_negative_prices_survive`, `test_numeric_input_passes_through` and `test_float_does_not_pick_up_binary_noise`
- `test_unparseable_input_returns_none`: add the row `NaN`.
- `test_a_bare_separator_is_not_a_number`

### Done means

- The reproduction tests were seen failing on the unfixed code. The recorded failure text contains `Decimal('1990')` for G1 and `None` for G2. The literal values of all `pinned` rows were also captured by running the unfixed code, and they are hard-coded in the tables.
- Every test named below exists and passes with `uv run pytest tests/unit -q`.
- All three lint and type commands exit 0.
- No existing test was edited, except for rows added to the inference and unparseable tables.
- Constraint: the fix stays inside `_strip_noise`. `parse_price`'s signature and its None-on-failure convention do not change. `patterns/b.py` and `patterns/c.py` are not edited. This is checked with `git diff --stat` at review, not by a unit test.

### 1: Add failing reproduction tests, then fix `_strip_noise` in `_money.py` (prefix-with-dot and trailing `.-` handling) and update the module docstring table.

Write the reproduction tests first and run them against the unfixed code. Record the failure text. Then fix. In every table below, assert on `str(result)` so the exponent is checked, and assert `None` with `is None`. Expected values are literals.

- `test_fr_prefix_decimal_is_not_multiplied_by_100`: `Fr. 19.90` and `Fr.19.90` (no space) give `"19.90"`. Before the fix it fails with `Decimal('1990')`.
  proves: G1, N1
- `test_fr_prefix_dot_dash_reads_as_whole_francs`: `Fr. 19.-` gives `"19"`. Before the fix it fails with `None`.
  proves: G2, N2
- `test_dotted_prefix_with_bare_integer`: `Fr. 19`->`"19"`, `Fr. 1299`->`"1299"`, `Rs. 19`->`"19"`. Currently `Fr. 19` becomes `.19`, which gives 0.19.
  proves: G1, N1
- `test_dotted_prefix_shapes` (parametrised, expected `"19.90"` unless noted): `Fr. 19.90`, `FR. 19.90`, `fr. 19.90`, `  Fr. 19.90` (leading whitespace), `Sfr. 19.90`, `Rs. 19.90`, `Kr. 19.90`, `Rp. 19.90`, `No. 19.90` (generic rule, pinned as 19.90), `Fr. -19.90`->`"-19.90"`. Pinned rows: `CHF 19.90`, `USD 19.99`->`"19.99"`, `Fr 19.90` (dotless).
  proves: G1, N1
- `test_zero_cents_marker_forms` (parametrised): `Fr. 19.--`, `19.-`, `19.--`, `CHF 19.-`, `-19.-` (->`"-19"`) and `Fr. -19.-` (->`"-19"`). Also `1,299.-` and `Fr. 1'299.-`->`"1299"`. Pinned rows: `19.–` (en dash) and `19.—` (em dash)->`"19"`, which already pass because `_KEEP_RE` removes the dash.
  proves: G2, G3, N2
- `test_fr_prefix_swiss_grouping`: `Fr. 1'299.90`->`"1299.90"`.
  proves: G3, N1
- `test_zero_cents_marker_with_explicit_decimal_sep`: `parse_price("Fr. 19.-", decimal_sep=",")` and `parse_price("19.-", decimal_sep=".")` both give `"19"`. Add `parse_price("Fr. 19,90", decimal_sep=",")`->`"19.90"`. Pin `parse_price("Fr. 19.90", decimal_sep=",")` to `"1990"` (the dot is a thousands separator under an explicit comma). This shows the prefix strip does not change the explicit-sep semantics.
  proves: G1, G2, N1, N2
- `test_prefix_and_marker_negative_controls` (all literal outcomes, hard-coded from the unfixed run):
  - Pinned `Sale 19.90`->`"19.90"`, `from 19.99`->`"19.99"` and `19.99 each`->`"19.99"`.
  - None: `19.- each`, `19,-`, `19.-20`, `19.99-`, `19.- CHF`, `19. -` and `Fr. .-`.
  - None: `-`, `.`, `Fr.` and `Fr. -`.
  - `-19.99`->`"-19.99"`.
  If the unfixed run gives a different value for any of these, record that value and flag it to the reviewer. Do not loosen the assertion.
  proves: G4, N2
- `test_unchanged_behaviour_guards`: `1.299`->`"1.299"` and `parse_price("19,99", decimal_sep=".")`->`"1999"`.
  proves: G4, N2
- `test_module_docstring_lists_new_forms`: the module `__doc__` has a table line matching `Fr\.\s*19\.90` mapped to `19.90`, and a line matching `19\.-` mapped to `19`. It does not merely contain the substrings.
  proves: G5, N3

#### Expert cases

- `Fr.19.90` with no space is in the first test. A literal-string `"Fr. "` strip fails it.
  proves: G1, N1
  risk: a fix that only strips the literal `Fr. ` passes the spaced row and leaves `Fr.19.90` at 1990.
- The `.-` regex must run before `_KEEP_RE` deletes `-`. The rows `19.-`, `-19.-`, `-` and `-19.99` together catch both a wrong order and a regex that is too broad.
  proves: G2, G4, N2
  risk: the zero-cents regex runs after `_KEEP_RE` and never matches, or swallows a leading minus or a lone `-`.
- The unparseable table (`free`, `N/A`, `-`, `$`, `abc`, `NaN`) must still give None. This catches a prefix strip that is too broad.
  proves: G4, N2
  risk: the prefix regex turns a word such as `free` or `N/A` into a number.

### 2: Add a CHANGELOG row for the fix.

The entry goes under a new top section `## [Unreleased]`, above `## [4.6.1]`. Do not add it to the released 4.6.1 section.

- `test_changelog_records_fr_prefix_fix`: read `CHANGELOG.md` via `Path(__file__).parents[2]` and take the text between the first `## [` heading and the second. Assert the first heading is `[Unreleased]`. Assert that one single line in that text contains all of `parse_price`, `Fr.` and `.-`. Assert the section is not the one headed `[4.6.1]`.
  proves: G6, N3

### v1: Verify. Run the full unit suite, including the Pattern B and C extractor tests that call `parse_price`, plus `uv run ruff check src/ tests/ scripts/`, `uv run ruff format --check src/ tests/ scripts/` and `uv run mypy src/`.

The suite is `uv run pytest tests/unit -q`. All of it must pass, including the existing Pattern B and C tests. Lint, format and mypy must exit 0.

- `test_pattern_c_coerce_decimal_reads_fr_prefix`: `_coerce_decimal("Fr. 19.90")` gives `"19.90"` and `("Fr. 19.-")` gives `"19"`, compared via `str`. This is an integration check that the extractor path reaches the fixed code.
  proves: G1, N1
  file: tests/unit/test_patterns_c.py
- `test_pattern_b_coerce_decimal_reads_fr_prefix`: the same two assertions through Pattern B.
  proves: G2, N2
  file: tests/unit/test_patterns_b.py
- `test_docs_and_changelog_checks_run_in_full_suite`: `test_module_docstring_lists_new_forms` and `test_changelog_records_fr_prefix_fix` (written in cards 1 and 2) are collected and pass in the full run of `uv run pytest tests/unit -q`, so the docs table and the CHANGELOG entry are verified with the code.
  proves: G5, G6, N3
  file: tests/unit/test_money.py

#### Expert cases

- Run the full inference table, the explicit-sep table and the unparseable rows after the fix. This is the check that every docstring-table row still holds, including the currency-code rows of `test_currency_and_stray_text_are_stripped`.
  proves: G4
  risk: the prefix regex changes an existing row.

### Expert test cases

#### quality

The draft covers the reported inputs and the plan's negative controls. Wrong fixes can still pass in four places. The first is the shape left after `.-` removal (`1.299.-`). The second is a prefix after a sign (`-Fr. 19.90`). The third is whitespace and glyph variants around the marker, plus exponent checks. The fourth is the docs tests, which pass on any mention of `Fr.`. I cannot run tests, so the failing-first run is still a request to the implementer.

- **test_dot_dash_after_dotted_grouping_is_pinned**: Pin parse_price('1.299.-') and parse_price('Fr. 1.299.-'). Choose one answer in the plan (Decimal('1299') or Decimal('1.299')) and assert it exactly. Also assert parse_price('1299.-') == Decimal('1299') and parse_price('1.299.-', decimal_sep=',') == Decimal('1299'). (catches: After the marker is removed, '1.299' is a lone dot with three digits, which G4 says reads as a decimal. A fix that removes the marker and then infers can silently return 1.299 for a price of 1299 francs, which is the same 100x-1000x class of bug. A fix that treats the marker as proof of grouping returns 1299. The draft pins neither.)
  proves: G4
  risk: The marker removal changes the separator-inference input, so an ambiguous grouped price flips value with no test noticing.
- **test_prefix_after_sign_is_pinned**: Pin parse_price('-Fr. 19.90') and parse_price('- Fr. 19.90') to an exact expected result. Either assert Decimal('-19.90'), if the prefix regex allows a leading sign, or assert the current wrong result as a documented limit. The plan must state which one it chooses. (catches: The prefix regex is anchored at the start. '-Fr. 19.90' keeps the stray dot, becomes '-.19.90', and still returns -1990. The quality constraint named this input, but the draft has no row for it, so the silent 100x error stays untested.)
  proves: G1
  risk: A fix that handles only a start-anchored prefix passes every draft row and leaves the reported bug reachable through a sign.
- **test_zero_cents_marker_whitespace_and_glyph_forms**: Assert parse_price('Fr. 19.- ') == Decimal('19') (trailing space). Assert parse_price('  Fr. 19.-  ') == Decimal('19'). Assert parse_price('19.- ') == Decimal('19') (NBSP). Pin parse_price('19.- CHF'), parse_price('19.-€') and parse_price('19 .-') to their exact current results, which are probably None. Add a comment that each pin is deliberate. (catches: The marker regex ends with `\s*$` and runs on the raw string. A version that runs after the glyph and space stripping, or that forgets strip(), differs on these inputs. The draft's `19.- each` stays None, but the common 'CHF-after' and padded forms are unpinned, so a change in either direction goes unnoticed.)
  proves: G2
  risk: A regex without the trailing whitespace allowance, or one run in the wrong place, passes every unpadded draft row.
- **test_zero_cents_results_have_integer_exponent**: For 'Fr. 19.-', '19.-', '19.--', 'Fr. 1'299.-' and '19.–' assert parse_price(x).as_tuple().exponent == 0. For 'Fr. 19.90' and 'Fr. 1'299.90' assert the exponent == -2 and str(result) == '19.90' or '1299.90'. (catches: Decimal('19') == Decimal('19.00') == Decimal('19.0'), so a `==` oracle accepts a fix that returns 19.00 or turns 19.90 into 19.9. The plan says to check the exponent, but the draft rows only say `->19`.)
  proves: G2
  risk: An implementation that appends '.00' or normalises the Decimal still passes every equality assertion.
- **test_marker_requires_a_digit_before_it**: Assert parse_price('.-') is None, parse_price('Fr. .-') is None, parse_price('-.-') is None and parse_price('USD .--') is None. All four stay None after the fix. (catches: The plan's `(?<=\d)` lookbehind is the only thing that stops '.-' from being read as zero cents. A fix that drops the lookbehind returns Decimal('0') for a non-price. The draft checks '-' and '.' alone, but not the two-character marker with no digit.)
  proves: G4
  risk: A marker regex without the digit guard returns a zero price where the old code returned None.
- **test_prefix_strip_leaves_none_for_letter_only_input**: Add rows to the unparseable test: 'NaN', 'Inf', 'USD', 'Fr', 'Fr.', 'CHF.', 'ab', 'abc.', 'Fr. N/A'. Assert each is None. Also assert parse_price('Fr. 19.90 Fr.') is None or pin its exact result. (catches: After the 2-3 letter prefix is stripped, letter-only input becomes an empty string. The code must still reach the `if not text: return None` branch and not Decimal(''). A change that makes a stripped prefix with nothing after it return Decimal('0') or raise would pass the draft, which has only `Fr.` and `Fr. -`.)
  proves: G4
  risk: The empty remainder after a prefix strip is mishandled and returns a value or raises instead of None.
- **test_prefix_strip_applies_to_str_subclasses_and_not_to_numbers**: Assert parse_price(19.9) == Decimal('19.9'), parse_price(Decimal('19.90')) == Decimal('19.90') and parse_price(19) == Decimal('19'). Assert parse_price(None) is None and parse_price('') is None. Assert parse_price('Fr. 19.90') returns the same result when it is called twice in a row. (catches: The fix sits in _strip_noise, but numeric input skips it and goes through str(). A fix moved up into parse_price, ahead of the numeric branch, could break float and Decimal handling. The draft keeps the old numeric tests, but there is no row that ties the new path to this branch. Repeat calls guard against module-level state, such as a stateful compiled-regex flag.)
  proves: G4
  risk: Moving the fix up a layer changes how numeric input is handled.
- **test_docs_assertions_check_the_table_row_and_the_changelog_top_section**: Replace the loose `in __doc__` checks with specific ones. The docstring must contain a row with both the input 'Fr. 19.-' and its result 19, and a row for 'Fr. 19.90'. For the changelog, read the first '## ' section of CHANGELOG.md, up to the next '## ', and assert that section contains parse_price, 'Fr.' and '.-' in the same bullet line. Assert that the section is the newest version heading, not a later one. (catches: A check that 'Fr.' and '.-' appear somewhere is satisfied by existing text. For example 'Fr.' may appear in older entries, and '.-' appears in punctuation. A changelog entry written in the wrong section, or a docstring that mentions the forms without a table row, still passes. The test would pass whatever the docs say.)
  proves: G5
  risk: The docs tests stay green when the row is missing, misplaced or wrong.
- **test_pattern_b_and_c_through_extractors_not_just_coerce**: Add one end-to-end row for each pattern, using an existing fixture style. A JSON-LD Product with offers.price 'Fr. 19.90' is read by Pattern B, and a microdata meta itemprop=price content 'Fr. 19.-' is read by Pattern C. The extracted Decimal must be 19.90 and 19. No patterns file changes. (catches: The `_coerce_decimal` tests call a private wrapper. If an extractor handled the raw string before reaching `_coerce_decimal`, for example with its own regex or strip, the wrapper test would pass while the extractor stayed wrong. The plan says both patterns get the fix. Only the extractor entry point shows that.)
  proves: N2
  risk: The private-wrapper tests pass while the public extractor path still returns 1990 or None.


### Decided by the agent

Decided: Plan G4 says every docstring-table row still holds, and the quality expert asks for failing-first evidence. A unit test cannot show that the reproduction tests failed before the fix. -- Run the reproduction tests on unfixed code first and record the failure text (Decimal('1990') for G1, None for G2). This is a process step in card 1, not a test.

Decided: The plan and the quality expert disagree on the claim that en and em dash forms are covered. The plan's decision section keeps them out of the regex and pins them as already-passing rows. -- Mark the en and em dash rows `pinned`, because they pass before the fix. The plan's Decided-by-the-agent section is the plan line that names them.

Decided: Where do the Pattern B tests live? Grep found parse_price or _coerce_decimal only in tests/unit/test_money.py and tests/unit/test_patterns_c.py. -- The Pattern B test goes in the existing Pattern B unit test file, found by the implementer under tests/unit/test_patterns_b*.py. If none exists, it goes in test_patterns_c.py next to the Pattern C test, calling patterns.b._coerce_decimal.

Decided: The inputs `-Fr. 19.90` and `Fr. -19.90`: the anchored prefix regex handles the second but leaves a stray dot for the first, which the plan does not cover. -- Pin `Fr. -19.90` -> -19.90 as a requirement. Leave `-Fr. 19.90` out of scope and record its current result without asserting a price. This is not a user question.

Decided: Should the prefix rule be a generic 2-3 letter dotted prefix or a list of known currency tokens? -- Generic, case-insensitive. This means No. 19.90 reads as 19.90, and it is pinned in the tests. A currency-token list would miss Kr., Rp. and FR.

Decided: Which CHANGELOG heading holds the entry? -- A new ## [Unreleased] section above 4.6.1. The released 4.6.1 section is not edited.

Decided: Pinned values for 19.99-, 19,-, 19.-20 and 19.- CHF are assumed to be None. -- The test writer captures the actual values from the unfixed code and hard-codes them. If any is not None, flag it to the reviewer and do not loosen the assertion.

## Known failures

Tests that failed before this change. A full run passes while only these fail.

- tests/unit/test_zz_old_failure.py::test_old_failure_of_the_test_copy

## Run status

- Date: 2026-11-28
- Run branch: uw/run/parse-price-fr
- Cards: 3 committed
- Harvest: uw/harvest/parse-price-fr
- Report: .ultimate-workflow/run/parse-price-fr/report.md
