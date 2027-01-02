'use client'

import { Button } from '@altitutor/ui'
import { Check, Circle, CircleDot, DoorOpen, Pencil } from 'lucide-react'
import { UcatRowActions } from '@/features/ucat/shared/row-actions'
import { cn } from '@/shared/utils'

export type LiveSessionBlockItem = {
  id: string
  title: string
  description: string
  visited: boolean
}

export function LiveSessionBlocks({
  blocks,
  activeBlockId,
  onGoToBlock,
  onEdit,
  disabled = false,
  canEdit = true,
}: {
  blocks: LiveSessionBlockItem[]
  activeBlockId: string | null
  onGoToBlock: (blockId: string) => void
  onEdit: () => void
  disabled?: boolean
  canEdit?: boolean
}) {
  return (
    <section aria-label="Session blocks" className="flex min-h-0 flex-col rounded-lg border bg-card">
      <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
        <h2 className="font-semibold">Session blocks</h2>
        {canEdit ? <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={onEdit}>
          <Pencil className="mr-2 h-4 w-4" /> Edit blocks
        </Button> : null}
      </div>
      <ol className="min-h-0 space-y-1 overflow-y-auto p-2">
        {blocks.map((block, index) => {
          const current = block.id === activeBlockId
          const status = current ? 'Current' : block.visited ? 'Completed' : 'Upcoming'
          const StatusIcon = current ? CircleDot : block.visited ? Check : Circle
          return (
            <li key={block.id} className={cn('flex items-start gap-3 rounded-md px-2 py-2', current && 'bg-muted')}>
              <StatusIcon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="break-words text-sm font-medium">{index + 1}. {block.title}</p>
                <p className="text-xs text-muted-foreground">{block.description} · {status}</p>
              </div>
              {!current && !disabled ? (
                <UcatRowActions actions={[{
                  label: 'Go to block',
                  icon: <DoorOpen className="h-4 w-4" />,
                  onClick: () => onGoToBlock(block.id),
                }]} />
              ) : null}
            </li>
          )
        })}
        {blocks.length === 0 ? <li className="px-2 py-4 text-sm text-muted-foreground">No blocks in this session.</li> : null}
      </ol>
    </section>
  )
}
