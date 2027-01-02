import { execFileSync } from 'node:child_process';
import { defineConfig } from '@playwright/test';

const mode = process.env.STUDENT_E2E_RESOURCE_DIAGNOSTICS;
const port = Number(process.env.STUDENT_E2E_RESOURCE_DIAGNOSTIC_PORT ?? '3091');
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!process.env.ALTITUTOR_WORKTREE_DEV_MANIFEST || !supabaseUrl || !serviceKey ||
    !['localhost', '127.0.0.1'].includes(new URL(supabaseUrl).hostname)) {
  throw new Error('Run the diagnostic browser control through pnpm dev:isolated exec');
}
if ((mode !== 'true' && mode !== 'false') || !Number.isInteger(port) || port < 1024 || port > 65535 || port === 65530) {
  throw new Error('Set STUDENT_E2E_RESOURCE_DIAGNOSTICS to true or false and use a free local app port');
}

const baseURL = `http://localhost:${port}`;
const variant = mode === 'true' ? 'on' : 'off';
const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const outputDir = `./test-results/resource-file-diagnostic-${variant}`;
process.env.STUDENT_E2E_SUPABASE_URL = supabaseUrl;
process.env.STUDENT_E2E_SERVICE_ROLE_KEY = serviceKey;
process.env.STUDENT_E2E_DIAGNOSTIC_HEAD = head;

export default defineConfig({
  testDir: './e2e',
  testMatch: 'resource-file-diagnostic.spec.ts',
  outputDir,
  reporter: [['list'], ['json', { outputFile: `${outputDir}/report.json` }]],
  use: { baseURL, browserName: 'chromium' },
  webServer: {
    command: `pnpm exec next build --webpack && pnpm exec next start --hostname 127.0.0.1 --port ${port}`,
    url: `${baseURL}/login`,
    reuseExistingServer: false,
    timeout: 300_000,
    env: {
      NODE_ENV: 'production',
      NEXT_DIST_DIR: `.next-resource-file-diagnostic-${variant}`,
      NEXT_PUBLIC_AUTH_COOKIE_NAME: `student-file-diagnostic-${port}`,
      NEXT_PUBLIC_APP_ORIGIN: baseURL,
      NEXT_PUBLIC_SITE_URL: baseURL,
      NEXT_PUBLIC_APP_URL: baseURL,
      NEXT_PUBLIC_STUDENT_RESOURCE_FILE_DIAGNOSTICS: mode,
      NEXT_PUBLIC_SENTRY_DSN: 'http://synthetickey@127.0.0.1:65530/999',
      NEXT_PUBLIC_SENTRY_DISABLED: 'false',
      NEXT_PUBLIC_SENTRY_TEST_OPT_IN: 'true',
      NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: 'pk_test_fake',
      SENTRY_AUTH_TOKEN: '',
      SENTRY_DISABLED: 'true',
      SENTRY_DSN: '',
      SENTRY_RELEASE: head,
    },
  },
});
