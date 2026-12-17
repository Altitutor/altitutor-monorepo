import { defineConfig, devices } from '@playwright/test'

const baseURL = process.env.UCAT_E2E_BASE_URL ?? 'http://localhost:3014'
const port = new URL(baseURL).port || '3014'
const phase = process.env.E2E_SIGNUP_PHASE

export default defineConfig({
  testDir: '.',
  testMatch: 'live-signup-boundary.spec.ts',
  workers: 1,
  retries: 0,
  reporter: 'list',
  timeout: 180_000,
  use: { baseURL, ...(phase === 'login' ? {} : { storageState: process.env.E2E_SIGNUP_STATE }), trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [{ name: 'desktop-chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    cwd: '..',
    command: `pnpm exec next start -p ${port} -H 127.0.0.1`,
    url: baseURL,
    reuseExistingServer: false,
    timeout: 120_000,
  },
})
