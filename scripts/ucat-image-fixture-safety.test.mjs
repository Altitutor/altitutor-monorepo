import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import test from 'node:test'

const root = resolve(import.meta.dirname, '..')
const app = resolve(root, 'apps/tutor-web')

test('DEV-598: image authoring fixture rejects an unowned local API before requests', async () => {
  let requests = 0
  const server = createServer((_request, response) => {
    requests++
    response.writeHead(500).end()
  })
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
  try {
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    const env = { ...process.env, IMAGE_AUTHORING_DB_INTEGRATION: '1', NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${address.port}`, NEXT_PUBLIC_SUPABASE_ANON_KEY: 'stand-in', SUPABASE_SERVICE_ROLE_KEY: 'stand-in' }
    delete env.ALTITUTOR_TEST_DB_MANIFEST
    delete env.ALTITUTOR_WORKTREE_DEV_MANIFEST
    const child = spawn(process.execPath, [resolve(root, 'node_modules/jest/bin/jest.js'), '--config', 'jest.config.js', '--runInBand', '--runTestsByPath', 'src/app/api/ucat/skill-trainer-items/__tests__/authoring-boundary-db.integration.test.ts'], { cwd: app, env })
    let output = ''
    child.stdout.on('data', (chunk) => { output += chunk })
    child.stderr.on('data', (chunk) => { output += chunk })
    const code = await new Promise((resolveExit, reject) => { child.on('error', reject); child.on('close', resolveExit) })
    assert.notEqual(code, 0)
    assert.equal(requests, 0)
    assert.match(output, /Database work requires a disposable ALTITUTOR_TEST_DB_MANIFEST/)
  } finally {
    await new Promise((resolveClose, reject) => server.close((error) => error ? reject(error) : resolveClose()))
  }
})
