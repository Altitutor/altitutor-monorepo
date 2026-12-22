# Isolated checkout, runtime and human preview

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
sessions/profiles, and artifact directories with the existing runtime manifests
or checkout ownership record. Put recovery details in the workpad only when
needed to resume or clean up safely. Keep credentials out of Linear. Group
ad-hoc artifacts in one task-owned directory and record test-generated
directories separately.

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

## Prepare each human checkpoint

1. Pin the preview's code version (commit SHA, plus any uncommitted prototype
   identity) and the exact question. For visual choices, present the alternatives
   through Lavish or the prototype route before asking for a preference.
2. Populate the minimum fixture state for the ticket in **this owned local DB**.
   Follow the environment guide's verified execution path; inspect the target
   before writes. Set up the required account, role and records. Keep secrets out
   of logs, URLs, screenshots and Linear. Give credentials privately in chat only
   when the user actually needs them; prefer opening an authenticated page.
3. Use the [interactive tool guidance](experiential-verification.md#interactive-tools)
   to open the exact route and exercise the proposed test. Inspect the rendered
   result, console/network failures and role-specific behavior.
4. Provide a clickable deep link to the tested state. In Codex Cloud, use the
   supported private access path for the app's port and route. For a local
   runtime, state which host can reach localhost. Verify reviewer access or record
   the access blocker. Open the preview for the user when requested.
5. Give the prepared role and state, actions or choice, expected result, and exact
   answer needed. Publish sanitized evidence, candidate version, question and
   verified preview lifetime in Linear.

Apply these retention rules during [Cleanup](delivery.md#cleanup) before a
checkpoint handoff or final report. Keep a needed live preview available
through the harness's supported tracked process facility. Verify the supervisor
again on resume and recreate the fixture/preview if it expired. A needs-input
hold retains the actual lifecycle stage, checkout, lease and review evidence
under docs/agents/triage-labels.md. After interruption, reconcile the recorded
resources and use the environment guide's owned recovery procedure.
