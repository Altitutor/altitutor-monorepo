import type { Database } from '@altitutor/shared';
import type { SupabaseClient } from '@supabase/supabase-js';

/** The enrolment is already committed; failed immediate credits remain in the durable queue. */
export async function requestSessionBillingAdjustments(supabase: SupabaseClient<Database>, adjustmentIds: string[]): Promise<void> {
  if (adjustmentIds.length === 0) return;
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return;
    for (let offset = 0; offset < adjustmentIds.length; offset += 100) {
      const { error } = await supabase.functions.invoke('billing-runner', {
        headers: { 'x-admin-token': session.access_token },
        body: { adjustmentsOnly: true, adjustmentIds: adjustmentIds.slice(offset, offset + 100) },
      });
      if (error) console.error('Session change saved; billing adjustment remains queued:', error);
    }
  } catch (error) {
    console.error('Session change saved; billing adjustment remains queued:', error);
  }
}
