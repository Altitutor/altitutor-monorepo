# Triage labels and handoff

For issue classification, scheduled intake, worker pickup, or a human/evidence
handoff, read the current [Agent queue and intake contract](https://linear.app/altitutor/document/agent-queue-and-intake-contract-e0cf64ad1d08)
through the connected Linear document tool. It owns label definitions, precedence,
handoff statuses, and protected ownership/delivery exceptions. If unavailable,
report the blocker and retain the current disposition until it can be verified.

`ready-for-agent`, `needs-input`, and `needs-evidence` belong to the single-select
**Agent readiness** label group. Choose the primary next action; record secondary
blockers in the issue. `needs-triage` stays outside the group for unclassified work.

Status records lifecycle independently of readiness. Intake and label changes
preserve existing status; new assessed work starts in Backlog. Triage is for
unfinished assessment. Human/evidence holds retain the actual lifecycle stage.
Awaiting Input is retired from use; follow the contract to recover a legacy
ticket's meaningful stage without resuming its held work.

When another skill uses legacy `needs-info`, classify the actual blocker through
the contract rather than adding that legacy label. Unknown cause alone can still
be runnable investigation. Preserve unrelated labels and existing history.

`ready-for-human` (human implementation) and `wontfix` (will not be actioned) are
legacy skill roles, not scheduled-agent admission. Verify their actual tracker
availability and owner decision before applying them.
