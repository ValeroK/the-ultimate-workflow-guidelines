---
phase: plan
plan_confirmed: true
tests_confirmed: true
setup: uv sync --extra dev --extra full --extra agent --extra http
test_command: uv run pytest
check_command: uv run ruff check src/ tests/ scripts/ && uv run ruff format --check src/ tests/ scripts/ && uv run mypy src/
test_related_command: uv run pytest {tests}
full_suite_paths: src/scrapper_tool/_money.py
volatile_paths:
confirmed_settings: {"test_command":"efbb60d0","volatile_paths":"e3b0c442","known_failures":"e3b0c442","full_suite_paths":"9bb98009","cards":{"1":"fb168d89","2":"fb168d89","v1":"f5395518"},"setup":"0d45be63","check_command":"a6504593","user":{"goals":"3ad42dcc","needs":{"N1":"a4ca7dbe","N2":"8de5e190"},"commands":{"check_command":"a6504593","setup":"0d45be63","test_command":"efbb60d0","test_related_command":"d8041003"},"questions":[]},"parts":{"the opening text":"cb3f91d5","the section Feature description and goal":"c48867ce","the section Goal / success criteria":"99c0d499","the section Files explored":"971fa928","the section Diagnosis (bugfix)":"c2d6374b","the section The fix":"0d7894c3","the section Existing-design review":"7c783eaa","the section Deviation justification":"7e1b18c9","the section Existing tests touching this behaviour":"fe5ea340","the section Before and after the build":"88b3557f","the section Needs":"afb34ae1","the section Situation":"81604267","card 1":"9137d3f0","card 2":"07a6d330","card v1":"df67e4f6","the section developer":"245ba65b","the section quality":"7307d912","the section softarch":"00bbe6a2","the section Decided by the agent":"8ffedea0"},"tests":"ea229088","testsSeen":"ea229088","lines":"cb3f91d59044429793d99267c48867cec669616334983a2ab547b9ba2c1fb48364741f4382d846017ce9e9f58d2bdc90c0393cbe419cd71f4199ba45052f653697ad3844057f8a0e2a38d595d3573b59be718b29bab63e88b3d109dc9ff89fcc23ab36c5b72410595bffde6cb9726a94a41d066a20e7bf2b3847540f2979510f3acfaecf26b035151c3c572767e6fe940c1249aca8ad1cb45686caede42b127b7b3b0d9344d78e8045ca630bfdf2121891967df26821215fec6bd66fc85f39beb67d92a87e1b18c9354a342fdeccd343bdc6e966a7596b036d56d51db4412ff7bf1fc292e9097daffc28b5fac1f5d9087f822c92e679b4e83fe8c71adf8e29d5e5ecd3527709c56728b97a8f87b5ebcb5451a48f4bbd3d904a39557d9da36d19b0634e352089a091b496efcd7fec54bf5598d946b0dcacca692c8917653dd93a8cb7154b7f1a6a08b0ba290ad9819310f1c2b7048b70d0a4b9916772303d705e591dd5c26e16db382e6b7119c6165fe6c90f46d0bf144e2eeab6a05f8f7b62dff8fa92861bf817854be929abff6afae4087448befb2b4cc017996ad7ce7d9b0c947b53835ebfc96c6f508cd266c552839270b22a694738b855f08745f3570cc323d1301e1ff5ccbb185b7c7a3f756d3e82b302fa660b80d132694258bb58b1187790fb4b"}
confirmed_hash: 8c67ebce28e70155
known_failures: 1
---

# PLAN: Swiss franc prices in parse_price ("Fr. 19.90", "Fr. 19.-")

## Feature description and goal

`scrapper_tool._money.parse_price` is the one price parser that every extractor uses. Pattern B `_coerce_decimal` (`src/scrapper_tool/patterns/b.py:119-126`) and Pattern C `_coerce_decimal` (`src/scrapper_tool/patterns/c.py:47-55`) both just call it. It reads the Swiss price `Fr. 19.90` as `1990`, which is a silent 100x error. It also returns `None` for the Swiss "no rappen" form `Fr. 19.-`, which should read as `19`. The goal is to fix both inside `_money.py` without changing any reading the parser's tests already pin.

## Goal / success criteria

- G1. `parse_price("Fr. 19.90") == Decimal("19.90")`. It no longer returns `Decimal("1990")`.
- G2. `parse_price("Fr. 19.-") == Decimal("19")`. It no longer returns `None`.
- G3. The label dot is ignored however the label is spelled or spaced: `"FR. 19.90"`, `"SFr. 19.90"`, `"Fr.19.90"` and `"Fr. 1'299.90"` all give the expected amount (19.90, 19.90, 19.90 and 1299.90).
- G4. The zero-cents suffix works in its common forms: `"19.-"`, `"19.--"`, `"19,-"`, `"Fr. 19.–"` (en dash) and `"Fr. 1'299.-"` give 19, 19, 19, 19 and 1299. A leading minus still makes the price negative (`"-19.-"` gives -19). A bare `"-"`, `"Fr."` and `"Fr. .-"` give `None`.
- G5. Every case already in `tests/unit/test_money.py` still passes unchanged. That includes the lone-dot rule (`"1.299"` gives 1.299), the explicit `decimal_sep` table, negatives, and the `None` cases (`"."`, `","`, `"-"`, `"$"`, `""`).
- G6. The fix reaches real extractors. Pattern C `extract_via_selectors` on a page whose price element reads `Fr. 19.90` returns `(Decimal("19.90"), "CHF")`, and on `Fr. 19.-` it returns `(Decimal("19"), "CHF")`.
- G7. The module docstring table in `_money.py` has rows for `Fr. 19.90` and `Fr. 19.-`. `CHANGELOG.md` records the fix as a `Fixed` entry.

## Files explored

| Path | Why it matters |
|---|---|
| `src/scrapper_tool/_money.py` | The shared parser (145 lines). The pipeline is `_strip_noise` -> `_normalise_separators` -> `_decimal_char` -> `_to_decimal`. Its docstring table (lines 17-27) is the contract. The fix goes here. |
| `tests/unit/test_money.py` | The parser's contract as parametrised tables: inference, explicit `decimal_sep`, noise stripping, grouping code points, negatives and unparseable input. New cases go into these tables. |
| `src/scrapper_tool/patterns/b.py` (around 119-126) | `_coerce_decimal(Any)` just calls `parse_price`. Not changed. |
| `src/scrapper_tool/patterns/c.py` (47-55, 58-95, 98-165) | `_coerce_decimal(str \| None)` just calls `parse_price`. `extract_via_selectors(html, *, price_selector, currency_selector=None, default_currency=None)` parses the element's text, so it is the real-world path for the verify card. Not changed. |
| `tests/unit/test_patterns_c.py` | The existing Pattern C unit tests. They import from `scrapper_tool.patterns.c`. The verify card adds its end-to-end cases here. |
| `.github/workflows/ci.yml` | Source of the setup (`uv sync --extra ...`), the checks (ruff check, ruff format --check, mypy src/) and the test command (`uv run pytest ...`). |
| `pyproject.toml` | `testpaths = ["tests"]` and the `dev` extra (pytest, pytest-asyncio, pytest-cov). |
| `CHANGELOG.md` | Keep a Changelog, newest first. Earlier parser fixes are recorded under `Fixed` (around line 1768). Only the top and grep hits were read. |

## Diagnosis (bugfix)

**Symptom 1 happens, and here is where.** The trace was done by hand against `_money.py` and has not been run yet. The first build step must confirm it.

1. `_strip_noise("Fr. 19.90")` removes the spaces (code point 0x20 is in `_GROUPING_CODEPOINTS`). `F` and `r` are not in `_CURRENCY_GLYPHS`; only an uppercase `R` is. `_KEEP_RE = [^0-9.,\-]` then deletes both letters. **The label's dot survives**, so the text is `".19.90"`.
2. `_decimal_char` sees no comma and two dots. The repeated-dot rule (`_money.py:126-129`) returns `None`, meaning "every dot is grouping".
3. `_normalise_separators` deletes both dots, which gives `"1990"`, so the result is `Decimal("1990")`.

The root cause is that the abbreviation dot in a currency label counts as a numeric separator. It must be removed **before** separator inference. Doing it afterwards is too late.

**Symptom 2:** `"Fr. 19.-"` becomes `".19.-"`. Two dots means no decimal char, both dots are deleted, `Decimal("19-")` raises `InvalidOperation`, and `_to_decimal` returns `None`. The trailing `.-` (Swiss for "no rappen") is not handled anywhere. `-` survives because `_KEEP_RE` keeps it as a sign.

**Reproduction tests that must fail first.** In `tests/unit/test_money.py`:
- `assert parse_price("Fr. 19.90") == Decimal("19.90")` must fail with `Decimal('1990') != Decimal('19.90')`.
- `assert parse_price("Fr. 19.-") == Decimal("19")` must fail with `None == Decimal('19')`, that is, `assert None == Decimal('19')`.

## The fix

Both rules go into `_strip_noise`, which runs before inference for every `decimal_sep`, so callers that force `"."` or `","` get the fix too.

1. **Abbreviation dot.** A new module constant, `_ABBREVIATION_DOT_RE = re.compile(r"(?<=[^\W\d_])\.")`, removes a dot that directly follows a letter. It is applied to the raw string **first**, before the glyph and grouping strip. This order matters: `_CURRENCY_GLYPHS` contains an uppercase `R`, so in `"FR."` the letter would be gone before the rule saw it. Running first makes `Fr.`, `FR.`, `SFr.` and `fr.` behave the same way. A dot after a digit or a currency glyph (`$.99`, `19.99`) is untouched, so the lone-dot rule and every inference case keep their current readings.
2. **Zero-cents suffix.** A new module constant, `_ZERO_CENTS_RE = re.compile(r"[.,]-+$")`, is applied to the result **after** `_KEEP_RE`. It removes a trailing `.-`, `.--` or `,-`. Only a separator followed by dashes at the end matches, so a leading `-` (a negative price) and a bare `-` are never touched. A bare `-` stays `"-"`, which `Decimal` rejects, so the result is still `None`. The en-dash form needs no new rule: `_KEEP_RE` already deletes U+2013, which leaves `"19."`, and `Decimal("19.")` is 19. It still gets a test.
3. If nothing is left after these rules (`"Fr."`, `"Fr. .-"`), the existing `if not text: return None` in `parse_price` handles it.
4. The module docstring table gains two rows: `Fr. 19.90 -> 19.90` (label dot is not a separator) and `Fr. 19.-` -> 19 (Swiss zero-rappen suffix). A short paragraph after the table states both rules.
5. `CHANGELOG.md` gains an `## [Unreleased]` heading at the top (if none exists) with a `### Fixed` entry. It follows the style of the earlier parser fix near line 1768.

## Existing-design review

- **Reused: the single shared parser.** The fix lives only in `src/scrapper_tool/_money.py`. Pattern B and Pattern C call it through their `_coerce_decimal` wrappers, so they get the fix with no change of their own. No second parser and no Swiss-specific wrapper.
- **Reused: the pipeline order.** Cleanup belongs in `_strip_noise`, before `_normalise_separators` and `_decimal_char`. The inference helpers (`_decimal_char`, `_marks_decimal`, `_normalise_separators`) are not touched, so the pinned lone-dot rule cannot change.
- **Reused: module-level compiled regex constants.** The new constants sit next to `_KEEP_RE`, each with a comment explaining why it exists.
- **Reused: None, never raise.** Unparseable remainders still come back as `None` through `_to_decimal` and the empty-text check.
- **Reused: the public surface.** `parse_price(value, *, decimal_sep="auto") -> Decimal | None` and `__all__` are unchanged.
- **Reused: the test style.** New cases go into the matching sections of `test_money.py`. Label cases go into the noise-stripping parametrised table (or a new parametrised table in the same section, shaped like it). The zero-cents and dash cases get a parametrised table with a `# ---` banner. The `None` remainders go into `test_unparseable_input_returns_none`. The en dash is written as `chr(0x2013)`, following the file's rule of building lookalike characters from code points (`_GROUPERS`).
- **Reused: the docstring table as the contract.** It gets new rows, and the changelog gets a `Fixed` entry.

## Deviation justification

None -- reuses existing patterns.

## Existing tests touching this behaviour

These are listed even though this is a bugfix, because the change is in a shared parser:
- `tests/unit/test_money.py::test_inference_table`: keep.
- `tests/unit/test_money.py::test_lone_dot_with_three_digits_reads_as_decimal`: keep (pins G5).
- `tests/unit/test_money.py::test_explicit_decimal_sep_overrides_inference`: keep.
- `tests/unit/test_money.py::test_currency_and_stray_text_are_stripped`: extend with the Fr./SFr./FR. cases.
- `tests/unit/test_money.py::test_negative_prices_survive`: keep. The new `-19.-` case goes in the zero-cents table.
- `tests/unit/test_money.py::test_unparseable_input_returns_none`: extend with `"Fr."` and `"Fr. .-"`.
- `tests/unit/test_money.py::test_a_bare_separator_is_not_a_number`: keep.
- `tests/unit/test_patterns_c.py`: keep, and extend in v1.

## Before and after the build

- Before the build, run `uv run pytest` once to find the pre-existing failing test from HEAD commit 5d43fd3 ("test copy only: one old failing test"). If it is outside `test_money.py` and `test_patterns_c.py`, leave it alone and note it in the run report. It is not this work's job.
- Before writing the fix, run the reproduction tests and confirm that they fail with the symptom text given above.

## Needs

- N1: A Swiss price written `Fr. 19.90` (or `FR.`, `SFr.`, with or without the space) is read as 19.90, not 1990, by parse_price and by the extractors that use it.
  tasks: 1
  verify: v1
- N2: A Swiss price written `Fr. 19.-` (and the `.--`, `,-` and en-dash forms) is read as 19, not None, and negative prices and bare dashes are read as before.
  tasks: 2
  verify: v1

## Situation

bugfix
A symptom of existing behaviour: `parse_price("Fr. 19.90")` returns 1990 because the label's dot is counted as a separator. The `Fr. 19.-` half is the companion gap in the same pre-processing step.

## Cards

- 1: Remove the abbreviation dot after a letter in _strip_noise before glyph stripping, with the Fr. 19.90 reproduction test, the label cases, a docstring row and the changelog entry
  paths: src/scrapper_tool/_money.py, tests/unit/test_money.py, CHANGELOG.md
  status: committed ee48dd43870f
  committed: ee48dd43870f
- 2: Strip a trailing zero-cents suffix ([.,]-+) after _KEEP_RE, with the Fr. 19.- reproduction test, the suffix, negative and None cases, a docstring row and the changelog line
  paths: src/scrapper_tool/_money.py, tests/unit/test_money.py, CHANGELOG.md
  depends: 1
  status: committed 0c51225be5b4
  committed: 0c51225be5b4
- v1: Prove both through Pattern C extract_via_selectors on HTML whose price element reads Fr. 19.90 and Fr. 19.- with default_currency CHF
  paths: tests/unit/test_patterns_c.py
  depends: 1, 2
  status: committed 68af257008bd
  committed: 68af257008bd

## Expert input

### developer

The fix belongs in `_strip_noise` in `<repo>/src/scrapper_tool/_money.py`, the shared parser that Pattern B and Pattern C both call, and the plan correctly reuses its compiled-regex constants and its None-on-failure convention. One gap: once the plan strips the zero-cents suffix, a dot-grouped whole price like `1.299,-` or `Fr. 1.299.-` goes to the lone-dot rule and comes back as 1.299. Today that input gives None, so the plan would replace a visible None with a plausible wrong number, a 1000x error.

**Constraints**
- The zero-cents suffix (`[.,]-+$`) means the amount is a whole number. So when `_ZERO_CENTS_RE` matches inside `_strip_noise` (`_money.py:82-91`), every `.` and `,` left in the amount must also be deleted, so the string never reaches the lone-dot rule in `_decimal_char` (`_money.py:126-129`). Add these to G4 and the card-2 table: `"1.299,-"` gives 1299, `"Fr. 1.299.-"` gives 1299, `"1,299.-"` gives 1299, and `parse_price("1.299,-", decimal_sep=",")` gives 1299.
- Keep all new logic as module-level compiled constants and inline steps inside the existing `_strip_noise` in `<repo>/src/scrapper_tool/_money.py`. Add no new public name to `__all__`, no new `decimal_sep` option or Swiss flag, and no change to `_decimal_char`, `_marks_decimal` or `_normalise_separators`. `patterns/b.py:126` and `patterns/c.py:55` stay unchanged.
- Unparseable remainders keep the module's convention: return None through `_to_decimal` or the empty-text check in `parse_price` (`_money.py:76-79`). Add no new raise and no new except clause.
- Done means the plan's `check_command` passes (`uv run ruff check src/ tests/ scripts/ && uv run ruff format --check src/ tests/ scripts/ && uv run mypy src/`), with every non-ASCII dash in the tests built from code points (`chr(0x2013)`), never typed as a literal.
**Risks**
- As written, stripping `,-` or `.-` leaves `"1.299"`. The pinned lone-dot rule (`_money.py:126-129`, tested at `tests/unit/test_money.py` around line 75) then reads it as 1.299. Today `"1.299,-"` gives None (both separators present, comma last, so `"1299.-"` is rejected by Decimal). After the plan it gives Decimal("1.299"). That is the silent wrong-magnitude failure the module docstring calls the worst outcome, and Danish, Norwegian and German shops write `1.299,-` routinely.
- `_ABBREVIATION_DOT_RE` drops a dot after any Unicode letter, not only after a currency label. The raw string is matched before spaces are removed, so `"USD .99"` is safe, but a letter directly before a real decimal dot (`"USD.99"`) changes from 0.99 to 99. Inputs like that are rare and nothing in `tests/unit/test_money.py` pins one, so this is not a finding. The build should still add a case that pins the intended reading of something like `"$.99"` (a glyph followed by a dot) so the boundary is visible.
- Plan step 5 adds an `## [Unreleased]` heading, but `CHANGELOG.md` has never used one: the latest entry is `## [4.6.1] - 2026-11-28` at line 5, and grep finds no `Unreleased`. This is reversible. `_money` is a private module and the public surface does not change, so under SemVer this is a patch-level fix (4.6.2) whichever heading is used.

### quality

The plan has a real failing-first reproduction and a sound fix order, but several G3/G4 cases can't tell the planned regexes apart from cruder wrong fixes, so those fixes would pass. The plan needs a few cases that only the correct rule passes, and a full-suite gate that the known pre-existing failure can't hide.

**Constraints**
- Label-dot cases in tests/unit/test_money.py must include inputs that a 'strip a leading dot after _KEEP_RE' fix gets wrong: `parse_price("19.90 Fr.") == Decimal("19.90")` (label after the number; a leading-dot strip leaves "19.90." and gives 1990), `parse_price("$.99") == Decimal("0.99")` and `parse_price(".5") == Decimal("0.5")` (a dot not after a letter stays a decimal point; nothing in test_money.py pins this today). Also `parse_price("Fr. 19.90", decimal_sep=".") == Decimal("19.90")`, which backs the plan's claim that forced-separator callers get the fix. HEAD returns None here, because ".19.90" is not a valid Decimal.
- Zero-cents cases must include inputs that a 'strip all trailing dashes' fix (`rstrip('-')`) gets wrong. Every G4 case passes under that fix. Pin `parse_price("19-") is None` and `parse_price("19.99-") is None`. Both are None at HEAD (_money.py:94-98), so this keeps the rule tied to the plan's `[.,]-+$`, where a dash only counts after a separator.
- The v1 cases in tests/unit/test_patterns_c.py must assert the whole tuple with `==`, `(Decimal("19.90"), "CHF")` and `(Decimal("19"), "CHF")`, with the price written as element text and no `content` or `data-price` attribute. That way the text path in c.py:153-157 is the one being run.
- Before the build, record the node id of the pre-existing failure from commit 5d43fd3. After the build, `uv run pytest` must fail only on that node id. All of test_money.py and test_patterns_c.py must pass. The CI coverage gate (`--cov-fail-under=85`, .github/workflows/ci.yml:148) must still hold.
**Risks**
- As drafted, every G3 case ("FR. 19.90", "SFr. 19.90", "Fr.19.90", "Fr. 1'299.90") turns into a leading "." after _strip_noise. So `text.lstrip('.')` would pass G1-G3, and it would also misread "19.90 Fr." as 1990 and ".99" as 99. No planned test rejects that fix.
- As drafted, every G4 case, including "-19.-" and a bare "-", passes under `text.rstrip('-')`. That fix would silently change "19-" and "19.99-" from None to a number, and nothing pins those inputs.
- The plan only says what to do if the pre-existing failure is outside test_money.py and test_patterns_c.py. If it is inside one of them, a builder might change or delete it to get green, and a real test would be lost without anyone deciding to drop it.
- The claim that forced-separator callers get the fix ("for every decimal_sep") is in the prose only. No test exercises it, so moving the rule after inference would still pass the suite.

### softarch

Module boundaries and contracts: the plan keeps the fix inside the internal `scrapper_tool._money` module, and its only importers are `patterns/b.py:39` and `patterns/c.py:39`. `json_ld.py` and `microdata.py` reach it through those two, while `css.py` and `open_graph.py` return raw strings and never parse. So nothing I could find breaks, and this domain needs only that the function's signature stays the same and that its docstring states the new rules as general rules, not as Swiss-only cases. I checked: who imports `_money` and `parse_price` across `src/` and `tests/` (it is not re-exported from any `__init__.py`), the `_extractors` package, the explicit `decimal_sep` callers (only tests), the boundary-tool config (no import-linter or similar in any toml/cfg/ini), ADR directories (none) and the CHANGELOG top (no `[Unreleased]` yet, so the plan's "add if none" applies).

**Constraints**
- `parse_price(value, *, decimal_sep="auto") -> Decimal | None`, `DecimalSep` and `__all__` in `src/scrapper_tool/_money.py:55-58,141-144` are unchanged in the diff. `src/scrapper_tool/patterns/b.py` and `src/scrapper_tool/patterns/c.py` have no source changes; both still reach the parser only through their `_coerce_decimal` wrappers (b.py:119-126, c.py:47-55).
- No new module imports `scrapper_tool._money`, and `_money.py` gains no imports other than the stdlib modules it already uses (`re`, `decimal`, `typing`). It stays a leaf that `patterns` depends on, never the other way round.
- The `_money.py` module docstring, which is the parser's contract, states the dot rule in general terms: a dot right after any letter is never a separator. It is not described only as a Swiss `Fr.` case, because it also changes readings for other inputs that reach Pattern B/C output (for example `"19.99 ea."` today gives 1999 and after the fix gives 19.99; `"Rs.1,299"` changes too). The docstring states that the zero-cents rule applies only to a trailing `[.,]` followed by dashes.
**Risks**
- The dot rule is wider than the Swiss request. Any `<letter>.` in a price string now reads differently. Every case I traced is a correction (e.g. `"19.99 ea."` goes from 1999 to 19.99), and no pinned case in `tests/unit/test_money.py:99-170` has a letter before a dot. Still, Pattern B/C callers will see these new readings, and the docstring and CHANGELOG should say so rather than describe only `Fr.`.
- I could not check consumers outside this repository that call the private `scrapper_tool._money.parse_price` directly. The underscore marks it as internal, so a break there is not a contract this repository promises.

## Decided by the agent

- Should the label-dot rule apply only to a fixed list of tokens (Fr, SFr) or to any dot that directly follows a letter? -- Any dot that directly follows a letter, matched on the raw string before glyph stripping. It handles Fr./FR./SFr./fr. the same way, leaves dots after digits and glyphs alone (so the lone-dot rule is safe), and also fixes the same misreading for other abbreviated labels such as 'Rs. 1,299'. Listed in the changelog entry so the wider effect is visible.
- Which forms of the zero-cents suffix should be supported beyond '.-'? -- Any trailing separator followed by one or more dashes: '.-', '.--' and ',-' (the ',-' form is common in German and Austrian prices). The en dash already works once the label dot is fixed, because _KEEP_RE deletes U+2013, so it gets a test but no rule. A dash that is not after a separator, such as '19-', is left as is and stays None.
- Should the fix cover callers that pass an explicit decimal_sep? -- Yes. Both rules run in _strip_noise, which runs before inference for every decimal_sep, so a forced '.' or ',' also stops seeing the label dot.
- HEAD commit 5d43fd3 says it adds 'one old failing test'. How should the full-suite run treat it? -- Find it with one run before the build. If it is outside test_money.py and test_patterns_c.py, do not fix it as part of this work, and name it in the run report so the final full run's failure is attributed correctly.
- Which full test command should the run use? -- `uv run pytest` after the CI test row's install (dev, full, agent, http). The CI step also adds --cov-fail-under=85. That gate is left out because whether it passes depends on the extras installed and on the browser pin, not on this change. The checks are the CI lint-and-type job verbatim.
- Where should the changelog entry go, given that the newest entry is the released 4.6.1? -- Under an '## [Unreleased]' heading at the top with a '### Fixed' subsection. Choosing a version number is left to the release.
- [developer] Should a dot-grouped price with the zero-cents suffix (`1.299,-`, `Fr. 1.299.-`) read as 1299, or should the plan leave that out of scope? -- Read it as 1299: when the suffix matches, treat every remaining separator as grouping. The suffix itself says the amount has no fractional part, and the alternative turns today's None into a 1000x wrong value.
- [developer] Changelog heading: add a new `## [Unreleased]` section, or write the entry under the next patch version? -- Follow the plan and add `## [Unreleased]` with a `### Fixed` entry at the top. The release step assigns 4.6.2, which is a patch bump because `_money` is private and no exported item changes.
- [quality] Should a trailing minus with no separator before it ("19-", "19.99-", accounting-style negatives) keep returning None? -- Yes. Keep the current behaviour (None) and pin it with tests. The request only asks for the Swiss ".-" form.
- [quality] What should the build do if the pre-existing failing test from 5d43fd3 is in test_money.py or test_patterns_c.py? -- Don't edit or delete it. Leave it failing, record its node id, and report it in the run report for the user to decide.
- [softarch] Should the plan add a non-Swiss letter-dot case (for example `"19.99 ea."` -> 19.99) to the noise-stripping table, so the general rule is pinned and not just the `Fr.` spellings? -- Yes, add one such case to `test_currency_and_stray_text_are_stripped` in card 1. It pins the documented general rule at no cost.

## Tests

**Situation: bugfix.** Each card starts with one reproduction test that must fail first. Its failure text must show the symptom from the Diagnosis (L56, L57). The other cases are there because a goal (G3, G4, G5, G7) or an agreed expert constraint (L63, L64, L132, L146, L147, L176, L178) needs something that fails when that goal is missed. Some cases already pass at HEAD. Those are marked `pinned`, and each names the plan line that asks for it. Every other new case was traced by hand against `_money.py` at HEAD and must fail before the fix.

**Verification command.** The full suite is `uv run pytest`, run after `uv sync --extra dev --extra full --extra agent --extra http`. That is the CI test row in `.github/workflows/ci.yml:148` without the coverage gate (L174). For quick loops while building, use `uv run pytest tests/unit/test_money.py tests/unit/test_patterns_c.py`. The checks are `uv run ruff check src/ tests/ scripts/ && uv run ruff format --check src/ tests/ scripts/ && uv run mypy src/`, which is the CI lint job verbatim.

**What done means.** Every test named below exists and passes. Every test already in `tests/unit/test_money.py` and `tests/unit/test_patterns_c.py` passes with its assertions unchanged (G5). The check command passes. After the build, `uv run pytest` fails only on the node id of the old failing test from commit 5d43fd3, recorded before the build (L97, L149, L179). Every non-ASCII character in a test is built from its code point (`chr(0x2013)`, `chr(0x010D)`), never typed as a literal (L76, L135). `src/scrapper_tool/patterns/b.py`, `src/scrapper_tool/patterns/c.py`, the `parse_price` signature and `__all__` are not changed (L133, L161).

**Existing tests that touch this behaviour** (from L86-L93):

| Test | Mark |
|---|---|
| `tests/unit/test_money.py::test_inference_table` | keep |
| `tests/unit/test_money.py::test_lone_dot_with_three_digits_reads_as_decimal` | keep (G5) |
| `tests/unit/test_money.py::test_explicit_decimal_sep_overrides_inference` | keep |
| `tests/unit/test_money.py::test_currency_and_stray_text_are_stripped` | extend, card 1 (L89) |
| `tests/unit/test_money.py::test_negative_prices_survive` | keep |
| `tests/unit/test_money.py::test_unparseable_input_returns_none` | extend, card 2 (L91) |
| `tests/unit/test_money.py::test_a_bare_separator_is_not_a_number` | keep |
| `tests/unit/test_patterns_c.py` (all) | keep; v1 adds cases (L93) |

### 1: Remove the abbreviation dot after a letter in _strip_noise before glyph stripping, with the Fr. 19.90 reproduction test, the label cases, a docstring row and the changelog entry

The rule is applied to the raw string, before the glyph and grouping strip, so `FR.` and `R.` behave the same as `Fr.` (L63). Unit tests go in `tests/unit/test_money.py`.

- `test_swiss_franc_label_dot_is_not_a_separator`: reproduction. `assert parse_price("Fr. 19.90") == Decimal("19.90")`. Before the fix it must fail, and the failure text must contain `Decimal('1990')`, the symptom from L56.
  proves: G1, N1
- `test_currency_and_stray_text_are_stripped` (extended): new rows `("FR. 19.90", "19.90")`, `("SFr. 19.90", "19.90")`, `("Fr.19.90", "19.90")` and `("Fr. 1'299.90", "1299.90")`. Each one fails at HEAD.
  proves: G3, N1
- `test_currency_and_stray_text_are_stripped` (extended): rows `("19.90 Fr.", "19.90")` and `("19.99 ea.", "19.99")`. One has the label after the number, and the other is a non-Swiss letter-dot. They reject a crude `lstrip('.')` fix, which would give 1990 and 1999, and they pin the general rule from L180. Each one fails at HEAD.
  proves: L146, L180
- `test_currency_and_stray_text_are_stripped` (extended): row `("19.90 R.", "19.90")`. The letter before the dot is the `R` in `_CURRENCY_GLYPHS`. If the rule runs after the glyph strip, the dot follows a space or digit, survives, and the result is 1990. This row pins the order that L63 requires, which `FR. 19.90` cannot do, because the `F` is still there. At HEAD, `"19.90."` gives 1990, so the row fails.
  proves: L63
- `test_dot_not_after_a_letter_stays_decimal` (`pinned`): `parse_price("$.99") == Decimal("0.99")` and `parse_price(".5") == Decimal("0.5")`. Both already pass at HEAD. This keeps the rule limited to a dot right after a letter (L138, L146).
  proves: G5, L146
- `test_label_dot_fix_applies_with_explicit_decimal_sep`: `parse_price("Fr. 19.90", decimal_sep=".") == Decimal("19.90")`. HEAD returns None here. The test fails if the rule is moved after separator inference.
  proves: L172, L61
- `test_module_docstring_has_label_dot_row`: reads `scrapper_tool._money.__doc__` and asserts that some table line starts with ``` ``Fr. 19.90`` ``` and that its next whitespace-separated field is `19.90`.
  proves: G7
- `test_changelog_records_label_dot_fix`: reads `CHANGELOG.md`, with the path built from `Path(__file__).parents[2]`. It finds the first line that mentions `Fr. 19.90` and asserts two things: the nearest `### ` heading above that line is `### Fixed`, and the nearest `## ` heading above that comes before the `## [4.6.1]` heading.
  proves: G7

#### Expert cases (quality)

- **test_dot_after_space_after_letter_stays_decimal (pinned)**: parse_price("USD .99") == Decimal("0.99"). This already passes at HEAD, because the spaces are removed, then KEEP leaves ".99". (catches: A fix that runs `_ABBREVIATION_DOT_RE` after the glyph and grouping join, where the spaces are already gone, sees "USD.99", deletes the dot and returns Decimal("99"). That breaks the plan's raw-string ordering, and every draft case still passes, because "FR." keeps its F after the R glyph is removed, so the dot still follows a letter. No draft input tells raw-first apart from after-space-strip.)
  proves: L63
  risk: A 100x error on a real decimal written after a currency code and a space, made by a fix applied at the wrong step of _strip_noise.
- **test_label_dot_after_non_ascii_letter_is_not_a_separator**: parse_price("K" + chr(0x010D) + ". 19.90") == Decimal("19.90"). This is Czech "Kč.", built from code points so ruff's ambiguous-unicode rule and the file's lookalike rule both stay satisfied. It fails at HEAD, which returns Decimal("1990") because the č and the K are removed and ".19.90" is left. (catches: A regex written `[A-Za-z]\.` instead of the plan's `[^\W\d_]\.` passes every draft label case (Fr, FR, SFr, ea), because they are all ASCII. Here it still returns 1990. The plan and the softarch constraint both say the rule covers a dot after any letter.)
  proves: L163
  risk: The 100x misreading survives for any currency label that ends in a non-ASCII letter, and the docstring claims the rule is general.

### 2: Strip a trailing zero-cents suffix ([.,]-+) after _KEEP_RE, with the Fr. 19.- reproduction test, the suffix, negative and None cases, a docstring row and the changelog line

This card depends on card 1. The suffix rule runs on the cleaned text after `_KEEP_RE`, so currency codes and words after the suffix are already gone when `$` anchors (L64). When the suffix matches, every remaining `.` and `,` is grouping, for every `decimal_sep` (L132, L176). Unit tests go in `tests/unit/test_money.py` under a `# --- zero-cents suffix ---` banner.

- `test_swiss_zero_cents_suffix_reads_as_whole_number`: reproduction. `assert parse_price("Fr. 19.-") == Decimal("19")`. Before the fix it must fail with `assert None == Decimal('19')`, the symptom from L57.
  proves: G2, N2
- `test_zero_cents_suffix`: parametrised over `("19.-", "19")`, `("19.--", "19")`, `("19,-", "19")`, `("Fr. 1'299.-", "1299")` and `("-19.-", "-19")`. Each row fails at HEAD. The `-19.-` row checks that a leading minus still makes the price negative.
  proves: G4, N2
- `test_zero_cents_suffix` (rows for text after the suffix): `("19.- CHF", "19")` and `("19,- EUR", "19")`. At HEAD both clean to `"19.-"` or `"19,-"` and return None. They fail if the suffix regex is anchored on the raw string rather than on the text left after `_KEEP_RE`. Both separators are covered.
  proves: L64, N2
- `test_en_dash_zero_cents_reads_as_whole_number` (`pinned`): `parse_price("Fr. 19" + "." + chr(0x2013)) == Decimal("19")`. It already passes at HEAD by accident, because the two dots are treated as grouping. L64 asks for this test even though no new rule is needed.
  proves: G4, L64
- `test_zero_cents_suffix_makes_every_separator_grouping`: `"1.299,-"`, `"Fr. 1.299.-"` and `"1,299.-"` each give `Decimal("1299")`, and `parse_price("1.299,-", decimal_sep=",") == Decimal("1299")`. This rejects the 1000x misreading (1.299) that happens when the suffix is stripped but the remaining dots are left alone.
  proves: L176, L132
- `test_trailing_dash_without_separator_stays_none` (`pinned`): `parse_price("19-") is None` and `parse_price("19.99-") is None`. Both already return None at HEAD. They reject an `rstrip('-')` fix.
  proves: L178, L147
- `test_unparseable_input_returns_none` (extended, `pinned`): new rows `"Fr."` and `"Fr. .-"` must return `None`. Both already return None at HEAD. The existing `"-"` row stays.
  proves: G4, L65, L91
- `test_module_docstring_has_zero_cents_row`: some line of `scrapper_tool._money.__doc__` starts with ``` ``Fr. 19.-`` ```, and its next whitespace-separated field is `19`.
  proves: G7
- `test_changelog_records_zero_cents_fix`: the first `CHANGELOG.md` line that mentions `Fr. 19.-` sits under a `### Fixed` heading, in the section above `## [4.6.1]`.
  proves: G7

#### Expert cases (quality)

- **test_zero_cents_grouping_holds_under_forced_decimal_sep**: parse_price("1.299,-", decimal_sep=".") == Decimal("1299"), parse_price("1,299.-", decimal_sep=",") == Decimal("1299") and parse_price("Fr. 19.-", decimal_sep=",") == Decimal("19"). Each fails at HEAD, where the result is None because the leftover "-" makes the Decimal invalid. (catches: The draft's only forced-separator case is parse_price("1.299,-", decimal_sep=","). It passes even if the separators are never deleted, because forcing "," turns the dot left after stripping the suffix into grouping. A fix that strips the suffix but relies on inference to drop the other separators, or that drops them only when decimal_sep is "auto", therefore passes the draft and returns Decimal("1.299") on these inputs. That is the 1000x error L132 and L176 rule out, reached through the forced-separator path L61 promises.)
  proves: L132
  risk: A 1000x wrong price for callers that pass decimal_sep explicitly on a dot-grouped or comma-grouped price with the zero-cents suffix.

### v1: Prove both through Pattern C extract_via_selectors on HTML whose price element reads Fr. 19.90 and Fr. 19.- with default_currency CHF

These tests run on the real pieces: selectolax HTML parsing, then `patterns/c.py`, then `_money.parse_price`. The price is element text, with no `content` or `data-price` attribute, so the test goes through the text path at c.py:153-157 (L148). Each assertion compares the whole tuple with `==`. The tests go in a new `class TestSelectorSwissFranc` next to `TestSelectorWithDefaultCurrency`.

- `TestSelectorSwissFranc::test_label_dot_price_via_selectors`: `extract_via_selectors('<span class="price">Fr. 19.90</span>', price_selector=".price", default_currency="CHF") == (Decimal("19.90"), "CHF")`
  proves: N1, G6
  file: tests/unit/test_patterns_c.py
- `TestSelectorSwissFranc::test_zero_cents_price_via_selectors`: `extract_via_selectors('<span class="price">Fr. 19.-</span>', price_selector=".price", default_currency="CHF") == (Decimal("19"), "CHF")`
  proves: N2, G6
  file: tests/unit/test_patterns_c.py

#### Expert cases (quality)

- **TestSelectorSwissFranc::test_split_currency_markup_via_selectors**: extract_via_selectors('<span class="price"><span class="cur">Fr.</span> 19.90</span>', price_selector=".price", default_currency="CHF") == (Decimal("19.90"), "CHF"), and the same markup with " 19.-" == (Decimal("19"), "CHF"). The price is element text with no content or data-price attribute. The expected value is the same whether text(strip=True) joins the two nodes with or without the space. (catches: Real shop markup usually puts the label in a child element. Then the text path at c.py:156 hands parse_price a joined string, possibly "Fr.19.-", which is a form no unit case covers for the suffix. A fix that only works on the clean single-node string "Fr. 19.90", for example one that matches "Fr. " with its space, passes both draft v1 cases and fails here.)
  proves: N1
  risk: The fix passes the extractor test but misses the common nested-markup form that real Pattern C pages produce.


### Decided by the agent

Decided: L56 gives the symptom as the text 'Decimal('1990') != Decimal('19.90')', but pytest prints 'assert Decimal('1990') == Decimal('19.90')'. Which text has to appear in the failure? -- The symptom is the wrong value. The failure text of the reproduction test must contain Decimal('1990') (card 1) and 'assert None == Decimal('19')' (card 2), not the exact '!=' wording.

Decided: G7 (docstring row and changelog entry) is documentation. How does a test cite it? -- Use pytest tests that read _money.__doc__ and CHANGELOG.md. The changelog check finds the entry by the nearest '### Fixed' heading above the mention, so it still passes after the release renames [Unreleased] to a version.

Decided: The developer's grouped zero-cents cases (1.299,-, Fr. 1.299.-, 1,299.-) were accepted in 'Decided by the agent' (L176) but never added to G4. -- Test them in card 2 and cite L176/L132 rather than G4.

Decided: Add the label-dot cases to the existing test_currency_and_stray_text_are_stripped table, or create a new table? -- Extend the existing table, as L89 says. The new rows go after the existing rows, which stay unchanged.

Decided: Some new cases already pass at HEAD ($.99, .5, 19-, 19.99-, Fr., Fr. .-, the en-dash form). -- Mark each one pinned and cite the plan line that asks for it (L64, L65, L138, L146, L147, L178). They cannot be failing-first reproductions.

Decided: The old failing test from commit 5d43fd3 makes a full run of uv run pytest fail. The CI coverage gate --cov-fail-under=85 is also left out. -- Record that test's node id before the build. Done means the full run fails only on that id. The coverage gate stays out, as decided at L174.

Decided: Should a row pin the label-dot rule's order relative to the glyph strip, given that 'R.' is a rare real-world label? -- Yes, one row: ("19.90 R.", "19.90"). L63 gives that order as the reason for the design, and no other case would fail if it were reversed.

Decided: Which input should show text after the zero-cents suffix? -- Use ASCII currency codes ("19.- CHF", "19,- EUR") rather than a euro glyph. This avoids non-ASCII literals and still fails a raw-anchored regex for both separators.

## Known failures

Tests that failed before this change. A full run passes while only these fail.

- tests/unit/test_zz_old_failure.py::test_old_failure_of_the_test_copy

## Run status

- Date: 2026-12-02
- Run branch: uw/run/plan-swiss-franc-prices-in-parse-price-fr-19-90-fr-19
- Cards: 3 committed
- Harvest: none
- Report: .ultimate-workflow/run/plan-swiss-franc-prices-in-parse-price-fr-19-90-fr-19/report.md
