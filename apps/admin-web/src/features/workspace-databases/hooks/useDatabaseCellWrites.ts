'use client';

import { useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuthStore, type AuthState } from '@/shared/lib/supabase/auth';
import { changeDatabase } from '../api';
import { workspaceDatabaseKey, type DatabaseCellValue, type WorkspaceDatabaseSnapshot } from '../contract';
import {
  databaseCellEmptySnapshot,
  databaseCellWriteKey,
  getDatabaseCellWriteStore,
  type DatabaseCellRequest,
  type DatabaseCellWrite,
} from './cell-write-session';

export { databaseCellWriteKey } from './cell-write-session';

const currentActor = (state: AuthState) => state.loading ? null : state.user?.id ?? null;
const noSubscription = () => () => {};

export function useDatabaseCellWrites(databaseId: string) {
  const actorId = useAuthStore(currentActor);
  const client = useQueryClient();
  const store = actorId ? getDatabaseCellWriteStore(actorId, databaseId) : undefined;
  const writes = useSyncExternalStore(store?.subscribe ?? noSubscription, store?.snapshot ?? databaseCellEmptySnapshot, databaseCellEmptySnapshot);

  function isCurrentActor() {
    return !!actorId && actorId === currentActor(useAuthStore.getState());
  }

  async function send(request: DatabaseCellRequest) {
    const key = databaseCellWriteKey(request.recordId, request.fieldId);
    if (!store || !isCurrentActor() || store.snapshot()[key]?.state === 'saving') return;
    store.set(key, { ...request, state: 'saving' });
    try {
      const result = await changeDatabase(databaseId, {
        type: 'set-cell',
        recordId: request.recordId,
        fieldId: request.fieldId,
        value: request.value,
        expectedRevision: request.expectedRevision,
      }, request.requestId);
      if (result.status === 'conflict') {
        store.set(key, { ...request, state: 'conflict', current: result.cell ?? { value: null, revision: 0 } });
      } else {
        const saved = result.cell;
        if (saved && isCurrentActor()) {
          client.setQueriesData<WorkspaceDatabaseSnapshot>({ queryKey: workspaceDatabaseKey(databaseId) }, (snapshot) => {
            if (!snapshot) return snapshot;
            return {
              ...snapshot,
              records: snapshot.records.map((record) => {
                const current = record.cells[request.fieldId];
                if (record.id !== request.recordId || (current?.revision ?? 0) >= saved.revision) return record;
                return { ...record, cells: { ...record.cells, [request.fieldId]: saved } };
              }),
            };
          });
        }
        store.set(key);
      }
    } catch (error) {
      store.set(key, { ...request, state: 'error', error: error instanceof Error ? error.message : 'Could not save this cell.' });
    }
    if (isCurrentActor()) void client.invalidateQueries({ queryKey: workspaceDatabaseKey(databaseId) });
  }

  return {
    canEdit: !!store,
    actorId,
    writes,
    draft(recordId: string, fieldId: string, raw: string, initial: DatabaseCellValue, expectedRevision: number) {
      if (!store || !isCurrentActor()) return;
      const key = databaseCellWriteKey(recordId, fieldId);
      const previous = store.snapshot()[key];
      if (previous && previous.state !== 'draft') return;
      store.set(key, raw === (initial === null ? '' : String(initial))
        ? undefined
        : { recordId, fieldId, raw, initial, expectedRevision, state: 'draft' });
    },
    edit(recordId: string, fieldId: string, value: DatabaseCellValue, expectedRevision: number) {
      void send({ recordId, fieldId, value, expectedRevision, requestId: crypto.randomUUID() });
    },
    retry(write: DatabaseCellWrite) {
      if (write.state === 'draft' || write.state === 'saving') return;
      const current = store?.snapshot()[databaseCellWriteKey(write.recordId, write.fieldId)];
      if (current !== write) return;
      const { recordId, fieldId, value, expectedRevision, requestId } = write;
      void send(write.state === 'conflict'
        ? { recordId, fieldId, value, expectedRevision: write.current.revision, requestId: crypto.randomUUID() }
        : { recordId, fieldId, value, expectedRevision, requestId });
    },
    dismiss(write: DatabaseCellWrite) {
      if (!store || !isCurrentActor() || write.state === 'saving') return;
      const key = databaseCellWriteKey(write.recordId, write.fieldId);
      if (store.snapshot()[key] === write) store.set(key);
    },
  };
}

export type DatabaseCellWrites = ReturnType<typeof useDatabaseCellWrites>;
