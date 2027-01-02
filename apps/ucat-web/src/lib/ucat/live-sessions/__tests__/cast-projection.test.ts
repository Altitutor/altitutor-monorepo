/** @jest-environment node */
jest.mock("@/lib/ucat/live-sessions/signup-access", () => ({ liveSignupAccessFailure: async () => null }));
import { beginLiveCast, readLiveCastProjection } from "../cast-projection";

const mockGetUser = jest.fn();
const mockRpc = jest.fn();
jest.mock("@/lib/supabase/server", () => ({ getSupabaseServerClient: async () => ({ auth: { getUser: () => mockGetUser() } }) }));
jest.mock("@/lib/supabase/admin", () => ({ supabaseAdmin: { rpc: (...args: unknown[]) => mockRpc(...args) } }));

const sessionId = "a5980000-0000-4000-8000-000000000022";
const studentId = "10000000-0000-0000-0000-000000000001";
const input = { sessionId, generation: 2 };

beforeEach(() => {
  mockGetUser.mockReset(); mockRpc.mockReset();
  mockGetUser.mockResolvedValue({ data: { user: { id: studentId } }, error: null });
  mockRpc.mockResolvedValue({ data: { stem: "A stem", prompt: "A question", options: ["A", "B"] }, error: null });
});

it("DEV-598 binds presentation to the authenticated tutor rather than caller-supplied identity", async () => {
  const tutorId = "00000000-0000-4000-8000-000000000010";
  const blockId = "a5980000-0000-4000-8000-000000000023";
  const questionId = "a5980000-0000-4000-8000-000000000024";
  mockGetUser.mockResolvedValue({ data: { user: { id: tutorId } }, error: null });
  mockRpc.mockResolvedValue({ data: 1, error: null });
  const response = await beginLiveCast({ sessionId, blockId, questionId });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ generation: 1 });
  expect(mockRpc).toHaveBeenCalledWith("ucat_live_cast_begin", { p_actor_user_id: tutorId, p_session_id: sessionId, p_block_id: blockId, p_question_id: questionId });
  expect((await beginLiveCast({ sessionId, blockId, questionId, actor: studentId })).status).toBe(400);
  mockRpc.mockResolvedValue({ data: null, error: { code: "42501" } });
  expect((await beginLiveCast({ sessionId, blockId, questionId })).status).toBe(403);
});

it("DEV-598 binds the cast projection to the authenticated student and session", async () => {
  const response = await readLiveCastProjection(input);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(await response.json()).toEqual({ stem: "A stem", prompt: "A question", options: ["A", "B"] });
  expect(mockRpc).toHaveBeenCalledWith("ucat_live_cast_projection", { p_actor_user_id: studentId, p_session_id: sessionId, p_generation: 2 });
  expect((await readLiveCastProjection({ ...input, actor: "another-user" })).status).toBe(400);
});

it("DEV-598 denies anonymous, removed and stale cast readers and rejects unexpected private fields", async () => {
  mockGetUser.mockResolvedValueOnce({ data: { user: null }, error: null });
  expect((await readLiveCastProjection(input)).status).toBe(401);
  expect(mockRpc).not.toHaveBeenCalled();
  mockRpc.mockResolvedValueOnce({ data: null, error: { code: "42501" } });
  expect((await readLiveCastProjection(input)).status).toBe(403);
  mockRpc.mockResolvedValueOnce({ data: null, error: { code: "PT409" } });
  expect((await readLiveCastProjection(input)).status).toBe(409);
  mockRpc.mockResolvedValueOnce({ data: { stem: "A stem", prompt: "A question", options: [], explanation: "private" }, error: null });
  expect((await readLiveCastProjection(input)).status).toBe(500);
});
