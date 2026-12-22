'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createOnlineCastSelectionController, type OnlineCastInkSelection, type OnlineCastSelection } from '../lib/online-cast-selection'

type Cast = { sessionId: string; enabled: boolean; ink: OnlineCastInkSelection | null; selection: OnlineCastSelection | null; select: (selection: OnlineCastSelection | null) => void; clearItem: (itemId: string, moduleBlockId?: string | null) => void }
const OnlineCastContext = createContext<Cast | null>(null)
export function useOnlineCast() { return useContext(OnlineCastContext) }

export function OnlineCast({ sessionId, activeBlockId, revision, allowed, children }: { sessionId: string; activeBlockId: string | null; revision: number; allowed: boolean; children: ReactNode }) {
  const [available, setAvailable] = useState(false)
  const [ink, setInk] = useState<OnlineCastInkSelection | null>(null)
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
    if (!eligible) { setInk(null); setEntry(null); return }
    setInk(null)
    const next = createOnlineCastSelectionController((state) => setInk(state.ink))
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
  const value = useMemo(() => ({ sessionId, enabled, ink, selection: selected.current, select, clearItem }), [sessionId, enabled, ink, select, clearItem])
  return <OnlineCastContext.Provider value={value}>{enabled && ink ? <button type="button" className="rounded border px-2 py-1 text-sm" onClick={() => select(null)}>Stop presenting</button> : null}{children}</OnlineCastContext.Provider>
}
