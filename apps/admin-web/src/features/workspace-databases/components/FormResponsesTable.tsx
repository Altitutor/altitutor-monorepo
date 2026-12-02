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
import { formResponseChannel, formResponseKey, formResponsesPageSize, type FormResponseTable } from '../form-responses';

function dateTime(value: string) {
  return new Intl.DateTimeFormat('en-AU', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

export function FormResponsesTable({ formId }: { formId: string }) {
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const query = useQuery({
    queryKey: [...formResponseKey(formId), offset],
    queryFn: async ({ signal }): Promise<FormResponseTable> => {
      const response = await fetch(`/api/workspace-form-responses/${encodeURIComponent(formId)}?offset=${offset}`, { signal });
      if (!response.ok) throw new Error('Could not load form responses.');
      return response.json();
    },
    refetchInterval: 30_000,
  });
  const table = query.data;
  useSupabasePrivateWorkspaceInvalidation(formResponseChannel(formId.toLowerCase()), formResponseKey(formId), !!table);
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
  const record = table?.rows.find((row) => row.id === selected);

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
                {table.columns.map((column) => <th key={column.id} scope="col" className="border-b px-3 py-2 font-medium">{column.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((row, index) => {
                const number = offset + index + 1;
                return (
                  <tr key={row.id} className="hover:bg-muted/40">
                    <th scope="row" className="border-b pl-1 text-xs font-normal tabular-nums text-muted-foreground">
                      <Button variant="ghost" size="sm" aria-label={`Open response ${number}`} onClick={() => setSelected(row.id)}>{number}</Button>
                    </th>
                    <td className="border-b px-3 py-2 tabular-nums">{dateTime(row.submittedAt)}</td>
                    {table.columns.map((column) => <td key={column.id} className="max-w-64 truncate border-b px-3 py-2" title={row.cells[column.id]}>{row.cells[column.id] || '—'}</td>)}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!table.rows.length && <p className="p-4 text-sm text-muted-foreground">No form responses on this page.</p>}
        </div>
        {(offset > 0 || table.hasMore) && (
          <div className="flex items-center justify-end gap-2 border-t px-4 py-2">
            <Button size="sm" variant="ghost" disabled={offset === 0} onClick={() => setOffset((current) => current - formResponsesPageSize)}>Previous page</Button>
            <Button size="sm" variant="ghost" disabled={!table.hasMore} onClick={() => setOffset((current) => current + formResponsesPageSize)}>Next page</Button>
          </div>
        )}
        {record && <Dialog open onOpenChange={(open) => { if (!open) setSelected(null); }}>
          <DialogContent className="max-h-[85dvh] overflow-auto">
            <DialogHeader><DialogTitle>Form response</DialogTitle><DialogDescription>{dateTime(record.submittedAt)}</DialogDescription></DialogHeader>
            <dl className="space-y-3">
              {table.columns.map((column) => <div key={column.id}><dt className="text-xs text-muted-foreground">{column.label}</dt>
                <dd className="whitespace-pre-wrap break-words text-sm">{record.cells[column.id] || '—'}</dd></div>)}
            </dl>
          </DialogContent>
        </Dialog>}
      </>}
    </section>
  );
}
