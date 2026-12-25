/** @jest-environment node */
import { fetchMailboxSync } from "../sync-fetch";

jest.mock("server-only", () => ({}));

const rpc = "https://synthetic.invalid/rest/v1/rpc";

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
  ["email_release_sync", 503, "application/json"],
  ["email_apply_sync_page", 503, "text/html"],
  ["email_reconcile_sync_folder_inventory", 200, "application/json"],
  ["email_reconcile_sync_folder_inventory", 403, "text/html"],
])("preserves the original %s response with status %i and media type %s", async (name, status, mediaType) => {
  const upstream = new Response(null, { status, headers: { "content-type": mediaType } });
  jest.spyOn(globalThis, "fetch").mockResolvedValue(upstream);

  await expect(fetchMailboxSync(`${rpc}/${name}`, { method: "POST" })).resolves.toBe(upstream);
});
