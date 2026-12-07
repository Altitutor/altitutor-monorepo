'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { File } from 'lucide-react';
import { Button, SearchableSelect, useToast } from '@altitutor/ui';
import { getSupabaseClient } from '@/shared/lib/supabase/client';
import { changeWorkspaceFile } from '../api/files';
import { filesWorkspaceKey } from '../constants';
import { FileWorkspaceDetail, useWorkspaceFile } from './FileWorkspaceDetail';

export function WorkspaceTopicFiles({ topicId, subjectId }: { topicId: string; subjectId: string }) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [previewId, setPreviewId] = useState<string | null>(null);
  const preview = useWorkspaceFile(previewId);
  const cache = useQueryClient();
  const { toast } = useToast();

  const links = useQuery({
    queryKey: [...filesWorkspaceKey, 'topic', topicId],
    queryFn: async ({ signal }) => {
      const { data, error } = await getSupabaseClient().from('workspace_file_topics')
        .select('file_id,files!inner(filename)').eq('topic_id', topicId)
        .is('files.deleted_at', null).order('file_id').abortSignal(signal);
      if (error) throw new Error(error.message);
      return data;
    },
  });
  const candidates = useQuery({
    queryKey: [...filesWorkspaceKey, 'link-candidates', search.trim()],
    enabled: pickerOpen,
    queryFn: async ({ signal }) => {
      let query = getSupabaseClient().from('vadmin_workspace_files').select('id,filename').is('deleted_at', null);
      const term = search.trim();
      if (term) query = query.ilike('filename', `%${term.replace(/[\\%_]/g, '\\$&')}%`);
      const { data, error } = await query.order('filename').limit(50).abortSignal(signal);
      if (error) throw new Error(error.message);
      return data.flatMap(({ id, filename }) => id && filename ? [{ id, filename }] : []);
    },
  });
  const linkFile = useMutation({
    mutationFn: (fileId: string) => changeWorkspaceFile(fileId, { type: 'link-topic', topicId, subjectId }),
    onSuccess: () => cache.invalidateQueries({ queryKey: filesWorkspaceKey }),
    onError: (error) => toast({ title: 'Could not link the file', description: error.message, variant: 'destructive' }),
  });
  const linked = new Set(links.data?.map(({ file_id }) => file_id));
  return (
    <div className="mt-4 space-y-2">
      <h4 className="text-sm font-medium">Internal file links</h4>
      {links.isError && <p className="text-sm text-destructive">Could not load internal file links.</p>}
      {links.data?.length ? (
        <ul className="space-y-2">
          {links.data.map(({ file_id, files }) => <li key={file_id}>
            <Button type="button" variant="ghost" size="sm" onClick={() => setPreviewId(file_id)}>
              <File className="size-4" />{files.filename}
            </Button>
          </li>)}
        </ul>
      ) : null}
      <SearchableSelect items={(candidates.data ?? []).filter(({ id }) => !linked.has(id))}
        value={null} onValueChange={(candidate) => { if (candidate) linkFile.mutate(candidate.id); }}
        getItemId={(candidate) => candidate.id} getItemLabel={(candidate) => candidate.filename}
        open={pickerOpen} onOpenChange={setPickerOpen} onSearchChange={setSearch}
        placeholder="Link existing file" ariaLabel="Link existing file" searchPlaceholder="Search by filename…"
        loading={candidates.isFetching} disabled={linkFile.isPending}
        emptyMessage={candidates.isError ? 'Could not load files' : 'No matching files'} />
      {previewId && <FileWorkspaceDetail key={previewId} id={previewId} query={preview} fromTopic onClose={() => setPreviewId(null)} />}
    </div>
  );
}
