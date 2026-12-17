#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
app="${UCAT_TIMING_APP_ROOT:?Set UCAT_TIMING_APP_ROOT to the pinned app checkout}"
if env | cut -d= -f1 | grep -q '^PG'; then echo 'Inherited libpq settings are forbidden' >&2; exit 1; fi
verify() { python3 "$root/scripts/owned_database.py" verify-inner --repository "$root"; }
sql() { verify >&2; python3 "$root/scripts/ucat-interrupted-timing-fixture.py" "$1"; verify >&2; }
browser() { verify; (cd "$app/apps/ucat-web" && E2E_OWNED_DATABASE=1 E2E_TIMING_PHASE="$1" pnpm exec playwright test --config e2e/interrupted-timing-phases.config.ts); verify; }
verify
bash "$root/supabase/scripts/apply-ucat-test-seed.sh"
verify
export NEXT_DIST_DIR=.next-e2e SENTRY_DISABLED=true NEXT_PUBLIC_SENTRY_DISABLED=true SENTRY_TEST_OPT_IN=false NEXT_PUBLIC_SENTRY_TEST_OPT_IN=false SENTRY_DSN='' NEXT_PUBLIC_SENTRY_DSN=''
(cd "$app" && pnpm exec turbo run build --filter=ucat-web^... && cd apps/ucat-web && pnpm exec next build --webpack)
verify
for run in $(seq 1 10); do
  echo "Interrupted timing journey $run"
  sql setup
  E2E_TIMING_BLOCKS=$(sql blocks); export E2E_TIMING_BLOCKS
  browser set-save
  sql interrupt-set
  browser set-interrupted
  sql move-set
  browser set-start
  sql expire-set
  browser set-complete
  sql move-mock
  browser mock-start
  sql position-mock
  browser mock-save
  sql interrupt-mock
  browser mock-interrupted
  sql move-final-mock
  browser mock-start
  sql expire-mock
  browser mock-complete
  sql end
  browser review
  sql privacy
done
verify
