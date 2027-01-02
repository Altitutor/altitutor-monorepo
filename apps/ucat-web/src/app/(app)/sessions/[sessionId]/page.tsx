import { notFound, redirect } from 'next/navigation'
import { StudentLiveSession } from '@/features/sessions/components/student-live-session'
import { hasStartedUcatSession, isArchivedUcatSession, sessionIdPattern } from '@/features/sessions/server/legacy-session'

export default async function StudentLiveSessionRoute({ params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params
  if (!sessionIdPattern.test(sessionId)) notFound()
  if (await isArchivedUcatSession(sessionId) && !await hasStartedUcatSession(sessionId)) redirect(`/sessions/${sessionId}/history`)
  return <StudentLiveSession sessionId={sessionId} />
}
