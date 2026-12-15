'use client';

import { useCallback, useEffect, useEffectEvent, useId, useRef, useState, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type RefObject } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { cn } from '@/shared/utils';
import type { WorkbookCellFormat } from '../cell-format';
import type { WorkbookCell } from '../types';
import {
  cellCommitOffset, cellLabel, columnLabel, extendFillRange, formulaReferenceShortcuts, headerSelection, rangeBounds, singleCell, workbookCellKey,
  type CellAddress, type CellRange, type WorkbookMenuTarget,
} from '../selection';

type SelectionDrag = { anchor: CellAddress; reference: boolean; referenceInFormulaBar?: boolean;
  fill?: { source: CellRange; target: ReturnType<typeof extendFillRange> } };

type WorkbookGridProps = {
  sheetName: string;
  rowCount: number;
  columnCount: number;
  values: Readonly<Record<string, string>>;
  cells: ReadonlyMap<string, WorkbookCell>;
  selection: CellRange;
  referenceRange?: CellRange;
  viewport: RefObject<HTMLDivElement | null>;
  editor: RefObject<HTMLInputElement | null>;
  formulaEditor: RefObject<HTMLInputElement | null>;
  formulaReferenceHintId: string;
  disabled?: boolean;
  inlineDraft: { address: CellAddress; value: string } | null;
  inlineSuggestionProps: { role?: string; 'aria-expanded'?: boolean; 'aria-autocomplete'?: 'list'; 'aria-controls'?: string; 'aria-activedescendant'?: string };
  onDraftChange: (input: HTMLInputElement) => void;
  onFormulaKey: (event: KeyboardEvent<HTMLInputElement>) => void;
  onFormulaBlur: () => void;
  onCommit: (offset?: CellAddress) => boolean;
  onCancel: () => void;
  onPaste: (text: string) => void;
  onCopy: () => string | null;
  onSelect: (selection: CellRange, extend: boolean) => boolean;
  onReference: (range: CellRange, extending: boolean, moveToFormulaBar?: boolean) => boolean;
  onReferenceKey: (event: KeyboardEvent<HTMLInputElement>) => void;
  shouldKeepDraft: (target: EventTarget | null) => boolean;
  onEdit: (address: CellAddress, startWith?: string) => void;
  onClear: () => void;
  onFill: (source: CellRange, axis: 'row' | 'column', to: number, extended: CellRange) => void;
  onMenu: (target: WorkbookMenuTarget, range: CellRange, point: { x: number; y: number }) => void;
};

const rowHeaderSize = 44;
const columnHeaderSize = 28;
const rowSize = 31;
const columnSize = 120;
const selectedAxis = 'aria-selected:bg-[color-mix(in_srgb,hsl(var(--primary))_15%,hsl(var(--muted)))] aria-selected:text-primary';

function cellTextStyle(format?: WorkbookCellFormat) {
  if (!format) return undefined;
  return {
    color: format.color ?? (format.fill ? '#0F172A' : undefined),
    fontWeight: format.bold ? 700 : undefined,
    fontStyle: format.italic ? 'italic' : undefined,
    textDecorationLine: [format.underline && 'underline', format.strike && 'line-through'].filter(Boolean).join(' ') || undefined,
    textAlign: format.align,
  };
}

function edgeScroll(pointer: number, start: number, end: number) {
  const edge = 32;
  if (pointer < start + edge) return -Math.min(edge, start + edge - pointer);
  return Math.min(edge, Math.max(0, pointer - end + edge));
}

function cellAtPointer(pointer: number, end: number, scroll: number, header: number, size: number, count: number) {
  const offset = Math.max(header, Math.min(end - 1, pointer)) + scroll - header;
  return Math.min(count, Math.floor(offset / size) + 1);
}

function closedRangeBorder(cell: CellAddress, bounds: ReturnType<typeof rangeBounds>, selected: boolean) {
  return selected && cn('border-primary/25', cell.row === bounds.firstRow && 'border-t-primary/50',
    cell.column === bounds.firstColumn && 'border-l-primary/50', cell.row === bounds.lastRow && 'border-b-primary/50',
    cell.column === bounds.lastColumn && 'border-r-primary/50');
}

function referenceOutline(cell: CellAddress, bounds: ReturnType<typeof rangeBounds> | undefined, referenced?: boolean) {
  if (!bounds || !referenced) return;
  return cn('border-dashed', cell.row === bounds.firstRow && 'border-t border-t-primary',
    cell.column === bounds.firstColumn && 'border-l border-l-primary', cell.row === bounds.lastRow && 'border-b-primary',
    cell.column === bounds.lastColumn && 'border-r-primary');
}

export function WorkbookGrid({
  sheetName, rowCount, columnCount, values, cells, selection, referenceRange, viewport, editor, formulaEditor, formulaReferenceHintId, disabled, inlineDraft,
  inlineSuggestionProps, onDraftChange, onFormulaKey, onFormulaBlur, onCommit, onCancel, onPaste, onCopy,
  onSelect, onReference, onReferenceKey, shouldKeepDraft, onEdit, onClear, onFill, onMenu,
}: WorkbookGridProps) {
  const id = useId();
  const drag = useRef<SelectionDrag | null>(null);
  const suppressEdit = useRef(false);
  const skipSelectionScroll = useRef(false);
  const [fillPreview, setFillPreview] = useState<CellRange | null>(null);
  const { anchor: address, extent } = selection;
  const bounds = rangeBounds(selection);
  const referenceBounds = referenceRange && rangeBounds(referenceRange);
  const fillBounds = fillPreview && rangeBounds(fillPreview);
  const skipBlur = useRef(false);
  const focusEditor = useCallback((input: HTMLInputElement | null) => {
    editor.current = input;
    if (input) {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
  }, [editor]);
  const rows = useVirtualizer({
    count: rowCount,
    getScrollElement: () => viewport.current,
    estimateSize: () => rowSize,
    paddingStart: columnHeaderSize,
    scrollPaddingStart: columnHeaderSize,
    overscan: 6,
  });
  const columns = useVirtualizer({
    count: columnCount,
    getScrollElement: () => viewport.current,
    estimateSize: () => columnSize,
    horizontal: true,
    paddingStart: rowHeaderSize,
    scrollPaddingStart: rowHeaderSize,
    overscan: 3,
  });
  const cellId = (address: CellAddress) => `${id}-${address.row}-${address.column}`;
  const width = columns.getTotalSize();

  const scrollTarget = referenceRange?.extent ?? extent;
  useEffect(() => {
    if (skipSelectionScroll.current) {
      skipSelectionScroll.current = false;
      return;
    }
    if (drag.current) return;
    rows.scrollToIndex(scrollTarget.row - 1, { align: 'auto' });
    columns.scrollToIndex(scrollTarget.column - 1, { align: 'auto' });
  }, [scrollTarget.column, scrollTarget.row, columns, rows]);

  function extendFill(gesture: NonNullable<SelectionDrag['fill']>, target: CellAddress) {
    gesture.target = extendFillRange(gesture.source, target);
    setFillPreview(gesture.target?.range ?? null);
  }

  const finishFill = useEffectEvent((gesture: NonNullable<SelectionDrag['fill']>, commit: boolean) => {
    setFillPreview(null);
    if (commit && gesture.target && !disabled) {
      onFill(gesture.source, gesture.target.axis, gesture.target.to, gesture.target.range);
    }
  });

  const extendScrolledSelection = useEffectEvent((gesture: SelectionDrag, target: CellAddress, moveToFormulaBar: boolean) => {
    if (gesture.fill) {
      extendFill(gesture.fill, target);
      return;
    }
    const previous = gesture.reference ? referenceRange?.extent : extent;
    if (target.row === previous?.row && target.column === previous.column && !moveToFormulaBar) return;
    const range = { anchor: gesture.anchor, extent: target };
    if (gesture.reference) onReference(range, true, true);
    else onSelect(range, true);
  });

  useEffect(() => {
    let frame: number | undefined;
    let pointer: MouseEvent | undefined;

    function scrollWhileDragging() {
      frame = undefined;
      const grid = viewport.current;
      const selectionDrag = drag.current;
      if (!grid || !selectionDrag || !pointer) return;
      const rectangle = grid.getBoundingClientRect();
      const x = pointer.clientX - rectangle.left;
      const y = pointer.clientY - rectangle.top;
      const nextLeft = Math.max(0, Math.min(grid.scrollWidth - grid.clientWidth,
        grid.scrollLeft + edgeScroll(x, rowHeaderSize, grid.clientWidth)));
      const nextTop = Math.max(0, Math.min(grid.scrollHeight - grid.clientHeight,
        grid.scrollTop + edgeScroll(y, columnHeaderSize, grid.clientHeight)));
      if (nextLeft === grid.scrollLeft && nextTop === grid.scrollTop) return;

      // Keep formula focus outside the virtualized cells before they scroll away.
      const moveToFormulaBar = selectionDrag.reference && !selectionDrag.referenceInFormulaBar;
      if (moveToFormulaBar) selectionDrag.referenceInFormulaBar = true;
      extendScrolledSelection(selectionDrag, {
        row: cellAtPointer(y, grid.clientHeight, nextTop, columnHeaderSize, rowSize, rowCount),
        column: cellAtPointer(x, grid.clientWidth, nextLeft, rowHeaderSize, columnSize, columnCount),
      }, moveToFormulaBar);
      grid.scrollLeft = nextLeft;
      grid.scrollTop = nextTop;
      frame = window.requestAnimationFrame(scrollWhileDragging);
    }

    function stopDrag(commit = false) {
      const fill = drag.current?.fill;
      drag.current = null;
      if (fill) finishFill(fill, commit);
      pointer = undefined;
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      frame = undefined;
    }

    function trackPointer(event: MouseEvent) {
      if (!drag.current) return;
      if (!(event.buttons & 1)) { stopDrag(); return; }
      pointer = event;
      if (frame === undefined) frame = window.requestAnimationFrame(scrollWhileDragging);
    }

    const releasePointer = () => stopDrag(true);
    const cancelPointer = () => stopDrag();
    window.addEventListener('mousemove', trackPointer);
    window.addEventListener('mouseup', releasePointer);
    window.addEventListener('blur', cancelPointer);
    return () => {
      drag.current = null;
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      window.removeEventListener('mousemove', trackPointer);
      window.removeEventListener('mouseup', releasePointer);
      window.removeEventListener('blur', cancelPointer);
    };
  }, [columnCount, rowCount, viewport]);

  function focusGrid() {
    if (editor.current && document.activeElement === editor.current) skipBlur.current = true;
    viewport.current?.focus({ preventScroll: true });
  }

  function beginSelection(cell: CellAddress, extend: boolean) {
    const reference = onReference(singleCell(cell), false);
    suppressEdit.current = reference;
    if (reference) {
      drag.current = { anchor: cell, reference: true };
      return;
    }
    const anchor = extend ? address : cell;
    const next = { anchor, extent: cell };
    if (!onSelect(next, false)) return;
    drag.current = { anchor, reference: false };
    focusGrid();
  }

  function selectHeader(target: 'row' | 'column', at: number) {
    const next = headerSelection(target, at, rowCount, columnCount);
    if (!onSelect(next, false)) return null;
    skipSelectionScroll.current = next.extent.row !== extent.row || next.extent.column !== extent.column;
    focusGrid();
    return next;
  }

  function showContextMenu(event: ReactMouseEvent<HTMLElement>, target: WorkbookMenuTarget, current: CellAddress) {
    if (event.target instanceof HTMLInputElement) return;
    event.preventDefault();
    const next = target === 'cell'
      ? (current.row >= bounds.firstRow && current.row <= bounds.lastRow
        && current.column >= bounds.firstColumn && current.column <= bounds.lastColumn ? selection : singleCell(current))
      : selectHeader(target, target === 'row' ? current.row : current.column);
    if (!next || (target === 'cell' && !onSelect(next, false))) return;
    focusGrid();
    onMenu(target, next, { x: event.clientX, y: event.clientY });
  }

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
      event.preventDefault();
      const active = document.getElementById(cellId(extent)) ?? event.currentTarget;
      const rect = active.getBoundingClientRect();
      onMenu('cell', selection, { x: rect.left, y: rect.bottom });
      return;
    }
    if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
    let { row, column } = event.shiftKey ? extent : address;

    switch (event.key) {
      case 'ArrowUp': row -= 1; break;
      case 'ArrowDown': row += 1; break;
      case 'ArrowLeft': column -= 1; break;
      case 'ArrowRight': column += 1; break;
      case 'Home': column = 1; break;
      case 'End': column = columnCount; break;
      case 'Enter':
      case 'F2':
        if (!disabled) onEdit(address);
        event.preventDefault();
        return;
      case 'Delete':
      case 'Backspace':
        if (!disabled) onClear();
        event.preventDefault();
        return;
      default:
        if (!disabled && event.key.length === 1) {
          event.preventDefault();
          onEdit(address, event.key);
        }
        return;
    }

    event.preventDefault();
    row = Math.max(1, Math.min(rowCount, row));
    column = Math.max(1, Math.min(columnCount, column));
    const next = { row, column };
    onSelect(event.shiftKey ? { anchor: address, extent: next } : singleCell(next), false);
  }

  const visibleRows = rows.getVirtualItems();
  const visibleColumns = columns.getVirtualItems();
  const extentMounted = visibleRows.some((row) => row.index + 1 === extent.row)
    && visibleColumns.some((column) => column.index + 1 === extent.column);

  return (
    <div
      ref={viewport}
      role="grid"
      aria-label={sheetName}
      aria-rowcount={rowCount + 1}
      aria-colcount={columnCount + 1}
      aria-multiselectable
      aria-readonly={disabled || undefined}
      aria-activedescendant={extentMounted ? cellId(extent) : undefined}
      tabIndex={0}
      onKeyDown={navigate}
      onPaste={(event) => {
        if (disabled || event.target instanceof HTMLInputElement) return;
        event.preventDefault();
        onPaste(event.clipboardData.getData('text/plain'));
      }}
      onCopy={(event) => {
        if (event.target instanceof HTMLInputElement) return;
        event.preventDefault();
        const text = onCopy();
        if (text !== null) event.clipboardData.setData('text/plain', text);
      }}
      className="min-h-64 min-w-0 flex-1 overflow-auto focus-visible:outline focus-visible:outline-primary"
    >
      <div className="relative" style={{ height: rows.getTotalSize(), width }}>
        <div role="row" aria-rowindex={1} className="sticky top-0 z-20 h-7 bg-muted text-xs text-muted-foreground">
          <div role="columnheader" aria-label="Row" aria-colindex={1}
            className="sticky left-0 z-10 h-7 border-b border-r bg-muted" style={{ width: rowHeaderSize }} />
          {visibleColumns.map((column) => (
            <div key={column.key} role="columnheader" aria-colindex={column.index + 2}
              aria-selected={column.index + 1 >= bounds.firstColumn && column.index + 1 <= bounds.lastColumn}
              className={cn('absolute inset-y-0 flex cursor-pointer items-center justify-center border-b border-r', selectedAxis)}
              style={{ left: column.start, width: column.size }}
              onMouseDown={(event) => {
                if (event.button !== 0) return;
                event.preventDefault();
                selectHeader('column', column.index + 1);
              }}
              onContextMenu={(event) => showContextMenu(event, 'column', { row: 1, column: column.index + 1 })}>
              {columnLabel(column.index + 1)}
            </div>
          ))}
        </div>
        {visibleRows.map((row) => (
          <div key={row.key} role="row" aria-rowindex={row.index + 2}
            className="absolute inset-x-0" style={{ top: row.start, height: row.size }}>
            <div role="rowheader" aria-colindex={1}
              aria-selected={row.index + 1 >= bounds.firstRow && row.index + 1 <= bounds.lastRow}
              className={cn('sticky left-0 z-10 flex h-full cursor-pointer items-center justify-center border-b border-r bg-muted text-xs text-muted-foreground', selectedAxis)}
              style={{ width: rowHeaderSize }}
              onMouseDown={(event) => {
                if (event.button !== 0) return;
                event.preventDefault();
                selectHeader('row', row.index + 1);
              }}
              onContextMenu={(event) => showContextMenu(event, 'row', { row: row.index + 1, column: 1 })}>
              {row.index + 1}
            </div>
            {visibleColumns.map((column) => {
              const current = { row: row.index + 1, column: column.index + 1 };
              const key = workbookCellKey(current);
              const selected = current.row >= bounds.firstRow && current.row <= bounds.lastRow
                && current.column >= bounds.firstColumn && current.column <= bounds.lastColumn;
              const format = cells.get(key)?.format;
              const textStyle = cellTextStyle(format);
              const active = workbookCellKey(address) === key;
              const referenced = referenceBounds && current.row >= referenceBounds.firstRow && current.row <= referenceBounds.lastRow
                && current.column >= referenceBounds.firstColumn && current.column <= referenceBounds.lastColumn;
              const editing = inlineDraft && workbookCellKey(inlineDraft.address) === key;
              const fillHandle = !disabled && !inlineDraft && current.row === bounds.lastRow && current.column === bounds.lastColumn;
              const filled = !selected && fillBounds && current.row >= fillBounds.firstRow && current.row <= fillBounds.lastRow
                && current.column >= fillBounds.firstColumn && current.column <= fillBounds.lastColumn;
              return (
                <div key={column.key} id={cellId(current)} aria-label={cellLabel(current)} role="gridcell" aria-colindex={column.index + 2} aria-selected={selected}
                  className={cn('absolute inset-y-0 flex items-center truncate border-b border-r px-2 text-sm',
                    selected && 'bg-primary/10', closedRangeBorder(current, bounds, selected),
                    active && 'z-[1] ring-2 ring-inset ring-primary',
                    referenced && 'bg-primary/15', referenceOutline(current, referenceBounds, referenced),
                    filled && 'bg-primary/10 outline-1 outline-dashed -outline-offset-1 outline-primary/50',
                    fillHandle && 'overflow-visible', editing && 'overflow-visible p-0')}
                  style={{ left: column.start, width: column.size, backgroundColor: format?.fill }}
                  title={values[key]}
                  onMouseDown={(event) => {
                    if (editing || event.button !== 0) return;
                    event.preventDefault();
                    beginSelection(current, event.shiftKey);
                  }}
                  onMouseEnter={(event) => {
                    if (!drag.current || !(event.buttons & 1)) return;
                    if (drag.current.fill) {
                      extendFill(drag.current.fill, current);
                      return;
                    }
                    const next = { anchor: drag.current.anchor, extent: current };
                    if (drag.current.reference) onReference(next, true, drag.current.referenceInFormulaBar);
                    else onSelect(next, true);
                  }}
                  onClick={(event) => {
                    // Mouse and touch clicks focus via mousedown. Assistive clicks can omit mousedown.
                    if (!editing && event.detail === 0) beginSelection(current, event.shiftKey);
                  }}
                  onContextMenu={(event) => showContextMenu(event, 'cell', current)}
                  onDoubleClick={() => { if (!disabled && !suppressEdit.current) onEdit(current); }}>
                  {editing ? (
                    <input aria-label={`Edit ${cellLabel(current)}`} value={inlineDraft.value}
                      ref={focusEditor}
                      aria-keyshortcuts={formulaReferenceShortcuts}
                      aria-describedby={formulaReferenceHintId} {...inlineSuggestionProps}
                      className="h-full w-full min-w-0 bg-transparent px-2 outline-none" style={textStyle} readOnly={disabled}
                      onClick={(event) => event.stopPropagation()}
                      onDoubleClick={(event) => event.stopPropagation()}
                      onChange={(event) => onDraftChange(event.currentTarget)}
                      onBlur={(event) => {
                        if (!skipBlur.current && event.relatedTarget !== formulaEditor.current && !shouldKeepDraft(event.relatedTarget)) onCommit();
                        skipBlur.current = false;
                        onFormulaBlur();
                      }}
                      onKeyDown={(event) => {
                        event.stopPropagation();
                        if (event.nativeEvent.isComposing) return;
                        onFormulaKey(event);
                        if (!event.defaultPrevented) onReferenceKey(event);
                        if (event.defaultPrevented) return;
                        const offset = cellCommitOffset(event);
                        if (offset && !disabled) {
                          event.preventDefault();
                          if (onCommit(offset)) focusGrid();
                        } else if (event.key === 'Escape' && !disabled) {
                          event.preventDefault();
                          onCancel();
                          focusGrid();
                        }
                      }} />
                  ) : <span className="block w-full min-w-0 truncate" style={textStyle}>{values[key]}</span>}
                  {fillHandle && (
                    <button type="button" tabIndex={-1} aria-label="Fill handle"
                      className="absolute right-0 bottom-0 z-[2] size-2 cursor-crosshair rounded-[1px] border border-background bg-primary"
                      onMouseDown={(event) => {
                        if (event.button !== 0) return;
                        event.preventDefault();
                        event.stopPropagation();
                        drag.current = { anchor: address, reference: false, fill: { source: selection, target: null } };
                      }}
                      onClick={(event) => event.stopPropagation()} />
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
