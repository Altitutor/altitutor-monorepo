'use client'

import { useState } from 'react'
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Input, ListToolbar, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@altitutor/ui'
import { randomUuid } from '@altitutor/ui/lib/random-uuid'
import { Eye, Pencil, Plus } from 'lucide-react'
import { UcatPageHeader } from '@/features/ucat/shared/components'
import { UcatSortableList } from '@/features/ucat/shared/drag-list'
import { UcatRowActions } from '@/features/ucat/shared/row-actions'
import { tutorTableBodyRow, tutorTableHeaderRow, tutorTableShell, tutorToolbarProps } from '@/shared/lib/tutor-visual'
import { useLiveLessons, useSaveLiveLesson } from '../hooks/useLiveTeaching'
import { useLessonResourceCatalog, type LessonResourceOption } from '../hooks/useLessonResourceCatalog'
import type { LiveLesson, LiveResourceKind, LiveResourcePlacement } from '../api/live-teaching'
import { LessonResourcePreview } from './LessonResourcePreview'

const kinds: { value: LiveResourceKind; label: string }[] = [
  { value: 'learning-module', label: 'Learning modules' }, { value: 'skill-trainer', label: 'Skill trainers' },
  { value: 'question', label: 'Questions' }, { value: 'stem', label: 'Question stems' },
  { value: 'set', label: 'Sets' }, { value: 'mock', label: 'Mocks' },
]

type DraftItem = { id: string; placement: LiveResourcePlacement }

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
  const catalog = useLessonResourceCatalog()
  const save = useSaveLiveLesson()
  const [name, setName] = useState(lesson?.name ?? '')
  const [draft, setDraft] = useState<DraftItem[]>(() => (lesson?.resources ?? []).map((resource) => ({ id: resource.id, placement: { resource_kind: resource.resource_kind, resource_id: resource.resource_id } })))
  const [mode, setMode] = useState<'edit' | 'view'>('edit')
  const [index, setIndex] = useState(0)
  const [picker, setPicker] = useState(false)
  const [kind, setKind] = useState<LiveResourceKind>('set')
  const [search, setSearch] = useState('')
  const [visibleColumns, setVisibleColumns] = useState(['name', 'type'])
  const [preview, setPreview] = useState<LessonResourceOption | null>(null)
  const optionFor = (placement: LiveResourcePlacement) => catalog.options.find((option) => option.resource_kind === placement.resource_kind && option.resource_id === placement.resource_id)
  const byId = new Map(draft.map((item) => [item.id, item]))
  const current = draft[Math.min(index, draft.length - 1)]
  const currentOption = current ? optionFor(current.placement) : undefined
  const rows = catalog.options.filter((option) => option.resource_kind === kind && option.label.toLowerCase().includes(search.trim().toLowerCase()))
  return <Dialog open onOpenChange={(open) => { if (!open && !save.isPending) onClose() }}><DialogContent className="flex min-h-0 flex-col overflow-hidden sm:h-[85dvh] sm:max-w-6xl"><DialogHeader><DialogTitle>{lesson ? 'Edit Lesson' : 'New Lesson'}</DialogTitle><DialogDescription>Reusable UCAT Lesson · not a Learning module lesson</DialogDescription></DialogHeader>
    <div className="flex flex-wrap items-end gap-3"><label className="min-w-48 flex-1 text-sm">Lesson name<Input aria-label="Lesson name" value={name} onChange={(event) => setName(event.target.value)} /></label><div className="flex gap-2"><Button type="button" variant={mode === 'edit' ? 'default' : 'outline'} onClick={() => setMode('edit')}>Edit</Button><Button type="button" variant={mode === 'view' ? 'default' : 'outline'} onClick={() => { setIndex(0); setMode('view') }}>View</Button></div></div>
    {catalog.loading ? <p role="status">Loading resources…</p> : catalog.error ? <p role="alert">Could not load the resource catalog.</p> : mode === 'edit' ? <div className="min-h-0 flex-1 overflow-auto"><div className="mb-3 flex items-center justify-between"><h3 className="font-semibold">Lesson blocks</h3><Button type="button" variant="outline" onClick={() => setPicker(true)}>Add resource</Button></div>
      {draft.length === 0 ? <p className="text-sm text-muted-foreground">Add a resource to start the Lesson.</p> : <UcatSortableList ids={draft.map((item) => item.id)} showMoveButtons onChange={(ids) => setDraft(ids.flatMap((id) => { const item = byId.get(id); return item ? [item] : [] }))} onRemove={(id) => setDraft((items) => items.filter((item) => item.id !== id))} renderLabel={(id) => { const item = byId.get(id); return item ? optionFor(item.placement)?.label ?? 'Unavailable resource' : null }} renderActions={(id) => { const item = byId.get(id); const option = item && optionFor(item.placement); return option ? <Button type="button" variant="outline" onClick={() => setPreview(option)}>View</Button> : null }} />}
    </div> : <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden"><p className="shrink-0 text-sm text-muted-foreground">Rehearsal only. This does not open a room, create attempts or change a cast.</p>{current ? <><div className="flex flex-wrap items-center justify-between gap-2"><p>{index + 1} of {draft.length}: {currentOption?.label ?? 'Unavailable resource'}</p><div className="flex gap-2"><Button type="button" variant="outline" disabled={index === 0} onClick={() => setIndex(index - 1)}>Previous block</Button><Button type="button" variant="outline" disabled={index >= draft.length - 1} onClick={() => setIndex(index + 1)}>Next block</Button></div></div>{currentOption ? <LessonResourcePreview key={current.id} option={currentOption} catalog={catalog} /> : <p role="alert">This resource is unavailable.</p>}</> : <p>Add a block in Edit to rehearse it.</p>}</div>}
    {save.error ? <p role="alert">{save.error.message}</p> : null}<div className="flex shrink-0 justify-end gap-2 bg-background"><Button type="button" variant="outline" onClick={onClose} disabled={save.isPending}>Cancel</Button><Button type="button" disabled={!name.trim() || save.isPending || catalog.loading || catalog.error} onClick={() => save.mutate({ id: lesson?.id ?? null, expected_revision: lesson?.revision ?? null, name, resources: draft.map((item) => item.placement) }, { onSuccess: onClose })}>Save</Button></div>
    <Dialog open={picker} onOpenChange={setPicker}><DialogContent className="flex min-h-0 flex-col overflow-hidden sm:h-[75dvh] sm:max-w-4xl"><DialogHeader><DialogTitle>Add resource</DialogTitle><DialogDescription>Choose a resource for this Lesson.</DialogDescription></DialogHeader><div className="flex flex-wrap gap-2">{kinds.map((item) => <Button key={item.value} type="button" variant={kind === item.value ? 'default' : 'outline'} onClick={() => setKind(item.value)}>{item.label}</Button>)}</div><div className="flex items-center gap-2"><Button type="button" variant="outline" onClick={() => setSearch('')}>All</Button><div className="min-w-0 flex-1"><ListToolbar search={search} onSearchChange={setSearch} searchPlaceholder="Search resources" columnDefinitions={[{ key: 'name', label: 'Name', visibleByDefault: true }, { key: 'type', label: 'Type', visibleByDefault: true }]} visibleColumns={visibleColumns} onVisibleColumnsChange={setVisibleColumns} {...tutorToolbarProps} /></div></div><div className="min-h-0 flex-1 overflow-auto"><div className={tutorTableShell}><Table><TableHeader><TableRow className={tutorTableHeaderRow}>{visibleColumns.includes('name') ? <TableHead>Name</TableHead> : null}{visibleColumns.includes('type') ? <TableHead>Type</TableHead> : null}<TableHead className="w-16" /></TableRow></TableHeader><TableBody>{rows.map((option) => <TableRow key={option.resource_id} className={tutorTableBodyRow}>{visibleColumns.includes('name') ? <TableCell>{option.label}</TableCell> : null}{visibleColumns.includes('type') ? <TableCell>{kinds.find((item) => item.value === option.resource_kind)?.label}</TableCell> : null}<TableCell><UcatRowActions actions={[{ label: 'View', icon: <Eye className="h-4 w-4" />, onClick: () => setPreview(option) }, { label: 'Add', icon: <Plus className="h-4 w-4" />, onClick: () => setDraft((items) => [...items, { id: randomUuid(), placement: { resource_kind: option.resource_kind, resource_id: option.resource_id } }]) }]} /></TableCell></TableRow>)}{rows.length === 0 ? <TableRow><TableCell colSpan={visibleColumns.length + 1} className="py-6 text-center text-muted-foreground">No resources found.</TableCell></TableRow> : null}</TableBody></Table></div></div></DialogContent></Dialog>
    <Dialog open={!!preview} onOpenChange={(open) => { if (!open) setPreview(null) }}><DialogContent className="flex min-h-0 flex-col overflow-hidden sm:h-[75dvh] sm:max-w-4xl"><DialogHeader><DialogTitle>{preview?.label}</DialogTitle><DialogDescription>Resource preview</DialogDescription></DialogHeader>{preview ? <LessonResourcePreview option={preview} catalog={catalog} /> : null}<div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={() => setPreview(null)}>Close</Button>{picker && preview ? <Button type="button" onClick={() => { setDraft((items) => [...items, { id: randomUuid(), placement: { resource_kind: preview.resource_kind, resource_id: preview.resource_id } }]); setPreview(null) }}>Add</Button> : null}</div></DialogContent></Dialog>
  </DialogContent></Dialog>
}
