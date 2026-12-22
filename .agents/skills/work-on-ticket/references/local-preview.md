# Isolated checkout and runtime

## Acquire a checkout

Inspect the current repository and worktrees; preserve existing changes and
claims. On resume, reuse the recorded checkout and retain any existing lease.
On Codex Cloud, reuse the isolated checkout owned by this task and keep it
under the host lifecycle. If the cloud task lacks such a checkout, create a
dedicated Git worktree from current `origin/develop`.

For a new local checkout, follow the [Orca default and fallback
instructions](../../../../docs/agents/worktree-development.md#choose-a-checkout).
Record the worktree ID and checkout path for Orca. Use the following lease
procedure when the job is explicitly configured to use Treehouse.

When acquiring a Treehouse lease, read
`treehouse get --help` for the installed
version. Reuse the repository's existing durable pool. If access or isolation
requires another pool, choose a permitted durable location and keep its root
and reason with the checkout ownership record. Keep source checkouts outside OS
temporary directories. Resume an existing checkout in place and retain its lease. Use a durable noninteractive lease with this chat's identity:

```sh
treehouse get --lease --json --base develop -b codex/dev-123-short-topic --lease-holder "<chat-id>:DEV-123"
```

For a coherent group, include each ID in the branch, for example
`codex/dev-123-dev-124-short-topic`. Keep the pool root, checkout path, branch,
lease ID and holder in the ownership record. If the configured pool is
unavailable, use an ordinary Git worktree and record its lifecycle.

For every checkout, verify its top level, branch and base against freshly
fetched `origin/develop` before editing. On resume, verify the recorded
ownership and branch and check the current base without resetting task commits.
Run further tools with the verified checkout as their working directory. A
`cd` in one shell call applies only to that call.

Keep runtime/control/log paths, tracked process sessions, owned browser
sessions/profiles, private routes and artifact paths in the runtime manifests
or checkout ownership record. Group ad-hoc artifacts and caches in a task-owned
directory and record tool-generated paths elsewhere as they are created. Put
recovery details in the workpad when needed to resume or clean up safely.
Keep credentials out of Linear.

## Isolate the runtime

When a runtime is required, read `docs/agents/worktree-development.md` **in the
selected checkout**. Check that
`dev:isolated` exists in its `package.json` and follow that guide. If absent,
report the prerequisite (introduced by DEV-220 / PR #214); acquire the verified
implementation through an authorized dependency merge or explicit base choice
before starting the runtime. Use the owned backend workflow for both local and
Cloud execution.

Infer affected apps from the tickets/code; include linked portals needed for the
flow. Start the supervisor in a supported tracked terminal/background facility:

```sh
pnpm dev:isolated --apps admin-web,ucat-web
pnpm dev:isolated status
```

Use the selected apps' real names. The guide defines supported web/native
selections, bootstrapping, generated environment, migrations/seeds and cleanup;
consult it rather than copying `.env` files or constructing a second stack.
Check readiness, allocated app/API URLs and ownership. Test the actual page and
its local DB operation before claiming the environment is ready. When database
source changes, follow the guide's snapshot restart procedure.
