'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { Download, File } from 'lucide-react';
import { getPublishedWorkspaceFileUrl, listPublishedWorkspaceFiles, publishedWorkspaceFilePath, type PublishedWorkspaceFile } from '@altitutor/shared';
import { Button } from '@altitutor/ui';
import { getSupabaseClient } from '@/shared/lib/supabase/client';

export function PublishedWorkspaceFiles() {
  const client = getSupabaseClient();
  const query = useQuery({ queryKey: ['student', 'resources', 'published-workspace-files'], queryFn: ({ signal }) => listPublishedWorkspaceFiles(client, signal) });
  const download = useMutation({ mutationFn: (file: PublishedWorkspaceFile) => getPublishedWorkspaceFileUrl(publishedWorkspaceFilePath(file.id, true)),
    onSuccess: (url) => window.location.assign(url) });
  if (!query.data?.length && !query.isError) return null;

  return <section aria-labelledby="published-workspace-files" className="space-y-3">
    <h2 id="published-workspace-files" className="text-xl font-semibold">Published files</h2>
    {query.isError && <Button variant="outline" onClick={() => void query.refetch()}>Retry loading published files</Button>}
    {download.isError && <p role="alert" className="text-sm text-destructive">{download.error.message}</p>}
    <ul className="divide-y rounded-xl border">
      {query.data?.map((file) => <li key={file.id} className="flex items-center gap-3 px-4 py-2">
        <File className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1 break-words text-sm font-medium">{file.filename}</span>
        <Button variant="ghost" size="icon" aria-label={`Download ${file.filename}`} disabled={download.isPending} onClick={() => download.mutate(file)}><Download /></Button>
      </li>)}
    </ul>
  </section>;
}
