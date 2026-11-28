# How to use it

One page, two flows: **a new project** (greenfield) and **a feature in an existing project**. Everything else in this repo explains how it works; this page only explains what to type.

You only need one command:

```
/ultimate-workflow:feature <what you want>
```

---

## First: install or update

1. In Claude Code, type these two lines, one at a time:
   ```
   /plugin marketplace add ValeroK/the-ultimate-workflow-guidelines
   /plugin install ultimate-workflow
   ```
2. Restart Claude Code.
3. Type `/ultimate-workflow:` and check that `feature` is in the list.

Updating: `/plugin marketplace update the-ultimate-workflow-guidelines`, then restart. If `feature` is still missing (a release re-published under the same number), run `/plugin marketplace remove the-ultimate-workflow-guidelines`, then the two lines above again, then restart.

---

## Flow A: a new project (greenfield)

Do **one session for the PRD, then one session per milestone**. A whole project in one chat runs out of context; the files carry the state between sessions.

### Session 1: PRD and setup (no code yet)

In an empty repo folder:

```
/ultimate-workflow:feature new project: <describe the idea in a few sentences>
```

Already have a PRD? Put it in the folder as `PRD.md` and type `/ultimate-workflow:feature build the PRD in PRD.md`.

It stops for your OK three times:

| Step | It writes | You |
|---|---|---|
| 1. PRD | `PRD.md`, after asking you questions | Read it, say OK |
| 2. Design | Diagram, architecture, frameworks (in `PRD.md`) | Read it, say OK. This is the hardest decision to undo |
| 3. Setup docs | `ROADMAP.md` (the milestones), `progress.md`, `AGENTS.md`, `CLAUDE.md`, `memory.md` | Check each milestone is small enough for one session; if not, say "split milestone 2" |

Then type `/handoff` and close the session.

### Session 2, 3, 4 ...: one milestone each

Open a **new** session in the same folder and type the same thing every time:

```
/ultimate-workflow:feature continue the roadmap
```

It finds the next milestone that is not done, says which one, and runs the full flow on it:

| Step | You |
|---|---|
| 1. Plan, with the experts | **Read it, say OK** |
| 2. Test plan | Nothing, unless it asks you a big question |
| 3. Code, card by card | Nothing, unless a card is held for your decision |
| 4. Review and experts check | Nothing, unless it asks to leave a serious finding open |
| 5. Lessons worth keeping | Say which to keep |
| 6. Marks the milestone done in `ROADMAP.md` and `progress.md`, shows what it built and what it cost | Say **"commit"** |

Then `/handoff`, close the session, and start a new one for the next milestone. Repeat until the roadmap is done.

---

## Flow B: a feature in an existing project

In the project folder:

```
/ultimate-workflow:feature <what you want built>
```

It first tells you how big the job is:

| It says | When | What runs | Stops for you |
|---|---|---|---|
| **Skip** | Typo, formatting, one-line fix, doc edit, rename | Just makes the change | Never |
| **Light** | A small, clear change of a few files | Plan, test plan, code, experts check | Only for a big question (or a setup command) |
| **Full** | Real scope, contracts, data, security, infrastructure | Plan with experts, test plan, then every card built, checked and committed unattended on its own branch, review, lessons | For the plan, and for a big question |

Wrong guess? Say "make it full" or "make it light".

For larger work it stops with **"here's the plan, OK?"** The tests are confirmed by code. A **big question** changes the goal or what you see, is about a new dependency, a schema, an external service or a security setting, or contradicts your request. It also stops if it proposes to leave a serious finding open, the same tests keep failing after it analysed why (or it cannot tell which tests fail, five times), or something breaks, and tells you why. It commits only when you say "commit", except the Full tier's unattended run, which commits each card to its own `uw/run/<feature>` branch and never to yours; you merge that branch when you are happy with it.

---

## Cheat sheet

```
New project, session 1:   /ultimate-workflow:feature new project: <idea>       -> OK, OK, OK -> /handoff
New project, session N:   /ultimate-workflow:feature continue the roadmap      -> OK -> "commit" -> /handoff
Existing project:         /ultimate-workflow:feature <what you want>           -> OK (larger work) -> "commit"
```

---

## All the commands

| Command | Use it |
|---|---|
| `/ultimate-workflow:feature` | **Always start here** |
| `/ultimate-workflow:plan` | Redo only the plan |
| `/ultimate-workflow:tests` | Redo only the test plan |
| `/ultimate-workflow:build` | Only write the code (the only step that edits files) |
| `/ultimate-workflow:review` | Review the whole change |
| `/ultimate-workflow:experts` | Experts check before a commit |
| `/ultimate-workflow:harvest` | Save the lessons from a finished feature |
| `/ultimate-workflow:feature` (Full tier) | Not a separate command: on Claude Code the Full tier of `/feature` is an unattended build. After the plan is confirmed, every card is built and committed to `uw/run/<feature>` (a card it cannot finish is parked on `uw/parked/...` with why), then review and lessons on `uw/harvest/<feature>`. You merge the branch. `/ultimate-workflow:feature --resume <card>` continues a parked card; `--plan <file>` starts from a plan already confirmed |
| `/ultimate-workflow:value` | What the workflow cost (main conversations included, by step and by model) and what it caught |
| `/ultimate-workflow:expert-attribution` | Which expert skill a finding came from (rarely needed) |
| `/handoff` | Ending a session with work in flight: writes a note for the next session |

---

## The gates (on by default)

- They act only in a folder that has a `PRD.md` or a `PLAN-*.md`.
- There is one check, at `git commit`. It refuses a plan that is not confirmed, and changes the experts have not reviewed. A missing or failed full test run and a memory problem only warn. No edit is blocked.
- While Claude works, only the tests related to the change run. The full suite runs once at the end of a build and in the experts check, and whenever config, a lockfile or many files changed. In the unattended run each card runs its related tests, and the full suite runs one time after the review and its fixes. Set `test_related_command` in the plan (it proposes one) to get this; without it every run is the full suite.
- Files your tests or app rewrite on every run (a timing file, a local database) go in the plan's `volatile_paths`, so they never make a check look out of date.
- When a feature's commit has landed, its plan is marked `phase: done` and the gates stop reading it (`feature` does this).
- When a conversation passes about 600k tokens of context, a reminder suggests finishing the step, running `/handoff` and starting a new session. Every turn re-sends the whole conversation, so long sessions cost the most. Change it with `ULTIMATE_WORKFLOW_CONTEXT_REMINDER` (tokens; `0` turns it off). A model with a context window smaller than 600k never reaches the default: set a lower number there.
- Test runs print only a summary and the failures; the whole output is in `.ultimate-workflow/verify.log` (`ULTIMATE_WORKFLOW_VERIFY_FULL_OUTPUT=1` shows everything).
- The agents that only search and read files run on Haiku (`ULTIMATE_WORKFLOW_READER_MODEL=inherit` keeps them on your model).
- Committing a merge asks the experts to review only what is new in it (a clean merge: nothing). It warns when there is no passing full test run on the merged tree.
- After a test run that rewrote files, `verify.js` prints the `volatile_paths:` line to add to the plan.
- A block message names the step to run; normally `feature` has already run it.
- Turn them off: set `ULTIMATE_WORKFLOW_GATES=off`.
- Check they are working: `node hooks/status.js` shows when the commit check last ran ("Last commit check").

Details: [docs/gates.md](docs/gates.md).

---

## If something looks wrong

- **It did not say which milestone or tier.** Tell it: "do milestone 3" or "make it full".
- **It started coding larger work before you confirmed the plan.** Stop it. That is a bug; report it.
- **A milestone was not marked done.** Say "mark milestone 1 done in ROADMAP.md", or the next session starts it again.
- **On Cursor, Codex or Gemini.** There is no `feature` command or gate there. Follow the same steps by hand; the rule file describes them.
