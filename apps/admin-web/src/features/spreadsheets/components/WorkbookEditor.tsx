'use client';

import { useEffect, useEffectEvent, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { replaceEqualDeep, skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown, ArrowDownToLine, ArrowLeft, ArrowRight, ArrowUp, Check, CircleCheck, Clipboard, CloudOff, Copy, Eraser,
  Link2, Loader2, MoreHorizontal, Pencil, Plus, RotateCcw, Scissors, Trash2, Upload,
} from 'lucide-react';
import {
  Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
  DropdownMenuItem, DropdownMenuSeparator, Input, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger,
} from '@altitutor/ui';
import { filesWorkspaceKey, workspaceWorkbookHref } from '@/features/files-workspace/constants';
import { WorkspaceItemProperties } from '@/features/files-workspace/components/WorkspaceItemProperties';
import { EntityPropertiesLayout, EntityPropertiesToggle } from '@/shared/components/EntityPropertiesLayout';
import { PageActionsMenu } from '@/shared/components/PageActionsMenu';
import { useAuthStore } from '@/shared/lib/supabase/auth';
import { usePanePageHeader } from '@/shared/hooks/usePanePageHeader';
import { useSupabasePrivateWorkspaceInvalidation } from '@/shared/hooks/useSupabaseRealtimeInvalidation';
import { changeWorkbook, getWorkbook } from '../api';
import { emptyCellFormat, formatsEqual, patchCellFormat, type WorkbookCellFormat } from '../cell-format';
import { lastQueuedCellEdit, queuedCellChange, showWorkbookCellChanges, type WorkbookCellReceipt } from '../cell-saves';
import { readDelimitedCells, workbookCsvField, workbookTsvField } from '../delimited';
import { prepareWorkbookFill, prepareWorkbookFormulaChange } from '../formulas/prepareWorkbookFormulaChange';
import { useWorkbookCalculation } from '../formulas/useWorkbookCalculation';
import { useWorkbookFormulaSuggestions } from '../formulas/useWorkbookFormulaSuggestions';
import { readWorkbookRecovery, writeWorkbookRecovery, type WorkbookDraft, type WorkbookQueuedEdit, type WorkbookRecovery } from '../recovery';
import { exportWorkbookXlsx } from '../xlsx/exportWorkbook';
import { workbookLimits, type WorkbookAxisChange, type WorkbookCellChange, type WorkbookChange, type WorkbookChangeResult, type WorkbookFormulaOperation, type WorkbookSheet, type WorkbookSnapshot, type WorkbookStructureChange } from '../types';
import {
  cellCommitOffset, cellLabel, formatFormulaReference, formulaReferenceShortcuts, formulaReferenceSpan, rangeBounds, singleCell, workbookCellKey,
  type CellAddress, type CellRange, type FormulaSpan, type WorkbookMenuTarget,
} from '../selection';
import { WorkbookGrid } from './WorkbookGrid';
import { WorkbookContextMenu, WorkbookIconButton, WorkbookNameField } from './WorkbookControls';
import { WorkbookToolbar } from './WorkbookToolbar';

type DialogMode = 'rename-sheet' | 'delete-sheet' | 'trash';
type DialogTarget = { sheetId: string; expectedStructureRevision: number } & (
  | { mode: DialogMode }
  | ({ mode: 'delete-axis' } & Pick<WorkbookAxisChange, 'axis' | 'at' | 'count'>)
);
type WorkbookMenu = { point: { x: number; y: number } } & (
  | { target: WorkbookMenuTarget; range: CellRange }
  | { target: 'sheet'; sheet: WorkbookSheet }
);
type SaveAttempt = { change: WorkbookChange } & (
  | { status: 'pending'; queued: boolean }
  | { status: 'error'; error: Error }
  | { status: 'conflict'; conflict: Extract<WorkbookChangeResult, { status: 'conflict' }> }
);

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
const noCellReceipts: WorkbookCellReceipt[] = [];


function readCellAddress(value: string, sheet: WorkbookSheet): CellAddress | null {
  const matches = /^([A-Z]{1,3})([1-9]\d{0,3})$/u.exec(value.trim().toUpperCase());
  if (!matches) return null;
  const column = [...matches[1]].reduce((number, letter) => number * 26 + letter.charCodeAt(0) - 64, 0);
  const row = Number(matches[2]);
  return row <= sheet.rowCount && column <= sheet.columnCount ? { row, column } : null;
}

export function WorkbookEditor({ id }: { id: string }) {
  const userId = useAuthStore((state) => state.user?.id ?? null);
  return <WorkbookEditorSession key={`${userId ?? 'loading'}:${id}`} id={id} userId={userId} />;
}

function WorkbookEditorSession({ id, userId }: { id: string; userId: string | null }) {
  const workbookKey = useMemo(() => ['workspace-workbook', userId, id] as const, [id, userId]);
  const receiptKey = ['workspace-workbook-cell-receipts', userId, id] as const;
  const storageKey = userId ? `admin-workbook-recovery-v1:${userId}:${id}` : null;
  const [initialRecovery] = useState(() => readWorkbookRecovery(storageKey));
  const [recoveredRequest, setRecoveredRequest] = useState(
    initialRecovery.paused || initialRecovery.edits[0]?.requestId !== initialRecovery.request?.requestId
      ? initialRecovery.request : null,
  );
  const [queuedEdits, setQueuedEdits] = useState(initialRecovery.edits);
  const localRecovery = useRef(initialRecovery);
  const cache = useQueryClient();
  const snapshot = useQuery({
    queryKey: workbookKey, enabled: Boolean(userId), queryFn: ({ signal }) => getWorkbook(id, signal),
    structuralSharing: (previous, incoming) => {
      const current = previous as WorkbookSnapshot | undefined;
      const next = incoming as WorkbookSnapshot;
      return current && current.revision > next.revision ? current : replaceEqualDeep(current, next);
    },
  });
  // A PATCH receipt can update displayed cells but cannot advance the revision
  // used for full-workbook formula rewrites.
  const { data: cellReceipts = noCellReceipts } = useQuery<WorkbookCellReceipt[]>({
    queryKey: receiptKey, queryFn: skipToken,
  });
  useSupabasePrivateWorkspaceInvalidation(`workspace-workbook:${id}`, workbookKey);
  const [selectedSheetId, setSelectedSheetId] = useState(
    initialRecovery.draft?.sheetId ?? (initialRecovery.request?.type === 'edit-cells' ? initialRecovery.request.sheetId : undefined),
  );
  const [selectedRange, setSelection] = useState(() => singleCell(initialRecovery.draft?.address ?? firstCell));
  const sheetSelections = useRef(new Map<string, CellRange>());
  const gridElement = useRef<HTMLDivElement>(null);
  const inlineEditor = useRef<HTMLInputElement>(null);
  const formulaEditor = useRef<HTMLInputElement>(null);
  const formulaReferenceHintId = useId();
  const sheetTabs = useRef<HTMLElement>(null);
  const replacedReference = useRef<(FormulaSpan & { text: string; prefix: string; suffix: string }) | null>(null);
  const [pickedRange, setPickedRange] = useState<{ sheetId: string; range: CellRange } | null>(null);
  const [draft, setDraftState] = useState<WorkbookDraft | null>(initialRecovery.draft && { ...initialRecovery.draft, inline: false });
  const activeDraft = useRef(draft);
  const [reviewedConflict, setReviewedConflict] = useState<WorkbookChangeResult | null>(null);

  function persistRecovery(next: WorkbookRecovery) {
    localRecovery.current = next;
    writeWorkbookRecovery(storageKey, next);
  }

  function setDraft(next: WorkbookDraft | null, edits = localRecovery.current.edits) {
    if (!next) {
      replacedReference.current = null;
      setPickedRange(null);
    }
    activeDraft.current = next;
    setDraftState(next);
    persistRecovery({ ...localRecovery.current, edits, draft: next && next.initial !== next.value ? next : null });
  }
  const [message, setMessage] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogTarget | null>(null);
  const [menu, setMenu] = useState<WorkbookMenu | null>(null);
  const [findSheetId, setFindSheetId] = useState<string>();
  const menuOrigin = useRef<HTMLElement | null>(null);
  const copiedValue = useRef<{ raw: string; displayed: string | null } | null>(null);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [name, setName] = useState('');
  const [preparing, setPreparing] = useState(false);
  const [saveAttempt, setSaveAttempt] = useState<SaveAttempt | null>(null);
  const requestActive = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const preparingActive = useRef(false);
  const csvInput = useRef<HTMLInputElement>(null);

  function finishQueuedEdit(requestId: string, savedVersion?: number) {
    // Only advance expectations derived from this exact local write. A peer's
    // snapshot may be newer, but must never silently rebase a queued edit.
    function resolveVersion<Edit extends WorkbookDraft | WorkbookQueuedEdit>(edit: Edit): Edit {
      return edit.afterRequestId === requestId
        ? { ...edit, afterRequestId: undefined, version: savedVersion ?? edit.version }
        : edit;
    }
    const previous = localRecovery.current;
    const edits = previous.edits.filter((edit) => edit.requestId !== requestId).map(resolveVersion);
    const nextDraft = activeDraft.current && resolveVersion(activeDraft.current);
    activeDraft.current = nextDraft;
    setDraftState(nextDraft);
    persistRecovery({ edits, request: null, paused: false,
      draft: nextDraft && nextDraft.initial !== nextDraft.value ? nextDraft : null });
    setQueuedEdits(edits);
  }

  const { mutate } = useMutation({
    mutationFn: (change: WorkbookChange) => changeWorkbook(id, change),
    onSuccess: async (result, change) => {
      const queued = localRecovery.current.edits[0]?.requestId === change.requestId;
      if (queued && !mounted.current) return;
      if (result.status === 'saved') {
        if (change.type === 'edit-cells') {
          const snapshotRevision = cache.getQueryData<WorkbookSnapshot>(workbookKey)?.revision ?? 0;
          cache.setQueryData<WorkbookCellReceipt[]>(receiptKey, (previous = noCellReceipts) => {
            const outstanding = previous.filter((receipt) => receipt.result.revision > snapshotRevision
              && receipt.result.revision !== result.revision);
            if (result.revision > snapshotRevision) outstanding.push({ change, result });
            return outstanding.sort((left, right) => left.result.revision - right.result.revision);
          });
        }
        if (queued) {
          finishQueuedEdit(change.requestId, result.revision);
          if (!localRecovery.current.edits.length) void cache.invalidateQueries({ queryKey: workbookKey });
          return;
        }
        localRecovery.current = { ...localRecovery.current, draft: null, request: null, paused: false };
        if (readWorkbookRecovery(storageKey).request?.requestId === change.requestId) {
          writeWorkbookRecovery(storageKey, localRecovery.current);
        }
        activeDraft.current = null;
        setDraftState(null);
        replacedReference.current = null;
        setPickedRange(null);
        setDialog(null);
        if (change.type === 'add-sheet' && result.sheetId) {
          setSelectedSheetId(result.sheetId);
          setSelection(singleCell(firstCell));
        } else if (change.type === 'delete-sheet' && change.sheetId === sheet?.id) setSelection(singleCell(firstCell));
      } else if (mounted.current) persistRecovery({ ...localRecovery.current, paused: true });
      await cache.invalidateQueries({ queryKey: workbookKey });
      if (result.status === 'saved' && ['rename', 'trash', 'restore'].includes(change.type)) {
        void cache.invalidateQueries({ queryKey: filesWorkspaceKey });
      }
    },
    onError: () => { if (mounted.current) persistRecovery({ ...localRecovery.current, paused: true }); },
    onSettled: (result, error, change) => {
      requestActive.current = false;
      // The callbacks run even if a route transition detached the mutation
      // observer. Drive queue progress from the outcome of the request.
      if (result?.status === 'conflict') setSaveAttempt({ status: 'conflict', change, conflict: result });
      else if (error) setSaveAttempt({ status: 'error', change, error });
      else setSaveAttempt(null);
    },
  });

  const conflict = saveAttempt?.status === 'conflict' ? saveAttempt.conflict : null;
  const saveError = saveAttempt?.status === 'error' ? saveAttempt.error : null;
  const savePending = saveAttempt?.status === 'pending';
  const paused = Boolean(conflict || saveError || recoveredRequest);
  const pendingChange = saveAttempt?.change ?? recoveredRequest;
  const fullWorkbook = snapshot.data;
  const workbook = useMemo(() => fullWorkbook && showWorkbookCellChanges(fullWorkbook, cellReceipts, paused ? [] : queuedEdits),
    [fullWorkbook, cellReceipts, paused, queuedEdits]);
  const waitingForSnapshot = Boolean(fullWorkbook && cellReceipts.some(({ result }) => result.revision > fullWorkbook.revision));
  const sheet = workbook?.sheets.find((candidate) => candidate.id === selectedSheetId) ?? workbook?.sheets[0];
  const calculation = useWorkbookCalculation(workbook?.deletedAt ? undefined : workbook);
  const clamp = (cell: CellAddress) => sheet ? {
    row: Math.min(cell.row, sheet.rowCount), column: Math.min(cell.column, sheet.columnCount),
  } : firstCell;
  const selection = { anchor: clamp(selectedRange.anchor), extent: clamp(selectedRange.extent) };
  const address = selection.anchor;
  const saving = savePending || queuedEdits.length > 0;
  const disabled = Boolean(!workbook || workbook.deletedAt || preparing || paused || (savePending && !saveAttempt.queued));
  const cells = useMemo(() => new Map(sheet?.cells.map((cell) => [workbookCellKey(cell), cell])), [sheet]);
  const values = useMemo(() => sheet
    ? Object.fromEntries(sheet.cells.flatMap(({ row, column, input }) => {
      if (!input) return [];
      const key = workbookCellKey({ row, column });
      return [[key, calculation.cells[sheet.id]?.[key] ?? input]];
    })) : noValues, [sheet, calculation.cells]);
  const currentCell = cells.get(workbookCellKey(address));
  const currentInput = currentCell?.input ?? '';
  const draftIsText = draft && workbook?.sheets.find(({ id }) => id === draft.sheetId)?.cells
    .find((cell) => workbookCellKey(cell) === workbookCellKey(draft.address))?.format?.kind === 'text';
  const dirty = Boolean(draft && draft.value !== draft.initial);
  const structuralDisabled = disabled || saving || dirty || waitingForSnapshot;
  const unsaved = dirty || saving || paused;
  useEffect(() => {
    if (!unsaved) return;
    const preventLosingChanges = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener('beforeunload', preventLosingChanges);
    return () => window.removeEventListener('beforeunload', preventLosingChanges);
  }, [unsaved]);

  function save(change: WorkbookChange) {
    if (requestActive.current) return;
    requestActive.current = true;
    setSaveAttempt({ status: 'pending', change, queued: localRecovery.current.edits[0]?.requestId === change.requestId });
    persistRecovery({ ...localRecovery.current, request: change, paused: false });
    setRecoveredRequest(null);
    setMessage(null);
    mutate(change);
  }

  const sendNextEdit = useEffectEvent(() => {
    const { edits: [next], request } = localRecovery.current;
    if (next) save(request?.requestId === next.requestId ? request : queuedCellChange(next));
  });
  useEffect(() => {
    if (snapshot.data && queuedEdits.length && !savePending && !paused) sendNextEdit();
  }, [snapshot.data, queuedEdits, savePending, paused]);

  function startDraft(target: CellAddress, inline: boolean, initial?: string) {
    if (!sheet || disabled) return;
    const current = cells.get(workbookCellKey(target));
    const precedingEdit = lastQueuedCellEdit(queuedEdits, sheet, target);
    const text = current?.input ?? '';
    setSelection(singleCell(target));
    setDraft({ sheetId: sheet.id, gridRevision: sheet.gridRevision, address: target, initial: text,
      value: initial ?? text, version: precedingEdit?.version ?? current?.version ?? 0,
      afterRequestId: precedingEdit?.requestId, inline });
    setMessage(null);
  }

  function editCells(changes: WorkbookCellChange[]) {
    if (!sheet || changes.length === 0 || disabled) return;
    const change = { type: 'edit-cells', sheetId: sheet.id, expectedGridRevision: sheet.gridRevision,
      changes, requestId: crypto.randomUUID() } satisfies WorkbookChange;
    if (changes.length > workbookLimits.cellsPerChange || new TextEncoder().encode(JSON.stringify(change)).length > 550_000) {
      setMessage('This change is too large. Edit a smaller range.');
      return;
    }
    save(change);
  }

  function changeFormat(patch: WorkbookCellFormat) {
    if (structuralDisabled || requestActive.current) return;
    const { firstRow, lastRow, firstColumn, lastColumn } = rangeBounds(selection);
    if ((lastRow - firstRow + 1) * (lastColumn - firstColumn + 1) > workbookLimits.cellsPerChange) {
      setMessage('Format up to 5,000 cells at a time.');
      return;
    }
    const changes: WorkbookCellChange[] = [];
    for (let row = firstRow; row <= lastRow; row++) {
      for (let column = firstColumn; column <= lastColumn; column++) {
        const cell = cells.get(workbookCellKey({ row, column }));
        const format = patchCellFormat(cell?.format ?? emptyCellFormat, patch);
        if (!formatsEqual(cell?.format, format)) {
          changes.push({ row, column, input: cell?.input ?? null, format, expectedVersion: cell?.version ?? 0 });
        }
      }
    }
    editCells(changes);
  }

  function applyDraft(offset?: CellAddress) {
    const draft = activeDraft.current;
    if (!draft) return true;
    if (disabled) return false;
    if (draft.value.includes('\0') || new TextEncoder().encode(draft.value).length > workbookLimits.inputBytes) {
      setMessage(`Keep this cell under ${workbookLimits.inputBytes} bytes.`);
      return false;
    }
    if (draft.value === draft.initial) setDraft(null);
    else {
      const { sheetId, gridRevision, address, value, version, afterRequestId } = draft;
      const edits = [...localRecovery.current.edits,
        { requestId: crypto.randomUUID(), sheetId, gridRevision, address, value, version, afterRequestId }];
      setDraft(null, edits);
      setQueuedEdits(edits);
    }
    if (offset) {
      const origin = workbook?.sheets.find((candidate) => candidate.id === draft.sheetId);
      if (origin) {
        setSelectedSheetId(origin.id);
        setSelection(singleCell({
          row: Math.max(1, Math.min(draft.address.row + offset.row, origin.rowCount)),
          column: Math.max(1, Math.min(draft.address.column + offset.column, origin.columnCount)),
        }));
      }
    }
    return true;
  }

  function cancelDraft() {
    if (disabled) return;
    if (draft && draft.sheetId !== sheet?.id) {
      setSelectedSheetId(draft.sheetId);
      setSelection(singleCell(draft.address));
    }
    setDraft(null);
    setMessage(null);
  }

  function updateDraft(value: string) {
    if (!draft) return;
    replacedReference.current = null;
    setPickedRange(null);
    setDraft({ ...draft, value });
  }

  const suggestions = useWorkbookFormulaSuggestions(calculation.requestCompletion, updateDraft);

  function getFormulaSpan() {
    if (!draft || draftIsText || disabled || !draft.value.startsWith('=')) return null;
    const input = draft.inline ? inlineEditor.current : formulaEditor.current;
    if (!input) return null;
    const start = input.selectionStart ?? draft.value.length;
    const end = input.selectionEnd ?? start;
    const replacement = replacedReference.current;
    if (replacement?.text === draft.value && start === end && start === replacement.end) return replacement;
    return formulaReferenceSpan(draft.value, start, end);
  }

  function focusFormulaCaret(input: HTMLInputElement | null, caret: number) {
    if (!input) return;
    input.focus({ preventScroll: true });
    input.setSelectionRange(caret, caret);
  }

  function chooseReference(range: CellRange, extending: boolean, moveToFormulaBar = false) {
    if (!draft || !sheet || disabled) return false;
    const draggedReference = extending ? replacedReference.current : null;
    const span = draggedReference ?? getFormulaSpan();
    if (!span) return false;
    const prefix = draggedReference?.prefix ?? draft.value.slice(0, span.start);
    const suffix = draggedReference?.suffix ?? draft.value.slice(span.end);
    const reference = formatFormulaReference(range, sheet.name, draft.sheetId !== sheet.id);
    const value = prefix + reference + suffix;
    const caret = span.start + reference.length;
    suggestions.dismiss();
    const replacement = { start: span.start, end: caret, text: value, prefix, suffix };
    replacedReference.current = replacement;
    setPickedRange({ sheetId: sheet.id, range });
    const inline = draft.inline && !moveToFormulaBar;
    if (draft.inline && moveToFormulaBar) formulaEditor.current?.focus({ preventScroll: true });
    setDraft({ ...draft, inline, value });
    window.requestAnimationFrame(() => {
      if (replacedReference.current === replacement) focusFormulaCaret(inline ? inlineEditor.current : formulaEditor.current, caret);
    });
    return true;
  }

  function handleReferenceKey(event: KeyboardEvent<HTMLInputElement>) {
    if (!workbook || !sheet || event.nativeEvent.isComposing || !event.altKey || event.metaKey || event.ctrlKey || !getFormulaSpan()) return;
    if (!event.shiftKey && (event.key === 'PageUp' || event.key === 'PageDown')) {
      const index = workbook.sheets.findIndex((candidate) => candidate.id === sheet.id);
      const nextSheet = workbook.sheets[index + (event.key === 'PageUp' ? -1 : 1)];
      event.preventDefault();
      if (nextSheet) activateSheet(nextSheet.id);
      return;
    }
    const previous = pickedRange?.sheetId === sheet.id ? pickedRange.range : singleCell(selection.extent);
    const { row, column } = previous.extent;
    const offsets: Record<string, CellAddress> = {
      ArrowUp: { row: -1, column: 0 },
      ArrowDown: { row: 1, column: 0 },
      ArrowLeft: { row: 0, column: -1 },
      ArrowRight: { row: 0, column: 1 },
    };
    const offset = offsets[event.key];
    if (!offset) return;
    const next = {
      row: Math.max(1, Math.min(sheet.rowCount, row + offset.row)),
      column: Math.max(1, Math.min(sheet.columnCount, column + offset.column)),
    };
    if (chooseReference(event.shiftKey ? { anchor: previous.anchor, extent: next } : singleCell(next), false, true)) {
      event.preventDefault();
    }
  }

  function discardAttempt() {
    if (pendingChange && localRecovery.current.edits[0]?.requestId === pendingChange.requestId) {
      finishQueuedEdit(pendingChange.requestId);
    } else {
      persistRecovery({ ...localRecovery.current, request: null, paused: false });
      setDraft(null);
    }
    setRecoveredRequest(null);
    setMessage(null);
    setSaveAttempt(null);
  }

  function saveMine() {
    const previous = pendingChange;
    if (!conflict || !workbook || previous?.type !== 'edit-cells' || conflict.reason !== 'cells'
      || workbook.sheets.find((candidate) => candidate.id === previous.sheetId)?.gridRevision !== previous.expectedGridRevision
      || workbook.revision < conflict.revision || reviewedConflict !== conflict) return;
    const seenVersions = new Map(conflict.cells.map((cell) => [workbookCellKey(cell), cell.version]));
    const changes = previous.changes.map((cell) => ({
      ...cell, expectedVersion: seenVersions.get(workbookCellKey(cell)) ?? cell.expectedVersion,
    }));
    const requestId = crypto.randomUUID();
    const head = localRecovery.current.edits[0];
    if (head?.requestId === previous.requestId) {
      const edits = [{ ...head, requestId, version: changes[0].expectedVersion },
        ...localRecovery.current.edits.slice(1).map((edit) => edit.afterRequestId === head.requestId
          ? { ...edit, afterRequestId: requestId } : edit)];
      setQueuedEdits(edits);
      localRecovery.current = { ...localRecovery.current, edits };
      const openDraft = activeDraft.current;
      if (openDraft?.afterRequestId === head.requestId) {
        const nextDraft = { ...openDraft, afterRequestId: requestId };
        activeDraft.current = nextDraft;
        setDraftState(nextDraft);
        localRecovery.current = { ...localRecovery.current, draft: nextDraft.value !== nextDraft.initial ? nextDraft : null };
      }
    }
    save({ ...previous, changes, requestId });
  }

  function activateSheet(id: string) {
    if (!sheet || sheet.id === id || disabled) return;
    const span = getFormulaSpan();
    if (!span && !applyDraft()) return;
    sheetSelections.current.set(sheet.id, selection);
    setSelectedSheetId(id);
    setSelection(sheetSelections.current.get(id) ?? singleCell(firstCell));
    setMessage(null);
    if (!draft || !span) {
      setDraft(null);
      return;
    }
    setDraft({ ...draft, inline: false });
    const caret = span.end;
    window.requestAnimationFrame(() => {
      focusFormulaCaret(formulaEditor.current, caret);
      if (span.end > span.start && !replacedReference.current) formulaEditor.current?.setSelectionRange(span.start, span.end);
    });
  }

  function structure(change: WorkbookStructureChange) {
    save({ ...change, requestId: crypto.randomUUID() });
  }

  async function saveFormulaStructure(operation: WorkbookFormulaOperation, expectedStructureRevision: number) {
    if (!fullWorkbook || structuralDisabled || requestActive.current || preparingActive.current) return;
    preparingActive.current = true;
    setPreparing(true);
    setMessage(null);
    try {
      const formulas = await prepareWorkbookFormulaChange(fullWorkbook, operation);
      const change = { ...operation, formulas, expectedWorkbookRevision: fullWorkbook.revision,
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

  function insertAxis(axis: WorkbookAxisChange['axis'], at: number, count = 1) {
    if (!workbook || !sheet) return;
    void saveFormulaStructure({ type: 'insert-axis', sheetId: sheet.id, axis, at, count }, workbook.structureRevision);
  }

  function addSheet() {
    if (!workbook || structuralDisabled || workbook.sheets.length >= workbookLimits.sheets) return;
    const names = new Set(workbook.sheets.map(({ name }) => name.toLowerCase()));
    let number = 1;
    while (names.has(`sheet ${number}`)) number += 1;
    structure({ type: 'add-sheet', name: `Sheet ${number}`, expectedStructureRevision: workbook.structureRevision });
  }

  function openDialog(mode: DialogMode, target = sheet) {
    if (!workbook || !target || structuralDisabled) return;
    setName(mode === 'rename-sheet' ? target.name : '');
    setDialog({ mode, sheetId: target.id, expectedStructureRevision: workbook.structureRevision });
  }

  function closeDialog() {
    if (requestActive.current || preparingActive.current) return;
    setDialog(null);
    if (paused && pendingChange?.type !== 'edit-cells') discardAttempt();
  }

  function handleDialog(event: FormEvent) {
    event.preventDefault();
    if (!dialog || structuralDisabled) return;
    const { mode, sheetId, expectedStructureRevision } = dialog;
    if (mode === 'rename-sheet') void saveFormulaStructure({ type: 'rename-sheet', sheetId, name: name.trim() }, expectedStructureRevision);
    if (mode === 'delete-sheet') void saveFormulaStructure({ type: 'delete-sheet', sheetId }, expectedStructureRevision);
    if (dialog.mode === 'delete-axis') {
      const { axis, at, count } = dialog;
      void saveFormulaStructure({ type: 'delete-axis', sheetId, axis, at, count }, expectedStructureRevision);
    }
    if (mode === 'trash') structure({ type: 'trash', expectedStructureRevision });
  }

  function pasteCells(text: string, delimiter: ',' | '\t', range = selection, valuesOnly = false) {
    if (!sheet || structuralDisabled || !text) return;
    try {
      if (new TextEncoder().encode(text).length > workbookLimits.cellsPerChange * workbookLimits.inputBytes) {
        throw new Error('This import is too large. Import smaller sections.');
      }
      const destination = rangeBounds(range);
      const changes = readDelimitedCells(text, delimiter).flatMap((line, rowIndex) => line.map((value, columnIndex) => {
        const row = (delimiter === '\t' ? destination.firstRow : address.row) + rowIndex;
        const column = (delimiter === '\t' ? destination.firstColumn : address.column) + columnIndex;
        if (row > sheet.rowCount || column > sheet.columnCount) throw new Error('Add enough rows and columns before importing these cells.');
        const input = (delimiter === ',' || valuesOnly) && value.startsWith('=') ? `'${value}` : value;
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

  function copyRange(range = selection, authored = false) {
    if (!sheet) return '';
    const last = calculation.lastCalculated;
    const lastSheet = last?.workbook.sheets.find(({ id }) => id === sheet.id);
    const lastInputs = new Map(lastSheet?.cells.map((cell) => [workbookCellKey(cell), cell]));
    const clipboardValues = new Map<string, string>();
    for (const cell of inputsInRange(range)) {
      const key = workbookCellKey(cell);
      const input = cell.input ?? '';
      if (authored) {
        clipboardValues.set(key, input);
        continue;
      }
      const previous = lastInputs.get(key);
      const previousValue = previous?.input === input && formatsEqual(previous.format, cell.format)
        ? last?.cells[sheet.id]?.[key] : undefined;
      const displayed = calculation.cells[sheet.id]?.[key] ?? previousValue;
      if (displayed === undefined && input.startsWith('=') && cell.format?.kind !== 'text') return null;
      clipboardValues.set(key, displayed ?? input);
    }
    const selected = rangeBounds(range);
    const valueAt = (position: CellAddress) => clipboardValues.get(workbookCellKey(position)) ?? '';
    if (selected.firstRow === selected.lastRow && selected.firstColumn === selected.lastColumn) {
      return workbookTsvField(valueAt(range.anchor), true);
    }
    return Array.from({ length: selected.lastRow - selected.firstRow + 1 }, (_, row) =>
      Array.from({ length: selected.lastColumn - selected.firstColumn + 1 }, (_, column) =>
        workbookTsvField(valueAt({ row: selected.firstRow + row, column: selected.firstColumn + column }))).join('\t')).join('\n');
  }

  function inputsInRange(range: CellRange) {
    const selected = rangeBounds(range);
    return sheet?.cells.filter((cell) => cell.input && cell.row >= selected.firstRow && cell.row <= selected.lastRow
      && cell.column >= selected.firstColumn && cell.column <= selected.lastColumn) ?? [];
  }

  function clearSelection(range = selection) {
    if (structuralDisabled || requestActive.current) return;
    editCells(inputsInRange(range).map(({ row, column, version }) => ({ row, column, input: null, expectedVersion: version })));
  }

  async function sendClipboard(range: CellRange, cut = false) {
    const raw = copyRange(range, true) ?? '';
    const displayed = copyRange(range);
    try {
      await navigator.clipboard.writeText(raw);
      copiedValue.current = { raw, displayed };
      if (cut) clearSelection(range);
    } catch {
      setMessage('Allow clipboard access or use your keyboard clipboard shortcuts.');
    }
  }

  async function pasteClipboard(range: CellRange, valuesOnly: boolean) {
    try {
      const clipboard = await navigator.clipboard.readText();
      const lastCopy = copiedValue.current;
      if (valuesOnly && lastCopy?.raw === clipboard) {
        if (lastCopy.displayed === null) {
          setMessage('Wait for the formulas to calculate, then copy the cells again to paste their values.');
          return;
        }
        pasteCells(lastCopy.displayed, '\t', range, true);
      } else pasteCells(clipboard, '\t', range, valuesOnly);
    } catch {
      setMessage('Allow clipboard access or use your keyboard clipboard shortcuts.');
    }
  }

  async function fillRange(source: CellRange, axis: 'row' | 'column', to: number, extended: CellRange) {
    if (!sheet || !workbook || structuralDisabled || requestActive.current || preparingActive.current) return;
    const target = rangeBounds(extended);
    const origin = rangeBounds(source);
    const area = (bounds: typeof target) => (bounds.lastRow - bounds.firstRow + 1) * (bounds.lastColumn - bounds.firstColumn + 1);
    if (area(target) - area(origin) > workbookLimits.cellsPerChange) {
      setMessage(`Fill up to ${workbookLimits.cellsPerChange.toLocaleString()} cells at a time.`);
      return;
    }
    preparingActive.current = true;
    setPreparing(true);
    try {
      const filled = await prepareWorkbookFill(workbook, { sheetId: sheet.id, source, axis, to });
      const changes = filled.flatMap(({ row, column, input }) => {
        const previous = cells.get(workbookCellKey({ row, column }));
        return (previous?.input ?? null) === input ? [] : [{ row, column, input, expectedVersion: previous?.version ?? 0 }];
      });
      editCells(changes);
      setSelection(extended);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not fill this range.');
    } finally {
      preparingActive.current = false;
      setPreparing(false);
    }
  }

  function fillSelection(range: CellRange, axis: 'row' | 'column') {
    const { firstRow, firstColumn, lastRow, lastColumn } = rangeBounds(range);
    const source: CellRange = {
      anchor: { row: firstRow, column: firstColumn },
      extent: { row: axis === 'row' ? firstRow : lastRow, column: axis === 'column' ? firstColumn : lastColumn },
    };
    void fillRange(source, axis, axis === 'row' ? lastRow : lastColumn, range);
  }

  function openSheetMenu(target: WorkbookSheet, trigger: HTMLElement, point: { x: number; y: number }) {
    menuOrigin.current = trigger;
    setMenu({ target: 'sheet', sheet: target, point });
  }

  function restoreMenuFocus() {
    const target = menuOrigin.current;
    window.requestAnimationFrame(() => {
      if (target?.isConnected && target.ownerDocument.activeElement === target.ownerDocument.body) target.focus({ preventScroll: true });
    });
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

  const refreshingWorkbook = waitingForSnapshot && snapshot.isFetching;
  const refreshNeeded = waitingForSnapshot && !snapshot.isFetching && !saving && !preparing;
  const status = paused ? 'Changes not saved' : saving || preparing ? 'Saving…'
    : dirty ? 'Unsaved edit' : refreshingWorkbook ? 'Refreshing workbook…'
      : refreshNeeded ? 'Workbook refresh needed' : workbook ? 'Saved' : undefined;
  const statusIcon = status === 'Saving…' || status === 'Refreshing workbook…' ? <Loader2 className="size-4 animate-spin" /> : status === 'Saved'
    ? <CircleCheck className="size-4 text-emerald-600" /> : <CloudOff className="size-4" />;
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(new URL(workspaceWorkbookHref(id), window.location.origin).href);
      setMessage('Link copied.');
    } catch { setMessage('Could not copy the link.'); }
  }
  const paneHeader = usePanePageHeader({ title: workbook?.title ?? 'Spreadsheet', folderId: workbook?.folderId,
    status: status && (
      <Tooltip><TooltipTrigger asChild>
        <span role="status" aria-label={status} tabIndex={0} className="inline-flex size-7 items-center justify-center text-muted-foreground">
          {statusIcon}
        </span>
      </TooltipTrigger><TooltipContent>{status}</TooltipContent></Tooltip>
    ),
    actions: workbook ? (
      <>
        <PageActionsMenu label="Workbook actions">
          {workbook.deletedAt ? (
            <DropdownMenuItem disabled={saving || paused}
              onSelect={() => structure({ type: 'restore', expectedStructureRevision: workbook.structureRevision })}>
              <RotateCcw className="size-4" /> Restore workbook
            </DropdownMenuItem>
          ) : (
            <>
              <DropdownMenuItem onSelect={() => void copyLink()}><Link2 className="size-4" /> Copy link</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={structuralDisabled} onSelect={() => csvInput.current?.click()}><Upload className="size-4" /> Import CSV</DropdownMenuItem>
              <DropdownMenuItem disabled={calculation.status !== 'calculated'} onSelect={exportCsv}>
                <ArrowDownToLine className="size-4" /> Export CSV
              </DropdownMenuItem>
              <DropdownMenuItem disabled={exportingExcel || saving} onSelect={() => void downloadExcel()}>
                <ArrowDownToLine className="size-4" /> Download Excel (.xlsx)
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="text-destructive focus:text-destructive" disabled={structuralDisabled} onSelect={() => openDialog('trash')}>
                <Trash2 className="size-4" /> Move to Trash
              </DropdownMenuItem>
            </>
          )}
        </PageActionsMenu>
        <EntityPropertiesToggle />
      </>
    ) : undefined,
  });

  const dialogTitle = dialog?.mode === 'rename-sheet' ? 'Rename sheet' : dialog?.mode === 'delete-sheet' ? 'Delete sheet'
    : dialog?.mode === 'delete-axis' ? `Delete ${dialog.axis}${dialog.count > 1 ? 's' : ''}` : 'Move to Trash';
  const nameDialog = dialog?.mode === 'rename-sheet';
  const rangeMenu = menu && menu.target !== 'sheet' ? menu : null;
  const menuBounds = rangeMenu && rangeBounds(rangeMenu.range);
  const axis = rangeMenu?.target === 'row' || rangeMenu?.target === 'column' ? rangeMenu.target : null;
  const axisStart = axis === 'row' ? menuBounds?.firstRow ?? 1 : menuBounds?.firstColumn ?? 1;
  const axisEnd = axis === 'row' ? menuBounds?.lastRow ?? 1 : menuBounds?.lastColumn ?? 1;
  const axisCount = axisEnd - axisStart + 1;
  const axisLimit = axis === 'row' ? workbookLimits.rows : workbookLimits.columns;
  const axisSize = axis === 'row' ? sheet?.rowCount ?? 0 : sheet?.columnCount ?? 0;

  return (
    <TooltipProvider delayDuration={250}>
    <EntityPropertiesLayout id={`workbook-${id}-properties`} collapsedByDefault sidebar={workbook && (
      <WorkspaceItemProperties name={<WorkbookNameField name={workbook.title} revision={workbook.structureRevision}
        disabled={structuralDisabled}
        onSave={(title, expectedStructureRevision) => structure({ type: 'rename', title, expectedStructureRevision })} />}
        type="Spreadsheet" folderId={workbook.folderId} fields={[
        { label: 'Sheets', value: workbook.sheets.length },
        { label: 'Status', value: workbook.deletedAt ? 'In Trash' : 'Active' },
      ]} />
    )}>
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
          <Button variant="outline" size="sm" disabled={saving || paused}
            onClick={() => structure({ type: 'restore', expectedStructureRevision: workbook.structureRevision })}>Restore workbook</Button>
        </div>
      ) : (
        <>
          <WorkbookToolbar key={`workbook-toolbar-${sheet.id}`} format={currentCell?.format ?? emptyCellFormat} disabled={structuralDisabled}
            searchOpen={findSheetId === sheet.id} onSearchOpen={() => setFindSheetId(sheet.id)} onSearchClose={() => setFindSheetId(undefined)}
            changeFormat={changeFormat} cells={sheet.cells} values={values} selectMatch={(cell) => {
              if (!applyDraft()) return false;
              setSelection(singleCell(cell));
              return true;
            }} />
          <div className="flex shrink-0 items-center gap-2 border-b bg-muted/30 px-3 py-2">
            <form onSubmit={(event) => {
              event.preventDefault();
              const cell = readCellAddress(String(new FormData(event.currentTarget).get('address') ?? ''), sheet);
              if (cell) { setDraft(null); setSelection(singleCell(cell)); setMessage(null); }
              else setMessage('Enter a cell address on this sheet, such as A1.');
            }}>
              <Input key={cellLabel(address)} name="address" aria-label="Cell address" defaultValue={cellLabel(address)}
                disabled={disabled || dirty} maxLength={7} className="h-8 w-20 text-center font-mono text-sm" />
            </form>
            <form className="flex min-w-0 flex-1 items-center gap-2" onSubmit={(event) => { event.preventDefault(); applyDraft(); }}>
              <span aria-hidden="true" className="px-1 font-serif text-sm italic text-muted-foreground">fx</span>
              <Input ref={formulaEditor} aria-label="Formula or value" className="h-8 min-w-0 flex-1 font-mono" value={draft?.value ?? currentInput}
                readOnly={disabled} aria-keyshortcuts={formulaReferenceShortcuts} aria-describedby={formulaReferenceHintId}
                {...suggestions.inputProps('bar')} onBlur={suggestions.dismiss}
                onFocus={() => {
                  if (!draft) startDraft(address, false);
                  else if (draft.inline) setDraft({ ...draft, inline: false });
                }}
                onChange={(event) => {
                  if (draft) updateDraft(event.target.value);
                  else startDraft(address, false, event.target.value);
                  if (!draftIsText && currentCell?.format?.kind !== 'text') suggestions.update(event.currentTarget, 'bar');
                }}
                onKeyDown={(event) => {
                  suggestions.onKeyDown(event);
                  if (!event.defaultPrevented) handleReferenceKey(event);
                  if (event.defaultPrevented || event.nativeEvent.isComposing) return;
                  const offset = cellCommitOffset(event);
                  if (event.key === 'Escape' && !disabled) {
                    event.preventDefault();
                    cancelDraft();
                    window.requestAnimationFrame(() => gridElement.current?.focus({ preventScroll: true }));
                  } else if (offset && !disabled && (event.key !== 'Tab' || dirty)) {
                    event.preventDefault();
                    if (applyDraft(offset)) window.requestAnimationFrame(() => gridElement.current?.focus({ preventScroll: true }));
                  }
                }} />
              <span id={formulaReferenceHintId} className={draft?.value.startsWith('=') && workbook.sheets.length > 1
                ? 'sr-only shrink-0 text-xs text-muted-foreground lg:not-sr-only' : 'sr-only'}>
                Alt+Page Up or Alt+Page Down to pick a reference on another sheet
              </span>
              <WorkbookIconButton label="Apply cell value" className="size-8" onClick={() => applyDraft()}
                disabled={disabled || !dirty}><Check className="size-4" /></WorkbookIconButton>
            </form>
          </div>
          {calculation.status === 'error' && <p role="alert" className="shrink-0 border-b px-3 py-2 text-sm text-muted-foreground">
            Could not calculate this workbook. CSV export needs calculated values.
          </p>}
          {suggestions.popup}
          <WorkbookGrid key={sheet.id} sheetName={sheet.name} rowCount={sheet.rowCount} columnCount={sheet.columnCount}
            values={values} cells={cells} selection={selection} disabled={disabled} viewport={gridElement}
            editor={inlineEditor} formulaEditor={formulaEditor} formulaReferenceHintId={formulaReferenceHintId}
            referenceRange={pickedRange?.sheetId === sheet.id ? pickedRange.range : undefined}
            inlineDraft={draft?.inline && draft.sheetId === sheet.id ? draft : null}
            inlineSuggestionProps={suggestions.inputProps('inline')}
            onDraftChange={(input) => {
              updateDraft(input.value);
              if (!draftIsText) suggestions.update(input, 'inline');
            }}
            onFormulaKey={suggestions.onKeyDown} onFormulaBlur={suggestions.dismiss}
            onCommit={applyDraft} onCancel={cancelDraft}
            onReference={chooseReference} onReferenceKey={handleReferenceKey}
            shouldKeepDraft={(target) => target instanceof Node && Boolean(sheetTabs.current?.contains(target) && getFormulaSpan())}
            onSelect={(next, extendingDrag) => {
              if (!extendingDrag && workbookCellKey(next.extent) !== workbookCellKey(address) && !applyDraft()) return false;
              setSelection(next);
              return true;
            }}
            onEdit={(cell, initial) => {
              const current = activeDraft.current;
              if (!current || current.value === current.initial) startDraft(cell, true, initial);
            }}
            onClear={() => clearSelection()} onFill={(source, axis, to, extended) => void fillRange(source, axis, to, extended)}
            onMenu={(target, range, point) => {
              menuOrigin.current = gridElement.current;
              setMenu({ target, range, point });
            }}
            onPaste={(text) => pasteCells(text, '\t')} onCopy={() => {
              const text = copyRange();
              if (text === null) setMessage('Wait for the formulas to calculate, then copy the cells again.');
              return text;
            }} />
          <div className="flex shrink-0 items-center gap-1 border-t bg-muted/20 px-3 py-2">
            <nav ref={sheetTabs} aria-label="Workbook sheets" className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
              {workbook.sheets.map((tab) => (
                <div key={tab.id} className={`group flex shrink-0 items-center rounded-md ${tab.id === sheet.id ? 'bg-muted' : ''}`}>
                  <Button type="button" size="sm" variant="ghost" className="shrink-0"
                    aria-pressed={tab.id === sheet.id} disabled={disabled}
                    onMouseDown={(event) => { if (draft) event.preventDefault(); }}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      openSheetMenu(tab, event.currentTarget, { x: event.clientX, y: event.clientY });
                    }}
                    onKeyDown={(event) => {
                      if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
                      event.preventDefault();
                      const bounds = event.currentTarget.getBoundingClientRect();
                      openSheetMenu(tab, event.currentTarget, { x: bounds.left, y: bounds.top });
                    }}
                    onClick={() => activateSheet(tab.id)}>{tab.name}</Button>
                  <Button type="button" size="icon" variant="ghost" aria-label={`Actions for ${tab.name}`}
                    className="mr-1 size-6 shrink-0 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100"
                    onClick={(event) => {
                      const bounds = event.currentTarget.getBoundingClientRect();
                      openSheetMenu(tab, event.currentTarget, { x: bounds.left, y: bounds.top });
                    }}><MoreHorizontal className="size-4" /></Button>
                </div>
              ))}
              <WorkbookIconButton label="Add sheet" className="size-8 shrink-0"
                disabled={structuralDisabled || workbook.sheets.length >= workbookLimits.sheets} onClick={addSheet}><Plus className="size-4" /></WorkbookIconButton>
            </nav>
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
      {refreshNeeded && <div className="flex shrink-0 flex-wrap items-center gap-2 border-t p-3 text-sm" role="alert">
        <p className="mr-auto">Refresh the workbook to resume formatting and other workbook commands.</p>
        <Button type="button" size="sm" variant="outline" onClick={() => void snapshot.refetch()}>Retry workbook refresh</Button>
      </div>}
      {(message || paused) && <div className="flex shrink-0 flex-wrap items-center gap-2 border-t p-3 text-sm" role={paused ? 'alert' : 'status'}>
        <p className="mr-auto">{message ?? (recoveredRequest ? 'An unfinished workbook save was recovered. Retry it with its original versions or discard it.'
          : conflict?.reason === 'cells' ? 'Changes not saved.'
          : conflict ? 'This workbook changed before your edit could be applied.' : saveError?.message)}</p>
        {paused && pendingChange?.type === 'edit-cells' && (
          <Button type="button" size="sm" variant="ghost" onClick={() => {
            const field = (value: string) => /["\t\r\n]/u.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value;
            const remaining = queuedEdits.filter((edit) => edit.requestId !== pendingChange.requestId).map(queuedCellChange);
            const rows = [pendingChange, ...remaining].flatMap(({ sheetId, changes }) => {
              const target = workbook?.sheets.find(({ id }) => id === sheetId)?.name ?? sheetId;
              return changes.map((cell) => [target, cellLabel(cell), cell.input ?? '(clear cell)']);
            });
            const clipboard = [['Sheet', 'Cell', 'Value'], ...rows]
              .map((row) => row.map(field).join('\t')).join('\n');
            void navigator.clipboard.writeText(clipboard).then(() => setMessage('Unsaved edits and cell addresses copied.'))
              .catch(() => setMessage('Could not copy unsaved edits.'));
          }}>Copy unsaved edits</Button>
        )}
        {conflict?.reason === 'cells' && pendingChange?.type === 'edit-cells' && workbook?.sheets.find(({ id }) => id === pendingChange.sheetId)?.gridRevision === pendingChange.expectedGridRevision
          && <Button type="button" size="sm" variant="outline" disabled={!workbook || workbook.revision < conflict.revision || reviewedConflict !== conflict}
            onClick={saveMine}>Save mine</Button>}
        {(saveError || recoveredRequest) && pendingChange && <Button type="button" size="sm" variant="outline"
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
      <WorkbookContextMenu point={menu?.point ?? null} side={menu?.target === 'sheet' ? 'top' : 'bottom'} close={() => setMenu(null)} restoreFocus={restoreMenuFocus}
        label={menu?.target === 'sheet' ? `Actions for ${menu.sheet.name}` : `Actions for ${menu?.target ?? 'cell'}`}>
        {menu?.target === 'sheet' && (
          <>
            <DropdownMenuItem disabled={structuralDisabled} onSelect={() => openDialog('rename-sheet', menu.sheet)}>
              <Pencil /> Rename sheet
            </DropdownMenuItem>
            <DropdownMenuItem className="text-destructive focus:text-destructive"
              disabled={structuralDisabled || (workbook?.sheets.length ?? 0) <= 1}
              onSelect={() => openDialog('delete-sheet', menu.sheet)}><Trash2 /> Delete sheet</DropdownMenuItem>
          </>
        )}
        {rangeMenu && menuBounds && (
          <>
            <DropdownMenuItem disabled={structuralDisabled} onSelect={() => void sendClipboard(rangeMenu.range, true)}><Scissors /> Cut</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void sendClipboard(rangeMenu.range)}><Copy /> Copy</DropdownMenuItem>
            <DropdownMenuItem disabled={structuralDisabled} onSelect={() => void pasteClipboard(rangeMenu.range, false)}><Clipboard /> Paste</DropdownMenuItem>
            <DropdownMenuItem disabled={structuralDisabled} onSelect={() => void pasteClipboard(rangeMenu.range, true)}><Clipboard /> Paste values only</DropdownMenuItem>
            <DropdownMenuSeparator />
            {axis && (
              <>
                <DropdownMenuItem disabled={structuralDisabled || axisSize + axisCount > axisLimit}
                  onSelect={() => insertAxis(axis, axisStart, axisCount)}>
                  {axis === 'row' ? <ArrowUp /> : <ArrowLeft />}
                  Insert {axis}{axisCount > 1 ? 's' : ''} {axis === 'row' ? 'above' : 'left'}
                </DropdownMenuItem>
                <DropdownMenuItem disabled={structuralDisabled || axisSize + axisCount > axisLimit}
                  onSelect={() => insertAxis(axis, axisEnd + 1, axisCount)}>
                  {axis === 'row' ? <ArrowDown /> : <ArrowRight />}
                  Insert {axis}{axisCount > 1 ? 's' : ''} {axis === 'row' ? 'below' : 'right'}
                </DropdownMenuItem>
                <DropdownMenuItem disabled={structuralDisabled || axisSize <= axisCount}
                  onSelect={() => {
                    if (sheet && workbook) setDialog({ mode: 'delete-axis', axis, at: axisStart, count: axisCount,
                      sheetId: sheet.id, expectedStructureRevision: workbook.structureRevision });
                  }}><Trash2 /> Delete {axis}{axisCount > 1 ? 's' : ''}</DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuItem disabled={structuralDisabled || !inputsInRange(rangeMenu.range).length}
              onSelect={() => clearSelection(rangeMenu.range)}><Eraser /> Clear values</DropdownMenuItem>
            {!axis && (
              <>
                <DropdownMenuItem disabled={structuralDisabled || menuBounds.lastRow === menuBounds.firstRow}
                  onSelect={() => fillSelection(rangeMenu.range, 'row')}><ArrowDown /> Fill down</DropdownMenuItem>
                <DropdownMenuItem disabled={structuralDisabled || menuBounds.lastColumn === menuBounds.firstColumn}
                  onSelect={() => fillSelection(rangeMenu.range, 'column')}><ArrowRight /> Fill right</DropdownMenuItem>
              </>
            )}
          </>
        )}
      </WorkbookContextMenu>
      {dialog && <Dialog open onOpenChange={(open) => { if (!open) closeDialog(); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{dialogTitle}</DialogTitle><DialogDescription>
            {dialog.mode === 'delete-sheet' ? 'This removes this sheet and its saved cells.'
              : dialog.mode === 'delete-axis' ? 'This removes the selected cells and updates formulas.'
              : dialog.mode === 'trash' ? 'You can restore this workbook from Files.' : 'Enter the new name.'}
          </DialogDescription></DialogHeader>
          <form onSubmit={handleDialog} className="space-y-4">
            {nameDialog && <Input aria-label="Sheet name" value={name}
              onChange={(event) => setName(event.target.value)} maxLength={31} />}
            {saveError && <p role="alert" className="text-sm text-destructive">{saveError.message}</p>}
            {message && <p role="alert" className="text-sm text-destructive">{message}</p>}
            {conflict && <p role="alert" className="text-sm text-destructive">This workbook changed. Close and try again.</p>}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={saving || preparing} onClick={closeDialog}>Cancel</Button>
              {saveError && pendingChange && <Button type="button" variant="outline" onClick={() => save(pendingChange)}>Retry</Button>}
              <Button type="submit" variant={nameDialog ? 'default' : 'destructive'}
                disabled={disabled || (nameDialog && !name.trim())}>{nameDialog ? 'Save name' : dialogTitle}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>}
    </section>
    </EntityPropertiesLayout>
    </TooltipProvider>
  );
}
