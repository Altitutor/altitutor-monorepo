import { z } from 'zod';

export const databaseFieldTypes = ['text', 'number', 'date', 'checkbox', 'select', 'url', 'file'] as const;
const fieldType = z.enum(databaseFieldTypes);
const id = z.guid();
const name = z.string().trim().min(1).max(160);
const version = z.number().int().min(0).max(2_147_483_647);
const fieldOption = z.string().trim().min(1).max(100);

export const databaseCellValue = z.union([z.string().max(8000), z.number(), z.boolean(), z.null()]);
export const databaseViewConfig = z.strictObject({
  sort: z.strictObject({ fieldId: id, direction: z.enum(['asc', 'desc']) }).nullable(),
  filter: z.strictObject({
    fieldId: id,
    operator: z.enum(['equals', 'contains', 'empty']),
    value: databaseCellValue,
  }).nullable(),
});

export const createWorkspaceDatabase = z.strictObject({
  id,
  name,
  folderId: id.nullable(),
  requestId: id,
});

const schema = { expectedSchemaRevision: version };
export const databaseOperation = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('rename-database'), name, ...schema }),
  z.strictObject({ type: z.literal('move-database'), folderId: id.nullable(), ...schema }),
  z.strictObject({ type: z.literal('trash-database'), ...schema }),
  z.strictObject({ type: z.literal('restore-database'), ...schema }),
  z.strictObject({ type: z.literal('add-field'), id, name, fieldType, options: z.array(fieldOption).max(100), ...schema }),
  z.strictObject({ type: z.literal('rename-field'), id, name, ...schema }),
  z.strictObject({ type: z.literal('trash-field'), id, ...schema }),
  z.strictObject({ type: z.literal('add-record'), id }),
  z.strictObject({ type: z.literal('trash-record'), id, expectedRecordRevision: version }),
  z.strictObject({ type: z.literal('restore-record'), id, expectedRecordRevision: version }),
  z.strictObject({ type: z.literal('set-cell'), recordId: id, fieldId: id, value: databaseCellValue, expectedRevision: version }),
  z.strictObject({ type: z.literal('save-view'), id, name, config: databaseViewConfig, ...schema }),
  z.strictObject({ type: z.literal('rename-view'), id, name, ...schema }),
  z.strictObject({ type: z.literal('update-view'), id, config: databaseViewConfig, ...schema }),
  z.strictObject({ type: z.literal('delete-view'), id, ...schema }),
]);

export const changeWorkspaceDatabase = z.strictObject({
  requestId: id,
  operation: databaseOperation,
});

export type DatabaseCellValue = z.infer<typeof databaseCellValue>;
export type DatabaseFieldType = z.infer<typeof fieldType>;
export type DatabaseViewConfig = z.infer<typeof databaseViewConfig>;
export type DatabaseOperation = z.infer<typeof databaseOperation>;

export type WorkspaceDatabase = {
  id: string;
  name: string;
  folderId: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  revision: number;
  schemaRevision: number;
};

export type WorkspaceDatabaseField = {
  id: string;
  name: string;
  type: DatabaseFieldType;
  options: string[];
};

export type WorkspaceDatabaseCell = { value: DatabaseCellValue; revision: number };

export type WorkspaceDatabaseRecord = {
  id: string;
  revision: number;
  createdAt: string;
  deletedAt: string | null;
  cells: Record<string, WorkspaceDatabaseCell>;
};

export type WorkspaceDatabaseView = { id: string; name: string; config: DatabaseViewConfig };

export type WorkspaceDatabaseSnapshot = {
  database: WorkspaceDatabase;
  fields: WorkspaceDatabaseField[];
  records: WorkspaceDatabaseRecord[];
  views: WorkspaceDatabaseView[];
  hasMore: boolean;
};

export type WorkspaceDatabaseChange =
  | { status: 'saved'; id: string; revision: number; schemaRevision: number; cell?: WorkspaceDatabaseCell }
  | { status: 'conflict'; id: string; revision: number; schemaRevision: number; target: 'cell' | 'schema' | 'record'; cell?: WorkspaceDatabaseCell };

export const workspaceDatabasePageSize = 100;
export const workspaceDatabaseKey = (id: string) => ['workspace-database', id] as const;
export const workspaceDatabaseChannel = (id: string) => `workspace-database:${id}`;
