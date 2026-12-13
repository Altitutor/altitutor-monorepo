import 'server-only';

import { createClient } from '@/shared/lib/supabase/server-ssr';
import { supabaseAdmin } from '@/shared/lib/supabase/server/admin';

export async function requireFilesWorkspace() {
  const db = await createClient();
  const { data: { user }, error } = await db.auth.getUser();
  if (error || !user) {
    return { response: Response.json({ error: 'Sign in to open Files.' }, { status: 401 }) } as const;
  }

  const { data: allowed } = await db.rpc('is_adminstaff_active');
  if (!allowed) {
    return { response: Response.json({ error: 'AdminStaff access is required.' }, { status: 403 }) } as const;
  }

  const { data: staffId, error: staffError } = await db.rpc('current_staff_id');
  if (!supabaseAdmin || !staffId || staffError) {
    return { response: Response.json({ error: 'Could not verify workspace access.' }, { status: 503 }) } as const;
  }

  return { db, staffId, admin: supabaseAdmin } as const;
}

export function filesError(error: string, status = 400) {
  return Response.json({ error }, { status });
}
