'use client';

import { useState, type ReactNode } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, Copy, Download, File, Printer, RotateCcw, Trash2, X } from 'lucide-react';
import {
  Badge, Button, Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle,
  DropdownMenuItem, DropdownMenuSeparator, Input, Label, SearchableSelect, useToast,
} from '@altitutor/ui';
import type { Tables } from '@altitutor/shared';
import { useFolders } from '@/features/notes/api/queries';
import { OfficePrintConfirmDialog } from '@/features/office-print';
import { SubjectSelectPopover } from '@/features/subjects/components/SubjectSelectPopover';
import { topicsApi } from '@/features/topics/api';
import { PageActionsMenu } from '@/shared/components/PageActionsMenu';
import { EntitySidebarCard, EntitySidebarCards } from '@/shared/components/EntitySidebarCard';
import { changeWorkspaceFile, downloadWorkspaceFile, fetchWorkspaceFile, workspaceFileKey, type WorkspaceFileChange, type WorkspaceFileDetail } from '../api/files';
import { filesWorkspaceKey, workspaceFileHref } from '../constants';
import { useWorkspaceMoves } from '../hooks/useWorkspaceMoves';

function FilePreview({ detail, onDownload, downloading }: { detail: WorkspaceFileDetail; onDownload: () => void; downloading: boolean }) {
  const { file, previewUrl, downloadUrl, externalUrl } = detail;
  const title = file.filename || 'File';
  if (file.deleted_at) return <p className="text-sm text-muted-foreground">Restore this file to open it.</p>;
  if (previewUrl && file.mimetype === 'application/pdf') {
    return <iframe src={previewUrl} title={`Preview of ${title}`} className="h-full min-h-[28rem] w-full rounded-lg border bg-background" />;
  }
  if (previewUrl && /^image\/(png|jpeg|gif|webp|avif)$/i.test(file.mimetype ?? '')) {
    return <div className="relative min-h-72 w-full self-stretch">
      <Image src={previewUrl} fill unoptimized alt={title} className="object-contain" />
    </div>;
  }
  return (
    <div className="flex flex-col items-center gap-3 p-6 text-center text-sm text-muted-foreground">
      <File className="size-8" />
      <p>{externalUrl ? 'This item opens on its source site.' : downloadUrl ? 'Preview is unavailable for this file type.' : 'This file is currently unavailable.'}</p>
      {downloadUrl && <Button variant="outline" onClick={onDownload} disabled={downloading}>{downloading ? 'Preparing download…' : 'Download file'}</Button>}
      {externalUrl && <Button asChild variant="outline"><a href={externalUrl} target="_blank" rel="noopener noreferrer">Open source <ArrowUpRight /></a></Button>}
    </div>
  );
}

function Property({ label, children }: { label: string; children: ReactNode }) {
  return <div className="grid min-w-0 gap-1.5"><p className="text-sm font-medium">{label}</p>{children}</div>;
}

function TopicLinks({ links, locked, change }: {
  links: WorkspaceFileDetail['links'];
  locked: boolean;
  change: (value: WorkspaceFileChange) => void;
}) {
  const [subject, setSubject] = useState<Tables<'subjects'> | null>(null);
  const topics = useQuery({
    queryKey: ['files-workspace-subject-topics', subject?.id],
    queryFn: () => subject ? topicsApi.getTopicsBySubject(subject.id) : Promise.resolve([]),
    enabled: !!subject && !locked,
  });
  const alreadyLinked = new Set(links.map(({ topic_id }) => topic_id));

  return (
    <div className="space-y-3">
      {!links.length && <p className="text-sm text-muted-foreground">No linked topics.</p>}
      {links.map(({ topics: topic, teaching, internal }) => {
        const subjectName = topic.subjects?.short_name || topic.subjects?.long_name || topic.subjects?.name || 'Subject';
        const topicName = [topic.code, topic.name].filter(Boolean).join(' ');
        return <div className="flex min-w-0 items-start gap-1 rounded-md border p-2" key={topic.id}>
          <div className="min-w-0 flex-1 space-y-1">
            <Link title="Open linked Subject" aria-label={`Open linked Subject ${subjectName}`} href={`/subjects/${topic.subject_id}`} className="flex items-center gap-1 text-xs text-muted-foreground hover:underline">
              <span className="truncate">{subjectName}</span><ArrowUpRight className="size-3 shrink-0" />
            </Link>
            <Link title="Open linked Topic" aria-label={`Open linked Topic ${topicName}`} href={`/subjects/${topic.subject_id}/topics/${topic.id}`} className="flex items-center gap-1 text-sm font-medium hover:underline">
              <span className="truncate">{topicName}</span><ArrowUpRight className="size-3 shrink-0" />
            </Link>
          </div>
          {teaching && <Badge variant="secondary">Teaching</Badge>}
          {internal && <Button variant="ghost" size="icon" className="size-7 shrink-0" disabled={locked}
            aria-label={`Remove internal link to ${topicName}`} onClick={() => change({ type: 'unlink-topic', topicId: topic.id })}><X /></Button>}
        </div>;
      })}
      {!locked && <div className="grid gap-2">
        <SubjectSelectPopover selectedSubject={subject} onSelectSubject={setSubject} placeholder="Select subject" allowClear />
        {subject && (
          <SearchableSelect
            items={(topics.data ?? []).filter(({ id, deleted_at }) => !alreadyLinked.has(id) && !deleted_at)}
            value={null}
            onValueChange={(topic) => { if (topic) change({ type: 'link-topic', topicId: topic.id, subjectId: subject.id }); }}
            getItemId={(topic) => topic.id} getItemLabel={(topic) => [topic.code, topic.name].filter(Boolean).join(' ')}
            ariaLabel="Select topic" placeholder="Select topic" searchPlaceholder="Search topics…" loading={topics.isPending}
            emptyMessage={topics.isError ? 'Could not load topics' : 'No available topics'} fullWidth
          />
        )}
      </div>}
    </div>
  );
}

function FileProperties({ detail, busy, change }: {
  detail: WorkspaceFileDetail;
  busy: boolean;
  change: (value: WorkspaceFileChange) => void;
}) {
  const { file, links, ownerName, hasTeachingLinks } = detail;
  const [name, setName] = useState(file.filename ?? '');
  const { data: folders = [] } = useFolders();
  const folder = folders.find(({ id }) => id === file.folder_id) ?? null;
  const locked = busy || !!file.deleted_at;
  return (
    <EntitySidebarCards defaultOpen={['properties', 'topics']}>
      <EntitySidebarCard value="properties" title="Properties" contentClassName="space-y-4">
        <form className="space-y-1.5" onSubmit={(event) => {
          event.preventDefault();
          if (name.trim() && name.trim() !== file.filename) change({ type: 'rename', name: name.trim() });
        }}>
          <Label htmlFor="workspace-file-name">Name</Label>
          <div className="flex gap-2">
            <Input id="workspace-file-name" value={name} onChange={(event) => setName(event.target.value)} disabled={locked} maxLength={255} />
            <Button type="submit" size="sm" variant="outline" disabled={locked || !name.trim() || name.trim() === file.filename}>Save</Button>
          </div>
        </form>
        <Property label="Folder">
          <SearchableSelect items={folders} value={folder}
            onValueChange={(next) => change({ type: 'move', folderId: next?.id ?? null })}
            getItemId={(item) => item.id} getItemLabel={(item) => item.name}
            allowClear clearLabel="Files root" disabled={locked} ariaLabel="Folder" placeholder="Files root" searchPlaceholder="Search folders…" fullWidth />
        </Property>
        <Property label="Publication">
          <div><Badge variant={file.teaching_resource ? 'secondary' : 'outline'}>
            {file.teaching_resource ? 'Published teaching resource' : hasTeachingLinks ? 'Teaching links retained' : 'Internal'}
          </Badge></div>
        </Property>
        <Property label="Access">
          <p className="text-sm text-muted-foreground">{file.teaching_resource ? 'AdminStaff and authorised teaching-resource readers' : 'AdminStaff only'}</p>
        </Property>
        {ownerName && <Property label="Uploaded by"><p className="text-sm text-muted-foreground">{ownerName}</p></Property>}
        {file.size_bytes !== null && <Property label="Size">
          <p className="text-sm text-muted-foreground">{file.size_bytes < 1024 ? `${file.size_bytes} B`
            : `${(file.size_bytes / 1024).toLocaleString(undefined, { maximumFractionDigits: 1 })} KB`}</p>
        </Property>}
      </EntitySidebarCard>
      <EntitySidebarCard value="topics" title="Topics">
        <TopicLinks links={links} locked={locked} change={change} />
      </EntitySidebarCard>
    </EntitySidebarCards>
  );
}

export function FileWorkspaceDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const cache = useQueryClient();
  const { toast } = useToast();
  const move = useWorkspaceMoves();
  const [printOpen, setPrintOpen] = useState(false);
  const query = useQuery({ queryKey: workspaceFileKey(id), queryFn: ({ signal }) => fetchWorkspaceFile(id, signal), staleTime: 60_000 });
  const mutation = useMutation({
    mutationFn: (change: WorkspaceFileChange) => changeWorkspaceFile(id, change),
    onSuccess: () => cache.invalidateQueries({ queryKey: filesWorkspaceKey }),
    onError: (error) => toast({ title: 'Could not update the file', description: error.message, variant: 'destructive' }),
  });
  const placement = useMutation({
    mutationFn: ({ folderId, previous }: { folderId: string | null; previous: string | null }) =>
      move({ id, kind: 'file', folderId: previous }, folderId),
  });
  const download = useMutation({
    mutationFn: () => downloadWorkspaceFile(id),
    onError: (error) => toast({ title: 'Could not download the file', description: error.message, variant: 'destructive' }),
  });
  const detail = query.data;
  const title = detail?.file.filename || 'File preview';
  const printable = !!detail && !detail.file.deleted_at && !!detail.downloadUrl && (detail.file.mimetype === 'application/pdf' || /\.pdf$/i.test(title));
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent hideCloseButton primaryShortcut={false} className="flex flex-col gap-0 overflow-hidden p-0 sm:h-[82dvh] sm:w-[calc(100%_-_2rem)] sm:max-w-6xl">
        <DialogHeader className="flex min-w-0 shrink-0 flex-row items-center justify-between gap-3 space-y-0 border-b px-4 py-3">
          <DialogTitle className="min-w-0 truncate text-base" title={title}>{title}</DialogTitle>
          <DialogDescription className="sr-only">Preview and manage this file.</DialogDescription>
          <div className="flex shrink-0 items-center gap-2">
            {detail && <PageActionsMenu label="File actions">
              {detail.downloadUrl && <DropdownMenuItem disabled={download.isPending} onSelect={() => download.mutate()}>
                <Download className="size-4" />Download
              </DropdownMenuItem>}
              {printable && <DropdownMenuItem onSelect={() => setPrintOpen(true)}>
                <Printer className="size-4" />Office Print
              </DropdownMenuItem>}
              <DropdownMenuItem onSelect={() => void navigator.clipboard.writeText(new URL(workspaceFileHref(id), window.location.origin).href)
                .then(() => toast({ title: 'Link copied' }), () => toast({ title: 'Could not copy the link', variant: 'destructive' }))}>
                <Copy className="size-4" />Copy link
              </DropdownMenuItem>
              {(detail.file.deleted_at || !detail.hasTeachingLinks) && <>
                <DropdownMenuSeparator />
                {detail.file.deleted_at ? <DropdownMenuItem disabled={mutation.isPending} onSelect={() => mutation.mutate({ type: 'restore' })}>
                  <RotateCcw className="size-4" />Restore file
                </DropdownMenuItem> : <DropdownMenuItem className="text-destructive focus:text-destructive" disabled={mutation.isPending || placement.isPending}
                  onSelect={() => mutation.mutate({ type: 'trash' })}>
                  <Trash2 className="size-4" />Move to trash
                </DropdownMenuItem>}
              </>}
            </PageActionsMenu>}
            <DialogClose asChild>
              <Button type="button" variant="ghost" size="icon" className="size-8 rounded-full" aria-label="Close file preview">
                <X className="size-4" />
              </Button>
            </DialogClose>
          </div>
        </DialogHeader>
        {query.isPending && <p role="status" className="p-6 text-sm text-muted-foreground">Loading file…</p>}
        {query.isError && <div className="space-y-3 p-6"><p role="alert">{query.error.message}</p>
          <Button variant="outline" onClick={() => void query.refetch()}>Retry</Button></div>}
        {detail && <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[minmax(0,1fr)_minmax(19rem,23rem)]">
          <section aria-label="File preview" className="flex min-h-72 min-w-0 items-center justify-center bg-muted/25 p-4 lg:border-r">
            <FilePreview detail={detail} onDownload={download.mutate} downloading={download.isPending} />
          </section>
          <aside aria-label="File properties" className="min-h-0 min-w-0 lg:overflow-y-auto">
            <FileProperties key={`${id}:${title}`} detail={detail} busy={mutation.isPending || placement.isPending} change={(operation) => {
              if (operation.type === 'move') placement.mutate({ folderId: operation.folderId, previous: detail.file.folder_id });
              else mutation.mutate(operation);
            }} />
          </aside>
        </div>}
      </DialogContent>
      {printable && <OfficePrintConfirmDialog open={printOpen} onOpenChange={setPrintOpen} fileId={id} filename={title} />}
    </Dialog>
  );
}
