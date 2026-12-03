---
phase: done
plan_confirmed: true
tests_confirmed: true
setup:
test_command: node --test ".cursor-plugin/ultimate-workflow/hooks/**/*.test.js" "evals/**/*.test.js" mirrors.test.js
test_related_command: node --test {tests}
full_suite_paths:
volatile_paths:
confirmed_settings: {"test_command":"c5ce4a72","volatile_paths":"e3b0c442","known_failures":"e3b0c442","full_suite_paths":"e3b0c442","cards":{"light-run":"a64be8a3","security":"f4b813e6","notes-key":"8ab21b33","card-experts":"8f2ec986","docs":"3f09b622","v1":"3895d81a","v2":"358dbf36","v3":"a738dddc","v4":"dc4292f1"},"user":{"goals":"f5c5b33d","needs":{"N1":"98d2e96a","N2":"90392fc3","N3":"fd17bfeb","N4":"e0d47826"},"commands":{"test_command":"c5ce4a72","test_related_command":"f8c5a9a3"},"questions":[]},"parts":{"the opening text":"cb3f91d5","the section Feature":"cbbbaf43","the section Goal / success criteria":"885511e1","the section Files explored":"cac3a332","the section Existing-design review":"4d30b10c","the section Deviation justification":"7e1b18c9","the section Needs":"12ab74dd","the section Situation":"56b297cc","card light-run":"afd52847","card security":"b932f7ad","card notes-key":"6df1b601","card card-experts":"6e4e707e","card docs":"a34d92b6","card v1":"f29fc37a","card v2":"5921df37","card v3":"923cbe4f","card v4":"ccfd9b9b","the section Detail for the build":"0e1747d5","the section Before and after the build":"2ca4c649","the section security":"fe34cb2e","the section quality":"f0f36a5d","the section developer":"8c795307","the section softarch":"1f519288","the section devops":"ebaa6d3c","the section Open questions":"7b43938f","the section Decided by the agent":"c4b28c2e"},"tests":"3d94cd7e","testsSeen":"3d94cd7e","lines":"cb3f91d504e703f0453d01de98ea2431bce7e2dd51ce52cdda6e089f364b6fcfdcaed3c23251417e4099476ac8f01cd7c6696163d101417a04712cff8a616dd850addbbbe07990985d074c624bf49fe105de6b7370294c1ec0393cbe419cd71f4199ba457528ad0944ba99aab124ad744512e056dd135e9fcb59bef5a3a102181fbeb01e49ff7a3716bf64cc00204bf8899368f55f96fd1e88cfe8d8e1afda0b295046274fd27fdb7b3b0d9332e83ece14b150dc000b9f5490d8d0b12df80bfbefdad088504f849c8c4fa418c57a8229b67d92a87e1b18c9df8e29d53aa037eec2889e4328b97a8f302a22bcff64b454006adfed590e6750bef084e46874522eb58912f26d7c8f6146e2e11a4bbd3d9012ea12eaf38f779db5b54798f759d06fd4d745ed708df30856f53761b8323812a7554b69896012b74db3d90cb0634e3534b779434f68723fe1c8ce5bd3f5076033528b667ae52ba947a9a994b2ac6c24074f0cbe521d2fdd28e6c84909ac2c07461829673eb17a8f9ae71dd167cc43bab91302f23d823e782675bbcd5e1630a7527060731ed55717e609a9efcd5afbb14004d750ffabca326eb0e35b6874216b7f822c926d817f88bedba64c8cb7154b29b90ac82fd39c47d98193100991a82e83a54ce02b9ecbc4554f592e591dd5c280b44d8f7154cf70d9ffcf68dc8db489c90f46d0543d7f41bf67865a969772c5e87dc05d239894b539146e5597970301a1a564447f1a6a0828e10c80ad61f056465fe88989618ff7b254e80bc7fd83dc717c2e8617996ad7ad20553297e18553893a358da483969a3e16591c7e467eb78f4f72e506e3dfb6a450489866bbd72a57b6c9ec830884d2b6b8fbaafb775f55d9dada3245854f61e9b3e49c9ac9c216117c02157d15237b7b43938f694738b8e12202c5fba43677b6b0b5b8cc099ef5bb7abb18da1b0a6ea6ef062245dd715c1eb04401571286da4a0f833ffaf2be0d3ffa974b0e05f6f52651b3137b3af2298b1a2bca9876f1511761fca0acb4b7f67039e0a6061fc883b0535922898157e3a4c98594f4bee64becbe8891f9572dd145618eb79c581c6633f40f6a5b8f83382d0bb8f92d3c5b070654ecdee361cbe5e95eda91edbdc4e5916020829e0ed2d0730d956ec348c59f2a2989e8f06253cb11c6dc1bcf1d2c8f5d941c645ba2253b5dadaa31e7890f3ee9d7347798a992be350dcc64d0e9eed1fc3e16a2222a5bb68ae8b3b284e3441dcf76c784bf84b9a0e53d4c8eac69bdcd6fde5e3b45c3d59e10145a091c201ecbf1cb2133e0ec24d45f24e4d0b69f250c812f31a4b51c9dcd06da82dd4c3b3f03e1717a37d1c3007bc91246e56e110f89a4468d5ba77d630e8735e0df3646ac10a67b5de89788746a34b87339036d3359dcc6f3a953d587a2d5a11688c592c759c88653b9d13f6c143bed269660ebe2986d9a3a7b15bdd4ea81dca942a9828267393f57ffe8ec4c4078a92af405e88ba2996f0891b7ad9b2ae6aaa9e3824958754130fcb891895979715228324bbb727d6635a61913b42e2cc517e145df870855d692601d4b0ee0e6448821a04fd9c647d1b653e2bfc4bb99fae33152f42ec66251e496501ef5bab716ddd9b672595d6d0f3940b330a161db7f182c373f9936f38a7bfbe9a04a376bfc9f43b650c5dc3945c13f17c0fa2c54748b4473df126c06cc6676649c024ae703652c4efeb633fb1db6f546ca17474a83762a0c69699e00"}
confirmed_hash: ccc1f14e29e119be
---

# Light runs with cards and real-run leftovers

## Feature

Two plugin improvements that come from the real scrapper-tool run.

1. **Light work with cards goes to the unattended run.** Today a Light plan always runs in the main conversation: plan, tests, `build.md`, `experts.md`. In the real run that conversation used 10.2M tokens over 75 calls, two thirds of the run, and left its changes uncommitted on `main`. With this change, a Light plan that has a `## Cards` section, on a host with the Workflow tool, follows `.cursor-plugin/ultimate-workflow/phases/run.md` after the tests, as the Full tier does. The cards are then built and committed on `uw/run/<feature>`. A Light plan with no cards keeps today's in-place path. `run-start` already accepts `tier: light` with no plan confirmation (`.cursor-plugin/ultimate-workflow/phases/run.md:13`, `.cursor-plugin/ultimate-workflow/commands/feature.md:8`), so this is a change to the command text and the tier docs only, with no code change.
2. **Leftovers:**
   - the stale baseline comment at `hooks/verify.js:220-221`
   - the dead `experts` writer in `experts/cards.js` `addCard`
   - security's `review-when`, which does not name Dockerfile, Terraform IAM or `.gitlab-ci`
   - `.cursor-plugin/ultimate-workflow/commands/plan.md:47` and the `hooks/lib/plan-confirm.js` header, which still give the naive plan-name rule
   - the first-run note skip in `experts/autopilot.js` `notesPart`, which is keyed by test name only and not by card

   One more leftover in the request, security's `added:` selector firing on CHANGELOG lines, is dropped (the user's decision): `parseDiff` already drops added lines of `.md` and `.txt` files, and no run showed the fault.

## Goal / success criteria

- G1. `.cursor-plugin/ultimate-workflow/commands/feature.md`: when a Light plan has a `## Cards` section and the host has the Workflow tool, the Light flow follows `${CLAUDE_PLUGIN_ROOT}/phases/run.md` with `--plan <plan file>` after `tests.md`. It does not go on to `build.md` and `experts.md`.
- G2. `.cursor-plugin/ultimate-workflow/commands/feature.md`: a Light plan with no `## Cards` section, or a host with no Workflow tool, keeps steps 1-4 (plan, tests, `build.md`, `experts.md`) unchanged.
- G3. The commit sentence in `.cursor-plugin/ultimate-workflow/commands/feature.md` (today line 79) and the opening of `.cursor-plugin/ultimate-workflow/phases/run.md` (line 3, "This is the Full tier") both name Light-with-cards as a route that commits to `uw/run/<feature>`.
- G4. The tier descriptions say the same thing everywhere they appear: the Light row and the "for the Full tier" paragraph of `README.md`, the Light line in `AGENTS.md`, the Light row in `.cursor-plugin/ultimate-workflow/skills/the-ultimate-workflow-guidelines/SKILL.md`, and the Light line in `rules/the-ultimate-workflow-guidelines.mdc`. The text still limits the unattended run to Claude Code. By the user's decision, "anything split into cards" is dropped from the Full row's 'When' column in each tier table (`feature.md:18`, `SKILL.md:230`, `README.md:75`, the `.mdc:49`): the tier is chosen by scope, contracts, schema, security and infrastructure, and a Light plan may have cards for its parts. The Full row keeps "security or infrastructure", and "Never write `tier: light` on a plan to get past a confirmation" stays.
- G5. `.cursor-plugin/ultimate-workflow/agents/uw-expert-security.md` `review-when` selects security for a changed `Dockerfile` (also `Dockerfile.*` and `*.dockerfile`), `.gitlab-ci.yml` or `.gitlab-ci.yaml`, and for added Terraform IAM resources (`aws_iam_role`, `google_project_iam_member`, `azurerm_role_assignment` and the like). The existing picks are unchanged, including no pick from added lines in `*.md` and `*.txt` files.
- G6. `cards.addCard` writes no `experts:` line under any arguments. `parseCards` still reads an `experts:` field, so `cardsNow()` (`experts/experts.js:502`) hashes every existing card the same as before.
- G7. In `notesPart`, the skip of "the verify test X passed on its first run" applies only when the same card listed X in `r.verifyPassedFirst`. A card whose test has the same name keeps its note.
- G8. `.cursor-plugin/ultimate-workflow/commands/plan.md` and the header of `hooks/lib/plan-confirm.js` no longer state "PLAN-<kebab-case of the title>.md". Both point to `planNameOf` in `hooks/lib/plan-confirm.js` as the one rule. The `hooks/verify.js` baseline comment names every condition the code applies before it records a name.
- G9. The full test command passes, including `mirrors.test.js`.

## Files explored

| Path | Why it matters |
|---|---|
| `.cursor-plugin/ultimate-workflow/commands/feature.md` | Light list (36-40), tier table (17-18), Full-with-Workflow paragraph (42), commit sentence (79), `--plan` entry with `tier: light` (8) |
| `.cursor-plugin/ultimate-workflow/phases/run.md` | Line 3 says the run is the Full tier. Line 13 accepts `tier: light`. Line 17 is the already-confirmed `--plan` path a Light plan will take |
| `.cursor-plugin/ultimate-workflow/commands/plan.md` | Line 47 states the old plan-name rule |
| `.cursor-plugin/ultimate-workflow/hooks/lib/plan-confirm.js` | `planNameOf` (37-44) is the real rule. The header (line 5) restates the old one |
| `.cursor-plugin/ultimate-workflow/hooks/verify.js` | The baseline comment (212-223) against the gate at 1025-1027 (`ofRun`, `holdsRunWork`, `sourceChanges`, `branchCommits`) |
| `.cursor-plugin/ultimate-workflow/experts/cards.js` | `FIELD` (29, inside the pasted `plan-structure` section), `addCard` (332, outside it), writer (346), header example (10) |
| `.cursor-plugin/ultimate-workflow/experts/experts.js` | `cardsNow` hash (502), `cardAdd` (2247-2268, never passes `experts`), `parseSelector`/`matches`/`parseDiff`/`reviewExperts` (191-324) |
| `.cursor-plugin/ultimate-workflow/experts/autopilot.js` | `notesPart` (2312-2343) with `saidFirst` (2313) and the skip (2335). Line 2350 already pairs card and test |
| `.cursor-plugin/ultimate-workflow/phases/run.js` | 536: `passedFirst.push({ card, tests })`, so each `verifyPassedFirst` entry carries its card |
| `.cursor-plugin/ultimate-workflow/hooks/lib/gates.js` | `isDocPath` (31): `.md`/`.txt` added lines are not scanned by `added:` selectors |
| `.cursor-plugin/ultimate-workflow/agents/uw-expert-security.md` | `review-when` front matter (line 6) |
| `AGENTS.md`, `README.md`, `.cursor-plugin/ultimate-workflow/skills/the-ultimate-workflow-guidelines/SKILL.md`, `rules/the-ultimate-workflow-guidelines.mdc` | Tier text that must stay in step with `feature.md` |
| `evals/experts/plan-cards.test.js`, `mirrors.test.js:251` | Existing pattern of tests that check command text |
| `evals/experts/report-noise.test.js:97-126` | Existing first-run note test built on the real Run 3 fixtures |
| `evals/experts/card-experts.test.js` | Pins that `experts:` is still parsed for the hash |
| `evals/experts/rewash.test.js:84` | Pins that doc-file added lines do not count for selectors |
| `evals/experts/skills-injection.test.js`, `evals/security-expert/review-fanout.test.js` | Pattern for selector tests: `parseDiff(diffOf(...))` then select |

## Existing-design review

- **The route is markdown, not code.** The Full tier already sends the host to `.cursor-plugin/ultimate-workflow/phases/run.md` from `feature.md` (line 42), and `run-start` already accepts `tier: light` (`run.md:13`). A Light plan enters through the existing "plan that is already confirmed" path (`run.md:17`: `--plan`, `tests_confirmed: true` and `tier: light`, a `## Cards` section and a Tests subsection per card). This change reuses that path and adds no code switch. `experts.js:2184` refuses a plan with no `## Cards`, so the no-cards Light path must stay in place and must not gain a section.
- **Run behaviour comes as is.** Once a Light plan is in the run, it gets the run's own review and harvest at the end, in place of `experts.md`. That is what "as the Full tier does" asks for. Nothing in `run.md` changes except the wording that says the run is Full-only.
- **Card fields.** `parseCards` keeps the `experts` key, because `cardsNow()` hashes `paths|experts` and gates.js:256 reports changed cards from that hash. `card-experts.test.js:3-4` already records that decision. The only dead part is the writer: `addCard`'s `experts` parameter and line 346. Its single caller, `cardAdd` (experts.js:2253), never passes it. `addCard` is outside the `@@section plan-structure` block, so the phase script copy does not change.
- **Selectors.** Edits stay inside the existing grammar: `files:` globs (base name when there is no slash, `!glob` excludes) and `added:` regex groups joined by `; `. Dockerfile and `.gitlab-ci.yml` go into the first `files:` group. Terraform IAM goes into `added:` as `aws_iam_`, because `\biam[:.]` misses `aws_iam_role` (`_` is a word character). This is narrower than adding `*.tf`, which would pull security into every Terraform change, and Terraform is devops's lane. The devops skill `pipelines-and-deploys` already lists `.gitlab-ci.yml` the same way (`experts/devops/skills.md:19`).
- **First-run note.** `run.js:536` records `{ card, tests }`, and `autopilot.js:2350` already loops by card and test. `saidFirst` becomes a set of card-and-test keys, and the check at 2335 uses the loop's `name`. Nothing else changes.
- **Plan name.** `planNameOf` stays the single rule. The docs point to it and do not restate it, so they cannot drift again.
- **verify.js comment.** The comment says a name is recorded only on a tree with no changed source and no run work. The code at 1025-1027 also refuses in a run folder (`ofRun`: only `run-start --baseline` records there) and on a branch with commits the default branch lacks (`branchCommits`). The comment gains those two conditions and nothing else. No code changes.
- **Tests** use `node:test`/`node:assert` and recorded data where possible: Run 3 fixtures for the notes, `fixtures/real-plans/` for `card-add`. Use `spawnSync`, not `execFileSync`, when a test reads stderr. Use the quoted glob, not `node --test <dir>`.
- **Mirrors.** `agents/`, `SKILL.md` and `rules/*.mdc` edits follow `.cursor-plugin/ultimate-workflow/memory/mirrors.md`. The full test command includes `mirrors.test.js`, which catches mirror drift. If any `.cursor-plugin/ultimate-workflow/memory/holds.md` row names the Full tier as the only way into the unattended run, it is updated in the `light-run` card (AGENTS.md index: holds and gates for the unattended run).

## Deviation justification

None -- reuses existing patterns.

## Needs

- N1: On Claude Code, a Light plan with cards is built and committed by the unattended run on `uw/run/<feature>`, and a Light plan without cards still runs in place
  tasks: light-run
  verify: v1
- N2: Security reviews a change to a Dockerfile, a GitLab CI file or a Terraform IAM resource
  tasks: security
  verify: v2
- N3: The run report keeps the first-run note of a card whose test shares its name with another card's first-run test
  tasks: notes-key
  verify: v3
- N4: `card-add` writes no `experts:` line, already-confirmed plans read as unchanged, and the plan docs and the baseline comment describe what the code does
  tasks: card-experts, docs
  verify: v4

## Situation

change
Existing commands, selector, helpers and docs are corrected. No new module.

Existing tests on the touched behaviour:

- `evals/experts/plan-cards.test.js` (reads `.cursor-plugin/ultimate-workflow/commands/feature.md`): **extend** with the Light routing assertions.
- `mirrors.test.js:251` (feature.md points at `.cursor-plugin/ultimate-workflow/phases/run.md`): **keep**. It still holds.
- `evals/experts/card-experts.test.js` (experts still parsed for the hash): **keep**.
- `evals/experts/report-noise.test.js:103` (first-run note said once): **extend** with a second card that has a same-named test.
- `evals/experts/rewash.test.js:84` (doc files give no added words): **keep**.
- `evals/security-expert/review-fanout.test.js` and `evals/experts/skills-injection.test.js`: **keep**. New security picks are tested alongside them.
- **change** (security card): five tests that expect a Dockerfile to pick devops alone (`selection.test.js:84` and `:94`, `commit-contract.test.js:323`, `harness.test.js:179`, `hooks/status.test.js:176`) are rewritten to exact sets, as the Tests section says.
- `evals/experts/plan-confirm-hook.test.js` (`planNameOf` behaviour): **keep**. Only the docs change.

## Cards

- light-run: route Light plans with cards to .cursor-plugin/ultimate-workflow/phases/run.md in feature.md and run.md, and align the tier text in AGENTS, README, SKILL and the rule
  paths: .cursor-plugin/ultimate-workflow/commands/feature.md, .cursor-plugin/ultimate-workflow/phases/run.md, AGENTS.md, README.md, .cursor-plugin/ultimate-workflow/skills/the-ultimate-workflow-guidelines/SKILL.md, .cursor-plugin/ultimate-workflow/rules/the-ultimate-workflow-guidelines.mdc, .cursor-plugin/ultimate-workflow/memory/holds.md, .cursor-plugin/ultimate-workflow/phases/run.js, HOW-TO-USE.md, evals/experts/plan-cards.test.js
  status: committed e8a4cc3cfaa3
  committed: e8a4cc3cfaa3
- security: add Dockerfile, .gitlab-ci and Terraform IAM to security's review-when
  paths: .cursor-plugin/ultimate-workflow/agents/uw-expert-security.md, docs/expert-catalogue.md, evals/security-expert/review-fanout.test.js
  status: committed d0ea6e794321
  committed: d0ea6e794321
- notes-key: key the first-run note skip in notesPart by card and test, and fix the autopilot.js header that calls the run Full-only
  paths: .cursor-plugin/ultimate-workflow/experts/autopilot.js, evals/experts/autopilot-fixes.test.js
  status: committed 6af145e1200b
  committed: 6af145e1200b
- card-experts: drop the dead experts writer from cards.addCard and keep the parse
  paths: .cursor-plugin/ultimate-workflow/experts/cards.js, evals/experts/card-experts.test.js
  status: committed e19c515ff964
  committed: e19c515ff964
- docs: point plan.md and the plan-confirm.js header at planNameOf, and complete the verify.js baseline comment
  paths: .cursor-plugin/ultimate-workflow/commands/plan.md, .cursor-plugin/ultimate-workflow/hooks/lib/plan-confirm.js, .cursor-plugin/ultimate-workflow/hooks/verify.js, evals/experts/plan-confirm-hook.test.js
  status: committed 66f331b92677
  committed: 66f331b92677
- v1: prove that a tier light plan with cards starts the run and the tier text agrees across feature.md, run.md and the mirrored docs
  paths: evals/experts/light-run.test.js
  depends: light-run
  status: committed 8a9b79cf5d63
  committed: 8a9b79cf5d63
- v2: prove security is named for a real git diff of a Dockerfile, a .gitlab-ci.yml and an AWS and a Google Terraform IAM resource, and still not for a CHANGELOG.md line
  paths: evals/security-expert/selector-scope.test.js
  depends: security
  status: committed c2e5beffe67c
  committed: c2e5beffe67c
- v3: prove on the Run 3 fixtures that a same-named first-run test of another card does not hide the note
  paths: evals/experts/report-noise.test.js
  depends: notes-key
  status: committed e5447df2a3c0
  committed: e5447df2a3c0
- v4: prove card-add on a real confirmed plan writes no experts line and leaves cardsNow unchanged, and that plan.md names planNameOf
  paths: evals/experts/card-add-leftovers.test.js
  depends: card-experts, docs
  status: committed a3a49e5068b3
  committed: a3a49e5068b3

## Detail for the build

- **light-run.** In the Light list of `feature.md`, after step 2 (`tests.md`), add: when the plan has a `## Cards` section and the host has the Workflow tool, follow `${CLAUDE_PLUGIN_ROOT}/phases/run.md` with `--plan <plan file>` and skip steps 3-4. Otherwise go on with 3-4. Update the tier table's Light flow, line 8 ("is the Full tier's unattended run"), and line 79 so it names Light-with-cards. In `run.md` line 3, say that Full and Light-with-cards both arrive here. Do not touch `run.md:19` (the plan path for a run with no plan yet). Light arrives with `--plan`. Keep "Claude Code only" in README and SKILL. Before the run starts, the Light text tells the user in one line each command the run will run (`test_command`, any `check_command`), as `.cursor-plugin/ultimate-workflow/commands/plan.md:35` does. It also says that run.md section 0 may ask once to switch the permission mode (the user's decision: no fallback to the in-place path). Drop "anything split into cards" from the Full 'When' column of each tier table. Update `phases/run.js` `meta.whenToUse` and `HOW-TO-USE.md:92,117`, which call the run Full-only.
- **security.** Append `Dockerfile, Dockerfile.*, *.dockerfile, .gitlab-ci.yml, .gitlab-ci.yaml` to the first `files:` group, before `!*.md`. Append `|_iam_(?:role|policy|user|group|member|binding|instance_profile)|azurerm_role_` to `added:` (it covers AWS, Google and Azure IAM resources and stays narrower than `*.tf`). Change `docs/expert-catalogue.md` only if it restates the selector. Rewrite the five existing tests that expect a Dockerfile to pick devops alone (`evals/experts/selection.test.js:84` and `:94`, `evals/experts/commit-contract.test.js:323`, `evals/experts/harness.test.js:179`, `.cursor-plugin/ultimate-workflow/hooks/status.test.js:176`) to the exact sets the Tests section gives. These files are not in the card's paths, and they need not be: paths guide, they do not block.
- **notes-key.** `saidFirst` holds `JSON.stringify([v.card, t])` for each test of each entry. The check at 2335 uses `JSON.stringify([name, first[1]])`.
- **card-experts.** Remove the `experts` parameter and line 346 from `addCard`. Change the header example at line 10 to say `experts:` is read for the confirmation hash and never written. Do not touch `FIELD` or the parse inside `@@section plan-structure`.
- **docs.** In `plan.md:47` and `:56`, write that the file name is the one `planNameOf` in `hooks/lib/plan-confirm.js` gives the plan's first `# ` title. Fix `plan-confirm.js` line 5 the same way. In `verify.js` 220-221, add "not in a folder of the unattended run, where only its start records" and "not on a branch with commits the default branch lacks".

## Before and after the build

- Before: none beyond the run's own baseline. No setup is needed, because the suite has no dependencies.
- After: the run's final full test command (with `mirrors.test.js`) covers G9.

## Expert input

### security

The one change in my domain is the Light-with-cards route. It sends a plan that no person has confirmed into the unattended run, where agents edit files and run Bash with no prompt. So the plan must say that every gate the run already applies stays in force for Light, and that "security or infrastructure" still forces the Full tier. The selector edit needs a test that catches real Terraform IAM, a nested Dockerfile and the GitLab CI file, and the IAM pattern should not cover AWS only.

**Constraints**
- Section 0 of `.cursor-plugin/ultimate-workflow/phases/run.md` (the Workflow-tool check and the permission-evidence check) and the refusals of `run-start` apply unchanged to the Light route. In particular, an unconfirmed `setup:` is refused by `settingConfirmed`/`runSetup` (`experts/experts.js:619-634`) with `needs: confirmation`. The v1 test checks this: a plan with `tier: light`, a `## Cards` section and an unconfirmed `setup:` line is refused, and no new text in `.cursor-plugin/ultimate-workflow/commands/feature.md` lets the Light route skip `run-start`.
- In `.cursor-plugin/ultimate-workflow/commands/feature.md`, the Full row still names "security or infrastructure", and the sentence "Never write `tier: light` on a plan to get past a confirmation" stays. The v1 test checks both. If the Full row's "anything split into cards" is reworded so that Light can have cards, the new text must not let cards alone send security or infrastructure work to the unattended run without the user's confirmation of the plan.
- The v2 test feeds `parseDiff` a real git diff and checks that security is picked for each of: an added `resource "aws_iam_role" ...` line in a `.tf` file; `Dockerfile` at the root; `Dockerfile` nested (`docker/Dockerfile`, matched by base name because the glob has no slash, `experts/experts.js:207-208`); `Dockerfile.prod`; and `.gitlab-ci.yml`. It also checks that security is not picked for a `CHANGELOG.md` line. Every existing pick in `review-fanout.test.js` keeps passing unchanged.
- The Light route commits only to `uw/run/<feature>` in its own worktree, made by `run-worktree`. The feature.md text must not say or imply that Light-with-cards commits to the user's current branch. G3 states this, and v1 asserts the wording.
**Risks**
- The unattended run runs the plan's `test_command` (and any `check_command`) in a session with no Bash prompts. On a `tier: light` plan, no person has seen those lines: only `setup:` is gated for Light (`experts.js:619-634`). The `--plan` entry already allowed this (`feature.md:8`). What is new is that the run starts on its own. The Light text should still tell the user, in one line, each command that will run (as `.cursor-plugin/ultimate-workflow/commands/plan.md:35` does for `setup` and `check_command`) before the run starts. I could not confirm from the code whether `check_command` is gated for a Light plan.
- The tier table's Full row includes "anything split into cards" (`feature.md:18`), and the plan leaves that row as it is. A Light plan with cards then contradicts the table. Unless the row is reconciled, the model has an unclear rule for when cards move work into a run with no confirmation.
- `aws_iam_` covers AWS only. Terraform IAM on GCP (`google_project_iam_member`, `google_*_iam_binding`) and Azure (`azurerm_role_assignment`) would still not select security, because `\biam[:.]` and `\bIAM\b` miss names joined with `_`.
- Outside my lane (developer): G8 says `.cursor-plugin/ultimate-workflow/commands/plan.md` no longer states the kebab-case rule, but `.cursor-plugin/ultimate-workflow/commands/plan.md:56` also says `PLAN-<kebab-case of its title>.md`. The docs card names only line 47, so G8 would fail as written.

### quality

Most of this plan changes markdown, comments and one selector line, so it needs test oracles that would fail for a wrong edit, not checks that only look for keywords. It also needs the one real bug fix (notes-key) and the dead-writer removal to have tests that fail on today's code.

**Constraints**
- v3 (report-noise.test.js, Run 3 fixtures) builds card A with test X in `verifyPassedFirst`, plus card B with a recorded `declared: the verify test X passed on its first run` note, where B does not list X in `verifyPassedFirst`. It asserts exactly one B note line and zero A note lines. This test must fail on today's `notesPart` (autopilot.js:2313/2335, where `saidFirst` holds bare test names). The zero-for-A assertion rejects a fix that simply deletes the skip.
- v4 calls `cards.addCard(plan, { name, title, paths, experts: ['security'] })` directly and asserts that no `experts:` line appears. This direct call fails today (cards.js:332/346). The `card-add` CLI path cannot fail today, because `cardAdd` (experts.js:2253) never passes `experts`. The 'leaves cardsNow unchanged' check compares the hash entries of the plan's existing cards before and after the add. It does not compare the whole hash, which an added card always changes.
- v1 checks order and condition in `.cursor-plugin/ultimate-workflow/commands/feature.md`, not only that words are present. Inside the Light list, the `.cursor-plugin/ultimate-workflow/phases/run.md` + `--plan` instruction comes after the `tests.md` step and before the `build.md` step. The same sentence names both conditions (`## Cards` and the Workflow tool). `build.md` and `experts.md` are still reachable for a Light plan with no cards. `run-start` accepting `tier: light` is already pinned by holds-plan.test.js:177 and holds-hand-e2e.test.js, so v1 does not re-prove it and names those tests instead.
- v2 (selector-scope.test.js) uses a real `parseDiff(diffOf(...))` and asserts picks for `services/api/Dockerfile` (a nested path, which tests the base-name match), `Dockerfile.prod`, `.gitlab-ci.yml` and an added `resource "aws_iam_role"` line in a `.tf` file. It asserts no security pick for a `.tf` change with no `aws_iam_` line, for a CHANGELOG.md line containing `aws_iam_`, and for an unrelated `.js` change. These negatives reject a wrong selector such as `*.tf` or a broad `files:` glob.
**Risks**
- The G4 cross-document agreement check (v1) can only search prose, so a doc that names Light-with-cards with different, contradictory wording still passes. mirrors.test.js catches mirror-copy drift only, not meaning drift between README, AGENTS.md, SKILL.md and the rule.
- G8 (plan.md and the plan-confirm.js header point at `planNameOf`) and the verify.js comment are checked by text search at best. A wrong comment that names the two conditions in the wrong sense passes. This is acceptable for documentation, but these criteria are judged by reading, not by a test.
- If v3 reuses the existing Run 3 single-card result unchanged, it cannot show the cross-card case. The fixture must be extended with a second card and its own recorded note. Otherwise the new test passes on the old code too.

### developer

The plan reuses what is already there: the existing run.md --plan path, the review-when grammar, the {card, tests} entries from run.js:536, and planNameOf as the single rule. It adds no abstraction, so my domain needs only a few precise constraints and one fix to the tier text. The repository has no lint, format or type-check command; the CI test step (.github/workflows/validate.yml:24) is the same as the plan's test_command and is the whole definition of done.

**Constraints**
- light-run: .cursor-plugin/ultimate-workflow/commands/feature.md:18 (Full row: "anything split into cards") and :22 must be reconciled with the new Light-with-cards route in the same edit. Otherwise the tier table in feature.md still sends any plan with cards to Full, while the Light list routes a Light plan with cards to .cursor-plugin/ultimate-workflow/phases/run.md. Add feature.md:18 to G4's list of tier descriptions that must agree.
- notes-key: build the skip key from the same `{ card, tests }` entries of `r.verifyPassedFirst` that run.js:536 pushes, and compare it with the loop's `name` at autopilot.js:2335. Both the declared note (run.js:508) and that entry come from the same card's build, so card plus test is the correct key. Do not touch the unproven loop at autopilot.js:2350 or `unprovenFilter`.
- card-experts: only remove the `experts` parameter and line 346 of `addCard` in experts/cards.js, and update the header comment. Add no replacement option. Leave `FIELD`/`parseCards` inside `@@section plan-structure` unchanged, so phases/run.js's pasted copy and the `cardsNow()` hash (experts.js:502) do not change.
- security: the new picks stay inside the single review-when line of .cursor-plugin/ultimate-workflow/agents/uw-expert-security.md, using the existing grammar (base-name globs in the first `files:` group, before `!*.md`, plus one `|...` alternative in `added:`). No change to `parseSelector`/`matches` (experts.js:191-317) and no new selector kind.
**Risks**
- v4's assertion that "card-add on a real confirmed plan writes no experts line" already passes before the change, because `cardAdd` (experts.js:2253) never passes `experts`. The run will report it as passed on its first run, and it proves nothing about removing line 346. To fail first, the test has to call `cards.addCard(text, { ..., experts: ['x'] })` directly and assert that no `experts:` line comes back. This is quality's lane; I am raising it now because the plan pins the test.
- The `added:` alternative `aws_iam_` picks only AWS Terraform IAM. Google (`google_project_iam_member`, `google_*_iam_binding`) and Azure role resources still do not select security. The request says "Terraform IAM", not AWS only.

### softarch

The plan's code-level contracts hold up. addCard has one live caller (experts.js:2253), which never passes `experts`. Every verifyPassedFirst entry in the run result carries `{card, tests}` (run.js:536, full-at-end.test.js:871). parseCards and the cardsNow hash stay as they are. What the plan misses is the tier contract in the docs. "Work split into cards" is still listed as a reason for the Full tier in four places, and several readers of the "the run is the Full tier" wording are left out of G3 and G4.

**Constraints**
- G4 also covers the 'When' column of the tier tables: .cursor-plugin/ultimate-workflow/commands/feature.md:18 ('anything split into cards'), .cursor-plugin/ultimate-workflow/skills/the-ultimate-workflow-guidelines/SKILL.md:230, README.md:75 and rules/the-ultimate-workflow-guidelines.mdc:49 all make 'work split into cards' a reason for Full. After the change they must not contradict a Light plan that has a ## Cards section.
- G3/G4 also cover the other places that describe the unattended run as Full-only: phases/run.js:5 (`meta.whenToUse` 'from the Full tier of /ultimate-workflow:feature'), the experts/autopilot.js:3 header comment, HOW-TO-USE.md:92 and :117, and .cursor-plugin/ultimate-workflow/commands/feature.md:8 and :74 ('the experts check, for Light'). The run.js change is limited to that meta string; nothing pins it (no test reads whenToUse).
- card-experts: the only change to addCard (experts/cards.js:332) is dropping the `experts` option. The frozen copy at evals/experts/fixtures/4.8.0-payload/experts/experts.js.fixture is not edited. FIELD and parseCards inside `@@section plan-structure` stay byte-identical, so the phase-script copy and cardsNow (experts.js:502) do not move.
- notes-key: the key is built from the run result shape `{card, tests[]}` (run.js:536). Per-card build results, where verifyPassedFirst is a string array (autopilot.js:1564, phase-shared.js:488), are not read by notesPart and must not be passed to it.
**Risks**
- If only G4's listed lines are changed, the tier tables still say that anything split into cards is Full. A Light plan with cards then contradicts the rule that sent it to the run, and the planner can't tell which tier a small change with parts belongs to.
- phases/run.js meta.whenToUse is what the host sees for the Workflow script. Left as 'from the Full tier', it contradicts feature.md for Light-with-cards runs, so a model reading it may refuse or ask before starting the run.
- The plan says mirrors.test.js catches mirror drift, but .cursor-plugin/ultimate-workflow/memory/mirrors.md:28,49 says the SKILL.md/.mdc pair is no longer a body mirror and 'nothing checks this', and the agents/ to .claude/agents/ copy is gitignored (:32). A green G9 therefore says nothing about whether the tier text agrees across SKILL.md, the .mdc and AGENTS.md. v1 has to assert each file itself.
**Questions for you**
- The tier tables (feature.md:18, SKILL.md:230, README.md:75, the .mdc:49) list 'work split into cards' as a Full criterion. Light-with-cards contradicts that. Should the criterion be dropped, so the tier is chosen by scope, contract, schema, security and infrastructure, and a Light plan may still have cards for its parts?

### devops

I assumed low criticality: this is a developer-tool plugin, released when someone pushes a v* tag (.github/workflows/release-skills.yml), and its CI runs only the test command and manifest checks (.github/workflows/validate.yml). The plan has no infrastructure, containers or deploys. The one part in my lane is release mechanics: Light plans that have cards will now be committed by the unattended run on uw/run/<feature> in a worktree instead of being left uncommitted on the user's branch. The plan needs to keep that run's existing safeguards in place and say what Light users will now run into.

**Constraints**
- Light plans enter .cursor-plugin/ultimate-workflow/phases/run.md only with `--plan <plan file>`, after tests.md has set `tests_confirmed: true`, so they take the already-confirmed path at run.md:17 and never the re-plan path at run.md:19. Sections 0 (Workflow tool, permissions, headless) and 2 (run-worktree, EnterWorktree, then run-start) of run.md apply to Light unchanged. Check: the new feature.md text names `--plan`, and run.md changes only on line 3.
- A Light plan built by the run commits only to `uw/run/<feature>` in `.claude/worktrees/uw-<feature>` and never to the user's branch. A Light plan with no cards, or on a host without the Workflow tool, keeps 'Commit only if the user asks' (feature.md:79). Check: the new line 79 text names both routes, and the v1 test asserts both.
- G9's command stays byte-for-byte the CI command at .github/workflows/validate.yml:24 (`node --test ".cursor-plugin/ultimate-workflow/hooks/**/*.test.js" "evals/**/*.test.js" mirrors.test.js`). New test files go under evals/ so CI picks them up: evals/experts/light-run.test.js, evals/security-expert/selector-scope.test.js and evals/experts/card-add-leftovers.test.js all match `evals/**/*.test.js`.
**Risks**
- New stop for Light work. Section 0 of run.md requires a session where agents run commands without a prompt, and it asks the user to switch mode when a command was refused. Light work used to stop for nothing but a big question or setup. On a session not in auto or accept-edits mode, it now stops once to ask, and this happens for a plan the user never confirmed (tier: light). The plan inherits this silently and should say so in the feature.md text. The alternative is to fall back to steps 3-4 in place.
- Branch and folder collisions. The feature name, and so the branch and folder, comes from the plan file name. Light plans tend to have short, reused titles (planNameOf cuts at 40 characters on a whole word). A second Light plan with the same name meets an old `uw/run/<feature>` branch or `.claude/worktrees/uw-<feature>` folder, and run-worktree refuses with needs: "branch" or "folder" (run.md:33). That is safe, since it removes nothing, but Light runs never created branches before, and old run worktrees will pile up until the user merges or deletes them.
- Uncommitted work is not in the run. run-worktree branches from the current tip and carries only the plan. Uncommitted edits on the user's branch, such as those the real run left on main, are listed in `notCarried` and are absent from the run's base. A Light card that relies on them fails or gets parked instead of building on them. Today's in-place path saw them.
**Questions for you**
- When the session's permission mode would stall the unattended run, should a Light plan with cards fall back to the in-place path (build.md, experts.md) instead of asking the user to switch mode?

## Open questions

None open. The user decided: the CHANGELOG item is dropped; "anything split into cards" leaves the Full criteria; a Light plan with cards in a session that would stall the run gets run.md's existing one-time ask to switch mode, with no fallback to the in-place path.


## Decided by the agent

- The request calls the card experts: field unused. cardsNow (experts.js:502) hashes it, and gates.js:256 reports changed cards from that hash. Remove the field entirely, or only the dead writer? -- Remove only addCard's experts parameter and writer (its single caller, cardAdd, never passes it). Keep the parse, so every confirmed plan's card hash stays the same, which card-experts.test.js already records.
- What exactly is stale in the hooks/verify.js:221 comment? -- The comment lists two conditions (no changed source, no run work). The gate at verify.js:1025-1027 also refuses in a run folder (ofRun) and on a branch with commits the default branch lacks (branchCommits). Add those two conditions to the comment, with no code change.
- How should Terraform IAM be named in security's selector: *.tf in files:, or IAM resource words in added:? -- Add aws_iam_ to added:, because the existing \biam[:.] misses aws_iam_role. Adding *.tf would put security on every Terraform change, which is devops's lane.
- Does a Light plan in the unattended run get experts.md, or the run's own review and harvest? -- The run's own review and harvest, unchanged, since the request says to follow .cursor-plugin/ultimate-workflow/phases/run.md as the Full tier does. Only run.md's 'This is the Full tier' wording changes.
- How does feature.md tell whether a Light plan has cards? -- By the plan having a ## Cards section, the same section run.md:17 and experts.js:2184 require. With no Workflow tool, the in-place steps 3-4 stay.
- Which docs restate the Light tier and must change with feature.md? -- AGENTS.md:30, README.md:74 and :93, SKILL.md:229, and rules/the-ultimate-workflow-guidelines.mdc:60, edited by .cursor-plugin/ultimate-workflow/memory/mirrors.md. .cursor-plugin/ultimate-workflow/memory/holds.md is edited only if a row names Full as the only route into the run.
- Where should the first-run note key come from? -- From r.verifyPassedFirst entries, which already carry { card, tests } (run.js:536). Key by card and test, as autopilot.js:2350 already does.
- [security] Should the Terraform IAM pattern in `added:` be `aws_iam_` only, or also catch GCP and Azure IAM resources? -- Use `_iam_|azurerm_role_` in place of `aws_iam_`. `_iam_` matches `aws_iam_*` and `google_*_iam_*`, and any identifier containing `_iam_` is IAM anyway. Doc files stay excluded by `isDocPath`. The v2 test adds a `google_project_iam_member` line.
- [security] Should GitLab CI files that `.gitlab-ci.yml` includes (often under `.gitlab/ci/`) also select security? -- No. Keep to `.gitlab-ci.yml` and `.gitlab-ci.yaml` as the request names, to match devops's `pipelines-and-deploys` selector (`experts/devops/skills.md:19`). Extending both together is a later change.
- [quality] The notes-key card lists `evals/experts/autopilot-fixes.test.js` in its paths, but v3 extends `evals/experts/report-noise.test.js`. Which file holds the failing-first test? -- Keep the test in report-noise.test.js (the v3 card), next to the existing first-run note test at line 103. notes-key needs no test file of its own.
- [quality] Should v2 also assert that `.gitlab-ci.yaml` and `*.dockerfile` are picked, or only the main spellings? -- Assert every glob added to `files:`, one case each. Each glob is a separate selector entry that a typo could break without anything failing.
- [developer] Should the Terraform IAM pick cover only AWS (`aws_iam_`) or every provider? -- Use `_iam_(?:role|policy|user|group|member|binding|instance_profile)` in `added:`. It covers aws_iam_role, google_project_iam_member and similar resources while staying narrower than `*.tf`. The v2 test checks one AWS resource and one Google resource.
- [developer] Does this change need a CHANGELOG.md entry and a version bump in the four manifest slots (validate.yml:43-71 checks that they agree), as 5.7.2 did for the previous real-run fixes? -- No card for it in this plan. The Light-with-cards route changes behaviour users can see, so the release step that follows should add the CHANGELOG entry and bump all four slots together. Bumping only some of the slots fails CI.
- [softarch] Should the run.js meta.whenToUse string be edited even though the plan says 'no code change'? -- Yes. It is a description string read by the host and has no effect on behaviour or tests. Add phases/run.js to the light-run card's paths.
- [softarch] Does removing addCard's `experts` option break any caller? -- No. Grep finds one live caller (experts.js:2253), which doesn't pass it, and no doc or test uses `card-add --experts` outside CHANGELOG history and frozen fixtures.
- [devops] Should this plan bump the plugin version in the four manifest slots that validate.yml checks for consistency? -- No. The plan changes no manifest. The version moves at release time through the repo's own v*-tag flow (release-skills.yml), and validate.yml only checks that the slots agree, which they still will.

## Tests

**Verification command.** `node --test ".cursor-plugin/ultimate-workflow/hooks/**/*.test.js" "evals/**/*.test.js" mirrors.test.js`. This is the CI step at `.github/workflows/validate.yml:24`, and the plan's `test_command` is the same command. Keep the globs quoted, because `node --test <dir>` does not work here (validate.yml:20). Every new test file sits under `evals/`, so the `evals/**/*.test.js` glob picks it up. The suite needs no dependencies and no setup. A single file runs with `node --test <file>`.

**What done means.** Every test named below exists and passes, and the full command passes, `mirrors.test.js` included (G9). Each test that fails today is marked fail-first and must be seen failing before its code change. Each test marked `pinned` passes before the code exists, and the plan line it cites names it.

**The full command stays green after every card.** G5 makes security pick a Dockerfile. That breaks five existing assertions: selection.test.js:84 and :94, commit-contract.test.js:323, harness.test.js:179 and hooks/status.test.js:176. So the security card rewrites them in the same change (the user: a card's paths guide the build and do not block a file outside them, so no path is added). Each rewritten assertion keeps an exact expected set, and none becomes `includes()`, `ok()` or `.skip`. The expert cases "existing Dockerfile assertions rewritten for G5 keep exact expected sets" and "the 'final review always has security' test still separates its two paths after G5" state the new oracles.

**Running-system cases.** None. This change has no browser, server or end-to-end harness. The cases that run the real CLI (`run-start`, `card-add`, `prepare` on a real git tree) use the existing `evals/experts/lib/run-harness.js` and real temporary git repositories, and they sit in the verify cards. The harness is already green (Situation: change), so no harness task comes first.

**Tests: node:test / node:assert.** Use `spawnSync` wherever a test reads stderr. Each temporary folder is made with `mkdtemp` and removed on exit. Tests use recorded data: the Run 3 fixtures and `evals/experts/fixtures/real-plans/run3-PLAN-swiss-franc-prices.md`.

### Existing tests on the touched behaviour (Situation: change)

- `evals/experts/plan-cards.test.js`: **extend** (the light-run units below). Existing assertions do not change.
- `mirrors.test.js:251` (feature.md points at `.cursor-plugin/ultimate-workflow/phases/run.md`): **keep**.
- `evals/experts/holds-plan.test.js` "rule 1: run start lets an unconfirmed light plan go on and the report names tier light" and `evals/experts/holds-hand-e2e.test.js` "rule 28": **keep**. Per L171 these already prove that `run-start` takes a `tier: light` plan with cards, so v1 names them and does not prove it again.
- `evals/experts/card-experts.test.js` (experts still parsed): **keep**. New cases are added next to it, and no existing assertion changes.
- `evals/experts/report-noise.test.js:103` (first-run note said once): **extend** (v3).
- `evals/experts/rewash.test.js:84` (doc files give no added words): **keep**.
- `evals/experts/selection.test.js:77`, `:88`, `:100` (existing security picks: agent files, auth code, logs/actions/IAM/deserialization): **keep**. These are the real guard for "existing picks are unchanged" (G5). `review-fanout.test.js` asserts no `review-when` pick at all.
- `evals/security-expert/review-fanout.test.js` and `evals/experts/skills-injection.test.js`: **keep**. `skills-injection.test.js:565` is about security's *skill* selection, not `review-when`, so G5 does not affect it.
- `evals/experts/plan-confirm-hook.test.js` (`planNameOf` behaviour): **keep**. One new doc case is added, and no existing assertion changes.
- **change, done by the security card:** under G5 these assertions that a Dockerfile picks devops alone would fail. Each one is rewritten to an exact set, as the expert cases say:
  - `evals/experts/selection.test.js:84` "selection: prepare on a Dockerfile picks devops": becomes exactly ['devops', 'security'].
  - `evals/experts/selection.test.js:94` "selection: a final review always has security; the check before a commit uses the selectors alone": switches to an aws_s3_bucket-only .tf file, so the two paths still differ.
  - `evals/experts/commit-contract.test.js:323` "contract G6 hand: ... a test file and a Dockerfile: devops and quality ...": becomes exactly ['devops', 'quality', 'security'].
  - `evals/experts/harness.test.js:179` "a Dockerfile picks devops from the diff alone, and the commit then waits for devops": the commit waits for exactly devops and security.
  - `.cursor-plugin/ultimate-workflow/hooks/status.test.js:176` "--json reports the experts state for a feature, and null where there is no feature": the exact experts list.

### light-run: route Light plans with cards to .cursor-plugin/ultimate-workflow/phases/run.md in feature.md and run.md, and align the tier text in AGENTS, README, SKILL and the rule

These are unit tests on the shipped command text. Each one checks position and condition, not only that a word is present (L171). The Light section text is cut from `.cursor-plugin/ultimate-workflow/commands/feature.md` between `**Light**` and the next bold heading.

- light-run: in the feature.md Light list the .cursor-plugin/ultimate-workflow/phases/run.md instruction with --plan comes after the tests.md step and before the build.md step, and its sentence names both the ## Cards section and the Workflow tool as present (no "no", "without" or "not" before either); and the Light row's Flow cell of the feature.md tier table names .cursor-plugin/ultimate-workflow/phases/run.md or the unattended run for a plan with cards (fail-first)
  proves: G1
  file: evals/experts/plan-cards.test.js
- light-run: the feature.md Light list still reaches build.md and experts.md, introduced as the path for a Light plan with no ## Cards section or a host with no Workflow tool (fail-first)
  proves: G2
  file: evals/experts/plan-cards.test.js
- light-run: the feature.md commit sentence names Light with cards as committing to uw/run/<feature>, never to the user's branch, and keeps "Commit only if the user asks" for the rest; and the end-of-run review-result line and "The review ... has already made the commit possible" sentence, where they name the experts check for Light, limit it to a Light plan without cards (fail-first)
  proves: N1
  file: evals/experts/plan-cards.test.js
- light-run: the opening line of .cursor-plugin/ultimate-workflow/phases/run.md says both the Full tier and a Light plan with cards arrive there, and no longer says only "This is the Full tier" (fail-first)
  proves: G3
  file: evals/experts/plan-cards.test.js
- light-run: the feature.md --plan entry (line 8) no longer calls the run "the Full tier's unattended run" alone, and the Full row of the feature.md tier table has no "split into cards" (fail-first)
  proves: L136
  file: evals/experts/plan-cards.test.js
- light-run: before the run starts, the feature.md Light route tells the user each command the run will run (test_command, check_command) and says run.md section 0 may ask once to switch the permission mode, with no fallback to steps 3-4 (fail-first)
  proves: L136
  file: evals/experts/plan-cards.test.js
- light-run: phases/run.js meta.whenToUse and HOW-TO-USE.md (lines 92 and 117) no longer describe the run as reached from the Full tier only (fail-first)
  proves: L197
  file: evals/experts/plan-cards.test.js
- light-run: the Full row of feature.md still names "security or infrastructure", and "Never write `tier: light` on a plan to get past a confirmation" stays (pinned)
  proves: L155
  file: evals/experts/plan-cards.test.js
- light-run: after the SKILL.md, rules .mdc, AGENTS.md and README.md edits, mirrors.test.js passes with no assertion changed, and the full test command (with mirrors.test.js) exits 0 (pinned)
  proves: G9
  file: mirrors.test.js

#### Expert cases (quality)

- **light-run: the Light-with-cards sentence says steps 3-4 (build.md, experts.md) are not run**: In the feature.md Light section (cut between **Light** and the next bold heading), the sentence that holds '.cursor-plugin/ultimate-workflow/phases/run.md' and '--plan' also says that steps 3-4, or build.md and experts.md by name, are skipped or not run on that route. It matches /skip|not|instead/i next to '3-4' or next to both 'build.md' and 'experts.md'. The no-cards text that leads to build.md and experts.md is a separate sentence that names the absence of ## Cards or of the Workflow tool. (catches: G1 says 'It does not go on to build.md and experts.md'. Without this assertion, a route that adds the run without removing the in-place build passes every light-run case.)
  proves: G1
  risk: The draft checks only position and conditions. A text that says 'follow .cursor-plugin/ultimate-workflow/phases/run.md --plan, then continue with build.md and experts.md' passes it, and the host would then build the cards twice, in the run and in place.

### security: add Dockerfile, .gitlab-ci and Terraform IAM to security's review-when

These are unit tests on the selector. Each one runs `reviewExperts(list(PLUGIN).experts, parseDiff(<hand-written unified diff>))` and asserts that `security` is in the result or absent from it. Each glob added to `files:` gets its own case (L239).

This card also rewrites the five existing Dockerfile assertions listed under "Existing tests" to their exact new sets. That keeps the full command green after this card.

- security: review-when picks security for a changed Dockerfile, docker/Dockerfile, Dockerfile.prod, api.dockerfile, .gitlab-ci.yml and .gitlab-ci.yaml, one diff each (fail-first)
  proves: G5
  file: evals/security-expert/review-fanout.test.js
- security: review-when picks security for an added `resource "aws_iam_role"`, an added `resource "google_project_iam_member"` and an added `resource "azurerm_role_assignment"` line in a .tf file, one diff each (fail-first)
  proves: N2
  file: evals/security-expert/review-fanout.test.js
- security: review-when picks no security for a .tf diff that adds only `resource "aws_s3_bucket"`, for a a notes.md in a docs folder diff that adds an aws_iam_role line, or for a diff that changes only a Dockerfile.md in a docs folder, so the new globs sit behind `!*.md` (pinned)
  proves: L172
  file: evals/security-expert/review-fanout.test.js

#### Expert cases (quality)

- **security: every alternative in the IAM group picks security, Google iam_binding included**: reviewExperts(list(PLUGIN).experts, parseDiff(diff)) includes 'security' for each of these lines, one diff each, added in infra/main.tf: resource "aws_iam_policy" "p" {, resource "aws_iam_user" "u" {, resource "aws_iam_group" "g" {, resource "aws_iam_instance_profile" "i" {, resource "google_storage_bucket_iam_binding" "b" {. Each fixture line contains no other word the existing added: regex matches (no 'policy document', 'secret', 'IAM' in capitals). (catches: Each alternative is a separate selector entry. L239 already applies one-case-per-entry to the files: globs for exactly this reason: a typo in one entry breaks it and nothing fails.)
  proves: L161
  risk: L240 adds _iam_(?:role|policy|user|group|member|binding|instance_profile)|azurerm_role_, and the draft tests only role, member and azurerm_role_. A typo or a dropped alternative (binding, policy, user, group, instance_profile) passes. Security's plan risk names google_*_iam_binding by name.
- **security: Docker files that are not a Dockerfile still pick no security**: reviewExperts(list(PLUGIN).experts, parseDiff(diff)) does not include 'security' for a diff that adds only '.dockerignore' with the line 'node_modules', or only 'docker-compose.yml' with the line 'services:', one diff each. Both still include 'devops'. This is pinned: it passes today and must still pass. (catches: Today the positive cases reject a selector that matches too little, but nothing rejects one that matches too much on the Docker side.)
  proves: L172
  risk: A glob broader than the planned Dockerfile, Dockerfile.*, *.dockerfile, such as *ocker*, .docker* or docker*, pulls security into every compose or ignore-file change, which is devops's lane. The draft negatives (.tf with aws_s3_bucket, a notes.md in a docs folder, src/a.js) do not reject it.

### notes-key: key the first-run note skip in notesPart by card and test, and fix the autopilot.js header that calls the run Full-only

This is a unit test on synthetic records (no Run 3 data). It runs `autopilot.runReport` on a temporary project. In that project's `decision-notes.json`, cards `a` and `b` each have the minor note `declared: the verify test X passed on its first run`. The result has `verifyPassedFirst: [{ card: 'a', tests: ['X'] }]`. The expert cases under this card cover a card-only key and card/test names that run together.

- notes-key: the report keeps exactly one declared first-run line for card b and none for card a, when only card a listed the same-named test X in verifyPassedFirst (fail-first)
  proves: N3
  file: evals/experts/autopilot-fixes.test.js
- notes-key: with the same two notes but verifyPassedFirst [{ card: 'b', tests: ['X'] }], the report keeps exactly one declared first-run line for card a and none for card b, so the skip follows the card that listed X and not the order of the cards in decision-notes.json (fail-first)
  proves: G7
  file: evals/experts/autopilot-fixes.test.js
- notes-key: the autopilot.js header comment no longer names the unattended run as the Full tier only (fail-first)
  proves: L197
  file: evals/experts/autopilot-fixes.test.js

#### Expert cases (quality)

- **notes-key: the skip is keyed by card and test, not by card alone**: autopilot.runReport on a temporary project. decision-notes.json gives card a two minor notes: 'declared: the verify test X passed on its first run' and 'declared: the verify test Y passed on its first run'. result.verifyPassedFirst is [{ card: 'a', tests: ['X'] }]. The report has exactly one line matching /card a: .*declared: the verify test Y passed on its first run/ and zero lines with 'declared: the verify test X passed on its first run'. (catches: It rejects an implementation that drops every first-run note of a card once that card lists any first-run test. That implementation would hide notes from earlier sessions, which is what the comment at autopilot.js:2332-2333 says must stay.)
  proves: G7
  risk: A fix that keys saidFirst by card alone passes the draft. In the draft, card a's only note is X, which it lists, and card b lists nothing, so that wrong fix drops a's X and keeps b's X just like the right one.
- **notes-key: card and test that run together do not collide**: Same setup with result.verifyPassedFirst [{ card: 'v', tests: ['2T'] }]. decision-notes.json gives card 'v2' the minor note 'declared: the verify test T passed on its first run'. The report has exactly one line matching /card v2: .*declared: the verify test T passed on its first run/. (catches: Card names may hold letters and digits (cards.js NAME) and test names are free text. 'v'+'2T' and 'v2'+'T' both give 'v2T', so a key with no separator passes every draft case and still hides card v2's note.)
  proves: G7
  risk: A key made by plain concatenation (card + test) instead of JSON.stringify([card, test]) makes different card and test pairs equal. A note is then hidden for a card that never listed the test.

### card-experts: drop the dead experts writer from cards.addCard and keep the parse

- card-experts: cards.addCard(plan, { name, title, paths, experts: ['security'] }) returns a plan whose new card has no experts: line, and parseCards reads that card's experts as undefined (fail-first)
  proves: G6
  file: evals/experts/card-experts.test.js
- card-experts: on the card-experts PLAN, cards.addCard leaves the experts: lines of the existing cards 8a, 9 and 11 byte for byte, and parseCards still reads them (pinned)
  proves: N4
  file: evals/experts/card-experts.test.js

#### Expert cases (quality)

- **card-experts: addCard with experts given still writes the other lines in order**: cards.addCard('# T\n\n## Cards\n\n- a: first\n  paths: x/**\n', { name: 'b', title: 'second', paths: ['y/**'], carried: ['one', 'two'], experts: ['security'], depends: ['a'] }) returns exactly '# T\n\n## Cards\n\n- a: first\n  paths: x/**\n- b: second\n  paths: y/**\n  carried: one; two\n  depends: a\n'. The expected value is this literal string, not one built with addCard. If the real result differs only in trailing newlines, compare it with the trailing newlines trimmed. (catches: No unit test calls addCard with carried and depends together (cards.test.js:108 uses carried only, through the CLI). This literal rejects any removal that takes the wrong line or changes the order of the card's lines.)
  proves: G6
  risk: Removing line 346 is a one-line edit next to the carried push (345) and the depends push (350). A wrong edit that removes or reorders a neighbour still passes the draft, which checks only that no experts: line appears.

### docs: point plan.md and the plan-confirm.js header at planNameOf, and complete the verify.js baseline comment

These tests read comments and prose, so a reader still has to judge whether the wording is right (quality, L175). The checks below make the specific stale strings fail. The plan-confirm.js header is the leading comment block (lines 1-5). `planNameOf`'s own JSDoc at line 33 describes the function and is not checked.

- docs: .cursor-plugin/ultimate-workflow/commands/plan.md and the header comment of hooks/lib/plan-confirm.js contain no "PLAN-<kebab-case", and each names planNameOf in hooks/lib/plan-confirm.js (fail-first)
  proves: G8
  file: evals/experts/plan-confirm-hook.test.js
- docs: the hooks/verify.js baseline comment names the folder of the unattended run and a branch with commits the default branch lacks, beside no changed source and no run work (fail-first)
  proves: L140
  file: evals/experts/plan-confirm-hook.test.js

### v1: prove that a tier light plan with cards starts the run and the tier text agrees across feature.md, run.md and the mirrored docs

`run-start` accepting a `tier: light` plan with cards is already proven by the existing holds-plan "rule 1" test and holds-hand-e2e "rule 28" test (L171, keep), so v1 does not prove it again. `mirrors.test.js` does not check meaning across the SKILL.md / .mdc / AGENTS.md / README.md pair (softarch, `.cursor-plugin/ultimate-workflow/memory/mirrors.md:28,49`), so v1 reads each file itself.

- v1: run-start on a tier: light plan with a ## Cards section, tests confirmed by code and an unconfirmed setup: line is refused with needs confirmation and missing setup, and leaves the plan and the tree unchanged (pinned)
  proves: L154
  file: evals/experts/light-run.test.js
- v1: the Light description in feature.md, README.md (Light row and the Full-tier paragraph), AGENTS.md, SKILL.md and rules/the-ultimate-workflow-guidelines.mdc each names a plan with cards going to the unattended run and limits it to Claude Code; and in each of the four tier tables (feature.md, SKILL.md, README.md, the .mdc) the Full row's 'When' cell contains both "security" and "infrastructure" and does not contain "split into cards" (fail-first)
  proves: G4
  file: evals/experts/light-run.test.js
- v1: no shipped text says Light with cards commits to the user's branch: feature.md names uw/run/<feature> for it, and .cursor-plugin/ultimate-workflow/phases/run.md still sends a --plan start through run-worktree and run-start (fail-first)
  proves: N1
  file: evals/experts/light-run.test.js

### v2: prove security is named for a real git diff of a Dockerfile, a .gitlab-ci.yml and an AWS and a Google Terraform IAM resource, and still not for a CHANGELOG.md line

Each case makes a real temporary git repository with one committed base, writes the files into the working tree, and runs `experts.prepare(dir, 'working', PLUGIN, { delta: true })`. That is the same selectors-only path the commit check uses, and it follows `selection.test.js` `prepared()`.

- v2: prepare picks security for a working tree that adds Dockerfile, services/api/Dockerfile, Dockerfile.prod, api.dockerfile, .gitlab-ci.yml or .gitlab-ci.yaml, one repository each (fail-first)
  proves: N2
  file: evals/security-expert/selector-scope.test.js
- v2: prepare picks security for an infra/main.tf that adds `resource "aws_iam_role" "r" {` and for one that adds `resource "google_project_iam_member" "m" {` (fail-first)
  proves: G5
  file: evals/security-expert/selector-scope.test.js
- v2: prepare picks no security for a CHANGELOG.md line that contains aws_iam_role, for an infra/main.tf that adds only `resource "aws_s3_bucket"`, or for an unrelated src/a.js change (pinned)
  proves: L156
  file: evals/security-expert/selector-scope.test.js

### v3: prove on the Run 3 fixtures that a same-named first-run test of another card does not hide the note

This copies `fixtures/real-runs/run3/decision-notes.json` into the temporary run folder and adds card `v2`. Card `v2`'s minor note is `declared: the verify test TestSelectorSwissFranc::test_zero_cents_price_via_selectors passed on its first run`. The real `result.json` stays unchanged, so only `v1` lists that test in `verifyPassedFirst` (L176).

- v3: on the Run 3 fixtures with a second card v2 that recorded the same first-run note, the report has exactly one declared first-run line for card v2 and none for card v1 (fail-first)
  proves: N3
  file: evals/experts/report-noise.test.js

### v4: prove card-add on a real confirmed plan writes no experts line and leaves cardsNow unchanged, and that plan.md names planNameOf

Each case writes `evals/experts/fixtures/real-plans/run3-PLAN-swiss-franc-prices.md` into a run-harness world and runs the real `experts.js card-add` CLI. Per L170 and L188, the CLI path cannot fail today, because `cardAdd` never passes `experts`. That is why the first two cases are pinned. The fail-first proof of the removal is the card-experts unit test.

- v4: card-add --name extra --title "an extra card" --paths src/extra.py on the real Run 3 plan exits 0 and the plan gains the card with no experts: line (pinned)
  proves: N4
  file: evals/experts/card-add-leftovers.test.js
- v4: after that card-add, cardsChanged of the real Run 3 plan is { added: ['extra'], changed: [] }, so every existing card hashes as at its confirmation (pinned)
  proves: G6
  file: evals/experts/card-add-leftovers.test.js
- v4: .cursor-plugin/ultimate-workflow/commands/plan.md names planNameOf, and hooks/lib/plan-confirm.js exports a planNameOf that names the Run 3 title's plan file, so the doc points to the rule that exists (fail-first)
  proves: L170
  file: evals/experts/card-add-leftovers.test.js


### Expert test cases

#### quality

The bug-fix and selector tests must reject the likely wrong versions the draft still lets through. For notes-key that means a skip keyed by card only, or a key whose parts can run together. For the selector it means a missing IAM alternative or a glob that matches too much. For card-experts it means an addCard that loses a neighbouring line. Light-run must actually say steps 3-4 are skipped. The existing tests G5 rewrites must keep exact oracles, and the final-review-always-has-security test must still tell its two paths apart.

- **existing Dockerfile assertions rewritten for G5 keep exact expected sets**: After the change, selection.test.js:84 asserts deepStrictEqual(prepared({ Dockerfile: 'FROM node:22\n' }).experts, ['devops', 'security']). commit-contract.test.js:323 asserts the exact sorted set ['devops', 'quality', 'security'] for its test file plus Dockerfile. harness.test.js:179 asserts that the commit waits for exactly devops and security. status.test.js:176 asserts the exact experts list in the --json output. None of them changes to includes() or ok(). (catches: These four tests are the regression guard for the Dockerfile pick. If they are weakened while being fixed, they would stay green if security's Dockerfile glob were later removed or devops were dropped.)
  proves: G5
  risk: When selection.test.js:84, commit-contract.test.js:323, harness.test.js:179 and status.test.js:176 are brought in line with the new security pick, an edit that loosens them to includes('devops') or drops the expert check passes whatever the selector does.
- **the 'final review always has security' test still separates its two paths after G5**: The rewritten test uses a file that no security selector picks, for example infra/main.tf containing only 'resource "aws_s3_bucket" "b" {}'. It asserts deepStrictEqual(prepared(files).experts, ['devops']) and deepStrictEqual(prepared(files, { delta: false }).experts, ['devops', 'security']). (catches: Without a file outside security's selectors, the test cannot fail if the always-add-security rule for the final review is removed.)
  proves: G5
  risk: selection.test.js:94 proves that a final review adds security while the commit check uses the selectors alone, and it uses a Dockerfile to show this. Once a Dockerfile picks security, both calls return ['devops', 'security']. The test then passes even if the final review stops adding security on its own.


### Decided by the agent

Decided: The plan gives the IAM `added:` pattern three ways: `_iam_|azurerm_role_` (L236), `_iam_(?:role|policy|user|group|member|binding|instance_profile)|azurerm_role_` (L137, L240), and `aws_iam_` (L68, L231). -- Tests use resource names that L137 and L236 both match (aws_iam_role, google_project_iam_member, azurerm_role_assignment) plus the negative aws_s3_bucket. The build follows L137, the Detail for the build.

Decided: L238 says notes-key needs no test file of its own. The task requires each need to have a unit test and a verify test. -- The notes-key unit test uses synthetic cards a and b in evals/experts/autopilot-fixes.test.js, which is already in the card's paths. The failing-first test on the Run 3 fixtures stays in report-noise.test.js (v3), as L238 decided.

Decided: card-experts.test.js, plan-confirm-hook.test.js and review-fanout.test.js are marked keep, but the task cards add their unit tests to these files. -- Here keep means no existing assertion changes. New cases are added next to the existing ones, so no plan line is needed.

Decided: L106 and L156 say review-fanout.test.js holds the existing security picks, but it asserts no review-when pick at all. -- The guard for existing picks is selection.test.js:77, :88 and :100, plus rewash.test.js:84, all marked keep. New selector units go in review-fanout.test.js, which is in the card's paths.

Decided: The plan-confirm.js 'header' in G8: line 5 states the naive rule, and planNameOf's own JSDoc (line 33) also says PLAN-<kebab-case of the title>.md, then gives the exact rule. -- The docs test checks only the leading comment block (lines 1-5). The JSDoc describes the function itself and is left as it is.

Decided: L212 says run.md changes only on line 3, and L173 says holds.md changes only if a row names Full as the only route. Neither has a deterministic text oracle: a diff against a base commit varies in CI, and grep finds no such row in holds.md. -- There is no test for either. The light-run units pin the new run.md opening, and the rest is judged at review.

Decided: Should v1 prove again that run-start accepts a tier: light plan with cards? -- No. Per L171, the existing holds-plan.test.js 'rule 1' test and holds-hand-e2e.test.js 'rule 28' test already prove it, and they are named as keep. v1 proves the refusal of an unconfirmed setup (L154) and the agreement of the text.

Decided: G9 (the full command passes) has no named test of its own. -- G9 is covered by running the verification command itself, which is the CI step at validate.yml:24.

Decided: G5 breaks five existing assertions (selection.test.js:84 and :94, commit-contract.test.js:323, harness.test.js:179, hooks/status.test.js:176). -- The user: a card's paths guide the build and never block a file outside them (as the run already works, lib/phase-shared.js NOT_MAJOR_FILES), so no paths are added. A plan line in the security card's detail says the change: a Dockerfile now picks exactly devops and security, and the commit waits for both. The security card rewrites them to the exact sets in the expert cases in the same change, so the full command is green after that card.

## Run status

- Date: 2026-12-03
- Run branch: uw/run/light-runs-with-cards-and-real-run
- Cards: 9 committed
- Harvest: uw/harvest/light-runs-with-cards-and-real-run
- Report: .ultimate-workflow/run/light-runs-with-cards-and-real-run/report.md
