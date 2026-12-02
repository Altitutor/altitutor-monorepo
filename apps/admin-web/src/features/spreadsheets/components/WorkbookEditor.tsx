'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownToLine, Check, ChevronDown, Clipboard, Columns3, Eraser, MoreHorizontal, Plus, Rows3, Upload } from 'lucide-react';
import {
  Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger, Input,
} from '@altitutor/ui';
import { filesWorkspaceKey } from '@/features/files-workspace/constants';
import { useAuthStore } from '@/shared/lib/supabase/auth';
import { usePanePageHeader } from '@/shared/hooks/usePanePageHeader';
import { useSupabasePrivateWorkspaceInvalidation } from '@/shared/hooks/useSupabaseRealtimeInvalidation';
import { changeWorkbook, getWorkbook } from '../api';
import { readDelimitedCells, workbookCsvField } from '../delimited';
import { prepareWorkbookFormulaChange } from '../formulas/prepareWorkbookFormulaChange';
import { useWorkbookCalculation } from '../formulas/useWorkbookCalculation';
import { readWorkbookRecovery, writeWorkbookRecovery, type WorkbookDraft } from '../recovery';
import { exportWorkbookXlsx } from '../xlsx/exportWorkbook';
import { workbookLimits, type WorkbookAxisInsertion, type WorkbookCellChange, type WorkbookChange, type WorkbookChangeResult, type WorkbookFormulaOperation, type WorkbookSheet, type WorkbookStructureChange } from '../types';
import { WorkbookGrid, columnLabel, workbookCellKey, type CellAddress } from './WorkbookGrid';

type DialogMode = 'rename-workbook' | 'rename-sheet' | 'delete-sheet' | 'trash';
type DialogTarget = { mode: DialogMode; sheetId: string; expectedStructureRevision: number };

function downloadWorkbookFile(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = window.document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
const firstCell: CellAddress = { row: 1, column: 1 };
const noValues: Record<string, string> = {};
const cellLabel = (address: CellAddress) => `${columnLabel(address.column)}${address.row}`;

function readCellAddress(value: string, sheet: WorkbookSheet): CellAddress | null {
  const matches = /^([A-Z]{1,3})([1-9]\d{0,3})$/u.exec(value.trim().toUpperCase());
  if (!matches) return null;
  const column = [...matches[1]].reduce((number, letter) => number * 26 + letter.charCodeAt(0) - 64, 0);
  const row = Number(matches[2]);
  return row <= sheet.rowCount && column <= sheet.columnCount ? { row, column } : null;
}

export function WorkbookEditor({ id }: { id: string }) {
  const userId = useAuthStore((state) => state.user?.id ?? null);
  return <WorkbookEditorSession key={userId ?? 'loading'} id={id} userId={userId} />;
}

function WorkbookEditorSession({ id, userId }: { id: string; userId: string | null }) {
  const workbookKey = useMemo(() => ['workspace-workbook', userId, id] as const, [id, userId]);
  const storageKey = userId ? `admin-workbook-recovery-v1:${userId}:${id}` : null;
  const [initialRecovery] = useState(() => readWorkbookRecovery(storageKey));
  const [recoveredRequest, setRecoveredRequest] = useState(initialRecovery.request);
  const localRecovery = useRef(initialRecovery);
  const cache = useQueryClient();
  const snapshot = useQuery({ queryKey: workbookKey, enabled: Boolean(userId), queryFn: ({ signal }) => getWorkbook(id, signal) });
  const workbook = snapshot.data;
  useSupabasePrivateWorkspaceInvalidation(`workspace-workbook:${id}`, workbookKey);
  const [selectedSheetId, setSelectedSheetId] = useState(
    initialRecovery.draft?.sheetId ?? (initialRecovery.request?.type === 'edit-cells' ? initialRecovery.request.sheetId : undefined),
  );
  const sheet = workbook?.sheets.find((candidate) => candidate.id === selectedSheetId) ?? workbook?.sheets[0];
  const calculation = useWorkbookCalculation(workbook?.deletedAt ? undefined : workbook);
  const [selection, setAddress] = useState(initialRecovery.draft?.address ?? firstCell);
  const address = sheet ? {
    row: Math.min(selection.row, sheet.rowCount), column: Math.min(selection.column, sheet.columnCount),
  } : firstCell;
  const [draft, setDraftState] = useState<WorkbookDraft | null>(initialRecovery.draft && { ...initialRecovery.draft, inline: false });
  const [reviewedConflict, setReviewedConflict] = useState<WorkbookChangeResult | null>(null);

  function setDraft(next: WorkbookDraft | null) {
    setDraftState(next);
    localRecovery.current = { ...localRecovery.current, draft: next && next.initial !== next.value ? next : null };
    writeWorkbookRecovery(storageKey, localRecovery.current);
  }
  const [message, setMessage] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogTarget | null>(null);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [name, setName] = useState('');
  const [preparing, setPreparing] = useState(false);
  const requestActive = useRef(false);
  const preparingActive = useRef(false);
  const csvInput = useRef<HTMLInputElement>(null);
  const attempt = useMutation({
    mutationFn: (change: WorkbookChange) => changeWorkbook(id, change),
    onSuccess: async (result, change) => {
      if (result.status === 'saved') {
        localRecovery.current = { draft: null, request: null };
        if (readWorkbookRecovery(storageKey).request?.requestId === change.requestId) {
          writeWorkbookRecovery(storageKey, localRecovery.current);
        }
        setDraftState(null);
        setDialog(null);
        if (change.type === 'add-sheet' && result.sheetId) {
          setSelectedSheetId(result.sheetId);
          setAddress(firstCell);
        } else if (change.type === 'delete-sheet') setAddress(firstCell);
      }
      await cache.invalidateQueries({ queryKey: workbookKey });
      if (result.status === 'saved' && ['rename', 'trash', 'restore'].includes(change.type)) {
        void cache.invalidateQueries({ queryKey: filesWorkspaceKey });
      }
    },
    onSettled: () => { requestActive.current = false; },
  });

  const conflict = attempt.data?.status === 'conflict' ? attempt.data : null;
  const paused = Boolean(conflict || attempt.error || recoveredRequest);
  const pendingChange = attempt.variables ?? recoveredRequest;
  const disabled = Boolean(!workbook || workbook.deletedAt || attempt.isPending || preparing || paused);
  const cells = useMemo(() => new Map(sheet?.cells.map((cell) => [workbookCellKey(cell), cell])), [sheet]);
  const values = useMemo(() => sheet
    ? Object.fromEntries(sheet.cells.flatMap(({ row, column, input }) => {
      if (!input) return [];
      const key = workbookCellKey({ row, column });
      return [[key, calculation.cells[sheet.id]?.[key] ?? input]];
    })) : noValues, [sheet, calculation.cells]);
  const currentInput = cells.get(workbookCellKey(address))?.input ?? '';
  const dirty = Boolean(draft && draft.value !== draft.initial);
  const structuralDisabled = disabled || dirty;
  const hasFormulas = workbook?.sheets.some(({ cells }) => cells.some(({ input }) => input?.startsWith('='))) ?? false;
  const unsaved = dirty || attempt.isPending || paused;
  useEffect(() => {
    if (!unsaved) return;
    const preventLosingChanges = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener('beforeunload', preventLosingChanges);
    return () => window.removeEventListener('beforeunload', preventLosingChanges);
  }, [unsaved]);

  function save(change: WorkbookChange) {
    if (requestActive.current) return;
    requestActive.current = true;
    localRecovery.current = { ...localRecovery.current, request: change };
    writeWorkbookRecovery(storageKey, localRecovery.current);
    setRecoveredRequest(null);
    setMessage(null);
    attempt.mutate(change);
  }

  function startDraft(target: CellAddress, inline: boolean, initial?: string) {
    if (!sheet || disabled) return;
    const current = cells.get(workbookCellKey(target));
    const text = current?.input ?? '';
    setAddress(target);
    setDraft({ sheetId: sheet.id, gridRevision: sheet.gridRevision, address: target, initial: text,
      value: initial ?? text, version: current?.version ?? 0, inline });
    setMessage(null);
  }

  function editCells(changes: WorkbookCellChange[]) {
    if (!sheet || changes.length === 0 || disabled) return;
    save({ type: 'edit-cells', sheetId: sheet.id, expectedGridRevision: sheet.gridRevision,
      changes, requestId: crypto.randomUUID() });
  }

  function applyDraft() {
    if (!draft) return true;
    if (disabled || requestActive.current) return false;
    if (draft.value === draft.initial) { setDraft(null); return true; }
    if (draft.value.includes('\0') || new TextEncoder().encode(draft.value).length > workbookLimits.inputBytes) {
      setMessage(`Keep this cell under ${workbookLimits.inputBytes} bytes.`);
      return false;
    }
    save({ type: 'edit-cells', sheetId: draft.sheetId, expectedGridRevision: draft.gridRevision,
      changes: [{ ...draft.address, input: draft.value || null, expectedVersion: draft.version }], requestId: crypto.randomUUID() });
    return true;
  }

  function discardAttempt() {
    localRecovery.current = { ...localRecovery.current, request: null };
    setDraft(null);
    setRecoveredRequest(null);
    setMessage(null);
    attempt.reset();
  }

  function saveMine() {
    const previous = attempt.variables;
    if (!conflict || !workbook || !sheet || previous?.type !== 'edit-cells' || conflict.reason !== 'cells'
      || previous.sheetId !== sheet.id || previous.expectedGridRevision !== sheet.gridRevision
      || workbook.revision < conflict.revision || reviewedConflict !== conflict) return;
    const seenVersions = new Map(conflict.cells.map((cell) => [workbookCellKey(cell), cell.version]));
    const changes = previous.changes.map((cell) => ({
      ...cell, expectedVersion: seenVersions.get(workbookCellKey(cell)) ?? cell.expectedVersion,
    }));
    save({ ...previous, changes, requestId: crypto.randomUUID() });
  }

  function activateSheet(id: string) {
    setSelectedSheetId(id);
    setAddress(firstCell);
    setDraft(null);
    setMessage(null);
  }

  function structure(change: WorkbookStructureChange) {
    save({ ...change, requestId: crypto.randomUUID() });
  }

  async function saveFormulaStructure(operation: WorkbookFormulaOperation, expectedStructureRevision: number) {
    if (!workbook || structuralDisabled || requestActive.current || preparingActive.current) return;
    preparingActive.current = true;
    setPreparing(true);
    setMessage(null);
    try {
      const formulas = await prepareWorkbookFormulaChange(workbook, operation);
      const change = { ...operation, formulas, expectedWorkbookRevision: workbook.revision,
        expectedStructureRevision } satisfies WorkbookStructureChange;
      if (new TextEncoder().encode(JSON.stringify(change)).length > 2_200_000) {
        throw new Error('This change affects too much formula text to save in one request.');
      }
      structure(change);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not finish this workbook change. Try again.');
    } finally {
      preparingActive.current = false;
      setPreparing(false);
    }
  }

  function insertAxis(axis: WorkbookAxisInsertion['axis'], at: number) {
    if (!workbook || !sheet) return;
    void saveFormulaStructure({ type: 'insert-axis', sheetId: sheet.id, axis, at, count: 1 }, workbook.structureRevision);
  }

  function addSheet() {
    if (!workbook || structuralDisabled || workbook.sheets.length >= workbookLimits.sheets) return;
    const names = new Set(workbook.sheets.map(({ name }) => name.toLowerCase()));
    let number = 1;
    while (names.has(`sheet ${number}`)) number += 1;
    structure({ type: 'add-sheet', name: `Sheet ${number}`, expectedStructureRevision: workbook.structureRevision });
  }

  function openDialog(mode: DialogMode) {
    if (!workbook || !sheet || structuralDisabled) return;
    setName(mode === 'rename-workbook' ? workbook.title : mode === 'rename-sheet' ? sheet.name : '');
    setDialog({ mode, sheetId: sheet.id, expectedStructureRevision: workbook.structureRevision });
  }

  function closeDialog() {
    if (requestActive.current || preparingActive.current) return;
    setDialog(null);
    if (paused && attempt.variables?.type !== 'edit-cells') discardAttempt();
  }

  function handleDialog(event: FormEvent) {
    event.preventDefault();
    if (!dialog || structuralDisabled) return;
    const { mode, sheetId, expectedStructureRevision } = dialog;
    if (mode === 'rename-workbook') structure({ type: 'rename', title: name.trim(), expectedStructureRevision });
    if (mode === 'rename-sheet') void saveFormulaStructure({ type: 'rename-sheet', sheetId, name: name.trim() }, expectedStructureRevision);
    if (mode === 'delete-sheet') structure({ type: 'delete-sheet', sheetId, expectedStructureRevision });
    if (mode === 'trash') structure({ type: 'trash', expectedStructureRevision });
  }

  function pasteCells(text: string, delimiter: ',' | '\t') {
    if (!sheet || structuralDisabled || !text) return;
    try {
      if (new TextEncoder().encode(text).length > workbookLimits.cellsPerChange * workbookLimits.inputBytes) {
        throw new Error('This import is too large. Import smaller sections.');
      }
      const changes = readDelimitedCells(text, delimiter).flatMap((line, rowIndex) => line.map((value, columnIndex) => {
        const row = address.row + rowIndex;
        const column = address.column + columnIndex;
        if (row > sheet.rowCount || column > sheet.columnCount) throw new Error('Add enough rows and columns before importing these cells.');
        const input = delimiter === ',' && value.startsWith('=') ? `'${value}` : value;
        if (input.includes('\0') || new TextEncoder().encode(input).length > workbookLimits.inputBytes) {
          throw new Error(`Cell ${cellLabel({ row, column })} is too long or contains unsupported characters.`);
        }
        const previous = cells.get(workbookCellKey({ row, column }));
        return { row, column, input: input || null, expectedVersion: previous?.version ?? 0 };
      }));
      editCells(changes.filter((cell) => (cells.get(workbookCellKey(cell))?.input ?? null) !== cell.input));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not import these cells.');
    }
  }

  function exportCsv() {
    if (!sheet || !workbook || calculation.status !== 'calculated') return;
    const content = sheet.cells.filter(({ input }) => input !== null);
    const lastRow = Math.max(0, ...content.map(({ row }) => row));
    const lastColumn = Math.max(0, ...content.map(({ column }) => column));
    const csv = Array.from({ length: lastRow }, (_, row) => Array.from({ length: lastColumn }, (_, column) =>
      workbookCsvField(values[workbookCellKey({ row: row + 1, column: column + 1 })] ?? '')).join(',')).join('\r\n');
    downloadWorkbookFile(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `${workbook.title} - ${sheet.name}.csv`);
  }

  async function downloadExcel() {
    if (!workbook || exportingExcel) return;
    setExportingExcel(true);
    try {
      downloadWorkbookFile(await exportWorkbookXlsx(workbook), `${workbook.title}.xlsx`);
      setMessage(null);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not create the Excel copy.');
    } finally {
      setExportingExcel(false);
    }
  }

  const status = attempt.isPending || preparing ? 'Saving…' : paused ? 'Changes not saved'
    : draft && draft.value !== draft.initial ? 'Unsaved edit' : workbook ? 'Saved' : undefined;
  const paneHeader = usePanePageHeader({ title: workbook?.title ?? 'Spreadsheet', folderId: workbook?.folderId, status,
    actions: workbook ? (
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="size-8" aria-label="Workbook actions">
          <MoreHorizontal className="size-4" />
        </Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => {
            void navigator.clipboard.writeText(window.location.href).then(() => setMessage('Link copied.'))
              .catch(() => setMessage('Could not copy the link.'));
          }}><Clipboard className="size-4" /> Copy link</DropdownMenuItem>
          {workbook.deletedAt ? (
            <DropdownMenuItem disabled={attempt.isPending || paused}
              onSelect={() => structure({ type: 'restore', expectedStructureRevision: workbook.structureRevision })}>
              Restore workbook
            </DropdownMenuItem>
          ) : (
            <>
              <DropdownMenuItem disabled={structuralDisabled} onSelect={() => openDialog('rename-workbook')}>
                Rename workbook
              </DropdownMenuItem>
              <DropdownMenuItem disabled={structuralDisabled} onSelect={() => csvInput.current?.click()}><Upload className="size-4" /> Import CSV</DropdownMenuItem>
              <DropdownMenuItem disabled={calculation.status !== 'calculated'} onSelect={exportCsv}>
                <ArrowDownToLine className="size-4" /> Export CSV
              </DropdownMenuItem>
              <DropdownMenuItem disabled={exportingExcel || attempt.isPending} onSelect={() => void downloadExcel()}>
                <ArrowDownToLine className="size-4" /> Download Excel (.xlsx)
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="text-destructive focus:text-destructive" disabled={structuralDisabled} onSelect={() => openDialog('trash')}>
                Move to Trash
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    ) : undefined,
  });
  const dialogTitle = dialog?.mode === 'rename-workbook' ? 'Rename workbook' : dialog?.mode === 'rename-sheet' ? 'Rename sheet'
    : dialog?.mode === 'delete-sheet' ? 'Delete sheet' : 'Move to Trash';
  const nameDialog = dialog?.mode === 'rename-workbook' || dialog?.mode === 'rename-sheet';

  return (
    <section aria-label="Workbook editor" className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-background">
      {paneHeader}
      {!workbook || !sheet ? (
        <div className="flex items-center gap-3 px-6 py-8 text-sm text-muted-foreground">
          <p>{snapshot.error ? snapshot.error.message : 'Loading workbook…'}</p>
          {snapshot.error && <Button variant="outline" size="sm" onClick={() => void snapshot.refetch()}>Try again</Button>}
        </div>
      ) : workbook.deletedAt ? (
        <div className="flex items-center gap-4 border-b px-6 py-4">
          <p className="text-sm text-muted-foreground">This workbook is in Trash.</p>
          <Button variant="outline" size="sm" disabled={attempt.isPending || paused}
            onClick={() => structure({ type: 'restore', expectedStructureRevision: workbook.structureRevision })}>Restore workbook</Button>
        </div>
      ) : (
        <>
          <div role="toolbar" aria-label="Spreadsheet tools" className="flex shrink-0 flex-wrap items-center gap-1 border-b px-3 py-2">
            <Button type="button" variant="ghost" size="sm" disabled={structuralDisabled || sheet.rowCount === workbookLimits.rows}
              onClick={() => void insertAxis('row', address.row)}><Rows3 className="size-4" /> Insert row above</Button>
            <Button type="button" variant="ghost" size="sm" disabled={structuralDisabled || sheet.columnCount === workbookLimits.columns}
              onClick={() => void insertAxis('column', address.column)}><Columns3 className="size-4" /> Insert column left</Button>
            <Button type="button" variant="ghost" size="sm" disabled={structuralDisabled || !currentInput}
              onClick={() => editCells([{ ...address, input: null, expectedVersion: cells.get(workbookCellKey(address))?.version ?? 0 }])}>
              <Eraser className="size-4" /> Clear cell
            </Button>
            <span className="ml-auto text-xs text-muted-foreground">{sheet.rowCount} rows × {sheet.columnCount} columns</span>
          </div>
          <div className="flex shrink-0 items-center gap-2 border-b bg-muted/30 px-3 py-2">
            <form onSubmit={(event) => {
              event.preventDefault();
              const cell = readCellAddress(String(new FormData(event.currentTarget).get('address') ?? ''), sheet);
              if (cell) { setDraft(null); setAddress(cell); setMessage(null); }
              else setMessage('Enter a cell address on this sheet, such as A1.');
            }}>
              <Input key={cellLabel(address)} name="address" aria-label="Cell address" defaultValue={cellLabel(address)}
                disabled={structuralDisabled} maxLength={7} className="h-8 w-20 text-center font-mono text-sm" />
            </form>
            <form className="flex min-w-0 flex-1 items-center gap-2" onSubmit={(event) => { event.preventDefault(); applyDraft(); }}>
              <span aria-hidden="true" className="px-1 font-serif text-sm italic text-muted-foreground">fx</span>
              <Input aria-label="Formula or value" className="h-8 min-w-0 flex-1 font-mono" value={draft?.value ?? currentInput}
                readOnly={disabled}
                onFocus={() => { if (!draft) startDraft(address, false); }}
                onChange={(event) => {
                  if (draft) setDraft({ ...draft, value: event.target.value, inline: false });
                  else startDraft(address, false, event.target.value);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && !paused && !attempt.isPending) {
                    event.preventDefault();
                    setDraft(null);
                    setMessage(null);
                  }
                  if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault();
                }} />
              <Button type="submit" variant="ghost" size="icon" className="size-8" aria-label="Apply cell value"
                disabled={disabled || !draft || draft.value === draft.initial}><Check className="size-4" /></Button>
            </form>
          </div>
          {calculation.status === 'error' && <p role="alert" className="shrink-0 border-b px-3 py-2 text-sm text-muted-foreground">
            Could not calculate this workbook. CSV export needs calculated values.
          </p>}
          <WorkbookGrid key={sheet.id} sheetName={sheet.name} rowCount={sheet.rowCount} columnCount={sheet.columnCount}
            values={values} address={address} disabled={disabled}
            inlineDraft={draft?.inline && draft.sheetId === sheet.id ? draft : null}
            onDraftChange={(value) => { if (draft) setDraft({ ...draft, value }); }}
            onCommit={applyDraft} onCancel={() => {
              if (!paused && !attempt.isPending) { setDraft(null); setMessage(null); }
            }}
            onSelect={(cell) => {
              if (workbookCellKey(cell) !== workbookCellKey(address) && !applyDraft()) return false;
              setAddress(cell);
              return true;
            }}
            onEdit={(cell, initial) => { if (!dirty && !requestActive.current) startDraft(cell, true, initial); }}
            onClear={(cell) => {
              if (dirty || requestActive.current) return;
              const previous = cells.get(workbookCellKey(cell));
              if (previous?.input) editCells([{ ...cell, input: null, expectedVersion: previous.version }]);
            }}
            onPaste={(text) => pasteCells(text, '\t')} onCopy={() => values[workbookCellKey(address)] ?? ''} />
          <div className="flex shrink-0 items-center gap-1 border-t bg-muted/20 px-3 py-2">
            <Button variant="ghost" size="icon" className="size-8" aria-label="Add sheet"
              disabled={structuralDisabled || workbook.sheets.length >= workbookLimits.sheets} onClick={addSheet}><Plus className="size-4" /></Button>
            <nav aria-label="Workbook sheets" className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
              {workbook.sheets.map((tab) => (
                <Button key={tab.id} type="button" size="sm" variant={tab.id === sheet.id ? 'secondary' : 'ghost'}
                  className="shrink-0" aria-pressed={tab.id === sheet.id} disabled={structuralDisabled}
                  onClick={() => activateSheet(tab.id)}>{tab.name}</Button>
              ))}
            </nav>
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button size="sm" variant="ghost" disabled={structuralDisabled}>
                Sheet actions <ChevronDown className="size-4" />
              </Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => openDialog('rename-sheet')}>Rename sheet</DropdownMenuItem>
                <DropdownMenuItem disabled={sheet.rowCount === workbookLimits.rows}
                  onSelect={() => void insertAxis('row', address.row + 1)}>Insert row below</DropdownMenuItem>
                <DropdownMenuItem disabled={sheet.columnCount === workbookLimits.columns}
                  onSelect={() => void insertAxis('column', address.column + 1)}>Insert column right</DropdownMenuItem>
                <DropdownMenuItem disabled={sheet.rowCount === workbookLimits.rows}
                  onSelect={() => void insertAxis('row', sheet.rowCount + 1)}>Append row</DropdownMenuItem>
                <DropdownMenuItem disabled={sheet.columnCount === workbookLimits.columns}
                  onSelect={() => void insertAxis('column', sheet.columnCount + 1)}>Append column</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="text-destructive focus:text-destructive" disabled={hasFormulas || workbook.sheets.length <= 1} onSelect={() => openDialog('delete-sheet')}>
                  Delete sheet
                </DropdownMenuItem>
                {hasFormulas && <DropdownMenuLabel className="max-w-56 whitespace-normal text-xs font-normal text-muted-foreground">
                  Clear workbook formulas before deleting sheets.
                </DropdownMenuLabel>}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </>
      )}
      {conflict?.reason === 'cells' && pendingChange?.type === 'edit-cells' && <section
        aria-label="Review cell conflicts" className="shrink-0 border-t px-3 py-2 text-sm">
        <p className="pb-2" role="alert">Someone saved values in {conflict.cells.length} of these cells. Review the saved and pending values before reapplying.</p>
        <div className="max-h-[min(14rem,30vh)] overflow-auto rounded border" tabIndex={0}>
          <table className="w-full table-fixed text-left text-xs">
            <thead className="sticky top-0 bg-muted"><tr>
              <th scope="col" className="w-16 p-2">Cell</th><th scope="col" className="p-2">Saved value</th><th scope="col" className="p-2">Your edit</th>
            </tr></thead>
            <tbody>{conflict.cells.map((cell) => {
              const edit = pendingChange.changes.find((candidate) => workbookCellKey(candidate) === workbookCellKey(cell));
              return <tr key={workbookCellKey(cell)} className="border-t align-top">
                <th scope="row" className="p-2 font-mono">{cellLabel(cell)}</th>
                <td className="whitespace-pre-wrap break-all p-2">{cell.input ?? '(blank)'}</td>
                <td className="whitespace-pre-wrap break-all p-2">{edit?.input ?? '(clear cell)'}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
        <label className="mt-2 flex items-center gap-2 text-xs">
          <input type="checkbox" checked={reviewedConflict === conflict}
            onChange={(event) => setReviewedConflict(event.target.checked ? conflict : null)} />
          I reviewed the saved values for all conflicting cells.
        </label>
      </section>}
      {(message || paused) && <div className="flex shrink-0 flex-wrap items-center gap-2 border-t p-3 text-sm" role={paused ? 'alert' : 'status'}>
        <p className="mr-auto">{message ?? (recoveredRequest ? 'An unfinished workbook save was recovered. Retry it with its original versions or discard it.'
          : conflict?.reason === 'cells' ? 'Changes not saved.'
          : conflict ? 'This workbook changed before your edit could be applied.' : attempt.error?.message)}</p>
        {paused && pendingChange?.type === 'edit-cells' && (
          <Button type="button" size="sm" variant="ghost" onClick={() => {
            const target = workbook?.sheets.find(({ id }) => id === pendingChange.sheetId)?.name ?? pendingChange.sheetId;
            const field = (value: string) => /["\t\r\n]/u.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value;
            const clipboard = [['Sheet', 'Cell', 'Value'], ...pendingChange.changes.map((cell) => [target, cellLabel(cell), cell.input ?? '(clear cell)'])]
              .map((row) => row.map(field).join('\t')).join('\n');
            void navigator.clipboard.writeText(clipboard).then(() => setMessage('Unsaved edits and cell addresses copied.'))
              .catch(() => setMessage('Could not copy unsaved edits.'));
          }}>Copy unsaved edits</Button>
        )}
        {conflict?.reason === 'cells' && pendingChange?.type === 'edit-cells' && sheet?.gridRevision === pendingChange.expectedGridRevision
          && <Button type="button" size="sm" variant="outline" disabled={!workbook || workbook.revision < conflict.revision || reviewedConflict !== conflict}
            onClick={saveMine}>Save mine</Button>}
        {(attempt.error || recoveredRequest) && pendingChange && <Button type="button" size="sm" variant="outline"
          onClick={() => save(pendingChange)}>Retry</Button>}
        {paused && <Button type="button" size="sm" variant="ghost" onClick={discardAttempt}>Discard edit</Button>}
      </div>}
      <input ref={csvInput} hidden type="file" accept=".csv,text/csv" onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (!file) return;
        if (file.size > workbookLimits.cellsPerChange * workbookLimits.inputBytes) {
          setMessage('This CSV is too large. Import smaller sections.');
          return;
        }
        void file.text().then((text) => pasteCells(text, ',')).catch(() => setMessage('Could not open that CSV.'));
      }} />
      {dialog && <Dialog open onOpenChange={(open) => { if (!open) closeDialog(); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{dialogTitle}</DialogTitle><DialogDescription>
            {dialog?.mode === 'delete-sheet' ? 'This removes this sheet and its saved cells.' : dialog?.mode === 'trash' ? 'You can restore this workbook from Files.'
              : 'Enter the new name.'}
          </DialogDescription></DialogHeader>
          <form onSubmit={handleDialog} className="space-y-4">
            {nameDialog && <Input aria-label={dialog?.mode === 'rename-workbook' ? 'Workbook name' : 'Sheet name'} value={name}
              onChange={(event) => setName(event.target.value)} maxLength={dialog?.mode === 'rename-sheet' ? 31 : 255} />}
            {attempt.error && <p role="alert" className="text-sm text-destructive">{attempt.error.message}</p>}
            {message && <p role="alert" className="text-sm text-destructive">{message}</p>}
            {conflict && <p role="alert" className="text-sm text-destructive">This workbook changed. Close and try again.</p>}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={attempt.isPending || preparing} onClick={closeDialog}>Cancel</Button>
              {attempt.error && attempt.variables && <Button type="button" variant="outline" onClick={() => {
                if (attempt.variables) save(attempt.variables);
              }}>Retry</Button>}
              <Button type="submit" variant={nameDialog ? 'default' : 'destructive'}
                disabled={disabled || (nameDialog && !name.trim())}>{nameDialog ? 'Save name' : dialogTitle}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>}
    </section>
  );
}
