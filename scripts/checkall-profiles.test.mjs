import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

function harness(t, profile, extra = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "checkall-profiles-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, "scripts"));
  mkdirSync(path.join(root, "bin"));
  for (const file of ["checkall.sh", "validation-receipt.mjs"])
    copyFileSync(
      new URL(file, import.meta.url),
      path.join(root, "scripts", file),
    );
  writeFileSync(
    path.join(root, "scripts/validation-preflight.mjs"),
    "process.exitCode=Number(process.env.PREFLIGHT_FAIL||0);",
  );
  writeFileSync(path.join(root, "scripts/verify-ucat-test-inventory.mjs"), "");
  writeFileSync(path.join(root, "scripts/run-ucat-signup-phases.sh"), 'echo "owned signup journey" >> "$COMMAND_LOG"\n');
  const script = (name, body) =>
    writeFileSync(
      path.join(root, "bin", name),
      `#!/usr/bin/env bash\nset -eu\n${body}\n`,
      { mode: 0o755 },
    );
  script(
    "node",
    `if [ "\${1:-}" = --test ]; then case "$*" in *ucat-signup-phases.test.mjs*) echo 'signup safety' >> "$COMMAND_LOG"; exit "\${SIGNUP_SAFETY_FAIL:-0}";; esac; exit 0; fi\nexec '${process.execPath}' "$@"`,
  );
  mkdirSync(path.join(root, "node_modules/jest/bin"), { recursive: true });
  writeFileSync(
    path.join(root, "node_modules/jest/bin/jest.js"),
    `const assert = require('node:assert/strict');
assert.equal(process.env.ALTITUTOR_OWNED_DB_INNER, '1');
assert.deepEqual(process.argv.slice(2), [
  '--config', 'apps/ucat-web/jest.config.js', '--runInBand', '--testMatch',
  '**/generation-replacement.integration.ts',
]);
require('node:fs').appendFileSync(process.env.COMMAND_LOG, 'node ran owned Study Plan Jest\\n');`,
  );
  script("git", `if [ "$1" != status ]; then printf '%040d\\n' 1; fi`);
  for (const name of ["pnpm", "deno", "supabase"])
    script(
      name,
      `echo '${name}' "$@" >> "$COMMAND_LOG"\nif [ "\${FAIL_COMMAND:-}" = "${name} $*" ]; then exit 7; fi`,
    );
  script(
    "python3",
    `echo python3 "$@" >> "$COMMAND_LOG"
if [ "\${2:-}" = run ]; then
  shift 3
  ALTITUTOR_OWNED_DB_INNER=1 "$@"
  exit "\${CLEANUP_FAIL:-0}"
elif [ "\${2:-}" = gate ]; then
  ALTITUTOR_OWNED_DB_INNER=1 bash scripts/checkall.sh --database-only
  exit "\${CLEANUP_FAIL:-0}"
fi`,
  );
  mkdirSync(path.join(root, "supabase/scripts"), { recursive: true });
  writeFileSync(
    path.join(root, "supabase/scripts/apply-ucat-test-seed.sh"),
    "exit 0\n",
  );
  const receipt = path.join(root, "receipt.json");
  const log = path.join(root, "commands.log");
  writeFileSync(log, "");
  const args =
    profile === "database" ? ["--database-only"] : ["--profile", profile];
  const result = spawnSync(
    "bash",
    [path.join(root, "scripts/checkall.sh"), ...args],
    {
      cwd: root,
      encoding: "utf8",
      timeout: 15_000,
      env: {
        ...process.env,
        PATH: `${path.join(root, "bin")}:${process.env.PATH}`,
        ALTITUTOR_OWNED_DB_INNER: "",
        ALTITUTOR_VALIDATION_RECEIPT: receipt,
        ALTITUTOR_VALIDATION_REVISION: "2",
        COMMAND_LOG: log,
        UCAT_E2E_BASE_URL: "http://localhost:9999",
        ...extra,
      },
    },
  );
  return {
    result,
    receipt: JSON.parse(readFileSync(receipt, "utf8")),
    commands: readFileSync(log, "utf8"),
  };
}

test("preflight failure prevents every expensive stage and records remaining stages not run", (t) => {
  const { result, receipt, commands } = harness(t, "full", {
    PREFLIGHT_FAIL: "1",
  });
  assert.equal(result.status, 1);
  assert.equal(commands, "");
  assert.equal(receipt.status, "failed");
  assert.equal(receipt.stages[0].status, "failed");
  assert.ok(
    receipt.stages.slice(1).every((stage) => stage.status === "not-run"),
  );
});

test("DEV-598: a failed signup safety check prevents owned database startup", (t) => {
  const { result, receipt, commands } = harness(t, "database", { SIGNUP_SAFETY_FAIL: "1" });
  assert.notEqual(result.status, 0);
  assert.equal(receipt.status, "failed");
  assert.match(commands, /^signup safety$/mu);
  assert.doesNotMatch(commands, /python3 scripts\/owned_database.py gate|owned signup journey/u);
});

test("check profile preserves ordinary unit tests and makes no full-gate claim", (t) => {
  const { result, receipt, commands } = harness(t, "check");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(receipt.status, "complete");
  assert.equal(receipt.profile, "check");
  assert.deepEqual(commands.trim().split("\n"), [
    "pnpm lint",
    "pnpm typecheck",
    "pnpm test",
  ]);
});

test("full profile runs UCAT only with coverage and retains unique database suites through cleanup", (t) => {
  const { result, receipt, commands } = harness(t, "full");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(receipt.status, "complete");
  assert.match(commands, /^owned signup journey$/mu);
  assert.ok(commands.indexOf('signup safety') < commands.indexOf('python3 scripts/owned_database.py run'));
  assert.match(commands, /pnpm test --filter=!ucat-web/u);
  assert.match(commands, /pnpm --filter ucat-web test:coverage/u);
  assert.match(commands, /pnpm --filter tutor-web test:browser/u);
  assert.match(commands, /pnpm --filter ucat-web exec playwright install chromium/u);
  assert.ok(commands.indexOf('pnpm --filter ucat-web exec playwright install chromium') < commands.indexOf('pnpm --filter tutor-web test:browser'));
  for (const file of [
    "test-interview-station-upgrade.py",
    "test-interview-concurrency.py",
  ])
    assert.ok(commands.includes(file));
  assert.match(commands, /^node ran owned Study Plan Jest$/mu);
  assert.equal(receipt.stages.at(-1).name, "owned-cleanup");
  assert.ok(receipt.stages.every((stage) => stage.status === "passed"));
});

test("failed owned cleanup fails the full receipt rather than certifying the completed browser stage", (t) => {
  const { result, receipt, commands } = harness(t, "full", { CLEANUP_FAIL: "9" });
  assert.notEqual(result.status, 0);
  assert.equal(receipt.status, "failed");
  assert.match(commands, /^node ran owned Study Plan Jest$/mu);
  assert.equal(receipt.stages.at(-1).name, "owned-cleanup");
  assert.equal(receipt.stages.at(-1).status, "failed");
});

test("database subset has a separate complete receipt without pretending to run lint or build", (t) => {
  const { result, receipt, commands } = harness(t, "database");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(receipt.profile, "database");
  assert.equal(receipt.status, "complete");
  assert.match(commands, /^owned signup journey$/mu);
  assert.ok(commands.indexOf('signup safety') < commands.indexOf('python3 scripts/owned_database.py gate'));
  assert.match(commands, /^node ran owned Study Plan Jest$/mu);
  assert.match(commands, /pnpm --filter tutor-web test:browser/u);
  assert.match(commands, /pnpm --filter ucat-web exec playwright install chromium/u);
  assert.ok(commands.indexOf('pnpm --filter ucat-web exec playwright install chromium') < commands.indexOf('pnpm --filter tutor-web test:browser'));
  assert.doesNotMatch(commands, /pnpm lint|pnpm build/u);
});
