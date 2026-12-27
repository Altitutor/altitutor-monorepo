import { getSupabaseServerClient } from '@/lib/supabase/server'

export const sessionIdPattern = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i

export async function isArchivedUcatSession(sessionId: string) {
  const client = await getSupabaseServerClient()
  const { data, error } = await client.from('vstudent_ucat_live_legacy_session_archive')
    .select('session_id').eq('session_id', sessionId).maybeSingle()
  if (error) throw new Error('Could not load session history.')
  return data !== null
}

export async function hasStartedUcatSession(sessionId: string) {
  const client = await getSupabaseServerClient()
  const { data, error } = await client.from('vstudent_ucat_session_lifecycle')
    .select('started_at').eq('session_id', sessionId).maybeSingle()
  if (error) throw new Error('Could not load the session phase.')
  return Boolean(data?.started_at)
}
