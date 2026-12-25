import "server-only";

export const fetchMailboxSync: typeof fetch = async (input, init) => {
  const response = await fetch(input, init);
  const mediaType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (response.status < 500 || mediaType !== "text/html") return response;

  const { pathname } = new URL(input instanceof Request ? input.url : input);
  let operation: string;
  switch (pathname) {
    case "/rest/v1/rpc/email_reconcile_sync_folder_inventory":
      operation = "Mailbox folder inventory reconciliation";
      break;
    case "/rest/v1/rpc/email_release_sync":
      operation = "Mailbox sync lease release";
      break;
    default:
      return response;
  }

  // PostgREST uses the body of a failed non-JSON response as its error message.
  // Replace the gateway page before the Supabase integration can report it.
  void response.body?.cancel().catch(() => {});
  return Response.json(
    {
      code: "MAILBOX_SYNC_GATEWAY_HTML",
      message: `${operation} received an HTML response (HTTP ${response.status}).`,
      details: null,
      hint: null,
    },
    { status: response.status },
  );
};
