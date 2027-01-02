'use client'

import { useEffect, useRef, useState } from 'react'
import { drawUcatRichCast, projectUcatCastStroke, type UcatCastInkRegion, type UcatCastInkStroke, type UcatCastRegionBounds, type UcatCastRichProjection, type UcatCastSource } from '@altitutor/ui'

type Source = Omit<UcatCastSource, 'sourceKind'> & { sourceKind: 'question' | 'trainer' | 'content' | 'file' | 'video'; optionIds: string[]; projection: UcatCastRichProjection; filename?: string | null; videoUrl?: string }
type Ink = UcatCastInkStroke & { colour: string; tool: 'pen' | 'highlighter' | 'laser-dot' | 'laser-trail' }

export function InPersonCastWindow({ sessionId, channelId }: { sessionId: string; channelId: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [source, setSource] = useState<Source | null>(null)
  const [ink, setInk] = useState<Ink[]>([])
  const [message, setMessage] = useState('Waiting for the tutor to present content.')
  const generation = useRef<number | null>(null)
  const epoch = useRef(0)

  useEffect(() => {
    if (!/^[0-9a-f-]{36}$/i.test(channelId)) { setMessage('Cast unavailable.'); return }
    const channel = new BroadcastChannel(`ucat-in-person-cast:${channelId}`)
    let stopped = false
    let lastContact = Date.now()
    let loading = false
    const clear = (text: string) => { epoch.current++; generation.current = null; setSource(null); setInk([]); setMessage(text) }
    const refresh = async () => {
      const current = generation.current
      if (current === null || loading) return
      loading = true
      const captured = epoch.current
      const controller = new AbortController()
      const timeout = window.setTimeout(() => controller.abort(), 8000)
      try {
        const mode = await fetch(`/api/ucat/live-sessions/${sessionId}/call`, { cache: 'no-store', signal: controller.signal })
        if (!mode.ok || (await mode.json() as { online?: unknown }).online !== false) throw new Error('Mode unavailable')
        const response = await fetch(`/api/ucat/live-sessions/${sessionId}/cast/source?generation=${current}`, { cache: 'no-store', signal: controller.signal })
        if (!response.ok) throw new Error('Source unavailable')
        const next = await response.json() as Source
        const modeAfter = await fetch(`/api/ucat/live-sessions/${sessionId}/call`, { cache: 'no-store', signal: controller.signal })
        if (!modeAfter.ok || (await modeAfter.json() as { online?: unknown }).online !== false) throw new Error('Mode unavailable')
        if (stopped || captured !== epoch.current || next.generation !== current || next.sessionId !== sessionId) return
        setSource(next)
        setMessage('')
      } catch {
        if (!stopped && captured === epoch.current) { clear('Cast unavailable. Ask the tutor to present content again.'); channel.postMessage({ type: 'unavailable', generation: current }) }
      } finally { window.clearTimeout(timeout); loading = false }
    }
    channel.onmessage = (event: MessageEvent<unknown>) => {
      if (!event.data || typeof event.data !== 'object') return
      const value = event.data as { type?: string; generation?: unknown; strokes?: unknown }
      lastContact = Date.now()
      if (value.type === 'clear') { clear('Cast unavailable. Waiting for the current source.'); return }
      if (value.type === 'source' && Number.isSafeInteger(value.generation) && Number(value.generation) > 0) {
        const next = Number(value.generation)
        if (generation.current !== next) { clear('Loading cast…'); generation.current = next; void refresh() }
      }
      if (value.type === 'ink' && value.generation === generation.current && Array.isArray(value.strokes)) setInk(value.strokes as Ink[])
    }
    channel.postMessage({ type: 'ready' })
    const timer = window.setInterval(() => {
      if (Date.now() - lastContact > 8000) { clear('Cast unavailable. The tutor window is no longer connected.'); channel.postMessage({ type: 'ready' }) }
      else void refresh()
    }, 2000)
    return () => { stopped = true; window.clearInterval(timer); channel.close() }
  }, [channelId, sessionId])

  useEffect(() => {
    if (!source || source.sourceKind === 'file' || source.sourceKind === 'video' || !canvas.current) return
    const controller = new AbortController()
    const target = canvas.current
    void (async () => {
      try {
        let regions: ReadonlyMap<UcatCastInkRegion, UcatCastRegionBounds> = new Map()
        await drawUcatRichCast(target, source.projection, controller.signal, { optionIds: source.optionIds, tight: source.sourceKind === 'trainer', onLayout: (value) => { regions = value } })
        if (controller.signal.aborted || (source.sourceKind !== 'question' && source.sourceKind !== 'trainer')) return
        const context = target.getContext('2d')
        if (!context) throw new Error('Canvas unavailable')
        for (const stroke of ink) {
          if (!stroke || !['pen', 'highlighter', 'laser-dot', 'laser-trail'].includes(stroke.tool) || !['#2563eb', '#e11d48', '#16a34a', '#ef4444'].includes(stroke.colour) || !Array.isArray(stroke.points)) continue
          const points = projectUcatCastStroke(stroke, { ...source, sourceKind: source.sourceKind }, regions)
          if (!points?.length) continue
          context.save(); context.strokeStyle = stroke.colour; context.fillStyle = stroke.colour; context.globalAlpha = stroke.tool === 'highlighter' ? 0.35 : 1; context.lineWidth = stroke.tool === 'highlighter' ? 12 : 3; context.lineCap = 'round'; context.lineJoin = 'round'
          context.beginPath(); context.moveTo(points[0].x, points[0].y); for (const point of points.slice(1)) context.lineTo(point.x, point.y); if (points.length === 1) { context.arc(points[0].x, points[0].y, 3, 0, 2 * Math.PI); context.fill() } else context.stroke(); context.restore()
        }
      } catch { if (!controller.signal.aborted) { const current = generation.current; generation.current = null; epoch.current++; setSource(null); setInk([]); setMessage('Cast unavailable. This content could not be displayed.'); const channel = new BroadcastChannel(`ucat-in-person-cast:${channelId}`); channel.postMessage({ type: 'unavailable', generation: current }); channel.close() } }
    })()
    return () => controller.abort()
  }, [channelId, ink, source])

  return <main className="flex min-h-screen items-center justify-center bg-white p-4 text-slate-950">{!source ? <p role="status">{message}</p> : source.sourceKind === 'file' ? <iframe title={source.filename ?? 'Lesson file'} className="h-[calc(100vh-2rem)] w-full border-0" src={`/api/ucat/live-sessions/${sessionId}/cast/file?generation=${source.generation}`} /> : source.sourceKind === 'video' && source.videoUrl ? <iframe title="Lesson video" className="h-[calc(100vh-2rem)] w-full border-0" src={source.videoUrl} allow="autoplay; fullscreen; picture-in-picture" /> : <canvas ref={canvas} width={1280} height={720} aria-label="Presented content" className="max-h-[calc(100vh-2rem)] max-w-full object-contain" />}</main>
}
