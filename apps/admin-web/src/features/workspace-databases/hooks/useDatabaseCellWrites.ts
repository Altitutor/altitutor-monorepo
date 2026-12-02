'use client';

import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { changeDatabase } from '../api';
import { workspaceDatabaseKey, type DatabaseCellValue, type WorkspaceDatabaseCell, type WorkspaceDatabaseSnapshot } from '../contract';

type CellRequest = {
  recordId: string;
  fieldId: string;
  value: DatabaseCellValue;
  expectedRevision: number;
  requestId: string;
};

export type DatabaseCellWrite = CellRequest & (
  | { state: 'saving' }
  | { state: 'conflict'; current: WorkspaceDatabaseCell }
  | { state: 'error'; error: string }
);

export const databaseCellWriteKey = (recordId: string, fieldId: string) => `${recordId}:${fieldId}`;

export function useDatabaseCellWrites(databaseId: string) {
  const client = useQueryClient();
  const active = useRef(new Set<string>());
  const [writes, setWrites] = useState<Record<string, DatabaseCellWrite>>({});

  function dismiss(key: string) {
    setWrites((previous) => {
      const next = { ...previous };
      delete next[key];
      return next;
    });
  }

  async function send(request: CellRequest) {
    const key = databaseCellWriteKey(request.recordId, request.fieldId);
    if (active.current.has(key)) return;
    active.current.add(key);
    setWrites((previous) => ({ ...previous, [key]: { ...request, state: 'saving' } }));
    try {
      const result = await changeDatabase(databaseId, {
        type: 'set-cell',
        recordId: request.recordId,
        fieldId: request.fieldId,
        value: request.value,
        expectedRevision: request.expectedRevision,
      }, request.requestId);
      if (result.status === 'conflict') {
        setWrites((previous) => ({
          ...previous, [key]: {
            ...request, state: 'conflict', current: result.cell ?? { value: null, revision: 0 },
          },
        }));
      } else {
        const saved = result.cell;
        if (saved) {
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
      }
      await client.invalidateQueries({ queryKey: workspaceDatabaseKey(databaseId) });
      if (result.status === 'saved') dismiss(key);
    } catch (error) {
      setWrites((previous) => ({
        ...previous, [key]: {
          ...request, state: 'error',
          error: error instanceof Error ? error.message : 'Could not save this cell.',
        },
      }));
    } finally {
      active.current.delete(key);
    }
  }

  return {
    writes,
    edit(recordId: string, fieldId: string, value: DatabaseCellValue, expectedRevision: number) {
      void send({ recordId, fieldId, value, expectedRevision, requestId: crypto.randomUUID() });
    },
    retry(write: DatabaseCellWrite) {
      if (write.state === 'saving') return;
      void send(write.state === 'conflict'
        ? { ...write, expectedRevision: write.current.revision, requestId: crypto.randomUUID() }
        : write);
    },
    dismiss(write: DatabaseCellWrite) {
      if (write.state !== 'saving') dismiss(databaseCellWriteKey(write.recordId, write.fieldId));
    },
  };
}

export type DatabaseCellWrites = ReturnType<typeof useDatabaseCellWrites>;
