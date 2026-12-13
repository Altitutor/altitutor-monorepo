import type { WorkbookQueuedEdit } from './recovery';
import { workbookCellKey, type CellAddress } from './selection';
import type { WorkbookChange, WorkbookChangeResult, WorkbookSheet, WorkbookSnapshot } from './types';

type CellChange = Extract<WorkbookChange, { type: 'edit-cells' }>;

export function queuedCellChange(edit: WorkbookQueuedEdit): CellChange {
  return {
    type: 'edit-cells', sheetId: edit.sheetId, expectedGridRevision: edit.gridRevision, requestId: edit.requestId,
    changes: [{ ...edit.address, input: edit.value || null, expectedVersion: edit.version }],
  };
}

export function lastQueuedCellEdit(edits: WorkbookQueuedEdit[], sheet: WorkbookSheet, address: CellAddress) {
  return edits.findLast((edit) => edit.sheetId === sheet.id && edit.gridRevision === sheet.gridRevision
    && workbookCellKey(edit.address) === workbookCellKey(address));
}

export function showQueuedCellEdits(workbook: WorkbookSnapshot, edits: WorkbookQueuedEdit[]): WorkbookSnapshot {
  if (!edits.length) return workbook;
  const sheets = workbook.sheets.map((sheet) => {
    const pending = edits.filter((edit) => edit.sheetId === sheet.id && edit.gridRevision === sheet.gridRevision);
    if (!pending.length) return sheet;
    const cells = new Map(sheet.cells.map((cell) => [workbookCellKey(cell), cell]));
    for (const edit of pending) {
      const key = workbookCellKey(edit.address);
      cells.set(key, { ...cells.get(key), ...edit.address, input: edit.value || null, version: edit.version });
    }
    return { ...sheet, cells: [...cells.values()] };
  });
  return { ...workbook, sheets };
}

export function acknowledgeCellChange(workbook: WorkbookSnapshot | undefined, change: CellChange,
  result: Extract<WorkbookChangeResult, { status: 'saved' }>) {
  if (!workbook || workbook.revision >= result.revision || workbook.structureRevision !== result.structureRevision) return workbook;
  const sheet = workbook.sheets.find(({ id }) => id === change.sheetId);
  if (!sheet || sheet.gridRevision !== change.expectedGridRevision) return workbook;
  const cells = new Map(sheet.cells.map((cell) => [workbookCellKey(cell), cell]));
  const sentFormats = new Map(change.changes.map((cell) => [workbookCellKey(cell), cell.format]));
  for (const saved of result.cells) {
    const key = workbookCellKey(saved);
    // The receipt omits formatting when the patch leaves it alone.
    cells.set(key, { ...saved, format: sentFormats.get(key) ?? cells.get(key)?.format });
  }
  return { ...workbook, revision: result.revision,
    sheets: workbook.sheets.map((candidate) => candidate === sheet ? { ...sheet, cells: [...cells.values()] } : candidate) };
}
