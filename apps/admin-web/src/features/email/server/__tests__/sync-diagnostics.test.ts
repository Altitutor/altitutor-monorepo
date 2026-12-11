/** @jest-environment node */
import { getClient } from "@sentry/nextjs";
import { classifyUnvisitedRetry, createSyncDiagnostics } from "../sync-diagnostics";

jest.mock("server-only", () => ({}));
jest.mock("@sentry/nextjs", () => ({ getClient: jest.fn() }));

const release = "b".repeat(40);
const key = "a".repeat(64);

beforeEach(() => {
  jest.mocked(getClient).mockReset();
  jest.replaceProperty(process, "env", {
    ...process.env,
    EMAIL_SYNC_DIAGNOSTIC_KEY: key,
    VERCEL_GIT_COMMIT_SHA: release,
  });
});

afterEach(() => jest.restoreAllMocks());

it.each([
  ["EMAIL_SYNC_DIAGNOSTIC_KEY", undefined],
  ["EMAIL_SYNC_DIAGNOSTIC_KEY", "invalid"],
  ["VERCEL_GIT_COMMIT_SHA", undefined],
  ["VERCEL_GIT_COMMIT_SHA", "invalid"],
])("disables capture for %s=%s", (name, value) => {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
  expect(createSyncDiagnostics()).toBeUndefined();
});

it("uses the initialized Sentry build release when Vercel Git metadata is absent", () => {
  delete process.env.VERCEL_GIT_COMMIT_SHA;
  jest.mocked(getClient).mockReturnValue({
    getOptions: () => ({ release }),
  } as NonNullable<ReturnType<typeof getClient>>);
  const sink = jest.spyOn(console, "info").mockImplementation(() => {});
  createSyncDiagnostics()!("synthetic-folder", "page_apply", "failed");
  expect(JSON.parse(sink.mock.calls[0][0])).toMatchObject({ release });
});

it("correlates a folder across passes without serializing the source identifier or key", () => {
  const sink = jest.spyOn(console, "info").mockImplementation(() => {});
  const syntheticIdentifier = "https://example.test/folder?cursor=opaque&address=fixture@example.test";
  const firstPass = createSyncDiagnostics()!;
  firstPass(syntheticIdentifier, "page_apply", "failed", 0);
  firstPass("other-folder", "provider", "failed", 503);
  createSyncDiagnostics()!(syntheticIdentifier, "page_apply", "advanced");

  const records = sink.mock.calls.map(([line]) => JSON.parse(line));
  expect(records[0]).toEqual({
    event: "admin_mailbox_sync_retry",
    version: 1,
    release,
    pass: expect.stringMatching(/^[0-9a-f-]{36}$/),
    folder: expect.stringMatching(/^[0-9a-f]{24}$/),
    stage: "page_apply",
    outcome: "failed",
    http_status: null,
  });
  expect(records[1]).toMatchObject({ pass: records[0].pass, http_status: 503 });
  expect(records[1].folder).not.toBe(records[0].folder);
  expect(records[2]).toMatchObject({ folder: records[0].folder, outcome: "advanced" });
  expect(records[2].pass).not.toBe(records[0].pass);
  expect(sink.mock.calls.flat().join("\n")).not.toMatch(/https:|opaque|fixture@example\.test|other-folder/);
  expect(sink.mock.calls.flat().join("\n")).not.toContain(key);

  process.env.EMAIL_SYNC_DIAGNOSTIC_KEY = "c".repeat(64);
  createSyncDiagnostics()!(syntheticIdentifier, "schedule", "absent");
  expect(JSON.parse(sink.mock.calls[3][0]).folder).not.toBe(records[0].folder);
});

it("bounds emission even if the sink throws", () => {
  const sink = jest.spyOn(console, "info").mockImplementation(() => {
    throw new Error("Synthetic sink unavailable");
  });
  const report = createSyncDiagnostics()!;
  for (let index = 0; index < 25; index++) {
    expect(() => report(`folder-${index}`, "page_apply", "failed")).not.toThrow();
  }
  expect(sink).toHaveBeenCalledTimes(20);
});

it("reserves a bounded pass marker when later folder records are dropped", () => {
  const sink = jest.spyOn(console, "info").mockImplementation(() => {});
  const report = createSyncDiagnostics()!;
  for (let index = 0; index < 19; index++) {
    report(`synthetic-folder-${index}`, "page_apply", "failed");
  }
  expect(sink).toHaveBeenCalledTimes(19);
  expect(sink.mock.calls.flat().join("\n")).not.toContain("truncated");
  for (let index = 0; index < 6; index++) {
    report(`omitted-private-folder-${index}`, "schedule", "deferred");
  }
  const records = sink.mock.calls.map(([line]) => JSON.parse(line));
  expect(records).toHaveLength(20);
  expect(records.at(-1)).toEqual({
    event: "admin_mailbox_sync_retry",
    version: 1,
    release,
    pass: records[0].pass,
    stage: "pass",
    outcome: "truncated",
  });
  expect(sink.mock.calls.flat().join("\n")).not.toContain("omitted-private");
});

it("distinguishes exhausted-queue omission from inventory absence and recorded stops", () => {
  expect(classifyUnvisitedRetry(false, false, ["budget", "failed"])).toBe("absent");
  expect(classifyUnvisitedRetry(true, false, ["exhausted", "failed"])).toBe("omitted");
  expect(classifyUnvisitedRetry(true, true, ["budget", "failed"])).toBe("deferred");
  expect(classifyUnvisitedRetry(true, true, ["failed", "failed"])).toBe("pass_failed");
});
