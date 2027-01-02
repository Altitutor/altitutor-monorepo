import { NextResponse } from 'next/server'
import { DailyInterviewProvider } from '@altitutor/shared/interviews/server'
import { cleanupUcatCallRooms, ejectRemovedUcatCallParticipants, UcatCallCleanupDatabase, UcatCallEjectionDatabase } from '@altitutor/shared/ucat/live-sessions/server'
import { getServiceRoleClient } from '@/shared/lib/supabase/service-role'

export const maxDuration = 60
export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const key = process.env.UCAT_DAILY_API_KEY
  if (!key) return NextResponse.json({ error: 'Call maintenance is not configured' }, { status: 503 })
  try {
    const db = getServiceRoleClient()
    const provider = new DailyInterviewProvider(key)
    const [ejections, cleanup] = await Promise.all([
      ejectRemovedUcatCallParticipants(new UcatCallEjectionDatabase(db), provider),
      cleanupUcatCallRooms(new UcatCallCleanupDatabase(db), provider),
    ])
    const failed = ejections.failures.length + cleanup.failures.length
    return NextResponse.json({ ejections: ejections.processed, rooms: cleanup.processed, failed }, { status: failed ? 503 : 200 })
  } catch {
    return NextResponse.json({ error: 'Call maintenance failed' }, { status: 503 })
  }
}
