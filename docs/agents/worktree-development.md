# Isolated worktree development

## Choose a checkout

Resume the task in its recorded checkout, including an existing Treehouse lease.
Keep host-managed checkouts under their host's lifecycle.

For a new local agent worktree, use Orca by default. Load the installed Orca CLI
skill, fetch `origin/develop`, and create a worktree for the task. For independent
ticket work, run from the repo's Orca context:

```sh
orca worktree create --name dev-123-short-topic --no-parent \
  --base-branch origin/develop --branch codex/dev-123-short-topic --json
```

Use the CLI executable selected by the skill. If Orca needs an explicit repo,
select the verified repository with `--repo`. Record the returned worktree ID
and path, and verify the checkout branch and starting SHA against the fetched
base before editing. Use an ordinary Git worktree when Orca is unavailable.
Use Treehouse when a job is explicitly configured to require its pool.

## Start the isolated runtime

Run from the checkout whose code you want to serve. The command works in Orca,
Treehouse, and ordinary Git checkouts.

```sh
pnpm dev:isolated --apps admin-web,ucat-web
```

The default app is `ucat-web`. `--apps all` selects all five web apps.
`--apps student-app`, `--apps ucat-app` or `--apps tutor-app` also starts the matching web backend.
Docker must be running. The command installs locked dependencies when absent,
builds workspace packages, renders local email templates, and prepares a fresh
snapshot of this checkout's Supabase migrations and configured seeds. It starts
that stack and applies the additional UCAT fixtures before launching the apps.
Local fixture accounts are defined in `supabase/seed/test/01z_auth_users.sql`.

Each session gets a random project identity, separate Docker resources, API/DB/
service ports and an unused port for each selected app. App processes receive
only this stack's connection settings. Copied `.env` settings are blanked before
local URLs and keys are injected; deployment credentials are not copied. Links
between selected apps use their allocated origins. Browser auth cookies are
named per session and app, so simultaneous worktrees on localhost keep separate
sign-ins. Features requiring external providers need a separate explicit setup. Local API and app
URLs are printed after all selected apps are listening. Only one development
session may run in a given checkout; other checkouts and database test stacks
run concurrently.

Keep this command in a terminal or the harness's tracked background-process
facility while editing. Do not rely on an untracked daemon surviving an agent
turn. From another terminal in the same worktree:

```sh
pnpm dev:isolated status
pnpm dev:isolated exec -- node -e 'console.log(process.env.NEXT_PUBLIC_SUPABASE_URL)'
pnpm dev:isolated stop
```

`status` returns JSON with readiness, app/API URLs and local log paths, without
credentials. `exec -- <command>` passes the same verified local database settings
to a foreground command. Treat its environment as secret. Database mutations
inside it must target that owned local database explicitly; the normal
`pnpm checkall` and `pnpm db:*` commands provision their own independent test
stacks. For application tests, use the URLs returned by `status`; fixed-port
test runners do not automatically discover this session.

Ctrl+C, SIGTERM, `stop`, and app failures stop the selected app process groups
and join active `exec` consumers before deleting only this stack with
`--no-backup`. Execution leases are shared within one runtime; they do not
serialize independent worktrees. Session data is disposable.
Startup failures retain logs. Killing the supervisor with SIGKILL retains the
ownership manifest; `status` reports `interrupted`, and `stop` recovers only when
recorded process identities and container receipts still match. Unproven or
replaced resources are retained for inspection instead of guessing ownership.
Existing shared stacks and remote databases are never selected for cleanup.

Migrations and seeds are a startup snapshot. After editing database source, stop
and start again to apply it. Normal application hot reload continues to work.
Expo runs in localhost mode for local simulator/emulator development; this does
not set up physical-device networking, Tailscale, or a portable review URL.

The startup command can also be invoked directly as `python3 scripts/worktree_dev.py`
if dependencies are not installed yet. For a Treehouse subshell, stop the
development command before exiting the subshell.
