'use client'

import { useMemo, useState, type Dispatch, type SetStateAction } from 'react'
import { Button } from '@altitutor/ui'
import { randomUuid } from '@altitutor/ui/lib/random-uuid'
import { UcatSortableList } from '@/features/ucat/shared/drag-list'
import { useLivePreparation, useSaveLivePreparation } from '../hooks/useLiveTeaching'
import { LiveTeachingRequestError, type LiveAttachment, type LivePreparationPlacement, type LiveResourcePlacement } from '../api/live-teaching'
import { LiveResourcePicker, useLiveResourceOptions } from './LiveResourcePicker'
import { PreparationPanels } from './PreparationPanels'

export type DraftAttachment = {
  id: string
  placement: LivePreparationPlacement
  label?: string
  lessonResources: LiveResourcePlacement[]
  addedChildLabels?: string[]
}

function draftFromAttachments(attachments: LiveAttachment[]): DraftAttachment[] {
  return attachments.flatMap((attachment): DraftAttachment[] => {
    if (attachment.lesson_id) {
      return [{
        id: attachment.id,
        placement: { lesson_id: attachment.lesson_id },
        label: attachment.lesson_name ?? 'Lesson',
        lessonResources: attachment.lesson_resources,
      }]
    }
    return attachment.resource_kind && attachment.resource_id ? [{
      id: attachment.id,
      placement: { resource_kind: attachment.resource_kind, resource_id: attachment.resource_id },
      lessonResources: [],
    }] : []
  })
}

export function LiveSessionPreparation({ sessionId, active, onClose }: { sessionId: string; active: boolean; onClose: () => void }) {
  const query = useLivePreparation(sessionId, active)
  const [reset, setReset] = useState(0)
  if (!query.data && !active) return null
  if (query.isLoading) return <p role="status" className="p-6">Loading session content…</p>
  if (!query.data) return <div className="flex items-center gap-3 p-6"><p role="alert">Could not load session content.</p><Button type="button" variant="outline" onClick={() => void query.refetch()}>Retry</Button></div>
  return <PreparationDraft key={`${sessionId}:${reset}`} sessionId={sessionId} active={active} initial={query.data} onClose={onClose} onReload={async () => {
    const result = await query.refetch()
    if (result.isSuccess) setReset((previous) => previous + 1)
    return result.isSuccess
  }} />
}

function PreparationDraft({ sessionId, active, initial, onClose, onReload }: {
  sessionId: string
  active: boolean
  initial: LiveAttachment[]
  onClose: () => void
  onReload: () => Promise<boolean>
}) {
  const [draft, setDraft] = useState(() => draftFromAttachments(initial))
  const [expectedAttachmentIds] = useState(() => initial.map((item) => item.id))
  const [reloadFailed, setReloadFailed] = useState(false)
  const [reloading, setReloading] = useState(false)
  const save = useSaveLivePreparation(sessionId)
  const conflict = save.error instanceof LiveTeachingRequestError && save.error.status === 409
  return (
    <>
      <SessionPreparationWorkspace sessionId={sessionId} active={active} draft={draft} setDraft={setDraft} />
      {reloadFailed ? <p role="alert" className="shrink-0 px-6 text-sm text-destructive">Could not reload session content.</p> : null}
      {save.error ? <p role="alert" className="shrink-0 px-6 text-sm text-destructive">{save.error.message}</p> : null}
      <div className="flex shrink-0 justify-end gap-2 border-t px-6 py-4">
        <Button type="button" variant="outline" onClick={onClose} disabled={save.isPending}>Cancel</Button>
        {conflict ? <Button type="button" variant="outline" disabled={reloading} onClick={() => {
          setReloading(true)
          void onReload().then((ok) => {
            if (!ok) {
              setReloadFailed(true)
              setReloading(false)
            }
          })
        }}>Reload content</Button> : null}
        <Button type="button" disabled={save.isPending || conflict} onClick={() => save.mutate({ attachments: draft.map((item) => item.placement), expectedAttachmentIds }, { onSuccess: onClose })}>
          {save.isPending ? 'Saving…' : 'Save content'}
        </Button>
      </div>
    </>
  )
}

export function SessionPreparationWorkspace({ sessionId, active, draft, setDraft }: {
  sessionId: string | null
  active: boolean
  draft: DraftAttachment[]
  setDraft: Dispatch<SetStateAction<DraftAttachment[]>>
}) {
  const placements = useMemo(() => draft.flatMap((item) => {
    if ('resource_kind' in item.placement) return item.label ? [] : [item.placement]
    return item.addedChildLabels ? [] : item.lessonResources
  }), [draft])
  const { options } = useLiveResourceOptions(sessionId, placements)
  const byId = new Map(draft.map((item) => [item.id, item]))
  const labelFor = (placement: LiveResourcePlacement) => options.find((option) => 'resource_kind' in option.placement && option.placement.resource_kind === placement.resource_kind && option.id === placement.resource_id)?.label ?? 'Resource'
  const add = (placement: LivePreparationPlacement, label: string, children: string[] = []) => {
    setDraft((items) => [...items, { id: randomUuid(), placement, label, lessonResources: [], addedChildLabels: children }])
  }

  return (
    <PreparationPanels id="ucat-session-content-panels" primary={(
      <section aria-label="Session content" className="flex h-full min-h-0 flex-col overflow-hidden p-4">
        <h3 className="mb-3 shrink-0 font-semibold">Session blocks</h3>
        {draft.length === 0 ? <p className="text-sm text-muted-foreground">Add content to prepare this session.</p> : null}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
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
              const children = item.addedChildLabels ?? item.lessonResources.map(labelFor)
              const label = item.label ?? ('resource_kind' in item.placement ? labelFor(item.placement) : 'Lesson')
              return (
                <div>
                  <p className="font-medium">{label}</p>
                  {children.length > 0 ? (
                    <ul className="mt-1 list-inside list-disc text-muted-foreground">
                      {children.map((child, index) => <li key={`${index}-${child}`}>{child}</li>)}
                    </ul>
                  ) : null}
                </div>
              )
            }}
          />
        </div>
      </section>
    )} secondary={(
      <aside aria-label="Add session content" className="h-full min-h-0 overflow-hidden p-4">
        <LiveResourcePicker sessionId={sessionId} active={active} includeLessons onAdd={add} />
      </aside>
    )} />
  )
}
