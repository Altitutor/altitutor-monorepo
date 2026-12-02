export type CellAddress = { row: number; column: number };
export type CellRange = { anchor: CellAddress; extent: CellAddress };
export type FormulaSpan = { start: number; end: number };

export function columnLabel(column: number): string {
  let label = '';
  for (let rest = column; rest > 0; rest = Math.floor((rest - 1) / 26)) {
    label = String.fromCharCode(65 + (rest - 1) % 26) + label;
  }
  return label;
}

export const cellLabel = ({ row, column }: CellAddress) => `${columnLabel(column)}${row}`;
export const workbookCellKey = ({ row, column }: CellAddress) => `${row}:${column}`;
export const singleCell = (address: CellAddress): CellRange => ({ anchor: address, extent: address });

export const formulaReferenceShortcuts = 'Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight Alt+PageUp Alt+PageDown';

export function cellCommitOffset(event: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'altKey' | 'ctrlKey' | 'metaKey'>): CellAddress | null {
  if (event.altKey || event.ctrlKey || event.metaKey) return null;
  const step = event.shiftKey ? -1 : 1;
  if (event.key === 'Enter') return { row: step, column: 0 };
  if (event.key === 'Tab') return { row: 0, column: step };
  return null;
}

export function rangeBounds({ anchor, extent }: CellRange) {
  return {
    firstRow: Math.min(anchor.row, extent.row),
    lastRow: Math.max(anchor.row, extent.row),
    firstColumn: Math.min(anchor.column, extent.column),
    lastColumn: Math.max(anchor.column, extent.column),
  };
}

export function formulaReferenceSpan(formula: string, start: number, end: number): FormulaSpan | null {
  if (!formula.startsWith('=') || start < 1) return null;
  let quote: '"' | "'" | null = null;
  for (const char of formula.slice(1, start)) {
    if (quote) {
      if (char === quote) quote = null;
    } else if (char === '"' || char === "'") quote = char;
  }
  if (quote || !/[=(,+\-*/^&<>;:]$/u.test(formula.slice(0, start).trimEnd())) return null;
  const following = formula.slice(end).trimStart();
  if (following && !/^[),;+\-*/^&=<>:%]/u.test(following)) return null;
  if (start !== end && !/^(?:(?:'[^']*(?:''[^']*)*'|[\w.]+)!)?\$?[A-Z]+\$?[1-9]\d*(?::\$?[A-Z]+\$?[1-9]\d*)?$/iu.test(formula.slice(start, end))) return null;
  return { start, end };
}

export function formatFormulaReference(range: CellRange, targetSheet: string, acrossSheets: boolean) {
  const { firstRow, lastRow, firstColumn, lastColumn } = rangeBounds(range);
  const first = cellLabel({ row: firstRow, column: firstColumn });
  const last = cellLabel({ row: lastRow, column: lastColumn });
  const prefix = acrossSheets ? `'${targetSheet.replaceAll("'", "''")}'!` : '';
  return prefix + (first === last ? first : `${first}:${last}`);
}
