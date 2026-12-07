'use client';

import { useRef, useState } from 'react';
import { format } from 'date-fns';
import type { DisplaySettings } from '@altitutor/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Check, ChevronLeft, ChevronRight, FolderInput, Link, Loader2, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { Button, DropdownMenuItem, DropdownMenuSeparator, Popover, PopoverContent, PopoverTrigger, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger, useToast } from '@altitutor/ui';
import { filesWorkspaceKey } from '@/features/files-workspace/constants';
import { EntityPropertiesLayout, EntityPropertiesToggle } from '@/shared/components/EntityPropertiesLayout';
import { PageActionsMenu } from '@/shared/components/PageActionsMenu';
import { useDebounce } from '@/shared/hooks/useDebounce';
import { usePanePageHeader } from '@/shared/hooks/usePanePageHeader';
import { useUrlQueryParam } from '@/shared/hooks/useUrlQueryParam';
import { useSupabasePrivateWorkspaceInvalidation } from '@/shared/hooks/useSupabaseRealtimeInvalidation';
import { changeDatabase, getDatabase } from '../api';
import {
  databaseTimelineMonth, workspaceDatabaseChannel, workspaceDatabaseKey, workspaceDatabasePageSize,
  type DatabaseOperation, type DatabaseViewConfig, type WorkspaceDatabaseField, type WorkspaceDatabaseRecord,
} from '../contract';
import { useDatabaseCellWrites } from '../hooks/useDatabaseCellWrites';
import { nextAvailableDatabaseName } from '../view-controls';
import {
  ConfigureFormulaDialog, ConfirmDatabaseActionDialog, DatabaseRecordDialog, MoveDatabaseDialog,
} from './DatabaseDialogs';
import { DatabaseAlternateViews } from './DatabaseAlternateViews';
import { DatabaseRecordsTable } from './DatabaseRecordsTable';
import { DatabaseProperties } from './DatabaseProperties';
import { DatabaseOptionsDialog } from './DatabaseSelectOptions';
import { DatabaseViewToolbar } from './DatabaseViewToolbar';
import { databaseDisplaySettings, databaseViewFromDisplay, emptyDatabaseView } from '../view-settings';
import { DatabaseWriteNotices } from './DatabaseWriteNotices';

type EditorDialog =
  | { kind: 'move' | 'trash'; schemaRevision: number }
  | { kind: 'trash-field' | 'formula-field' | 'select-options'; schemaRevision: number; field: WorkspaceDatabaseField };

type RecordIdentity = { id: string; number?: number; trash: boolean };
type OperationRequest = { operation: DatabaseOperation; requestId: string };

export function WorkspaceDatabaseEditor({ id }: { id: string }) {
  const [viewParam, setViewParam] = useUrlQueryParam('view');
  const [monthParam, setMonthParam] = useUrlQueryParam('month');
  const currentMonth = format(new Date(), 'yyyy-MM');
  const timelineMonth = databaseTimelineMonth.safeParse(monthParam).data ?? currentMonth;
  const selectedViewId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(viewParam) ? viewParam : null;
  const [viewDraft, setViewDraft] = useState<{ viewId: string | null; settings: DisplaySettings; config: DatabaseViewConfig }>();
  const [renameRevision, setRenameRevision] = useState<number>();
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const [trashedRecords, setTrashedRecords] = useState(false);
  const [openRecord, setOpenRecord] = useState<RecordIdentity | null>(null);
  const [dialog, setDialog] = useState<EditorDialog | null>(null);
  const [operationError, setOperationError] = useState('');
  const [schemaFloor, setSchemaFloor] = useState<{ databaseId: string; revision: number }>();
  const [draftsOpen, setDraftsOpen] = useState(false);
  const failedRequest = useRef<OperationRequest | null>(null);
  const operationInFlight = useRef(false);
  const client = useQueryClient();
  const { toast } = useToast();
  const edits = useDatabaseCellWrites(id);
  const queryKey = workspaceDatabaseKey(id);
  const searchTerm = useDebounce(search.trim(), 200);
  const activeDraft = viewDraft?.viewId === selectedViewId ? viewDraft : undefined;
  const display = trashedRecords ? emptyDatabaseView : activeDraft?.config;
  const month = !trashedRecords && (selectedViewId || display?.layout?.type === 'timeline') ? timelineMonth : undefined;

  const snap = useQuery({
    queryKey: [...queryKey, 'page', { offset, selectedViewId, trashedRecords, searchTerm, display, month }],
    queryFn: ({ signal }) => getDatabase(id, {
      offset, viewId: selectedViewId, trash: trashedRecords, search: searchTerm, config: display, month, signal,
    }),
    placeholderData: keepPreviousData,
  });
  const recordSnap = useQuery({
    queryKey: [...queryKey, 'record', openRecord?.id, openRecord?.trash],
    queryFn: ({ signal }) => getDatabase(id, { recordId: openRecord?.id, trash: openRecord?.trash, signal }),
    enabled: !!openRecord,
  });
  const snapshot = snap.data;
  const database = snapshot?.database;
  const readOnly = !!database?.deletedAt;
  useSupabasePrivateWorkspaceInvalidation(workspaceDatabaseChannel(id), queryKey, !!database && !readOnly);

  const mutation = useMutation({
    mutationFn: (request: OperationRequest) => changeDatabase(id, request.operation, request.requestId),
    onSettled: () => { operationInFlight.current = false; },
  });
  const busy = mutation.isPending;
  const knownSchemaRevision = schemaFloor?.databaseId === id ? schemaFloor.revision : 0;
  // Page and view caches can lag behind a schema change already acknowledged by the server.
  const canEditSchema = !!database && database.schemaRevision >= knownSchemaRevision
    && !busy && !snap.isPlaceholderData && snap.fetchStatus === 'idle';
  const writes = Object.values(edits.writes);
  const cellSaving = writes.some(({ state }) => state === 'saving');
  const hasDrafts = writes.some(({ state }) => state === 'draft');
  const unsaved = writes.some(({ state }) => state !== 'saving') || !!operationError;
  const saveStatus = busy || cellSaving ? 'Saving…' : unsaved ? 'Unsaved changes' : 'Saved';
  const saveIcon = busy || cellSaving ? <Loader2 className="size-4 motion-safe:animate-spin" />
    : unsaved ? <AlertCircle className="size-4" /> : <Check className="size-4" />;
  const fields = snapshot?.fields ?? [];
  const recordsLoading = snap.isPlaceholderData || search.trim() !== searchTerm;
  const selectedView = snapshot?.views.find(({ id: viewId }) => viewId === selectedViewId) ?? null;
  const settings = activeDraft?.settings ?? databaseDisplaySettings(trashedRecords ? emptyDatabaseView : selectedView?.config ?? emptyDatabaseView, fields);
  const config = databaseViewFromDisplay(settings, fields);
  const layout = config.layout;
  const groupField = layout && layout.type !== 'table'
    ? fields.find((field) => field.id === layout.fieldId && field.type === (layout.type === 'board' ? 'select' : 'date'))
    : undefined;
  const tableGroup = !trashedRecords && layout?.type === 'table'
    ? fields.find((field) => field.id === config.groupBy) : undefined;

  function openDialog(next: EditorDialog) {
    if (!canEditSchema) return;
    setOperationError('');
    setDialog(next);
  }

  function closeDialog() {
    setOperationError('');
    setDialog(null);
  }

  function selectView(next: string | null) {
    setViewDraft(undefined);
    setViewParam(next ?? '');
    setOffset(0);
  }

  function updateView(next: DisplaySettings) {
    setViewDraft({ viewId: selectedViewId, settings: next, config: databaseViewFromDisplay(next, fields) });
    setOffset(0);
  }

  function toggleRecordTrash() {
    setOffset(0);
    selectView(null);
    setSearch('');
    setTrashedRecords((previous) => !previous);
  }

  function operate(operation: DatabaseOperation, afterSave?: () => void) {
    if (operationInFlight.current) return;
    operationInFlight.current = true;
    setOperationError('');
    const prior = failedRequest.current;
    const requestId = prior && JSON.stringify(prior.operation) === JSON.stringify(operation) ? prior.requestId : crypto.randomUUID();
    mutation.mutate({ operation, requestId }, {
      onError(error) {
        failedRequest.current = { operation, requestId };
        setOperationError(error instanceof Error ? error.message : 'Could not save the change.');
      },
      async onSuccess(result) {
        failedRequest.current = null;
        setSchemaFloor((previous) => ({
          databaseId: id,
          revision: Math.max(previous?.databaseId === id ? previous.revision : 0, result.schemaRevision),
        }));
        if (result.status === 'conflict') {
          setDialog(null);
          setOperationError('This item changed in another session. Review the latest details before trying again.');
          await client.invalidateQueries({ queryKey });
          return;
        }
        afterSave?.();
        setDialog(null);
        await Promise.all([
          client.invalidateQueries({ queryKey }),
          client.invalidateQueries({ queryKey: filesWorkspaceKey }),
        ]);
      },
    });
  }

  async function writeView(operation: DatabaseOperation) {
    if (!canEditSchema || operationInFlight.current) throw new Error('Wait for the database to finish saving.');
    operationInFlight.current = true;
    const prior = failedRequest.current;
    const requestId = prior && JSON.stringify(prior.operation) === JSON.stringify(operation) ? prior.requestId : crypto.randomUUID();
    let result;
    try {
      result = await mutation.mutateAsync({ operation, requestId });
    } catch (error) {
      failedRequest.current = { operation, requestId };
      throw error;
    }
    failedRequest.current = null;
    setSchemaFloor((previous) => ({
      databaseId: id,
      revision: Math.max(previous?.databaseId === id ? previous.revision : 0, result.schemaRevision),
    }));
    await client.invalidateQueries({ queryKey });
    if (result.status === 'conflict') throw new Error('Views changed in another session. Close this dialog and open the latest view.');
  }

  function changeRecordArchive(record: WorkspaceDatabaseRecord) {
    operate({ type: record.deletedAt ? 'restore-record' : 'trash-record', id: record.id, expectedRecordRevision: record.revision }, () => setOpenRecord(null));
  }

  const paneHeader = usePanePageHeader({
    title: database?.name,
    folderId: database?.folderId,
    status: database && !readOnly && <TooltipProvider delayDuration={250}>{hasDrafts && !busy && !cellSaving ? (
      <Popover open={draftsOpen} onOpenChange={setDraftsOpen}>
        <Tooltip>
          <TooltipTrigger asChild>
            <PopoverTrigger asChild>
              <Button type="button" size="icon" variant="ghost" aria-label={saveStatus} className="size-7 text-muted-foreground">{saveIcon}</Button>
            </PopoverTrigger>
          </TooltipTrigger>
          <TooltipContent>{saveStatus}</TooltipContent>
        </Tooltip>
        <PopoverContent align="end" className="w-80 p-0">
          <DatabaseWriteNotices fields={fields} edits={edits} drafts
            onOpenRecord={(recordId) => { setDraftsOpen(false); setOpenRecord({ id: recordId, trash: false }); }} />
        </PopoverContent>
      </Popover>
    ) : (
      <Tooltip>
        <TooltipTrigger asChild>
          <span role="status" aria-label={saveStatus} tabIndex={0} className="inline-flex size-7 items-center justify-center text-muted-foreground">
            {saveIcon}
          </span>
        </TooltipTrigger>
        <TooltipContent>{saveStatus}</TooltipContent>
      </Tooltip>
    )}</TooltipProvider>,
    actions: database && (
      <>
        <PageActionsMenu label="Database actions" disabled={busy}>
          {readOnly ? (
            <DropdownMenuItem disabled={!canEditSchema} onSelect={() => operate({ type: 'restore-database', expectedSchemaRevision: database.schemaRevision })}>
              <RotateCcw className="size-4" /> Restore database
            </DropdownMenuItem>
          ) : (
            <>
              <DropdownMenuItem disabled={!canEditSchema} onSelect={() => setRenameRevision(database.schemaRevision)}><Pencil className="size-4" /> Rename</DropdownMenuItem>
              <DropdownMenuItem disabled={!canEditSchema} onSelect={() => openDialog({ kind: 'move', schemaRevision: database.schemaRevision })}><FolderInput className="size-4" /> Move to folder</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => {
                void navigator.clipboard?.writeText(window.location.href).then(
                  () => toast({ title: 'Database link copied' }),
                  () => toast({ title: 'Could not copy the link', variant: 'destructive' }),
                );
              }}><Link className="size-4" /> Copy link</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={toggleRecordTrash}><RotateCcw className="size-4" /> {trashedRecords ? 'Back to records' : 'Show trashed records'}</DropdownMenuItem>
              <DropdownMenuItem disabled={!canEditSchema || writes.length > 0}
                onSelect={() => openDialog({ kind: 'trash', schemaRevision: database.schemaRevision })}><Trash2 className="size-4" /> Move to trash</DropdownMenuItem>
            </>
          )}
        </PageActionsMenu>
        <EntityPropertiesToggle />
      </>
    ),
  });

  if (!snapshot || !database) {
    return <div className="grid place-items-start gap-3 p-5 text-sm text-muted-foreground">
      {snap.isError ? <><p role="alert">{snap.error.message}</p><Button type="button" variant="outline" onClick={() => void snap.refetch()}>Retry</Button></>
        : <p role="status">Loading database…</p>}
    </div>;
  }

  const record = recordSnap.data?.records[0];

  return (
    <EntityPropertiesLayout id={`database-${id}-properties`} collapsedByDefault editing={renameRevision !== undefined} sidebar={
      <DatabaseProperties database={database} disabled={!canEditSchema || readOnly} renameRevision={renameRevision}
        onStartRename={() => setRenameRevision(database.schemaRevision)} onEndRename={() => setRenameRevision(undefined)}
        onRename={(name, expectedSchemaRevision) => operate({ type: 'rename-database', name, expectedSchemaRevision })}
        onMove={(folderId) => {
          if (folderId !== database.folderId) operate({ type: 'move-database', folderId, expectedSchemaRevision: database.schemaRevision });
        }} />
    }>
    {paneHeader}
    {snap.isRefetchError && !canEditSchema && <div className="flex items-center gap-2 border-b px-3 py-1 text-sm">
      <p role="alert" className="text-destructive">Could not refresh the database settings.</p>
      <Button type="button" variant="ghost" size="sm" disabled={snap.isFetching} onClick={() => void snap.refetch()}>Retry</Button>
    </div>}
    {readOnly ? (
      <div className="grid place-items-start gap-3 p-5 text-sm text-muted-foreground">
        <p>This database is in Files trash.</p>
        <Button type="button" variant="outline" disabled={!canEditSchema}
          onClick={() => operate({ type: 'restore-database', expectedSchemaRevision: database.schemaRevision })}>Restore database</Button>
        {operationError && <p role="alert" className="text-destructive">{operationError}</p>}
      </div>
    ) : (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <DatabaseViewToolbar databaseId={id} selectedViewId={selectedViewId} views={snapshot.views} settings={settings} fields={fields}
        search={search} trash={trashedRecords} mutable={canEditSchema} schemaRevision={database.schemaRevision} loading={recordsLoading}
        onView={selectView} onSettings={updateView} onSearch={(next) => { setSearch(next); setOffset(0); }}
        saveView={(view, isNew, expectedSchemaRevision) => writeView({
          type: isNew ? 'save-view' : 'update-view', id: view.id, name: view.name, config: view.config, expectedSchemaRevision,
        })}
        removeView={async (viewId, expectedSchemaRevision) => {
          await writeView({ type: 'delete-view', id: viewId, expectedSchemaRevision });
          if (selectedViewId === viewId) selectView(null);
        }}
        onTrash={toggleRecordTrash} />
      {operationError && !dialog && !openRecord && <p role="alert" className="border-b px-3 py-2 text-sm text-destructive">{operationError}</p>}
      {!openRecord && <DatabaseWriteNotices fields={fields} edits={edits} />}
      {!trashedRecords && groupField && layout && layout.type !== 'table'
        ? <DatabaseAlternateViews key={`${edits.actorId ?? 'locked'}:${selectedViewId ?? 'all'}:${layout.type}:${layout.fieldId}`}
            layout={layout} groupField={groupField} fields={fields} visibleColumnIds={settings.visibleColumns} timelineMonth={timelineMonth}
            onMonthChange={(next) => {
              if (!databaseTimelineMonth.safeParse(next).success) return;
              setMonthParam(next);
              setOffset(0);
            }}
            records={recordsLoading ? [] : snapshot.records} loading={recordsLoading} pageOffset={offset} edits={edits}
            onOpen={(recordId, number) => setOpenRecord({ id: recordId, number, trash: false })} />
        : recordsLoading
          ? <p role="status" className="flex-1 p-4 text-sm text-muted-foreground">Loading records…</p>
          : <DatabaseRecordsTable key={edits.actorId ?? 'locked'} fields={fields} records={snapshot.records} pageOffset={offset} edits={edits} readOnly={trashedRecords} canEditSchema={canEditSchema} busy={busy} schemaRevision={database.schemaRevision} groupField={tableGroup} visibleColumnIds={settings.visibleColumns}
            onOpen={(recordId, number) => setOpenRecord({ id: recordId, number, trash: trashedRecords })}
            onDuplicate={(source) => {
              const prior = failedRequest.current?.operation;
              const duplicateId = prior?.type === 'duplicate-record' && prior.recordId === source.id ? prior.id : crypto.randomUUID();
              operate({ type: 'duplicate-record', id: duplicateId, recordId: source.id, expectedRecordRevision: source.revision });
            }}
            onDeleteRecord={changeRecordArchive}
            onCreateOption={operate}
            onEditOptions={(field, schemaRevision) => openDialog({ kind: 'select-options', field, schemaRevision })}
            onAddField={(column, label, anchor, expectedSchemaRevision) => {
              const name = nextAvailableDatabaseName(label, fields.map((field) => field.name));
              operate({ type: 'insert-field', id: crypto.randomUUID(), name, column, anchor, expectedSchemaRevision });
            }}
            onChangeField={(field, column, expectedSchemaRevision) => operate({ type: 'change-field', id: field.id, column, expectedSchemaRevision }, () => {
              if (config.filter?.fieldId === field.id && (column.fieldType !== field.type || column.entityType !== (field.entityType ?? null))) {
                updateView(databaseDisplaySettings({ ...config, filter: null }, fields));
              }
            })}
            onMoveField={(field, direction) => operate({ type: 'move-field', id: field.id, direction, expectedSchemaRevision: database.schemaRevision })}
            onConfigureField={(field) => openDialog({ kind: 'formula-field', field, schemaRevision: database.schemaRevision })}
            onRenameField={(field, name, expectedSchemaRevision) => operate({ type: 'rename-field', id: field.id, name, expectedSchemaRevision })}
            onRemoveField={(field) => openDialog({ kind: 'trash-field', field, schemaRevision: database.schemaRevision })}
            onSort={(field, direction) => updateView({ ...settings, sortBy: field.id, sortDirection: direction })} />
      }
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t px-3 py-1.5 text-xs text-muted-foreground">
        {!trashedRecords ? <Button type="button" variant="ghost" size="sm" className="h-8" disabled={busy}
          onClick={() => {
            const previous = failedRequest.current?.operation;
            operate({ type: 'add-record', id: previous?.type === 'add-record' ? previous.id : crypto.randomUUID() });
          }}><Plus className="size-4" /> Add record</Button>
          : <span className="px-2">Restore records from their details.</span>}
        {(offset > 0 || snapshot.hasMore) && <div className="flex items-center gap-1">
          <span>Page {Math.floor(offset / workspaceDatabasePageSize) + 1}</span>
          <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Previous records" disabled={offset === 0 || snap.isPlaceholderData}
            onClick={() => setOffset(Math.max(0, offset - workspaceDatabasePageSize))}><ChevronLeft className="size-4" /></Button>
          <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Next records" disabled={!snapshot.hasMore || snap.isPlaceholderData}
            onClick={() => setOffset(offset + workspaceDatabasePageSize)}><ChevronRight className="size-4" /></Button>
        </div>}
      </div>
      {openRecord && <DatabaseRecordDialog key={`${edits.actorId ?? 'locked'}:${openRecord.id}`} number={openRecord.number} fields={recordSnap.data?.fields ?? fields}
        record={record} edits={edits} loading={recordSnap.isPending} hasError={recordSnap.isError} readOnly={false} busy={busy} error={operationError}
        schemaRevision={database.schemaRevision} onCreateOption={canEditSchema ? operate : undefined}
        onRecordAction={changeRecordArchive} onClose={() => { setOperationError(''); setOpenRecord(null); }} />}
      {dialog?.kind === 'move' && <MoveDatabaseDialog folderId={database.folderId} busy={busy} error={operationError} onClose={closeDialog}
        onMove={(folderId) => operate({ type: 'move-database', folderId, expectedSchemaRevision: dialog.schemaRevision })} />}
      {dialog?.kind === 'trash' && <ConfirmDatabaseActionDialog title="Move database to trash" description="Restore this database from Files trash."
        action="Move to trash" busy={busy} error={operationError} onClose={closeDialog}
        onConfirm={() => operate({ type: 'trash-database', expectedSchemaRevision: dialog.schemaRevision })} />}
      {dialog?.kind === 'formula-field' && <ConfigureFormulaDialog field={dialog.field} fields={fields} busy={busy} error={operationError} onClose={closeDialog}
        onSave={(formula) => operate({ type: 'update-formula-field', id: dialog.field.id, formula, expectedSchemaRevision: dialog.schemaRevision })} />}
      {dialog?.kind === 'select-options' && <DatabaseOptionsDialog field={dialog.field} busy={busy} error={operationError} onClose={closeDialog}
        onSave={(options) => operate({ type: 'edit-select-options', id: dialog.field.id, options, expectedSchemaRevision: dialog.schemaRevision })} />}
      {dialog?.kind === 'trash-field' && <ConfirmDatabaseActionDialog title="Delete column"
        description={`Remove ${dialog.field.name} from this database and its saved views.`}
        action="Delete column" busy={busy} error={operationError} onClose={closeDialog}
        onConfirm={() => operate({ type: 'trash-field', id: dialog.field.id, expectedSchemaRevision: dialog.schemaRevision })} />}

    </div>
    )}
    </EntityPropertiesLayout>
  );
}
