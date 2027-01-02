/** @jest-environment node */
import { liveSignupAccessFailure } from "../signup-access";

const mockResolve = jest.fn();
jest.mock("@/features/auth/server/portal-access", () => ({ resolveUcatPortalAccess: (...args: unknown[]) => mockResolve(...args) }));
const student = "10000000-0000-0000-0000-000000000001";

beforeEach(() => mockResolve.mockReset());

it("DEV-598 fails closed when the signup access dependency is unavailable", async () => {
  mockResolve.mockResolvedValue({ status: "unavailable" });
  const response = await liveSignupAccessFailure(student);
  expect(response?.status).toBe(503);
  expect(await response?.json()).toEqual({ error: "Account access unavailable" });
});

it("DEV-598 refuses a staff account or a different actor before live entry", async () => {
  mockResolve.mockResolvedValueOnce({ status: "allowed", userId: student, access: { activeStaffRole: "TUTOR", signupCompleted: true } });
  expect((await liveSignupAccessFailure(student))?.status).toBe(403);
  mockResolve.mockResolvedValueOnce({ status: "allowed", userId: "10000000-0000-0000-0000-000000000003", access: { activeStaffRole: null, signupCompleted: true } });
  expect((await liveSignupAccessFailure(student))?.status).toBe(403);
});
