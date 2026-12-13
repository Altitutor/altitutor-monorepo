import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";

/**
 * `processed` controls acknowledgement and duplicate handling. The optional
 * timestamp is narrower evidence used to expire raw bodies.
 */
export async function markStripeWebhookProcessed(
  supabase: SupabaseClient,
  eventId: string,
  { insertedReceipt, businessCompleted }: {
    insertedReceipt: boolean;
    businessCompleted: boolean;
  },
): Promise<void> {
  const processedAt = new Date().toISOString();
  const acknowledgement = { processed: true, processed_at: processedAt };

  let clearCompletion = !insertedReceipt;
  if (insertedReceipt && businessCompleted) {
    // PostgreSQL preserves microseconds. Reserve a nonzero microsecond for
    // proof so a millisecond-precision acknowledgement cannot match it, even
    // when an overlapping attempt cannot explicitly clear the prior proof.
    const businessCompletedAt = `${processedAt.slice(0, -1)}001Z`;
    const { count, error } = await supabase
      .from("stripe_webhook_events")
      .update(
        {
          ...acknowledgement,
          processed_at: businessCompletedAt,
          business_completed_at: businessCompletedAt,
        },
        { count: "exact" },
      )
      .eq("stripe_event_id", eventId)
      .eq("processed", false)
      .is("error_message", null);
    if (!error && count === 1) return;
    clearCompletion = !error;
    if (error) {
      console.error(
        "[webhook] Could not record business completion:",
        error.code,
      );
    }
  }

  if (clearCompletion) {
    // Another attempt may have overlapped. Preserve acknowledgement but no
    // longer use this receipt as evidence of an unambiguous completion.
    const { error } = await supabase
      .from("stripe_webhook_events")
      .update({ ...acknowledgement, business_completed_at: null })
      .eq("stripe_event_id", eventId);
    if (!error) return;
    console.error(
      "[webhook] Could not clear overlapping completion:",
      error.code,
    );
  }

  // A failed proof write must not change Stripe's acknowledgement, including
  // during a deploy where the new column is not exposed to PostgREST yet.
  await supabase
    .from("stripe_webhook_events")
    .update(acknowledgement)
    .eq("stripe_event_id", eventId);
}
