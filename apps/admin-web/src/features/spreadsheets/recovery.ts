import { workbookLimits, type WorkbookChange } from './types';

export type WorkbookDraft = {
  sheetId: string;
  gridRevision: number;
  address: { row: number; column: number };
  initial: string;
  value: string;
  version: number;
  afterRequestId?: string;
  inline: boolean;
};

export type WorkbookQueuedEdit = Pick<WorkbookDraft, 'sheetId' | 'gridRevision' | 'address' | 'value' | 'version' | 'afterRequestId'> & {
  requestId: string;
};

export type WorkbookRecovery = {
  draft: WorkbookDraft | null;
  request: WorkbookChange | null;
  edits: WorkbookQueuedEdit[];
  paused: boolean;
};

const sessionCopies = new Map<string, WorkbookRecovery>();
const record = (value: unknown): value is Record<string, unknown> => value != null && typeof value === 'object' && !Array.isArray(value);
const integer = (value: unknown, minimum: number): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum;
const address = (value: unknown) => record(value) && integer(value.row, 1) && value.row <= workbookLimits.rows
  && integer(value.column, 1) && value.column <= workbookLimits.columns;

function isCellEdit(value: unknown): value is Omit<WorkbookQueuedEdit, 'requestId'> {
  return record(value) && address(value.address) && typeof value.sheetId === 'string' && integer(value.gridRevision, 1)
    && integer(value.version, 0) && typeof value.value === 'string'
    && (value.afterRequestId === undefined || typeof value.afterRequestId === 'string');
}

function isDraft(value: unknown): value is WorkbookDraft {
  return record(value) && typeof value.initial === 'string' && typeof value.inline === 'boolean' && isCellEdit(value);
}

function isQueuedEdit(value: unknown): value is WorkbookQueuedEdit {
  return record(value) && typeof value.requestId === 'string' && isCellEdit(value);
}

function isFormulaPatch(value: Record<string, unknown>) {
  return integer(value.expectedWorkbookRevision, 1) && Array.isArray(value.formulas)
    && value.formulas.length <= workbookLimits.trackedCells
    && value.formulas.every((cell: unknown) => record(cell) && address(cell)
      && typeof cell.sheetId === 'string' && typeof cell.input === 'string');
}

function isRequest(value: unknown): value is WorkbookChange {
  if (!record(value) || typeof value.requestId !== 'string') return false;
  if (value.type === 'edit-cells') {
    return typeof value.sheetId === 'string' && integer(value.expectedGridRevision, 1)
      && Array.isArray(value.changes) && value.changes.length <= workbookLimits.cellsPerChange
      && value.changes.every((cell: unknown) => record(cell) && address(cell) && integer(cell.expectedVersion, 0)
        && (typeof cell.input === 'string' || cell.input === null));
  }
  if (!integer(value.expectedStructureRevision, 1)) return false;
  switch (value.type) {
    case 'insert-axis':
      return typeof value.sheetId === 'string' && (value.axis === 'row' || value.axis === 'column')
        && integer(value.at, 1) && integer(value.count, 1) && isFormulaPatch(value);
    case 'delete-sheet': return typeof value.sheetId === 'string';
    case 'rename-sheet': return typeof value.sheetId === 'string' && typeof value.name === 'string' && isFormulaPatch(value);
    case 'add-sheet': return typeof value.name === 'string';
    case 'rename': return typeof value.title === 'string';
    case 'move': return value.folderId === null || typeof value.folderId === 'string';
    case 'trash':
    case 'restore': return true;
    default: return false;
  }
}

export function readWorkbookRecovery(key: string | null): WorkbookRecovery {
  if (key) {
    const copy = sessionCopies.get(key);
    if (copy) return copy;
    try {
      const saved: unknown = JSON.parse(sessionStorage.getItem(key) ?? 'null');
      if (record(saved)) {
        return {
          draft: isDraft(saved.draft) ? saved.draft : null,
          request: isRequest(saved.request) ? saved.request : null,
          edits: Array.isArray(saved.edits) ? saved.edits.filter(isQueuedEdit) : [],
          paused: saved.paused === true,
        };
      }
    } catch { /* The tab retains its in-memory copy when storage is unavailable. */ }
  }
  return { draft: null, request: null, edits: [], paused: false };
}

export function writeWorkbookRecovery(key: string | null, recovery: WorkbookRecovery) {
  if (!key) return;
  if (recovery.draft || recovery.request || recovery.edits.length) {
    sessionCopies.set(key, recovery);
    try { sessionStorage.setItem(key, JSON.stringify(recovery)); } catch { /* Keep the in-memory copy. */ }
  } else {
    sessionCopies.delete(key);
    try { sessionStorage.removeItem(key); } catch { /* Storage may be unavailable. */ }
  }
}
