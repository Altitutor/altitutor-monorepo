import { z } from 'zod';
import { databaseCellValue } from '../contract';

const cellAddress = { recordId: z.guid(), fieldId: z.guid(), expectedRevision: z.number().int().nonnegative() };
const cellRequest = { ...cellAddress, value: databaseCellValue, requestId: z.guid() };
const cellWrite = z.discriminatedUnion('state', [
  z.object({ ...cellAddress, state: z.literal('draft'), raw: z.string().max(8000), initial: databaseCellValue }),
  z.object({ ...cellRequest, state: z.literal('saving') }),
  z.object({ ...cellRequest, state: z.literal('error'), error: z.string() }),
  z.object({
    ...cellRequest,
    state: z.literal('conflict'),
    current: z.object({ value: databaseCellValue, revision: z.number().int().nonnegative() }),
  }),
]);

export type DatabaseCellWrite = z.infer<typeof cellWrite>;
export type DatabaseCellRequest = Omit<Extract<DatabaseCellWrite, { state: 'saving' }>, 'state'>;
type Writes = Record<string, DatabaseCellWrite>;
type CellWriteStore = {
  snapshot: () => Writes;
  subscribe: (listener: () => void) => () => void;
  set: (key: string, value?: DatabaseCellWrite) => void;
};

export const databaseCellWriteKey = (recordId: string, fieldId: string) => `${recordId}:${fieldId}`;
export const databaseCellEmptySnapshot = () => empty;
const empty: Writes = {};
const sessionStores = new Map<string, CellWriteStore>();

function loadWrites(storageKey: string): Writes {
  try {
    const raw: unknown = JSON.parse(window.sessionStorage.getItem(storageKey) ?? '[]');
    if (!Array.isArray(raw)) return empty;
    const recovered: Writes = {};
    for (const item of raw) {
      const parsed = cellWrite.safeParse(item);
      if (!parsed.success) continue;
      const write = parsed.data;
      recovered[databaseCellWriteKey(write.recordId, write.fieldId)] = write.state === 'saving'
        ? { ...write, state: 'error', error: 'Save could not be confirmed. Retry to check it.' }
        : write;
    }
    return recovered;
  } catch {
    return empty;
  }
}

export function getDatabaseCellWriteStore(actorId: string, databaseId: string): CellWriteStore | undefined {
  if (typeof window === 'undefined') return undefined;
  const storageKey = `admin-database-cell-writes-v1:${actorId}:${databaseId.toLowerCase()}`;
  const existing = sessionStores.get(storageKey);
  if (existing) return existing;

  // Keep one in-memory store per scope so a save that finishes after navigation updates the next pane.
  let writes = loadWrites(storageKey);
  const listeners = new Set<() => void>();
  const store: CellWriteStore = {
    snapshot: () => writes,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(key, value) {
      if (!value && !writes[key]) return;
      writes = { ...writes };
      if (value) writes[key] = value;
      else delete writes[key];

      try {
        const entries = Object.values(writes);
        if (entries.length) window.sessionStorage.setItem(storageKey, JSON.stringify(entries));
        else window.sessionStorage.removeItem(storageKey);
      } catch {
        // In-memory recovery still works across navigation when browser storage is unavailable.
      }
      listeners.forEach((listener) => listener());
    },
  };
  sessionStores.set(storageKey, store);
  return store;
}
