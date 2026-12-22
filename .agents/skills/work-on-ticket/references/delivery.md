# Linear progression and develop delivery

## Linear workpad

For manual tickets, maintain one short, editable **Workpad** section in the
issue description. At claim, record the owner, UTC claim time and next action.
Add the branch, checkout or PR once known. Update it when ownership, the
candidate under verification, or the next action changes materially. For paused
work, include the specific blocker or pending decision and the resume condition.
Keep the issue's scope and acceptance criteria in the issue body.

Use Linear status and history for transitions and link the canonical GitHub
records for the PR, checks, queue and merge. Use comments for material decisions,
changed verification results, blockers or a delivery summary when the workpad
and linked records do not capture the durable evidence. Record each item once.
Keep the required experiential evidence in Linear and link to it from the
workpad if it needs a separate comment or attachment.

Keep routine commands, process logs and resource inventory in the task's
runtime manifests or ownership record. If another session needs them to resume
or clean up safely, record the exact identifiers or a durable pointer in the
workpad. Preserve required approval and recovery evidence. At delivery, replace
the active claim with the outcome, evidence links and any remaining action.

## Link and reconcile status

Use the connected Linear tools under `docs/agents/issue-tracker.md`. A matching
branch name provides discoverability; it does not prove native automation.
Include every selected issue's canonical reference in commits and the PR using
the repository's existing Linear/GitHub convention. Verify each native issue/PR
link through the connectors; preserve existing associations. Follow repo-specific
diagnostic-only linkage rules when applicable rather than accidentally closing
an unresolved incident. For fully delivered ticket scope, put each closing intent
on its own standalone line in the source PR body, for example `Fixes DEV-123`.
Keep relation-only diagnostic references on separate lines. Check the release
link audit before claiming automatic completion; source PR links are not
inherited by a develop-to-main release.

Inspect available integration evidence and read each issue after lifecycle
events. Rely on native progression only for transitions it actually performed;
otherwise make the corresponding Linear update yourself and read it back:

| Observed event | Ticket state |
| --- | --- |
| Claimed and actively diagnosing/implementing; draft or failing/pending checks | In Progress |
| A specific human decision/test answer is needed | Retain actual stage; apply needs-input and clear readiness |
| User answered and work resumed | Clear resolved input blocker; In Progress only for resumed diagnosis/implementation |
| Final implementation and review complete, experiential gate disposition recorded, and current-head checks pass | In Review |
| All merge gates below satisfied; invocation's develop authorization recorded for this PR/head | Merging |
| Verified merged into develop | In QA |

Resolve actual state names from the team if they differ. Apply transitions
only to the work delivered by this PR. Leave tickets with unresolved acceptance
criteria open. Use `Done` after verified main inclusion.

## Review and shipping gate

Record merge risk and a short reason: **low** for a narrow reversible change;
**medium** for behavior across components/services; **high** for auth/RLS,
billing, migrations, data integrity or broad shared behavior. Cover the actual
blast radius and rollback, rather than deciding risk from line count alone.

Count the review already performed by `implement`. For medium/high risk, run
[`code-review`](../../code-review/SKILL.md) if the final diff lacks adequate review;
an installed `no-mistakes` skill may satisfy this check if it covers the same
risks. Discover/read it before use; if absent, use `code-review`. Supply the
fixed merge-base SHA and ticket spec so review can start without another question.
Resolve actionable findings and verify affected paths. Review new substantive
changes after an earlier pass; avoid repeating an unchanged review.

Use the authoritative CI gate and local validation profiles in
[`validation-delivery.md`](../../../../docs/agents/validation-delivery.md).
After the last implementation change, complete the focused local checks and
any required unique contracts, then commit checked changes, push, and
create/update the PR to `develop` with the problem/result, issue links and
concrete validation. A local infrastructure blocker is explicit evidence, not a
successful or silently omitted gate. Required CI must still pass.
Attach every created PR to the Codex task when that tool is available. Wait for
all required GitHub checks on the exact source/integration identified by the
validation plan; a local receipt alone is not evidence that remote CI passed.
Keep the draft/issue In Progress while work
or checks remain, then mark ready and reconcile In Review.

## Merge the selected work

Invocation of this skill is Matthew's authorization for this workflow's
develop merge once decisions, acceptance criteria, review and checks are
complete. Add one line to the workpad with that authorization, PR/base/head
and merge risk. This authorization applies to the selected tickets. Respect any newer, ticket-specific
hold or outstanding human decision. An answered design question clears that
question only; verify the final implementation's acceptance before merging.

Refresh the PR and `develop`: require the expected repository, base `develop`,
reviewed source head, completed human checkpoints, the recorded experiential
verification disposition, successful required CI, required GitHub approvals,
and merge eligibility. Follow the queue admission
and recovery procedure in the validation policy. When the native queue is
enabled, enqueue the verified source head and require its merge-group checks;
the group integration SHA is distinct from the reviewed source SHA. Otherwise
use the documented single-owner fallback and a normal head-bound merge through
authorized GitHub tooling that supports the required checks. Resolve conflicts
or substantive changes
with corresponding checks/review. Use normal protected-branch permissions;
report the concrete missing review/check/permission if GitHub rejects delivery.

Read the merged PR and issue states back, then reconcile In QA. Link the merge
and exact checks and capture acceptance evidence and remaining QA in the
delivery update. Continue through cleanup before reporting delivery. Develop
delivery remains separate from main, deployment and production verification.

## Cleanup

For post-merge reclamation, review and pause handoffs, or interrupted cleanup,
follow [ticket cleanup](cleanup.md).
