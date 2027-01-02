'use client'

import { useState, type ReactNode } from 'react'
import { Button } from '@altitutor/ui'
import { randomUuid } from '@altitutor/ui/lib/random-uuid'
import { UcatSortableList } from '@/features/ucat/shared/drag-list'
import { useLivePreparation, useSaveLivePreparation } from '../hooks/useLiveTeaching'
import type { LiveAttachment, LivePreparationPlacement, LiveResourceKind } from '../api/live-teaching'

type DraftAttachment = {
  id: string
  placement: LivePreparationPlacement
  label: string
  children: string[]
}

type ResourceLabel = (kind: LiveResourceKind, id: string) => string

function draftFromAttachments(attachments: LiveAttachment[], resourceLabel: ResourceLabel): DraftAttachment[] {
  return attachments.flatMap((attachment): DraftAttachment[] => {
    if (attachment.lesson_id) {
      return [{
        id: attachment.id,
        placement: { lesson_id: attachment.lesson_id },
        label: attachment.lesson_name ?? 'Lesson',
        children: attachment.lesson_resources.map((resource) => resourceLabel(resource.resource_kind, resource.resource_id)),
      }]
    }
    if (!attachment.resource_kind || !attachment.resource_id) return []
    return [{
      id: attachment.id,
      placement: { resource_kind: attachment.resource_kind, resource_id: attachment.resource_id },
      label: resourceLabel(attachment.resource_kind, attachment.resource_id),
      children: [],
    }]
  })
}

export function LiveSessionPreparation({
  sessionId,
  resourceLabel,
  picker,
  onClose,
}: {
  sessionId: string
  resourceLabel: ResourceLabel
  picker: (add: (placement: LivePreparationPlacement, label: string, children?: string[]) => void) => ReactNode
  onClose: () => void
}) {
  const query = useLivePreparation(sessionId)
  if (query.isLoading) return <p role="status">Loading session preparation…</p>
  if (query.isError || !query.data) return <p role="alert">Could not load session preparation.</p>
  return <PreparationDraft key={sessionId} sessionId={sessionId} initial={query.data} resourceLabel={resourceLabel} picker={picker} onClose={onClose} />
}

function PreparationDraft({
  sessionId,
  initial,
  resourceLabel,
  picker,
  onClose,
}: {
  sessionId: string
  initial: LiveAttachment[]
  resourceLabel: ResourceLabel
  picker: (add: (placement: LivePreparationPlacement, label: string, children?: string[]) => void) => ReactNode
  onClose: () => void
}) {
  const [draft, setDraft] = useState(() => draftFromAttachments(initial, resourceLabel))
  const save = useSaveLivePreparation(sessionId)
  const byId = new Map(draft.map((item) => [item.id, item]))
  const add = (placement: LivePreparationPlacement, label: string, children: string[] = []) => {
    setDraft((items) => [...items, { id: randomUuid(), placement, label, children }])
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,0.8fr)]">
        <section aria-label="Session content" className="min-h-0 overflow-y-auto">
          <h3 className="mb-3 font-semibold">Session content</h3>
          {draft.length === 0 ? <p className="text-sm text-muted-foreground">Add content to prepare this session.</p> : null}
          <UcatSortableList
            ids={draft.map((item) => item.id)}
            onChange={(ids) => setDraft(ids.flatMap((id) => {
              const item = byId.get(id)
              return item ? [item] : []
            }))}
            onRemove={(id) => setDraft((items) => items.filter((item) => item.id !== id))}
            showMoveButtons
            renderLabel={(id) => {
              const item = byId.get(id)
              if (!item) return null
              return <div><p className="font-medium">{item.label}</p>{item.children.length > 0 ? (
                <ul className="mt-1 list-inside list-disc text-muted-foreground">
                  {item.children.map((child, index) => <li key={`${index}-${child}`}>{child}</li>)}
                </ul>
              ) : null}</div>
            }}
          />
        </section>
        <aside aria-label="Add session content" className="min-h-0 overflow-y-auto">{picker(add)}</aside>
      </div>
      {save.error ? <p role="alert" className="text-sm text-destructive">{save.error.message}</p> : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onClose} disabled={save.isPending}>Cancel</Button>
        <Button type="button" disabled={save.isPending} onClick={() => save.mutate(draft.map((item) => item.placement), { onSuccess: onClose })}>
          Save
        </Button>
      </div>
    </div>
  )
}
