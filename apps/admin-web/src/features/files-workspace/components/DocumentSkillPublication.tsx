'use client';

import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Label, Textarea, useToast } from '@altitutor/ui';
import { workspaceRequest } from '../api/files';
import { filesWorkspaceKey } from '../constants';

type PublishedSkill = { id: string; document_revision: number; expectedSkillId: string | null; description: string; approved_at: string };
type SkillChange = { type: 'publish'; id: string; revision: number; expectedSkillId: string | null; description: string } | { type: 'revoke'; id: string };

export function DocumentSkillPublication({ noteId, revision, ready }: { noteId: string; revision: number; ready: boolean }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [description, setDescription] = useState<string>();
  const pendingPublication = useRef<{ fingerprint: string; id: string } | null>(null);
  const key = [...filesWorkspaceKey, 'skill', noteId] as const;
  const path = `/skills/${encodeURIComponent(noteId)}`;
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => workspaceRequest<{ published: PublishedSkill | null }>(path, 'GET', undefined, signal),
  });
  const change = useMutation({
    mutationFn: (value: SkillChange) => workspaceRequest<{ id: string }>(path, 'PATCH', value),
    onSuccess: () => {
      pendingPublication.current = null;
      return queryClient.invalidateQueries({ queryKey: filesWorkspaceKey });
    },
    onError: (error) => toast({ title: 'Could not change skill publication', description: error.message, variant: 'destructive' }),
  });
  if (query.isPending) return <p role="status" className="text-sm text-muted-foreground">Loading publication…</p>;
  if (query.isError) return <Button type="button" variant="outline" size="sm" onClick={() => void query.refetch()}>Retry publication status</Button>;

  const published = query.data.published;
  const currentDescription = description ?? published?.description ?? '';
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <Badge variant={published ? 'secondary' : 'outline'}>{published ? 'Published' : 'Unpublished'}</Badge>
        {published && published.document_revision !== revision && <Badge variant="outline">New draft</Badge>}
      </div>
      <Label htmlFor={`skill-description-${noteId}`}>When agents should use this skill</Label>
      <Textarea id={`skill-description-${noteId}`} maxLength={300} value={currentDescription}
        onChange={(event) => setDescription(event.target.value)} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={!ready || change.isPending || !currentDescription.trim() ||
          (published?.document_revision === revision && currentDescription.trim() === published.description)}
          onClick={() => {
            const expectedSkillId = published?.id ?? null;
            const fingerprint = JSON.stringify([revision, expectedSkillId, currentDescription.trim()]);
            if (pendingPublication.current?.fingerprint !== fingerprint) {
              pendingPublication.current = { fingerprint, id: crypto.randomUUID() };
            }
            change.mutate({ type: 'publish', id: pendingPublication.current.id, revision, expectedSkillId, description: currentDescription });
          }}>
          {published ? 'Publish revision' : 'Publish as agent skill'}
        </Button>
        {published && <Button type="button" variant="outline" size="sm" disabled={change.isPending}
          onClick={() => change.mutate({ type: 'revoke', id: published.id })}>Revoke</Button>}
      </div>
    </div>
  );
}
