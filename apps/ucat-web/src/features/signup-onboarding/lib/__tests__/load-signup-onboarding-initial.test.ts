/** @jest-environment node */

import { supabaseAdmin } from "@/lib/supabase/admin";
import { loadSignupOnboardingPageData } from "../load-signup-onboarding-initial";
import { SIGNUP_STEP } from "../steps";

jest.mock("@/lib/supabase/admin", () => ({
  supabaseAdmin: { from: jest.fn() },
}));

describe("resuming verified signup", () => {
  it.each([
    ["apple", SIGNUP_STEP.PASSWORD, SIGNUP_STEP.ACQUISITION_SOURCE, false],
    ["apple", SIGNUP_STEP.DETAILS, SIGNUP_STEP.DETAILS, false],
    ["email", SIGNUP_STEP.PASSWORD, SIGNUP_STEP.PASSWORD, false],
    ["email", SIGNUP_STEP.PASSWORD, SIGNUP_STEP.ACQUISITION_SOURCE, true],
  ])(
    "resumes %s at step %d as step %d (linked Apple: %s)",
    async (provider, storedStep, step, linkedApple) => {
      jest.mocked(supabaseAdmin!.from).mockReturnValue({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data:
                storedStep === SIGNUP_STEP.DETAILS
                  ? null
                  : {
                      ucat_signup_step: storedStep,
                      ucat_signup_completed_at: null,
                      ucat_onboarding_completed_at: null,
                      first_name: "Taylor",
                      last_name: "Tester",
                    },
            }),
          }),
        }),
      } as never);

      const user = {
        id: "user-1",
        app_metadata: { provider },
        user_metadata: { provider: "apple" },
        identities: linkedApple
          ? [
              {
                id: "apple-subject",
                identity_id: "apple-identity",
                user_id: "user-1",
                provider: "apple",
              },
            ]
          : [],
      };
      const { initial, state } = await loadSignupOnboardingPageData(user);
      expect(state.step).toBe(step);
      expect(initial.passwordRequired).toBe(
        provider !== "apple" && !linkedApple,
      );
    },
  );
});
