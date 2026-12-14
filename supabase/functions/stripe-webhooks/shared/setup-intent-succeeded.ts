import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import type Stripe from "npm:stripe@16.6.0";
import {
  buildStudentPaymentMethodInsert,
  persistStudentPaymentMethod,
  stripeId,
} from "../../_shared/student-payment-method.ts";
import { maybeQualifyPaidUcatReferral } from "./ucat-referral-rewards.ts";

async function completeReceipt(
  supabase: SupabaseClient,
  eventId: string,
  errorMessage: string | null = null,
): Promise<Response> {
  const { count, error } = await supabase
    .from("stripe_webhook_events")
    .update(
      {
        processed: true,
        processed_at: new Date().toISOString(),
        error_message: errorMessage,
      },
      { count: "exact" },
    )
    .eq("stripe_event_id", eventId);
  if (error || count !== 1) {
    throw new Error("setup_intent_receipt_update_failed");
  }
  return Response.json({ received: true });
}

export async function handleSetupIntentSucceeded({
  supabase,
  stripe,
  eventId,
  setupIntent,
  captureException,
}: {
  supabase: SupabaseClient;
  stripe: Stripe;
  eventId: string;
  setupIntent: Pick<
    Stripe.SetupIntent,
    "customer" | "metadata" | "payment_method"
  >;
  captureException: (error: unknown) => void;
}): Promise<Response> {
  try {
    const paymentMethodId = stripeId(setupIntent.payment_method);
    const customerId = stripeId(setupIntent.customer);
    const originalStudentId = setupIntent.metadata?.student_id;
    const { data: resolvedStudentId, error: resolveError } = originalStudentId
      ? await supabase.rpc("resolve_merged_student_id", {
        p_student_id: originalStudentId,
      })
      : { data: null, error: null };
    if (resolveError) throw resolveError;
    const studentId = resolvedStudentId as string | null;

    if (!paymentMethodId || !customerId) {
      return await completeReceipt(
        supabase,
        eventId,
        "Missing payment_method or customer",
      );
    }

    if (!studentId) {
      return await completeReceipt(supabase, eventId);
    }

    const { data: billing, error: billingError } = await supabase
      .from("students_billing")
      .select("stripe_customer_id")
      .eq("student_id", studentId)
      .maybeSingle();
    if (billingError) throw new Error("setup_intent_billing_lookup_failed");

    if (billing?.stripe_customer_id !== customerId) {
      const { data: historicalCustomer, error: historyError } = await supabase
        .from("student_billing_customer_history")
        .select("student_id")
        .eq("stripe_customer_id", customerId)
        .maybeSingle();
      if (historyError) {
        throw new Error("setup_intent_customer_history_lookup_failed");
      }
      if (historicalCustomer?.student_id === studentId) {
        return await completeReceipt(
          supabase,
          eventId,
          "Saved card belongs to a historical merged customer",
        );
      }
      throw new Error(
        billing?.stripe_customer_id
          ? "setup_intent_customer_mismatch"
          : "setup_intent_billing_not_initialized",
      );
    }

    // A delayed setup event can arrive after the card has been detached.
    const pm = await stripe.paymentMethods.retrieve(paymentMethodId);
    const attachedCustomerId = stripeId(pm.customer);
    if (pm.customer !== null && !attachedCustomerId) {
      throw new Error("setup_intent_attachment_unconfirmed");
    }
    if (attachedCustomerId !== customerId) {
      return await completeReceipt(
        supabase,
        eventId,
        "Payment method is no longer attached to the SetupIntent customer",
      );
    }
    const card = pm.card;

    const { data: existingMethods, error: queryErr } = await supabase
      .from("student_payment_methods")
      .select("stripe_payment_method_id")
      .eq("student_id", studentId);
    if (queryErr) throw new Error("payment_query_failed");

    if (
      !existingMethods?.some((method) =>
        method.stripe_payment_method_id === paymentMethodId
      )
    ) {
      const result = await persistStudentPaymentMethod(
        supabase,
        buildStudentPaymentMethodInsert({
          studentId,
          paymentMethodId,
          isDefault: !existingMethods?.length,
          card,
        }),
      );
      if (!result.persisted) throw new Error(result.code);
    }

    try {
      const { data: trialSubscription } = await supabase
        .from("student_subscriptions")
        .select("stripe_subscription_id")
        .eq("student_id", studentId)
        .eq("status", "trialing")
        .maybeSingle();
      if (trialSubscription?.stripe_subscription_id) {
        await maybeQualifyPaidUcatReferral({
          supabase,
          stripe,
          referredStudentId: studentId,
          subscriptionId: trialSubscription.stripe_subscription_id,
          customerId,
          currentFingerprint: card?.fingerprint || null,
        });
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error(
        "[webhook] setup_intent referral qualification failed:",
        msg,
      );
    }

    return await completeReceipt(supabase, eventId);
  } catch (error) {
    captureException(error);
    const message = error instanceof Error ? error.message : String(error);
    console.error("[webhook] setup_intent handler error:", message);

    // A concurrent delivery may already have confirmed persistence.
    await supabase
      .from("stripe_webhook_events")
      .update({ error_message: message })
      .eq("stripe_event_id", eventId)
      .eq("processed", false);

    return Response.json({ error: "handler_error" }, { status: 500 });
  }
}
