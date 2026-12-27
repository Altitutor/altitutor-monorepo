'use client'

import { useEffect, useMemo, useState } from 'react'
import { useQueries } from '@tanstack/react-query'
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, ListToolbar, SkillTrainerItemPreview, Table, TableBody, TableCell, TableHead, TableHeader, TablePagination, TableRow } from '@altitutor/ui'
import { isUcatSkillTrainerKey, type DataTableFilterDefinition } from '@altitutor/shared'
import { useDebounce } from '@altitutor/shared/hooks'
import { Eye, Plus } from 'lucide-react'
import { UcatLearningModuleLessonPreview } from '@/features/ucat/learning-modules/components/UcatLearningModuleLessonPreview'
import { useUcatCategories, useUcatSections, useUcatTags } from '@/features/ucat/questions/hooks/useUcatQuestions'
import { buildSetCatalogFilterDefinitions } from '@/features/ucat/shared/lib/set-catalog-filters'
import { buildStemCatalogFilterDefinitions } from '@/features/ucat/shared/lib/stem-catalog-filters'
import {
  UCAT_FILTER_NOT_IN_ANY_MOCK, UCAT_FILTER_NOT_IN_ANY_SET, UCAT_FILTER_NOT_IN_PRACTICE_POOL, UCAT_FILTER_PRACTICE_POOL,
} from '@/features/ucat/shared/lib/table-filter-sentinel'
import { UCAT_LEARNING_MODULE_SECTION_NONE } from '@/features/ucat/learning-modules/hooks/useUcatLearningModulesTable'
import { UcatRichContentBlock } from '@/features/ucat/question-engine-preview/UcatRichContentBlock'
import { UcatSetPreviewContent } from '@/features/ucat/sets/components/UcatSetPreviewContent'
import { UcatRowActions } from '@/features/ucat/shared/row-actions'
import { proseMirrorToPlainText } from '@/features/ucat/shared/lib/rich-text'
import { tutorTableBodyRow, tutorTableHeaderRow, tutorTableShell, tutorToolbarProps } from '@/shared/lib/tutor-visual'
import { useLiveCatalogPage, useLiveModulePreview, useLiveQuestionPreview, useLiveResourceMetadata, useLiveTrainerPreview } from '../hooks/useLiveTeaching'
import { liveTeachingApi, type LiveCatalogFilters, type LiveCatalogItem, type LiveCatalogKind, type LivePreparationPlacement, type LiveResourceKind, type LiveResourceMetadata, type LiveResourcePlacement } from '../api/live-teaching'
import { CastTrainerInk } from './CastTrainerInk'
import { TrainerAnswers } from './TrainerAnswers'
import { CastQuestionInk } from './CastQuestionInk'
import { useInPersonCast } from './InPersonCast'
import { useOnlineCast } from './OnlineCast'
import { LessonResourcePreview } from './LessonResourcePreview'

type Tab = 'lessons' | 'modules' | 'trainers' | 'stems' | 'sets' | 'mocks'
export type LiveResourceOption = {
  id: string
  label: string
  tab: Tab
  placement: LivePreparationPlacement
  children: string[]
  resources?: LiveResourceMetadata[]
  stemId?: string
  trainerKey?: string
}

const resourceKinds: Record<LiveResourceKind, { label: string; tab: Tab }> = {
  'learning-module': { label: 'Learning module', tab: 'modules' },
  'skill-trainer': { label: 'Skill trainer', tab: 'trainers' },
  question: { label: 'Question', tab: 'stems' },
  stem: { label: 'Question stem', tab: 'stems' },
  set: { label: 'Set', tab: 'sets' },
  mock: { label: 'Mock', tab: 'mocks' },
}

const tabs: { kind: LiveCatalogKind; label: string }[] = [
  { kind: 'lesson', label: 'Lessons' },
  { kind: 'learning-module', label: 'Learning modules' },
  { kind: 'skill-trainer', label: 'Skill trainers' },
  { kind: 'questions', label: 'Questions' },
  { kind: 'set', label: 'Sets' },
  { kind: 'mock', label: 'Mocks' },
]

const visibility: DataTableFilterDefinition = {
  key: 'visibility',
  label: 'Visibility',
  options: [{ label: 'Public', value: 'public' }, { label: 'Private', value: 'private' }],
}

const numberOfQuestions: DataTableFilterDefinition = {
  key: 'question_count',
  label: 'Questions',
  type: 'number-range',
  minKey: 'question_count_min',
  maxKey: 'question_count_max',
}

const questionVisibility: DataTableFilterDefinition = {
  ...visibility,
  options: [
    ...visibility.options ?? [],
    { label: 'Practice pool', value: UCAT_FILTER_PRACTICE_POOL },
    { label: 'Not in practice pool', value: UCAT_FILTER_NOT_IN_PRACTICE_POOL },
  ],
}

const membershipByTab = {
  questions: { relatedKind: 'set', key: 'question_set_id', label: 'Set', emptyValue: UCAT_FILTER_NOT_IN_ANY_SET },
  set: { relatedKind: 'mock', key: 'ucat_mock_id', label: 'Mock', emptyValue: UCAT_FILTER_NOT_IN_ANY_MOCK },
} as const

function useLiveCatalogMembership(sessionId: string | null, kind: LiveCatalogKind, active: boolean, filters: LiveCatalogFilters, search: string): DataTableFilterDefinition | null {
  const membership = kind === 'questions' || kind === 'set' ? membershipByTab[kind] : null
  const relatedKind = membership?.relatedKind ?? 'set'
  const debouncedSearch = useDebounce(search.trim(), 250)
  const choices = useLiveCatalogPage(sessionId, relatedKind, debouncedSearch, 1, {}, active && membership !== null)
  const selection = useLiveResourceMetadata(sessionId, active && membership
    ? (filters[membership.key] ?? []).flatMap((id): LiveResourcePlacement[] =>
        typeof id === 'string' && id !== membership.emptyValue ? [{ resource_id: id, resource_kind: relatedKind }] : [])
    : [])
  if (!membership) return null

  const options = new Map<string, string>()
  options.set(membership.emptyValue, `Not in any ${membership.label.toLowerCase()}`)
  for (const item of [...choices.data?.items ?? [], ...selection.data ?? []]) {
    options.set(item.id, item.label ?? 'Untitled')
  }

  return {
    key: membership.key,
    label: membership.label,
    options: Array.from(options, ([value, label]) => ({ value, label })),
    searchable: true,
    searchPlaceholder: `Search ${membership.label.toLowerCase()}s...`,
  }
}

function useLiveCatalogFilterDefinitions(kind: LiveCatalogKind, active: boolean, filters: LiveCatalogFilters, membership: DataTableFilterDefinition | null) {
  const sections = useUcatSections(active && (kind === 'questions' || kind === 'set' || kind === 'learning-module' || kind === 'skill-trainer'))
  const categories = useUcatCategories(active && kind === 'questions')
  const tags = useUcatTags(active && kind === 'questions')
  const sectionOptions = (sections.data ?? []).flatMap((section) => section.id
    ? [{ label: section.name ?? `Section ${section.section_number ?? ''}`, value: section.id }]
    : [])

  switch (kind) {
    case 'questions':
      return [
        ...buildStemCatalogFilterDefinitions(sections.data ?? [], categories.data ?? [], tags.data ?? [], filters)
          .filter((definition) => definition.key !== 'status' && definition.key !== 'visibility'),
        questionVisibility,
        numberOfQuestions,
        ...(membership ? [membership] : []),
      ]
    case 'set':
      return [...buildSetCatalogFilterDefinitions(sections.data), ...(membership ? [membership] : [])]
    case 'learning-module':
      return [visibility, {
        key: 'section_id',
        label: 'Section',
        options: [{ label: 'No section', value: UCAT_LEARNING_MODULE_SECTION_NONE }, ...sectionOptions],
      }]
    case 'skill-trainer':
      return [{ key: 'section_id', label: 'Section', options: sectionOptions }]
    case 'mock':
      return [visibility]
    case 'lesson':
      return []
  }
}

function resourceOption(placement: LiveResourcePlacement, metadata?: LiveResourceMetadata): LiveResourceOption {
  const resource = resourceKinds[placement.resource_kind]
  return {
    id: placement.resource_id,
    placement,
    label: metadata?.label ?? resource.label,
    tab: resource.tab,
    children: [],
    stemId: metadata?.stemId ?? undefined,
    trainerKey: metadata?.trainerKey ?? undefined,
  }
}

function toResourceOption(item: LiveCatalogItem): LiveResourceOption {
  return item.kind === 'lesson'
    ? { id: item.id, label: item.label, tab: 'lessons', placement: { lesson_id: item.id }, children: item.resources.map((resource) => resource.label ?? resourceKinds[resource.kind].label), resources: item.resources }
    : resourceOption({ resource_kind: item.kind, resource_id: item.id }, item)
}

export function useLiveResourceOptions(sessionId: string | null, placements: readonly LiveResourcePlacement[]) {
  const metadata = useLiveResourceMetadata(sessionId, placements)
  const options = useMemo(() => {
    const byPlacement = new Map(metadata.data?.map((item) => [`${item.kind}:${item.id}`, item]))
    return placements.map((placement) => resourceOption(placement, byPlacement.get(`${placement.resource_kind}:${placement.resource_id}`)))
  }, [metadata.data, placements])
  return { options, isLoading: metadata.isLoading }
}

export function LiveResourcePicker({
  sessionId,
  active = true,
  includeLessons = Boolean(sessionId),
  onAdd,
}: {
  sessionId: string | null
  active?: boolean
  includeLessons?: boolean
  onAdd: (placement: LivePreparationPlacement, label: string, children?: string[]) => void
}) {
  const [kind, setKind] = useState<LiveCatalogKind>('set')
  const [search, setSearch] = useState('')
  const [debounced, setDebounced] = useState('')
  const [filters, setFilters] = useState<LiveCatalogFilters>({})
  const [membershipSearch, setMembershipSearch] = useState('')
  const [page, setPage] = useState(1)
  const [preview, setPreview] = useState<LiveResourceOption | null>(null)
  const [visibleColumns, setVisibleColumns] = useState(['name', 'type'])
  const awaitingSearch = search.trim() !== debounced
  const catalog = useLiveCatalogPage(sessionId, kind, debounced, page, filters, active && !awaitingSearch)
  const membership = useLiveCatalogMembership(sessionId, kind, active, filters, membershipSearch)
  const filterDefinitions = useLiveCatalogFilterDefinitions(kind, active, filters, membership)
  const rows = (catalog.data?.items ?? []).map(toResourceOption)

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search.trim()), 250)
    return () => clearTimeout(timer)
  }, [search])

  function add(option: LiveResourceOption) {
    onAdd(option.placement, option.label, option.children)
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div aria-label="Resource type" className="flex shrink-0 flex-wrap gap-2">
        {tabs.filter((tab) => includeLessons || tab.kind !== 'lesson').map((tab) => (
          <Button key={tab.kind} type="button" size="sm" variant={tab.kind === kind ? 'default' : 'outline'} aria-pressed={tab.kind === kind} onClick={() => {
            if (kind === tab.kind) return
            setKind(tab.kind)
            setFilters({})
            setMembershipSearch('')
            setPage(1)
          }}>
            {tab.label}
          </Button>
        ))}
      </div>
      <ListToolbar
        search={search}
        onSearchChange={(value) => { setSearch(value.slice(0, 200)); setPage(1) }}
        searchPlaceholder="Search resources"
        filterDefinitions={filterDefinitions}
        filters={filters}
        onFiltersChange={(next) => { setFilters(next); setPage(1) }}
        onFilterSearchChange={(key, value) => {
          if (key === membership?.key) setMembershipSearch(value.slice(0, 200))
        }}
        columnDefinitions={[
          { key: 'name', label: 'Name', visibleByDefault: true },
          { key: 'type', label: 'Type', visibleByDefault: true },
        ]}
        visibleColumns={visibleColumns}
        onVisibleColumnsChange={setVisibleColumns}
        {...tutorToolbarProps}
      />
      <div className="min-h-0 flex-1 overflow-auto">
        {awaitingSearch || catalog.isPending ? <p role="status">Loading resources…</p> : catalog.isError ? (
          <div className="flex items-center justify-between gap-2">
            <p role="alert">Could not load these resources.</p>
            <Button type="button" variant="outline" size="sm" onClick={() => void catalog.refetch()}>Retry</Button>
          </div>
        ) : (
          <div className={tutorTableShell}>
            <Table>
              <TableHeader><TableRow className={tutorTableHeaderRow}>
                {visibleColumns.includes('name') ? <TableHead>Name</TableHead> : null}
                {visibleColumns.includes('type') ? <TableHead>Type</TableHead> : null}
                <TableHead className="w-12"><span className="sr-only">Actions</span></TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {rows.map((item) => (
                  <TableRow key={`${item.tab}-${item.id}`} data-resource-id={item.id} className={tutorTableBodyRow}>
                    {visibleColumns.includes('name') ? <TableCell className="max-w-56 truncate">{item.label}</TableCell> : null}
                    {visibleColumns.includes('type') ? <TableCell>{'resource_kind' in item.placement ? resourceKinds[item.placement.resource_kind].label : 'Lesson'}</TableCell> : null}
                    <TableCell><UcatRowActions actions={[
                      { label: 'View', icon: <Eye className="h-4 w-4" />, onClick: () => setPreview(item) },
                      { label: 'Add', icon: <Plus className="h-4 w-4" />, onClick: () => add(item) },
                    ]} /></TableCell>
                  </TableRow>
                ))}
                {rows.length === 0 ? <TableRow><TableCell colSpan={visibleColumns.length + 1} className="py-6 text-center text-muted-foreground">No resources found.</TableCell></TableRow> : null}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
      {catalog.data && !awaitingSearch ? <TablePagination page={page} pageSize={25} hasNextPage={catalog.data.hasMore} onPageChange={setPage} showPageSizeSelector={false} /> : null}
      {preview ? <ResourcePreviewDialog item={preview} sessionId={sessionId} onClose={() => setPreview(null)} onAdd={() => { add(preview); setPreview(null) }} /> : null}
    </div>
  )
}

export function ResourcePreviewDialog({ item, sessionId, onClose, onAdd }: {
  item: LiveResourceOption
  sessionId: string | null
  onClose: () => void
  onAdd?: () => void
}) {
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="flex min-h-0 flex-col overflow-hidden sm:h-[80dvh] sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{item.label}</DialogTitle>
          <DialogDescription>Resource preview</DialogDescription>
        </DialogHeader>
        {item.tab === 'lessons' ? <LessonPreview lesson={item} sessionId={sessionId} /> : (
          sessionId ? <ResourcePreview item={item} sessionId={sessionId} /> : <LessonResourcePreview item={item} />
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>Close</Button>
          {onAdd ? <Button type="button" onClick={onAdd}>Add</Button> : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function ResourcePreview({ item, sessionId, live = false, allowInk = false, blockId }: { item: LiveResourceOption; sessionId: string; options?: LiveResourceOption[]; live?: boolean; allowInk?: boolean; blockId?: string }) {
  const trainerMetadata = useLiveResourceMetadata(sessionId, item.tab === 'trainers' && !item.trainerKey ? [{ resource_kind: 'skill-trainer', resource_id: item.id }] : [])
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
    return <ScopedModulePreview sessionId={sessionId} module={learningModule.data} live={live} allowInk={allowInk} blockId={blockId} />
  }
  if (item.tab === 'lessons') return <LessonPreview lesson={item} sessionId={sessionId} />
  if (trainerMetadata.isLoading) return <p role="status">Loading skill trainer…</p>
  return <TrainerPreview sessionId={sessionId} trainerId={item.id} trainerKey={item.trainerKey ?? trainerMetadata.data?.[0]?.trainerKey ?? ''} blockId={blockId} allowInk={live && allowInk} showAnswers={live} />
}

function LessonPreview({ lesson, sessionId }: { lesson: LiveResourceOption; sessionId: string | null }) {
  const [index, setIndex] = useState(0)
  const resources = lesson.resources ?? []
  const current = resources[index]
  const option = current ? toResourceOption(current) : null
  if (resources.length === 0) return <p className="min-h-0 flex-1 text-sm text-muted-foreground">This Lesson has no content.</p>
  return <div className="flex min-h-0 flex-1 flex-col gap-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-medium">{index + 1} of {resources.length}: {option?.label ?? lesson.children[index]}</p><div className="flex gap-2"><Button type="button" variant="outline" disabled={index === 0} onClick={() => setIndex(index - 1)}>Previous block</Button><Button type="button" variant="outline" disabled={index === resources.length - 1} onClick={() => setIndex(index + 1)}>Next block</Button></div></div>
    {option ? (
      sessionId
        ? <ResourcePreview key={`${index}-${option.id}`} item={option} sessionId={sessionId} />
        : <LessonResourcePreview key={`${index}-${option.id}`} item={option} />
    ) : <p role="alert">This Lesson resource is unavailable.</p>}
  </div>
}

function ScopedModulePreview({ sessionId, module, live, allowInk, blockId }: { sessionId: string; module: Awaited<ReturnType<typeof liveTeachingApi.modulePreview>>; live: boolean; allowInk: boolean; blockId?: string }) {
  const cast = useInPersonCast()
  const online = useOnlineCast()
  const blocks = module.blocks.map((row) => ({ ...row, clientId: row.id }))
  const trainerMetadata = useLiveResourceMetadata(sessionId, blocks.flatMap((block) => block.skill_trainer_id
    ? [{ resource_kind: 'skill-trainer', resource_id: block.skill_trainer_id }]
    : []))
  const stemIds = Array.from(new Set(blocks.flatMap((block) => block.question_stem_id ? [block.question_stem_id] : [])))
  const questions = useQueries({ queries: stemIds.map((id) => ({
    queryKey: ['ucat', 'live-session', sessionId, 'question-preview', 'stem', id],
    queryFn: () => liveTeachingApi.questionPreview(sessionId, 'stem', id),
  })) })
  if (questions.some((query) => query.isLoading)) return <p role="status">Loading learning module questions…</p>
  if (questions.some((query) => query.isError)) return <p role="alert">Could not load the learning module questions.</p>
  const details = questions.flatMap((query) => query.data ?? [])
  return <div className="min-h-0 flex-1 overflow-auto"><UcatLearningModuleLessonPreview live={live} title={module.title} description={module.description ?? ''} blocks={blocks} stemOptions={details.map((detail) => ({ id: detail.id, text: proseMirrorToPlainText(detail.stem_text) }))} scopedDetails={details} renderQuestionSurface={live && allowInk ? (key, render, questionId, moduleBlockId) => <CastQuestionInk questionKey={key} questionId={questionId} blockId={blockId} moduleBlockId={moduleBlockId}>{render}</CastQuestionInk> : undefined} renderCastControl={live && blockId && (cast?.enabled || online?.enabled) ? (block) => block.id && cast?.enabled && ['text', 'file', 'video'].includes(block.block_type) ? <Button type="button" variant="outline" size="sm" onClick={() => cast.present({ kind: block.block_type === 'text' ? 'content' : block.block_type as 'file' | 'video', blockId, moduleBlockId: block.id! })}>Present {block.block_type}</Button> : block.id && online?.enabled && ['text', 'file', 'video'].includes(block.block_type) ? <Button type="button" variant="outline" size="sm" onClick={() => online.select({ kind: block.block_type === 'text' ? 'lesson' : block.block_type as 'file' | 'video', sessionId, blockId, itemId: block.id! })}>Present {block.block_type}</Button> : null : undefined} renderSkillTrainer={(trainerId, moduleBlockId) => {
    const trainer = trainerMetadata.data?.find((item) => item.id === trainerId)
    if (trainerMetadata.isLoading) return <p role="status">Loading skill trainer…</p>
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
