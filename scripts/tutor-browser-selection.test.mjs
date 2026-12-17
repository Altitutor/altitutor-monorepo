import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const root = resolve(import.meta.dirname, '..')
const app = resolve(root, 'apps/tutor-web')
const directory = resolve(app, 'src/features/ucat/live-teaching/server/__tests__')
const jest = resolve(root, 'node_modules/jest/bin/jest.js')

function discovered(config) {
  return JSON.parse(execFileSync(process.execPath, [jest, '--config', config, '--listTests', '--runInBand', '--json'], { cwd: app, encoding: 'utf8' }))
}

test('DEV-598: Chromium canvas tests run in the browser gate, not browserless units', () => {
  const browserTests = readdirSync(directory).filter((name) => name.endsWith('-browser.test.ts')).map((name) => resolve(directory, name))
  assert.ok(browserTests.length >= 4)
  const units = discovered('jest.config.js')
  const browser = discovered('jest.browser.config.js')
  for (const file of browserTests) {
    assert.ok(!units.includes(file), `${file} entered browserless units`)
    assert.ok(browser.includes(file), `${file} missing from browser gate`)
  }
})
