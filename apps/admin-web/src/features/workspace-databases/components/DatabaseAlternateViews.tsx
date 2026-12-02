'use client';

import { useState, type DragEvent } from 'react';
import { addMonths, eachDayOfInterval, endOfMonth, format, parseISO } from 'date-fns';
import { CalendarDays, ChevronLeft, ChevronRight, Ellipsis } from 'lucide-react';
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, SmartDatePickerPopover } from '@altitutor/ui';
import { cn } from '@/shared/utils';
import type { DatabaseViewLayout, WorkspaceDatabaseField, WorkspaceDatabaseRecord } from '../contract';
import { databaseCellWriteKey, type DatabaseCellWrites } from '../hooks/useDatabaseCellWrites';
import { DatabaseCellEditor, formatDatabaseValue } from './DatabaseCellEditor';

type ViewEntry = { record: WorkspaceDatabaseRecord; name: string; number: number };
type AlternateProps = {
  layout: Exclude<DatabaseViewLayout, { type: 'table' }>;
  groupField: WorkspaceDatabaseField;
  fields: WorkspaceDatabaseField[];
  records: WorkspaceDatabaseRecord[];
  loading: boolean;
  timelineMonth: string;
  onMonthChange: (month: string) => void;
  pageOffset: number;
  edits: DatabaseCellWrites;
  onOpen: (id: string, number: number) => void;
};

function placementString(record: WorkspaceDatabaseRecord, fieldId: string, edits: DatabaseCellWrites) {
  const write = edits.writes[databaseCellWriteKey(record.id, fieldId)];
  const value = write?.state === 'saving' ? write.value : record.cells[fieldId]?.value;
  return typeof value === 'string' ? value : null;
}

function groupEntries(entries: ViewEntry[], fieldId: string, edits: DatabaseCellWrites) {
  const byValue = new Map<string | null, ViewEntry[]>();
  for (const entry of entries) {
    const value = placementString(entry.record, fieldId, edits);
    const group = byValue.get(value) ?? [];
    group.push(entry);
    byValue.set(value, group);
  }
  return byValue;
}

function RecordLink({ entry, onOpen }: { entry: ViewEntry; onOpen: AlternateProps['onOpen'] }) {
  return (
    <button type="button" className="block min-w-0 flex-1 truncate rounded px-1 py-1 text-left text-sm font-medium hover:underline focus-visible:outline focus-visible:outline-ring"
      onClick={() => onOpen(entry.record.id, entry.number)} title={entry.name}>
      {entry.name}
    </button>
  );
}

function DatabaseBoard({ entries, groupField, loading, edits, onOpen }: Pick<AlternateProps, 'groupField' | 'loading' | 'edits' | 'onOpen'> & { entries: ViewEntry[] }) {
  const [drag, setDrag] = useState<{ id: string; revision: number }>();
  const [active, setActive] = useState<string | null>();
  const byValue = groupEntries(entries, groupField.id, edits);
  const groups = [null, ...groupField.options];
  const groupName = (value: string | null) => value ?? 'Unassigned';
  const canMove = (record: WorkspaceDatabaseRecord) => edits.canEdit && !edits.writes[databaseCellWriteKey(record.id, groupField.id)];
  const moveRecord = (record: WorkspaceDatabaseRecord, value: string | null, revision: number) => {
    if (canMove(record) && (record.cells[groupField.id]?.value ?? null) !== value) edits.edit(record.id, groupField.id, value, revision);
  };

  function startDrag(event: DragEvent, record: WorkspaceDatabaseRecord) {
    if (!canMove(record)) return;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', record.id);
    setDrag({ id: record.id, revision: record.cells[groupField.id]?.revision ?? 0 });
  }

  return (
    <div role="region" aria-label="Board records" aria-busy={loading} className="min-h-0 min-w-0 flex-1 overflow-auto p-4">
      {loading && <p role="status" className="mb-2 text-sm text-muted-foreground">Loading records…</p>}
      <div className="flex min-w-max items-start gap-3">
        {groups.map((value) => {
          const groupEntries = byValue.get(value) ?? [];
          return (
            <section key={value === null ? 'unassigned' : `group:${value}`} aria-label={groupName(value)}
              className={cn('w-56 shrink-0 rounded-lg border bg-muted/40 p-2 sm:w-64', !!drag && active === value && 'border-primary')}
              onDragOver={(event) => { if (drag) { event.preventDefault(); setActive(value); event.dataTransfer.dropEffect = 'move'; } }}
              onDrop={(event) => {
                if (!drag) return;
                event.preventDefault();
                const entry = entries.find(({ record }) => record.id === drag.id);
                if (entry) moveRecord(entry.record, value, drag.revision);
                setDrag(undefined);
                setActive(undefined);
              }}>
              <h2 className="flex min-w-0 items-center justify-between gap-2 px-1.5 py-1 text-sm font-semibold">
                <span className="truncate">{groupName(value)}</span><span className="text-xs text-muted-foreground">{groupEntries.length}</span>
              </h2>
              <div className="mt-2 grid min-h-12 gap-2">
                {groupEntries.map((entry) => (
                  <article key={entry.record.id} draggable={canMove(entry.record)}
                    className="flex min-w-0 items-center gap-1 rounded-md border bg-background px-1.5 py-1.5"
                    onDragStart={(event) => startDrag(event, entry.record)} onDragEnd={() => { setDrag(undefined); setActive(undefined); }}>
                    <RecordLink entry={entry} onOpen={onOpen} />
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button type="button" variant="ghost" size="icon" className="size-7 shrink-0" disabled={!canMove(entry.record)}
                          aria-label={`Move ${entry.name}`}><Ellipsis className="size-4" /></Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {groups.filter((next) => next !== value).map((next) => (
                          <DropdownMenuItem key={next === null ? 'unassigned' : `group:${next}`}
                            onSelect={() => moveRecord(entry.record, next, entry.record.cells[groupField.id]?.revision ?? 0)}>{groupName(next)}</DropdownMenuItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </article>
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

function DatabaseTimeline({ entries, groupField, loading, edits, onOpen, timelineMonth, onMonthChange, pageOffset }:
  Pick<AlternateProps, 'groupField' | 'loading' | 'edits' | 'onOpen' | 'timelineMonth' | 'onMonthChange' | 'pageOffset'> & { entries: ViewEntry[] }) {
  const month = parseISO(`${timelineMonth}-01`);
  const today = format(new Date(), 'yyyy-MM');
  const days = eachDayOfInterval({ start: month, end: endOfMonth(month) });
  const dayKeys = days.map((day) => format(day, 'yyyy-MM-dd'));
  const currentMonthEntries = entries.flatMap((entry) => {
    const value = placementString(entry.record, groupField.id, edits);
    const dayIndex = value ? dayKeys.indexOf(value) : -1;
    return dayIndex >= 0 ? [{ entry, dayIndex }] : [];
  });
  const undated = entries.filter(({ record }) => !placementString(record, groupField.id, edits));
  const gridStyle = { gridTemplateColumns: `11rem repeat(${days.length}, 4.5rem)` };
  return (
    <div role="region" aria-label="Timeline records" aria-busy={loading} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto">
      <div className="sticky left-0 flex items-center justify-between gap-1 px-3 py-2">
        <h2 aria-live="polite" className="text-sm font-semibold">{format(month, 'MMMM yyyy')}</h2>
        <div className="flex items-center gap-1">
          <Button type="button" variant="ghost" size="icon" aria-label="Previous month" className="size-8" disabled={timelineMonth === '0001-01'}
            onClick={() => onMonthChange(format(addMonths(month, -1), 'yyyy-MM'))}><ChevronLeft className="size-4" /></Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => onMonthChange(today)}>Today</Button>
          <SmartDatePickerPopover value={`${timelineMonth}-01`} onChange={(date) => onMonthChange(date?.slice(0, 7) ?? today)} showPresets={false}>
            <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Jump to month" title="Jump to month"><CalendarDays className="size-4" /></Button>
          </SmartDatePickerPopover>
          <Button type="button" variant="ghost" size="icon" aria-label="Next month" className="size-8" disabled={timelineMonth === '9999-12'}
            onClick={() => onMonthChange(format(addMonths(month, 1), 'yyyy-MM'))}><ChevronRight className="size-4" /></Button>
        </div>
      </div>
      <div className="w-max border-y" role="table" aria-label={`Schedule for ${format(month, 'MMMM yyyy')}`}>
        <div role="row" className="grid bg-muted" style={gridStyle}>
          <span role="columnheader" className="sticky left-0 z-10 border-r bg-muted px-3 py-2 text-xs font-medium">Record</span>
          {days.map((day) => <time key={day.getDate()} dateTime={format(day, 'yyyy-MM-dd')} role="columnheader"
            className="border-r px-2 py-2 text-center text-xs text-muted-foreground">{format(day, 'EEE d')}</time>)}
        </div>
        {currentMonthEntries.map(({ entry, dayIndex }) => (
          <div key={entry.record.id} role="row" className="relative grid min-h-10 items-stretch border-t" style={gridStyle}>
            <div role="rowheader" className="sticky left-0 z-10 flex min-w-0 items-center border-r bg-background px-2">
              <RecordLink entry={entry} onOpen={onOpen} />
            </div>
            {days.map((day, index) => (
              <div key={day.getDate()} role="cell" className="flex items-center justify-center border-r p-1">
                {dayIndex === index && <div className="flex w-full justify-center rounded bg-primary/15 py-1.5 text-xs font-medium text-primary">{format(day, 'd MMM')}</div>}
              </div>
            ))}
          </div>
        ))}
      </div>
      {loading && <p role="status" className="sticky left-0 px-3 py-3 text-sm text-muted-foreground">Loading records…</p>}
      {!loading && !currentMonthEntries.length && <p className="sticky left-0 px-3 py-3 text-sm text-muted-foreground">{pageOffset ? 'No scheduled records on this page.' : 'No records scheduled this month.'}</p>}
      {undated.length > 0 && <section aria-label="Unscheduled records" className="sticky left-0 space-y-1 p-3">
        <h2 className="text-sm font-semibold">Unscheduled</h2>
        {undated.map((entry) => <div key={entry.record.id} className="flex max-w-md items-center gap-2 rounded border px-1.5 py-1">
          <RecordLink entry={entry} onOpen={onOpen} />
          <div className="w-44 shrink-0">
            <DatabaseCellEditor recordId={entry.record.id} field={groupField} cell={entry.record.cells[groupField.id]}
              edits={edits} readOnly={false} rowLabel={entry.name} />
          </div>
        </div>)}
      </section>}
    </div>
  );
}

export function DatabaseAlternateViews({ layout, groupField, fields, records, loading, pageOffset, edits, onOpen, timelineMonth, onMonthChange }: AlternateProps) {
  const nameField = fields.find((field) => field.type === 'text');
  const entries = records.map((record, index) => {
    const number = pageOffset + index + 1;
    return { record, number, name: formatDatabaseValue(nameField ? record.cells[nameField.id]?.value : null) || `Record ${number}` };
  });
  const props = { entries, groupField, loading, edits, onOpen };
  return layout.type === 'board' ? <DatabaseBoard {...props} /> : <DatabaseTimeline {...props} timelineMonth={timelineMonth} onMonthChange={onMonthChange} pageOffset={pageOffset} />;
}
