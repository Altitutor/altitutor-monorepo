'use client'

import { useCallback, useEffect, type ReactNode } from 'react'
import type { UcatCastInkStroke } from '@altitutor/ui'
import { useInPersonCast } from './InPersonCast'
import { LiveQuestionInk } from './LiveQuestionInk'
import { OnlineQuestionInk } from './OnlineQuestionInk'
import { useOnlineCast } from './OnlineCast'

export function CastQuestionInk({ questionKey, questionId, blockId, moduleBlockId = null, automatic = false, children }: { questionKey: string; questionId: string; blockId?: string; moduleBlockId?: string | null; automatic?: boolean; children: (region: (name: string, content: ReactNode) => ReactNode) => ReactNode }) {
  const cast = useInPersonCast()
  const online = useOnlineCast()
  const onlineSelect = online?.select
  const onlineClear = online?.clearItem
  const onlineEnabled = Boolean(online?.enabled && blockId)
  const selectOnline = useCallback(() => {
    if (onlineEnabled && blockId && online?.sessionId) onlineSelect?.({ kind: 'question', sessionId: online.sessionId, blockId, questionId, ...(moduleBlockId ? { moduleBlockId } : {}) })
  }, [blockId, moduleBlockId, online?.sessionId, onlineEnabled, onlineSelect, questionId])
  useEffect(() => {
    if (automatic) selectOnline()
    return () => onlineClear?.(questionId, moduleBlockId)
  }, [automatic, moduleBlockId, onlineClear, questionId, selectOnline])
  const present = cast?.present
  const enabled = cast?.enabled ?? false
  const select = useCallback(() => { if (blockId) present?.({ kind: 'question', blockId, itemId: questionId, moduleBlockId }) }, [blockId, moduleBlockId, present, questionId])
  useEffect(() => { if (enabled && automatic) select() }, [automatic, enabled, select])
  const clearItem = cast?.clearItem
  useEffect(() => () => clearItem?.(questionId, moduleBlockId), [clearItem, moduleBlockId, questionId])
  const publish = cast?.publishInk
  const onCastInk = useCallback((strokes: Array<Omit<UcatCastInkStroke, 'source'>>) => publish?.(questionId, moduleBlockId, strokes), [publish, questionId, moduleBlockId])
  const selected = cast?.selection
  const castEnabled = selected?.kind === 'question' && selected.itemId === questionId && selected.moduleBlockId === moduleBlockId
  if (onlineEnabled) {
    const selectedOnline = online?.selection?.kind === 'question' && online.selection.questionId === questionId && (online.selection.moduleBlockId ?? null) === moduleBlockId
    return <>{!automatic ? <button type="button" className="rounded border px-2 py-1 text-sm" onClick={selectOnline}>Present question</button> : null}<OnlineQuestionInk selection={selectedOnline ? online?.ink ?? null : null}>{children}</OnlineQuestionInk></>
  }
  return <>{enabled && !automatic ? <button type="button" className="rounded border px-2 py-1 text-sm" onClick={select}>Present question</button> : null}<LiveQuestionInk questionKey={questionKey} onCastInk={onCastInk} castEnabled={castEnabled}>{children}</LiveQuestionInk></>
}
