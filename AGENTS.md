# AGENTS.md

Altitutor monorepo (pnpm + Turborepo).

## Apps

- Web: `apps/*-web` (Next.js) — admin, student, tutor, marketing, ucat
- Expo: `apps/*-app` (e.g. `student-app`) — Expo skills apply here only

## Architecture

- Feature-first under `features/[name]/` (`api/`, `components/`, `hooks/`, `types/`, …)
- Packages: `packages/shared`, `packages/ui`, `packages/ucat-marking`

## UI

- Dropdowns: use the shared `SearchableSelect` by default. When an existing dropdown better fits the interaction, use the app’s existing search pattern inside it.

## Supabase / RLS

- **ADMINSTAFF**: base-table access
- **TUTOR / STUDENT**: no base tables — **read** via `vtutor_*` / `vstudent_*` views; **write** via API routes only
- Wrap auth helpers as `(select auth.uid())`
- **Do not** mutate remote DBs (apply migrations, push functions, ad-hoc SQL writes) unless the user explicitly says so — migrations/functions ship via **CI/CD**
- After migration SQL: use the owned disposable database workflow in `docs/agents/local-database-tests.md`; `pnpm checkall`, `pnpm db:seed:ucat`, `pnpm db:types` and `pnpm db:committypes` each use a separate disposable stack and ports. Locks protect only that runtime, so independent stacks run concurrently. Normal Docker bindings are approved; unproven targets are rejected. Never run a bare reset against the normal shared stack.
- **Do not** edit migration files after they have been applied to any remote db. If you are unsure, check the github actions or the corresponding remote db.

## Quality

- Zero lint warnings; no `any`
- Validation and shipping: follow `docs/agents/validation-delivery.md` for focused local checks, authoritative CI integration gates, full local profiles and queue admission.
- **Sentry fixes**: before committing or opening a PR for a Sentry-tracked bug,
  follow §4 of `docs/agents/sentry-morning-maintenance.md`.
- **Sentry access**: before declaring credentials unavailable, follow §1.3 of
  `docs/agents/sentry-morning-maintenance.md`. The repo-local token fallback is
  `.agents/.env.production-maintenance` in the original checkout; parse it privately
  as dotenv data and keep credentials out of output.

## Tracking

- Verified tracker: Altitutor workspace `928fdb63-c8a2-4540-8ab0-a3d0293d03bb`, Dev (`DEV`) team `a477ee8f-c947-4a6d-a1d8-3575d9185a32`. Verify both through the connector before writes.
- Issues/specs and durable progress live in the Altitutor Linear workspace. See `docs/agents/issue-tracker.md`.
- Stress-test plans with `/grill-with-docs`

## Development portal testing

- Default to Orca for new local agent worktrees. See [worktree development](docs/agents/worktree-development.md) for checkout selection and how to run `pnpm dev:isolated`.
- For deployed web smoke tests and local-only test-account credentials, see `docs/agents/development-web-smoke-testing.md`.

## Agent skills

### Issue tracker

Linear is canonical for scheduled and manually started Codex work. Link or create the relevant Dev (DEV) issue before implementation; publish durable progress, candidate SHA, verification evidence, and human-review links there. Icebox is excluded from agent work unless Matthew explicitly asks to move it out. Read the current issue and check claims before taking over work. See `docs/agents/issue-tracker.md`.

### Triage labels

For classification, queue eligibility, and human or evidence holds, follow the
current Linear contract linked in [triage-labels.md](docs/agents/triage-labels.md).

### Domain docs

Single-context: root `CONTEXT.md` + `docs/adr/`. See `docs/agents/domain.md`.

### Scheduled bug work

For unattended bug work, follow [scheduled-bug-work.md](docs/agents/scheduled-bug-work.md)
for diagnostics, delivery, merge approval, and blocker audits. The current
Linear contract above takes precedence for pickup, holds, and resumption.
Manual ticket delivery follows the invoked `work-on-ticket` skill. Preserve human
ownership, Icebox, private preview access and owned-database safety in both workflows.
