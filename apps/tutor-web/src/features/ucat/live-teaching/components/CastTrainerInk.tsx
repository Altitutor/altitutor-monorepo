'use client'

import { useCallback, type ReactNode } from 'react'
import type { UcatCastInkStroke } from '@altitutor/ui'
import { useInPersonCast } from './InPersonCast'
import { LiveQuestionInk } from './LiveQuestionInk'

export function CastTrainerInk({ itemId, moduleBlockId = null, children }: { itemId: string; moduleBlockId?: string | null; children: (region: (name: string, content: ReactNode) => ReactNode, selected: boolean) => ReactNode }) {
  const cast = useInPersonCast()
  const publish = cast?.publishInk
  const onCastInk = useCallback((strokes: Array<Omit<UcatCastInkStroke, 'source'>>) => publish?.(itemId, moduleBlockId, strokes), [publish, itemId, moduleBlockId])
  const selected = cast?.selection
  const castEnabled = selected?.kind === 'trainer' && selected.itemId === itemId && selected.moduleBlockId === moduleBlockId
  return <LiveQuestionInk questionKey={itemId} onCastInk={onCastInk} castEnabled={castEnabled} compactRegions>{(region) => children(region, castEnabled)}</LiveQuestionInk>
}
