/** @jest-environment node */
import { createClient } from "@supabase/supabase-js";
import { getClient } from "@sentry/nextjs";
import type { Database } from "@altitutor/shared";
import { syncMailbox } from "../sync";
import { createGraphMailbox } from "../graph";
jest.mock("server-only", () => ({}));
jest.mock("@sentry/nextjs", () => ({ getClient: jest.fn() }));
it("resets an expired development cursor through the existing RPC and releases the sync lease", async () => {
  const rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const address = "admin@development.altitutor.com";
  const cursor = `https://graph.microsoft.com/v1.0/users/${address}/mailFolders/inbox/messages/delta?$deltatoken=expired`;
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const path = decodeURIComponent(url.pathname);
    if (path.includes("/rpc/")) {
      const name = path.split("/").at(-1)!;
      const args = JSON.parse(String(init?.body));
      rpcCalls.push({ name, args });
      if (name === "email_claim_scheduled_sends") return Response.json([]);
      if (name === "email_assert_mailbox") return Response.json(address);
      if (name === "email_read_sync_folder_inventory") return Response.json(null);
      if (
        name === "email_reset_sync_cursor" &&
        Object.keys(args).sort().join(",") !== "p_expected_cursor,p_folder_id"
      )
        return Response.json(
          { message: "Unknown RPC signature" },
          { status: 404 },
        );
      return Response.json(true);
    }
    if (url.hostname === "127.0.0.1") {
      if (path.endsWith("/email_operational_sends")) return Response.json([]);
      if (path.endsWith("/email_sync_state"))
        return Response.json([{ folder_id: "inbox", cursor_url: cursor }]);
      if (path.endsWith("/email_folders"))
        return Response.json(
          init?.method === "POST" ? null : [{ id: "inbox" }],
        );
    }
    if (path.endsWith("/messages/delta"))
      return Response.json(
        { error: { code: "SyncStateNotFound" } },
        { status: 410 },
      );
    if (path.endsWith("/mailFolders"))
      return Response.json({
        value: [{ id: "inbox", displayName: "Inbox", childFolderCount: 0 }],
      });
    if (path.endsWith("/mailFolders/inbox"))
      return Response.json({ id: "inbox", displayName: "Inbox" });
    if (path.includes("/mailFolders/"))
      return Response.json({}, { status: 404 });
    throw new Error(`Unexpected boundary: ${path}`);
  };
  const db = createClient<Database>("http://127.0.0.1:1", "fixture-key", {
    global: { fetch: fetchImpl },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const mailbox = createGraphMailbox({
    mailbox: {
      environment: "development",
      address,
      allowedRecipients: ["matt@altitutor.com"],
    },
    accessToken: "fixture-token",
    fetchImpl,
  });
  await expect(syncMailbox(db, mailbox)).resolves.toMatchObject({ errors: 1 });
  expect(rpcCalls).toContainEqual({
    name: "email_reset_sync_cursor",
    args: { p_folder_id: "inbox", p_expected_cursor: cursor },
  });
  expect(rpcCalls.at(-1)?.name).toBe("email_release_sync");
});

it("reuses recent inventory across workers while keeping deltas and due sends on every successful pass", async () => {
  const address = "admin@development.altitutor.com";
  let claimed = 0,
    sent = 0,
    deltas = 0,
    inventories = 0,
    aliases = 0;
  let currentInventory: string[] | null = null;
  let inventoryRefreshFails = false;
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input)),
      path = decodeURIComponent(url.pathname),
      method = init?.method ?? "GET";
    if (path.endsWith("/rpc/email_assert_mailbox"))
      return Response.json(address);
    if (path.endsWith("/rpc/email_claim_scheduled_sends"))
      return Response.json([
        {
          message_id: `due-${++claimed}`,
          command_id: `command-${claimed}`,
          staff_id: "staff",
          change_key: "one",
        },
      ]);
    if (path.endsWith("/rpc/email_read_sync_folder_inventory"))
      return Response.json(currentInventory);
    if (path.endsWith("/rpc/email_reconcile_sync_folder_inventory")) {
      const { p_folders } = JSON.parse(String(init?.body)) as {
        p_folders: Array<{ id: string }>;
      };
      currentInventory = p_folders.map(({ id }) => id);
      return Response.json(null);
    }
    if (path.includes("/rpc/")) return Response.json(true);
    if (
      path.endsWith("/email_operational_sends") ||
      path.endsWith("/email_sync_state")
    )
      return Response.json([]);
    if (path.endsWith("/email_folders"))
      return Response.json(method === "POST" ? null : [{ id: "inbox" }]);
    if (path.endsWith("/staff")) return Response.json({ id: "staff" });
    if (path.endsWith("/email_messages")) {
      const id = url.searchParams.get("id")?.slice(3) ?? "due";
      return Response.json({
        id,
        thread_id: "scheduled-thread",
        folder_id: "drafts",
        data: { draft: true, changeKey: "one" },
        removed: false,
      });
    }
    if (path.endsWith("/email_send_attempts"))
      return new Response(null, { status: 204 });
    if (path.endsWith("/messages/delta")) {
      deltas++;
      return Response.json({
        value: [],
        "@odata.deltaLink": `https://graph.microsoft.com/v1.0/users/${address}/mailFolders/inbox/messages/delta?$deltatoken=next`,
      });
    }
    if (path.endsWith("/mailFolders")) {
      inventories++;
      return Response.json({
        value: [{ id: "inbox", displayName: "Inbox", childFolderCount: 0 }],
      });
    }
    if (path.endsWith("/mailFolders/inbox")) {
      aliases++;
      if (inventoryRefreshFails) return new Response(null, { status: 503 });
      return Response.json({ id: "inbox", displayName: "Inbox" });
    }
    if (path.includes("/mailFolders/")) {
      aliases++;
      return new Response(null, { status: 404 });
    }
    if (path.endsWith("/send")) {
      sent++;
      return new Response(null, { status: 202 });
    }
    if (path.includes("/messages/due-"))
      return Response.json({
        id: path.split("/").at(-1),
        conversationId: "scheduled-thread",
        isDraft: true,
        changeKey: "one",
        toRecipients: [{ emailAddress: { address: "matt@altitutor.com" } }],
      });
    throw new Error(`Unexpected boundary: ${path}`);
  };
  const db = () => createClient<Database>("http://127.0.0.1:1", "fixture-key", {
    global: { fetch: fetchImpl },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const mailbox = createGraphMailbox({
    mailbox: {
      environment: "development",
      address,
      allowedRecipients: ["matt@altitutor.com"],
    },
    accessToken: "fixture-token",
    fetchImpl,
  });
  await expect(syncMailbox(db(), mailbox)).resolves.toMatchObject({
    pages: 1,
    scheduled: 1,
  });
  expect({ inventories, aliases }).toEqual({ inventories: 1, aliases: 6 });
  await expect(syncMailbox(db(), mailbox)).resolves.toMatchObject({
    pages: 1,
    scheduled: 1,
  });
  expect(deltas).toBe(2);
  expect(sent).toBe(2);
  expect({ inventories, aliases }).toEqual({ inventories: 1, aliases: 6 });

  currentInventory = null;
  inventoryRefreshFails = true;
  await expect(syncMailbox(db(), mailbox)).rejects.toThrow();
  expect(currentInventory).toBeNull();
  expect(sent).toBe(3);

  inventoryRefreshFails = false;
  await expect(syncMailbox(db(), mailbox)).resolves.toMatchObject({
    pages: 1,
    scheduled: 1,
  });
  expect({ inventories, deltas, sent }).toEqual({ inventories: 3, deltas: 3, sent: 4 });
});

const diagnosticKey = "a".repeat(64);
const release = "b".repeat(40);
const retryFolder = "synthetic-retry-folder";
const fixtureAddress = "admin@development.altitutor.com";

function retryFixture({
  inventory = [retryFolder],
  markedFolders = [],
  applyFault = () => undefined,
  markerStatus,
  onPage,
}: {
  inventory?: string[];
  markedFolders?: string[];
  applyFault?: (folder: string) => Error | number | undefined;
  markerStatus?: number;
  onPage?: (folder: string) => void;
} = {}) {
  const cursor = (folder: string, page: string) =>
    `https://graph.microsoft.com/v1.0/users/${fixtureAddress}/mailFolders/${folder}/messages/delta?$deltatoken=${page}`;
  const states = new Map([...new Set([...inventory, ...markedFolders])].map((folder) => [folder, {
    folder_id: folder,
    cursor_url: cursor(folder, "before"),
    last_error: markedFolders.includes(folder) ? "existing retry" : null,
  }]));
  const requests: string[] = [];
  const persisted: Array<{ id: string }> = [];
  const releases: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname;
    if (url.origin === "https://graph.microsoft.com" && path.endsWith("/messages/delta")) {
      const folder = path.split("/").at(-3)!;
      requests.push(String(input));
      onPage?.(folder);
      return Response.json({
        value: [{ id: "synthetic-private-message", conversationId: "synthetic-thread" }],
        "@odata.deltaLink": cursor(folder, "after"),
      });
    }
    if (url.origin !== "http://127.0.0.1:1") throw new Error("Unexpected transport");
    if (path.endsWith("/rpc/email_assert_mailbox")) return Response.json(fixtureAddress);
    if (path.endsWith("/rpc/email_claim_sync")) return Response.json(true);
    if (path.endsWith("/rpc/email_release_sync")) {
      releases.push(path);
      return Response.json(true);
    }
    if (path.endsWith("/rpc/email_claim_scheduled_sends") || path.endsWith("/email_operational_sends"))
      return Response.json([]);
    if (path.endsWith("/rpc/email_read_sync_folder_inventory")) return Response.json(inventory);
    if (path.endsWith("/email_sync_state") && init?.method === "POST") {
      if (markerStatus)
        return Response.json({ message: "synthetic-private-marker-error" }, { status: markerStatus });
      const marker = JSON.parse(String(init.body)) as { folder_id: string; last_error: string };
      Object.assign(states.get(marker.folder_id)!, marker);
      return new Response(null, { status: 204 });
    }
    if (path.endsWith("/email_sync_state")) return Response.json([...states.values()]);
    if (path.endsWith("/rpc/email_apply_sync_page")) {
      const page = JSON.parse(String(init?.body)) as {
        p_folder_id: string;
        p_expected_cursor: string;
        p_cursor: string;
        p_messages: Array<{ id: string }>;
      };
      const fault = applyFault(page.p_folder_id);
      if (fault instanceof Error) throw fault;
      if (fault) return Response.json({ message: "synthetic-private-apply-error" }, { status: fault });
      const state = states.get(page.p_folder_id)!;
      if (state.cursor_url !== page.p_expected_cursor) return Response.json(false);
      state.cursor_url = page.p_cursor;
      state.last_error = null;
      persisted.push(...page.p_messages);
      return Response.json(true);
    }
    throw new Error("Unexpected fake mailbox boundary");
  };
  const db = createClient<Database>("http://127.0.0.1:1", "fixture-key", {
    global: { fetch: fetchImpl },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const mailbox = createGraphMailbox({
    mailbox: { environment: "development", address: fixtureAddress, allowedRecipients: [] },
    accessToken: "fixture-token",
    fetchImpl,
  });
  return { sync: () => syncMailbox(db, mailbox), cursor, states, persisted, requests, releases };
}

describe("opt-in sync diagnostics", () => {
  beforeEach(() => {
    jest.mocked(getClient).mockReset();
    jest.replaceProperty(process, "env", {
      ...process.env,
      EMAIL_SYNC_DIAGNOSTIC_KEY: diagnosticKey,
      VERCEL_GIT_COMMIT_SHA: release,
    });
  });

  afterEach(() => jest.restoreAllMocks());

  it.each(["recording sink", "throwing sink", "throwing release lookup"])(
    "retries a failed page and persists it with a %s",
    async (mode) => {
      if (mode === "throwing release lookup") {
        delete process.env.VERCEL_GIT_COMMIT_SHA;
        jest.mocked(getClient).mockImplementation(() => { throw new Error("release unavailable"); });
      }
      const sink = jest.spyOn(console, "info").mockImplementation(() => {
        if (mode === "throwing sink") throw new Error("sink unavailable");
      });
      let fail = true;
      const f = retryFixture({ applyFault: () => fail ? new TypeError("synthetic-private-network-error") : undefined });

      await expect(f.sync()).resolves.toMatchObject({ pages: 1, imported: 0, errors: 1, more: true });
      expect(f.states.get(retryFolder)).toMatchObject({
        cursor_url: f.cursor(retryFolder, "before"),
        last_error: "Mailbox sync failed; retry to resume this folder.",
      });
      expect(f.persisted).toEqual([]);
      fail = false;
      await expect(f.sync()).resolves.toMatchObject({ pages: 1, imported: 1, errors: 0, more: false });
      expect(f.states.get(retryFolder)).toMatchObject({ cursor_url: f.cursor(retryFolder, "after"), last_error: null });
      expect(f.persisted.map(({ id }) => id)).toEqual(["synthetic-private-message"]);
      expect(f.requests).toEqual(Array(2).fill(f.cursor(retryFolder, "before")));
      expect(f.releases).toHaveLength(2);

      if (mode === "throwing release lookup") {
        expect(getClient).toHaveBeenCalledTimes(2);
        expect(sink).not.toHaveBeenCalled();
        return;
      }
      expect(sink).toHaveBeenCalledTimes(2);
      const [failed, recovered] = sink.mock.calls.map(([line]) => JSON.parse(line));
      expect(failed).toMatchObject({ release, stage: "page_apply", outcome: "failed", http_status: null });
      expect(recovered).toMatchObject({ release, folder: failed.folder, stage: "page_apply", outcome: "advanced" });
      expect(recovered.pass).not.toBe(failed.pass);
      expect(failed.folder).toMatch(/^[0-9a-f]{24}$/);
      const serialized = sink.mock.calls.flat().join("\n");
      for (const privateValue of [retryFolder, diagnosticKey, fixtureAddress, "https:", "deltatoken", "synthetic-private"])
        expect(serialized).not.toContain(privateValue);
    },
  );

  it("revisits every inventory retry when workers exhaust the queue", async () => {
    const sink = jest.spyOn(console, "info").mockImplementation(() => {});
    const f = retryFixture({ markedFolders: [retryFolder, "absent-retry-folder"] });

    await expect(f.sync()).resolves.toMatchObject({ pages: 1, imported: 1, errors: 0, more: false });
    expect(f.requests).toEqual([f.cursor(retryFolder, "before")]);
    expect(f.states.get(retryFolder)?.last_error).toBeNull();
    expect(f.states.get("absent-retry-folder")?.last_error).toBe("existing retry");
    const entries = sink.mock.calls.map(([line]) => JSON.parse(line));
    expect(entries).toEqual([
      expect.objectContaining({ stage: "page_apply", outcome: "advanced" }),
      expect.objectContaining({ stage: "schedule", outcome: "absent" }),
    ]);
  });

  it("defers a queued retry when workers reach the budget without errors", async () => {
    const sink = jest.spyOn(console, "info").mockImplementation(() => {});
    let now = Date.now();
    jest.spyOn(Date, "now").mockImplementation(() => now);
    const f = retryFixture({
      inventory: ["other-folder", retryFolder],
      markedFolders: [retryFolder],
      onPage: () => { now += 40_000; },
    });

    await expect(f.sync()).resolves.toMatchObject({ pages: 1, imported: 1, errors: 0, more: true });
    expect(f.requests).toEqual([f.cursor("other-folder", "before")]);
    expect(f.states.get(retryFolder)?.last_error).toBe("existing retry");
    expect(sink).toHaveBeenCalledTimes(1);
    expect(JSON.parse(sink.mock.calls[0][0])).toMatchObject({ stage: "schedule", outcome: "deferred" });
  });

  it.each([true, false])("classifies a queued retry when a peer fails (surviving budget stop: %s)", async (budget) => {
    const sink = jest.spyOn(console, "info").mockImplementation(() => {});
    let now = Date.now();
    jest.spyOn(Date, "now").mockImplementation(() => now);
    const f = retryFixture({
      inventory: ["failing-peer", "other-peer", retryFolder],
      markedFolders: [retryFolder, "absent-retry-folder"],
      applyFault: (folder) => folder === "failing-peer" || !budget ? 422 : undefined,
      markerStatus: 409,
      onPage: (folder) => { if (budget && folder === "other-peer") now += 40_000; },
    });

    await expect(f.sync()).rejects.toMatchObject({ message: "synthetic-private-marker-error" });
    expect(f.requests).toHaveLength(2);
    expect(f.persisted).toHaveLength(budget ? 1 : 0);
    expect(f.states.get(retryFolder)?.last_error).toBe("existing retry");
    expect(f.releases).toHaveLength(1);
    const entries = sink.mock.calls.map(([line]) => JSON.parse(line));
    expect(entries).toHaveLength(budget ? 3 : 4);
    expect(entries).toEqual(expect.arrayContaining([
      expect.objectContaining({ stage: "page_apply", outcome: "retry_marker_failed", http_status: 422, retry_marker_http_status: 409 }),
      expect.objectContaining({ stage: "schedule", outcome: budget ? "deferred" : "pass_failed" }),
      expect.objectContaining({ stage: "schedule", outcome: "absent" }),
    ]));
  });
});
