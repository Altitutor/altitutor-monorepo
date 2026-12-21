import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  isProfileSetupComplete,
  PROFILE_SETUP_COMPLETE_KEY,
} from "@/features/auth/lib/signup-profile";
import {
  isSignupOnboardingStep,
  requiresSignupPassword,
  type SignupIdentity,
  SIGNUP_STEP,
} from "@/features/signup-onboarding/lib/steps";
import type { SignupOnboardingStep } from "@/features/signup-onboarding/types";

export type StudentSignupRow = {
  ucat_signup_step: number | null;
  ucat_signup_completed_at: string | null;
  ucat_onboarding_completed_at: string | null;
  first_name: string | null;
  last_name: string | null;
};

export type StudentSignupPageRow = StudentSignupRow & {
  phone: string | null;
};

export type ResolvedSignupState = {
  step: SignupOnboardingStep;
  signupCompleted: boolean;
  planChoiceCompleted: boolean;
};

function clampStep(value: number | null | undefined): SignupOnboardingStep {
  if (value != null && isSignupOnboardingStep(value)) return value;
  return SIGNUP_STEP.DETAILS;
}

export function resolveSignupState(
  student: StudentSignupRow | null,
  user: SignupIdentity & { user_metadata?: Record<string, unknown> },
): ResolvedSignupState {
  const signupCompleted = Boolean(student?.ucat_signup_completed_at);
  const planChoiceCompleted = Boolean(student?.ucat_onboarding_completed_at);

  if (signupCompleted) {
    return {
      step: SIGNUP_STEP.PLAN,
      signupCompleted: true,
      planChoiceCompleted,
    };
  }

  const profileSetupComplete = isProfileSetupComplete(user.user_metadata);
  let step = clampStep(student?.ucat_signup_step);

  if (planChoiceCompleted) {
    step = SIGNUP_STEP.PLAN;
  } else if (
    profileSetupComplete &&
    !planChoiceCompleted &&
    step < SIGNUP_STEP.ACQUISITION_SOURCE
  ) {
    step = SIGNUP_STEP.ACQUISITION_SOURCE;
  } else if (
    student?.first_name?.trim() &&
    student?.last_name?.trim() &&
    !profileSetupComplete &&
    step < SIGNUP_STEP.PASSWORD
  ) {
    step = SIGNUP_STEP.PASSWORD;
  }

  if (step === SIGNUP_STEP.PASSWORD && !requiresSignupPassword(user)) {
    step = SIGNUP_STEP.ACQUISITION_SOURCE;
  }

  return {
    step,
    signupCompleted: false,
    planChoiceCompleted,
  };
}

export async function loadStudentSignupRow(
  userId: string,
): Promise<StudentSignupPageRow | null> {
  if (!supabaseAdmin) return null;

  const { data, error } = await supabaseAdmin
    .from("students")
    .select(
      "ucat_signup_step, ucat_signup_completed_at, ucat_onboarding_completed_at, first_name, last_name, phone",
    )
    .eq("user_id", userId)
    .maybeSingle();

  if (error || !data) return null;
  return data;
}

export async function resolveSignupStateForUser(
  user: SignupIdentity & {
    id: string;
    user_metadata?: Record<string, unknown>;
  },
): Promise<ResolvedSignupState> {
  const student = await loadStudentSignupRow(user.id);
  return resolveSignupState(student, user);
}

export { PROFILE_SETUP_COMPLETE_KEY };
