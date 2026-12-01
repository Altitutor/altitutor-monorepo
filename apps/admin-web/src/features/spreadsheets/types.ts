export const workbookLimits = {
  rows: 1000,
  columns: 100,
  sheets: 20,
  trackedCells: 5000,
  cellsPerChange: 200,
  inputBytes: 2048,
} as const;

export type WorkbookCell = {
  row: number;
  column: number;
  input: string | null;
  version: number;
};

export type WorkbookSheet = {
  id: string;
  name: string;
  position: number;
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

type WorkbookStructureChange = {
  expectedStructureRevision: number;
} & (
  | { type: 'add-sheet'; name: string }
  | { type: 'rename-sheet'; sheetId: string; name: string }
  | { type: 'delete-sheet'; sheetId: string }
  | { type: 'rename'; title: string }
  | { type: 'move'; folderId: string | null }
  | { type: 'trash' | 'restore' }
);

export type WorkbookChange = { requestId: string } & (
  | { type: 'edit-cells'; sheetId: string; changes: WorkbookCellChange[] }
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
