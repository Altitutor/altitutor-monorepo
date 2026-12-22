#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
source "$root/scripts/ucat-calculator-phases.sh"
app="${UCAT_CALCULATOR_APP_ROOT:?Set UCAT_CALCULATOR_APP_ROOT to the pinned app checkout}"
if env | cut -d= -f1 | grep -q '^PG'; then echo 'Inherited libpq settings are forbidden' >&2; exit 1; fi
verify() { python3 "$root/scripts/owned_database.py" verify-inner --repository "$root"; }
sql() { calculator_sql "$@"; }
browser() { verify; (cd "$app/apps/ucat-web" && E2E_OWNED_DATABASE=1 E2E_CALCULATOR_PHASE="$1" pnpm exec playwright test --config e2e/calculator-phases.config.ts); verify; }
verify
bash "$root/supabase/scripts/apply-ucat-test-seed.sh"
verify
export NEXT_DIST_DIR=.next-e2e SENTRY_DISABLED=true NEXT_PUBLIC_SENTRY_DISABLED=true SENTRY_TEST_OPT_IN=false NEXT_PUBLIC_SENTRY_TEST_OPT_IN=false SENTRY_DSN='' NEXT_PUBLIC_SENTRY_DSN=''
(cd "$app" && pnpm exec turbo run build --filter=ucat-web^... && cd apps/ucat-web && pnpm exec next build --webpack)
verify
for run in $(seq 1 10); do
  echo "Calculator journey $run"
  sql setup
  browser set-save
  before=$(sql snapshot-set)
  browser set-exercise
  after=$(sql snapshot-set)
  calculator_snapshots_match "$before" "$after" || { echo 'Set responses or deadline changed during calculator use' >&2; exit 1; }
  sql expire-set
  browser set-complete
  sql move-vr
  browser vr-set
  sql move-mock
  browser mock-start
  sql mock-first
  browser mock-save
  before=$(sql snapshot-mock)
  browser mock-exercise
  after=$(sql snapshot-mock)
  calculator_snapshots_match "$before" "$after" || { echo 'Mock responses or deadline changed during calculator use' >&2; exit 1; }
  sql mock-qr
  browser mock-save
  before=$(sql snapshot-mock)
  browser mock-exercise
  after=$(sql snapshot-mock)
  calculator_snapshots_match "$before" "$after" || { echo 'Mock QR responses or deadline changed during calculator use' >&2; exit 1; }
  sql mock-expire
  browser mock-complete
done
verify
