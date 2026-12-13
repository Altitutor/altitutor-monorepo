'use client';

import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { ArrowUpRight, Copy, Download, File, FolderOpen, Link2, Pencil, Printer, RotateCcw, Trash2, X } from 'lucide-react';
import {
  Badge, Button, DialogDescription, DialogHeader,
  DropdownMenuItem, DropdownMenuSeparator, Input, SearchableSelect, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, TooltipProvider, useToast,
} from '@altitutor/ui';
import { parseExternalVideoEmbed, type Tables } from '@altitutor/shared';
import { useFolders } from '@/features/notes/api/queries';
import { OfficePrintConfirmDialog } from '@/features/office-print';
import { SubjectSelectPopover } from '@/features/subjects/components/SubjectSelectPopover';
import { topicsApi } from '@/features/topics/api';
import { AdminDialogShell } from '@/shared/components/dialog-shell';
import { AdminActionGroup } from '@/shared/components/AdminActionGroup';
import { AdminActionTooltip } from '@/shared/components/AdminActionTooltip';
import { usePanePageHeader } from '@/shared/hooks/usePanePageHeader';
import { PageActionsMenu } from '@/shared/components/PageActionsMenu';
import { EntitySidebarCard, EntitySidebarCards } from '@/shared/components/EntitySidebarCard';
import { printPdf } from '@/shared/utils/fileOperations';
import { EntityPropertiesLayout, EntityPropertiesToggle } from '@/shared/components/EntityPropertiesLayout';
import { changeWorkspaceFile, downloadWorkspaceFile, fetchWorkspaceFile, workspaceFileKey, type WorkspaceFileChange, type WorkspaceFileDetail } from '../api/files';
import { filesWorkspaceKey, workspaceFileHref, workspaceRevealFileHref } from '../constants';
import { WorkspaceShowInTopic } from './WorkspaceItemRow';
import { useWorkspaceMoves } from '../hooks/useWorkspaceMoves';

function isPdf(file: WorkspaceFileDetail['file']) {
  return file.mimetype === 'application/pdf' || /\.pdf$/i.test(file.filename ?? '');
}

function FilePreview({ detail }: { detail: WorkspaceFileDetail }) {
  const { file, previewUrl, downloadUrl, externalUrl } = detail;
  const title = file.filename || 'File';
  if (file.deleted_at) return <p className="text-sm text-muted-foreground">Restore this file to open it.</p>;
  const video = externalUrl && parseExternalVideoEmbed(externalUrl);
  if (video) return <iframe src={video.embedUrl} title={title}
    className="aspect-video w-full rounded-lg border bg-background"
    allow="accelerometer; autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen />;
  if (previewUrl && isPdf(file)) {
    return <iframe src={previewUrl} title={`Preview of ${title}`} className="h-full min-h-[28rem] w-full rounded-lg border bg-background" />;
  }
  if (previewUrl && file.mimetype?.toLowerCase().startsWith('image/')) {
    return <div className="relative min-h-72 w-full self-stretch">
      <Image src={previewUrl} fill unoptimized alt={title} className="object-contain" />
    </div>;
  }
  return (
    <div className="flex flex-col items-center gap-3 p-6 text-center text-sm text-muted-foreground">
      <File className="size-8" />
      <p>{externalUrl ? 'This item opens on its source site.' : downloadUrl ? 'Preview is unavailable for this file type.' : 'This file is currently unavailable.'}</p>
      {externalUrl && <Button asChild variant="outline"><a href={externalUrl} target="_blank" rel="noopener noreferrer">Open source <ArrowUpRight /></a></Button>}
    </div>
  );
}

function Property({ label, children }: { label: string; children: ReactNode }) {
  return <div className="grid min-w-0 grid-cols-[5rem_minmax(0,1fr)] items-center gap-3 py-1.5 text-sm">
    <span className="font-medium text-muted-foreground">{label}</span><div className="min-w-0 break-words">{children}</div>
  </div>;
}

function TopicLinks({ links, locked, change }: {
  links: WorkspaceFileDetail['links'];
  locked: boolean;
  change: (value: WorkspaceFileChange) => Promise<boolean>;
}) {
  const [linking, setLinking] = useState(false);
  const [subject, setSubject] = useState<Tables<'subjects'> | null>(null);
  const topics = useQuery({
    queryKey: ['files-workspace-subject-topics', subject?.id],
    queryFn: () => subject ? topicsApi.getTopicsBySubject(subject.id) : Promise.resolve([]),
    enabled: linking && !!subject,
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
            aria-label={`Remove internal link to ${topicName}`} onClick={() => void change({ type: 'unlink-topic', topicId: topic.id })}><X /></Button>}
        </div>;
      })}
      {!linking && <Button type="button" variant="outline" size="sm" disabled={locked} onClick={() => setLinking(true)}><Link2 />Link topic</Button>}
      {linking && <div className="grid gap-2">
        {!locked && <SubjectSelectPopover selectedSubject={subject} onSelectSubject={setSubject} placeholder="Select subject" allowClear />}
        {subject && (
          <SearchableSelect
            items={(topics.data ?? []).filter(({ id, deleted_at }) => !alreadyLinked.has(id) && !deleted_at)}
            value={null}
            onValueChange={(topic) => {
              if (topic) void change({ type: 'link-topic', topicId: topic.id, subjectId: subject.id }).then((saved) => {
                if (saved) { setLinking(false); setSubject(null); }
              });
            }}
            getItemId={(topic) => topic.id} getItemLabel={(topic) => [topic.code, topic.name].filter(Boolean).join(' ')}
            ariaLabel="Select topic" placeholder="Select topic" searchPlaceholder="Search topics…" loading={topics.isPending}
            emptyMessage={topics.isError ? 'Could not load topics' : 'No available topics'} disabled={locked} fullWidth
          />
        )}
        <Button type="button" size="sm" variant="ghost" disabled={locked} onClick={() => { setLinking(false); setSubject(null); }}>Cancel</Button>
      </div>}
    </div>
  );
}

function FileProperties({ detail, busy, change }: {
  detail: WorkspaceFileDetail;
  busy: boolean;
  change: (value: WorkspaceFileChange) => Promise<boolean>;
}) {
  const { file, links, ownerName } = detail;
  const [name, setName] = useState(file.filename ?? '');
  const [editing, setEditing] = useState(false);
  const { data: folders = [] } = useFolders();
  const folder = folders.find(({ id }) => id === file.folder_id) ?? null;
  const foldersById = new Map(folders.map((item) => [item.id, item]));
  function folderTrail(item: (typeof folders)[number]) {
    const trail = [item.name];
    const visited = new Set([item.id]);
    let parent = item.parent_id ? foldersById.get(item.parent_id) : undefined;
    while (parent && !visited.has(parent.id)) {
      trail.unshift(parent.name);
      visited.add(parent.id);
      parent = parent.parent_id ? foldersById.get(parent.parent_id) : undefined;
    }
    return trail;
  }
  const folderLabel = (item: (typeof folders)[number]) => folderTrail(item).join(' / ');
  const locked = busy || !!file.deleted_at;
  return (
    <EntitySidebarCards defaultOpen={['properties', 'topics']}>
      <EntitySidebarCard value="properties" title="Properties">
        {!editing && <div className="flex justify-end"><Button type="button" variant="ghost" size="sm" disabled={locked}
          onClick={() => { setName(file.filename ?? ''); setEditing(true); }}><Pencil />Edit</Button></div>}
        <Property label="Name">
          {editing ? <form className="flex items-center gap-2" onSubmit={(event) => {
            event.preventDefault();
            if (name.trim() && name.trim() !== file.filename) void change({ type: 'rename', name: name.trim() });
          }}>
            <Input aria-label="File name" value={name} onChange={(event) => setName(event.target.value)} disabled={locked} maxLength={255} />
            <Button type="submit" size="sm" variant="outline" disabled={locked || !name.trim() || name.trim() === file.filename}>Save</Button>
          </form> : (file.filename || 'File')}
        </Property>
        <Property label="Folder">
          {editing ? <SearchableSelect items={[...folders].sort((first, second) => folderLabel(first).localeCompare(folderLabel(second)))} value={folder}
            onValueChange={(next) => void change({ type: 'move', folderId: next?.id ?? null, expectedFolderId: file.folder_id })}
            getItemId={(item) => item.id} getItemLabel={folderLabel}
            renderItem={(item) => <span className="truncate" style={{ paddingInlineStart: Math.min(folderTrail(item).length - 1, 5) * 12 }}>{item.name}</span>}
            allowClear clearLabel="Files root" disabled={locked} ariaLabel="Folder" placeholder="Files root" searchPlaceholder="Search folders…" fullWidth />
            : folder ? folderLabel(folder) : 'Files root'}
        </Property>
        {editing && <p className="text-xs text-muted-foreground">{file.managed_upload
          ? 'Published uploads appear in all students’ Resources.'
          : 'Published teaching files appear in Resources for students with access to the linked subject.'}</p>}
        <Property label="Visibility">
          {editing ? <Select value={file.student_published ? 'published' : 'private'} disabled={locked} onValueChange={(next) => {
            void change({ type: 'set-publication', published: next === 'published', expectedPublished: !!file.student_published });
          }}>
            <SelectTrigger aria-label="Visibility"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="private">Private</SelectItem><SelectItem value="published">Published</SelectItem></SelectContent>
          </Select> : <Badge variant={file.student_published ? 'secondary' : 'outline'}>{file.student_published ? 'Published' : 'Private'}</Badge>}
        </Property>
        {ownerName && <Property label="Uploaded by"><p className="text-sm text-muted-foreground">{ownerName}</p></Property>}
        {file.size_bytes !== null && <Property label="Size">
          <p className="text-sm text-muted-foreground">{file.size_bytes < 1024 ? `${file.size_bytes} B`
            : `${(file.size_bytes / 1024).toLocaleString(undefined, { maximumFractionDigits: 1 })} KB`}</p>
        </Property>}
        {editing && <div className="flex justify-end pt-2"><Button type="button" size="sm" variant="outline" disabled={locked} onClick={() => setEditing(false)}>Done</Button></div>}
      </EntitySidebarCard>
      <EntitySidebarCard value="topics" title="Topics">
        <TopicLinks links={links} locked={locked} change={change} />
      </EntitySidebarCard>
    </EntitySidebarCards>
  );
}

export function useWorkspaceFile(id: string | null) {
  return useQuery({
    queryKey: workspaceFileKey(id ?? ''),
    queryFn: ({ signal }) => fetchWorkspaceFile(id ?? '', signal),
    staleTime: 60_000,
    enabled: !!id,
  });
}

export function FileWorkspaceDetail({ id, query, onClose, fromTopic, onEditTopicResource, showInPaneHistory }: {
  id: string;
  query: UseQueryResult<WorkspaceFileDetail>;
  onClose: () => void;
  fromTopic?: boolean;
  onEditTopicResource?: () => void;
  showInPaneHistory?: boolean;
}) {
  const cache = useQueryClient();
  const { toast } = useToast();
  const move = useWorkspaceMoves();
  const [printOpen, setPrintOpen] = useState(false);
  const previewContent = useRef<HTMLDivElement>(null);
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
  const paneHeader = usePanePageHeader({ title: showInPaneHistory ? detail?.file.filename ?? undefined : undefined });
  const printable = !!detail && !detail.file.deleted_at && !!detail.downloadUrl && isPdf(detail.file);
  const pdfPreviewUrl = printable ? detail.previewUrl : null;
  const shortcuts = useEffectEvent((event: KeyboardEvent) => {
    const root = previewContent.current?.closest('[role=dialog][data-state=open]');
    if (!root || printOpen || event.defaultPrevented || event.repeat || event.isComposing || event.altKey || event.shiftKey
      || (event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable=true],[role=combobox],[role=menu][data-state=open]'))) return;
    const activeDialog = [...root.ownerDocument.querySelectorAll('[role=dialog][data-state=open],[role=alertdialog][data-state=open]')].at(-1);
    if (activeDialog !== root) return;
    if (event.ctrlKey || event.metaKey) {
      if (event.key.toLowerCase() === 'p' && pdfPreviewUrl) {
        event.preventDefault();
        event.stopPropagation();
        printPdf(pdfPreviewUrl);
      }
      return;
    }
    if (event.key.toLowerCase() === 'p' && printable) {
      event.preventDefault();
      event.stopPropagation();
      setPrintOpen(true);
    }
    if (event.key.toLowerCase() === 'm') {
      const menu = root.querySelector<HTMLButtonElement>('[data-shortcut-menu]');
      if (!menu) return;
      event.preventDefault();
      menu.focus();
      menu.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    }
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => shortcuts(event);
    document.addEventListener('keydown', listener, true);
    return () => document.removeEventListener('keydown', listener, true);
  }, []);
  return (
    <>
      {showInPaneHistory && paneHeader}
      <AdminDialogShell open onClose={onClose} title={title} hideHeader showExpand={false}
        contentClassName="h-[85dvh] sm:h-[82dvh] sm:w-[calc(100%_-_2rem)] md:max-w-6xl"
        bodyClassName="flex min-h-0 flex-1 flex-col p-0" dialogContentProps={{ hideCloseButton: true, primaryShortcut: false }}>
        <DialogDescription className="sr-only">Preview and manage this file.</DialogDescription>
        <div ref={previewContent} className="flex min-h-0 flex-1 flex-col">
        <EntityPropertiesLayout id={`workspace-file-properties-${id}`} narrowAt={890}
          sidebar={detail && <FileProperties key={id} detail={detail} busy={mutation.isPending || placement.isPending} change={async (operation) => {
            if (operation.type === 'move') return placement.mutateAsync({ folderId: operation.folderId, previous: detail.file.folder_id });
            return mutation.mutateAsync(operation).then(() => true, () => false);
          }} />}
          header={
              <TooltipProvider delayDuration={200}>
                <DialogHeader className="flex min-w-0 shrink-0 flex-row items-center justify-between gap-3 space-y-0 border-b px-4 py-3">
                  <div className="flex min-w-0 items-center gap-2">
                    <AdminActionTooltip label="Close file preview">
                      <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0 rounded-full" aria-label="Close file preview" onClick={onClose}>
                        <X className="size-4" />
                      </Button>
                    </AdminActionTooltip>
                    <span className="min-w-0 truncate text-base font-semibold" aria-hidden title={title}>{title}</span>
                  </div>
                  {detail && <div className="shrink-0">
                    <AdminActionGroup label="File controls">
                      {detail.downloadUrl && <AdminActionTooltip label="Download file">
                        <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Download file" disabled={download.isPending}
                          onClick={() => download.mutate()}><Download className="size-4" /></Button>
                      </AdminActionTooltip>}
                      {printable && <AdminActionTooltip label="Office Print" shortcut="P">
                        <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Office Print" aria-keyshortcuts="P"
                          onClick={() => setPrintOpen(true)}><Printer className="size-4" /></Button>
                      </AdminActionTooltip>}
                      <PageActionsMenu label="File actions" showTooltip>
                          {detail.downloadUrl && <DropdownMenuItem disabled={download.isPending} onSelect={() => download.mutate()}>
                            <Download className="size-4" />Download
                          </DropdownMenuItem>}
                          {detail.externalUrl && <DropdownMenuItem asChild>
                            <a href={detail.externalUrl} target="_blank" rel="noopener noreferrer"><ArrowUpRight />Open source</a>
                          </DropdownMenuItem>}
                          {pdfPreviewUrl && <DropdownMenuItem onSelect={() => printPdf(pdfPreviewUrl)}>
                            <Printer className="size-4" />Print from browser
                          </DropdownMenuItem>}
                          {printable && <DropdownMenuItem onSelect={() => setPrintOpen(true)}>
                            <Printer className="size-4" />Office Print
                          </DropdownMenuItem>}
                          <DropdownMenuItem onSelect={() => void navigator.clipboard.writeText(new URL(workspaceFileHref(id), window.location.origin).href)
                            .then(() => toast({ title: 'Link copied' }), () => toast({ title: 'Could not copy the link', variant: 'destructive' }))}>
                            <Copy className="size-4" />Copy link
                          </DropdownMenuItem>
                          {fromTopic && <DropdownMenuItem asChild>
                            <Link href={workspaceRevealFileHref(id, detail.file.folder_id, !!detail.file.deleted_at)}>
                              <FolderOpen />Show in Files
                            </Link>
                          </DropdownMenuItem>}
                          {!fromTopic && <WorkspaceShowInTopic topics={detail.links.map(({ topics }) => ({
                            id: topics.id, name: topics.name ?? 'Topic', subjectId: topics.subject_id ?? undefined,
                          }))} />}
                          {onEditTopicResource && <DropdownMenuItem onSelect={onEditTopicResource}><Pencil />Edit topic resource</DropdownMenuItem>}
                          {(detail.file.deleted_at || !detail.hasTeachingLinks) && <>
                            <DropdownMenuSeparator />
                            {detail.file.deleted_at ? <DropdownMenuItem disabled={mutation.isPending} onSelect={() => mutation.mutate({ type: 'restore' })}>
                              <RotateCcw className="size-4" />Restore file
                            </DropdownMenuItem> : <DropdownMenuItem className="text-destructive focus:text-destructive" disabled={mutation.isPending || placement.isPending}
                              onSelect={() => mutation.mutate({ type: 'trash' })}>
                              <Trash2 className="size-4" />Move to trash
                            </DropdownMenuItem>}
                          </>}
                      </PageActionsMenu>
                      <EntityPropertiesToggle className="size-8" showTooltip />
                    </AdminActionGroup>
                  </div>}
                </DialogHeader>
              </TooltipProvider>
        }>
        {query.isPending && <p role="status" className="p-6 text-sm text-muted-foreground">Loading file…</p>}
        {query.isError && <div className="space-y-3 p-6"><p role="alert">{query.error.message}</p>
          <Button variant="outline" onClick={() => void query.refetch()}>Retry</Button></div>}
        {detail && <section aria-label="File preview" className="flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-auto bg-muted/25 p-4">
            <FilePreview detail={detail} />
        </section>}
        </EntityPropertiesLayout>
        </div>
      </AdminDialogShell>
      {printable && <OfficePrintConfirmDialog open={printOpen} onOpenChange={setPrintOpen} fileId={id} filename={title} />}
    </>
  );
}
