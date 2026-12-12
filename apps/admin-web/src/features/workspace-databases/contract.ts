import { z } from 'zod';
import type { adminMentionGroupByType } from '@/shared/utils/adminMentionGroups';

const storedDatabaseFieldTypes = ['text', 'number', 'date', 'checkbox', 'select', 'url', 'file'] as const;
export const databaseFieldTypes = [...storedDatabaseFieldTypes, 'multiselect', 'formula'] as const;
export const databaseColumnTypes = [...databaseFieldTypes, 'entity', 'entities'] as const;

const databaseEntityTypes = [
  'email', 'message', 'student', 'staff', 'parent', 'class', 'session', 'subject', 'task', 'issue',
  'project', 'topic', 'file', 'note', 'invoice', 'adminShift', 'tutorLog',
] as const satisfies readonly (keyof typeof adminMentionGroupByType)[];
const databaseEntityType = z.enum(databaseEntityTypes);
export const databaseEntityReference = z.strictObject({
  id: z.string().trim().min(1).max(512),
  label: z.string().trim().min(1).max(200),
  kind: z.enum(['workspace-file', 'file', 'note']).optional(),
});
const fieldType = z.enum(storedDatabaseFieldTypes);
const id = z.guid();
const name = z.string().trim().min(1).max(160);
const version = z.number().int().min(0).max(2_147_483_647);
const fieldOption = z.string().trim().min(1).max(100);

export const databaseOptionColors = ['gray', 'red', 'orange', 'amber', 'green', 'teal', 'blue', 'violet', 'pink'] as const;
const databaseOptionColor = z.enum(databaseOptionColors);
const selectOption = z.strictObject({ previousLabel: fieldOption.nullable(), label: fieldOption, color: databaseOptionColor });
export const databaseCellValue = z.union([
  z.string().max(8000), z.number(), z.boolean(), z.array(fieldOption).min(1).max(100),
  databaseEntityReference, z.array(databaseEntityReference).min(1).max(25), z.null(),
]);
const formulaOperand = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('field'), fieldId: id }),
  z.strictObject({ kind: z.literal('constant'), value: z.number().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER) }),
]);

export const databaseFormula = z.strictObject({
  operator: z.enum(['add', 'subtract', 'multiply', 'divide']),
  left: formulaOperand,
  right: formulaOperand,
});

export const databaseViewLayout = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('table') }),
  z.strictObject({ type: z.literal('board'), fieldId: id }),
  z.strictObject({ type: z.literal('timeline'), fieldId: id }),
]);

export const databaseTimelineMonth = z.string().regex(/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/);

export const databaseViewConfig = z.strictObject({
  layout: databaseViewLayout.optional(),
  groupBy: id.nullable().optional(),
  visibleColumns: z.array(id).max(150).optional(),
  conditions: z.array(z.strictObject({
    fieldKey: id,
    operator: z.enum(['contains', 'equals', 'not_contains', 'any', 'all', 'none']),
    values: z.array(z.string().min(1).max(200)).min(1).max(25),
  })).max(16).optional(),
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

export const databaseColumnSettings = z.strictObject({
  fieldType: z.enum(databaseColumnTypes),
  entityType: databaseEntityType.nullable(),
  options: z.array(fieldOption).max(100),
  formula: databaseFormula.optional(),
}).refine(({ entityType }) => entityType !== 'adminShift' && entityType !== 'tutorLog');

const schema = { expectedSchemaRevision: version };
export const addFieldOperation = z.strictObject({ type: z.literal('add-field'), id, name, fieldType, options: z.array(fieldOption).max(100), ...schema });
export const insertFieldOperation = z.strictObject({ type: z.literal('insert-field'), id, name, column: databaseColumnSettings,
    anchor: z.strictObject({ fieldId: id, side: z.enum(['before', 'after']) }).nullable(), ...schema });
export const addRecordOperation = z.strictObject({ type: z.literal('add-record'), id });
export const setCellOperation = z.strictObject({ type: z.literal('set-cell'), recordId: id, fieldId: id, value: databaseCellValue, expectedRevision: version });

export const databaseOperation = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('rename-database'), name, ...schema }),
  z.strictObject({ type: z.literal('move-database'), folderId: id.nullable(), ...schema }),
  z.strictObject({ type: z.literal('trash-database'), ...schema }),
  z.strictObject({ type: z.literal('restore-database'), ...schema }),
  addFieldOperation,
  z.strictObject({ type: z.literal('add-formula-field'), id, name, formula: databaseFormula, ...schema }),
  z.strictObject({ type: z.literal('update-formula-field'), id, formula: databaseFormula, ...schema }),
  insertFieldOperation,
  z.strictObject({ type: z.literal('change-field'), id, column: databaseColumnSettings, ...schema }),
  z.strictObject({ type: z.literal('move-field'), id, direction: z.enum(['left', 'right']), ...schema }),
  z.strictObject({ type: z.literal('edit-select-options'), id, options: z.array(selectOption).max(100), ...schema }),
  z.strictObject({ type: z.literal('create-select-option'), id, recordId: id, option: fieldOption, color: databaseOptionColor,
    value: z.union([fieldOption, z.array(fieldOption).min(1).max(100)]), expectedRevision: version, ...schema }),
  z.strictObject({ type: z.literal('rename-field'), id, name, ...schema }),
  z.strictObject({ type: z.literal('trash-field'), id, ...schema }),
  addRecordOperation,
  z.strictObject({ type: z.literal('duplicate-record'), id, recordId: id, expectedRecordRevision: version }),
  z.strictObject({ type: z.literal('trash-record'), id, expectedRecordRevision: version }),
  z.strictObject({ type: z.literal('restore-record'), id, expectedRecordRevision: version }),
  setCellOperation,
  z.strictObject({ type: z.literal('save-view'), id, name, config: databaseViewConfig, ...schema }),
  z.strictObject({ type: z.literal('rename-view'), id, name, ...schema }),
  z.strictObject({ type: z.literal('update-view'), id, name: name.optional(), config: databaseViewConfig, ...schema }),
  z.strictObject({ type: z.literal('delete-view'), id, ...schema }),
]);

export const changeWorkspaceDatabase = z.strictObject({
  requestId: id,
  operation: databaseOperation,
});

export type DatabaseCellValue = z.infer<typeof databaseCellValue>;
export type DatabaseOptionColor = z.infer<typeof databaseOptionColor>;
export type DatabaseSelectOption = z.infer<typeof selectOption>;
export type CreateDatabaseSelectOption = Extract<DatabaseOperation, { type: 'create-select-option' }>;

export type DatabaseFieldType = typeof databaseFieldTypes[number];
export type DatabaseColumnType = typeof databaseColumnTypes[number];
export type DatabaseColumnSettings = z.infer<typeof databaseColumnSettings>;
export type DatabaseEntityType = z.infer<typeof databaseEntityType>;
export type DatabaseEntityReference = z.infer<typeof databaseEntityReference>;
export type DatabaseFormula = z.infer<typeof databaseFormula>;
export type DatabaseViewLayout = z.infer<typeof databaseViewLayout>;
export type DatabaseViewConfig = z.infer<typeof databaseViewConfig>;
export type DatabaseOperation = z.infer<typeof databaseOperation>;

export type WorkspaceDatabase = {
  id: string;
  name: string;
  folderId: string | null;
  createdAt: string;
  createdBy?: DatabaseEntityReference | null;
  updatedAt: string;
  deletedAt: string | null;
  revision: number;
  schemaRevision: number;
};

export type WorkspaceDatabaseField = {
  id: string;
  name: string;
  type: DatabaseColumnType;
  entityType?: DatabaseEntityType;
  hasValues?: boolean;
  usedByFormula?: boolean;
  options: string[];
  optionColors?: Record<string, DatabaseOptionColor>;
  formula?: DatabaseFormula;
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
