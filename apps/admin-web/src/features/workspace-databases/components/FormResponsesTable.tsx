'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, Ellipsis } from 'lucide-react';
import {
  Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@altitutor/ui';
import { usePanePageHeader } from '@/shared/hooks/usePanePageHeader';
import { useSupabasePrivateWorkspaceInvalidation } from '@/shared/hooks/useSupabaseRealtimeInvalidation';
import {
  formResponseChannel, formResponseKey, formResponsesPageSize,
  type FormResponseCursor, type FormResponseRow, type FormResponseTable,
} from '../form-responses';

function dateTime(value: string) {
  return new Intl.DateTimeFormat('en-AU', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

export function FormResponsesTable({ formId }: { formId: string }) {
  const [cursors, setCursors] = useState<(FormResponseCursor | null)[]>([null]);
  const [selected, setSelected] = useState<FormResponseRow | null>(null);
  const cursor = cursors.at(-1);
  const offset = (cursors.length - 1) * formResponsesPageSize;
  const endpoint = `/api/workspace-form-responses/${encodeURIComponent(formId)}`;
  const query = useQuery({
    queryKey: [...formResponseKey(formId), 'page', cursor],
    queryFn: async ({ signal }): Promise<FormResponseTable> => {
      const search = cursor ? new URLSearchParams({ before: cursor.submittedAt, beforeId: cursor.id }) : '';
      const response = await fetch(`${endpoint}?${search}`, { signal });
      if (!response.ok) throw new Error('Could not load form responses.');
      return response.json();
    },
    refetchInterval: 30_000,
  });
  const table = query.data;
  const detail = useQuery({
    queryKey: [...formResponseKey(formId), 'response', selected?.id],
    enabled: !!selected,
    initialData: selected ?? undefined,
    queryFn: async ({ signal }): Promise<FormResponseRow | null> => {
      if (!selected) return null;
      const response = await fetch(`${endpoint}?responseId=${encodeURIComponent(selected.id)}`, { signal });
      if (!response.ok) throw new Error('Could not load this response.');
      return response.json();
    },
  });
  useSupabasePrivateWorkspaceInvalidation(formResponseChannel(formId.toLowerCase()), formResponseKey(formId), !!table || !!selected);
  const paneHeader = usePanePageHeader({
    title: table?.title,
    status: table ? <span className="text-xs text-muted-foreground">Read only</span> : null,
    actions: table ? (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="Form responses actions"><Ellipsis className="size-4" /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild>
            <Link href="/settings/forms"><ArrowUpRight className="size-4" /> Forms settings</Link>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ) : null,
  });
  const record = detail.data;

  return (
    <section className="flex h-full min-h-0 flex-col overflow-hidden" aria-label="Form responses">
      {paneHeader}
      {query.isPending && <p role="status" className="p-4 text-sm text-muted-foreground">Loading form responses…</p>}
      {query.isError && <div className="flex items-center gap-3 p-4"><p role="alert" className="text-sm text-destructive">Could not load form responses.</p>
        <Button variant="outline" size="sm" onClick={() => void query.refetch()}>Retry</Button></div>}
      {table && <>
        <div className="min-h-0 flex-1 overflow-auto">
          <table className="w-full border-collapse whitespace-nowrap text-left text-sm">
            <thead className="sticky top-0 z-10 bg-muted text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="w-14 border-b px-3 py-2 font-medium">#</th>
                <th scope="col" className="border-b px-3 py-2 font-medium">Submitted</th>
                <th scope="col" className="border-b px-3 py-2 font-medium">Version</th>
                {table.columns.map((column) => <th key={column.id} scope="col" className="border-b px-3 py-2 font-medium">{column.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((row, index) => {
                const number = offset + index + 1;
                return (
                  <tr key={row.id} className="hover:bg-muted/40">
                    <th scope="row" className="border-b pl-1 text-xs font-normal tabular-nums text-muted-foreground">
                      <Button variant="ghost" size="sm" aria-label={`Open response ${number}`} onClick={() => setSelected(row)}>{number}</Button>
                    </th>
                    <td className="border-b px-3 py-2 tabular-nums">{dateTime(row.submittedAt)}</td>
                    <td className="border-b px-3 py-2 tabular-nums">{row.version ?? '—'}</td>
                    {table.columns.map((column) => {
                      const answer = row.cells[column.id];
                      const label = row.labels[column.id];
                      return <td key={column.id} className="max-w-64 border-b px-3 py-2" title={answer}>
                        {answer && label && label !== column.label && <div className="truncate text-xs text-muted-foreground" title={label}>{label}</div>}
                        <div className="truncate">{answer || '—'}</div>
                      </td>;
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!table.rows.length && <p className="p-4 text-sm text-muted-foreground">No form responses on this page.</p>}
        </div>
        {(offset > 0 || table.nextCursor) && (
          <div className="flex items-center justify-end gap-2 border-t px-4 py-2">
            <Button size="sm" variant="ghost" disabled={offset === 0} onClick={() => setCursors((current) => current.slice(0, -1))}>Previous page</Button>
            <Button size="sm" variant="ghost" disabled={!table.nextCursor} onClick={() => {
              const next = table.nextCursor;
              if (next) setCursors((current) => [...current, next]);
            }}>Next page</Button>
          </div>
        )}
      </>}
      {selected && <Dialog open onOpenChange={(open) => { if (!open) setSelected(null); }}>
        <DialogContent className="max-h-[85dvh] overflow-auto">
          <DialogHeader>
            <DialogTitle>Form response</DialogTitle>
            <DialogDescription>
              {dateTime(selected.submittedAt)}{record?.version != null && ` · Version ${record.version}`}
            </DialogDescription>
          </DialogHeader>
          {detail.isError ? <div className="flex items-center gap-2">
            <p role="alert" className="text-sm text-destructive">Could not load this response.</p>
            <Button size="sm" variant="outline" onClick={() => void detail.refetch()}>Retry</Button>
          </div> : record ? (
            <dl className="space-y-3">
              {Object.entries(record.labels).map(([id, label]) => <div key={id}>
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="whitespace-pre-wrap break-words text-sm">{record.cells[id] || '—'}</dd>
              </div>)}
            </dl>
          ) : <p className="text-sm text-muted-foreground">This response is unavailable.</p>}
        </DialogContent>
      </Dialog>}
    </section>
  );
}
