import { LiveSessionRoom } from '@/features/ucat/live-teaching/components/LiveSessionRoom'

export default async function UcatLiveSessionPage({ params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params
  return <LiveSessionRoom sessionId={sessionId} />
}
