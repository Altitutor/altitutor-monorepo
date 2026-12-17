import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

const root = resolve(import.meta.dirname, '..')
const phases = resolve(root, 'scripts/ucat-signup-phases.sh')

test('DEV-598: owned signup phase labels select only the intended journey', () => {
  const script = 'source "$PHASES"; signup_label "$PHASE"'
  const labels = { login: 'existing student', incomplete: 'incomplete signup', returning: 'returning signup', removed: 'removed student' }
  for (const [phase, label] of Object.entries(labels)) {
    const result = spawnSync('bash', ['-c', script], { env: { ...process.env, PHASES: phases, PHASE: phase }, encoding: 'utf8' })
    assert.equal(result.status, 0)
    assert.equal(result.stdout.trim(), label)
  }
  assert.notEqual(spawnSync('bash', ['-c', script], { env: { ...process.env, PHASES: phases, PHASE: 'unknown' } }).status, 0)
})

test('DEV-598: owned signup phases stop after every failed boundary', () => {
  const dir = mkdtempSync(join(tmpdir(), 'signup-phase-test-'))
  try {
    const trace = join(dir, 'trace')
    const shell = `source "$PHASES"
record() { echo "$1" >> "$TRACE"; [[ "$FAIL" != "$1" ]]; }
verify() { record verify; }
sql() { record "sql:$1" || return; [[ "$1" != block ]] || echo fixture-block; }
browser() { record "browser:$1"; }
check_state() { record check-state; }
run_signup_phases`
    const invoke = (fail) => {
      rmSync(trace, { force: true })
      const result = spawnSync('bash', ['-c', shell], { cwd: root, env: { ...process.env, PHASES: phases, TRACE: trace, FAIL: fail }, encoding: 'utf8' })
      return { result, events: readFileSync(trace, 'utf8').trim().split('\n') }
    }
    const expected = ['verify', 'sql:setup', 'sql:block', 'browser:login', 'check-state', 'sql:incomplete', 'browser:incomplete', 'check-state', 'sql:incomplete-again', 'browser:returning', 'check-state', 'sql:remove', 'browser:removed', 'verify']
    assert.equal(invoke('').result.status, 0)
    for (const event of new Set(expected)) {
      const { result, events } = invoke(event)
      assert.notEqual(result.status, 0, event)
      assert.deepEqual(events, expected.slice(0, expected.indexOf(event) + 1), event)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
