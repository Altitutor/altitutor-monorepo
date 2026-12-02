'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter as useNextRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, FileText, Folder as FolderIcon, FolderPlus, Plus, Upload } from 'lucide-react';
import {
  Button, DataTableToolbar, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, Input,
} from '@altitutor/ui';
import { useFolders } from '@/features/notes/api/queries';
import { useCreateFolder } from '@/features/notes/hooks/useNoteMutations';
import { createDatabase } from '@/features/workspace-databases/api';
import { createWorkbook } from '@/features/spreadsheets/api';
import { AdminPageActions } from '@/shared/components/AdminPageActions';
import { AdminPageActionButton } from '@/shared/components/admin-page-action-button';
import { requestPane } from '@/shared/components/pane-workspace/pane-routing';
import { NewDocumentDialog } from '@/shared/shortcuts/NewDocumentDialog';
import { usePaneNavigation } from '@/shared/hooks/usePaneNavigation';
import { useUrlQueryParam } from '@/shared/hooks/useUrlQueryParam';
import { useSupabaseRealtimeInvalidation } from '@/shared/hooks/useSupabaseRealtimeInvalidation';
import { defaultWorkspaceSort, fetchWorkspaceFile, uploadWorkspaceFile, workspaceFileKey, workspacePageSize, type WorkspaceItem } from '../api/files';
import { filesWorkspaceKey, workspaceFolderHref } from '../constants';
import { useWorkspaceDrag } from '../hooks/useWorkspaceDrag';
import { useWorkspaceMoves } from '../hooks/useWorkspaceMoves';
import { FileWorkspaceDetail } from './FileWorkspaceDetail';
import { itemPresentation } from './WorkspaceItemRow';
import { WorkspaceRows } from './WorkspaceRows';

const nativeCreateKinds = ['database', 'workbook'] as const;
type NativeCreateKind = typeof nativeCreateKinds[number];
const noFolders = [] as const;
const dropHighlight = 'data-[drop-active=true]:bg-muted data-[drop-active=true]:ring-2 data-[drop-active=true]:ring-inset data-[drop-active=true]:ring-primary/60';

type PendingUpload = { id: string; file: File; folderId: string | null; progress: number; error?: string };

export function FilesWorkspace({ folderId: listingFolderId = null, linkedFileId }: {
  folderId?: string | null;
  linkedFileId?: string;
}) {
  const { data: allFolders = noFolders, isPending: foldersPending, isError: foldersError, refetch: refetchFolders } = useFolders();
  const folders = useMemo(() => allFolders.filter(({ deleted_at }) => !deleted_at), [allFolders]);
  const cache = useQueryClient();
  const { router, pathname, searchParams } = usePaneNavigation();
  const nextRouter = useNextRouter();
  const previewId = linkedFileId ?? searchParams.get('preview');
  const preview = useQuery({
    queryKey: workspaceFileKey(previewId ?? ''),
    queryFn: ({ signal }) => fetchWorkspaceFile(previewId ?? '', signal),
    staleTime: 60_000,
    enabled: !!previewId,
  });
  const folderId = linkedFileId ? preview.data?.file.folder_id ?? null : listingFolderId;
  const linkedFileTrashed = !!linkedFileId && !!preview.data?.file.deleted_at;
  useSupabaseRealtimeInvalidation({ table: 'forms', queryKey: filesWorkspaceKey });
  const createFolder = useCreateFolder();
  const move = useWorkspaceMoves();
  const drag = useWorkspaceDrag(folders, move);
  const [dialog, setDialog] = useState<'document' | 'folder' | null>(null);
  const [nativeDraft, setNativeDraft] = useState<{ kind: NativeCreateKind; id: string; requestId: string } | null>(null);
  const [nativeName, setNativeName] = useState('');
  const [creatingNative, setCreatingNative] = useState(false);
  const [nativeError, setNativeError] = useState<string | null>(null);
  const [folderName, setFolderName] = useState('');
  const [search, setSearch] = useUrlQueryParam('search');
  const [layout, setLayout] = useUrlQueryParam('layout', 'list');
  const [trashParam, setTrash] = useUrlQueryParam('trash');
  const [sort, setSort] = useState(defaultWorkspaceSort);
  const [searchTerm, setSearchTerm] = useState(search.trim());
  const [pendingUploads, setPendingUploads] = useState<PendingUpload[]>([]);
  const uploadInput = useRef<HTMLInputElement>(null);
  const trash = trashParam === 'true' || linkedFileTrashed;
  const folder = folders.find(({ id }) => id === folderId);
  const nativeLabel = nativeDraft ? itemPresentation[nativeDraft.kind].label : '';

  useSupabaseRealtimeInvalidation({ table: 'notes_documents', queryKey: filesWorkspaceKey });
  useEffect(() => {
    const timer = window.setTimeout(() => setSearchTerm(search.trim()), 200);
    return () => window.clearTimeout(timer);
  }, [search]);

  function open(item: WorkspaceItem) {
    if (item.kind !== 'file') {
      router.push(itemPresentation[item.kind].href(item.id));
      return;
    }
    const query = new URLSearchParams(searchParams.toString());
    query.set('preview', item.id);
    router.push(`${pathname}?${query}`, { scroll: false });
  }

  function closePreview() {
    const query = new URLSearchParams(searchParams.toString());
    query.delete('preview');
    if (linkedFileTrashed) query.set('trash', 'true');
    const destination = foldersPending || foldersError || folder ? folderId : null;
    const target = linkedFileId ? workspaceFolderHref(destination) : pathname;
    const href = query.size ? `${target}?${query}` : target;
    if (!requestPane('replace', href, 'primary')) nextRouter.replace(href, { scroll: false });
  }

  async function upload(pending: PendingUpload) {
    const update = (patch: Partial<PendingUpload>) => setPendingUploads((current) =>
      current.map((item) => item.id === pending.id ? { ...item, ...patch } : item));
    update({ progress: 0, error: undefined });
    try {
      await uploadWorkspaceFile(pending.id, pending.file, pending.folderId, (progress) => update({ progress }));
      setPendingUploads((current) => current.filter((item) => item.id !== pending.id));
      await cache.invalidateQueries({ queryKey: filesWorkspaceKey });
    } catch (error) {
      update({ error: error instanceof Error ? error.message : 'Could not upload the file.' });
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <AdminPageActions>
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <AdminPageActionButton icon={<Plus />} trailingIcon={<ChevronDown className="size-3.5" />} compact={false} createShortcut label="New" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="[&_[role=menuitem]]:gap-2 [&_svg]:size-4 [&_svg]:shrink-0">
            <DropdownMenuItem onSelect={() => uploadInput.current?.click()}><Upload />Upload files</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setDialog('folder')}><FolderPlus />New folder</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setDialog('document')}><FileText />Create document</DropdownMenuItem>
            {nativeCreateKinds.map((kind) => {
              const { icon: Icon, label } = itemPresentation[kind];
              return <DropdownMenuItem key={kind} onSelect={() => {
                setNativeName('');
                setNativeError(null);
                setNativeDraft({ kind, id: crypto.randomUUID(), requestId: crypto.randomUUID() });
              }}><Icon />Create {label.toLowerCase()}</DropdownMenuItem>;
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      </AdminPageActions>
      <input ref={uploadInput} type="file" multiple aria-label="Upload files" className="sr-only" tabIndex={-1} onChange={(event) => {
        const selected = Array.from(event.currentTarget.files ?? []).map((file) => ({ id: crypto.randomUUID(), file, folderId, progress: 0 }));
        event.currentTarget.value = '';
        setPendingUploads((current) => [...current, ...selected]);
        void (async () => { for (const item of selected) await upload(item); })();
      }} />
      <div className="shrink-0 px-4 py-2" data-pane-toolbar>
        <DataTableToolbar
          viewTarget="files-workspace" searchPlaceholder="Search files and topics…"
          view={{
            value: layout, options: [{ value: 'list', label: 'List' }, { value: 'grid', label: 'Grid' }], onChange: setLayout,
            onPresetApply: (settings) => {
              setLayout(settings.layout === 'grid' ? 'grid' : 'list');
              setSort({ field: settings.sortBy === 'updated_at' ? 'updated_at' : 'name', direction: settings.sortDirection });
            },
          }}
          state={{ search, sortBy: sort.field, sortDirection: sort.direction, filters: {}, groupBy: null, page: 1, pageSize: workspacePageSize, visibleColumns: [] }}
          sortOptions={[{ key: 'name', label: 'Name' }, { key: 'updated_at', label: 'Last updated' }]}
          onSearchChange={setSearch} onSortChange={(field, direction) => setSort({ field: field === 'updated_at' ? field : 'name', direction })}
          onFiltersChange={() => {}} onGroupByChange={() => {}} onVisibleColumnsChange={() => {}} onQuickFilterApply={() => {}}
          onReset={() => { setSearch(''); setSort(defaultWorkspaceSort); }}
          filterFooter={<Button variant="ghost" size="sm" onClick={() => setTrash(trash ? '' : 'true')}>{trash ? 'Back to files' : 'View trash'}</Button>}
          showDeletedActive={trash} onClearShowDeleted={() => setTrash('')}
        />
      </div>
      {drag.dragging && folderId && !trash && <div aria-label="Drop in Files root"
        className={`mx-4 mb-2 flex shrink-0 items-center gap-2 rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground ${dropHighlight}`}
        {...drag.dropProps(null)}>
        <FolderIcon className="size-4" />Files root
      </div>}
      {pendingUploads.length > 0 && <ul aria-label="Uploads" className="space-y-2 border-b px-4 pb-3">
        {pendingUploads.map((item) => <li key={item.id} className="flex flex-wrap items-center gap-2 text-sm">
          <span className="max-w-64 truncate">{item.file.name}</span>
          {item.error ? <><span role="alert" className="text-destructive">{item.error}</span>
            <Button size="sm" variant="ghost" onClick={() => void upload(item)}>Retry</Button>
            <Button size="sm" variant="ghost" onClick={() => setPendingUploads((current) => current.filter(({ id }) => id !== item.id))}>Dismiss</Button></>
            : <progress aria-label={`Uploading ${item.file.name}`} max={100} value={item.progress} />}
        </li>)}
      </ul>}
      <div className={`min-h-0 min-w-0 flex-1 overflow-y-auto px-4 pb-4 ${dropHighlight}`}
        {...(!trash && drag.dropProps(folderId))}>
        {foldersError ? <Button variant="outline" onClick={() => void refetchFolders()}>Retry loading folders</Button>
          : foldersPending ? <p role="status" className="p-3 text-sm text-muted-foreground">Loading folders…</p>
          : folderId && !folder ? <p className="p-3 text-sm text-muted-foreground">Folder unavailable.</p>
          : <WorkspaceRows {...{ folderId, folders, sort, trash }} layout={layout === 'grid' ? 'grid' : 'list'}
              search={searchTerm} interactions={{ onOpen: open, onMove: move, drag }} ancestors={folderId ? new Set([folderId]) : undefined} />}
      </div>
      {nativeDraft && <Dialog open onOpenChange={(open) => { if (!open && !creatingNative) setNativeDraft(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New {nativeLabel.toLowerCase()}</DialogTitle>
            <DialogDescription>Create a {nativeLabel.toLowerCase()} in this folder.</DialogDescription>
          </DialogHeader>
          <form className="space-y-4" onSubmit={async (event) => {
            event.preventDefault();
            if (!nativeName.trim() || creatingNative) return;
            setCreatingNative(true);
            setNativeError(null);
            try {
              const name = nativeName.trim();
              if (nativeDraft.kind === 'database') {
                await createDatabase({ id: nativeDraft.id, requestId: nativeDraft.requestId, name, folderId });
              } else {
                await createWorkbook({ id: nativeDraft.id, title: name, folderId });
              }
              await cache.invalidateQueries({ queryKey: filesWorkspaceKey });
              setNativeDraft(null);
              router.push(itemPresentation[nativeDraft.kind].href(nativeDraft.id));
            } catch (error) {
              setNativeError(error instanceof Error ? error.message : `Could not create the ${nativeLabel.toLowerCase()}.`);
            } finally {
              setCreatingNative(false);
            }
          }}>
            <Input aria-label={`${nativeLabel} name`} required maxLength={160} disabled={creatingNative} value={nativeName} onChange={(event) => setNativeName(event.target.value)} />
            {nativeError && <p role="alert" className="text-sm text-destructive">{nativeError}</p>}
            <Button type="submit" disabled={!nativeName.trim() || creatingNative}>Create {nativeLabel.toLowerCase()}</Button>
          </form>
        </DialogContent>
      </Dialog>}
      {dialog === 'document' && <NewDocumentDialog open folderId={folderId} onClose={() => setDialog(null)} />}
      {previewId && <FileWorkspaceDetail key={previewId} id={previewId} query={preview} onClose={closePreview} />}
      {dialog === 'folder' && <Dialog open onOpenChange={(open) => { if (!open && !createFolder.isPending) setDialog(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>New folder</DialogTitle><DialogDescription>Create a folder here.</DialogDescription></DialogHeader>
          <form className="space-y-4" onSubmit={async (event) => {
            event.preventDefault();
            if (!folderName.trim() || createFolder.isPending) return;
            try {
              await createFolder.mutateAsync({ name: folderName.trim(), parent_id: folderId });
              setFolderName('');
              setDialog(null);
            } catch {
              // The mutation displays the failure and leaves the name available to retry.
            }
          }}>
            <Input aria-label="Folder name" value={folderName} onChange={(event) => setFolderName(event.target.value)} />
            <Button type="submit" disabled={!folderName.trim() || createFolder.isPending}>Create folder</Button>
          </form>
        </DialogContent>
      </Dialog>}
    </div>
  );
}
