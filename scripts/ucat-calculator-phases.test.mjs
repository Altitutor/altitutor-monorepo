import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import test from 'node:test'

const phases = resolve(import.meta.dirname, 'ucat-calculator-phases.sh')

function run(script, extra = {}) {
  return spawnSync('bash', ['-c', `set -e; source "$PHASES"; ${script}`], { env: { ...process.env, PHASES: phases, ...extra }, encoding: 'utf8' })
}

test('DEV-598 calculator snapshots propagate fixture and ownership failures', () => {
  const fixtureFailure = run('root=/fixture; verify() { return 0; }; python3() { return 9; }; snapshot=$(calculator_sql snapshot-set); printf "accepted:%s" "$snapshot"')
  assert.equal(fixtureFailure.status, 9)
  assert.equal(fixtureFailure.stdout, '')
  const ownershipFailure = run('root=/fixture; verify() { return 8; }; python3() { printf unexpected; }; snapshot=$(calculator_sql snapshot-set); printf "accepted:%s" "$snapshot"')
  assert.equal(ownershipFailure.status, 8)
  assert.equal(ownershipFailure.stdout, '')
  const postOwnershipFailure = run('root=/fixture; count=0; verify() { count=$((count+1)); if [[ $count -eq 2 ]]; then return 7; fi; }; python3() { printf snapshot; }; snapshot=$(calculator_sql snapshot-set); printf "accepted:%s" "$snapshot"')
  assert.equal(postOwnershipFailure.status, 7)
  assert.equal(postOwnershipFailure.stdout, '')
  const successful = run('root=/fixture; verify() { return 0; }; python3() { printf "{\\\"responses\\\":{},\\\"deadline\\\":\\\"2026-12-15T00:00:00Z\\\"}"; }; snapshot=$(calculator_sql snapshot-set); printf "%s" "$snapshot"')
  assert.equal(successful.status, 0)
  assert.equal(successful.stdout, '{"responses":{},"deadline":"2026-12-15T00:00:00Z"}')
})

test('DEV-598 calculator persistence requires two nonempty identical snapshots', () => {
  const script = 'calculator_snapshots_match "$BEFORE" "$AFTER"'
  const value = '{"responses":{},"deadline":"2026-12-15T00:00:00Z"}'
  assert.equal(run(script, { BEFORE: value, AFTER: value }).status, 0)
  assert.notEqual(run(script, { BEFORE: '', AFTER: '' }).status, 0)
  assert.notEqual(run(script, { BEFORE: value, AFTER: '' }).status, 0)
  assert.notEqual(run(script, { BEFORE: value, AFTER: '{"responses":{"q":"A"}}' }).status, 0)
})
