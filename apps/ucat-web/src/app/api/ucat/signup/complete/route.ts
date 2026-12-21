import { NextRequest, NextResponse } from "next/server";
import type { Database } from "@altitutor/shared";
import { validateOptionalPhoneE164 } from "@altitutor/ui";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  requiresSignupPassword,
  SIGNUP_STEP,
} from "@/features/signup-onboarding/lib/steps";
import { isSupportedIanaTimeZone } from "@/lib/supported-timezones";
import {
  captureUcatReferral,
  pendingReferralCodeFromUser,
} from "@/lib/ucat/referrals/capture-referral";
import {
  UCAT_SIGNUP_CONSENT_VERSION,
  UCAT_SIGNUP_CONSENT_WORDING,
} from "@/features/communications/lib/communication-preferences";

type StudentUpdate = Database["public"]["Tables"]["students"]["Update"];
type StudentInsert = Database["public"]["Tables"]["students"]["Insert"];

function dbErrorMessage(message: string): string {
  if (message.includes("User has an active staff record")) {
    return "This email is already linked to an Altitutor staff account. Please use a different email address for your student account.";
  }
  if (message.includes("Invalid phone number format")) {
    return "Please enter a valid Australian mobile number.";
  }
  if (
    message.includes("ucat_signup_step") &&
    message.includes("does not exist")
  ) {
    return "Database update pending — please wait a minute and try again.";
  }
  if (process.env.NODE_ENV === "development") {
    return message;
  }
  return "Failed to save your details. Please try again.";
}

function studentWriteErrorResponse(message: string) {
  const body = message.includes("already associated with")
    ? {
        code: "PHONE_NOT_SAVED",
        error: "We couldn’t save this phone number. Try another number or leave it blank.",
      }
    : { error: dbErrorMessage(message) };
  return NextResponse.json(body, { status: 400 });
}

function omitSignupStep<T extends { ucat_signup_step?: number }>(
  payload: T,
): Omit<T, "ucat_signup_step"> {
  const next = { ...payload };
  delete next.ucat_signup_step;
  return next;
}

async function updateStudentWithSignupStepFallback(
  studentId: string,
  payload: StudentUpdate,
): Promise<{ error: { message: string } | null }> {
  let result = await supabaseAdmin!
    .from("students")
    .update(payload)
    .eq("id", studentId);

  if (
    result.error &&
    payload.ucat_signup_step !== undefined &&
    result.error.message.includes("ucat_signup_step") &&
    result.error.message.includes("does not exist")
  ) {
    result = await supabaseAdmin!
      .from("students")
      .update(omitSignupStep(payload))
      .eq("id", studentId);
  }

  return { error: result.error };
}

async function insertStudentWithSignupStepFallback(
  payload: StudentInsert,
): Promise<{ error: { message: string } | null }> {
  let result = await supabaseAdmin!.from("students").insert(payload);

  if (
    result.error &&
    payload.ucat_signup_step !== undefined &&
    result.error.message.includes("ucat_signup_step") &&
    result.error.message.includes("does not exist")
  ) {
    result = await supabaseAdmin!
      .from("students")
      .insert(omitSignupStep(payload));
  }

  return { error: result.error };
}

/**
 * POST /api/ucat/signup/complete
 * Called from the signup flow page after email confirmation.
 * Creates (or updates) the student record for the authenticated user.
 */
export async function POST(request: NextRequest) {
  if (!supabaseAdmin) {
    return NextResponse.json(
      { error: "Server not configured" },
      { status: 500 },
    );
  }

  const supabase = await getSupabaseServerClient();

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: {
    firstName: string;
    lastName: string;
    phone?: string;
    timezone?: string;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const firstName = body.firstName?.trim();
  const lastName = body.lastName?.trim();
  const timezone = body.timezone?.trim();
  const hasPhoneField = Object.prototype.hasOwnProperty.call(body, "phone");

  if (!firstName || !lastName) {
    return NextResponse.json(
      { error: "First name and last name are required" },
      { status: 400 },
    );
  }

  if (timezone && !isSupportedIanaTimeZone(timezone)) {
    return NextResponse.json({ error: "Invalid timezone" }, { status: 400 });
  }

  let normalizedPhone: string | null | undefined;
  if (hasPhoneField) {
    const phoneResult = validateOptionalPhoneE164(body.phone);
    if (phoneResult.error) {
      return NextResponse.json({ error: phoneResult.error }, { status: 400 });
    }
    normalizedPhone = phoneResult.phone;
  }

  const email = user.email?.trim().toLowerCase();
  if (!email) {
    return NextResponse.json({ error: "No email on account" }, { status: 400 });
  }

  const profileUpdate: {
    first_name: string;
    last_name: string;
    updated_at: string;
    phone?: string | null;
    timezone?: string;
  } = {
    first_name: firstName,
    last_name: lastName,
    updated_at: new Date().toISOString(),
  };

  if (hasPhoneField) {
    profileUpdate.phone = normalizedPhone ?? null;
  }
  if (timezone) {
    profileUpdate.timezone = timezone;
  }

  const nextStep = requiresSignupPassword(user)
    ? SIGNUP_STEP.PASSWORD
    : SIGNUP_STEP.ACQUISITION_SOURCE;

  // Check if a student record already exists for this user
  let studentId: string;
  const { data: existing } = await supabaseAdmin
    .from("students")
    .select("id")
    .eq("user_id", user.id)
    .maybeSingle();

  if (existing) {
    const { error: updateError } = await updateStudentWithSignupStepFallback(
      existing.id,
      { ...profileUpdate, ucat_signup_step: nextStep },
    );

    if (updateError) {
      console.error("[signup complete] Failed to update student:", updateError);
      return studentWriteErrorResponse(updateError.message);
    }
    studentId = existing.id;
  } else {
    // Check if a student with this email already exists (e.g. from invite)
    const { data: byEmail } = await supabaseAdmin
      .from("students")
      .select("id")
      .ilike("email", email)
      .maybeSingle();

    if (byEmail) {
      const { error: linkError } = await updateStudentWithSignupStepFallback(
        byEmail.id,
        {
          user_id: user.id,
          ...profileUpdate,
          ucat_signup_step: nextStep,
        },
      );

      if (linkError) {
        console.error("[signup complete] Failed to link student:", linkError);
        return studentWriteErrorResponse(linkError.message);
      }
      studentId = byEmail.id;
    } else {
      const newStudentId = crypto.randomUUID();
      const { error: insertError } = await insertStudentWithSignupStepFallback({
        id: newStudentId,
        user_id: user.id,
        email,
        first_name: firstName,
        last_name: lastName,
        phone: hasPhoneField ? (normalizedPhone ?? null) : null,
        // Altitutor UCAT profile creation does not establish an in-person relationship.
        status: null,
        timezone: timezone ?? "Australia/Adelaide",
        ucat_signup_step: nextStep,
      });

      if (insertError) {
        console.error(
          "[signup complete] Failed to create student:",
          insertError,
        );
        return studentWriteErrorResponse(insertError.message);
      }
      studentId = newStudentId;
    }
  }

  const [{ error: newsletterError }] = await Promise.all([
    supabaseAdmin
      .from("newsletter_subscribers")
      .update({
        auth_user_id: user.id,
        student_id: studentId,
        updated_at: new Date().toISOString(),
      })
      .ilike("email", email)
      .is("student_id", null),
    supabase.auth.updateUser({
      data: {
        first_name: firstName,
        last_name: lastName,
        pending_newsletter_opt_in: null,
      },
    }),
  ]);

  if (newsletterError) {
    console.warn(
      "[signup complete] Failed to link newsletter subscriber:",
      newsletterError,
    );
  }

  const { data: verifiedConsent } = await supabaseAdmin
    .from("newsletter_subscribers")
    .select("consent_verified_at, unsubscribed_at")
    .eq("auth_user_id", user.id)
    .not("consent_verified_at", "is", null)
    .is("unsubscribed_at", null)
    .maybeSingle();

  // Default opt-in for account holders (inferred consent). Subscribe may have
  // already run; still initialise preferences here so student creation cannot
  // race past topic flags.
  const now = new Date().toISOString();
  if (!verifiedConsent) {
    const { error: subscriberError } = await supabaseAdmin
      .from("newsletter_subscribers")
      .upsert(
        {
          auth_user_id: user.id,
          email,
          source: "ucat_signup_complete",
          student_id: studentId,
          subscribed_at: now,
          unsubscribed_at: null,
          consent_version: UCAT_SIGNUP_CONSENT_VERSION,
          consent_wording: UCAT_SIGNUP_CONSENT_WORDING,
          consent_verified_at: now,
          resend_audience_synced_at: null,
          updated_at: now,
        },
        { onConflict: "email" },
      );
    if (subscriberError) {
      console.warn(
        "[signup complete] Failed to create newsletter subscriber:",
        subscriberError,
      );
    }
  }

  const { error: preferencesError } = await supabaseAdmin
    .from("ucat_communication_preferences")
    .upsert({
      student_id: studentId,
      weekly_progress_and_guidance: true,
      lessons_and_tips: true,
      product_news: true,
      offers_and_referrals: true,
      updated_at: now,
    });
  if (preferencesError) {
    console.warn(
      "[signup complete] Failed to initialise communication preferences:",
      preferencesError,
    );
  }
  await captureUcatReferral(studentId, pendingReferralCodeFromUser(user));
  return NextResponse.json({ success: true });
}
