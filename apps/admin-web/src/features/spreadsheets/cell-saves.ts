import type { WorkbookQueuedEdit } from './recovery';
import { workbookCellKey, type CellAddress } from './selection';
import type { WorkbookChange, WorkbookChangeResult, WorkbookSheet, WorkbookSnapshot } from './types';

type CellChange = Extract<WorkbookChange, { type: 'edit-cells' }>;

export type WorkbookCellReceipt = {
  change: CellChange;
  result: Extract<WorkbookChangeResult, { status: 'saved' }>;
};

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

export function showWorkbookCellChanges(workbook: WorkbookSnapshot, receipts: WorkbookCellReceipt[],
  edits: WorkbookQueuedEdit[]): WorkbookSnapshot {
  const acknowledged = receipts.filter(({ result }) => result.revision > workbook.revision
    && result.structureRevision === workbook.structureRevision);
  if (!acknowledged.length && !edits.length) return workbook;
  const sheets = workbook.sheets.map((sheet) => {
    const savedEdits = acknowledged.filter(({ change }) =>
      change.sheetId === sheet.id && change.expectedGridRevision === sheet.gridRevision);
    const pending = edits.filter((edit) => edit.sheetId === sheet.id && edit.gridRevision === sheet.gridRevision);
    if (!savedEdits.length && !pending.length) return sheet;
    const cells = new Map(sheet.cells.map((cell) => [workbookCellKey(cell), cell]));
    for (const { change, result } of savedEdits) {
      const sentFormats = new Map(change.changes.map((cell) => [workbookCellKey(cell), cell.format]));
      for (const saved of result.cells) {
        const key = workbookCellKey(saved);
        // The receipt omits formatting when the patch leaves it alone.
        cells.set(key, { ...saved, format: sentFormats.get(key) ?? cells.get(key)?.format });
      }
    }
    for (const edit of pending) {
      const key = workbookCellKey(edit.address);
      cells.set(key, { ...cells.get(key), ...edit.address, input: edit.value || null, version: edit.version });
    }
    return { ...sheet, cells: [...cells.values()] };
  });
  return { ...workbook, sheets };
}
