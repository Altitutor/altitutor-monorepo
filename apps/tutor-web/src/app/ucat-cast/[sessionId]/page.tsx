import { InPersonCastWindow } from '@/features/ucat/live-teaching/components/InPersonCastWindow'

export default async function CastPage({ params, searchParams }: { params: Promise<{ sessionId: string }>; searchParams: Promise<{ channel?: string }> }) {
  const { sessionId } = await params
  const { channel } = await searchParams
  return <InPersonCastWindow sessionId={sessionId} channelId={channel ?? ''} />
}
