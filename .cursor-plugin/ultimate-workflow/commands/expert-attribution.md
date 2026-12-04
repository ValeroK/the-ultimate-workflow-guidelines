---
description: Report whether the domain experts' skills came into play in the last recorded runs - for each expert and skill, how many times it was offered, read and cited, the offered-to-read and read-to-cited rates, the skills never read, the review findings by basis (a skill, the stage reference, or the model's own knowledge), and every cited skill or quote that failed its check. Reads the evidence only; changes nothing.
argument-hint: "[expert name]"
---

# Expert attribution

Run, from the repository root:

```
node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" attribution
```

It prints JSON from the evidence under `.ultimate-workflow/experts/`, the ledger, and this project's own agent transcripts. If it lists no experts, no review has been recorded in this repository yet: say so, and that `/ultimate-workflow:review` or `/ultimate-workflow:experts` records one. Do not run a review yourself.

If `$ARGUMENTS` names an expert, report that expert only.

## Report

For each expert, in this order:

1. **When and what:** the time of the review record, and whether its fingerprint still matches the working tree (`node "${CLAUDE_PLUGIN_ROOT}/experts/experts.js" fingerprint` prints the current one; a different hash means the code changed since).
2. **Skills loaded,** per stage (`loadedAt`). A skill not listed did not contribute to that run.
3. **Offered, read and cited** for each skill (`skills`): offered is the count of times the skill was listed to the expert, read is the count of those where the expert's own transcript shows a Read of the skill file, and cited is the count where a finding's basis names the skill and passes its check. `citedNotRead` counts a skill cited with no Read in the transcript. It is left out of read-to-cited.
4. **The rates:** `offeredToRead` and `readToCited`, for the expert and for each skill over all experts (`perSkill`). A rate that is `null` has nothing to divide by. `read: null` means no transcript was found (Cursor, a deleted transcript, no link): that offer is left out of both rates and out of never-read. It does not mean the skill was not read.
5. **Never read** (`neverRead`): skills offered whose transcript shows no Read.
6. **Findings by basis:** skill, reference, general, missing. Give the counts and the share from skills.
7. **Failed checks** (`problems`): each finding id, file and line, its basis, and the check that failed. `unknown-skill` and `quote-not-found` mean the citation was not true; `not-loaded` means it named a skill that was not offered to it; `missing` means it gave no basis.

The row `uw-implementer` lists the skills offered to the implementer. It has no findings, so its cited counts stay 0.

The ledger report (`experts.js ledger report`, `skillReads`) gives the same counts and rates from the ledger's rows. It lists the rows of plugin versions before 5.8.0, and rows with no version, apart as **paste-era**: their skills were pasted into the prompt, so they have offered and cited counts and no read rate, and they do not change the rates of the other rows.

Then, in at most three sentences: what the numbers say about whether the skills mattered in these runs. A low offered-to-read rate, a high share of `general` findings, and skills that are offered and never read are the signals to name.

## Limits to state

A skill that an agent read through Grep, or through Bash (`cat`, which uw-expert-security has), is not counted as read: only a Read tool call on the skill file counts. A low offered-to-read rate can have that cause. Say this once.

A basis is the expert's own account of where a finding came from. It shows what a finding claims, not that the expert would have missed it without the skill; that needs the same change reviewed by a plain reviewer, by the expert without its skills and by the expert with them (the expert evals in this plugin's source repository). Say this once, at the end.
