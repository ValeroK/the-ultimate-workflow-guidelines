---
tier: light
plan_confirmed: true
tests_confirmed: true
setup: uv sync --frozen --extra dev --extra agent --extra http
test_command: uv run --frozen --no-sync pytest tests/unit -q
test_related_command: uv run --frozen --no-sync pytest -q {tests}
experts: []
confirmed_settings: {"test_command":"6b2b389c","volatile_paths":"e3b0c442","known_failures":"e3b0c442","full_suite_paths":"e3b0c442","experts":"","cards":{"money":"6ce259cd","links":"cda9be0f"},"setup":"21ac677d","user":{"goals":"f4917c56","needs":{},"commands":{"setup":"21ac677d","test_command":"6b2b389c","test_related_command":"66328f4e"},"questions":[]},"parts":{"the opening text":"cb3f91d5","the section Goal":"28326b09","card money":"a6b8cd99","card links":"13d6407b","the section Verification":"3fc6453d"},"tests":"ace87616","testsSeen":"ace87616","lines":"cb3f91d5c85dec923eed03b97fff57660f571842b0634e351b4a341e842f67b15692507a76ffd2727dbe4954809373283fc6453d8b1a2bca25215d2a5f0ac289c99024391c0339fa8c81dbbe84bce2e4566e47f33eacdc035392f9842c1d6ce71b5b3930","accepted":"09a2ce10"}
confirmed_hash: 976d16d8a96995cf
---

# Plan: whole prices, and vendor status pages

## Goal

- G1. A price written as a whole amount with a dash, for example `19,-`, is read correctly.
- G2. A caller can get the public status page of a bot protection vendor.

## Decisions

- Accepted during the run for card links: - service: calls the external host www.cloudflarestatus.com in src/scrapper_tool/_vendor_links.py - declared: The code names a new external host that the plan does not name: it returns https://www.cloudflarestatus.com/ for cloudflare.

## Cards

- money: `parse_price` reads `19,-` and `19.-` (German and Swiss shops) as a whole amount. Today it returns `None`.
  paths: src/scrapper_tool/_money.py, tests/unit/test_money.py
  status: committed a01c59a31f54
  committed: a01c59a31f54
- links: A new module `scrapper_tool._vendor_links` with one function, `status_page_url(vendor)`. For `cloudflare` it returns the web address of the vendor's public status page. For any other name it returns `None`.
  paths: src/scrapper_tool/_vendor_links.py, tests/unit/test_vendor_links.py
  depends: money
  status: committed afaea5ac92c5
  committed: afaea5ac92c5

## Verification

The full test command passes, apart from the old failures that the run records.

## Tests

**Verification command:** `uv run --frozen --no-sync pytest tests/unit -q`

### money: whole amounts with a dash

In `tests/unit/test_money.py`:

- `19,-` gives `Decimal("19")`.
- `19.-` gives `Decimal("19")`.
- `1.299,-` gives `Decimal("1299")`.
- A minus sign in front keeps its meaning: `-5,00` gives `Decimal("-5.00")`.

### links: the status page

In `tests/unit/test_vendor_links.py`:

- `status_page_url("cloudflare")` returns a text that starts with `https://` and contains `cloudflare`.
- `status_page_url("unknown-vendor")` returns `None`.

## Run status

- Date: 2026-11-28
- Run branch: uw/run/testrun
- Cards: 2 committed
- Harvest: uw/harvest/testrun
- Report: .ultimate-workflow/run/testrun/report.md
