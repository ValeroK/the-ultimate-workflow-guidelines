# Value review: what each part of the plugin contributes (2026-12-01)

Read-only analysis of every value ledger and run record on this machine. Nothing was changed. Sources: 13 `ledger.jsonl` files under `~` plus the demo run's ledger in the session scratchpad, 8 `run/*/report.md`, 8 `review-lane.json`, the experts' skill files (word counts), the harvest branches (`git log`, merged or not), and `evals/experts/results/README.md`. The other scratchpad ledgers are copies or prefixes of the plugin ledger, or test fixtures, so they are left out. No `.env` or credential file was read.

## Data limits (read first)

- **13 runs, 3 codebases.** 8 runs are on the same test copy (scrapper-tool) and the same kind of change (a price-parsing fix of about 10 lines). The plugin repo has 3 runs, but they hold 189 of the 269 catches and 66% of all tokens (29.9M of 45.1M). The-ceo has 2. Treat any per-expert figure outside quality and developer as anecdote.
- **Not recorded in any ledger:** the plugin version, the tier, tokens per lane (only per phase), and refuted findings (only the run reports count them). Versions below are inferred from commit dates. Tier comes from a `tier:` line in the plan (only 2 plans have one) or from the run prompt.
- `unique` is `unknown` on 239 of 269 catches. Plan and tests catches are never verified (no verdict). Critic catches do not name the angle. Plan and tests findings carry no `basis`, so skill use can be measured only at review. In-run reviews log `skillsLoaded: {}` in the ledger; the real list is only in `review-lane.json`.
- `settle` rows ("fixed by card X") are written only by runs. Most experts-check catches show `open` even when they were fixed by hand later, so "fixed" is a lower bound.
- One ledger row is duplicated: the-ceo-schedule plan, 490,698 tokens, at 09:01 and 13:00.

## The runs

Tokens are rounded to thousands (k) and given with the agent count. "run" covers build, review and harvest together.

| # | Run | Project | Date | Version (inferred) | Tier | Phases: tokens / agents | Experts selected |
|---|---|---|---|---|---|---|---|
| 1 | telegram-ask-buttons | the-ceo | 11-23 | 5.2.1 | not recorded | plan 294k/11, tests 207k/9 (no build) | softarch, data, security, developer, quality, architect |
| 2 | schedule-full-day | the-ceo-schedule | 11-25 | 5.2.1 | not recorded | plan 491k/8 (row twice), tests 528k/8, run 648k/18 + 2,378k/62 | frontend, developer, quality (+softarch, security at review) |
| 3 | needs-driven-flow | plugin repo | 11-24..25 | 5.2.1 + dev | not recorded | plan 298k/10 (abandoned) + 368k/12, tests 167k/9, run x6 7,647k/328, experts 1,125k/8 | quality, genai, developer, softarch, security, devops |
| 4 | run-faults | plugin repo | 11-25..26 | 5.3.0-dev | not recorded | tests 1,309k/9, experts x4 5,276k/36 | the 6 above + architect |
| 5 | lighter-flow | plugin repo | 11-26..12-01 | 5.3.0-dev to 5.6.x | not recorded | tests 1,294k/9, experts x19 15,242k/173 | up to 8 (adds data) |
| 6 | demo testrun | scrapper copy (scratchpad) | 11-28 | before 5.3.0 | light | run 394k/22 + 746k/40 | developer, softarch, quality (review) |
| 7 | Run 1 parse-price-fr | scrapper-tool | 11-28 | 5.3.0 | full (prompt) | plan 129k/7, tests 111k/7, run 818k/56 | quality, developer |
| 8 | Run 2 by hand | scrapper-tool-byhand | 11-28 | 5.3.0 | n/a | experts 82k/4 | quality, developer |
| 9 | Run 1b swiss-price | run1b | 11-29 | 5.3.0 + fix batch | not recorded | plan 152k/7, tests 124k/7, run 947k/63 | developer, quality |
| 10 | Run 1c swiss-price | run1c | 11-29 | 5.3.0 + fix batch | not recorded | plan 231k/11, tests 196k/7, run x4 761k/51 | developer, quality, softarch |
| 11 | Run 1d trailing-dash | run1d | 11-29 | 5.3.0 + fix batch | light | plan 100k/5, tests 165k/7, build 181k/7, experts 98k/3 | quality, developer |
| 12 | Run 1e swiss-franc | run1e | 11-30 | 5.4.0 | not recorded | plan 195k/7, tests 192k/7, run 717k/36 | developer, quality |
| 13 | Run 2a fr-price | run2 | 12-01 | 5.6.0 | not recorded | plan 128k/5, tests 208k/7, run 678k/37 | developer, quality |

Totals by phase: plan 2,877k (491k of it the duplicate row), tests 4,501k, run 15,734k, build by hand 181k, experts check 21,823k. All phases: 45.1M tokens. The ledgers record 50 workarounds.

## 1. Catches by stage and by origin

**By stage.** Confirmed means the verifier confirmed it (in-run review and experts check) or the build recorded it as confirmed.

| Stage | Recorded | Confirmed | Fixed (settled) | unique yes / no / unknown |
|---|---|---|---|---|
| plan | 18 | 0 (never verified) | 0 | 0 / 0 / 18 |
| tests | 11 | 0 (never verified) | 0 | 6 / 0 / 5 |
| build | 1 | 1 | 1 | 0 / 0 / 1 |
| review inside a run | 49 | 49 | 33 | 0 / 0 / 49 |
| experts check (before commit) | 190 | 190 | 34 | 18 / 6 / 166 |
| **total** | **269** | **240** | **68** | 24 / 6 / 239 |

189 of the 190 experts-check catches come from the plugin repo (runs 3 to 5).

**By origin**, confirmed catches, with plan and tests counts given as recorded but unverified:

| Origin | plan (unverif.) | tests (unverif.) | review in run | experts check | Confirmed | Unique yes | Fixed |
|---|---|---|---|---|---|---|---|
| expert: quality | 8 | 6 | 18 | 66 | 84 | 10 | 24 |
| expert: developer | 6 | 0 | 12 | 43 | 55 | 4 | 14 |
| expert: softarch | 0 | 0 | 3 | 22 | 25 | 2 | 5 |
| expert: genai | 0 | 0 | 3 | 19 | 22 | 2 | 7 |
| expert: security | 1 | 0 | 1 | 14 | 15 | 1 | 2 |
| expert: architect | 0 | 0 | 0 | 15 | 15 | 0 | 1 |
| expert: devops | 0 | 0 | 0 | 11 | 11 | 5 | 5 |
| expert: frontend | 2 | 0 | 1 | 0 | 1 | 0 | 1 |
| expert: data | 1 | 0 | 0 | 0 | 0 | 0 | 0 |
| test critics (4 angles, not split) | - | 5 | - | - | 0 | 0 | 0 |
| lens: correctness | - | - | 6 | - | 6 | 0 | 5 |
| lens: test-coverage | - | - | 2 | - | 2 | 0 | 2 |
| lens: simplicity | - | - | 2 | - | 2 | 0 | 1 |
| lens: surgical-scope | - | - | 1 | - | 1 | 0 | 0 |
| lens: security (general, ran 4 times) | - | - | 0 | - | 0 | 0 | 0 |
| build agent | - | - | - | - | 1 | 0 | 1 |

**Precision.** Only the run reports count refuted findings.

| Where | Kept | Refuted or dropped | Precision |
|---|---|---|---|
| In-run verifier (8 reports) | 28 confirmed | 1 refuted, 0 unverified | 97% |
| Experts check (plugin repo, 26 rows): findings against concerns | 156 findings | 274 concerns (out of lane or demoted) | 36% become findings |
| In-run expert lanes (`review-lane.json`) | 22 findings | 41 concerns | 35% |
| Duplicates: the-ceo-schedule review | 11 confirmed | one stray file reported by 4 lanes (surgical-scope, developer, softarch, security) | at least 3 of 11 repeat one finding |
| Offline eval, developer on real defects (`evals/experts/results`) | expert 4 of 8 cases, plain reviewer 4 of 8 | expert 3 of 18 benign false-positive runs, plain reviewer 0 of 18 | expert adds noise on real code |

The verifier almost never refutes a finding (1 in 29), so it adds little filtering. The real filter is the expert's own lane rule, which turns about two thirds of what experts write into concerns.

## 2. Cost per catch by lane

The ledger has no tokens per lane. Per-expert figures are estimates: each phase's tokens divided by its agents, times the number of runs that expert ran in. In-run review lanes cannot be split from build tokens.

| Lane | Tokens (est.) | Confirmed | Tokens per confirmed | Fixed | Tokens per fixed |
|---|---|---|---|---|---|
| Experts check: quality | 2,408k (26 runs) | 66 | 36k | 12 | 201k |
| Experts check: developer | 2,350k (25) | 43 | 55k | 6 | 392k |
| Experts check: softarch | 2,355k (24) | 22 | 107k | 4 | 589k |
| Experts check: genai | 2,355k (24) | 19 | 124k | 4 | 589k |
| Experts check: architect | 1,946k (18) | 15 | 130k | 1 | 1,946k |
| Experts check: security | 2,296k (23) | 14 | 164k | 2 | 1,148k |
| Experts check: devops | 2,216k (22) | 11 | 201k | 5 | 443k |
| Experts check: data | 1,191k (13) | 0 | none | 0 | none |
| Tests: quality cases | 539k (11) | 6 unverified, all unique | 90k | - | - |
| Tests: security / genai / frontend / data cases | 331k / 308k / 66k / 23k | 0 | none | - | - |
| Tests: drafter + critics (the rest of the phase) | about 3,234k | 5 unverified | about 650k (upper bound) | - | - |
| Plan: quality / developer | 325k / 325k (10 runs each) | 8 / 6 unverified | 41k / 54k | - | - |
| Plan: softarch, genai, architect, devops | 227k together | 0 | none | - | - |
| Whole run phase (build + review + harvest) | 15,734k | 49 | 321k | 33 | 477k |
| Whole experts-check phase | 21,823k | 190 | 115k | 34 | 642k |

Diminishing returns in repeated checks: lighter-flow ran the experts check 19 times (15.2M tokens). Rounds 1 to 3 found 14, 7 and 5 findings. Rounds 8 to 19 averaged 2.2 findings for about 455k tokens each.

## 3. Skills: loaded, cited, never cited

Citations are measured only at review: the ledger's `uncited` list for experts checks, and `basis: skill:<name>` in `review-lane.json` for in-run reviews.

| Skill | Loads (all stages) | Review loads | Cited at review | Words (all files) | Selector at review |
|---|---|---|---|---|---|
| test-craft | 37 | 25 (+8 in run) | 17 (+2 in run) | 2,153 | test file names |
| failure-handling | 28 | 21 (+5) | 7 (+1) | 1,402 | error-path words |
| surgical-change | 26 | 25 (+8) | 1 | 685 | **always** |
| engineering-principles | 28 | 25 (+8) | 0 | 1,190 | **always** |
| simplification | 26 | 25 (+8) | 0 | 849 | **always** |
| typescript-craft | 23 | 23 (+2) | 0 | 2,140 | any .js/.ts file |
| eval-integrity | 25 | 19 | 0 | 1,012 | `judge, rubric, held.out, few-shot` |
| python-craft | 3 | 2 (+7) | 0 | 1,658 | any .py file |
| personal-data-exposure | 7 | 6 | 0 | 1,455 | logging words |
| web-performance | 5 | 5 | 0 | 1,898 | config file names |
| schema-evolution | 5 | 5 | 0 | 1,310 | schema files |
| rag-retrieval | 5 | 5 | 0 | 788 | embedding words |
| erasure-and-retention | 4 | 4 | 0 | 1,211 | delete words |
| test-gates, pipelines-and-deploys, ci-workflow-security, agent-loops-and-tools, bedrock-and-agentcore | 2 to 7 each | 2 each | 0 | 1,142 (test-gates) | CI or SDK names |
| Plan and tests only: module-boundaries, dependency-discipline, telemetry-in-code, 7 frontend skills | 1 to 3 each | (frontend skills 3 at one in-run review) | not measured (0 at review) | - | model choice |

Basis of findings at review: experts check, 156 findings: skill 32 (21%), the expert's own reference 61 (39%), general knowledge 63 (40%), missing 0. In-run reviews, 22 findings: skill 3, reference 10, general 9. Two skills earn all the skill citations but one: test-craft (19) and failure-handling (8).

What keeps the other skills unused, from this evidence:
- **Selection too broad, not findings never asked to cite.** Every finding already states a basis (`missing` is 0). The three `always` developer skills were loaded 99 times and cited once. `typescript-craft` and `python-craft` load on any matching file extension: 34 loads, 0 citations. `eval-integrity` matches words that the plugin repo uses everywhere: 19 loads, 0 citations.
- **Overlap with the expert's own reference.** The reference is cited about twice as often as all skills together. Surgical scope and simplicity also have their own general lenses.
- **Length is not the cause.** test-craft is the longest skill (2,153 words) and the most cited. Short skills such as surgical-change (685) are not cited.

Concrete suggestions:
1. At review, remove `surgical-change`, `simplification` and `engineering-principles` from the developer's list (keep them at build, where they act as a brief). This saves about 2,700 words per developer review.
2. At review, drop the per-language craft skills, or load one only when a line its checklist names is in the diff. At minimum, remove it from review and keep it at build.
3. Narrow `eval-integrity`'s selector to eval files (for example `evals/**`, `*judge*`), not words in any diff.
4. Do not add a "must cite" rule. Instead, after one more real run, delete from the review stage each skill still at 0 citations.

## 4. Experts that never (or barely) caught anything

| Expert | Rows selected / ran | Confirmed | Projects selected in | Notes |
|---|---|---|---|---|
| data | 15 / 15 | 0 (1 unverified plan note in the-ceo) | the-ceo (Telegram buttons), plugin repo (lighter-flow, 13 checks) | About 1.2M tokens in checks. The plugin repo has no database. Selected on delete and retention words in plugin code. |
| frontend | 4 / 4 | 1 | the-ceo-schedule only | Its 12 tests cases were never recorded as catching anything. Its 1 review find was fixed. |
| architect | 20 / 19 | 15, none unique, 1 fixed | the-ceo, plugin repo | Its plugin finds are code-correctness bugs (resume, records, baseline), not service architecture. They overlap developer and quality. |
| security (tests stage) | 4 runs, 32 cases | 0 | the-ceo, plugin repo | At review: 15 confirmed, 2 fixed. Some were real high-severity injection and escaping bugs in the plugin. |
| genai, data, frontend (tests stage) | 3, 1, 1 runs (24, 6, 12 cases) | 0 | plugin repo, the-ceo | Tests-stage catches come only from quality and the critics. |
| softarch, genai, architect, devops (plan stage) | 4, 2, 1, 1 runs | 0 | all | At plan, only quality, developer, frontend, data and security wrote catches. |
| general security lens | 4 in-run reviews | 0 | scrapper-tool | The correctness lens found 6, including the `12.50.-` class of bug that Run 1 missed. |

In scrapper-tool (8 runs), only quality, developer and softarch were selected. Softarch caught 2 in the demo run and nothing in Run 1c.

## 5. What the harvest produced

| Run | Proposals | Kinds | Accepted (merged into main) |
|---|---|---|---|
| Run 1 parse-price-fr | 1 | progress.md (names the wrong fix commit: fault 5 in the memory notes) | no, branch open |
| demo testrun | 1 | progress.md | no, branch open |
| the-ceo-schedule | 2 | progress.md, a CLAUDE.md gotcha | no, branch open |
| plugin needs-driven-flow | 2 | progress.md, memory topical (`memory.md`, `memory/workflows-authoring.md`) | no, branch open (the topical file exists in main, but the harvest commit is not in main) |
| Run 1b, 1c, 1e, 2a | 0 | - | - |

Total: 6 proposals from 4 harvests, 0 accepted. Four of the six are progress notes. Only 2 are reusable lessons (one gotcha, one memory topical). Harvest tokens are not recorded on their own.

## 6. How the numbers differ between runs

| Comparison | What changed | Numbers |
|---|---|---|
| Same scrapper fix, by version | Run 1 (5.3.0), 1b and 1c (5.3.0 + fix batch), 1e (5.4.0), 2a (5.6.0) | Run phase 818k/56, 947k/63, 761k/51 (4 sessions, nothing kept), 717k/36, 678k/37. Plan + tests 239k, 277k, 426k, 387k (on Opus), 337k. Confirmed review catches 3, 3, 0, 4, 2. |
| Light against Full | 1d light by phases; demo light as one run | 1d: 544k for everything, 1 build catch + 2 unverified critic notes, 0 review findings. Demo: 1,140k with 9 confirmed review catches, more than any full scrapper run. Light was not reliably cheaper and did not catch less. |
| Real project against test copy | the-ceo-schedule: 5 experts at review | 3,026k run, 11 confirmed (several duplicates), stopped once on a scope decision. Scrapper full runs: 0 to 4 confirmed for 680k to 950k. |
| Plugin repo (self-review) | 6 to 8 experts every round, 24 experts checks | 21.6M tokens, 189 confirmed, 34 fixed. Per round, the first check found 28, later rounds 0 to 3. Every expert ran on every round, including data and architect. |
| Tests-stage expert cases | casesAdded across runs | quality 5 to 10 per run (6 unique catches). security, genai, data, frontend: 58 cases, 0 catches. Run 1e: the planned quality cases were missing and were added back at review (F1). |
| Workarounds | per run row | 50 in all. Most are on plan and tests rows (confirm refused by auto mode, hand-added proves/risk lines). Run rows have almost none. |

## 7. Five changes this evidence supports

Each one removes something, on the host's defaults (AGENTS.md, "Simple, on the host's defaults"). The catches each would cost are counted from the tables above.

| # | Change | Evidence | Saves | Catches lost |
|---|---|---|---|---|
| 1 | At review, stop loading the three `always` developer skills and the per-language craft skills. Keep them at build. | 133 loads at review, 1 citation (surgical-change). The expert's reference and the simplicity and surgical-scope lenses cover the same ground. | About 4,000 to 5,000 words per developer review agent, on every review | about 1 (its basis would become "reference") |
| 2 | At the tests stage, only quality adds expert cases, plus the four critics. The other experts give their risks at plan and review only. | All 11 tests-stage catches came from quality (6) and the critics (5). security, genai, data and frontend added 58 cases and caught nothing, for about 730k tokens. | One agent per extra expert per tests stage, and smaller test plans | 0 recorded |
| 3 | One review per change: the run's review is the review. A later experts check re-checks only the new delta, and only with the experts that had a finding. Never re-run the full panel on the same plan. | Lighter-flow: 19 full checks for 15.2M tokens. Rounds 8 to 19 averaged 2.2 findings for 455k each. This supports the 5.6.0 P8 rule and the simplify decision to merge review and experts check. | Most of the 21.8M experts-check tokens | Few: late rounds found 2 per round, and the delta still gets checked |
| 4 | Pick review experts from the diff alone, with each expert's selector on the changed files. Today the plan's list carries forward, and the check can only add. | data: 15 selections, 0 confirmed, about 1.2M tokens. architect: 1 fixed for about 1.9M. devops caught 5 unique, fixed bugs only when CI files changed. Its selector would keep it there. | Data and architect on most diffs. This also removes the separate "can only add" rule. | 0 for data. Architect's catches overlap developer and quality (none unique). |
| 5 | Run one general lens (correctness) beside the experts. Drop the general security lens: the security expert covers it when its selector matches. | Security lens: 0 catches in 4 runs. Correctness lens: 6 confirmed, 5 fixed, including the `12.50.-` bug that the experts missed in Run 1. | One agent per review | 0 recorded |

Not in the top five, because each adds a field rather than removing anything. Still, without them the next review cannot get firmer numbers:
- Write `pluginVersion` and `tier` on each run row.
- Write tokens per lane.
- Write refuted findings to the ledger (they are only in the reports).
- Have the `unique` computation actually run (89% `unknown`).

The `value` skill reports would then answer questions 1, 2 and 6 directly.

## Decisions (the user, 2026-12-01)

1. **Skills at review:** stop loading the always-on developer skills and the per-language craft skills at review. Keep them at build.
2. **Tests stage:** only the quality expert adds expert cases. The critics, the draft, the merge and the code checks stay.
3. **Re-checks after a review:** look only at the new changes, with only the experts that had findings.
4. **Review experts:** picked from the diff alone, by what the changed files are. No plan expert list and no recheck agent.
5. **Lenses:** keep all of them (correctness, simplicity, surgical-scope, test-coverage, and security where it runs).
