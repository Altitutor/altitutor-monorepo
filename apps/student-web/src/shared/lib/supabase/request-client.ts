import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@altitutor/shared';

import { instrumentSupabaseClient } from '@/lib/sentry/instrument-supabase-client';
import { createClient as createServerClient } from '@/shared/lib/supabase/server-ssr';

export function getStudentRequestToken(request: Request): string | undefined {
  return request.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
}

export async function createStudentRequestClient(request: Request): Promise<SupabaseClient<Database>> {
  const token = getStudentRequestToken(request);
  if (!token) return await createServerClient() as SupabaseClient<Database>;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) throw new Error('Missing Supabase configuration');
  return instrumentSupabaseClient(
    createClient<Database>(url, anon, {
      global: {
        headers: { Authorization: `Bearer ${token}` },
        fetch: (input, init) => fetch(input, { ...init, cache: 'no-store' }),
      },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    }),
  );
}

export async function authenticateStudentRequest(request: Request): Promise<SupabaseClient<Database> | null> {
  const token = getStudentRequestToken(request);
  if (request.headers.has('authorization') && !token) return null;
  const client = await createStudentRequestClient(request);
  const { data: { user }, error } = await client.auth.getUser(token);
  return error || !user || user.is_anonymous ? null : client;
}
