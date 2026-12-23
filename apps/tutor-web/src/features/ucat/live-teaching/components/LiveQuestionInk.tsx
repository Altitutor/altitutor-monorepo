'use client'

import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { Crosshair, Eraser, Highlighter, PenLine, Spline } from 'lucide-react'
import type { UcatCastInkRegion, UcatCastInkStroke } from '@altitutor/ui'
import { trainerSurfaceStroke } from './trainer-surface-ink'

type Tool = 'pen' | 'highlighter' | 'eraser' | 'laser-dot' | 'laser-trail'
type Point = { x: number; y: number }
type Stroke = { id: string; tool: Tool; colour: string; points: Point[] }
const colours = [{ name: 'Blue', value: '#2563eb' }, { name: 'Rose', value: '#e11d48' }, { name: 'Green', value: '#16a34a' }] as const
const tools = [{ id: 'pen', label: 'Pen', icon: PenLine }, { id: 'highlighter', label: 'Highlighter', icon: Highlighter }, { id: 'eraser', label: 'Eraser', icon: Eraser }, { id: 'laser-dot', label: 'Laser dot', icon: Crosshair }, { id: 'laser-trail', label: 'Laser trail', icon: Spline }] as const

function hitsStroke(stroke: Stroke, point: Point, width: number, height: number) {
  const distance = (p: Point, q: Point) => Math.hypot((p.x - q.x) * width, (p.y - q.y) * height)
  if (stroke.points.some((p) => distance(p, point) < 20)) return true
  return stroke.points.slice(1).some((end, index) => {
    const start = stroke.points[index]
    const dx = (end.x - start.x) * width
    const dy = (end.y - start.y) * height
    const length = dx * dx + dy * dy
    if (!length) return false
    const ratio = Math.max(0, Math.min(1, (((point.x - start.x) * width) * dx + ((point.y - start.y) * height) * dy) / length))
    return distance({ x: start.x + (end.x - start.x) * ratio, y: start.y + (end.y - start.y) * ratio }, point) < 20
  })
}

export function LiveQuestionInk({ questionKey, children, onCastInk, castEnabled = false, compactRegions = false }: { questionKey: string; children: (region: (name: string, content: ReactNode) => ReactNode) => ReactNode; onCastInk?: (strokes: Array<Omit<UcatCastInkStroke, 'source'>>) => void; castEnabled?: boolean; compactRegions?: boolean }) {
  const [tool, setTool] = useState<Tool | null>(null)
  const [colour, setColour] = useState<string>(colours[0].value)
  const [ink, setInk] = useState<Record<string, Stroke[]>>({})
  const active = useRef<{ region: string; pointer: number; id: string; tool: Tool } | null>(null)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => { active.current = null }, [questionKey])
  useEffect(() => {
    if (!onCastInk) return
    const prefix = `${questionKey}:`
    const visible = Object.entries(ink).flatMap<Omit<UcatCastInkStroke, 'source'>>(([key, values]) => {
      if (!key.startsWith(prefix)) return []
      const name = key.slice(prefix.length)
      const region: UcatCastInkRegion | null = name === 'Stem' ? 'stem' : name === 'Prompt' ? 'prompt' : name.startsWith('Option:') ? `option:${name.slice(7)}` : null
      if (compactRegions && name === 'Question') {
        const question = root.current?.querySelector<HTMLElement>('[data-ink-region="Question"]')
        if (!question) return []
        const anchors = Array.from(question.querySelectorAll<HTMLElement>('[data-ink-region]')).flatMap((element) => {
          const name = element.dataset.inkRegion ?? ''
          const region: UcatCastInkRegion | null = name === 'Stem' ? 'stem' : name === 'Prompt' ? 'prompt' : name.startsWith('Option:') ? `option:${name.slice(7)}` : null
          return region ? [{ region, bounds: element.getBoundingClientRect() }] : []
        })
        return values.filter((stroke) => stroke.tool !== 'eraser').flatMap((stroke) => {
          const mapped = trainerSurfaceStroke(stroke.points, question.getBoundingClientRect(), anchors)
          return mapped ? [{ ...mapped, colour: stroke.colour, tool: stroke.tool }] : []
        })
      }
      if (!region) return []
      return values.filter((stroke) => stroke.tool !== 'eraser').map((stroke) => ({ region, points: stroke.points, colour: stroke.colour, tool: stroke.tool }))
    })
    onCastInk(visible)
  }, [ink, questionKey, onCastInk, compactRegions])
  const surface = () => compactRegions ? root.current?.querySelector<HTMLElement>('[data-ink-region="Question"]') : null
  const inkName = (name: string) => surface() ? `${questionKey}:Question` : name
  const points = (event: PointerEvent<HTMLDivElement>): Point => {
    const bounds = (surface() ?? event.currentTarget).getBoundingClientRect()
    return { x: Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)), y: Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height)) }
  }
  const removeAt = (name: string, point: Point, width: number, height: number) => setInk((current) => ({ ...current, [name]: (current[name] ?? []).filter((stroke) => !hitsStroke(stroke, point, width, height)) }))
  const start = (name: string, event: PointerEvent<HTMLDivElement>) => {
    if (!tool || event.pointerType === 'touch' || event.button !== 0) return
    if ((event.target as Element).closest('[data-ink-region]') !== event.currentTarget) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    const point = points(event)
    const id = crypto.randomUUID()
    const key = inkName(name)
    active.current = { region: key, pointer: event.pointerId, id, tool }
    if (tool === 'eraser') { const bounds = (surface() ?? event.currentTarget).getBoundingClientRect(); removeAt(key, point, bounds.width, bounds.height); return }
    setInk((current) => ({ ...current, [key]: [...(current[key] ?? []), { id, tool, colour: tool.startsWith('laser') ? '#ef4444' : colour, points: [point] }] }))
  }
  const move = (name: string, event: PointerEvent<HTMLDivElement>) => {
    const drawing = active.current
    if (!drawing || drawing.region !== inkName(name) || drawing.pointer !== event.pointerId) return
    event.preventDefault()
    event.stopPropagation()
    const point = points(event)
    if (drawing.tool === 'eraser') { const bounds = (surface() ?? event.currentTarget).getBoundingClientRect(); removeAt(drawing.region, point, bounds.width, bounds.height); return }
    setInk((current) => ({ ...current, [drawing.region]: (current[drawing.region] ?? []).map((stroke) => stroke.id === drawing.id ? { ...stroke, points: drawing.tool === 'laser-dot' ? [point] : [...stroke.points, point] } : stroke) }))
  }
  const end = (event: PointerEvent<HTMLDivElement>) => {
    const drawing = active.current
    if (!drawing || drawing.pointer !== event.pointerId) return
    active.current = null
    if (drawing.tool.startsWith('laser')) setInk((current) => ({ ...current, [drawing.region]: (current[drawing.region] ?? []).filter((stroke) => stroke.id !== drawing.id) }))
  }
  const region = (name: string, content: ReactNode) => { const inkKey = `${questionKey}:${name}`; return <div data-ink-region={name} className={compactRegions && name !== 'Question' ? 'relative inline-block max-w-full align-top' : 'relative min-h-full'} onPointerDownCapture={(event) => start(inkKey, event)} onPointerMoveCapture={(event) => move(inkKey, event)} onPointerUpCapture={end} onPointerCancelCapture={end} onClickCapture={(event) => { if (tool && event.detail > 0) { event.preventDefault(); event.stopPropagation() } }}>{content}<svg aria-label={`${name} ink`} className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" viewBox="0 0 1000 1000" preserveAspectRatio="none">{(ink[inkKey] ?? []).map((stroke) => stroke.points.length === 1 ? <circle key={stroke.id} data-ink-tool={stroke.tool} cx={stroke.points[0].x * 1000} cy={stroke.points[0].y * 1000} r="5" fill={stroke.colour} opacity={stroke.tool === 'highlighter' ? 0.35 : 1} /> : <polyline key={stroke.id} data-ink-tool={stroke.tool} points={stroke.points.map((p) => `${p.x * 1000},${p.y * 1000}`).join(' ')} fill="none" stroke={stroke.colour} strokeWidth={stroke.tool === 'highlighter' ? 18 : stroke.tool.startsWith('laser') ? 7 : 3} opacity={stroke.tool === 'highlighter' ? 0.35 : 1} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />)}</svg></div> }
  return <div ref={root} className="relative h-full min-h-0 pb-12">{children(region)}<div role="group" aria-label="Pencil tools" className="absolute bottom-1 left-1/2 z-10 flex w-max max-w-[calc(100%-1rem)] -translate-x-1/2 items-center gap-1 overflow-auto rounded-full border bg-background p-1 shadow-md">{tools.map(({ id, label, icon: Icon }) => <button key={id} type="button" title={label} aria-label={label} aria-pressed={tool === id} onClick={() => setTool((current) => current === id ? null : id)} className="grid h-8 w-8 shrink-0 place-items-center rounded-full aria-pressed:bg-accent"><Icon className="h-4 w-4" /></button>)}<span className="h-5 border-l" /><span className="shrink-0 px-1 text-xs text-muted-foreground">{castEnabled ? 'Cast selected' : 'Local only'}</span>{colours.map((item) => <button key={item.name} type="button" title={`${item.name} ink`} aria-label={`${item.name} ink`} aria-pressed={colour === item.value} onClick={() => setColour(item.value)} className="grid h-8 w-8 shrink-0 place-items-center rounded-full aria-pressed:ring-2 aria-pressed:ring-primary"><span className="h-4 w-4 rounded-full" style={{ backgroundColor: item.value }} /></button>)}</div></div>
}
