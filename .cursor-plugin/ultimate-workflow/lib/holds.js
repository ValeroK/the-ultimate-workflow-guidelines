'use strict';

// The one table of the checks of the workflow: one row for each rule of memory/holds.md, which gives the reason of each.
// A new row, or a new level of a row, needs the user's decision.
//
//   rule   the number of the rule, or 'function' for the rule with no number
//   run    the level in the unattended run: stop, repair, warning, note; null where the check takes no part
//   hand   the level for work by hand
//   user   the words the user reads (the run report)
//   agent  the words an agent reads (its instructions)
//
// The levels are the ones the rules decide. A check that does not follow its row yet changes with the card that
// rebuilds it. The words are written here and in no other .js file.

const row = (rule, run, hand, user, agent) => ({ rule, run, hand, user, agent });

const ROWS = [
  row(1, 'stop', 'stop', 'Confirmation of the plan for larger work', 'Only larger work waits for the user to confirm the plan. Small work is the light tier: a few files, a clear scope, no new module, contract, schema or external service. When in doubt, the work is larger.'),
  row(2, 'stop', 'stop', 'Open question about the plan', 'Ask the user only a big question. Decide the others yourself and list them in the plan.'),
  row(3, 'repair', 'repair', 'Plan structure repaired before it was shown', 'Run the plan structure check before the user sees the plan, and repair what it finds.'),
  row(4, 'stop', 'stop', 'Confirmation of the tests', 'Code confirms the tests. Ask the user only a big question about them.'),
  row(5, 'repair', 'repair', 'Missing build input repaired', 'Do not check the size claims of a plan: a test covers a size goal. Repair missing build input.'),
  row(6, 'stop', 'stop', 'Setup question for the user', 'Ask the setup questions: replacing a plan file, and each bootstrap document.'),
  row(7, 'stop', null, 'Your work at the start of the run, kept safe', "Stop the start of a run when the work of the user is at risk or the run cannot work, also when the session folder does not hold every repository the cards use. Never switch the user's own checkouts. Delete nothing."),
  row(8, 'stop', 'stop', 'Plan changed after your confirmation', 'Ask for a new confirmation only when the goals, the needs or a command that the run executes change, or for a big question.'),
  row(9, 'note', 'note', 'Tests that failed before this work', "Tests that fail on each repository's base at run start are old: code records them, shows them at the top of the report and they do not block; stop only when tests cannot run or failures have no names."),
  row(10, 'repair', null, 'Test not proven, it passed before the code', 'A new test that passes before the code gets one repair pass. Then build, and report it as not proven with the reason.'),
  row(11, 'stop', null, 'The same failing tests, and their root cause', 'Code compares the names of the failing tests. When the same tests fail again, first analyse why exactly these tests fail, state the root cause with its evidence and why the earlier attempts did not fix it, and plan a different fix. The loop stops when failing tests that were seen before come back after that, and after 5 failed rounds whose names code cannot read. A round that changes no file and fails the same tests as the round before stops the loop at once, and so does a second round in a row whose names code cannot read that changes no file.'),
  row(12, 'note', null, 'Test changed during the build', 'A changed test does not stop the build. Give the reason of each test change, so that the report and the final review get it.'),
  row(13, 'repair', null, 'Dispute about a test', 'A dispute that is only about a test does not stop the build. Repair the test and flag it in the report.'),
  row(14, 'repair', null, 'Environment repair by the agent', 'You may install the listed dependencies of the project inside the folder of the run: those of the last commit and those the confirmed plan names. Never link or change anything outside it.'),
  row(15, 'stop', null, 'Dependency or package source change', 'A new dependency or package source that the plan does not state stops the card, forced versions included. Other manifest changes are notes.'),
  row(16, 'stop', null, 'Schema or migration change', 'An edit of an existing migration, or a change that removes data, stops the card. Other schema changes are notes.'),
  row(17, 'stop', null, 'Sensitive or configuration file change', 'A change of a sensitive file stops the card. Example environment files and container files are notes.'),
  row(18, 'note', null, 'New environment variable, check before release', 'A new environment variable is a note for the user to check before the release.'),
  row(19, 'stop', null, 'External host in the code', 'A new external host that the plan does not name stops the card.'),
  row(20, 'stop', null, 'Deleted or renamed protected file', 'A deletion or rename stops the card only for a migration or a sensitive file that no plan line asks to remove.'),
  row(21, 'stop', null, 'Choice of the agent that the plan does not state', 'A choice that you mark major stops the card. You can mark any choice. Mark a major change of the behaviour, the flow or the goals as major, also when a dispute about a test led to it. A choice only about a test is not major. List again each choice of an earlier round that your work still holds.'),
  row('function', 'note', null, 'Function or exported name change', 'A changed exported or public name that the work needs is not major: the plan is a high-level view and does not list every change.'),
  row(22, 'stop', null, 'Two cards in a row failed for the same cause', 'Two cards in a row with the same real cause stop the run.'),
  row(23, 'stop', null, 'Card waiting for another card', 'A card waits for the cards that it depends on.'),
  row(24, 'stop', null, 'Commit of a card refused', 'When only the test result is out of date, run the tests again and try the commit one more time. Each other refusal stops the card.'),
  row(25, 'note', null, 'Extra file in the fix of the full run', 'The fix of the full test run has no file limit. Give the reason of each extra file.'),
  row(26, 'stop', null, 'Final review waiting for held cards', 'The final review and the harvest wait until no card is held.'),
  row(27, 'stop', null, 'Uncommitted repair at the end of the run', 'Never show a run as ready with red tests or uncommitted repairs.'),
  row(28, 'stop', 'warning', 'Missing or old full test result', 'One check decides whether a full test run covers the changes: only a passing run of the test command of the plan, and of its check command when it has one, on the same tree. By hand, a missing or old full test result is a warning. A commit of the run needs tests. Only an explicit instruction of the user may override it, for a commit by hand (verify.js --override); the override is recorded and shown. A run never counts an override.'),
  row(29, null, 'stop', 'Expert review of the exact changes', "A commit by hand needs an expert review of the exact changes when an expert's selector names them. A change that no selector names needs none."),
  row(30, 'stop', 'stop', 'Blocking finding of a review', 'Only a finding with high confidence and high severity blocks. Repair it, or ask the user before you leave it open.'),
  row(31, 'repair', 'warning', 'Memory problem', 'The memory check never stops the work. Rebuild an old index, and warn about what cannot be repaired.'),
  row(33, 'stop', 'warning', 'Check command of the plan', 'The check command of the plan (check_command) runs with each full test run, and a full run counts only when it ran it. In a run, a failure is repaired, and the run is not ready while it fails. By hand it is a warning. A command that failed before the work is recorded and does not block.'),
  row(32, null, 'stop', 'Question that only you can answer', 'Ask whether the user wants a plan for a feature, ask for approval of the proposals of a harvest that the user asked for, and commit only when the user asks.'),
];

// The row of each kind of entry that the decisions check reports.
const KIND_RULES = { dependency: 15, schema: 16, security: 17, env: 18, service: 19, removal: 20, declared: 21, interface: 'function' };

const rowOf = (rule) => ROWS.find((r) => r.rule === rule) || null;

module.exports = { ROWS, KIND_RULES, rowOf };
