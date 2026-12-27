'use client'

import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Button, Input, ListToolbar, SegmentedControl, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@altitutor/ui'
import { randomUuid } from '@altitutor/ui/lib/random-uuid'
import { Pencil } from 'lucide-react'
import { UcatPageHeader } from '@/features/ucat/shared/components'
import { UcatSortableList } from '@/features/ucat/shared/drag-list'
import { UcatRowActions } from '@/features/ucat/shared/row-actions'
import { tutorTableBodyRow, tutorTableHeaderRow, tutorTableShell, tutorToolbarProps } from '@/shared/lib/tutor-visual'
import { useLiveLessons, useSaveLiveLesson } from '../hooks/useLiveTeaching'
import type { LiveLesson, LiveResourcePlacement } from '../api/live-teaching'
import { LessonResourceEditor } from './LessonResourceEditor'
import { LessonResourcePreview } from './LessonResourcePreview'
import { LiveResourcePicker, ResourcePreviewDialog, useLiveResourceOptions, type LiveResourceOption } from './LiveResourcePicker'
import { PreparationPanels } from './PreparationPanels'
import { UcatDialogShell } from '@/features/ucat/shared/dialog-shell'

type DraftItem = { id: string; placement: LiveResourcePlacement; label?: string }

export function LiveLessonsPage() {
  const lessons = useLiveLessons()
  const [search, setSearch] = useState('')
  const [columns, setColumns] = useState(['name', 'blocks'])
  const [editing, setEditing] = useState<LiveLesson | 'new' | null>(null)
  const rows = (lessons.data ?? []).filter((lesson) => lesson.name.toLowerCase().includes(search.trim().toLowerCase()))
  return <div className="space-y-6 py-8 md:py-10">
    <UcatPageHeader title="UCAT Lessons" description="Prepare reusable session content" backHref="/ucat" breadcrumbs={[{ label: 'UCAT', href: '/ucat' }, { label: 'Lessons' }]} actions={<Button onClick={() => setEditing('new')}>Add Lesson</Button>} />
    <ListToolbar search={search} onSearchChange={setSearch} searchPlaceholder="Search Lessons" columnDefinitions={[{ key: 'name', label: 'Name', visibleByDefault: true }, { key: 'blocks', label: 'Blocks', visibleByDefault: true }]} visibleColumns={columns} onVisibleColumnsChange={setColumns} {...tutorToolbarProps} />
    {lessons.isLoading ? <p role="status">Loading Lessons…</p> : lessons.isError ? <p role="alert">Could not load Lessons.</p> : <div className={tutorTableShell}><Table><TableHeader><TableRow className={tutorTableHeaderRow}>{columns.includes('name') ? <TableHead>Lesson</TableHead> : null}{columns.includes('blocks') ? <TableHead>Blocks</TableHead> : null}<TableHead className="w-16" /></TableRow></TableHeader><TableBody>
      {rows.map((lesson) => <TableRow key={lesson.id} className={tutorTableBodyRow}>{columns.includes('name') ? <TableCell>{lesson.name}</TableCell> : null}{columns.includes('blocks') ? <TableCell>{lesson.resources.length}</TableCell> : null}<TableCell><UcatRowActions actions={[{ label: 'Edit', icon: <Pencil className="h-4 w-4" />, onClick: () => setEditing(lesson) }]} /></TableCell></TableRow>)}
      {rows.length === 0 ? <TableRow><TableCell colSpan={columns.length + 1} className="py-8 text-center text-muted-foreground">No Lessons found.</TableCell></TableRow> : null}
    </TableBody></Table></div>}
    {editing ? <LessonEditor key={editing === 'new' ? 'new' : editing.id} lesson={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
  </div>
}

function LessonEditor({ lesson, onClose }: { lesson: LiveLesson | null; onClose: () => void }) {
  const save = useSaveLiveLesson()
  const queryClient = useQueryClient()
  const [name, setName] = useState(lesson?.name ?? '')
  const [draft, setDraft] = useState<DraftItem[]>(() => (lesson?.resources ?? []).map((resource) => ({
    id: resource.id,
    placement: { resource_kind: resource.resource_kind, resource_id: resource.resource_id },
  })))
  const [mode, setMode] = useState<'edit' | 'view'>('edit')
  const [index, setIndex] = useState(0)
  const [preview, setPreview] = useState<LiveResourceOption | null>(null)
  const [editingResource, setEditingResource] = useState<LiveResourceOption | null>(null)
  const { options, isLoading } = useLiveResourceOptions(null, draft.map((item) => item.placement))
  const byId = new Map(draft.map((item, position) => [item.id, { item, option: options[position] }]))
  const current = options[index]

  function close() {
    if (!save.isPending) onClose()
  }

  return (
    <UcatDialogShell
      open
      onClose={close}
      title={lesson ? 'Edit lesson' : 'New lesson'}
      defaultExpanded
      mobileFullscreen
      headerControls={<SegmentedControl value={mode} onValueChange={(next) => { setMode(next); setIndex(0) }} aria-label="Lesson mode" options={[{ value: 'edit', label: 'Edit' }, { value: 'view', label: 'View' }]} />}
      onSave={() => save.mutate({ id: lesson?.id ?? null, expected_revision: lesson?.revision ?? null, name, resources: draft.map((item) => item.placement) }, { onSuccess: onClose })}
      saveDisabled={!name.trim()}
      isSaving={save.isPending}
    >
      {mode === 'edit' ? (
        <PreparationPanels id="ucat-lesson-editor-panels" primary={(
          <section aria-label="Lesson content" className="flex h-full min-h-0 flex-col overflow-hidden p-4">
            <label className="mb-4 shrink-0 text-sm font-medium">Lesson name
              <Input className="mt-1" value={name} onChange={(event) => setName(event.target.value)} />
            </label>
            <h3 className="mb-3 shrink-0 font-semibold">Lesson blocks</h3>
            {draft.length === 0 ? <p className="text-sm text-muted-foreground">Add a resource to start the lesson.</p> : null}
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              <UcatSortableList
                ids={draft.map((item) => item.id)}
                showMoveButtons
                onChange={(ids) => setDraft(ids.flatMap((id) => {
                  const entry = byId.get(id)
                  return entry ? [entry.item] : []
                }))}
                onRemove={(id) => setDraft((items) => items.filter((item) => item.id !== id))}
                renderLabel={(id) => byId.get(id)?.item.label ?? byId.get(id)?.option.label ?? 'Resource'}
                renderActions={(id) => {
                  const option = byId.get(id)?.option
                  if (!option || !('resource_kind' in option.placement)) return null
                  const kind = option.placement.resource_kind
                  const canEdit = kind !== 'skill-trainer' && (kind !== 'question' || option.stemId)
                  return (
                    <div className="flex flex-wrap gap-1">
                      <Button type="button" size="sm" variant="outline" disabled={isLoading} onClick={() => setPreview(option)}>View</Button>
                      {canEdit ? <Button type="button" size="sm" variant="outline" disabled={isLoading} onClick={() => setEditingResource(option)}>Edit</Button> : null}
                    </div>
                  )
                }}
              />
            </div>
          </section>
        )} secondary={(
          <aside aria-label="Add lesson resources" className="h-full min-h-0 overflow-hidden p-4">
            <LiveResourcePicker sessionId={null} onAdd={(placement, label) => {
              if ('resource_kind' in placement) setDraft((items) => [...items, { id: randomUuid(), placement, label }])
            }} />
          </aside>
        )} />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden p-4">
          <p className="shrink-0 text-sm text-muted-foreground">Rehearsal only</p>
          {!current ? <p>Add a block in Edit to rehearse it.</p> : (
            <>
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
                <p>{index + 1} of {draft.length} · {current.label}</p>
                <div className="flex gap-2">
                  <Button type="button" variant="outline" disabled={index === 0} onClick={() => setIndex(index - 1)}>Previous block</Button>
                  <Button type="button" variant="outline" disabled={index >= draft.length - 1} onClick={() => setIndex(index + 1)}>Next block</Button>
                </div>
              </div>
              {isLoading ? <p role="status">Loading block…</p> : <LessonResourcePreview key={draft[index].id} item={current} rehearsal />}
            </>
          )}
        </div>
      )}
      {save.error ? <p role="alert" className="shrink-0 px-6 pb-2 text-sm text-destructive">{save.error.message}</p> : null}
      {editingResource ? <LessonResourceEditor item={editingResource} onClose={() => {
        setEditingResource(null)
        void queryClient.invalidateQueries({ queryKey: ['ucat', 'live-resource-metadata'] })
        void queryClient.invalidateQueries({ queryKey: ['ucat', 'live-resource-catalog'] })
      }} /> : null}
      {preview ? <ResourcePreviewDialog item={preview} sessionId={null} onClose={() => setPreview(null)} /> : null}
    </UcatDialogShell>
  )
}
