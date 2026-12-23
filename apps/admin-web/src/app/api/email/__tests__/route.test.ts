/** @jest-environment node */
import type { Database } from "@altitutor/shared";
import { createClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import { GET } from "../route";

const fixtureMailbox = "mailbox@example.invalid";
const fixtureStaff = {
  id: "fixture-staff",
  first_name: "Fixture",
  last_name: "Staff",
};

jest.mock("server-only", () => ({}));
jest.mock("@/features/email/server/config", () => ({
  getMailboxPolicy: () => ({
    address: fixtureMailbox,
    environment: "development",
    allowedRecipients: [],
  }),
}));
jest.mock("@/features/email/server/connection", () => ({
  mailboxConfigured: () => false,
}));
jest.mock("@/shared/lib/supabase/server-ssr", () => ({
  createClient: () => mockStaffClient,
}));
jest.mock("@/shared/lib/supabase/server", () => ({
  getServerSupabaseAdmin: () => mockAdminClient,
}));

const staffCheck = "/rest/v1/rpc/is_adminstaff_active";
const identityCheck = "/rest/v1/rpc/email_assert_mailbox";
const accessChecks = [
  ["POST", staffCheck],
  ["GET", "/rest/v1/staff"],
  ["POST", identityCheck],
];

function stubSupabase(identityResponse: Response): typeof fetch {
  return async (input, init) => {
    const path = new URL(String(input)).pathname;
    switch (path) {
      case staffCheck:
        return Response.json(true);
      case identityCheck:
        expect(init?.method).toBe("POST");
        expect(init?.body).toBe(JSON.stringify({ p_address: fixtureMailbox }));
        return identityResponse;
      case "/rest/v1/staff":
        return Response.json(
          new Headers(init?.headers).get("accept") ===
            "application/vnd.pgrst.object+json"
            ? fixtureStaff
            : [fixtureStaff],
        );
      case "/rest/v1/rpc/email_list_threads":
        return Response.json({ threads: [], hasMore: false });
      case "/rest/v1/rpc/email_sender_options":
      case "/rest/v1/email_folders":
      case "/rest/v1/email_sync_state":
      case "/rest/v1/email_templates":
      case "/rest/v1/email_signatures":
        return Response.json([]);
      default:
        throw new Error(`Unexpected fixture request: ${path}`);
    }
  };
}

let mockStaffClient: ReturnType<typeof createClient<Database>>;
let mockAdminClient: ReturnType<typeof createClient<Database>>;

async function requestMailbox(identityResponse: Response) {
  const upstream = jest.fn(stubSupabase(identityResponse));
  const options = { global: { fetch: upstream }, db: { retry: false } };
  mockStaffClient = createClient<Database>(
    "https://upstream.example.invalid",
    "fixture-key",
    options,
  );
  mockAdminClient = createClient<Database>(
    "https://upstream.example.invalid",
    "fixture-key",
    options,
  );
  jest.spyOn(mockStaffClient.auth, "getUser").mockResolvedValue({
    data: {
      user: {
        id: "fixture-user",
        app_metadata: {},
        user_metadata: {},
        aud: "authenticated",
        created_at: "",
      },
    },
    error: null,
  });
  const response = await GET(new NextRequest("http://localhost/api/email"));
  const calls = upstream.mock.calls.map(([url, init]) => [
    init?.method,
    new URL(String(url)).pathname,
  ]);
  return { response, calls };
}

it.each([
  ["an upstream HTTP 502", () => new Response("Bad Gateway", { status: 502 })],
  [
    "a different P0001 rejection",
    () => Response.json(
      { code: "P0001", message: "Unsupported mailbox identity" },
      { status: 400 },
    ),
  ],
  ["an empty verification result", () => Response.json(null)],
])("reports temporary verification unavailability for %s", async (_case, fixture) => {
  const { response, calls } = await requestMailbox(fixture());

  expect(calls).toEqual(accessChecks);
  expect(response.status).toBe(503);
  await expect(response.json()).resolves.toEqual({
    error: "Mailbox verification is temporarily unavailable. Try again shortly.",
  });
});

it("preserves the mismatch response for an explicit database rejection", async () => {
  const { response, calls } = await requestMailbox(
    Response.json(
      {
        code: "P0001",
        message:
          "Mailbox identity differs from the database binding. Use the matching database; existing mail was preserved.",
        details: null,
        hint: null,
      },
      { status: 400 },
    ),
  );

  expect(calls).toEqual(accessChecks);
  expect(response.status).toBe(503);
  await expect(response.json()).resolves.toEqual({
    error: "Mailbox configuration does not match this database. Existing mail was preserved.",
  });
});

it("loads the mailbox only after a healthy matching check", async () => {
  const { response, calls } = await requestMailbox(Response.json(fixtureMailbox));

  expect(calls.slice(0, accessChecks.length)).toEqual(accessChecks);
  expect(calls.slice(accessChecks.length)).toContainEqual([
    "POST",
    "/rest/v1/rpc/email_list_threads",
  ]);
  expect(response.status).toBe(200);
  await expect(response.json()).resolves.toMatchObject({
    currentStaffId: fixtureStaff.id,
    mailboxAddress: fixtureMailbox,
    threads: [],
  });
});
