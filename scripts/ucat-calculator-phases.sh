#!/usr/bin/env bash

calculator_sql() {
  verify || return
  python3 "$root/scripts/ucat-calculator-fixture.py" "$1" || return
  verify
}

calculator_snapshots_match() {
  [[ -n "$1" && -n "$2" && "$1" == "$2" ]]
}
