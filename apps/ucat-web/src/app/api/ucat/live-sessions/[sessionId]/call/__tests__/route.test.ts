/** @jest-environment node */
jest.mock("@/lib/ucat/live-sessions/signup-access", () => ({ liveSignupAccessFailure: async () => null }));
import { GET, POST } from "../route";

const mockUser = jest.fn();
const mockIssue = jest.fn();
const mockMode = jest.fn();
jest.mock("@/lib/supabase/server", () => ({ getSupabaseServerClient: async () => ({ auth: { getUser: mockUser } }) }));
jest.mock("@/lib/supabase/admin", () => ({ supabaseAdmin: { rpc: (...args: unknown[]) => mockMode(...args) } }));
jest.mock("@altitutor/shared/ucat/live-sessions/server", () => ({ issueUcatCallTicket: (...args: unknown[]) => mockIssue(...args) }));
const context = { params: Promise.resolve({ sessionId: "50000000-0000-0000-0000-000000000005" }) };
const request = (method = "POST") => new Request("https://localhost/api/ucat/live-sessions/50000000-0000-0000-0000-000000000005/call", { method });
const env = process.env;
beforeEach(() => { jest.clearAllMocks(); process.env = { ...env, UCAT_DAILY_API_KEY: "fixture-key" }; mockUser.mockResolvedValue({ data: { user: { id: "10000000-0000-0000-0000-000000000001" } }, error: null }); });
afterAll(() => { process.env = env; });
it("DEV-598 requests a private call ticket as the authenticated student", async () => {
  mockIssue.mockResolvedValue({ url: "https://fixture.daily.co/ucat-workshop", token: "fixture-token" });
  const response = await POST(request(), context);
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(mockIssue).toHaveBeenCalledWith({ rpc: expect.any(Function) }, "fixture-key", "50000000-0000-0000-0000-000000000005", { userId: "10000000-0000-0000-0000-000000000001", role: "student" });
});
it("DEV-598 denies an unauthenticated call request before issuing a ticket", async () => {
  mockUser.mockResolvedValue({ data: { user: null }, error: null });
  expect((await POST(request(), context)).status).toBe(401);
  expect(mockIssue).not.toHaveBeenCalled();
});
it("DEV-598 reads in-person mode without a video ticket or provider key", async () => {
  delete process.env.UCAT_DAILY_API_KEY;
  mockMode.mockResolvedValue({ data: { online: false, participants: [] }, error: null });
  const response = await GET(request("GET"), context);
  expect(await response.json()).toEqual({ online: false, participants: [] });
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(mockMode).toHaveBeenCalledWith("ucat_live_call_status", { p_actor_user_id: "10000000-0000-0000-0000-000000000001", p_session_id: "50000000-0000-0000-0000-000000000005", p_role: "student" });
  expect(mockIssue).not.toHaveBeenCalled();
});
it("DEV-598 does not expose mode for a student denied by session authorization", async () => {
  mockMode.mockResolvedValue({ data: null, error: { code: "42501" } });
  const response = await GET(request("GET"), context);
  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({ error: "Forbidden" });
});
it("DEV-598 distinguishes an ended call from a temporary mode failure", async () => {
  mockMode.mockResolvedValueOnce({ data: null, error: { code: "PT409" } }).mockResolvedValueOnce({ data: null, error: { code: "08006" } });
  expect((await GET(request("GET"), context)).status).toBe(409);
  expect((await GET(request("GET"), context)).status).toBe(503);
});
it("DEV-598 treats unavailable student authentication as temporary", async () => {
  mockUser.mockResolvedValue({ data: { user: null }, error: { name: "AuthRetryableFetchError" } });
  expect((await GET(request("GET"), context)).status).toBe(503);
  expect(mockMode).not.toHaveBeenCalled();
});
it("DEV-598 does not expose provider errors", async () => {
  mockIssue.mockRejectedValue(new Error("fixture private detail"));
  const response = await POST(request(), context);
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: "Session call unavailable" });
});
