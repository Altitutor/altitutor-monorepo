'use client'

import { useEffect, useMemo, useState } from 'react'
import { useQueries } from '@tanstack/react-query'
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, ListToolbar, SegmentedControl, SkillTrainerItemPreview, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@altitutor/ui'
import { isUcatSkillTrainerKey, type Json } from '@altitutor/shared'
import { Eye, Plus } from 'lucide-react'
import { UcatLearningModuleLessonPreview } from '@/features/ucat/learning-modules/components/UcatLearningModuleLessonPreview'
import { CastTrainerInk } from './CastTrainerInk'
import { TrainerAnswers } from './TrainerAnswers'
import { CastQuestionInk } from './CastQuestionInk'
import { useInPersonCast } from './InPersonCast'
import { useOnlineCast } from './OnlineCast'
import { UcatRichContentBlock } from '@/features/ucat/question-engine-preview/UcatRichContentBlock'
import { UcatSetPreviewContent } from '@/features/ucat/sets/components/UcatSetPreviewContent'
import { UcatRowActions } from '@/features/ucat/shared/row-actions'
import { tutorTableBodyRow, tutorTableHeaderRow, tutorTableShell, tutorToolbarProps } from '@/shared/lib/tutor-visual'
import { useLiveModulePreview, useLiveQuestionPreview, useLiveSessionCatalog, useLiveTrainerPreview } from '../hooks/useLiveTeaching'
import { proseMirrorToPlainText } from '@/features/ucat/shared/lib/rich-text'
import { liveTeachingApi, type LivePreparationPlacement, type LiveResourceKind, type LiveResourcePlacement } from '../api/live-teaching'

type Tab = 'lessons' | 'modules' | 'trainers' | 'stems' | 'sets' | 'mocks'
export type LiveResourceOption = { id: string; label: string; tab: Tab; placement: LivePreparationPlacement; children: string[]; resources?: LiveResourcePlacement[]; trainerKey?: string }

export function useLiveResourceOptions(sessionId: string) {
  const catalog = useLiveSessionCatalog(sessionId)
  const options = useMemo<LiveResourceOption[]>(() => {
    const data = catalog.data
    if (!data) return []
    const resources: LiveResourceOption[] = [
      ...data.sets.map((item) => ({ id: item.id, label: typeof item.name === 'string' ? item.name : proseMirrorToPlainText(item.name as Json) || 'Set', tab: 'sets' as const, placement: { resource_kind: 'set' as const, resource_id: item.id }, children: [] })),
      ...data.mocks.map((item) => ({ id: item.id, label: item.name ?? 'Mock', tab: 'mocks' as const, placement: { resource_kind: 'mock' as const, resource_id: item.id }, children: [] })),
      ...data.modules.map((item) => ({ id: item.id, label: item.name, tab: 'modules' as const, placement: { resource_kind: 'learning-module' as const, resource_id: item.id }, children: [] })),
      ...data.trainers.map((item) => ({ id: item.id, label: item.name, tab: 'trainers' as const, placement: { resource_kind: 'skill-trainer' as const, resource_id: item.id }, children: [], trainerKey: item.key })),
      ...data.stems.map((item) => ({ id: item.id, label: proseMirrorToPlainText(item.name as Json) || 'Question stem', tab: 'stems' as const, placement: { resource_kind: 'stem' as const, resource_id: item.id }, children: [] })),
      ...data.questions.map((item) => ({ id: item.id, label: proseMirrorToPlainText(item.name as Json) || 'Question', tab: 'stems' as const, placement: { resource_kind: 'question' as const, resource_id: item.id }, children: [] })),
    ]
    const label = (kind: LiveResourceKind, id: string) => resources.find((item) => 'resource_kind' in item.placement && item.placement.resource_kind === kind && item.id === id)?.label ?? `${kind} resource`
    return [...data.lessons.map((item) => ({ id: item.id, label: item.name, tab: 'lessons' as const, placement: { lesson_id: item.id }, children: item.resources.map((resource) => resource.resource_kind === 'question' && resource.question_text ? proseMirrorToPlainText(resource.question_text) || 'Question' : label(resource.resource_kind, resource.resource_id)), resources: item.resources })), ...resources]
  }, [catalog.data])
  return { sessionId, options, loading: catalog.isLoading, error: catalog.isError }
}

export function LiveResourcePicker({ catalog, onAdd }: { catalog: ReturnType<typeof useLiveResourceOptions>; onAdd: (placement: LivePreparationPlacement, label: string, children?: string[]) => void }) {
  const [tab, setTab] = useState<Tab>('sets')
  const [search, setSearch] = useState('')
  const [preview, setPreview] = useState<LiveResourceOption | null>(null)
  const [visibleColumns, setVisibleColumns] = useState(['name', 'type'])
  const resourceTypes: Record<Tab, string> = { lessons: 'UCAT Lesson', modules: 'Learning module', trainers: 'Skill trainer', stems: 'Question', sets: 'Set', mocks: 'Mock' }
  const rows = catalog.options.filter((item) => item.tab === tab && item.label.toLowerCase().includes(search.trim().toLowerCase()))
  return (
    <div className="space-y-3">
      <h3 className="font-semibold">Add resource</h3>
      <SegmentedControl value={tab} onValueChange={(value) => setTab(value as Tab)} options={[{ value: 'lessons', label: 'Lessons' }, { value: 'modules', label: 'Learning modules' }, { value: 'trainers', label: 'Skill trainers' }, { value: 'stems', label: 'Questions' }, { value: 'sets', label: 'Sets' }, { value: 'mocks', label: 'Mocks' }]} />
      <div className="flex items-center gap-2"><Button type="button" variant="outline" onClick={() => setSearch('')}>All</Button><div className="min-w-0 flex-1"><ListToolbar search={search} onSearchChange={setSearch} searchPlaceholder="Search resources" columnDefinitions={[{ key: 'name', label: 'Name', visibleByDefault: true }, { key: 'type', label: 'Type', visibleByDefault: true }]} visibleColumns={visibleColumns} onVisibleColumnsChange={setVisibleColumns} {...tutorToolbarProps} /></div></div>
      {catalog.loading ? <p role="status">Loading resources…</p> : catalog.error ? <p role="alert">Could not load the resource catalog.</p> : (
        <div className={tutorTableShell}><Table><TableHeader><TableRow className={tutorTableHeaderRow}>{visibleColumns.includes('name') ? <TableHead>Name</TableHead> : null}{visibleColumns.includes('type') ? <TableHead>Type</TableHead> : null}<TableHead className="w-16" /></TableRow></TableHeader><TableBody>
          {rows.map((item) => <TableRow key={`${item.tab}-${item.id}`} data-resource-id={item.id} className={tutorTableBodyRow}>{visibleColumns.includes('name') ? <TableCell className="max-w-64 truncate">{item.label}</TableCell> : null}{visibleColumns.includes('type') ? <TableCell>{item.tab === 'stems' && 'resource_kind' in item.placement && item.placement.resource_kind === 'stem' ? 'Question stem' : resourceTypes[item.tab]}</TableCell> : null}<TableCell><UcatRowActions actions={[{ label: 'View', icon: <Eye className="h-4 w-4" />, onClick: () => setPreview(item) }, { label: 'Add', icon: <Plus className="h-4 w-4" />, onClick: () => onAdd(item.placement, item.label, item.children) }]} /></TableCell></TableRow>)}
          {rows.length === 0 ? <TableRow><TableCell colSpan={visibleColumns.length + 1} className="py-6 text-center text-muted-foreground">No resources found.</TableCell></TableRow> : null}
        </TableBody></Table></div>
      )}
      <Dialog open={!!preview} onOpenChange={(open) => { if (!open) setPreview(null) }}><DialogContent className="flex flex-col sm:h-[80vh] sm:max-w-4xl"><DialogHeader><DialogTitle>{preview?.label}</DialogTitle><DialogDescription>Resource preview</DialogDescription></DialogHeader>
        {preview ? <ResourcePreview item={preview} sessionId={catalog.sessionId} options={catalog.options} /> : null}
        <DialogFooter><Button type="button" variant="outline" onClick={() => setPreview(null)}>Close</Button><Button type="button" onClick={() => { if (preview) onAdd(preview.placement, preview.label, preview.children); setPreview(null) }}>Add</Button></DialogFooter>
      </DialogContent></Dialog>
    </div>
  )
}

export function ResourcePreview({ item, sessionId, options, live = false, allowInk = false, blockId }: { item: LiveResourceOption; sessionId: string; options: LiveResourceOption[]; live?: boolean; allowInk?: boolean; blockId?: string }) {
  const scoped = useLiveQuestionPreview(sessionId, item.tab === 'sets' ? 'set' : item.tab === 'stems' ? ('resource_kind' in item.placement && item.placement.resource_kind === 'question' ? 'question' : 'stem') : item.tab === 'mocks' ? 'mock' : null, item.id)
  const learningModule = useLiveModulePreview(sessionId, item.tab === 'modules' ? item.id : null)
  if (item.tab === 'sets' || item.tab === 'stems' || item.tab === 'mocks') {
    if (scoped.isError) return <p role="alert">Could not load this resource preview.</p>
    const details = scoped.data ?? []
    const catalog = details.map((detail) => ({ id: detail.id, text: proseMirrorToPlainText(detail.stem_text), questionsCount: detail.questions.length }))
    const groups = item.tab === 'mocks' ? Array.from(new Set(details.flatMap((detail) => detail.group_id ? [detail.group_id] : []))).map((id) => ({
      id, label: details.find((detail) => detail.group_id === id)?.group_label ?? 'Set', stemIds: details.filter((detail) => detail.group_id === id).map((detail) => detail.id),
    })) : undefined
    return <div className="min-h-0 flex-1"><UcatSetPreviewContent stemIds={details.map((detail) => detail.id)} stemCatalog={catalog} scopedDetails={details} navigatorGroups={groups} showAnswer={false} interactive={live} showAnswerPanel={live} isLoading={scoped.isLoading} renderQuestionSurface={live && allowInk ? (key, render, questionId) => <CastQuestionInk questionKey={key} questionId={questionId} blockId={blockId} automatic>{render}</CastQuestionInk> : undefined} /></div>
  }
  if (item.tab === 'modules') {
    if (learningModule.isLoading) return <p role="status">Loading learning module…</p>
    if (learningModule.isError || !learningModule.data) return <p role="alert">Could not load the learning module.</p>
    return <ScopedModulePreview sessionId={sessionId} module={learningModule.data} options={options} live={live} allowInk={allowInk} blockId={blockId} />
  }
  if (item.tab === 'lessons') return <LessonPreview lesson={item} sessionId={sessionId} options={options} />
  return <TrainerPreview sessionId={sessionId} trainerId={item.id} trainerKey={item.trainerKey ?? ''} blockId={blockId} allowInk={live && allowInk} showAnswers={live} />
}

function LessonPreview({ lesson, sessionId, options }: { lesson: LiveResourceOption; sessionId: string; options: LiveResourceOption[] }) {
  const [index, setIndex] = useState(0)
  const resources = lesson.resources ?? []
  const current = resources[index]
  const option = current ? options.find((item) => 'resource_kind' in item.placement && item.placement.resource_kind === current.resource_kind && item.id === current.resource_id) ?? (current.resource_kind === 'question' ? { id: current.resource_id, label: lesson.children[index] || 'Question', tab: 'stems' as const, placement: current, children: [] } : null) : null
  if (resources.length === 0) return <p className="min-h-0 flex-1 text-sm text-muted-foreground">This Lesson has no content.</p>
  return <div className="flex min-h-0 flex-1 flex-col gap-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-medium">{index + 1} of {resources.length}: {option?.label ?? lesson.children[index]}</p><div className="flex gap-2"><Button type="button" variant="outline" disabled={index === 0} onClick={() => setIndex(index - 1)}>Previous block</Button><Button type="button" variant="outline" disabled={index === resources.length - 1} onClick={() => setIndex(index + 1)}>Next block</Button></div></div>
    {option ? <ResourcePreview key={`${index}-${option.id}`} item={option} sessionId={sessionId} options={options} /> : <p role="alert">This Lesson resource is unavailable.</p>}
  </div>
}

function ScopedModulePreview({ sessionId, module, options, live, allowInk, blockId }: { sessionId: string; module: Awaited<ReturnType<typeof liveTeachingApi.modulePreview>>; options: LiveResourceOption[]; live: boolean; allowInk: boolean; blockId?: string }) {
  const cast = useInPersonCast()
  const online = useOnlineCast()
  const blocks = module.blocks.map((row) => ({ ...row, clientId: row.id }))
  const stemIds = Array.from(new Set(blocks.flatMap((block) => block.question_stem_id ? [block.question_stem_id] : [])))
  const questions = useQueries({ queries: stemIds.map((id) => ({
    queryKey: ['ucat', 'live-session', sessionId, 'question-preview', 'stem', id],
    queryFn: () => liveTeachingApi.questionPreview(sessionId, 'stem', id),
  })) })
  if (questions.some((query) => query.isLoading)) return <p role="status">Loading learning module questions…</p>
  if (questions.some((query) => query.isError)) return <p role="alert">Could not load the learning module questions.</p>
  const details = questions.flatMap((query) => query.data ?? [])
  return <div className="min-h-0 flex-1 overflow-auto"><UcatLearningModuleLessonPreview live={live} title={module.title} description={module.description ?? ''} blocks={blocks} stemOptions={details.map((detail) => ({ id: detail.id, text: proseMirrorToPlainText(detail.stem_text) }))} scopedDetails={details} renderQuestionSurface={live && allowInk ? (key, render, questionId, moduleBlockId) => <CastQuestionInk questionKey={key} questionId={questionId} blockId={blockId} moduleBlockId={moduleBlockId}>{render}</CastQuestionInk> : undefined} renderCastControl={live && blockId && (cast?.enabled || online?.enabled) ? (block) => block.id && cast?.enabled && ['text', 'file', 'video'].includes(block.block_type) ? <Button type="button" variant="outline" size="sm" onClick={() => cast.present({ kind: block.block_type === 'text' ? 'content' : block.block_type as 'file' | 'video', blockId, moduleBlockId: block.id! })}>Present {block.block_type}</Button> : block.id && online?.enabled && ['text', 'file', 'video'].includes(block.block_type) ? <Button type="button" variant="outline" size="sm" onClick={() => online.select({ kind: block.block_type === 'text' ? 'lesson' : block.block_type as 'file' | 'video', sessionId, blockId, itemId: block.id! })}>Present {block.block_type}</Button> : null : undefined} renderSkillTrainer={(trainerId, moduleBlockId) => {
    const trainer = options.find((option) => option.tab === 'trainers' && option.id === trainerId)
    return trainer ? <TrainerPreview sessionId={sessionId} trainerId={trainerId} trainerKey={trainer.trainerKey ?? ''} blockId={live && moduleBlockId ? blockId : undefined} moduleBlockId={live && blockId ? moduleBlockId ?? undefined : undefined} allowInk={live && allowInk} showAnswers={live} /> : <p role="alert">This skill trainer is unavailable.</p>
  }} /></div>
}

function TrainerPreview({ sessionId, trainerId, trainerKey, blockId, moduleBlockId, allowInk = false, showAnswers = false }: { sessionId: string; trainerId: string; trainerKey: string; blockId?: string; moduleBlockId?: string; allowInk?: boolean; showAnswers?: boolean }) {
  const query = useLiveTrainerPreview(sessionId, trainerId, blockId, moduleBlockId)
  const [index, setIndex] = useState(0)
  const items = query.data ?? []
  const current = items[index]
  const cast = useInPersonCast()
  const online = useOnlineCast()
  const onlineSelect = online?.select
  const onlineClear = online?.clearItem
  const onlineEnabled = online?.enabled ?? false
  const present = cast?.present
  const clearItem = cast?.clearItem
  const enabled = cast?.enabled ?? false
  const itemId = current?.id
  useEffect(() => { if (enabled && blockId && !moduleBlockId && itemId) present?.({ kind: 'trainer', blockId, itemId, moduleBlockId: null }) }, [enabled, blockId, moduleBlockId, itemId, present])
  useEffect(() => {
    if (onlineEnabled && blockId && !moduleBlockId && itemId) onlineSelect?.({ kind: 'trainer', sessionId, blockId, itemId, moduleBlockId: null })
    return () => { if (itemId) onlineClear?.(itemId, moduleBlockId) }
  }, [onlineEnabled, blockId, moduleBlockId, itemId, onlineSelect, onlineClear, sessionId])
  useEffect(() => () => { if (itemId) clearItem?.(itemId, moduleBlockId ?? null) }, [clearItem, itemId, moduleBlockId])
  if (query.isLoading) return <p role="status">Loading skill trainer…</p>
  if (query.isError) return <p role="alert">Could not load the skill trainer.</p>
  if (!isUcatSkillTrainerKey(trainerKey)) return <p role="alert">This skill trainer cannot be previewed.</p>
  if (!current) return <p className="min-h-0 flex-1 text-sm text-muted-foreground">No approved active questions are available.</p>
  const content = (renderInkRegion?: (name: string, content: React.ReactNode) => React.ReactNode) => <SkillTrainerItemPreview trainerKey={trainerKey} content={current.content} contentKey={current.id} showAnswer={false} renderInkRegion={renderInkRegion} RichContent={({ json, plainText, className }) => <UcatRichContentBlock json={json} plainText={plainText} textTone="theme" className={className} />} />
  return <div className={`flex min-h-0 flex-col gap-3 overflow-hidden ${moduleBlockId && allowInk ? 'h-[min(50vh,420px)] flex-none' : 'flex-1'}`}>
    <p className="text-sm text-muted-foreground">Question {index + 1} of {items.length}</p>
    {moduleBlockId && blockId && (enabled || onlineEnabled) ? <Button type="button" variant="outline" size="sm" onClick={() => { if (onlineEnabled) onlineSelect?.({ kind: 'trainer', sessionId, blockId, moduleBlockId, itemId: current.id }); else present?.({ kind: 'trainer', blockId, moduleBlockId, itemId: current.id }) }}>Present trainer</Button> : null}
    <div className="min-h-0 flex-1 overflow-auto">{allowInk ? <CastTrainerInk itemId={current.id} moduleBlockId={moduleBlockId}>{(region) => region('Question', content(region))}</CastTrainerInk> : content()}</div>
    {showAnswers ? <TrainerAnswers trainerKey={trainerKey} content={current.content} /> : null}
    <div className="flex shrink-0 gap-2"><Button type="button" variant="outline" disabled={index === 0} onClick={() => setIndex(index - 1)}>Previous</Button><Button type="button" variant="outline" disabled={index >= items.length - 1} onClick={() => setIndex(index + 1)}>Next</Button></div>
  </div>
}
