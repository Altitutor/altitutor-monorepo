'use client'

import { UcatDialogShell } from '@/features/ucat/shared/dialog-shell'
import { LiveSessionPreparation } from './LiveSessionPreparation'
import { LiveResourcePicker, useLiveResourceOptions } from './LiveResourcePicker'
import type { LiveResourceKind } from '../api/live-teaching'

export function LiveSessionEditor({ sessionId, onClose }: { sessionId: string; onClose: () => void }) {
  const catalog = useLiveResourceOptions(sessionId)
  const resourceLabel = (kind: LiveResourceKind, id: string) => {
    const direct = catalog.options.find((item) => 'resource_kind' in item.placement && item.placement.resource_kind === kind && item.id === id)?.label
    if (direct) return direct
    for (const lesson of catalog.options) {
      const index = lesson.resources?.findIndex((resource) => resource.resource_kind === kind && resource.resource_id === id) ?? -1
      if (index >= 0) return lesson.children[index]
    }
    return `${kind} resource`
  }
  return <UcatDialogShell open onClose={onClose} title="Edit session" subtitle="Arrange the content for this session" hideCancel defaultExpanded>
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-6">
      {catalog.loading ? <p role="status">Loading resources…</p> : <LiveSessionPreparation sessionId={sessionId} resourceLabel={resourceLabel} picker={(add) => <LiveResourcePicker catalog={catalog} onAdd={add} />} onClose={onClose} />}
    </div>
  </UcatDialogShell>
}
