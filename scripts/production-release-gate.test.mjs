import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { auditMigrationDirectory } from "./supabase-migration-privileges.mjs";
import { decideWebSystemTests } from "./web-system-test-paths.mjs";

const APPS = [
  "admin-web",
  "marketing-web",
  "student-web",
  "tutor-web",
  "ucat-web",
];

const workflowPath = new URL(
  "../.github/workflows/supabase-deploy.yml",
  import.meta.url,
);
const ciWorkflowPath = new URL("../.github/workflows/ci.yml", import.meta.url);
const webSuiteWorkflowPath = new URL("../.github/workflows/web-system-suite.yml", import.meta.url);
const typesCheckWorkflowPath = new URL(
  "../.github/workflows/supabase-types-check.yml",
  import.meta.url,
);
const turboConfigPath = new URL("../turbo.json", import.meta.url);
const checkallScriptPath = new URL("../scripts/checkall.sh", import.meta.url);
const supabaseConfigPath = new URL("../supabase/config.toml", import.meta.url);
const applyUcatSeedScriptPath = new URL(
  "../supabase/scripts/apply-ucat-test-seed.sh",
  import.meta.url,
);
const disableAutomaticSeedScriptPath = new URL(
  "../supabase/scripts/disable-automatic-seed.py",
  import.meta.url,
);
const ucatPlaywrightConfigPath = new URL(
  "../apps/ucat-web/playwright.config.ts",
  import.meta.url,
);
const ucatJestConfigPath = new URL(
  "../apps/ucat-web/jest.config.js",
  import.meta.url,
);
const uiTsconfigPath = new URL("../packages/ui/tsconfig.json", import.meta.url);
const emailDispatchSecretSyncPath = new URL(
  "../supabase/scripts/sync-ucat-email-dispatch-secret.sql",
  import.meta.url,
);
const lifecycleEmailConfigSyncPath = new URL(
  "../supabase/scripts/sync-ucat-lifecycle-email-config.sql",
  import.meta.url,
);
const deploySupabaseSecretsPath = new URL(
  "../secrets/scripts/deploy-supabase.sh",
  import.meta.url,
);
const deployVercelSecretsPath = new URL(
  "../secrets/scripts/deploy-vercel.sh",
  import.meta.url,
);

test("new Supabase API objects declare explicit privilege contracts", async () => {
  const violations = await auditMigrationDirectory(
    new URL("../supabase/migrations/", import.meta.url),
  );

  assert.deepEqual(violations, []);
});

test("Vercel Git integration cannot bypass the production release gate", async () => {
  await Promise.all(
    APPS.map(async (app) => {
      const configPath = new URL(`../apps/${app}/vercel.json`, import.meta.url);
      const config = JSON.parse(await readFile(configPath, "utf8"));

      assert.equal(
        config.git?.deploymentEnabled,
        false,
        `${app} must disable automatic Git deployments`,
      );
    }),
  );
});

test("Vercel reuses type checks only after full production verification", async () => {
  const workflow = await readFile(workflowPath, "utf8");
  const deploy = workflow.slice(workflow.indexOf("\n  deploy:"), workflow.indexOf("\n  deploy-web:"));
  const web = workflow.slice(workflow.indexOf("\n  deploy-web:"), workflow.indexOf("\n  smoke-production:"));
  const turbo = JSON.parse(await readFile(turboConfigPath, "utf8"));

  // A reused receipt skips verify and must keep Vercel's ordinary Next.js check.
  assert.match(deploy, /full_production_typecheck: \$\{\{ github\.ref_name == 'main' && needs\.verify\.result == 'success' \}\}/u);
  assert.match(web, /FULL_PRODUCTION_TYPECHECK: \$\{\{ needs\.deploy\.outputs\.full_production_typecheck \}\}/u);
  assert.match(web, /if \[ "\$FULL_PRODUCTION_TYPECHECK" = "true" \]; then\n\s+release_args\+=\(--build-env "ALTITUTOR_TYPECHECK_VERIFIED=true"\)\n\s+fi/u);
  assert.equal(web.match(/ALTITUTOR_TYPECHECK_VERIFIED=/gu)?.length, 1);
  assert.match(web, /"\$\{release_args\[@\]\}"/u);
  assert.doesNotMatch(web, /--env "ALTITUTOR_TYPECHECK_VERIFIED=/u);
  assert.doesNotMatch(web, /ALTITUTOR_CI_BUILD=/u);
  assert.ok(turbo.tasks.build.env.includes("ALTITUTOR_TYPECHECK_VERIFIED"));

  for (const app of APPS) {
    const config = await readFile(new URL(`../apps/${app}/next.config.js`, import.meta.url), "utf8");
    const manifest = JSON.parse(await readFile(new URL(`../apps/${app}/package.json`, import.meta.url), "utf8"));
    assert.match(config, /ignoreBuildErrors:\s*process\.env\.ALTITUTOR_CI_BUILD === "true"\s*\|\|\s*process\.env\.ALTITUTOR_TYPECHECK_VERIFIED === "true"/u);
    assert.equal(manifest.scripts.typecheck, "next typegen && tsc --noEmit", app);
  }
});

test("Vercel caches workspace dependencies through Turbo and builds each Next.js app directly", async () => {
  for (const app of APPS) {
    const config = JSON.parse(await readFile(new URL(`../apps/${app}/vercel.json`, import.meta.url), "utf8"));
    const dependencies = `cd ../.. && pnpm exec turbo run build --filter=${app}^...`;
    const build = `pnpm --filter=${app} run build`;
    let appBuild = build;
    if (app === "admin-web") {
      appBuild = `${build}:vercel`;
    } else if (app === "tutor-web") {
      appBuild = `if [ "$VERCEL_ENV" = preview ]; then ${build}:preview; else ${build}; fi`;
    }
    assert.equal(config.buildCommand, `${dependencies} && ${appBuild}`, app);
  }
});

test("Admin Vercel checks types before compiling unless production CI already checked them", async () => {
  const manifest = JSON.parse(await readFile(new URL("../apps/admin-web/package.json", import.meta.url), "utf8"));
  const command = manifest.scripts["build:vercel"];
  assert.ok(command);

  const stub = `
pnpm() {
  if [ "$2" = typecheck ]; then
    printf 'typecheck\\n'
    return "$TYPECHECK_STATUS"
  fi
  printf '%s:%s\\n' "$2" "$ALTITUTOR_TYPECHECK_VERIFIED"
}
`;
  const cases = [
    { target: "preview", verified: "true", typecheckStatus: "0", status: 0, stdout: "typecheck\nbuild:true\n" },
    { target: "production", verified: "", typecheckStatus: "0", status: 0, stdout: "typecheck\nbuild:true\n" },
    { target: "production", verified: "true", typecheckStatus: "42", status: 0, stdout: "build:true\n" },
    { target: "production", verified: "", typecheckStatus: "42", status: 42, stdout: "typecheck\n" },
  ];
  for (const { target, verified, typecheckStatus, status, stdout } of cases) {
    const result = spawnSync("sh", ["-c", stub + command], {
      env: {
        ...process.env,
        VERCEL_ENV: target,
        ALTITUTOR_TYPECHECK_VERIFIED: verified,
        TYPECHECK_STATUS: typecheckStatus,
      },
      encoding: "utf8",
    });
    assert.equal(result.status, status, result.stderr);
    assert.equal(result.stdout, stdout);
  }
});

test("Tutor preview builds require standalone typechecking before compilation", async () => {
  const manifest = JSON.parse(await readFile(new URL("../apps/tutor-web/package.json", import.meta.url), "utf8"));
  assert.equal(
    manifest.scripts["build:preview"],
    "pnpm run typecheck && ALTITUTOR_TYPECHECK_VERIFIED=true pnpm run build",
  );
});

test("every main push runs the migration gate before Vercel production deploys", async () => {
  const workflow = await readFile(workflowPath, "utf8");
  const trigger = workflow.slice(workflow.indexOf("on:"), workflow.indexOf("permissions:"));

  assert.match(trigger, /branches:\s*\[develop, main\]/u);
  assert.doesNotMatch(
    trigger,
    /^\s+paths:/mu,
    "path filtering could let an application-only release bypass the migration gate",
  );
  assert.match(workflow, /^  deploy-web:/mu);
  assert.match(workflow, /^  smoke-production:/mu);
  assert.match(workflow, /^  publish-sentry-release:/mu);
  assert.match(workflow, /^  verify:/mu);
  assert.match(workflow, /^    uses: \.\/\.github\/workflows\/ci\.yml$/mu);
  assert.match(
    workflow,
    /^    with:\n      full_run: \$\{\{ github\.ref_name == 'main' \}\}$/mu,
  );
  assert.match(workflow, /^  deploy:\n    needs: \[integration-evidence, verify\]$/mu);
  assert.match(workflow, /needs\.verify\.result == 'success'/u);
  assert.match(workflow, /needs\.integration-evidence\.outputs\.reuse == 'true' && needs\.verify\.result == 'skipped'/u);
  assert.match(workflow, /^  select-production-web:\n    name: Select production web builds\n    needs: deploy$/mu);
  assert.match(workflow, /^  deploy-web:\n    name: Deploy .+\n    needs: \[deploy, select-production-web\]$/mu);
  assert.match(workflow, /include: \$\{\{ fromJSON\(needs\.select-production-web\.outputs\.deployments\) \}\}/u);
  assert.match(workflow, /needs\.select-production-web\.result == 'success'/u);
  assert.match(workflow, /needs\.deploy-web\.result == 'skipped' && needs\.select-production-web\.outputs\.has_builds == 'false'/u);
  assert.match(workflow, /^    environment: production$/mu);
  assert.match(workflow, /github\.ref == 'refs\/heads\/main'/u);
  assert.match(workflow, /node scripts\/production-web-smoke\.mjs/u);
  assert.match(
    workflow,
    /^  publish-sentry-release:\n    name: Publish Sentry production release\n    needs: smoke-production$/mu,
  );
  assert.match(workflow, /fetch-depth: 0/u);
  assert.match(workflow, /getsentry\/action-release@[0-9a-f]{40}/u);
  assert.match(workflow, /SENTRY_AUTH_TOKEN: \$\{\{ secrets\.SENTRY_AUTH_TOKEN \}\}/u);
  assert.match(workflow, /SENTRY_ORG: \$\{\{ secrets\.SENTRY_ORG \}\}/u);
  assert.match(workflow, /release: \$\{\{ github\.sha \}\}/u);
  assert.match(
    workflow,
    /projects: admin-web marketing-web student-web tutor-web ucat-web/u,
  );
  assert.match(workflow, /set_commits: auto/u);

});

test("production jobs explicitly allow intentional verification and web-build skips", async () => {
  const workflow = await readFile(workflowPath, "utf8");
  const selector = workflow.split("\n  select-production-web:")[1].split("\n  deploy-web:")[0];
  const builds = workflow.split("\n  deploy-web:")[1].split("\n  smoke-production:")[0];
  const smoke = workflow.split("\n  smoke-production:")[1].split("\n  update-preview-apps:")[0];
  const smokeGate = `needs: smoke-production\n    if: "!cancelled() && github.ref == 'refs/heads/main' && needs.smoke-production.result == 'success'"`;

  assert.match(selector, /needs: deploy\n    if: "!cancelled\(\) && github\.ref == 'refs\/heads\/main' && needs\.deploy\.result == 'success'"/u);
  assert.match(builds, /if: >-\n      !cancelled\(\) && github\.ref == 'refs\/heads\/main' &&\n      needs\.deploy\.result == 'success' && needs\.select-production-web\.result == 'success' &&\n      needs\.select-production-web\.outputs\.has_builds == 'true'/u);
  assert.match(smoke, /if: >-\n      !cancelled\(\) && github\.ref == 'refs\/heads\/main' &&\n      needs\.select-production-web\.result == 'success' &&\n      \(needs\.deploy-web\.result == 'success' \|\|\n       \(needs\.deploy-web\.result == 'skipped' && needs\.select-production-web\.outputs\.has_builds == 'false'\)\)/u);
  assert.ok(workflow.split("\n  update-production-apps:")[1].split("\n  publish-sentry-release:")[0]
    .includes(smokeGate.replace(/"$/u, " && vars.MOBILE_RELEASE_V2 != 'true'\"")));
  assert.ok(workflow.split("\n  publish-sentry-release:")[1].includes(smokeGate));
});

test("production deploys synchronize transactional email authentication", async () => {
  const [workflow, secretSync] = await Promise.all([
    readFile(workflowPath, "utf8"),
    readFile(emailDispatchSecretSyncPath, "utf8"),
  ]);

  assert.match(
    workflow,
    /UCAT_EMAIL_DISPATCH_SECRET_KEY: \$\{\{ secrets\.UCAT_EMAIL_DISPATCH_SECRET_KEY \}\}/u,
  );
  assert.match(workflow, /Require production transactional email authentication/u);
  assert.match(workflow, /supabase secrets set/u);
  assert.match(workflow, /sync-ucat-email-dispatch-secret\.sql/u);
  assert.match(secretSync, /vault\.update_secret/u);
  assert.match(secretSync, /vault\.create_secret/u);
});

test("production deploys synchronize and schedule UCAT lifecycle email configuration", async () => {
  const [workflow, configSync, deploySupabase, deployVercel] =
    await Promise.all([
      readFile(workflowPath, "utf8"),
      readFile(lifecycleEmailConfigSyncPath, "utf8"),
      readFile(deploySupabaseSecretsPath, "utf8"),
      readFile(deployVercelSecretsPath, "utf8"),
    ]);

  for (const name of [
    "UCAT_LIFECYCLE_CRON_SECRET_KEY",
    "UCAT_LIFECYCLE_EMAILS_ENABLED",
    "UCAT_RESEND_CONTACT_SYNC_ENABLED",
    "RESEND_WEBHOOK_SECRET",
    "RESEND_TOPIC_WEEKLY_PROGRESS_ID",
    "RESEND_TOPIC_LESSONS_ID",
    "RESEND_TOPIC_PRODUCT_NEWS_ID",
    "RESEND_TOPIC_OFFERS_ID",
    "UCAT_WEB_URL",
  ]) {
    assert.match(
      workflow,
      new RegExp(`${name}: \\$\\{\\{ secrets\\.${name} \\}\\}`, "u"),
    );
  }
  assert.match(
    workflow,
    /Require production UCAT lifecycle email configuration/u,
  );
  assert.match(workflow, /sync-ucat-lifecycle-email-config\.sql/u);
  assert.match(configSync, /vault\.update_secret/u);
  assert.match(configSync, /vault\.create_secret/u);
  assert.match(configSync, /'ucat-lifecycle-emails',\s*'17 \* \* \* \*'/u);
  assert.match(configSync, /'ucat-resend-contact-sync',\s*'37 \* \* \* \*'/u);
  assert.match(
    configSync,
    /current_setting\('app\.ucat_contact_sync_enabled'\)::BOOLEAN/u,
  );
  for (const name of [
    "UCAT_LIFECYCLE_CRON_SECRET_KEY",
    "UCAT_LIFECYCLE_EMAILS_ENABLED",
    "UCAT_RESEND_CONTACT_SYNC_ENABLED",
    "RESEND_WEBHOOK_SECRET",
    "RESEND_TOPIC_\*",
    "UCAT_WEB_URL",
  ]) {
    assert.match(deploySupabase, new RegExp(name, "u"));
  }
  assert.match(deployVercel, /UCAT_LIFECYCLE_CRON_SECRET_KEY/u);
});

test("release verification uses complete event selection and parallel task-hashed jobs", async () => {
  const workflow = await readFile(ciWorkflowPath, "utf8");
  assert.match(workflow, /^  merge_group:/mu);
  assert.match(workflow, /node scripts\/validation-plan.mjs --github-output/u);
  for (const job of ["lint", "typecheck", "test", "build"]) {
    const section = workflow.slice(workflow.indexOf(`  ${job}:`) + 2).split(/^  [a-z][a-z-]*:/mu)[0];
    assert.match(section, /needs: validation-plan/u, `${job} depends only on quick selection`);
    assert.match(section, /restore-keys:/u);
  }
  const turboConfig = JSON.parse(await readFile(turboConfigPath, "utf8"));
  assert.equal(turboConfig.globalDependencies.includes(".github/workflows/ci.yml"), false,
    "CI orchestration changes must not invalidate application build outputs");
});

test("production verification executes every selected system boundary", async () => {
  const workflow = await readFile(ciWorkflowPath, "utf8");
  const suite = await readFile(webSuiteWorkflowPath, "utf8");
  assert.match(workflow, /^  ucat-contracts:/mu);
  assert.match(workflow, /pnpm --filter ucat-web test:coverage/u);
  assert.match(workflow, /deno test --config supabase\/functions\/deno.json --allow-env supabase\/functions/u);
  assert.match(workflow, /^  validation-plan:/mu);
  assert.match(workflow, /name: Web Browser and Database/u);
  assert.match(workflow, /node scripts\/web-ci-result.mjs/u);
  assert.match(suite, /supabase test db/u);
  const render = suite.indexOf("bash supabase/scripts/render-email-templates.sh");
  const start = suite.indexOf("node scripts/start-local-supabase.mjs");
  const seed = suite.indexOf("bash supabase/scripts/apply-ucat-test-seed.sh");
  assert.ok(render >= 0 && start > render && seed > start);
  assert.ok(suite.indexOf("supabase test db") > seed);
  assert.doesNotMatch(suite, /supabase db reset/u, "fresh startup applies migrations once");
  assert.match(suite, /node scripts\/start-local-supabase.mjs --exclude studio,imgproxy,logflare,vector,postgres-meta,mailpit/u);
  assert.match(suite, /Cache Supabase Docker images/u);
  assert.match(suite, /pnpm --filter ucat-web test:e2e/u);
  assert.match(suite, /actions\/upload-artifact@v4/u);
});

for (const [selection, changedPath, expectedApps] of [
  [
    "student-only",
    "apps/student-web/src/features/interviews/components/student-interview-room.tsx",
    ["student"],
  ],
  [
    "tutor-only",
    "apps/tutor-web/src/features/resources/components/resource-pdf-pages.tsx",
    ["tutor"],
  ],
  ["UCAT-only", "apps/ucat-web/src/app/page.tsx", ["ucat"]],
  [
    "database",
    "supabase/local/resource-storage-policies.sql",
    ["admin", "student", "tutor", "ucat"],
  ],
]) {
  test(`${selection} CI selection installs guarded fixtures before its browser journeys`, async () => {
    const decision = decideWebSystemTests([changedPath]);
    assert.deepEqual(
      Object.keys(decision.apps).filter((app) => decision.apps[app]),
      expectedApps,
    );
    assert.equal(decision.database, selection === "database");
    const workflow = await readFile(webSuiteWorkflowPath, "utf8");
    const steps = workflow.split(/^      - /mu);
    const setup = steps.findIndex((step) =>
      step.includes("run: bash supabase/scripts/apply-ucat-test-seed.sh"),
    );
    const startup = steps.findIndex((step) =>
      step.includes("node scripts/start-local-supabase.mjs"),
    );
    assert.ok(
      startup >= 0 && setup > startup,
      "guarded setup must follow Supabase startup",
    );
    const condition = steps[setup].match(/^        if: (.+)$/mu)?.[1];
    assert.ok(condition, "guarded setup must declare its selection condition");
    // Evaluate the reusable workflow's actual suite selection, including its DB invocation.
    for (const selectedSuite of selection === "database" ? ["database"] : expectedApps) {
      const enabled = condition.split(" || ").some((clause) => {
        const value = clause.match(/^inputs\.suite == '(\w+)'$/u)?.[1];
        assert.ok(value, `unsupported selection clause: ${clause}`);
        return value === selectedSuite;
      });
      assert.equal(enabled, true, `${selectedSuite} must run guarded setup`);
    }
    for (const app of expectedApps) {
      const browser = steps.findIndex((step) =>
        step.includes(`pnpm --filter ${app}-web test:e2e`),
      );
      assert.ok(
        browser > setup,
        `${app} browsers must run after guarded setup`,
      );
    }
  });
}

test("UCAT browser verification exercises production mode and supported engines", async () => {
  const [config, uiTsconfigSource] = await Promise.all([
    readFile(ucatPlaywrightConfigPath, "utf8"),
    readFile(uiTsconfigPath, "utf8"),
  ]);
  const uiTsconfig = JSON.parse(uiTsconfigSource);

  const buildDependenciesStep = config.indexOf(
    "pnpm --workspace-root exec turbo run build --filter=ucat-web^...",
  );
  const buildApplicationStep = config.indexOf("pnpm exec next build");
  assert.ok(
    buildDependenciesStep >= 0 && buildDependenciesStep < buildApplicationStep,
    "Playwright must build UCAT workspace dependencies before Next.js on a clean checkout",
  );
  assert.equal(
    uiTsconfig.compilerOptions.noEmit,
    false,
    "@altitutor/ui must emit the dist files declared by its package exports",
  );
  assert.equal(uiTsconfig.compilerOptions.rootDir, "src");
  assert.match(config, /pnpm exec next build/u);
  assert.match(config, /name: "desktop-chromium"/u);
  assert.match(config, /name: "desktop-chrome"/u);
  assert.match(config, /name: "desktop-edge"/u);
  assert.match(config, /name: "desktop-firefox"/u);
  assert.match(config, /name: "desktop-safari"/u);
  assert.match(config, /name: "mobile-android"/u);
  assert.match(config, /name: "mobile-ios"/u);
  assert.match(config, /globalSetup: "\.\/e2e\/global-setup.ts"/u);
  const globalSetup = await readFile(
    new URL("../apps/ucat-web/e2e/global-setup.ts", import.meta.url),
    "utf8",
  );
  assert.match(
    globalSetup,
    /if \(process\.env\.CI\) return/u,
    "CI applies UCAT fixtures before Playwright; local runs must seed themselves",
  );
});

test("UCAT coverage includes unimported source and enforces a baseline", async () => {
  const config = await readFile(ucatJestConfigPath, "utf8");

  assert.match(config, /coverageProvider: "v8"/u);
  assert.match(config, /collectCoverageFrom:/u);
  assert.match(config, /coverageThreshold:/u);
});

test("pnpm checkall runs the same system suites as CI", async () => {
  const [checkall, packageJsonSource] = await Promise.all([
    readFile(checkallScriptPath, "utf8"),
    readFile(new URL("../package.json", import.meta.url), "utf8"),
  ]);
  const packageJson = JSON.parse(packageJsonSource);

  assert.equal(packageJson.scripts.checkall, "bash scripts/checkall.sh");
  assert.match(checkall, /^pnpm lint$/mu);
  assert.match(checkall, /^pnpm typecheck$/mu);
  assert.match(checkall, /pnpm test/u);
  assert.match(checkall, /^  pnpm build --concurrency=1$/mu);
  assert.match(checkall, /pnpm --filter ucat-web test:coverage/u);
  assert.match(
    checkall,
    /deno test --config supabase\/functions\/deno\.json --allow-env supabase\/functions/u,
  );
  assert.match(checkall, /supabase test db/u);
  assert.match(checkall, /pnpm --filter ucat-web test:e2e:critical/u);
  assert.match(checkall, /python3 scripts\/owned_database\.py gate/u);
  assert.match(checkall, /python3 scripts\/owned_database\.py verify-inner/u);
  assert.doesNotMatch(checkall, /node scripts\/start-local-supabase\.mjs/u);
  assert.match(checkall, /supabase db reset/u);
  const applyUcatSeedStep = checkall.indexOf(
    "bash supabase/scripts/apply-ucat-test-seed.sh",
  );
  const databaseTestStep = checkall.indexOf("supabase test db");
  assert.ok(
    applyUcatSeedStep >= 0 && applyUcatSeedStep < databaseTestStep,
    "checkall must apply UCAT study-plan fixtures before database contracts",
  );
  assert.equal(
    packageJson.scripts["db:seed:ucat"],
    "bash supabase/scripts/apply-ucat-test-seed.sh",
  );
});

test("automatic seed excludes manual pastes and UCAT study-plan fixtures", async () => {
  const [config, applyScript, typesCheck] = await Promise.all([
    readFile(supabaseConfigPath, "utf8"),
    readFile(applyUcatSeedScriptPath, "utf8"),
    readFile(typesCheckWorkflowPath, "utf8"),
  ]);
  const [automaticSeedFiles, ucatSeedFiles, fixtures] = await Promise.all([
    readdir(new URL("../supabase/seed/test/", import.meta.url)),
    readdir(new URL("../supabase/seed/test-ucat/", import.meta.url)),
    readFile(
      new URL(
        "../supabase/seed/test-ucat/08_ucat_study_plan_fixtures.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  ]);

  assert.match(config, /sql_paths = \["\.\/seed\/test\/\*\.sql", "\.\/seed\/production\/\*\.sql"\]/u);
  assert.doesNotMatch(config, /seed\/\*\/\*\.sql/u);
  assert.doesNotMatch(config, /sql_paths = \[[^\]]*test-ucat/u);
  assert.equal(
    automaticSeedFiles.some((name) => name.includes("ucat_study_plan")),
    false,
  );
  assert.deepEqual(
    ucatSeedFiles.filter((name) => name.endsWith(".sql")).sort(),
    [
      "08_ucat_study_plan_fixtures.sql",
      "09_ucat_study_plan_personas.sql",
    ],
  );
  assert.match(fixtures, /DISABLE TRIGGER USER/u);
  assert.match(fixtures, /rebuild_ucat_duplicate_stem_pairs/u);
  assert.match(applyScript, /python3 scripts\/owned_database\.py seed/u);
  assert.doesNotMatch(applyScript, /docker ps|head -n 1/u);
  assert.doesNotMatch(applyScript, /--linked/u);
  assert.match(
    typesCheck,
    /python3 supabase\/scripts\/disable-automatic-seed.py/u,
  );
  assert.doesNotMatch(typesCheck, /apply-ucat-test-seed/u);

  const dryRun = spawnSync(
    "python3",
    [fileURLToPath(disableAutomaticSeedScriptPath), "--dry-run"],
    {
      encoding: "utf8",
      input: `[api]
enabled = true

[db.seed]
enabled = true

[realtime]
enabled = true
`,
    },
  );
  assert.equal(dryRun.status, 0, dryRun.stderr);
  assert.match(dryRun.stdout, /\[db\.seed\]\nenabled = false/u);
  assert.match(dryRun.stdout, /\[api\]\nenabled = true/u);
  assert.match(dryRun.stdout, /\[realtime\]\nenabled = true/u);
});

test("every web app runs Playwright against a production build", async () => {
  const appConfigs = await Promise.all(
    APPS.map(async (app) => [
      app,
      await readFile(
        new URL(`../apps/${app}/playwright.config.ts`, import.meta.url),
        "utf8",
      ),
    ]),
  );

  for (const [app, config] of appConfigs) {
    assert.match(config, /pnpm exec next build/u, `${app} must build for E2E`);
    assert.match(config, /pnpm exec next start/u, `${app} must run production mode`);
    assert.match(
      config,
      /forbidOnly: Boolean\(process\.env\.CI\)/u,
      `${app} must reject focused tests in CI`,
    );
    assert.match(
      config,
      /failOnFlakyTests: process\.env\.CI_RELEASE_GATE === ["']true["']/u,
      `${app} must reject flaky retries on the release gate`,
    );
    assert.match(
      config,
      /video: "retain-on-failure"|video: 'retain-on-failure'/u,
      `${app} must retain failure video`,
    );
  }
});

test("browser CI uses valid readiness probes and releases build artifacts", async () => {
  const workflow = await readFile(webSuiteWorkflowPath, "utf8");

  for (const app of APPS) {
    assert.match(
      workflow,
      new RegExp(`trap 'rm -rf apps/${app}/\\.next-e2e' EXIT`, "u"),
      `${app} must release its generated E2E build before the next portal runs`,
    );
  }

  const studentConfig = await readFile(
    new URL("../apps/student-web/playwright.config.ts", import.meta.url),
    "utf8",
  );
  assert.match(
    studentConfig,
    /url: `\$\{baseURL\}\/login`/u,
    "student-web must probe a local route instead of its cross-portal root redirect",
  );
  assert.match(
    studentConfig,
    /timeout: 300_000/u,
    "student-web must bound readiness failures",
  );
});

test("data-backed portal E2E servers receive the local service-role key", async () => {
  for (const app of ["admin-web", "student-web", "tutor-web", "ucat-web"]) {
    const config = await readFile(
      new URL(`../apps/${app}/playwright.config.ts`, import.meta.url),
      "utf8",
    );
    assert.match(
      config,
      /SUPABASE_SERVICE_ROLE_KEY/u,
      `${app} server routes need a service-role key from the local test stack`,
    );
  }
});

test("admin E2E keeps role redirects inside the local test boundary", async () => {
  const config = await readFile(
    new URL("../apps/admin-web/playwright.config.ts", import.meta.url),
    "utf8",
  );

  assert.match(
    config,
    /NEXT_PUBLIC_TUTOR_PORTAL_URL:\s*["']http:\/\/localhost:3002["']/u,
    "the production-mode admin build must not redirect seeded tutors to production",
  );
});

test("Stripe checkout E2E provides a test publishable key", async () => {
  for (const app of ["student-web", "ucat-web"]) {
    const config = await readFile(
      new URL(`../apps/${app}/playwright.config.ts`, import.meta.url),
      "utf8",
    );

    assert.match(
      config,
      /NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY:\s*["']pk_test_[^"']+["']/u,
      `the production-mode ${app} build must initialize Stripe with a test key`,
    );
  }
});

test("the main release gate runs every web app browser suite", async () => {
  const workflow = await readFile(ciWorkflowPath, "utf8");

  assert.match(workflow, /^  validation-plan:/mu);
  assert.match(workflow, /node scripts\/validation-plan\.mjs/u);
  const suite = await readFile(webSuiteWorkflowPath, "utf8");
  assert.match(suite, /pnpm --filter ucat-web test:e2e:desktop/u);
  for (const app of APPS.filter((app) => app !== "ucat-web")) {
    assert.match(
      suite,
      new RegExp(`pnpm --filter ${app} test:e2e`, "u"),
      `${app} browser tests must be release-gated`,
    );
  }
});

test("UCAT treats retries as failures on the production gate", async () => {
  const config = await readFile(ucatPlaywrightConfigPath, "utf8");

  assert.match(config, /failOnFlakyTests: process\.env\.CI_RELEASE_GATE === "true"/u);
  assert.match(config, /forbidOnly: Boolean\(process\.env\.CI\)/u);
});

test("production deployment fails closed and smokes every web surface", async () => {
  const workflow = await readFile(workflowPath, "utf8");
  const deployFunctions = workflow.slice(
    workflow.indexOf("- name: Deploy edge functions"),
    workflow.indexOf("- name: Install jq"),
  );

  assert.doesNotMatch(
    deployFunctions,
    /\|\| true/u,
    "Edge Function deployment failures must block the release",
  );
  assert.match(workflow, /node scripts\/production-web-smoke\.mjs/u);
  for (const origin of [
    "https://admin.altitutor.com",
    "https://altitutor.com",
    "https://student.altitutor.com",
    "https://tutor.altitutor.com",
    "https://ucat.altitutor.com",
  ]) {
    assert.match(workflow, new RegExp(origin.replaceAll(".", "\\."), "u"));
  }
});

test("the native student app has an executable unit-test baseline", async () => {
  const packageJson = JSON.parse(
    await readFile(
      new URL("../apps/student-app/package.json", import.meta.url),
      "utf8",
    ),
  );

  assert.equal(packageJson.scripts.test, "tsx --test 'src/**/*.test.ts'");
  assert.equal(packageJson.devDependencies.tsx, "^4.20.6");
});

test("the UCAT native app instruments Sentry and keeps manual store submit available", async () => {
  const [packageJson, appConfig, workflow] = await Promise.all([
    readFile(new URL("../apps/ucat-app/package.json", import.meta.url), "utf8"),
    readFile(new URL("../apps/ucat-app/app.json", import.meta.url), "utf8"),
    readFile(
      new URL("../.github/workflows/eas-ucat-app.yml", import.meta.url),
      "utf8",
    ),
  ]);
  const parsedPackage = JSON.parse(packageJson);
  const parsedApp = JSON.parse(appConfig);

  assert.equal(parsedPackage.dependencies["@sentry/react-native"], "~7.11.0");
  assert.match(JSON.stringify(parsedApp.expo.plugins), /@sentry\/react-native/u);
  assert.match(workflow, /^on:\n  workflow_dispatch:/mu);
  assert.doesNotMatch(workflow, /^  push:/mu);
  assert.match(workflow, /default: false/u);
  assert.match(workflow, /--auto-submit/u);
  assert.match(
    workflow,
    /Store submit is only allowed for the production profile/u,
  );
});

test("marketing Safari journeys run before main", async () => {
  const workflow = await readFile(webSuiteWorkflowPath, "utf8");
  const marketingStep = workflow.slice(
    workflow.indexOf("      - name: Run marketing browser journeys"),
    workflow.indexOf("      - name: Run student browser journeys"),
  );
  assert.match(marketingStep, /MARKETING_E2E_FULL_BROWSER_MATRIX: ['"]true['"]/u);
  assert.match(marketingStep, /CI_RELEASE_GATE: ['"]true['"]/u);
  assert.match(workflow, /playwright install --with-deps chromium webkit &/u);
});
