import type { WorkbookCellFormat } from './cell-format';

export const workbookLimits = {
  rows: 1000,
  columns: 100,
  sheets: 20,
  trackedCells: 5000,
  cellsPerChange: 5000,
  inputBytes: 2048,
} as const;

export type WorkbookCell = {
  row: number;
  column: number;
  input: string | null;
  format?: WorkbookCellFormat;
  version: number;
};

export type WorkbookSheet = {
  id: string;
  name: string;
  position: number;
  rowCount: number;
  columnCount: number;
  gridRevision: number;
  cells: WorkbookCell[];
};

export type WorkbookSnapshot = {
  id: string;
  title: string;
  folderId: string | null;
  deletedAt: string | null;
  revision: number;
  structureRevision: number;
  sheets: WorkbookSheet[];
};

export type WorkbookCellChange = Omit<WorkbookCell, 'version'> & { expectedVersion: number };

export type WorkbookFormulaCell = Pick<WorkbookCell, 'row' | 'column'> & { sheetId: string; input: string };

export type WorkbookAxisChange = {
  sheetId: string;
  axis: 'row' | 'column';
  at: number;
  count: number;
};

export type WorkbookFormulaOperation = ({ type: 'insert-axis' | 'delete-axis' } & WorkbookAxisChange)
  | { type: 'rename-sheet'; sheetId: string; name: string }
  | { type: 'delete-sheet'; sheetId: string };

export type WorkbookStructureChange = {
  expectedStructureRevision: number;
} & (
  | (WorkbookFormulaOperation & { expectedWorkbookRevision: number; formulas: WorkbookFormulaCell[] })
  | { type: 'add-sheet'; name: string }
  | { type: 'delete-sheet'; sheetId: string }
  | { type: 'rename'; title: string }
  | { type: 'move'; folderId: string | null }
  | { type: 'trash' | 'restore' }
);

export type WorkbookChange = { requestId: string } & (
  | { type: 'edit-cells'; sheetId: string; expectedGridRevision: number; changes: WorkbookCellChange[] }
  | WorkbookStructureChange
);

export type WorkbookChangeResult = {
  revision: number;
  structureRevision: number;
  cells: WorkbookCell[];
} & (
  | { status: 'saved'; sheetId?: string }
  | { status: 'conflict'; reason: 'cells' | 'sheet' | 'structure' }
);
