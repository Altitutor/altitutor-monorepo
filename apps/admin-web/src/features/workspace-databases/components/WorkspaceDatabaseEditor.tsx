'use client';

import { useRef, useState } from 'react';
import { format } from 'date-fns';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronLeft, ChevronRight, FolderInput, Link, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { Button, DropdownMenuItem, DropdownMenuSeparator, Popover, PopoverContent, PopoverTrigger, useToast } from '@altitutor/ui';
import { filesWorkspaceKey } from '@/features/files-workspace/constants';
import { WorkspaceItemProperties } from '@/features/files-workspace/components/WorkspaceItemProperties';
import { EntityPropertiesLayout, EntityPropertiesToggle } from '@/shared/components/EntityPropertiesLayout';
import { PageActionsMenu } from '@/shared/components/PageActionsMenu';
import { useDebounce } from '@/shared/hooks/useDebounce';
import { usePanePageHeader } from '@/shared/hooks/usePanePageHeader';
import { useUrlQueryParam } from '@/shared/hooks/useUrlQueryParam';
import { useSupabasePrivateWorkspaceInvalidation } from '@/shared/hooks/useSupabaseRealtimeInvalidation';
import { changeDatabase, getDatabase } from '../api';
import {
  databaseTimelineMonth, workspaceDatabaseChannel, workspaceDatabaseKey, workspaceDatabasePageSize,
  type DatabaseOperation, type DatabaseViewConfig, type WorkspaceDatabaseField, type WorkspaceDatabaseRecord, type WorkspaceDatabaseView,
} from '../contract';
import { useDatabaseCellWrites } from '../hooks/useDatabaseCellWrites';
import { databaseViewConfigsMatch, databaseViewUpdate, editDatabaseViewDraft, type DatabaseViewDraft } from '../view-draft';
import {
  AddDatabaseColumnDialog, ConfigureDatabaseViewDialog, ConfigureFormulaDialog, ConfirmDatabaseActionDialog, DatabaseRecordDialog, MoveDatabaseDialog, NameDatabaseItemDialog,
} from './DatabaseDialogs';
import { DatabaseAlternateViews } from './DatabaseAlternateViews';
import { DatabaseRecordsTable } from './DatabaseRecordsTable';
import { DatabaseViewToolbar, emptyDatabaseView } from './DatabaseViewToolbar';
import { DatabaseWriteNotices } from './DatabaseWriteNotices';

type EditorDialog =
  | { kind: 'rename' | 'move' | 'trash'; schemaRevision: number }
  | { kind: 'add-field' | 'add-view'; schemaRevision: number; targetId: string }
  | { kind: 'configure-view'; schemaRevision: number }
  | { kind: 'rename-field' | 'trash-field' | 'formula-field'; schemaRevision: number; field: WorkspaceDatabaseField }
  | { kind: 'rename-view' | 'delete-view'; schemaRevision: number; view: WorkspaceDatabaseView };

type RecordIdentity = { id: string; number?: number; trash: boolean };
type OperationRequest = { operation: DatabaseOperation; requestId: string };

export function WorkspaceDatabaseEditor({ id }: { id: string }) {
  const [viewParam, setViewParam] = useUrlQueryParam('view');
  const [monthParam, setMonthParam] = useUrlQueryParam('month');
  const currentMonth = format(new Date(), 'yyyy-MM');
  const timelineMonth = databaseTimelineMonth.safeParse(monthParam).data ?? currentMonth;
  const selectedViewId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(viewParam) ? viewParam : null;
  const [localView, setLocalView] = useState<DatabaseViewDraft>();
  const viewDraft = localView?.viewId === selectedViewId ? localView : undefined;
  const override = viewDraft?.config;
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
  const month = selectedViewId && !trashedRecords ? timelineMonth : undefined;

  const snap = useQuery({
    queryKey: [...queryKey, 'page', { offset, selectedViewId, trashedRecords, searchTerm, override, month }],
    queryFn: ({ signal }) => getDatabase(id, {
      offset, viewId: selectedViewId, trash: trashedRecords, search: searchTerm, config: override, month, signal,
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
  const fields = snapshot?.fields ?? [];
  const recordsLoading = snap.isPlaceholderData || search.trim() !== searchTerm;
  const selectedView = snapshot?.views.find(({ id: viewId }) => viewId === selectedViewId) ?? null;
  const viewConfig = selectedView?.config ?? emptyDatabaseView;
  const unsanitizedConfig = override ?? viewConfig;
  const layout = unsanitizedConfig.layout;
  const groupField = layout && layout.type !== 'table'
    ? fields.find((field) => field.id === layout.fieldId && field.type === (layout.type === 'board' ? 'select' : 'date'))
    : undefined;
  const config: DatabaseViewConfig = {
    layout: layout?.type === 'table' || groupField ? layout : undefined,
    sort: fields.some(({ id: fieldId }) => fieldId === unsanitizedConfig.sort?.fieldId) ? unsanitizedConfig.sort : null,
    filter: fields.some(({ id: fieldId }) => fieldId === unsanitizedConfig.filter?.fieldId) ? unsanitizedConfig.filter : null,
  };
  const viewIsDirty = !databaseViewConfigsMatch(config, viewConfig);
  const savedViewChanged = !!selectedViewId && !!viewDraft && (!selectedView || viewDraft.baseSchemaRevision !== database?.schemaRevision);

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
    setViewParam(next ?? '');
    setLocalView(undefined);
    setOffset(0);
  }

  function updateView(next: DatabaseViewConfig, baseSchemaRevision = database?.schemaRevision) {
    if (baseSchemaRevision === undefined) return;
    setLocalView((previous) => editDatabaseViewDraft(previous, selectedViewId, baseSchemaRevision, next));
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

  function changeRecordArchive(record: WorkspaceDatabaseRecord) {
    operate({ type: record.deletedAt ? 'restore-record' : 'trash-record', id: record.id, expectedRecordRevision: record.revision }, () => setOpenRecord(null));
  }

  const paneHeader = usePanePageHeader({
    title: database?.name,
    folderId: database?.folderId,
    status: database && !readOnly && (hasDrafts && !busy && !cellSaving ? (
      <Popover open={draftsOpen} onOpenChange={setDraftsOpen}>
        <PopoverTrigger asChild>
          <Button type="button" size="sm" variant="ghost" className="h-7 whitespace-nowrap px-2 text-xs text-muted-foreground">Unsaved changes</Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-80 p-0">
          <DatabaseWriteNotices fields={fields} edits={edits} drafts
            onOpenRecord={(recordId) => { setDraftsOpen(false); setOpenRecord({ id: recordId, trash: false }); }} />
        </PopoverContent>
      </Popover>
    ) : (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs text-muted-foreground" role="status">
        {busy || cellSaving ? 'Saving…' : unsaved ? 'Unsaved changes' : <><Check className="size-3.5" /> Saved</>}
      </span>
    )),
    actions: database && (
      <>
        <PageActionsMenu label="Database actions" disabled={busy}>
          {readOnly ? (
            <DropdownMenuItem disabled={!canEditSchema} onSelect={() => operate({ type: 'restore-database', expectedSchemaRevision: database.schemaRevision })}>
              <RotateCcw className="size-4" /> Restore database
            </DropdownMenuItem>
          ) : (
            <>
              <DropdownMenuItem disabled={!canEditSchema} onSelect={() => openDialog({ kind: 'rename', schemaRevision: database.schemaRevision })}><Pencil className="size-4" /> Rename</DropdownMenuItem>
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
    <EntityPropertiesLayout id={`database-${id}-properties`} collapsedByDefault sidebar={
      <WorkspaceItemProperties name={database.name} type="Database" folderId={database.folderId} fields={[
        { label: 'Columns', value: fields.length },
        { label: 'Saved views', value: snapshot.views.length },
        { label: 'Status', value: readOnly ? 'In Trash' : 'Active' },
      ]} />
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
      <DatabaseViewToolbar views={snapshot.views} selectedView={selectedView} config={config} fields={fields}
        search={search} trash={trashedRecords} mutable={canEditSchema} dirty={viewIsDirty}
        schemaRevision={database.schemaRevision} savedViewChanged={savedViewChanged}
        onView={selectView} onConfig={updateView} onSearch={(next) => { setSearch(next); setOffset(0); }}
        onNewView={() => openDialog({ kind: 'add-view', schemaRevision: database.schemaRevision, targetId: crypto.randomUUID() })}
        onSaveView={() => {
          if (!canEditSchema || !selectedView) return;
          const operation = databaseViewUpdate(viewDraft, selectedView.id, database.schemaRevision, config);
          if (operation) operate(operation, () => setLocalView(undefined));
        }}
        onReloadView={() => { setLocalView(undefined); setOperationError(''); setOffset(0); }}
        onConfigureView={() => openDialog({ kind: 'configure-view', schemaRevision: database.schemaRevision })}
        onRenameView={() => { if (selectedView) openDialog({ kind: 'rename-view', view: selectedView, schemaRevision: database.schemaRevision }); }}
        onRemoveView={() => { if (selectedView) openDialog({ kind: 'delete-view', view: selectedView, schemaRevision: database.schemaRevision }); }}
        onTrash={toggleRecordTrash} />
      {operationError && !dialog && !openRecord && <p role="alert" className="border-b px-3 py-2 text-sm text-destructive">{operationError}</p>}
      {!openRecord && <DatabaseWriteNotices fields={fields} edits={edits} />}
      {!trashedRecords && groupField && layout && layout.type !== 'table'
        ? <DatabaseAlternateViews key={`${edits.actorId ?? 'locked'}:${selectedViewId ?? 'all'}:${layout.type}:${layout.fieldId}`}
            layout={layout} groupField={groupField} fields={fields} timelineMonth={timelineMonth}
            onMonthChange={(next) => {
              if (!databaseTimelineMonth.safeParse(next).success) return;
              setMonthParam(next);
              setOffset(0);
            }}
            records={recordsLoading ? [] : snapshot.records} loading={recordsLoading} pageOffset={offset} edits={edits}
            onOpen={(recordId, number) => setOpenRecord({ id: recordId, number, trash: false })} />
        : recordsLoading
          ? <p role="status" className="flex-1 p-4 text-sm text-muted-foreground">Loading records…</p>
          : <DatabaseRecordsTable key={edits.actorId ?? 'locked'} fields={fields} records={snapshot.records} pageOffset={offset} edits={edits} readOnly={trashedRecords} canEditSchema={canEditSchema}
            onOpen={(recordId, number) => setOpenRecord({ id: recordId, number, trash: trashedRecords })}
            onAddField={() => openDialog({ kind: 'add-field', schemaRevision: database.schemaRevision, targetId: crypto.randomUUID() })}
            onConfigureField={(field) => openDialog({ kind: 'formula-field', field, schemaRevision: database.schemaRevision })}
            onRenameField={(field) => openDialog({ kind: 'rename-field', field, schemaRevision: database.schemaRevision })}
            onRemoveField={(field) => openDialog({ kind: 'trash-field', field, schemaRevision: database.schemaRevision })}
            onSort={(field, direction) => updateView({ ...config, sort: { fieldId: field.id, direction } })} />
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
        onRecordAction={changeRecordArchive} onClose={() => { setOperationError(''); setOpenRecord(null); }} />}
      {dialog?.kind === 'rename' && <NameDatabaseItemDialog title="Rename database" description="Change the name shown in Files."
        label="Database name" initialName={database.name} busy={busy} error={operationError} onClose={closeDialog}
        onSave={(name) => operate({ type: 'rename-database', name, expectedSchemaRevision: dialog.schemaRevision })} />}
      {dialog?.kind === 'move' && <MoveDatabaseDialog folderId={database.folderId} busy={busy} error={operationError} onClose={closeDialog}
        onMove={(folderId) => operate({ type: 'move-database', folderId, expectedSchemaRevision: dialog.schemaRevision })} />}
      {dialog?.kind === 'trash' && <ConfirmDatabaseActionDialog title="Move database to trash" description="Restore this database from Files trash."
        action="Move to trash" busy={busy} error={operationError} onClose={closeDialog}
        onConfirm={() => operate({ type: 'trash-database', expectedSchemaRevision: dialog.schemaRevision })} />}
      {dialog?.kind === 'add-field' && <AddDatabaseColumnDialog fields={fields} busy={busy} error={operationError} onClose={closeDialog}
        onAdd={(name, column) => {
          const shared = { id: dialog.targetId, name, expectedSchemaRevision: dialog.schemaRevision };
          operate(column.type === 'formula'
            ? { ...shared, type: 'add-formula-field', formula: column.formula }
            : { ...shared, type: 'add-field', fieldType: column.type, options: column.options });
        }} />}
      {dialog?.kind === 'formula-field' && <ConfigureFormulaDialog field={dialog.field} fields={fields} busy={busy} error={operationError} onClose={closeDialog}
        onSave={(formula) => operate({ type: 'update-formula-field', id: dialog.field.id, formula, expectedSchemaRevision: dialog.schemaRevision })} />}
      {dialog?.kind === 'rename-field' && <NameDatabaseItemDialog title="Rename column" description="Change the column label."
        label="Column name" initialName={dialog.field.name} busy={busy} error={operationError} onClose={closeDialog}
        onSave={(name) => operate({ type: 'rename-field', id: dialog.field.id, name, expectedSchemaRevision: dialog.schemaRevision })} />}
      {dialog?.kind === 'trash-field' && <ConfirmDatabaseActionDialog title="Remove column"
        description={`Remove ${dialog.field.name} from this database and its saved views.`}
        action="Remove column" busy={busy} error={operationError} onClose={closeDialog}
        onConfirm={() => operate({ type: 'trash-field', id: dialog.field.id, expectedSchemaRevision: dialog.schemaRevision })} />}
      {dialog?.kind === 'add-view' && <ConfigureDatabaseViewDialog creating fields={fields} busy={busy} error={operationError}
        onClose={closeDialog}
        onSubmit={(nextLayout, name) => {
          const viewId = dialog.targetId;
          operate({ type: 'save-view', id: viewId, name, config: { ...config, layout: nextLayout }, expectedSchemaRevision: dialog.schemaRevision }, () => selectView(viewId));
        }} />}
      {dialog?.kind === 'configure-view' && <ConfigureDatabaseViewDialog creating={false} initialLayout={config.layout} fields={fields}
        busy={busy} error={operationError} onClose={closeDialog}
        onSubmit={(nextLayout) => { updateView({ ...config, layout: nextLayout }, dialog.schemaRevision); closeDialog(); }} />}
      {dialog?.kind === 'rename-view' && <NameDatabaseItemDialog title="Rename view" description="Change the saved view's label."
        label="View name" initialName={dialog.view.name} busy={busy} error={operationError} onClose={closeDialog}
        onSave={(name) => operate({ type: 'rename-view', id: dialog.view.id, name, expectedSchemaRevision: dialog.schemaRevision })} />}
      {dialog?.kind === 'delete-view' && <ConfirmDatabaseActionDialog title="Remove view"
        description={`Remove the saved ${dialog.view.name} view. Its records will stay in the database.`}
        action="Remove view" busy={busy} error={operationError} onClose={closeDialog}
        onConfirm={() => operate({ type: 'delete-view', id: dialog.view.id, expectedSchemaRevision: dialog.schemaRevision }, () => selectView(null))} />}
    </div>
    )}
    </EntityPropertiesLayout>
  );
}
