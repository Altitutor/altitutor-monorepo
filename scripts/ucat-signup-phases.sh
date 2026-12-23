#!/usr/bin/env bash
set -euo pipefail

signup_require_source_root() {
  [[ -d "$1" && -d "$2" && "$1" -ef "$2" ]] || { echo 'Signup browser tree must match the owned source tree' >&2; return 1; }
}

signup_sql() {
  verify || return
  python3 "$root/scripts/ucat-signup-fixture.py" "$1" || return
  verify
}

signup_label() {
  case "$1" in
    login) echo 'existing student' ;;
    incomplete) echo 'incomplete signup' ;;
    returning) echo 'returning signup' ;;
    removed) echo 'removed student' ;;
    *) return 1 ;;
  esac
}

run_signup_phases() {
  verify
  sql setup
  E2E_SIGNUP_BLOCK=$(sql block); export E2E_SIGNUP_BLOCK
  browser login
  check_state
  sql incomplete
  browser incomplete
  check_state
  sql incomplete-again
  browser returning
  check_state
  sql remove
  browser removed
  verify
}
