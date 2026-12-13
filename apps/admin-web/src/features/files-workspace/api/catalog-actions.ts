import { archiveWorkspaceForm, formDraftPayload, getWorkspaceForm, saveWorkspaceForm } from '@/features/forms/api/workspace-form';
import { restoreBusinessRecord } from '@/features/deleted-records/api';
import { deleteWorkItem, readWorkItem } from '@/features/work-item-editing/api';
import { notesApi } from '@/features/notes/api/notes';
import { changeWorkbook, getWorkbook } from '@/features/spreadsheets/api';
import { workbookCsvField } from '@/features/spreadsheets/delimited';
import { changeDatabase, getDatabase } from '@/features/workspace-databases/api';
import { workspaceDatabasePageSize, type DatabaseCellValue } from '@/features/workspace-databases/contract';
import type { FormResponseCursor, FormResponseTable } from '@/features/workspace-databases/form-responses';
import { changeWorkspaceFile, downloadWorkspaceFile, workspaceRequest, type WorkspaceItem } from './files';

export async function renameCatalogItem(item: WorkspaceItem, name: string) {
  const { kind, id } = item;
  switch (kind) {
    case 'file':
      await changeWorkspaceFile(id, { type: 'rename', name });
      return;
    case 'document': {
      const note = await notesApi.get(id);
      if (!note || note.deleted_at) throw new Error('This document is unavailable.');
      await notesApi.update(id, { title: name }, note.admin_revision);
      return;
    }
    case 'database': {
      const { database } = await getDatabase(id);
      const result = await changeDatabase(id, { type: 'rename-database', name, expectedSchemaRevision: database.schemaRevision }, crypto.randomUUID());
      if (result.status === 'conflict') throw new Error('The database just changed. Try again.');
      return;
    }
    case 'workbook': {
      const workbook = await getWorkbook(id);
      const result = await changeWorkbook(id, { type: 'rename', title: name, requestId: crypto.randomUUID(), expectedStructureRevision: workbook.structureRevision });
      if (result.status === 'conflict') throw new Error('The spreadsheet just changed. Try again.');
      return;
    }
    case 'form': {
      const { form } = await getWorkspaceForm(id);
      await saveWorkspaceForm(id, formDraftPayload({ ...form, name }, form.draft_revision, crypto.randomUUID()));
      return;
    }
  }
}

export async function changeCatalogTrash(item: WorkspaceItem, type: 'trash' | 'restore') {
  const { kind, id } = item;
  switch (kind) {
    case 'file':
      await changeWorkspaceFile(id, { type });
      return;
    case 'document':
      if (type === 'trash') await deleteWorkItem('document', id);
      else await restoreBusinessRecord({ kind: 'document', id });
      return;
    case 'database': {
      const { database } = await getDatabase(id);
      const result = await changeDatabase(id, {
        type: type === 'trash' ? 'trash-database' : 'restore-database', expectedSchemaRevision: database.schemaRevision,
      }, crypto.randomUUID());
      if (result.status === 'conflict') throw new Error('The database just changed. Try again.');
      return;
    }
    case 'workbook': {
      const workbook = await getWorkbook(id);
      const result = await changeWorkbook(id, {
        type, requestId: crypto.randomUUID(), expectedStructureRevision: workbook.structureRevision,
      });
      if (result.status === 'conflict') throw new Error('The spreadsheet just changed. Try again.');
      return;
    }
    case 'form':
      if (type === 'trash') await archiveWorkspaceForm(id);
      else await workspaceRequest(`/forms/${encodeURIComponent(id)}`, 'PATCH', { type });
  }
}

function saveDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function csv(rows: string[][]) {
  return new Blob([rows.map((row) => row.map(workbookCsvField).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
}

function cellText(value: DatabaseCellValue | undefined): string {
  if (value == null) return '';
  if (Array.isArray(value)) return value.map((option) => typeof option === 'string' ? option : option.label).join(', ');
  return typeof value === 'object' ? value.label : String(value);
}

async function databaseCsv(id: string) {
  const config = { layout: { type: 'table' as const }, filter: null, sort: null };
  const first = await getDatabase(id, { config });
  const rows = [first.fields.map(({ name }) => name)];
  for (let page = first, offset = 0; ; offset += workspaceDatabasePageSize) {
    rows.push(...page.records.map((record) => first.fields.map((field) => cellText(record.cells[field.id]?.value))));
    if (!page.hasMore) return csv(rows);
    page = await getDatabase(id, { config, offset: offset + workspaceDatabasePageSize });
  }
}

async function formResponsesCsv(id: string) {
  const path = `/api/workspace-form-responses/${encodeURIComponent(id)}`;
  async function readPage(cursor?: FormResponseCursor): Promise<FormResponseTable> {
    const query = cursor ? `?${new URLSearchParams({ before: cursor.submittedAt, beforeId: cursor.id })}` : '';
    const response = await fetch(path + query);
    if (!response.ok) throw new Error('Could not load the form responses.');
    return response.json() as Promise<FormResponseTable>;
  }
  const first = await readPage();
  const rows = [['Submitted at', ...first.columns.map(({ label }) => label)]];
  for (let page = first; ; ) {
    rows.push(...page.rows.map((record) => [record.submittedAt, ...first.columns.map(({ id }) => record.cells[id] ?? '')]));
    if (!page.nextCursor) return csv(rows);
    page = await readPage(page.nextCursor);
  }
}

export async function downloadCatalogItem(item: WorkspaceItem) {
  const { kind, id, name } = item;
  switch (kind) {
    case 'file':
      await downloadWorkspaceFile(id);
      return;
    case 'document': {
      const { record } = await readWorkItem('document', id);
      if (typeof record.content === 'string') saveDownload(new Blob([record.content], { type: 'text/plain;charset=utf-8' }), `${name}.txt`);
      else saveDownload(new Blob([JSON.stringify(record.content ?? null, null, 2)], { type: 'application/json' }), `${name}.json`);
      return;
    }
    case 'database':
      saveDownload(await databaseCsv(id), `${name}.csv`);
      return;
    case 'workbook': {
      const [workbook, { exportWorkbookXlsx }] = await Promise.all([getWorkbook(id), import('@/features/spreadsheets/xlsx/exportWorkbook')]);
      saveDownload(await exportWorkbookXlsx(workbook), `${name}.xlsx`);
      return;
    }
    case 'form':
      saveDownload(await formResponsesCsv(id), `${name}.csv`);
  }
}
