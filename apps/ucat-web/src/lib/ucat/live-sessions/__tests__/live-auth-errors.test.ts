/** @jest-environment node */
import { AuthRetryableFetchError, AuthSessionMissingError } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import { GET as onlineSnapshot } from "@/app/api/ucat/live-sessions/[sessionId]/online-cast/route";
import { GET as onlineFile } from "@/app/api/ucat/live-sessions/[sessionId]/online-cast/file/route";
import { GET as moduleFile } from "@/app/api/ucat/live-sessions/[sessionId]/module-file/route";
import { POST as trainerAttempt } from "@/app/api/ucat/live-sessions/[sessionId]/trainer-attempt/route";
import { beginLiveCast, readLiveCastProjection } from "../cast-projection";

const mockGetUser = jest.fn();
const mockSignupAccess = jest.fn();
const mockRpc = jest.fn();
jest.mock("@/lib/supabase/server", () => ({ getSupabaseServerClient: async () => ({ auth: { getUser: () => mockGetUser() } }) }));
jest.mock("@/lib/supabase/admin", () => ({ supabaseAdmin: { rpc: (...args: unknown[]) => mockRpc(...args) } }));
jest.mock("@/lib/ucat/live-sessions/signup-access", () => ({ liveSignupAccessFailure: (...args: unknown[]) => mockSignupAccess(...args) }));
jest.mock("@vercel/functions", () => ({ waitUntil: jest.fn() }));

const sessionId = "a5980000-0000-4000-8000-000000000072";
const blockId = "a5980000-0000-4000-8000-000000000073";
const questionId = "a5980000-0000-4000-8000-000000000074";
const params = { params: Promise.resolve({ sessionId }) };
const url = `http://localhost/api/ucat/live-sessions/${sessionId}`;
const operations = [
  ["online snapshot", () => onlineSnapshot(new Request(`${url}/online-cast`), params)],
  ["online PDF", () => onlineFile(new NextRequest(`${url}/online-cast/file?generation=1`), params)],
  ["lesson file", () => moduleFile(new NextRequest(`${url}/module-file?blockId=${blockId}&moduleBlockId=${questionId}`), params)],
  ["trainer attempt", () => trainerAttempt(new Request(`${url}/trainer-attempt`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ command: "start", blockId }) }), params)],
  ["in-person cast start", () => beginLiveCast({ sessionId, blockId, questionId })],
  ["in-person cast projection", () => readLiveCastProjection({ sessionId, generation: 1 })],
] as const;

beforeEach(() => {
  mockGetUser.mockReset();
  mockSignupAccess.mockReset();
  mockRpc.mockReset();
});

describe.each(operations)("DEV-598 %s authentication", (_name, invoke) => {
  it("returns a retryable service failure without reading session data when Auth is unavailable", async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: new AuthRetryableFetchError("Auth service unavailable", 503) });
    expect((await invoke()).status).toBe(503);
    expect(mockSignupAccess).not.toHaveBeenCalled();
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it("still denies a browser without a session", async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: new AuthSessionMissingError() });
    expect((await invoke()).status).toBe(401);
    expect(mockSignupAccess).not.toHaveBeenCalled();
    expect(mockRpc).not.toHaveBeenCalled();
  });
});
