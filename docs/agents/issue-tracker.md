# Issue tracker: Linear (Altitutor)

Linear is the canonical issue/spec and durable handoff surface for scheduled and
manually started Altitutor work. Matthew has pivoted the destination to his new
Altitutor workspace on Basic, accessed through matt@altitutor.com.

## Verified migration and continuity

The verified destination is Altitutor workspace `928fdb63-c8a2-4540-8ab0-a3d0293d03bb`,
https://linear.app/altitutor, Dev (`DEV`) team `a477ee8f-c947-4a6d-a1d8-3575d9185a32`.
Matthew reports Basic plan. Every Language (`EL`) is unrelated and must remain untouched.
Each writing session must verify the exact workspace and team through its connector.
Browser fallback is forbidden; do not obtain new credentials or expand access.

All170 agreed Obsidian issue files migrated as DEV-2 through DEV-171. Full descriptions,
original metadata/history, two attributed comments,33 essential source assets and native
21 parents/19 blocking sets/one duplicate redirect were verified. Exact raw sources,
tracker artifacts and source-to-DEV JSON/CSV are hosted in the new workspace. Only after
fresh readbacks and hashes passed,170 issue files,23 tracker/helper artifacts and four
specific helper caches went to normal recoverable Trash, with exact paths and hashes.
Unrelated vault content and the attachment library remain unchanged.

Migration audit and recovery receipts: [DEV-1](https://linear.app/altitutor/issue/DEV-1/verify-obsidian-source-migration-evidence-and-recoverable-cleanup).
Canonical source-path/SHA/UUID mapping: [verified170-source mapping](https://linear.app/altitutor/document/verified-170-source-obsidian-to-dev-migration-mapping-3ca727ab8dfc).

Historical maintenance continuity (original dates, cursor and gaps preserved; no new scan):
- [Part 1 of5](https://linear.app/altitutor/document/historical-production-maintenance-continuity-part-1-of-5-752158389531)
- [Part 2 of5](https://linear.app/altitutor/document/historical-production-maintenance-continuity-part-2-of-5-5c2d0e4a14cb)
- [Part 3 of5](https://linear.app/altitutor/document/historical-production-maintenance-continuity-part-3-of-5-cb1ea6c0666a)
- [Part 4 of5](https://linear.app/altitutor/document/historical-production-maintenance-continuity-part-4-of-5-df5743d38251)
- [Part 5 of5](https://linear.app/altitutor/document/historical-production-maintenance-continuity-part-5-of-5-279cd932edae)

Finding-specific run state belongs on the relevant DEV issue. Current maintenance
intake and worker policy lives in the [Agent queue and intake contract](https://linear.app/altitutor/document/agent-queue-and-intake-contract-e0cf64ad1d08);
read it for scheduled intake, queue selection, or handoff. Setup issues and historical
ledgers are receipts, not recurring progress logs or current ownership/eligibility.

The old workspace `292385f5-591a-410e-ab2b-ea1194175078`, altitutor-archive, is read-only
provenance. Its ALTI identifiers and team UUIDs are aliases, never current destination IDs.
Additional448 archive-only Software Dev issues are out of scope pending Matthew's separate
answer. The two source files bearing legacy ALTI-571 remain distinct; resolve by path/SHA.
Do not recreate an Obsidian, local Markdown or chat-only backlog.

## Identity and access

- Destination engineering team: Dev (`DEV`), ID `a477ee8f-c947-4a6d-a1d8-3575d9185a32`, in workspace `928fdb63-c8a2-4540-8ab0-a3d0293d03bb`. Previous Software Dev/ALTI team `501655a9-43a4-4d76-ae2d-ec47a395386a` is read-only archive identity.
- Archive Marketing (`MKT`) and the new Every Language team are outside this migration and must remain untouched.
- Fetch the full issue, comments, relations and attachments before changing it.
- Search by current Linear ID, source URL, original note path/alias, stable maintenance
  key, affected behavior and cause before creating anything. Original Obsidian IDs
  were allocated independently; some now refer to different Linear issues and
  Obsidian ALTI-571 identified two unrelated notes. Never resolve a legacy ID by
  number alone. Consult the migration mapping.
- Use the connected Linear tools. Verify a harmless read at session start and read
  every write back. A missing connector or write permission is a concrete blocker:
  preserve a temporary handoff outside a tracker, report it, and do not silently
  start a second tracker or obtain new credentials.

## All manually started and scheduled agent work

Resolve or create the canonical issue before implementation. Explicit requests
can authorize new work; routine scope clarification belongs in that same issue.
Record the user's requested outcome and scope. Check active claims, reread
immediately before edits and preserve human changes, other agents' work and
prior evidence.

For manual `work-on-ticket` runs, follow the skill's
[Linear workpad](../../.agents/skills/work-on-ticket/references/delivery.md#linear-workpad)
for claims, progress and delivery notes. Scheduled runs and other workflows
retain their own reporting requirements.

For work outside manual `work-on-ticket`, record decisions and a claim containing
owner, UTC timestamp, branch/worktree, candidate SHA and next action. Publish
material progress as dated Linear comments and keep the description's current
disposition accurate. Before finishing or pausing, persist the completed work,
exact commands/results and limits, candidate commit/PR, remaining step and owner,
and resume condition. Attach useful sanitized screenshots and evidence. Local
paths or collapsed chat history alone are insufficient for a portable handoff.

A human review request needs the concrete question, expected behavior, evidence,
a pinned commit/version and a usable review/preview link. Record preview URL,
affected app, exact SHA/version and access/expiry limits. A localhost URL is not a
portable iPad preview. Do not claim an agent-owned process survives the task.
Phase two will provide previews independent of agent lifetime; until then, report
that limitation and retain a reviewable commit/PR/version in Linear.

## States and eligibility

Dev lifecycle states are Triage, Icebox (Backlog category), Backlog, Todo,
In Progress, In Review, Merging, In QA, Done, Canceled and Duplicate. Awaiting Input
is retired from use; its native workflow entry requires separate settings cleanup
when the connector cannot delete it. Readiness labels identify human/evidence
blockers while preserving the actual stage. Intake preserves existing status;
new assessed work starts in Backlog. Triage means assessment is unfinished.
Icebox is verified as `f605c1b0-62ce-4129-afc2-768a6613e8f4`. Native Triage now exists;
triage labels still describe their documented roles. Historical Ready for Release
references do not authorize merging or deployment. For classification and handoff, follow
`triage-labels.md` and its current contract, including label/status transitions and
protected ownership, manual-pause, review, QA and release exceptions. The current
contract supersedes older Awaiting Input or evidence-wait-to-Triage instructions
in historical maintenance/Symphony material.

**Icebox is excluded by default from both manual agents and scheduled queues.**
Agents must not autonomously investigate as active work, implement, or promote
an Icebox issue. Matthew may explicitly request moving it out; apply that request
and record the authorization. Merely mentioning an Icebox issue or finding code
that resembles it is not promotion authorization. Preserve restrictive Icebox
when legacy sources conflict until an explicit user request resolves it.

Do not resurrect completed, canceled or duplicate work during intake. Reconcile
new fixed-release regressions explicitly. Partial implementation, a nearby green
test, or a mitigation does not prove the whole request complete. Keep ambiguous
completion open with specific evidence and the next discriminating check.

The verified branch rules map develop merges to In QA and main merges to Done.
Merging is the explicit owner-approved handoff for the exact PR/head, not inferred
approval from an answer or Todo. Resolve current workflow states through the
connector rather than relying on historical Ready for Release references.

Record implementation, develop merge, main inclusion, deployment, client uptake
and production effectiveness separately. Done does not imply a production release.
PR review and delivery verification remain visible even when code is merged.
Do not infer release from a branch name, local dirty files or a passing build.

## Skill operations

"Publish to the issue tracker" means create/update the canonical Linear issue;
"fetch the ticket" means read that issue and its discussion/evidence. Specs live
in the issue or an attached Linear document. Keep comments and original references.

For wayfinding, use one map issue (`wayfinder:map`) and child issues. Use native
parent and blocking relationships, adding textual cause/context when necessary.
The frontier contains eligible open children with no open blocker and no active
claim, always excluding Icebox unless explicitly promoted by Matthew. Resolve
children with the answer and evidence and update the map's decisions.

## Adoption

These instructions govern sessions that read/reload them. They do not retroactively
change already-running agents' context. Ask active Altitutor tasks to reread
AGENTS.md and this document and adopt their mapped Linear issue at the next safe
checkpoint. Retire stale Obsidian-writing prompts before resuming old jobs.
This migration installs no controller, runner, merge automation or deployment.
