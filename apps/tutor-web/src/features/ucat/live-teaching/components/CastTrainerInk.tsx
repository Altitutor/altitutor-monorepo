'use client'

import { useCallback, type ReactNode } from 'react'
import type { UcatCastInkStroke } from '@altitutor/ui'
import { useInPersonCast } from './InPersonCast'
import { LiveQuestionInk } from './LiveQuestionInk'
import { OnlineQuestionInk } from './OnlineQuestionInk'
import { useOnlineCast } from './OnlineCast'

export function CastTrainerInk({ itemId, moduleBlockId = null, children }: { itemId: string; moduleBlockId?: string | null; children: (region: (name: string, content: ReactNode) => ReactNode, selected: boolean) => ReactNode }) {
  const cast = useInPersonCast()
  const online = useOnlineCast()
  const publish = cast?.publishInk
  const onCastInk = useCallback((strokes: Array<Omit<UcatCastInkStroke, 'source'>>) => publish?.(itemId, moduleBlockId, strokes), [publish, itemId, moduleBlockId])
  const selected = cast?.selection
  const castEnabled = selected?.kind === 'trainer' && selected.itemId === itemId && selected.moduleBlockId === moduleBlockId
  if (online?.enabled) {
    const selectedOnline = online.selection?.kind === 'trainer' && online.selection.itemId === itemId && online.selection.moduleBlockId === moduleBlockId
    const selection = selectedOnline ? online.ink : null
    return <OnlineQuestionInk selection={selection} compactRegions>{(region) => children(region, Boolean(selection))}</OnlineQuestionInk>
  }
  return <LiveQuestionInk questionKey={itemId} onCastInk={onCastInk} castEnabled={castEnabled} compactRegions>{(region) => children(region, castEnabled)}</LiveQuestionInk>
}
