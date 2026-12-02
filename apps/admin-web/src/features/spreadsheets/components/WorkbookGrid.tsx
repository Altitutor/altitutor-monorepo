'use client';

import { useCallback, useEffect, useId, useRef, type KeyboardEvent } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { cn } from '@/shared/utils';

export type CellAddress = { row: number; column: number };

export function columnLabel(column: number): string {
  let label = '';
  for (let rest = column; rest > 0; rest = Math.floor((rest - 1) / 26)) {
    label = String.fromCharCode(65 + (rest - 1) % 26) + label;
  }
  return label;
}

export const workbookCellKey = ({ row, column }: CellAddress) => `${row}:${column}`;

type WorkbookGridProps = {
  sheetName: string;
  rowCount: number;
  columnCount: number;
  values: Readonly<Record<string, string>>;
  address: CellAddress;
  disabled?: boolean;
  inlineDraft: { address: CellAddress; value: string } | null;
  onDraftChange: (value: string) => void;
  onCommit: () => boolean;
  onCancel: () => void;
  onPaste: (text: string) => void;
  onCopy: () => string;
  onSelect: (address: CellAddress) => boolean;
  onEdit: (address: CellAddress, startWith?: string) => void;
  onClear: (address: CellAddress) => void;
};

const rowHeaderSize = 44;
const columnHeaderSize = 28;
const rowSize = 31;
const columnSize = 120;

export function WorkbookGrid({
  sheetName, rowCount, columnCount, values, address, disabled, inlineDraft, onDraftChange,
  onCommit, onCancel, onPaste, onCopy, onSelect, onEdit, onClear,
}: WorkbookGridProps) {
  const id = useId();
  const viewport = useRef<HTMLDivElement>(null);
  const skipBlur = useRef(false);
  const focusEditor = useCallback((input: HTMLInputElement | null) => {
    if (input) {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
  }, []);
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

  useEffect(() => {
    rows.scrollToIndex(address.row - 1, { align: 'auto' });
    columns.scrollToIndex(address.column - 1, { align: 'auto' });
  }, [address.column, address.row, columns, rows]);

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
    let { row, column } = address;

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
        if (!disabled) onClear(address);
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
    onSelect({ row, column });
  }

  const visibleRows = rows.getVirtualItems();
  const visibleColumns = columns.getVirtualItems();
  const activeCellVisible = visibleRows.some((row) => row.index + 1 === address.row)
    && visibleColumns.some((column) => column.index + 1 === address.column);

  return (
    <div
      ref={viewport}
      role="grid"
      aria-label={sheetName}
      aria-rowcount={rowCount + 1}
      aria-colcount={columnCount + 1}
      aria-readonly={disabled || undefined}
      aria-activedescendant={activeCellVisible ? cellId(address) : undefined}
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
        event.clipboardData.setData('text/plain', onCopy());
      }}
      className="min-h-64 min-w-0 flex-1 overflow-auto focus-visible:outline focus-visible:outline-primary"
    >
      <div className="relative" style={{ height: rows.getTotalSize(), width }}>
        <div role="row" aria-rowindex={1} className="sticky top-0 z-20 h-7 bg-muted text-xs text-muted-foreground">
          <div role="columnheader" aria-label="Row" aria-colindex={1}
            className="sticky left-0 z-10 h-7 border-b border-r bg-muted" style={{ width: rowHeaderSize }} />
          {visibleColumns.map((column) => (
            <div key={column.key} role="columnheader" aria-colindex={column.index + 2}
              className="absolute inset-y-0 flex items-center justify-center border-b border-r"
              style={{ left: column.start, width: column.size }}>
              {columnLabel(column.index + 1)}
            </div>
          ))}
        </div>
        {visibleRows.map((row) => (
          <div key={row.key} role="row" aria-rowindex={row.index + 2}
            className="absolute inset-x-0" style={{ top: row.start, height: row.size }}>
            <div role="rowheader" aria-colindex={1}
              className="sticky left-0 z-10 flex h-full items-center justify-center border-b border-r bg-muted text-xs text-muted-foreground"
              style={{ width: rowHeaderSize }}>
              {row.index + 1}
            </div>
            {visibleColumns.map((column) => {
              const current = { row: row.index + 1, column: column.index + 1 };
              const key = workbookCellKey(current);
              const selected = address.row === current.row && address.column === current.column;
              const editing = inlineDraft && workbookCellKey(inlineDraft.address) === key;
              return (
                <div key={column.key} id={cellId(current)} aria-label={`${columnLabel(current.column)}${current.row}`} role="gridcell" aria-colindex={column.index + 2} aria-selected={selected}
                  className={cn('absolute inset-y-0 flex items-center truncate border-b border-r px-2 text-sm',
                    selected && 'z-[1] bg-primary/10 ring-1 ring-inset ring-primary', editing && 'overflow-visible p-0')}
                  style={{ left: column.start, width: column.size }}
                  title={values[key]}
                  onMouseDown={(event) => {
                    // Let selection commit the active inline draft before a different cell can blur it.
                    if (inlineDraft && !editing && event.button === 0) event.preventDefault();
                  }}
                  onClick={() => {
                    if (editing || !onSelect(current)) return;
                    const grid = viewport.current;
                    const focused = grid?.ownerDocument.activeElement;
                    if (inlineDraft && focused instanceof HTMLInputElement && grid?.contains(focused)) skipBlur.current = true;
                    grid?.focus();
                  }}
                  onDoubleClick={() => { if (!disabled) onEdit(current); }}>
                  {editing ? (
                    <input aria-label={'Edit ' + columnLabel(current.column) + current.row} value={inlineDraft.value}
                      ref={focusEditor}
                      className="h-full w-full min-w-0 bg-background px-2 outline-none" readOnly={disabled}
                      onClick={(event) => event.stopPropagation()}
                      onDoubleClick={(event) => event.stopPropagation()}
                      onChange={(event) => onDraftChange(event.target.value)}
                      onBlur={() => {
                        if (!skipBlur.current) onCommit();
                        skipBlur.current = false;
                      }}
                      onKeyDown={(event) => {
                        event.stopPropagation();
                        if (event.nativeEvent.isComposing) return;
                        if (event.key === 'Enter' && !disabled) {
                          event.preventDefault();
                          if (onCommit()) {
                            skipBlur.current = true;
                            viewport.current?.focus();
                          }
                        } else if (event.key === 'Escape' && !disabled) {
                          event.preventDefault();
                          skipBlur.current = true;
                          onCancel();
                          viewport.current?.focus();
                        }
                      }} />
                  ) : <span className="block min-w-0 truncate">{values[key]}</span>}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
