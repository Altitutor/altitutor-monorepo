import { defineConfig, devices } from '@playwright/test'

const baseURL = 'http://localhost:3014'

export default defineConfig({
  testDir: '.',
  testMatch: 'live-interrupted-timing.spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  timeout: 180_000,
  use: { baseURL, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [{ name: 'desktop-chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    cwd: '..',
    command: 'pnpm exec next start -p 3014 -H 127.0.0.1',
    url: baseURL,
    reuseExistingServer: false,
    timeout: 120_000,
  },
})
