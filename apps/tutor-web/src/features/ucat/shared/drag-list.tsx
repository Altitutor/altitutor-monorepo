'use client'

import { DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, closestCenter } from '@dnd-kit/core'
import { SortableContext, verticalListSortingStrategy, useSortable, arrayMove, sortableKeyboardCoordinates } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ArrowDown, ArrowUp, GripVertical, Minus, Pencil } from 'lucide-react'
import { Button } from '@altitutor/ui'
import { cn } from '@/shared/utils'
import { tutorBtnIconOutline, tutorCardCn } from '@/shared/lib/tutor-visual'

/** Reorders visible ids after drag while preserving hidden ids in the full list. */
export function mergeVisibleOrderIntoFull(
  fullIds: string[],
  previousVisibleIds: string[],
  nextVisibleIds: string[],
): string[] {
  const visibleSet = new Set(previousVisibleIds)
  const result: string[] = []
  let visibleIndex = 0

  for (const id of fullIds) {
    if (visibleSet.has(id)) {
      result.push(nextVisibleIds[visibleIndex] ?? id)
      visibleIndex += 1
    } else {
      result.push(id)
    }
  }

  return result
}

export function UcatSortableList({
  ids,
  renderLabel,
  onChange,
  onRemove,
  onEdit,
  disableReorder = false,
  flatCard = false,
  showMoveButtons = false,
  renderActions,
}: {
  ids: string[]
  renderLabel: (id: string, index: number) => React.ReactNode
  onChange: (ids: string[]) => void
  onRemove?: (id: string) => void
  onEdit?: (id: string) => void
  disableReorder?: boolean
  flatCard?: boolean
  showMoveButtons?: boolean
  renderActions?: (id: string, index: number) => React.ReactNode
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  if (disableReorder) {
    return (
      <div className="space-y-2">
        {ids.map((id, index) => (
          <ListRow
            key={id}
            label={renderLabel(id, index)}
            onRemove={onRemove ? () => onRemove(id) : undefined}
            onEdit={onEdit ? () => onEdit(id) : undefined}
            showDragHandle={false}
            flatCard={flatCard}
            actions={renderActions?.(id, index)}
          />
        ))}
      </div>
    )
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={(event) => {
        const { active, over } = event
        if (!over || active.id === over.id) return
        const oldIndex = ids.indexOf(String(active.id))
        const newIndex = ids.indexOf(String(over.id))
        if (oldIndex < 0 || newIndex < 0) return
        onChange(arrayMove(ids, oldIndex, newIndex))
      }}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <div className="space-y-2">
          {ids.map((id, index) => (
            <SortableRow
              key={id}
              id={id}
              label={renderLabel(id, index)}
              onRemove={onRemove ? () => onRemove(id) : undefined}
              onMoveUp={showMoveButtons && index > 0 ? () => onChange(arrayMove(ids, index, index - 1)) : undefined}
              onMoveDown={showMoveButtons && index < ids.length - 1 ? () => onChange(arrayMove(ids, index, index + 1)) : undefined}
              onEdit={onEdit ? () => onEdit(id) : undefined}
              flatCard={flatCard}
              actions={renderActions?.(id, index)}
            />
          ))}
        </div>
      </SortableContext>
    </DndContext>
  )
}

function ListRow({
  label,
  onRemove,
  onEdit,
  onMoveUp,
  onMoveDown,
  removeButtonVariant = 'outline',
  showDragHandle,
  dragHandleProps,
  isDragging = false,
  setNodeRef,
  style,
  flatCard = false,
  actions,
}: {
  label: React.ReactNode
  onRemove?: () => void
  onEdit?: () => void
  onMoveUp?: () => void
  onMoveDown?: () => void
  removeButtonVariant?: 'outline' | 'destructive'
  showDragHandle: boolean
  dragHandleProps?: {
    attributes: React.HTMLAttributes<HTMLElement>
    listeners: React.HTMLAttributes<HTMLElement> | undefined
  }
  isDragging?: boolean
  setNodeRef?: (node: HTMLElement | null) => void
  style?: React.CSSProperties
  flatCard?: boolean
  actions?: React.ReactNode
}) {
  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        tutorCardCn('p-3'),
        flatCard && 'shadow-none dark:shadow-none',
        isDragging && 'opacity-60',
      )}
    >
      <div className="flex items-start gap-2 sm:gap-3">
        {showDragHandle ? (
          <button
            type="button"
            aria-label="Drag to reorder"
            className="mt-0.5 shrink-0 cursor-grab text-muted-foreground"
            {...dragHandleProps?.attributes}
            {...dragHandleProps?.listeners}
          >
            <GripVertical className="h-4 w-4" />
          </button>
        ) : (
          <span className="mt-0.5 w-4 shrink-0" aria-hidden />
        )}
        <div className="min-w-0 flex-1 text-sm">{label}</div>
        <div className="flex shrink-0 items-center gap-1">
          {onEdit ? (
            <Button
              type="button"
              variant="outline"
              size="icon"
              className={cn(tutorBtnIconOutline, 'text-muted-foreground hover:text-foreground')}
              onClick={onEdit}
            >
              <Pencil className="h-4 w-4" />
            </Button>
          ) : null}
          {onMoveUp ? <Button type="button" variant="outline" size="icon" className={tutorBtnIconOutline} onClick={onMoveUp} aria-label="Move up"><ArrowUp className="h-4 w-4" /></Button> : null}
          {onMoveDown ? <Button type="button" variant="outline" size="icon" className={tutorBtnIconOutline} onClick={onMoveDown} aria-label="Move down"><ArrowDown className="h-4 w-4" /></Button> : null}
          {onRemove ? (
            <Button
              type="button"
              aria-label="Remove"
              variant={removeButtonVariant === 'destructive' ? 'destructive' : 'outline'}
              size="icon"
              className={
                removeButtonVariant === 'outline'
                  ? cn(
                      tutorBtnIconOutline,
                      '!text-destructive ring-destructive/35 hover:!text-destructive hover:bg-destructive/10',
                    )
                  : undefined
              }
              onClick={onRemove}
            >
              <Minus className="h-4 w-4" />
            </Button>
          ) : null}
          {actions}
        </div>
      </div>
    </div>
  )
}

export function SortableRow({
  id,
  label,
  onRemove,
  onEdit,
  onMoveUp,
  onMoveDown,
  removeButtonVariant = 'outline',
  flatCard = false,
  actions,
}: {
  id: string
  label: React.ReactNode
  onRemove?: () => void
  onEdit?: () => void
  onMoveUp?: () => void
  onMoveDown?: () => void
  removeButtonVariant?: 'outline' | 'destructive'
  flatCard?: boolean
  actions?: React.ReactNode
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id })
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  }

  return (
    <ListRow
      label={label}
      onRemove={onRemove}
      onEdit={onEdit}
      onMoveUp={onMoveUp}
      onMoveDown={onMoveDown}
      removeButtonVariant={removeButtonVariant}
      showDragHandle
      dragHandleProps={{ attributes, listeners }}
      isDragging={isDragging}
      setNodeRef={setNodeRef}
      style={style}
      flatCard={flatCard}
      actions={actions}
    />
  )
}
