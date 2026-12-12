# Secrets Management

Environment-specific secrets and scripts to sync them to GitHub Actions, Vercel, Supabase, and EAS (Expo).

The `.env.*` files in this directory are gitignored and must never be committed. Keep production secrets in a password manager as well, use separate credentials for development and production, and rotate them regularly.

## Directory Structure

```
secrets/
├── .gitignore
├── README.md
├── .env.shared.example
├── .env.development.example
├── .env.production.example
├── .env.shared                  # gitignored
├── .env.development             # gitignored
├── .env.production              # gitignored
└── scripts/
    ├── common.sh
    ├── configure-smtp.sh
    ├── generate-apple-client-secret.mjs
    ├── deploy-all.sh
    ├── deploy-github.sh
    ├── deploy-vercel.sh
    ├── deploy-eas.sh
    └── deploy-supabase.sh
```

## Quick Start

### 1. Create secret files

```bash
cd secrets
cp .env.shared.example .env.shared
cp .env.development.example .env.development
cp .env.production.example .env.production
```

Fill in the values in each file.

### 2. Install prerequisites

```bash
brew install gh jq
brew install supabase/tap/supabase
npm install -g vercel eas-cli

gh auth login
vercel login
supabase login
eas login
```

### 3. Configure scripts

In `scripts/deploy-github.sh`, confirm:

```bash
GITHUB_REPO="Altitutor/altitutor-monorepo"
```

In `scripts/deploy-vercel.sh`, set `VERCEL_TEAM_ID` if you deploy under a Vercel team (leave empty for a personal account). Run `vercel teams list` to find the ID.

### 4. Deploy

```bash
cd secrets/scripts
./deploy-all.sh
```

Or individually:

```bash
./deploy-github.sh
./deploy-vercel.sh
./deploy-eas.sh
./deploy-supabase.sh
```

For a narrowly scoped UCAT and interview cron-secret deployment, without touching any other
Vercel variables:

```bash
./deploy-vercel.sh --only CRON_SECRET --environment development
./deploy-vercel.sh --only DAILY_API_KEY --environment development
```

The environment selector accepts `development` (Vercel Preview), `production`, or
`all` (the backwards-compatible default). Only selected environment files are
required or changed. Put `DAILY_API_KEY` in the matching gitignored
`secrets/.env.development` / `.env.production` file; app `.env.local` files are
not deployment inputs. Redeploy the affected apps after updating secrets.

### Print bridge (Mac Mini)

Office print uses the same pull-connector pattern as iMessage. Generate/sync the Mac `.env` from this folder:

```bash
./secrets/scripts/setup-print-bridge-env.sh --env production
./secrets/scripts/deploy-supabase.sh
```

That writes `CONNECTOR_SECRET` into `.env.production` if missing (reusing `IMESSAGE_WEBHOOK_SECRET` when present) and creates `../print-bridge/.env`.

## Environment Files

### `.env.shared`

Secrets used across environments. Keep this small.

Examples:

- Shared third-party credentials
- `VERCEL_TOKEN` (optional; can also be set in the shell)
- `EXPO_TOKEN` (optional; can also use `eas login`)
- `SUPABASE_ACCESS_TOKEN`
- `RESEND_API_KEY` (Supabase Auth SMTP and feedback email routes)

### `.env.development` / `.env.production`

Environment-specific values such as:

- `SUPABASE_PROJECT_REF`
- `SUPABASE_SERVICE_ROLE_KEY`
- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- Stripe keys (test in development, live in production)
- `OPENROUTER_API_KEY` (tutor-web UCAT AI generation)
- `SENTRY_ORG` and `SENTRY_AUTH_TOKEN` (shared Sentry build credentials)
- `{APP}_SENTRY_DSN` and `{APP}_SENTRY_PROJECT` for each independently
  deployed web app, such as `UCAT_WEB_SENTRY_DSN`, plus `UCAT_APP_SENTRY_DSN`
  / `UCAT_APP_SENTRY_PROJECT` for the UCAT native app
- `SUPABASE_SENTRY_DSN` for the dedicated Deno project used by Supabase Edge
  Functions (the same project DSN can be used in both environment files)
- UCAT social provider credentials (`SUPABASE_AUTH_EXTERNAL_GOOGLE_*` and
  `SUPABASE_AUTH_EXTERNAL_APPLE_*`) plus `AUTH_GOOGLE_ENABLED` and
  `AUTH_APPLE_ENABLED`
- UCAT email configuration: `UCAT_EMAIL_DISPATCH_SECRET_KEY`,
  `UCAT_LIFECYCLE_CRON_SECRET_KEY`, `UCAT_LIFECYCLE_EMAILS_ENABLED`,
  `UCAT_RESEND_CONTACT_SYNC_ENABLED`, `RESEND_WEBHOOK_SECRET`,
  `RESEND_TOPIC_*`, and `UCAT_WEB_URL`

## Where Secrets Go

### GitHub Actions

- Repository secrets from `.env.shared`
- Environment `development` from `.env.development` (excluding `NEXT_PUBLIC_*`)
- Environment `production` from `.env.production` (excluding `NEXT_PUBLIC_*`)

Typical values include `SUPABASE_PROJECT_ID`, `SUPABASE_DB_PASSWORD`, and `SUPABASE_ACCESS_TOKEN` when it differs by environment. Branch mapping: `develop` → development, `main` → production.

Vercel-only runtime secrets such as `OPENROUTER_API_KEY` and `DAILY_API_KEY` are skipped here. Daily is also excluded from repository secrets if placed in `.env.shared`.

### Vercel

- Preview: `NEXT_PUBLIC_*` from `.env.development`
- Production: `NEXT_PUBLIC_*` from `.env.production`
- `NEXT_PUBLIC_POSTHOG_*` only to the public marketing, student, and UCAT apps
- `OPENROUTER_API_KEY` to `altitutor-tutor-web` only
- `DAILY_API_KEY` to `altitutor-admin-web`, `altitutor-tutor-web`, and `altitutor-student-web` for meetings and interviews
- `RESEND_API_KEY` to all web apps managed by the script
- Per-app Sentry values are mapped to framework-standard target names:
  `{APP}_SENTRY_DSN` → `NEXT_PUBLIC_SENTRY_DSN` and
  `{APP}_SENTRY_PROJECT` → `SENTRY_PROJECT`
- Sentry events are tagged automatically as `preview` or `production` through
  `NEXT_PUBLIC_SENTRY_ENVIRONMENT` and `SENTRY_ENVIRONMENT`; local Next.js
  development falls back to `development`
- Shared `SENTRY_ORG` and `SENTRY_AUTH_TOKEN` values are sent only to apps
  whose per-app Sentry configuration is non-empty
- `AUTH_GOOGLE_ENABLED` and `AUTH_APPLE_ENABLED` are sent only to
  `altitutor-ucat-web`; provider credentials stay in GitHub Actions and are
  applied to hosted Supabase Auth by CI
- `CRON_SECRET` is generated once when missing and sent only to
  `altitutor-ucat-web` and `altitutor-tutor-web` for authenticated Preview and Production cron routes
- `UCAT_LIFECYCLE_CRON_SECRET_KEY` is sent only to `altitutor-admin-web`,
  whose authenticated server routes proxy lifecycle previews and dry runs
- `UCAT_WEB_URL` is expanded into the public aliases consumed by admin,
  marketing, student, tutor, and UCAT web links. Development defaults to
  `https://ucat.development.altitutor.com`; production defaults to
  `https://ucat.altitutor.com`

Projects currently deployed by the script:

- `altitutor-admin-web` (`apps/admin-web`)
- `altitutor-marketing-web` (`apps/marketing-web`)
- `altitutor-student-web` (`apps/student-web`)
- `altitutor-tutor-web` (`apps/tutor-web`)
- `altitutor-ucat-web` (`apps/ucat-web`)

### EAS (`apps/student-app`, `apps/ucat-app`)

- Development + preview: `EXPO_PUBLIC_*` derived from `.env.development`
- Production: `EXPO_PUBLIC_*` derived from `.env.production`

`ucat-app` is skipped until `app.json` contains `expo.extra.eas.projectId`
(`cd apps/ucat-app && eas init`).

Variables:

- `EXPO_PUBLIC_SUPABASE_URL` (from `SUPABASE_PROJECT_REF`)
- `EXPO_PUBLIC_SUPABASE_ANON_KEY` (from `SUPABASE_PUBLISHABLE_KEY`)
- `EXPO_PUBLIC_STUDENT_WEB_URL` (from `NEXT_PUBLIC_STUDENT_URL` / `EXPO_PUBLIC_STUDENT_WEB_URL`, or defaults)
- `EXPO_PUBLIC_UCAT_WEB_URL` (from `NEXT_PUBLIC_UCAT_URL` / `EXPO_PUBLIC_UCAT_WEB_URL`, or defaults)
- `EXPO_PUBLIC_SENTRY_DSN` (from `UCAT_APP_SENTRY_DSN`, ucat-app only)
- `EXPO_PUBLIC_SENTRY_ENVIRONMENT` (`development`, `preview`, or `production`)
- `SENTRY_ORG`, `SENTRY_PROJECT`, and `SENTRY_AUTH_TOKEN` for native source-map upload (ucat-app only)

Mapping:

- `.env.development` to EAS `development` and `preview`
- `.env.production` to EAS `production`

Certificates, provisioning profiles, and App Store Connect API keys are managed in the EAS dashboard, not by this script.

### Supabase Edge Functions

From `.env.shared` plus the matching environment file. Deployed keys include:

- `TWILIO_*`
- `IMESSAGE_*`
- `CONNECTOR_SECRET` (shared Mac pull-connector for iMessage + office print; Edge Functions also accept `IMESSAGE_WEBHOOK_SECRET` as fallback)
- `PRINT_CONNECTOR_SECRET` (optional override; print-connector falls back to `CONNECTOR_SECRET`)
- `STRIPE_SECRET_KEY`
- `STRIPE_WEBHOOK_SECRET`
- `RESEND_API_KEY`
- `RESEND_WEBHOOK_SECRET`
- `RESEND_TOPIC_*`
- `UCAT_EMAIL_DISPATCH_SECRET_KEY`
- `UCAT_LIFECYCLE_CRON_SECRET_KEY`
- `UCAT_LIFECYCLE_EMAILS_ENABLED`
- `UCAT_RESEND_CONTACT_SYNC_ENABLED`
- `UCAT_WEB_URL`
- `UCAT_FOUNDER_SIGNATURE_URL` when configured
- `SUPABASE_SENTRY_DSN` → `SENTRY_DSN`
- `SENTRY_ENVIRONMENT`, derived automatically as `development` or `production`

Supabase already provides `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` to edge functions. Do not set `SUPABASE_DB_URL` for edge functions.

### Supabase Auth SMTP

Local:

- SMTP is disabled in `config.toml`
- Emails are captured by Inbucket at http://localhost:55324

Remote development and production:

1. Put `RESEND_API_KEY` in `.env.shared`
2. Deploy secrets with `deploy-supabase.sh`
3. CI/CD runs `supabase/scripts/deploy-config.sh`, which enables SMTP and pushes config

SMTP settings (via `config.toml`):

- Host: `smtp.resend.com`
- Port: `587`
- Username: `resend`
- Password: Resend API key
- Sender: `noreply@altitutor.com` / `Altitutor`

Auth email rate limits (deployed by `deploy-config.sh`):

- Development: 200/hour (with Resend SMTP)
- Production: 100/hour

Without custom SMTP, Supabase built-in email stays around 2/hour regardless of those limits.

### Supabase social sign-in

- OAuth client IDs and secrets live in the matching development or production
  GitHub Environment.
- `AUTH_GOOGLE_ENABLED` and `AUTH_APPLE_ENABLED` are GitHub Environment
  variables used by `supabase/scripts/deploy-config.sh`.
- The same flags are deployed to the matching UCAT Vercel target so buttons
  become visible only when the hosted provider is enabled.
- Provider credentials are never deployed to Vercel or Supabase Edge Function
  secrets.
- Generate and rotate the Apple client secret without printing it to the
  terminal:

  ```bash
  node secrets/scripts/generate-apple-client-secret.mjs \
    --private-key /secure/path/AuthKey_KEYID.p8 \
    --key-id KEYID \
    --team-id TEAMID \
    --client-id com.altitutor.ucat.web \
    --env development --env production
  ```

  The command updates the gitignored environment files and reports only the
  expiry date. Keep the `.p8` file in secure backup storage; Apple does not
  allow it to be downloaded again.

## Secret Filters

### GitHub (`deploy-github.sh`)

Excludes `NEXT_PUBLIC_*` (those go to Vercel).

### Vercel (`deploy-vercel.sh`)

Deploys `NEXT_PUBLIC_POSTHOG_*` only to the public marketing, student, and UCAT projects. UCAT URL aliases go to every web project; other `NEXT_PUBLIC_*` variables go to the existing application projects. `OPENROUTER_API_KEY` goes to tutor-web, `RESEND_API_KEY` goes to all application web projects, and `UCAT_LIFECYCLE_CRON_SECRET_KEY` goes only to admin-web.

### EAS (`deploy-eas.sh`)

Deploys derived `EXPO_PUBLIC_*` values only.

### Supabase (`deploy-supabase.sh`)

Deploys `TWILIO_*`, `IMESSAGE_*`, `CONNECTOR_SECRET`, `PRINT_CONNECTOR_SECRET`, Stripe secrets, Resend secrets/topic IDs, and UCAT email runtime configuration.

Edit the patterns in each script if naming conventions change.

## Verification

### GitHub Actions

```bash
gh secret list --repo Altitutor/altitutor-monorepo
gh secret list --repo Altitutor/altitutor-monorepo --env development
gh secret list --repo Altitutor/altitutor-monorepo --env production
```

### Vercel

```bash
vercel env ls --project altitutor-admin-web
vercel env ls --project altitutor-marketing-web
vercel env ls --project altitutor-student-web
vercel env ls --project altitutor-tutor-web
vercel env ls --project altitutor-ucat-web
```

### EAS

```bash
cd apps/student-app
eas env:list --environment development
eas env:list --environment preview
eas env:list --environment production
cd ../ucat-app
eas env:list --environment development
eas env:list --environment preview
eas env:list --environment production
```

### Supabase

```bash
supabase secrets list --project-ref <dev-project-ref>
supabase secrets list --project-ref <prod-project-ref>
```

## Troubleshooting

### Command not found

Install the missing CLI (`gh`, `vercel`, `eas`, `supabase`, or `jq`) as listed in Quick Start.

### Not authenticated

Run `gh auth login`, `vercel login`, `eas login`, or `supabase login`.

### Vercel project not found

Confirm project names in `deploy-vercel.sh`, set `VERCEL_TEAM_ID` if needed, and run `vercel projects ls`.

### Missing Vercel or EAS token

Use CLI login, or set `VERCEL_TOKEN` / `EXPO_TOKEN` in `.env.shared`.

### Secrets not updating

Redeploy the Vercel app or re-run the GitHub Actions workflow after changing secrets.

## Admin MCP reporting connection

Store `ADMIN_REPORTING_DATABASE_URL` in `.env.production` and, when testing development,
`.env.development`, using each project's dedicated `admin_reporting_reader` login.
This is separate from the administrator's `SUPABASE_DB_PASSWORD`.

```bash
# From the repository root; uploads this key only, to admin-web only.
bash secrets/scripts/deploy-vercel.sh --only ADMIN_REPORTING_DATABASE_URL
```

Production maps to Vercel Production; development maps to Vercel Preview. Empty values
are skipped. Redeploy admin-web afterward. The normal all-secrets deployment includes
this key too. Password provisioning and verification are described in
[Admin MCP setup](../docs/admin-mcp.md). Never commit the populated connection string.

## Microsoft admin email

Use the normal `./secrets/scripts/deploy-all.sh` workflow for future rotations.
Its existing Vercel and Supabase scripts include the matching environment's
Microsoft email settings. There is no separate mailbox deployment command.

Put these only in the matching gitignored `.env.development` / `.env.production`:

- `EMAIL_M365_TENANT_ID`: tenant ID from the tracked example.
- `EMAIL_M365_CLIENT_ID`: the environment-specific Application (client) ID.
- `EMAIL_M365_CLIENT_SECRET`: Microsoft's **Value**, never the Secret ID.
- Development: `EMAIL_DEVELOPMENT_ALLOWED_RECIPIENTS`, an explicit comma-separated
  list of individual `@altitutor.com` test recipients (initially `matt@altitutor.com`).

The tracked examples contain public IDs and blank secret placeholders. Never put
secret Values in the examples or `.env.shared`. Secret ID is not used at runtime.

```sh
./secrets/scripts/deploy-all.sh
# The normal individual platform entry points also include Microsoft settings:
./secrets/scripts/deploy-vercel.sh
./secrets/scripts/deploy-supabase.sh
```

Vercel receives the settings only for admin-web Preview/Production; Supabase
receives them only in the corresponding project. `EMAIL_ENVIRONMENT` is derived
and checked, development recipients are validated, and credentials are read
literally from the selected environment file. Shared credentials are never used
as a fallback or distributed to GitHub/EAS/other web apps. Missing configuration
is skipped only when all three dedicated credential fields are absent/blank;
a partial configuration fails rather than silently using another environment.

These scripts update runtime settings. Redeploy admin-web to load new Vercel
values; reviewed database migrations and Edge code still ship through CI/CD.
For the completed Microsoft provisioning and live QA steps, see
[the setup guide](../docs/agents/admin-mailbox-setup.md).
