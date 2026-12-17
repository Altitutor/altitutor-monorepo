#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
app="${UCAT_SIGNUP_APP_ROOT:-$root}"
if env | cut -d= -f1 | grep -q '^PG'; then echo 'Inherited libpq settings are forbidden' >&2; exit 1; fi
umask 077
private_dir=$(mktemp -d "${TMPDIR:-/tmp}/ucat-signup-state.XXXXXXXX")
trap 'rm -rf "$private_dir"' EXIT
export E2E_SIGNUP_STATE="$private_dir/state.json"
verify() { python3 "$root/scripts/owned_database.py" verify-inner --repository "$root" >&2; }
check_state() { test -f "$E2E_SIGNUP_STATE" && test -r "$E2E_SIGNUP_STATE" || { echo 'Private signup state unavailable' >&2; return 1; }; }
sql() { verify; python3 "$root/scripts/ucat-signup-fixture.py" "$1"; verify; }
browser() {
  local label
  label=$(signup_label "$1")
  verify
  (cd "$app/apps/ucat-web" && E2E_OWNED_DATABASE=1 E2E_SIGNUP_PHASE="$1" pnpm exec playwright test --config e2e/signup-phases.config.ts --grep "$label")
  verify
}
verify
unset UCAT_DAILY_API_KEY
export NEXT_DIST_DIR=.next-e2e SENTRY_DISABLED=true NEXT_PUBLIC_SENTRY_DISABLED=true SENTRY_TEST_OPT_IN=false NEXT_PUBLIC_SENTRY_TEST_OPT_IN=false SENTRY_DSN='' NEXT_PUBLIC_SENTRY_DSN=''
(cd "$app" && pnpm exec turbo run build --filter=ucat-web^... && cd apps/ucat-web && pnpm exec next build --webpack)
verify
source "$root/scripts/ucat-signup-phases.sh"
run_signup_phases
