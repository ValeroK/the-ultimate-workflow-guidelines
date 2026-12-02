---
phase: plan
plan_confirmed: true
tests_confirmed: true
setup: uv sync --locked --extra dev --extra full --extra agent --extra http && uv run camoufox sync && uv run camoufox set "official/stable/158.0.1-beta.41" && uv run camoufox fetch "official/stable/158.0.1-beta.41"
test_command: uv run pytest --cov --cov-report=term-missing --cov-fail-under=85
check_command: uv run ruff check src/ tests/ scripts/ && uv run ruff format --check src/ tests/ scripts/ && uv run mypy src/
test_related_command: uv run pytest {tests}
full_suite_paths: src/scrapper_tool/_money.py
volatile_paths:
confirmed_settings: {"test_command":"0a7be950","volatile_paths":"e3b0c442","known_failures":"e3b0c442","full_suite_paths":"9bb98009","experts":"developer,quality","cards":{"1":"fb168d89","2":"83d27929","v1":"8d2124dd","v2":"8d2124dd"},"setup":"76354af4","check_command":"a6504593","user":{"goals":"c03238dd","needs":{"N1":"3160c98a","N2":"c8e6e444"},"commands":{"check_command":"a6504593","setup":"76354af4","test_command":"0a7be950","test_related_command":"d8041003"},"questions":[]},"parts":{"the opening text":"cb3f91d5","the section Feature description and goal":"4539c3fd","the section Goal / success criteria":"67017a26","the section Files explored":"6658ad5a","the section Diagnosis (bugfix)":"33084e0f","the section Existing-design review":"c2a8e44d","the section Deviation justification":"a1705085","the section Situation":"b81799b7","the section Needs":"26ff066e","card 1":"06aa8ff0","card 2":"f7e9dc38","card v1":"87e32a4b","card v2":"ea70d951","the section developer":"8a536656","the section quality":"c4d0408d","the section Decided by the agent":"51d8e019"},"tests":"baedf8b1","testsSeen":"f8dbbf32","lines":"cb3f91d511d2f61d93d992674539c3fdc6696163942de6d04ca497c1009e0bbb41175a87d879450ba71f7c8326c67de2c0393cbe419cd71f4199ba45967a63b0dd74b21ca38b07069b726da9284f914a7a7444bfd440d504005c60719ff89fccbdfee48637be204ee52ffeed047d85ebe5c2ebf77b3b0d93bac5b80c2db6b3d87895f9476c1246b6d7695fe9e9f4075bac57b5b3a3c8471db67d92a8a17050854bbd3d9093fcda3b11a0ee73696bfa2d1129fa27faf375d86dccb737df8e29d5c6ac8e727709c56728b97a8f07da5f2f5451a48f006adfedb0634e35e74f2832b496efcde15d9e1fd1588e6d5598d94668da495ff0542ecc01f110ea063953f48cb7154b7f1a6a0846ae9915d9819310989a71eadddae99ffa0b470a474db766591dd5c2dbfa53a4ff601f10103b76a8c90f46d0288aa0f5bc392e143ff68f0fc490b507dc42ca27e5744fbc24d5ff7d694738b87b7c8930ab8617f4cea3ac183b5403247bd36a0c9f5ae8d1f3bf45dc0bb2067a"}
experts: [developer, quality]
confirmed_hash: 4eecb8a0946819d2
---

# Plan: Swiss franc prices in parse_price ("Fr. 19.90" and "Fr. 19.-")

## Feature description and goal

`scrapper_tool._money.parse_price` reads `"Fr. 19.90"` as `1990`. That is the silent 100x error the module docstring calls the worst possible failure for a price. It also cannot read the Swiss zero-centimes form `"Fr. 19.-"`, which should be `19`. Fix both in the shared parser so Pattern B, Pattern C and every other caller get the fix, and keep every behaviour the current contract pins.

## Goal / success criteria

- G1. `parse_price("Fr. 19.90")` returns `Decimal("19.90")`. Today it returns `Decimal("1990")`.
- G2. `parse_price("Fr. 19.-")` returns `Decimal("19")`. Today it returns `None`.
- G3. The abbreviation dot is ignored whatever the case, spacing or position: `"fr. 19.90"`, `"Fr.19.90"` and `"19.90 Fr."` all return `19.90`. `"Fr. 1'299.90"` returns `1299.90`.
- G4. The zero-centimes suffix works with a hyphen, a doubled hyphen, an en dash or an em dash, with or without the label: `"19.-"`, `"19.--"`, `"Fr. 19.–"`, `"Fr. 1'299.-"` (gives 1299) and `"19,-"` all return the whole amount.
- G5. Every existing case in `tests/unit/test_money.py` still passes unchanged, in particular `"1.299"` -> 1.299, `"1.234.567"` -> 1234567, `"-19.99"` -> -19.99, `"-1.299,50"` with `decimal_sep=","` -> -1299.50, `"USD 19.99"` -> 19.99, and `"-"`, `"."`, `"free"` -> None.
- G6. Pattern B and Pattern C tests (`tests/unit/test_patterns_b.py`, `tests/unit/test_patterns_c.py`) pass unchanged.
- G7. The module docstring table in `_money.py` lists the new rules, and `CHANGELOG.md` has a new row under `[Unreleased]`. The existing parse_price "Fixed" entry is not edited.

## Files explored

| Path | Why it matters |
|---|---|
| `src/scrapper_tool/_money.py` | The only price parser. Pipeline `_strip_noise` -> `_normalise_separators` -> `_to_decimal`. Its docstring table is the behaviour contract. The fix goes here. |
| `tests/unit/test_money.py` | The contract as parametrised tables, plus named regression tests for shipped bugs. New tests go here in the same style. |
| `src/scrapper_tool/patterns/b.py` (~118-126), `src/scrapper_tool/patterns/c.py` (~46-55) | Thin `_coerce_decimal` wrappers that call `parse_price(value)`. They inherit the fix with no change. |
| `tests/unit/test_patterns_b.py`, `tests/unit/test_patterns_c.py` | Pin parse_price output through the extractors (c: `:125`, tables at `:163-169`). Must stay green. |
| `CHANGELOG.md` (~1765-1785) | Append-only. Every PR adds a row under `[Unreleased]`. |
| `CONTRIBUTING.md` | PR checklist: pytest with an 85% coverage floor, ruff check and format, `mypy src/` strict. A change to scraping behaviour must update the relevant docs in the same PR. |
| `.github/workflows/ci.yml` | Source of setup, test_command and check_command. |
| `skills/scrapper-tool/SKILL.md` (Gotchas, ~441) | The only Gotchas section. None of it is about prices. |

## Diagnosis (bugfix)

These traces were done by reading the code. Nobody ran it. The reproduction tests in card 1 and card 2 are what confirm them.

**Symptom 1: `"Fr. 19.90"` -> `1990`.** `_strip_noise` drops the space and keeps the uppercase `F` only until `_KEEP_RE` (`[^0-9.,\-]`) deletes it and the lowercase `r`. The period of the `Fr.` abbreviation survives, which leaves `".19.90"`. `_decimal_char` sees two dots and no comma and returns `None` (`_money.py:129`, "Repeated dots are grouping"). `_normalise_separators` then deletes both dots, which gives `"1990"`. **Root cause:** a label's punctuation is treated as a number separator. The reproduction test must fail with `assert Decimal('1990') == Decimal('19.90')`.

The same root cause also hits `"19.90 Fr."` (giving `"19.90."`, so 1990) and any `"<word>. <price>"` form. G3 covers these.

**Symptom 2: `"Fr. 19.-"` -> `None`.** After stripping, the text is `".19.-"`. Two dots means no decimal, so the dots are deleted, which gives `"19-"`. `Decimal("19-")` raises and `_to_decimal` returns `None`. Even without the label, `"19.-"` has one dot, which is read as the decimal, and `Decimal("19.-")` raises. Nothing in the module recognises the Swiss `.-` zero-centimes suffix. The `-` survives `_KEEP_RE` because negative prices need it. The reproduction test must fail with `assert None == Decimal('19')`.

The en dash form `"Fr. 19.–"` gives 19 today only by accident: `–` is not in `_KEEP_RE`, so it is deleted, and the two dots are then dropped as grouping. Once card 1 removes the label dot, `"19.–"` would leave a lone dot, giving `Decimal("19.")`, which is 19. Card 2 still handles all the dashes explicitly so the result does not depend on that accident.

## Existing-design review

- **Single parser, reused.** All price parsing goes through `parse_price(value, *, decimal_sep="auto") -> Decimal | None` in `src/scrapper_tool/_money.py`. Pattern B and C delegate to it. The fix goes only into `_money.py`. The pattern wrappers are not touched and no second parser is added.
- **Seam: `_strip_noise(raw: str) -> str`.** This is where non-numeric material is removed before separator inference. Both new rules have to see the raw string, because `_KEEP_RE` deletes en and em dashes and letters. Without the letters, a label dot cannot be told apart from a separator. So the rules run on the raw text at the start of `_strip_noise`, as two small private helpers next to it:
  - `_drop_abbreviation_dots(raw: str) -> str` (card 1): removes a `.` directly preceded by a letter (regex `(?<=[^\W\d_])\.`). That is the dot of an abbreviation such as `Fr.`, `fr.` or `SFr.`. A dot between digits, or a leading `.5`, is not touched, so the lone-dot rule, the repeated-dot rule and `"1.299"` are unaffected. This is keyed on what comes before the dot, not on the number of digits after it, as the readers advised.
  - `_drop_zero_cents_suffix(raw: str) -> str` (card 2): rewrites a digit followed by `.` or `,` and then one or two of `-`, U+2013 or U+2014 at the end of the number, as just the digit. The regex is `(?<=\d)[.,][\-–—]{1,2}(?!\d)`. Dashes go in as code points or escapes, which follows the file's habit of making look-alike characters reviewable in a diff. Requiring a digit before the separator keeps a leading `-` (negative prices) and a bare `"-"` (None) as they are.
- **Constants.** New compiled regex constants sit next to `_KEEP_RE`, with a short comment in the same style as `_GROUPING_CODEPOINTS`. `_CURRENCY_GLYPHS` is **not** extended with `F` or `r`. Letters are already removed by `_KEEP_RE`. Uppercase `R` is there for the rand, and adding single letters would be broader than needed.
- **Absence is None.** Neither helper raises. Input that still cannot be parsed falls through to `_to_decimal`, which returns None.
- **Contract in two places.** Add rows to the module docstring table (`Fr. 19.90` -> 19.90 "a dot after a letter is an abbreviation, not a separator", and `Fr. 19.-` -> 19 "`.-` / `.–` means zero centimes (ch)"). Add matching tests in `tests/unit/test_money.py`, in the existing shape: a named regression test for each reported input (like `test_european_decimal_comma_is_not_multiplied_by_100`), plus a parametrised table for the variants in G3 and G4. Dash characters in tests are built with `chr()`, as `_GROUPERS` does.
- **Numeric input.** int, float and Decimal still bypass string handling. The new helpers only run on the string path.

## Deviation justification

None. The plan reuses existing patterns.

## Situation

bugfix: the request reports a wrong result from existing behaviour ("reads Fr. 19.90 as 1990"), so the plan is a diagnosis plus a failing reproduction for each symptom. The "read Fr. 19.- as 19" half is a gap in the same function, and it is reproduced the same way.

Existing tests that cover the touched behaviour:
- `tests/unit/test_money.py`: all of them **keep**, and the file is **extended** with new tests only. In particular, `test_inference_table`, `test_lone_dot_with_three_digits_reads_as_decimal`, `test_currency_and_stray_text_are_stripped`, `test_negative_prices_survive`, `test_unparseable_input_returns_none` and `test_a_bare_separator_is_not_a_number` are all keep.
- `tests/unit/test_patterns_b.py` and `tests/unit/test_patterns_c.py`: keep. No existing test is changed.

**Before the build:** run the full `test_command` once on the untouched tree to get a baseline. The latest commit, `5d43fd3`, is titled "test copy only: one old failing test", and nobody checked what it touches. A failure that exists before this work is recorded, not fixed as part of this plan. If it turns out to be in `test_money.py` or the pattern B or C tests, stop and report it.

**After the build:** read `docs/patterns/b-embedded-json.md` and `docs/patterns/c-css-microdata.md`, as CONTRIBUTING requires. If either describes price parsing rules, add the Swiss rules there too, in the card 2 commit.

## Needs

- N1: `parse_price("Fr. 19.90")` and the extractors that use it return 19.90, not 1990.
  tasks: 1
  verify: v1
- N2: `parse_price("Fr. 19.-")` and its dash variants return the whole amount (19), not None.
  tasks: 2
  verify: v2

## Cards

- 1: Ignore an abbreviation dot after a letter in _strip_noise (fixes Fr. 19.90 -> 1990), with a regression test, variant cases, a docstring row and a CHANGELOG row
  paths: src/scrapper_tool/_money.py, tests/unit/test_money.py, CHANGELOG.md
  status: committed 8d159269219a
  committed: 8d159269219a
- 2: Read the Swiss zero-centimes suffix (.- / .-- / .– / .— / ,-) as no decimals (fixes Fr. 19.- -> None), with a regression test, variant cases, a docstring row and an extended CHANGELOG row
  paths: src/scrapper_tool/_money.py, tests/unit/test_money.py, CHANGELOG.md, docs/patterns/b-embedded-json.md, docs/patterns/c-css-microdata.md
  depends: 1
  status: committed 3d6f4aeffbcc
  committed: 3d6f4aeffbcc
- v1: Prove N1 on the real pieces: test_money plus the Pattern B and C suites green, and "Fr. 19.90" gives 19.90 through parse_price
  paths: tests/unit/test_money.py
  depends: 1
  status: committed a40d7ba9f707
  committed: a40d7ba9f707
- v2: Prove N2 on the real pieces: the full suite with coverage and the check_command green, and "Fr. 19.-" gives 19 through parse_price
  paths: tests/unit/test_money.py
  depends: 2
  status: committed f7917ad9cd2f
  committed: f7917ad9cd2f

## Expert input

### developer

The fix sits in the right place: `_strip_noise` in src/scrapper_tool/_money.py, with no second parser, no new try/except and the existing check_command. But the planned zero-centimes rewrite (delete the `[.,]-` suffix, then infer as usual) turns German `"1.299,-"`, today None, into a silent 1.299. The CHANGELOG step also points at a section that is already released.

**Constraints**
- When the zero-centimes suffix matches, the amount has no decimals, so every remaining `.` and `,` in that number is grouping. Add these cases in auto mode to tests/unit/test_money.py: `"1.299,-"` -> 1299, `"1,299.-"` -> 1299, `"Fr. 1'299.-"` -> 1299, `"19,-"` -> 19. As planned, `_drop_zero_cents_suffix` deletes the suffix and leaves `"1.299"`. `_decimal_char` (_money.py:126-129) then reads that lone dot as a decimal and returns 1.299, a silent 1000x error. Rewriting the suffix to separator + "00" does not fix this either: it turns `"1.299.-"` into 129900.
- Write the en and em dashes as `–` and `—` escapes in the regex constants, and build them with `chr()` in the tests. RUF is selected at pyproject.toml:311, so a literal dash in a string trips RUF001. A `# noqa` that turns the rule off is not allowed. The plan's check_command (`uv run ruff check src/ tests/ scripts/ && uv run ruff format --check ... && uv run mypy src/`) must pass.
- The new helpers are plain `str -> str` functions: no try/except, no logging, no new parameter on `parse_price`, and no change to `__all__` (_money.py:141-144) or to the numeric bypass (_money.py:71-74). Input that still cannot be parsed reaches `_to_decimal` and returns None, which is the existing convention for absent prices (docstring at _money.py:61-63).
- CHANGELOG.md has no `[Unreleased]` section. Lines 1765-1785, which the plan cites, are inside `## [2.0.0]` (heading at CHANGELOG.md:1602), a released version. Add `## [Unreleased]` with `### Fixed` above `## [4.6.1]` at CHANGELOG.md:5 and leave the 2.0.0 entry alone. This is a patch-level fix: `_money` is a private module and no exported signature changes.
**Risks**
- If the suffix rule only deletes `.-`/`,-` and does not mark the rest of the number as grouping, the German `"1.299,-"` (and `"1.299,- €"`) goes from None, a visible failure, to Decimal("1.299"), a silent wrong price. That is exactly the failure the module docstring (_money.py:5-8) calls the worst one, and G4 opts into the `,-` form without testing it with a grouping separator.
- The abbreviation-dot rule runs on the raw text before `_CURRENCY_GLYPHS` removal, and that set holds the letter `R` (rand, _money.py:43). `[^\W\d_]` matches `R`, so in `"R.99"` the dot after R would be deleted as an abbreviation dot, giving 99 instead of 0.99. This is an unusual format (confidence 6, so not a constraint). The builder should add one test pinning whichever result is chosen, so the rule's reach is documented.
- The `_strip_noise` docstring (_money.py:83) says it removes glyphs and stray non-numerics. Once it also rewrites abbreviation dots and the dash suffix, that docstring becomes misleading unless it is updated in the same card.

### quality

The plan has the right pieces (unit level, named regression tests that fail first, the existing CI pytest gate), but some of its new cases cannot reject the wrong fixes most likely to be written. The test list needs a few extra pinned inputs, and the en/em dash cases should not be counted as failing-first reproductions for card 2.

**Constraints**
- tests/unit/test_money.py pins at least one label that is not Fr, such as `"Rs. 19.90"` -> 19.90 or `"ca. 19.90"` -> 19.90, plus a leading-dot decimal `".5"` -> 0.5. Without these, a fix that hard-codes `raw.replace("Fr.", "")`, or one that strips a leading dot after `_KEEP_RE` (`text.lstrip(".")`), passes every case in G1 and G3. The plan claims the general rule ('any `<word>. <price>` form', '`.5` is not touched'), but no test holds the code to it.
- tests/unit/test_money.py pins a trailing minus sign with no separator before it, `"19.99-"` -> None (today `Decimal("19.99-")` raises, `_money.py:94-98`), and a negative zero-centimes price, `"-19.-"` -> Decimal("-19"). Without these, a card 2 written as `rstrip("-")` or `[.,]?-+$` passes all of G4 but turns an accounting-style refund `19.99-` into +19.99, a silent sign flip.
- The card 2 failing-first reproductions are only the hyphen forms (`"Fr. 19.-"`, `"19.-"`, `"19.--"`, `"19,-"`, `"Fr. 1'299.-"`). Once card 1 is in, the en and em dash forms already give 19 without card 2: `_KEEP_RE` deletes U+2013 and U+2014 (`_money.py:49`), which leaves `"19."` or `"19,"`, and that parses as 19 through the lone-separator rules at `_money.py:124-129`. The plan labels those cases as regression pins, not as proof that card 2 handles dashes. They are built with `chr(0x2013)` and `chr(0x2014)` and guarded by a distinctness check like `test_the_grouping_characters_are_distinct`.
- The v1/v2 gate is CI's `uv run pytest --cov --cov-report=term-missing --cov-fail-under=85` (`.github/workflows/ci.yml:148`) plus the hermetic `uv run pytest tests/unit -q` (`ci.yml:173`). 'Green' means no failures beyond the baseline recorded before the build, and that baseline failure is named by test id. No new test is marked `live` (deselected by `addopts -m "not live"`, `pyproject.toml:437`), skipped or xfailed.
**Risks**
- If the pre-existing failing test from commit 5d43fd3 is outside test_money and the pattern suites, v2 ('full suite green') can never pass as written. The builder may then 'fix' or skip that test to get green, which the plan forbids elsewhere. I could not find it by searching tests/ for xfail or similar markers. Only the baseline run will show which test it is.
- Every assertion is `==` on Decimal, which ignores the exponent (`Decimal("19.") == Decimal("19") == Decimal("19.00")`). That is right for the value contract. But if any caller depends on the exponent (for example, displaying `19.90` and not `19.9`), the tests will not catch a change to it. Nothing I read shows a caller that does.

## Decided by the agent

- How narrow should the 'Fr.' fix be: strip only the literal tokens Fr./CHF, or ignore any dot directly preceded by a letter? -- Ignore any dot directly preceded by a letter. It fixes Fr., fr., SFr., trailing '19.90 Fr.' and other abbreviation labels from the same root cause. It cannot touch digit-to-digit dots, so the lone-dot rule '1.299' -> 1.299 and the repeated-dot rule stay as they are. A token list would miss case and spelling variants.
- Should the zero-cents suffix also accept a comma ('19,-', the de/at form) and doubled or typographic dashes ('19.--', '19.–', '19.—')? -- Yes. All of these return None or depend on an accident today, and they share the convention the user asked for. A digit is required before the separator, so negative prices and a bare '-' are unaffected.
- Is Fr./CHF lowercase-insensitive, and should 'F'/'r' go into _CURRENCY_GLYPHS? -- The letter-dot rule is case-insensitive by construction (it matches any letter). _CURRENCY_GLYPHS is left unchanged, because _KEEP_RE already removes the letters.
- Does the unattended setup need the Camoufox browser fetch, or does uv sync alone make the full suite pass? -- Copy what CI does: uv sync --locked with the dev,full,agent,http extras, then camoufox sync/set/fetch for the pinned build 158.0.1-beta.41. It can be repeated safely and writes only to .venv and ~/.cache. If the browser turns out not to be needed for the unit and integration suite, it can be dropped later.
- Commit 5d43fd3 says 'one old failing test'. What if the baseline suite is red before any change? -- Run a baseline before building. Record a failure that exists before this work and leave it alone, unless it is in test_money.py or the Pattern B/C tests, in which case stop and report it.
- [developer] How should the zero-centimes suffix be told apart from a separator once it is removed: delete it, rewrite it to separator + "00", or treat every remaining separator in the number as grouping? -- Treat every remaining `.`/`,` in the number as grouping. This is the only option that gives 1299 for `"1.299,-"`, `"1,299.-"`, `"1.299.-"` and `"1'299.-"`, and 19 for `"19.-"`. Deleting the suffix breaks the first case, and rewriting to "00" breaks the third.
- [developer] The plan says to add the CHANGELOG row under `[Unreleased]` at ~1765-1785, but no such section exists and those lines belong to 2.0.0. Where does the row go? -- Create `## [Unreleased]` / `### Fixed` above `## [4.6.1]` at CHANGELOG.md:5. Released sections stay untouched, consistent with G7's append-only intent.
- [quality] What should `"19.99-"` (an accounting-style trailing minus) return: None as it does today, or -19.99? -- Pin today's behaviour, None. The request does not ask for trailing-minus support, and None is no signal rather than a wrong sign.

## Tests

**Verification command.** CI runs this (`.github/workflows/ci.yml:148`) and the plan's `test_command` matches it:
`uv run pytest --cov --cov-report=term-missing --cov-fail-under=85`
CI also runs the static gate (`ci.yml:59-63`), which is the plan's `check_command`:
`uv run ruff check src/ tests/ scripts/ && uv run ruff format --check src/ tests/ scripts/ && uv run mypy src/`
plus a hermetic run, `uv run pytest tests/unit -q` (`ci.yml:173`). While building a card, the quick loop is `uv run pytest tests/unit/test_money.py tests/unit/test_patterns_b.py tests/unit/test_patterns_c.py`.

**Situation: bugfix.** Each card begins with one reproduction test that fails before the fix. The pytest failure text must contain the symptom from the diagnosis: `assert Decimal('1990') == Decimal('19.90')` for card 1 (L48) and `assert None == Decimal('19')` for card 2 (L52). Everything else is a small number of variant cases. A test that already passes before its card's code exists is marked **pinned**, and the plan line that asks for it is cited. Every other new test must fail first.

**No running-system harness.** Every case here runs in-process under pytest. None needs a browser, the network or Camoufox, so card 1 has no harness card to come first. The verify cards call the real Pattern B and C extractors in-process.

**Baseline (L79, L130).** The known baseline failure is `tests/unit/test_zz_old_failure.py::test_old_failure_of_the_test_copy` (commit 5d43fd3, `assert 1 == 2`). Before card 1, run the full `test_command` once on the untouched tree and confirm that this id is the only failure. If any other test fails, or a failure is in `test_money.py`, `test_patterns_b.py` or `test_patterns_c.py`, stop and report it. No new test may be marked `live`, `skip` or `xfail`.

**The gate is decided by exit code, not by reading the log.** The full `test_command` exits 1 on the untouched tree because of the baseline, so its exit code tells you nothing. Every gate in this plan therefore runs with the baseline deselected and must **exit 0**:
- `uv run pytest --cov --cov-report=term-missing --cov-fail-under=85 --deselect tests/unit/test_zz_old_failure.py::test_old_failure_of_the_test_copy`
- `uv run pytest tests/unit -q --deselect tests/unit/test_zz_old_failure.py::test_old_failure_of_the_test_copy`
A separate run, `uv run pytest tests/unit/test_zz_old_failure.py`, must still fail with `assert 1 == 2`, and that file must not change. This shows the baseline was left alone and not hidden. A coverage miss or any new failure anywhere in the suite, including outside the three named files, makes the gate exit non-zero.

**Style rules for every new test (L64, L114).** Assertions are exact `==` against a `Decimal`, `is None`, or a `re.search` match on one docstring line, as described below. A check that only asserts "not None" or the type does not count. En and em dashes are built with `chr(0x2013)` / `chr(0x2014)` in tests and written as escapes in `_money.py`. No literal look-alike dash and no `# noqa` for RUF001.

**What done means.** All the tests named below exist and pass. Both deselected gate commands above exit 0, so coverage is at or above 85% and nothing fails except the baseline. The baseline id still fails on its own. `check_command` passes. `git diff` shows:
- no existing test in `tests/unit/test_money.py`, `test_patterns_b.py` or `test_patterns_c.py` was changed (they only gain new tests);
- `src/scrapper_tool/patterns/` and `tests/unit/test_zz_old_failure.py` are untouched;
- the `_strip_noise` docstring in `src/scrapper_tool/_money.py` was changed and now names both new steps: the abbreviation dot (card 1) and the zero-centimes suffix (card 2) (L120). This is checked in review of the diff, not by a test;
- `docs/patterns/b-embedded-json.md` and `c-css-microdata.md` are unchanged. They were checked and contain no separator or decimal rules, so L81 does not apply to them. If a card finds otherwise, it updates them in the same card.

### 1: Ignore an abbreviation dot after a letter in _strip_noise (fixes Fr. 19.90 -> 1990), with a regression test, variant cases, a docstring row and a CHANGELOG row

Existing tests that cover the touched behaviour, all **keep** and unchanged (L76): `test_european_decimal_comma_is_not_multiplied_by_100`, `test_us_thousands_separator_does_not_become_none`, `test_inference_table`, `test_lone_dot_with_three_digits_reads_as_decimal`, `test_explicit_decimal_sep_overrides_inference`, `test_currency_and_stray_text_are_stripped`, `test_the_grouping_characters_are_distinct`, `test_whitespace_and_apostrophe_grouping`, `test_negative_prices_survive`, `test_numeric_input_passes_through`, `test_float_does_not_pick_up_binary_noise`, `test_unparseable_input_returns_none`, `test_a_bare_separator_is_not_a_number`.

CHANGELOG rule (G7, L116, L143). `CHANGELOG.md` gains `## [Unreleased]` with `### Fixed` above `## [4.6.1]`, and a row there names the `Fr. 19.90` fix. `git diff CHANGELOG.md` shows only added lines above `## [4.6.1]`, and nothing inside `## [2.0.0]` or any other released section changes. The `_strip_noise` docstring is updated so it describes the abbreviation-dot step (L120, checked in the done list).

- `test_swiss_franc_label_dot_is_not_multiplied_by_100`: `parse_price("Fr. 19.90") == Decimal("19.90")`. Must fail first with `assert Decimal('1990') == Decimal('19.90')`.
  proves: G1, N1, L48
- `test_abbreviation_dot_after_a_letter_is_ignored` (parametrised): `"fr. 19.90"` -> 19.90, `"Fr.19.90"` -> 19.90, `"19.90 Fr."` -> 19.90, `"Fr. 1'299.90"` -> 1299.90, `"SFr. 19.90"` -> 19.90, `"Rs. 19.90"` -> 19.90, `"ca. 19.90"` -> 19.90. Every row fails first (each gives 1990 or 129990 today). The non-Fr labels stop a fix that only does `replace("Fr.", "")`.
  proves: G3, L127
- `test_a_dot_without_a_letter_before_it_is_still_a_separator` (parametrised, **pinned**): `".5"` -> 0.5, `"1.299"` -> 1.299, `"1.234.567"` -> 1234567, `"-19.99"` -> -19.99, `"-1.299,50"` with `decimal_sep=","` -> -1299.50, `"$.99"` -> 0.99, `"-.5"` -> -0.5. These stop a fix that strips every leading dot after `_KEEP_RE`. The `$.99` and `-.5` rows also stop a rule wider than "a letter before the dot", such as "any non-digit before the dot", which would turn them into 99 and -5.
  proves: G5, L60, L127
- `test_rand_glyph_dot_is_not_an_abbreviation_dot` (**pinned**, 0.99 today): `parse_price("R.99") == Decimal("0.99")`. The letter-dot rule skips a letter that is a currency glyph in `_CURRENCY_GLYPHS` (the rand `R`), so this stays 0.99 (user decision, 2026-11-30).
  proves: L119
- `test_module_docstring_lists_the_abbreviation_dot_rule`: `re.search(r"^``Fr\. 19\.90``\s+19\.90\s", scrapper_tool._money.__doc__, re.M)` is not None. That means one line of the contract table has the input in its own column and `19.90` in the Result column. A prose mention, or a row with the wrong result, does not pass. Fails first.
  proves: G7, L64
- The existing `tests/unit/test_money.py` tests listed above, unchanged and passing (keep).
  proves: G5, L76

#### Expert cases

- `"Fr. -19.90"` -> `Decimal("-19.90")`. Fails first (gives -1990 today).
  proves: G3, L65
  risk: the helper also eats the sign, or the label dot meets the minus and the result comes back as 1990 or +19.90.
- `"Fr. 19,90"` -> `Decimal("19.90")` (**pinned**).
  proves: G3
  risk: once the label dot is dropped, a comma decimal after a label is misread as grouping and gives 1990.
- `"CHF 19.90"` -> `Decimal("19.90")` (**pinned**).
  proves: G5
  risk: a broadened `_CURRENCY_GLYPHS` or letter rule changes a label with no dot that works today.

### 2: Read the Swiss zero-centimes suffix (.- / .-- / .– / .— / ,-) as no decimals (fixes Fr. 19.- -> None), with a regression test, variant cases, a docstring row and an extended CHANGELOG row

Existing keep tests are the same as in card 1, in particular `test_negative_prices_survive`, `test_unparseable_input_returns_none` (which includes `"-"`) and `test_a_bare_separator_is_not_a_number`.

CHANGELOG rule (G7). The card 1 `[Unreleased]` / `### Fixed` row is extended (or a second row is added) to name the `Fr. 19.-` zero-centimes form. Released sections stay untouched. The `_strip_noise` docstring gains the zero-centimes step (L120, checked in the done list). The pattern docs carry no price rules, so L81 needs no change there (see done list).

- `test_swiss_zero_centimes_suffix_is_read_as_whole_francs`: `parse_price("Fr. 19.-") == Decimal("19")`. Must fail first with `assert None == Decimal('19')`.
  proves: G2, N2, L52
- `test_zero_centimes_hyphen_suffix_variants` (parametrised, all fail first): `"19.-"` -> 19, `"19.--"` -> 19, `"19,-"` -> 19, `"Fr. 1'299.-"` -> 1299, `"-19.-"` -> -19.
  proves: G4, L128, L129
- `test_zero_centimes_suffix_makes_every_other_separator_grouping` (parametrised, all fail first, each None today): `"1.299,-"` -> 1299, `"1,299.-"` -> 1299, `"1.299.-"` -> 1299, `"1.299,- €"` -> 1299, `"1.234.567,-"` -> 1234567, `"-1.299,-"` -> -1299. The assertion is the exact value, so it rejects the silent 1.299 and the 129900. The multi-group row stops a fix that merges only the last thousands group, which would leave `"1.234567"` and give 1.234567. The negative row checks that the sign survives the grouping step.
  proves: G4, L113, L118, L142
- `test_zero_centimes_typographic_dash_variants` (parametrised, **pinned**: they pass after card 1 by the accident in L54): `"Fr. 19." + chr(0x2013)` -> 19, `"19." + chr(0x2014)` -> 19, `"19." + chr(0x2013) * 2` -> 19, `"19," + chr(0x2013)` -> 19, `"Fr. 1'299." + chr(0x2013)` -> 1299.
  proves: G4, L54, L129
- `test_zero_centimes_typographic_dash_with_forced_separator` (parametrised, all fail first): `parse_price("1.299," + chr(0x2013), decimal_sep=".")` -> 1299 (1.299 today), `parse_price("1,299." + chr(0x2013), decimal_sep=",")` -> 1299 (1.299 today), `parse_price("1.299." + chr(0x2014), decimal_sep=".")` -> 1299 (None today). The L54 accident gives the right answer in auto mode but not when the separator is forced. So these are the only rows that fail if the suffix regex matches only the ASCII hyphen. They show the card handles U+2013 and U+2014 on purpose.
  proves: G4, L54, L129, L142
- `test_the_dash_characters_are_distinct` (**pinned**): `len({"-", chr(0x2013), chr(0x2014)}) == 3`.
  proves: L114, L129
- `test_a_trailing_minus_without_a_separator_is_not_a_suffix` (parametrised, **pinned**): `"19.99-"` -> None, `"19-"` -> None. These stop an `rstrip("-")` or `[.,]?-+$` fix that silently flips the sign of a refund.
  proves: L128, L144
- `test_module_docstring_lists_the_zero_centimes_rule`: `re.search(r"^``Fr\. 19\.-``\s+19\s", scrapper_tool._money.__doc__, re.M)` is not None. That means one table line has the input in its own column and exactly `19` as the Result (not 19.00, not None). Fails first.
  proves: G7, L64

#### Expert cases

- `parse_price("1.299,-", decimal_sep=",") == Decimal("1299")` and `parse_price("1.299.-", decimal_sep=".") == Decimal("1299")`. Both fail first.
  proves: L142
  risk: the suffix only works in auto mode, so a forced separator turns the remaining dot back into a decimal and gives 1.299.
- `"Fr. 19.- / Stk."` -> `Decimal("19")`. Fails first.
  proves: G4, L61
  risk: the suffix regex is anchored to the end of the whole string, not the end of the number, so a unit after the price breaks it.
- `"19.-5"` -> None (**pinned**).
  proves: L61
  risk: dropping the `(?!\d)` guard makes a garbled string parse as 195.

### v1: Prove N1 on the real pieces: test_money plus the Pattern B and C suites green, and "Fr. 19.90" gives 19.90 through parse_price

These tests call the real public extractors in-process, from `tests/unit/test_money.py`, which is the only path in this card. Run `uv run pytest tests/unit/test_money.py tests/unit/test_patterns_b.py tests/unit/test_patterns_c.py`. It must exit 0, because the baseline is not in these files.

- `test_pattern_c_microdata_reads_swiss_franc_label_price`: `extract_microdata_price('<div><span itemprop="price">Fr. 19.90</span><span itemprop="priceCurrency">CHF</span></div>') == (Decimal("19.90"), "CHF")`.
  proves: N1, G1, G6
  file: tests/unit/test_money.py
- `test_pattern_b_json_ld_reads_swiss_franc_label_price`: `extract_product_offer(<JSON-LD Product with offers {"price": "Fr. 19.90", "priceCurrency": "CHF"}>).price == Decimal("19.90")`.
  proves: N1, G1, G6
  file: tests/unit/test_money.py
- The existing `tests/unit/test_patterns_b.py` suite, unchanged and green (keep).
  proves: G6
  file: tests/unit/test_patterns_b.py
- The existing `tests/unit/test_patterns_c.py` suite, unchanged and green (keep).
  proves: G6
  file: tests/unit/test_patterns_c.py

### v2: Prove N2 on the real pieces: the full suite with coverage and the check_command green, and "Fr. 19.-" gives 19 through parse_price

Gate: both deselected commands must exit 0: `uv run pytest --cov --cov-report=term-missing --cov-fail-under=85 --deselect tests/unit/test_zz_old_failure.py::test_old_failure_of_the_test_copy` and `uv run pytest tests/unit -q --deselect tests/unit/test_zz_old_failure.py::test_old_failure_of_the_test_copy`. `uv run pytest tests/unit/test_zz_old_failure.py` still fails with `assert 1 == 2`. The `check_command` (ruff check, ruff format --check, mypy strict) passes with no new `noqa` (L114, L130).

- `test_pattern_c_microdata_reads_swiss_zero_centimes_price`: `extract_microdata_price('<div><span itemprop="price">Fr. 19.-</span><span itemprop="priceCurrency">CHF</span></div>') == (Decimal("19"), "CHF")`.
  proves: N2, G2
  file: tests/unit/test_money.py
- `test_pattern_b_json_ld_reads_grouped_zero_centimes_price`: `extract_product_offer(<JSON-LD Product with offers {"price": "1.299,-", "priceCurrency": "EUR"}>).price == Decimal("1299")`.
  proves: N2, G4, L113
  file: tests/unit/test_money.py


### Expert test cases

#### quality

I checked the draft against src/scrapper_tool/_money.py (lines 43-138), the Pattern B and C wrappers (b.py:119-126, c.py:47-55), the MCP tool that sends str(price) (mcp.py:1271, pinned by test_mcp.py:184) and my plan constraints at L127-L133. The draft covers every constraint I set. It still lets through six plausible wrong fixes: a leading-dot strip that leaves "Fr. 19" as 0.19, an ASCII-only letter rule, a letter rule that runs after the spaces are removed, a card 2 that only gets the dash forms right by the L54 accident, suffix handling that a forced comma separator undoes, and docstring checks that substring matching satisfies. The cases below each reject one of these. I added no CI-gate or baseline cases because the draft already states that gate.

- **test_label_before_a_whole_number_is_not_divided_by_100 (parametrised, fails first)**: parse_price("Fr. 19") == Decimal("19"), parse_price("Fr. 1'299") == Decimal("1299"), parse_price("SFr. 5") == Decimal("5"). Today they return 0.19, 0.1299 and 0.5, because the label dot becomes a lone leading dot that _decimal_char reads as the decimal (_money.py:126-129). (catches: Consider a fix that strips the leading or trailing dot only when the stripped text has more than one dot, e.g. `if text.count('.') > 1: text = text.strip('.')`. It passes every draft row: ".5" still gives 0.5 (a single dot), and "Fr. 19.90", "19.90 Fr.", "Rs. 19.90" and "Fr. 1'299.90" all give the right answer. But it leaves the same root cause in place for a whole-franc price, now as a silent 100x undercount. Only the letter-dot rule at L60 gives 19.)
  proves: L60
  risk: A whole-franc price with a label still comes back 100x too small (0.19), which is the same silent-corruption class as the reported bug.
- **test_abbreviation_dot_after_a_non_ascii_letter_is_ignored (fails first)**: parse_price("руб. 19.90") == Decimal("19.90"). Today _KEEP_RE leaves ".19.90", which gives 1990. (catches: A regex written as `(?<=[A-Za-z])\.`, which is ASCII only, passes every draft row: Fr, fr, SFr, Rs and ca are all ASCII. It is not the `[^\W\d_]` rule the plan specifies at L60. Cyrillic, Greek or accented abbreviations would still be multiplied by 100.)
  proves: G3, L60
  risk: A non-Latin price label (rub., kop., or an accented abbreviation) still turns 19.90 into 1990 after the fix ships.
- **test_a_dot_after_a_space_or_glyph_is_still_a_separator (parametrised, pinned)**: parse_price("USD .99") == Decimal("0.99") and parse_price("$.99") == Decimal("0.99"). Both pass today and must still pass after card 1. (catches: "USD .99" rejects a helper that runs after the grouping and whitespace join in _strip_noise (_money.py:84-88) instead of on the raw text as L59 requires. At that point the space is gone, the dot follows the letter D, and it is dropped, which gives 99. "$.99" rejects a lookbehind of `(?<=\D)` or 'any non-digit', which also gives 99. The draft's ".5" case only rejects `(?<!\d)`, because it has no character before the dot.)
  proves: L59, L60, G5
  risk: A sub-unit price written with a currency code or glyph goes from 0.99 to 99, a silent 100x overcount of a price that parses correctly today.
- **test_typographic_dash_suffix_is_handled_by_the_rule_not_the_accident (fails first, also after card 1)**: parse_price("1.299." + chr(0x2013), decimal_sep=".") == Decimal("1299") and parse_price("1.299." + chr(0x2014), decimal_sep=".") == Decimal("1299"). After card 1 alone, _KEEP_RE deletes the dash and leaves "1.299.", which is Decimal-invalid and gives None. (catches: Every dash case in the draft is pinned, because each one already passes after card 1 by the accident described at L54. So a card 2 that recognises only the hyphen (regex `[.,]-{1,2}`) passes the whole draft, even though L54 and L61 require the dashes to be handled explicitly. This case uses the forced-separator path, where the accident gives None, so only a suffix rule that matches U+2013 and U+2014 makes it pass.)
  proves: L54, L61, G4
  risk: Card 2 ships with dash support only in the docstring, and the en and em dash forms stay right only as long as _KEEP_RE keeps deleting dashes.
- **test_zero_centimes_suffix_wins_over_a_forced_comma (fails first)**: parse_price("1,299.-", decimal_sep=",") == Decimal("1299"). Today it gives None. A delete-the-suffix fix gives Decimal("1.299"). (catches: The draft's forced-comma row, "1.299,-" with decimal_sep=",", also passes under the rejected fix that only deletes the suffix: "1.299" with a forced comma loses the dot and gives 1299 anyway. So nothing checks that the 'every remaining separator is grouping' rule (L142) holds on the forced-comma branch of _decimal_char (_money.py:117-118). An implementation that applies the grouping override only when decimal_sep is "auto" or "." would get through.)
  proves: L142, L113
  risk: A caller that passes decimal_sep="," for a European source gets a silent 1000x undercount (1.299) for a zero-centimes price.
- **test_docstring_rows_pair_input_and_result_on_one_line (replaces a substring oracle in the two draft docstring tests)**: scrapper_tool._money.__doc__ has one line matching r"^``Fr\. 19\.90``\s+19\.90\s+\S" and one line matching r"^``Fr\. 19\.-``\s+19\s+\S", which is the existing table shape at _money.py:17-27. (catches: As drafted, 'contains Fr. 19.-' and 'contains 19' is true as soon as the input appears anywhere, because "19" is a substring of "Fr. 19.-" and "19.90" is a substring of "Fr. 19.90". A docstring that mentions the input only in prose, or puts it in a row with the wrong result, still passes. G7 asks for the table to list the rule.)
  proves: G7
  risk: The documented contract table never gains the new rows, or shows the wrong result, and the test stays green.
- **test_new_inputs_keep_their_wire_string (pinned after each card)**: str(parse_price("Fr. 19.90")) == "19.90" (after card 1). str(parse_price("Fr. 19.-")) == "19" and str(parse_price("Fr. 1'299.-")) == "1299" (after card 2). (catches: Decimal == ignores the exponent, so every draft assertion accepts Decimal("19.9"), Decimal("19.00") or Decimal("1.299E+3"). The MCP extract_microdata_price tool returns {"price": str(price)} (mcp.py:1271), and test_mcp.py:184 pins that string. So a fix that calls .normalize() or appends ".00" changes what MCP clients receive, and no test in the draft notices. This answers the exponent risk I raised at L133: I have now found a caller that serialises the exponent.)
  proves: L133, N1, N2
  risk: The MCP tool starts returning "19.9", "19.00" or "1.299E+3" for Swiss prices while every == assertion stays green.


### Decided by the agent

Decided: What should "R.99" return now that the letter-dot rule sees the rand glyph R (L119 leaves the choice to the builder)? -- User decision (2026-11-30): keep Decimal("0.99"). The letter-dot rule does not apply after a letter that is in _CURRENCY_GLYPHS; pinned in test_rand_glyph_dot_is_not_an_abbreviation_dot.

Decided: Does the zero-centimes suffix override an explicit decimal_sep (for example "1.299.-" with decimal_sep=".")? -- Yes. The suffix means no decimals, so every remaining separator is grouping (L142), and the result is 1299 in any mode. This is pinned as a card 2 expert case.

Decided: G7 asks for a CHANGELOG row, but a pytest test that reads CHANGELOG.md would be brittle. -- G7 is covered by docstring tests in pytest. The CHANGELOG row is checked as a git-diff rule in cards 1 and 2: rows are added only under a new [Unreleased]/### Fixed above [4.6.1], and released sections are untouched.

Decided: Where do the verify (extractor) tests live, given that the v1/v2 paths list only tests/unit/test_money.py? -- In tests/unit/test_money.py. They import the public extract_microdata_price and extract_product_offer and run in-process. The pattern test files stay unchanged.

Decided: What does 'green' mean if commit 5d43fd3 left a failing test outside the price suites? -- Green means no failure beyond the baseline test id recorded before card 1 (L79, L130). If the baseline failure is in test_money or the Pattern B/C suites, stop and report it.

Decided: Should a zero-centimes price followed by unit text ("Fr. 19.- / Stk.") parse? -- Yes, to 19. The plan's regex keys on the end of the number, not the end of the string. This is pinned as a card 2 expert case.

Decided: Should the forced decimal_sep keep its meaning when a zero-centimes suffix is present ("1.299,-" with sep ',' -> 1299, the remaining dot read as grouping)? The plan's L142 expert case already says yes, and the new dash rows follow the same rule. -- Follow L142: once a zero-centimes suffix is present, it overrides decimal_sep and every other separator is grouping, for both the hyphen and the typographic dashes.

Decided: The baseline id is taken from the file the 5d43fd3 commit added (tests/unit/test_zz_old_failure.py). The baseline run has to confirm it is the only failure. -- Use --deselect with that id in every gate. If the baseline run shows any other failure, stop and report it, as the plan already says.

## Run status

- Date: 2026-11-30
- Run branch: uw/run/swiss-franc-prices
- Cards: 4 committed
- Harvest: none
- Report: .ultimate-workflow/run/swiss-franc-prices/report.md
