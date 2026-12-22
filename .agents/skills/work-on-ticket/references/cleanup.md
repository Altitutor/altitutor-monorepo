# Ticket cleanup

Reclaim disk and RAM for this run. After verified delivery to `develop`, stop
and remove the run’s resources, including its delivered checkout. At a review or
pause handoff, release everything that the next action can do without. Resume
interrupted cleanup before replacing resources.

## 1. Account for resources and evidence

Read the [workpad](delivery.md#linear-workpad), checkout ownership record and
runtime receipts. Match the exact checkout, host, session or lease, process
identities, Docker project, listeners, private routes and paths to this run.
Inspect the checkout and recorded artifact roots for disposable files the run
left behind. Establish ownership before removing anything discovered there.

Publish required screenshots, reports and diagnostics to Linear and read them
back. Preserve unique work, unresolved diagnostic evidence and ownership receipts.
On a pause, retain the checkout and lease and any [review preview](ui-review.md#4-keep-the-preview-available)
the reviewer still needs. **Ready:** each resource has a verified owner and a
disposition, or is flagged as unproven and left in place.

## 2. Stop and verify

Stop the resources marked for removal in step 1. Close owned browser sessions
and withdraw owned preview routes and tunnels. Stop dev/build servers, watchers,
test processes and simulators with their lifecycle tools. Use the [isolated runtime stop
procedure](../../../../docs/agents/worktree-development.md#start-the-isolated-runtime)
or [disposable database recovery](../../../../docs/agents/local-database-tests.md#explicit-runtime-and-recovery)
for the recorded stack. Those procedures scope cleanup to the run's containers,
networks and disposable volumes. Keep Docker Desktop, shared processes, shared
images and other stacks available for their users.

Check the recorded processes, port listeners, routes and Docker resources while
the checkout and ownership evidence still exist. Confirm a stopped process or
absent resource by its recorded identity. A successful stop command alone is
insufficient. For Tailscale Serve, match the live port/path and upstream to the
receipt before disabling just that mapping and reading back Serve status.
**Ready:** shutdown is verified per resource, or the exact retained resource and
last observation are available for the receipt.

## 3. Reclaim files and the checkout

Once consumers have stopped, remove exact, verified disposable paths inside
and outside the checkout. Include run-owned build output, dependency copies,
tool or test caches, logs, temp files and browser profiles. Use each tool's
scoped cleanup where available, including for any image built exclusively for
the run. Verify the paths and image IDs are absent. Preserve shared package
stores, global caches, other chats' files and receipts for unresolved cleanup.

To remove a delivered checkout, confirm the PR, base `develop`, delivered head
and merge SHA. For a squash merge, use the PR's verified head and merge record
as delivery proof and inspect any later checkout changes separately. Check
tracked, untracked and ignored files for unique work. Check for remaining
processes, open files and Docker bind mounts using the checkout. Reclaim only
a clean, delivered checkout with no remaining consumer. Run removal from a
surviving directory and preserve the branch and commits.

- **Orca.** Follow the installed Orca CLI skill's lifecycle and authorization
  rules. Use a surviving authorized session outside the target workspace. If
  handing off, name the owner for both removal and verification and give them
  the exact workspace ID and delivery and shutdown evidence. Preserve the
  workspace and record cleanup pending when no such owner is available.
- **Treehouse.** Read installed `status`, `return` and `destroy` help. Return
  only the matching path and lease with its identity condition. A returned
  slot still occupies disk. Dry-run exact-path destruction, then destroy only
  the verified disposable slot while it remains unclaimed and unchanged.
- **Git or host-managed.** Use non-forced exact-path Git worktree removal, or
  the host's archive lifecycle for its managed checkout.

Respect lifecycle guard refusals, including a tool that checks the default
branch `main` for work delivered to `develop`. **Ready:** the checkout path,
worktree registration and applicable pool state have been read back, or the
retention reason is known.

## 4. Record the cleanup receipt

Summarize verified shutdown and removals in the Linear workpad and chat. For
each kept or unverified resource, record the exact identity, last observed
state, reason, owner and shutdown trigger or next action. Mark unfinished
reclamation as cleanup pending. **Done:** every resource in the inventory has
an observed result or an actionable retention record.
