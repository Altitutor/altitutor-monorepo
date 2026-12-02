import type { DatabaseOperation, DatabaseViewConfig } from './contract';

export type DatabaseViewDraft = {
  viewId: string | null;
  baseSchemaRevision: number;
  config: DatabaseViewConfig;
};

export function editDatabaseViewDraft(
  draft: DatabaseViewDraft | undefined,
  viewId: string | null,
  baseSchemaRevision: number,
  config: DatabaseViewConfig,
): DatabaseViewDraft {
  return {
    viewId,
    baseSchemaRevision: draft?.viewId === viewId ? draft.baseSchemaRevision : baseSchemaRevision,
    config,
  };
}

export function databaseViewConfigsMatch(first: DatabaseViewConfig, second: DatabaseViewConfig) {
  const firstLayout = first.layout?.type ?? 'table';
  const secondLayout = second.layout?.type ?? 'table';
  return firstLayout === secondLayout
    && (first.layout && 'fieldId' in first.layout ? first.layout.fieldId : null)
      === (second.layout && 'fieldId' in second.layout ? second.layout.fieldId : null)
    && first.sort?.fieldId === second.sort?.fieldId
    && first.sort?.direction === second.sort?.direction
    && first.filter?.fieldId === second.filter?.fieldId
    && first.filter?.operator === second.filter?.operator
    && first.filter?.value === second.filter?.value;
}

export function databaseViewUpdate(
  draft: DatabaseViewDraft | undefined,
  viewId: string,
  schemaRevision: number,
  config: DatabaseViewConfig,
): Extract<DatabaseOperation, { type: 'update-view' }> | null {
  if (!draft || draft.viewId !== viewId || draft.baseSchemaRevision !== schemaRevision) return null;
  return { type: 'update-view', id: viewId, config, expectedSchemaRevision: draft.baseSchemaRevision };
}
