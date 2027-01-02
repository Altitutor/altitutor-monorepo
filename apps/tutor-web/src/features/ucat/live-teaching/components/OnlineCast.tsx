'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createOnlineCastSelectionController, type OnlineCastInkSelection, type OnlineCastSelection, type OnlineCastSelectionState } from '../lib/online-cast-selection'

type Cast = { sessionId: string; enabled: boolean; status: OnlineCastSelectionState['status']; ink: OnlineCastInkSelection | null; selection: OnlineCastSelection | null; select: (selection: OnlineCastSelection | null) => void; clearItem: (itemId: string, moduleBlockId?: string | null) => void }
const OnlineCastContext = createContext<Cast | null>(null)
export function useOnlineCast() { return useContext(OnlineCastContext) }

export function OnlineCast({ sessionId, activeBlockId, revision, allowed, children }: { sessionId: string; activeBlockId: string | null; revision: number; allowed: boolean; children: ReactNode }) {
  const [available, setAvailable] = useState(false)
  const [selectionState, setSelectionState] = useState<OnlineCastSelectionState>({ status: 'idle', ink: null })
  const ink = selectionState.ink
  const [entry, setEntry] = useState<{ scope: string; controller: ReturnType<typeof createOnlineCastSelectionController> } | null>(null)
  const selected = useRef<OnlineCastSelection | null>(null)
  useEffect(() => {
    if (!allowed) { setAvailable(false); return }
    let active = true
    let pending: AbortController | null = null
    const refresh = () => {
      if (pending) return
      const current = new AbortController()
      pending = current
      const timer = window.setTimeout(() => current.abort(), 10000)
      void fetch(`/api/ucat/live-sessions/${sessionId}/online-cast`, { cache: 'no-store', signal: current.signal }).then(async (response) => {
        const value: unknown = response.ok ? await response.json() : null
        if (active) setAvailable(Boolean(value && typeof value === 'object' && 'available' in value && value.available === true))
      }).catch(() => { if (active) setAvailable(false) }).finally(() => { window.clearTimeout(timer); if (pending === current) pending = null })
    }
    refresh()
    const timer = window.setInterval(refresh, 10000)
    return () => { active = false; pending?.abort(); window.clearInterval(timer) }
  }, [allowed, sessionId])
  const scope = JSON.stringify([sessionId, activeBlockId, revision])
  const eligible = allowed && available && Boolean(activeBlockId)
  useEffect(() => {
    if (!eligible) { setSelectionState({ status: 'idle', ink: null }); setEntry(null); return }
    setSelectionState({ status: 'idle', ink: null })
    const next = createOnlineCastSelectionController(setSelectionState)
    setEntry({ scope, controller: next })
    return () => { next.stop(); selected.current = null }
  }, [eligible, scope])
  const enabled = eligible && entry?.scope === scope
  const select = useCallback((selection: OnlineCastSelection | null) => {
    if (!enabled || (selection && (selection.sessionId !== sessionId || selection.blockId !== activeBlockId))) return
    selected.current = selection
    entry?.controller.select(selection)
  }, [enabled, sessionId, activeBlockId, entry])
  const clearItem = useCallback((itemId: string, moduleBlockId?: string | null) => {
    const current = selected.current
    if (current && (current.kind === 'question' ? current.questionId : current.itemId) === itemId && (current.kind === 'lesson' || current.kind === 'file' || current.kind === 'video' || (current.moduleBlockId ?? null) === (moduleBlockId ?? null))) {
      selected.current = null
      entry?.controller.select(null)
    }
  }, [entry])
  const value = useMemo(() => ({ sessionId, enabled, status: selectionState.status, ink, selection: selected.current, select, clearItem }), [sessionId, enabled, selectionState.status, ink, select, clearItem])
  return <OnlineCastContext.Provider value={value}>{children}</OnlineCastContext.Provider>
}

export function OnlineCastControls() {
  const cast = useOnlineCast()
  if (!cast?.enabled) return null
  return <>
    {cast.status === 'unavailable' ? <p role="alert" className="text-sm text-destructive">Cast update could not be confirmed. Check what participants see before trying again.</p> : null}
    {cast.ink ? <button type="button" className="self-start rounded border px-2 py-1 text-sm" onClick={() => cast.select(null)}>Stop presenting</button> : null}
  </>
}
