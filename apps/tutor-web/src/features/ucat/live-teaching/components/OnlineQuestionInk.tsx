'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { UcatCastInkStroke } from '@altitutor/ui'
import { LiveQuestionInk } from './LiveQuestionInk'
import { isOnlineInkRegion } from '../lib/online-ink-region'
import type { OnlineCastInkSelection } from '../lib/online-cast-selection'

type Selection = OnlineCastInkSelection
type Tool = 'pen' | 'highlighter' | 'laser-dot' | 'laser-trail'
type Colour = '#2563eb' | '#e11d48' | '#16a34a' | '#ef4444'
type LocalStroke = Omit<UcatCastInkStroke, 'source'> & { tool?: string; colour?: string }
type Stroke = { region: string; tool: Tool; colour: Colour; points: { x: number; y: number }[] }
const tools = new Set(['pen', 'highlighter', 'laser-dot', 'laser-trail'])
const colours = new Set(['#2563eb', '#e11d48', '#16a34a', '#ef4444'])
type Writer = { scope: string; send: (strokes: Stroke[]) => void; stop: () => void }

export function OnlineQuestionInk({ selection, children, compactRegions = false }: { selection: Selection | null; children: (region: (name: string, content: ReactNode) => ReactNode) => ReactNode; compactRegions?: boolean }) {
  const writer = useRef<Writer | null>(null)
  const [deniedScope, setDeniedScope] = useState<string | null>(null)
  const scope = selection ? JSON.stringify(selection) : null
  const enabled = scope !== null && scope !== deniedScope
  useEffect(() => {
    if (!scope || !enabled) { writer.current = null; return }
    const current: Selection = JSON.parse(scope)
    let stopped = false
    let pending: Stroke[] | null = null
    let inFlight: AbortController | null = null
    const flush = () => {
      if (stopped || inFlight || pending === null) return
      const strokes = pending
      pending = null
      const controller = new AbortController()
      inFlight = controller
      void fetch(`/api/ucat/live-sessions/${current.sessionId}/online-cast/ink`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
        body: JSON.stringify({ blockId: current.blockId, questionId: current.questionId, generation: current.generation, strokes }),
      }).then((response) => {
        if (response.status === 401 || response.status === 403 || response.status === 409) { stopped = true; pending = null; setDeniedScope(scope) }
      }).catch(() => { pending = null }).finally(() => {
        if (inFlight === controller) inFlight = null
        if (!stopped) flush()
      })
    }
    const active: Writer = {
      scope,
      send: (strokes) => { if (!stopped) { pending = strokes; flush() } },
      stop: () => { stopped = true; pending = null; inFlight?.abort() },
    }
    writer.current = active
    return () => { active.stop(); if (writer.current === active) writer.current = null }
  }, [scope, enabled])
  const publish = useCallback((strokes: LocalStroke[]) => {
    if (!scope || strokes.length > 200) return
    const mapped: Stroke[] = []
    for (const stroke of strokes) {
      const { region, tool, colour } = stroke
      if (!isOnlineInkRegion(region)) return
      if (!tool || !tools.has(tool) || !colour || !colours.has(colour) || !stroke.points.length || stroke.points.some((point) => !Number.isFinite(point.x) || !Number.isFinite(point.y) || point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1)) return
      const count = Math.min(stroke.points.length, 32)
      const points = Array.from({ length: count }, (_, index) => {
        const source = stroke.points[count === 1 ? 0 : Math.round(index * (stroke.points.length - 1) / (count - 1))]
        return { x: Math.round(source.x * 10000) / 10000, y: Math.round(source.y * 10000) / 10000 }
      })
      mapped.push({ region, tool: tool as Tool, colour: colour as Colour, points })
    }
    if (writer.current?.scope === scope) writer.current.send(mapped)
  }, [scope])
  const inkKey = `${enabled && scope ? scope : 'local'}:${compactRegions}`
  return <LiveQuestionInk key={inkKey} questionKey={inkKey} onCastInk={enabled ? publish : undefined} castEnabled={enabled} compactRegions={compactRegions}>{children}</LiveQuestionInk>
}
