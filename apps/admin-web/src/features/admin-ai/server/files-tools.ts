import 'server-only';
import { tool, type ToolSet } from 'ai';
import type { getAdminAiClient } from './settings';
import { z } from 'zod';
import {
  addFieldOperation, addRecordOperation, createWorkspaceDatabase, insertFieldOperation, setCellOperation,
} from '@/features/workspace-databases/contract';
import { createWorkbookRequest, editWorkbookCells } from '@/features/spreadsheets/server/request';

const cellEdit = editWorkbookCells.shape.changes.element.omit({ format: true });
const databaseEdit = z.discriminatedUnion('type', [
  addFieldOperation.omit({ id: true }),
  insertFieldOperation.omit({ id: true }).refine(({ column }) => column.fieldType !== 'formula' && column.formula === undefined),
  addRecordOperation.omit({ id: true }),
  setCellOperation,
]);

export const agentFilesWrites = {
  create_admin_database: {
    description: 'Create a native Files Database. Resolve the folder (null means Files root) and check for an existing Database before proposing.',
    schema: createWorkspaceDatabase.omit({ id: true, requestId: true }),
  },
  change_admin_database: {
    description: 'Add a typed field or record, or set a single typed field value in a native Database. Read the Database first for field and record IDs and current revisions.',
    schema: z.strictObject({ id: z.guid(), operation: databaseEdit }),
  },
  create_admin_workbook: {
    description: 'Create a native Files Workbook with its initial worksheet. Resolve the folder (null means Files root) and check for an existing Workbook before proposing.',
    schema: createWorkbookRequest.omit({ id: true }),
  },
  change_admin_workbook: {
    description: 'Edit up to 50 inputs or formulas in one worksheet. Read the worksheet first for its grid revision and the exact cell versions. A null input clears a cell.',
    schema: z.strictObject({
      id: z.guid(),
      sheetId: editWorkbookCells.shape.sheetId,
      expectedGridRevision: z.int().positive(),
      changes: z.array(cellEdit).min(1).max(50),
    }),
  },
} as const;

const filesSearch = z.object({
  kind: z.enum(['database', 'workbook', 'folder']),
  query: z.string().trim().max(160).optional(),
  offset: z.int().min(0).max(100000).default(0),
});

const workbookSlice = z.object({
  id: z.guid(),
  worksheet: z.string().trim().min(1).max(31).optional(),
  fromRow: z.int().min(1).max(1000).default(1),
  toRow: z.int().min(1).max(1000).default(20),
  fromColumn: z.int().min(1).max(100).default(1),
  toColumn: z.int().min(1).max(100).default(10),
});
const worksheet = z.object({
  id: z.guid(), name: z.string(), gridRevision: z.int(), rowCount: z.int(), columnCount: z.int(),
  cells: z.array(z.object({ row: z.int(), column: z.int(), input: z.string().nullable(), version: z.int() })),
});

export function adminChatFilesReads(client: NonNullable<Awaited<ReturnType<typeof getAdminAiClient>>>): ToolSet {
  return {
    find_admin_files_item: tool({
      description: 'Find an authorised live Files folder, native Workbook or native Database by name. For missing folders, check Deleted Records. Follow nextOffset to see more.',
      inputSchema: filesSearch,
      async execute({ kind, query, offset }) {
        const items = kind === 'folder'
          ? client.from('notes_folders').select('id,name,folder_id:parent_id,deleted_at')
          : client.from('vadmin_workspace_items').select('id,name,folder_id,deleted_at').eq('kind', kind);
        const liveItems = items.is('deleted_at', null);
        const matches = query ? liveItems.ilike('name', '%' + query.replace(/[%_\\]/g, '\\$&') + '%') : liveItems;
        const { data, error } = await matches.order('name').order('id').range(offset, offset + 20);
        if (error) return { error: 'Could not search Files.' };
        return {
          items: data.slice(0, 20).map((item) => ({ ...item, kind })),
          nextOffset: data.length > 20 ? offset + 20 : null,
          ...(kind === 'folder' && offset === 0 && query && !data.length && {
            manualReview: { title: 'Check Deleted Records', href: '/settings/deleted-records?kind=folder' },
          }),
        };
      },
    }),
    read_admin_database: tool({
      description: 'Read a native Database’s field types, schema revision and specific record or page of typed values and revisions. Use this before preparing a Database edit.',
      inputSchema: z.object({ id: z.guid(), recordId: z.guid().optional(), offset: z.int().min(0).max(100000).default(0) }),
      async execute({ id, recordId, offset }) {
        const { data, error } = await client.rpc('workspace_database_read', {
          p_id: id, p_offset: offset, p_record_id: recordId,
        });
        if (error) return { error: 'The Database is unavailable.' };
        if (JSON.stringify(data).length > 20000) return { error: 'Choose a specific record to read in this Database.' };
        return data;
      },
    }),
    read_admin_workbook: tool({
      description: 'Read worksheet names and grid versions, or the inputs and versions of cells in an exact worksheet range. Untracked cells have version 0.',
      inputSchema: workbookSlice,
      async execute({ id, worksheet: name, fromRow, toRow, fromColumn, toColumn }) {
        const { data, error } = await client.rpc('read_workspace_workbook', { p_id: id });
        const workbook = z.object({ title: z.string(), deletedAt: z.null(), sheets: z.array(worksheet) }).safeParse(data).data;
        if (error || !workbook) return { error: 'The Workbook is unavailable.' };
        const sheets = workbook.sheets.map(({ id, name, gridRevision, rowCount, columnCount }) => ({
          id, name, gridRevision, rowCount, columnCount,
        }));
        if (!name) return { title: workbook.title, sheets };
        const sheet = workbook.sheets.find(({ name: stored }) => stored.toLowerCase() === name.toLowerCase());
        if (!sheet) return { error: 'Choose an existing worksheet.', sheets };
        if (toRow < fromRow || toColumn < fromColumn || (toRow - fromRow + 1) * (toColumn - fromColumn + 1) > 250) {
          return { error: 'Choose a cell range of at most 250 cells.' };
        }
        const { cells, ...metadata } = sheet;
        const selected = cells.filter(({ row, column }) => row >= fromRow && row <= toRow && column >= fromColumn && column <= toColumn);
        if (JSON.stringify(selected).length > 20000) return { error: 'Narrow the range to read its inputs.' };
        return { title: workbook.title, worksheet: metadata, cells: selected };
      },
    }),
  };
}
