import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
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

test('DEV-598: signup fixture failures stop a captured block lookup', () => {
  const shell = 'source "$PHASES"; root=/fixture; verify() { return 0; }; python3() { return 9; }; block=$(signup_sql block); printf "accepted:%s" "$block"'
  const result = spawnSync('bash', ['-c', shell], { cwd: root, env: { ...process.env, PHASES: phases }, encoding: 'utf8' })
  assert.equal(result.status, 9)
  assert.equal(result.stdout, '')
  const preFailure = spawnSync('bash', ['-c', 'source "$PHASES"; root=/fixture; verify() { return 8; }; python3() { printf unexpected; }; block=$(signup_sql block); printf "accepted:%s" "$block"'], { cwd: root, env: { ...process.env, PHASES: phases }, encoding: 'utf8' })
  assert.equal(preFailure.status, 8)
  assert.equal(preFailure.stdout, '')
  const postFailure = spawnSync('bash', ['-c', 'source "$PHASES"; root=/fixture; count=0; verify() { count=$((count+1)); if [[ $count -eq 2 ]]; then return 7; fi; }; python3() { printf "a5980000-0000-4000-8000-000000000003"; }; block=$(signup_sql block); printf "accepted:%s" "$block"'], { cwd: root, env: { ...process.env, PHASES: phases }, encoding: 'utf8' })
  assert.equal(postFailure.status, 7)
  assert.equal(postFailure.stdout, '')
  const success = spawnSync('bash', ['-c', 'source "$PHASES"; root=/fixture; verify() { return 0; }; python3() { printf "a5980000-0000-4000-8000-000000000003"; }; block=$(signup_sql block); printf "%s" "$block"'], { cwd: root, env: { ...process.env, PHASES: phases }, encoding: 'utf8' })
  assert.equal(success.status, 0)
  assert.equal(success.stdout, 'a5980000-0000-4000-8000-000000000003')
})

test('DEV-598: signup browser uses the same tree as the owned source', () => {
  const dir = mkdtempSync(join(tmpdir(), 'signup-source-test-'))
  try {
    const source = join(dir, 'source')
    const other = join(dir, 'other')
    const alias = join(dir, 'source-alias')
    mkdirSync(source)
    mkdirSync(other)
    symlinkSync(source, alias)
    const invoke = (app) => spawnSync('bash', ['-c', 'source "$PHASES"; signup_require_source_root "$SOURCE" "$APP"'], { env: { ...process.env, PHASES: phases, SOURCE: source, APP: app }, encoding: 'utf8' })
    assert.equal(invoke(source).status, 0)
    assert.equal(invoke(alias).status, 0)
    assert.notEqual(invoke(other).status, 0)
    assert.notEqual(invoke(join(dir, 'missing')).status, 0)
    const launcher = spawnSync('bash', [resolve(root, 'scripts/run-ucat-signup-phases.sh')], { cwd: root, env: { ...process.env, UCAT_SIGNUP_APP_ROOT: other }, encoding: 'utf8' })
    assert.notEqual(launcher.status, 0)
    assert.match(launcher.stderr, /Signup browser tree must match the owned source tree/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
