import 'server-only';

import type { PostgrestError } from '@supabase/supabase-js';
import { z } from 'zod';
import { createClient } from '@/shared/lib/supabase/server-ssr';
import { workbookCustomNumberFormats, workbookTextAlignments } from '../cell-format';
import { workbookLimits } from '../types';

const title = z.string().trim().min(1).max(255).regex(/^[^\p{Cc}/\\]+$/u);
const sheetName = z.string().trim().min(1).max(31)
  .regex(/^[^\p{Cc}\[\]:*?/\\]+$/u)
  .refine((name) => !name.startsWith("'") && !name.endsWith("'"));
const requestId = z.guid();
const expectedStructureRevision = z.int().positive();
const structure = { requestId, expectedStructureRevision };

export const createWorkbookRequest = z.strictObject({
  id: z.guid(),
  title,
  folderId: z.guid().nullable(),
});

const rowNumber = z.int().min(1).max(workbookLimits.rows);
const columnNumber = z.int().min(1).max(workbookLimits.columns);
const cellInput = z.string().min(1).max(workbookLimits.inputBytes)
  .refine((input) => !input.includes('\0') && new TextEncoder().encode(input).length <= workbookLimits.inputBytes);

const workbookColor = z.string().regex(/^#[0-9A-F]{6}$/u);
const cellFormat = z.strictObject({
  kind: z.enum(workbookCustomNumberFormats).optional(),
  fill: workbookColor.optional(),
  color: workbookColor.optional(),
  align: z.enum(workbookTextAlignments).optional(),
  bold: z.literal(true).optional(),
  italic: z.literal(true).optional(),
  underline: z.literal(true).optional(),
  strike: z.literal(true).optional(),
});

const formulaRewrite = {
  expectedWorkbookRevision: z.int().positive(),
  formulas: z.array(z.strictObject({
    sheetId: z.guid(), row: rowNumber, column: columnNumber, input: cellInput.refine((value) => value.startsWith('=')),
  })).max(workbookLimits.trackedCells),
};

export const editWorkbookCells = z.strictObject({
    type: z.literal('edit-cells'),
    requestId,
    sheetId: z.guid(),
    expectedGridRevision: z.int().positive().optional(),
    changes: z.array(z.strictObject({
      row: rowNumber,
      column: columnNumber,
      input: cellInput.nullable(),
      format: cellFormat.optional(),
      expectedVersion: z.int().nonnegative(),
    })).min(1).max(workbookLimits.cellsPerChange),
  });

export const patchWorkbookRequest = z.discriminatedUnion('type', [
  editWorkbookCells,
  z.strictObject({
    ...structure,
    type: z.literal('insert-axis'),
    sheetId: z.guid(),
    axis: z.enum(['row', 'column']),
    at: rowNumber,
    count: z.int().positive().max(100),
    ...formulaRewrite,
  }),
  z.strictObject({
    ...structure, ...formulaRewrite, type: z.literal('delete-axis'),
    sheetId: z.guid(), axis: z.enum(['row', 'column']), at: rowNumber,
    count: z.int().positive().max(workbookLimits.rows),
  }),
  z.strictObject({ ...structure, type: z.literal('add-sheet'), name: sheetName }),
  z.strictObject({ ...structure, ...formulaRewrite, type: z.literal('rename-sheet'), sheetId: z.guid(), name: sheetName }),
  z.strictObject({ ...structure, type: z.literal('delete-sheet'), sheetId: z.guid(),
    expectedWorkbookRevision: formulaRewrite.expectedWorkbookRevision.optional(),
    formulas: formulaRewrite.formulas.optional(),
  }).refine(({ expectedWorkbookRevision, formulas }) => (expectedWorkbookRevision === undefined) === (formulas === undefined)),
  z.strictObject({ ...structure, type: z.literal('rename'), title }),
  z.strictObject({ ...structure, type: z.literal('move'), folderId: z.guid().nullable() }),
  z.strictObject({ ...structure, type: z.literal('trash') }),
  z.strictObject({ ...structure, type: z.literal('restore') }),
]);

export function workbookResponse(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

export async function requireWorkbookUser() {
  const db = await createClient();
  const { data: { user }, error } = await db.auth.getUser();
  if (error || !user) {
    return { response: workbookResponse({ error: 'Sign in to open a workbook.' }, 401) } as const;
  }
  // The database checks active AdminStaff access again inside each operation.
  return { db } as const;
}

export async function readWorkbookRequest(request: Request, maximumBytes: number) {
  if (request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') {
    return { response: workbookResponse({ error: 'Send a JSON workbook request.' }, 415) } as const;
  }
  const origin = request.headers.get('origin');
  const fetchSite = request.headers.get('sec-fetch-site');
  // Browsers set this relation against the public URL before any proxy rewrite.
  const sameOrigin = fetchSite === null
    ? origin === null || origin === new URL(request.url).origin
    : fetchSite === 'same-origin';
  if (!sameOrigin) {
    return { response: workbookResponse({ error: 'Open the workbook on this site to edit it.' }, 403) } as const;
  }
  const tooLarge = () => ({
    response: workbookResponse({ error: 'This workbook request is too large.' }, 413),
  } as const);
  if (Number(request.headers.get('content-length')) > maximumBytes) return tooLarge();

  const reader = request.body?.getReader();
  const invalid = () => ({
    response: workbookResponse({ error: 'Invalid workbook request.' }, 400),
  } as const);
  if (!reader) return invalid();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let text = '';
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > maximumBytes) {
        await reader.cancel();
        return tooLarge();
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    text += decoder.decode();
    return { body: JSON.parse(text) as unknown } as const;
  } catch {
    return invalid();
  } finally {
    reader.releaseLock();
  }
}

const workbookConflictMessages = new Set([
  'Folder is no longer available',
  'This workbook has reached its 5,000 cell changes limit',
  'Restore this workbook before editing',
  'Clear workbook formulas before renaming or deleting a sheet',
  'A workbook can have up to 20 sheets',
  'This sheet has reached its row or column limit',
  'Keep at least one sheet in the workbook',
  'Keep at least one row and one column in the sheet',
  'This workbook is already active',
]);

export function workbookRequestError(error: PostgrestError) {
  switch (error.code) {
    case '42501':
      return workbookResponse({ error: 'Active AdminStaff access is required.' }, 403);
    case 'P0002':
      return workbookResponse({ error: 'Workbook not found.' }, 404);
    case '23505':
      return workbookResponse({
        error: error.message === 'Workbook ID already used'
          ? 'That workbook ID is already in use.'
          : 'A sheet with this name already exists.',
      }, 409);
    case '23514':
      return workbookConflictMessages.has(error.message)
        ? workbookResponse({ error: `${error.message}.` }, 409)
        : workbookResponse({ error: 'Check the workbook name and limits.' }, 400);
    case '22023':
    case '22003':
    case '22P02':
      return workbookResponse({ error: 'Check the workbook change and try again.' }, 400);
    default:
      return workbookResponse({ error: 'Could not complete the workbook request. Try again.' }, 503);
  }
}
