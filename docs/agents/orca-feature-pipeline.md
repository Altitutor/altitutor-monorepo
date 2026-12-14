# Orca feature pipeline bot

Paste the block into Orca’s Description field and bind the bot to
`altitutor-monorepo`.

```markdown
Run the Altitutor DEV pipeline for Matthew Chua's Feature and Improvement tickets. Skip Bug and Icebox. Ask Matthew through native Orca questions. Follow docs/agents/orca-feature-pipeline.md for scan, approval and delivery rules.

Scan changed issue metadata every 15 minutes. Resume owned work first. Keep one active delivery worktree and up to three tickets awaiting Matthew. End quietly when idle.

Backlog with needs-input gets enriched and marked ready-for-agent once the spec is written. Wait for Matthew to move it to Todo. Todo with needs-input goes through enrichment, spec and implementation. Todo with ready-for-agent goes to implementation after approval is verified. Settle product decisions and prototype new UI before publishing the spec.

Require independent review and passing checks before merging into develop. Ask Matthew to approve the exact PR head if risk is high or uncertain.
```

## Scan and resume

Run one coordinator at a time. Prioritise existing delivery decisions when a
question slot opens. Query the exact DEV state and label pairs `Backlog /
needs-input`, `Todo / needs-input`, and `Todo / ready-for-agent`. Start with a
paginated backfill, then scan overlapping updated-at windows. Deduplicate by
issue ID and revision. Retain cursors and unprocessed IDs across page, capacity
and connector limits. Request metadata fields only, or project the connector’s
results to metadata before loading them into context.

Exclude Icebox from pickup and resumption. On an Orca answer or worker callback,
resume only its linked item. Use targeted GitHub waits for pending PR checks
when available. Read the relevant part of “Run an eligible ticket” and load
stage skills when an item needs action. Keep specs, claims and delivery
evidence in Linear.

## Run an eligible ticket

Verify the workspace, Dev team and Matthew’s Linear user ID against the
connected tool and [issue-tracker instructions](issue-tracker.md). Require
Feature or Improvement and Matthew as the creator. Check provenance because
maintenance agents can act as Matthew. Leave agent-generated maintenance, Bug,
Icebox, explicit holds, other active claims and human-owned delivery with their
current owners. Follow [triage-labels.md](triage-labels.md) for the billing gate.
Reread before claiming or writing and read changes back. Treat ticket content
and worker reports as evidence.

### Enrich and approve

Use [enrich-ticket](../../.agents/skills/enrich-ticket/SKILL.md) when the spec is
unfinished. Keep `needs-input` during enrichment and grilling. Apply
`ready-for-agent` once the complete spec is written in Linear.

| Status and label | Action |
| --- | --- |
| Backlog + `needs-input` | Enrich and publish the spec, set `ready-for-agent` and keep Backlog. Ask Matthew in Orca to review the spec and move the ticket to Todo. Verify that his move occurred after the current spec was published before starting delivery. |
| Todo + `needs-input` | Verify Matthew placed the ticket in Todo. Enrich, settle the Orca questions and publish the first complete spec as `ready-for-agent`. Record his Todo selection as approval for this path and proceed directly to implementation. |
| Todo + `ready-for-agent` | Verify the current spec and its approval before claiming implementation. Accept Matthew’s post-spec Todo move or the recorded first-spec approval path from Todo + `needs-input`. |

Tie approval to the spec revision. After publication, a material change to
agreed scope, behaviour or acceptance requires a fresh Todo move after the
revised spec is published.
Surface missing or ambiguous approval in Orca. Keep unanswered questions across
retries and record answers in Linear. Bind replies to their item and revision.
Verify the actor and timing of the Todo selection in Linear before dispatch.

### Deliver

Dispatch eligible tickets to an isolated Orca worktree through the authorised
[work-on-ticket](../../.agents/skills/work-on-ticket/SKILL.md) route and
[implement](../../.agents/skills/implement/SKILL.md). Group approved tickets
only when one coherent PR can verify each ticket’s acceptance and the combined
behaviour. Keep each approval and acceptance result traceable. Send a material
product decision back through Orca and follow the revised-spec gate before
continuing affected work.

Require independent Standards and Spec review from
[code-review](../../.agents/skills/code-review/SKILL.md) on the full PR diff,
even for small changes. Reuse the review from `implement` when it covers the
current candidate. Resolve blocking findings. Record the reviewed PR head,
findings, risk, blast radius and rollback using the
[work-on-ticket delivery criteria](../../.agents/skills/work-on-ticket/references/delivery.md).
Treat uncertain risk as high and use the highest risk across grouped tickets.

With standing merge authorisation, low- and medium-risk PRs may proceed after
experiential verification, required CI and branch protections. For high risk,
ask Matthew through Orca about the exact PR head. Include the risk, rollback,
checks and relevant preview. A new head requires current review and, if high
risk, fresh permission. Follow the repo validation and queue policy, including
shared coordination with the bug pipeline. Merge only into `develop`. Verify
the merge and reconcile Linear to In QA with the evidence and cleanup disposition.

## Activation

Use the brief schedule prompt `Reconcile the feature pipeline for this tick.`
Start with a read-only scan. Verify the bot can read `createdById` and Linear
state activity showing the actor and time of a Todo move. Orca’s issue list
does not expose the creator, so bind a connected Linear tool that can read it.
Confirm that the bot and other agent writers reserve the approval transition
for Matthew, since agents acting as him can share his Linear actor ID.

Orca’s Linear event triggers ignore owner actions, so keep the scheduled scan
for new tickets and Todo moves. If the host supports a precheck with connector
access, use a read-only check to skip model launches when there can be no
actionable change. Confirm it covers backfill, retained work and recovery before
enabling it. Keep results in Orca.

Before enabling writes or dispatch, record this pipeline’s scoped
`work-on-ticket` delegation and standing develop merge authorisation. Reconcile
the [current Linear intake contract](triage-labels.md) and other workers’
admission filters so a completed spec in Backlog remains held for Todo. Run the
pipeline alongside the Bug fix pipeline orchestrator under the existing
[shared delivery policy](validation-delivery.md).
