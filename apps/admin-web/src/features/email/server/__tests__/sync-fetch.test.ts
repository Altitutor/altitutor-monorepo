/** @jest-environment node */
import { createClient } from "@supabase/supabase-js";
import { fetchMailboxSync } from "../sync-fetch";

jest.mock("server-only", () => ({}));

const origin = "https://synthetic.invalid";
const rpc = `${origin}/rest/v1/rpc`;

beforeEach(() => {
  jest.replaceProperty(process, "env", {
    ...process.env,
    NEXT_PUBLIC_SUPABASE_URL: origin,
  });
});

afterEach(() => jest.restoreAllMocks());

it.each([
  ["email_reconcile_sync_folder_inventory", "Mailbox folder inventory reconciliation", 502],
  ["email_release_sync", "Mailbox sync lease release", 503],
])("normalizes HTML failures from %s using the response status", async (name, operation, status) => {
  const cancel = jest.fn();
  const gatewayResponse = new Response(new ReadableStream({ cancel }), {
    status,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
  const upstreamFetch = jest.spyOn(globalThis, "fetch").mockResolvedValue(gatewayResponse);
  const request = new Request(`${rpc}/${name}`, { method: "POST" });

  const response = await fetchMailboxSync(request);

  expect(upstreamFetch).toHaveBeenCalledTimes(1);
  expect(upstreamFetch).toHaveBeenCalledWith(request, undefined);
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(response.status).toBe(status);
  await expect(response.json()).resolves.toEqual({
    code: "MAILBOX_SYNC_GATEWAY_HTML",
    message: `${operation} received an HTML response (HTTP ${status}).`,
    details: null,
    hint: null,
  });
});

it.each([
  ["email_reconcile_sync_folder_inventory", "  https://synthetic.invalid/proxy/db  "],
  ["email_release_sync", "https://synthetic.invalid/proxy/db/"],
])("normalizes %s through the SDK's configured proxy path", async (name, base) => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = base;
  const upstreamFetch = jest.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response("synthetic gateway page", { status: 502, headers: { "content-type": "text/html" } }),
  );
  const db = createClient(base, "synthetic-key", {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { fetch: fetchMailboxSync },
  });

  const result = await db.rpc(name);

  expect(upstreamFetch).toHaveBeenCalledTimes(1);
  expect(String(upstreamFetch.mock.calls[0][0])).toBe(`${origin}/proxy/db/rest/v1/rpc/${name}`);
  expect(result).toMatchObject({ status: 502, error: { code: "MAILBOX_SYNC_GATEWAY_HTML" } });
});

it.each([
  ["https://other.invalid/proxy/db/rest/v1/rpc/email_release_sync"],
  [`${origin}/rest/v1/rpc/email_release_sync`],
  [`${origin}/other/rest/v1/rpc/email_release_sync`],
  [`${origin}/proxy/db/rest/v1/rpc/email_release_sync/extra`],
  [`${origin}/proxy/db/rest/v1/rpc/email_apply_sync_page`],
])("preserves HTML outside the configured RPC URLs at %s", async (url) => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = `${origin}/proxy/db`;
  const upstream = new Response("synthetic gateway page", { status: 502, headers: { "content-type": "text/html" } });
  jest.spyOn(globalThis, "fetch").mockResolvedValue(upstream);

  await expect(fetchMailboxSync(url, { method: "POST" })).resolves.toBe(upstream);
});

it.each([
  "https://other.invalid/rest/v1/rpc/email_release_sync",
  `${origin}/edge/error`,
])("preserves HTML if the targeted request was redirected to %s", async (url) => {
  const upstream = new Response("synthetic gateway page", { status: 502, headers: { "content-type": "text/html" } });
  jest.spyOn(upstream, "url", "get").mockReturnValue(url);
  jest.spyOn(globalThis, "fetch").mockResolvedValue(upstream);

  await expect(fetchMailboxSync(`${rpc}/email_release_sync`, { method: "POST" })).resolves.toBe(upstream);
});

it.each([
  ["email_release_sync", 503, "application/json"],
  ["email_apply_sync_page", 503, "text/html"],
  ["email_reconcile_sync_folder_inventory", 200, "application/json"],
  ["email_reconcile_sync_folder_inventory", 403, "text/html"],
])("preserves the original %s response with status %i and media type %s", async (name, status, mediaType) => {
  const upstream = new Response(null, { status, headers: { "content-type": mediaType } });
  jest.spyOn(globalThis, "fetch").mockResolvedValue(upstream);

  await expect(fetchMailboxSync(`${rpc}/${name}`, { method: "POST" })).resolves.toBe(upstream);
});
