import 'server-only';
import { createClient } from '@/shared/lib/supabase/server-ssr';
import { supabaseAdmin } from '@/shared/lib/supabase/server/admin';

export async function manualMeetingAdminAccess() {
  const client = await createClient();
  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user) return { status: 401 as const };
  const { data: staff } = await client.from('staff').select('id,role,status').eq('user_id', user.id).single();
  if (staff?.role !== 'ADMINSTAFF' || staff.status !== 'ACTIVE') return { status: 403 as const };
  if (!supabaseAdmin) return { status: 503 as const };
  return { status: 200 as const, client, db: supabaseAdmin, staffId: staff.id };
}
