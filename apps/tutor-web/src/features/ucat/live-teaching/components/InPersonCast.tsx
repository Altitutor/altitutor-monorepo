'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { MonitorUp } from 'lucide-react'
import { Button, UcatSessionCall, type UcatCastInkStroke } from '@altitutor/ui'
import { OnlineCast } from './OnlineCast'

type Selection = { kind: 'question' | 'trainer'; blockId: string; itemId: string; moduleBlockId: string | null } | { kind: 'content' | 'file' | 'video'; blockId: string; moduleBlockId: string }
type Cast = { enabled: boolean; canOpen: boolean; open: () => void; selection: Selection | null; onModeChange: (mode: 'loading' | 'online' | 'in-person' | 'error') => void; present: (selection: Selection) => void; clear: () => void; clearItem: (itemId: string, moduleBlockId: string | null) => void; publishInk: (itemId: string, moduleBlockId: string | null, strokes: Array<Omit<UcatCastInkStroke, 'source'>>) => void }
const CastContext = createContext<Cast | null>(null)
export function useInPersonCast() { return useContext(CastContext) }
type CallMode = 'loading' | 'online' | 'in-person' | 'error'

export function InPersonSessionCall({ sessionId, roomUncertain, waiting, onModeChange }: {
  sessionId: string
  roomUncertain: boolean
  waiting: boolean
  onModeChange: (mode: CallMode) => void
}) {
  const cast = useInPersonCast()
  const updateCastMode = cast?.onModeChange
  const updateMode = useCallback((mode: CallMode) => {
    updateCastMode?.(mode)
    onModeChange(mode)
  }, [onModeChange, updateCastMode])
  return <UcatSessionCall sessionId={sessionId} roomUncertain={roomUncertain} waiting={waiting} onModeChange={updateMode} />
}

export function InPersonCastButton() {
  const cast = useInPersonCast()
  if (!cast?.canOpen) return null
  return <Button type="button" variant="outline" onClick={cast.open} className="max-lg:size-9 max-lg:px-0">
    <MonitorUp aria-hidden />
    <span className="sr-only lg:not-sr-only">{cast.enabled ? 'Reopen cast window' : 'Open cast window'}</span>
  </Button>
}

export function InPersonCast({ sessionId, activeBlockId, revision, allowed, children }: { sessionId: string; activeBlockId: string | null; revision: number; allowed: boolean; children: ReactNode }) {
  const [mode, setMode] = useState<'unknown' | 'in-person' | 'online'>('unknown')
  const [enabled, setEnabled] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sourceVersion, setSourceVersion] = useState(0)
  const [selection, setSelection] = useState<Selection | null>(null)
  const channel = useRef<BroadcastChannel | null>(null)
  const popup = useRef<Window | null>(null)
  const generation = useRef<number | null>(null)
  const source = useRef<{ sessionId: string; blockId: string; revision: number; generation: number; sourceKind: 'question' | 'trainer'; itemId: string } | null>(null)
  const activeSelection = useRef<Selection | null>(null)
  const failedSelection = useRef<Selection | null>(null)
  const request = useRef(0)
  const strokes = useRef<unknown[]>([])
  const send = useCallback((value: object) => channel.current?.postMessage(value), [])
  const clear = useCallback(() => { request.current++; generation.current = null; source.current = null; activeSelection.current = null; failedSelection.current = null; strokes.current = []; setSelection(null); setError(null); send({ type: 'clear' }) }, [send])

  const onModeChange = useCallback((next: 'loading' | 'online' | 'in-person' | 'error') => { setMode(next === 'in-person' || next === 'online' ? next : 'unknown') }, [])

  useEffect(() => { clear() }, [activeBlockId, revision, clear])
  useEffect(() => { if (!allowed || mode !== 'in-person') { clear(); setEnabled(false); channel.current?.close(); channel.current = null } }, [allowed, mode, clear])
  useEffect(() => () => { clear(); channel.current?.close(); channel.current = null }, [clear])

  const open = useCallback(() => {
    const id = crypto.randomUUID()
    const windowRef = window.open(`/ucat-cast/${sessionId}?channel=${id}`, 'ucat-in-person-cast', 'popup,width=1280,height=800')
    if (!windowRef) { setError('The cast window was blocked. Allow pop-ups and try again.'); return }
    windowRef.opener = null
    popup.current = windowRef
    channel.current?.close()
    const next = new BroadcastChannel(`ucat-in-person-cast:${id}`)
    channel.current = next
    next.onmessage = (event: MessageEvent<unknown>) => {
      if (!event.data || typeof event.data !== 'object') return
      const message = event.data as { type?: string; generation?: unknown }
      if (message.type === 'unavailable' && message.generation === generation.current) { const failed = activeSelection.current; clear(); failedSelection.current = failed; setError('Cast unavailable for this content.'); return }
      if (message.type === 'ready') {
        if (generation.current !== null) { send({ type: 'source', generation: generation.current }); send({ type: 'ink', generation: generation.current, strokes: strokes.current }) }
        else send({ type: 'clear' })
      }
    }
    setError(null); setEnabled(true)
  }, [clear, send, sessionId])
  useEffect(() => {
    if (!enabled) return
    const timer = window.setInterval(() => {
      if (popup.current?.closed) { clear(); channel.current?.close(); channel.current = null; setEnabled(false); return }
      if (generation.current !== null) send({ type: 'source', generation: generation.current })
      else send({ type: 'clear' })
    }, 1500)
    return () => window.clearInterval(timer)
  }, [enabled, clear, send])

  const present = useCallback((selection: Selection) => {
    if (!enabled || !allowed || mode !== 'in-person' || selection.blockId !== activeBlockId) return
    if (JSON.stringify(activeSelection.current) === JSON.stringify(selection)) return
    clear(); activeSelection.current = selection
    const captured = request.current
    void fetch(`/api/ucat/live-sessions/${sessionId}/cast/present`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(selection) }).then(async (response) => {
      if (!response.ok) throw new Error('Unavailable')
      const result = await response.json() as { generation?: unknown }
      if (!Number.isSafeInteger(result.generation) || Number(result.generation) < 1) throw new Error('Unavailable')
      if (request.current !== captured) return
      generation.current = Number(result.generation)
      if (selection.kind === 'question' || selection.kind === 'trainer') source.current = { sessionId, blockId: selection.blockId, revision, generation: generation.current, sourceKind: selection.kind, itemId: selection.itemId }
      send({ type: 'source', generation: generation.current }); setSelection(selection); setSourceVersion((value) => value + 1); setError(null)
    }).catch(() => { if (request.current === captured) { clear(); failedSelection.current = selection; setError('Cast unavailable for this content.') } })
  }, [activeBlockId, allowed, clear, enabled, mode, revision, send, sessionId])
  const clearItem = useCallback((itemId: string, moduleBlockId: string | null) => { const selection = activeSelection.current; if (selection && 'itemId' in selection && selection.itemId === itemId && selection.moduleBlockId === moduleBlockId) clear() }, [clear])
  const publishInk = useCallback((itemId: string, moduleBlockId: string | null, next: Array<Omit<UcatCastInkStroke, 'source'>>) => {
    void sourceVersion
    const current = source.current
    const selected = activeSelection.current
    if (!current || current.itemId !== itemId || current.generation !== generation.current || !selected || (selected.kind !== 'question' && selected.kind !== 'trainer') || selected.kind !== current.sourceKind || selected.moduleBlockId !== moduleBlockId) return
    strokes.current = next.map((stroke) => ({ ...stroke, source: current }))
    send({ type: 'ink', generation: current.generation, strokes: strokes.current })
  }, [send, sourceVersion])
  const canOpen = mode === 'in-person' && allowed
  const value = useMemo(() => ({ enabled, canOpen, open, selection, onModeChange, present, clear, clearItem, publishInk }), [enabled, canOpen, open, selection, onModeChange, present, clear, clearItem, publishInk])
  const controls = canOpen && error ? <div className="flex items-center gap-2">
    <p role="alert">{error}</p>
    {failedSelection.current ? <Button type="button" variant="outline" onClick={() => {
      if (failedSelection.current) present(failedSelection.current)
    }}>Retry cast</Button> : null}
  </div> : null
  return <CastContext.Provider value={value}>
    <OnlineCast sessionId={sessionId} activeBlockId={activeBlockId} revision={revision} allowed={allowed && mode === 'online'}>
      {children}
      {controls}
    </OnlineCast>
  </CastContext.Provider>
}
