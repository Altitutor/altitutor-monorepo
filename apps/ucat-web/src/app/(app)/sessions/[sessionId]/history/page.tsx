import { notFound } from 'next/navigation'
import { SessionDetailPage } from '@/features/sessions'
import { isArchivedUcatSession, sessionIdPattern } from '@/features/sessions/server/legacy-session'

export default async function SessionHistoryRoute({ params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params
  if (!sessionIdPattern.test(sessionId) || !await isArchivedUcatSession(sessionId)) notFound()
  return <SessionDetailPage sessionId={sessionId} />
}
