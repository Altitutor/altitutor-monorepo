'use client';

import { useEffect, useRef, useState, type DragEvent } from 'react';
import Link from 'next/link';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, Database, File, FileSpreadsheet, FileText, Folder as FolderIcon, FolderPlus, Plus, Upload } from 'lucide-react';
import { Badge, Button, DataTableToolbar, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Input, entityReferenceDragProps, useToast } from '@altitutor/ui';
import { useFolders } from '@/features/notes/api/queries';
import { changeDatabase, createDatabase, getDatabase } from '@/features/workspace-databases/api';
import { changeWorkbook, createWorkbook, getWorkbook } from '@/features/spreadsheets/api';
import { useCreateFolder, useUpdateNote } from '@/features/notes/hooks/useNoteMutations';
import type { Folder } from '@/features/notes/types';
import { AdminPageActions } from '@/shared/components/AdminPageActions';
import { AdminPageActionButton } from '@/shared/components/admin-page-action-button';
import { NewDocumentDialog } from '@/shared/shortcuts/NewDocumentDialog';
import { usePaneNavigation } from '@/shared/hooks/usePaneNavigation';
import { useUrlQueryParam } from '@/shared/hooks/useUrlQueryParam';
import { useSupabaseRealtimeInvalidation } from '@/shared/hooks/useSupabaseRealtimeInvalidation';
import { cn } from '@/shared/utils';
import { changeWorkspaceFile, defaultWorkspaceSort, listWorkspaceItems, uploadWorkspaceFile, workspacePageSize, type WorkspaceItem, type WorkspaceSort } from '../api/files';
import {
  filesWorkspaceKey, isMovableWorkspaceItemKind, workspaceFileHref, workspaceFolderHref, workspaceDatabaseHref,
  workspaceFormResponsesHref, workspaceWorkbookHref, type MovableWorkspaceItemKind, type WorkspaceItemKind,
} from '../constants';
import { FolderActions } from './FolderActions';

const workspaceDragType = 'application/x-altitutor-workspace-item';
type ItemIdentity = { id: string; kind: MovableWorkspaceItemKind };
type MoveItem = (item: ItemIdentity, folderId: string | null) => void;
type Layout = 'list' | 'grid';
const itemNameOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const itemPresentation = {
  file: { icon: File, label: 'File', href: workspaceFileHref },
  document: { icon: FileText, label: 'Document', href: (id: string) => `/documents/${encodeURIComponent(id)}` },
  database: { icon: Database, label: 'Database', href: workspaceDatabaseHref },
  workbook: { icon: FileSpreadsheet, label: 'Spreadsheet', href: workspaceWorkbookHref },
  'form-responses': { icon: Database, label: 'Form responses', href: workspaceFormResponsesHref },
} satisfies Record<WorkspaceItemKind, { icon: typeof File; label: string; href: (id: string) => string }>;
const nativeCreateKinds = ['database', 'workbook'] as const;
type NativeCreateKind = typeof nativeCreateKinds[number];

function FilesItem({ item, grid, onOpen }: { item: WorkspaceItem; grid: boolean; onOpen: (item: WorkspaceItem) => void }) {
  const { icon: Icon, label } = itemPresentation[item.kind];
  const drag = item.kind === 'file' || item.kind === 'document'
    ? entityReferenceDragProps({ id: item.id, type: item.kind === 'document' ? 'note' : 'workspace-file', label: item.name })
    : undefined;
  const updated = item.updated_at ? new Date(item.updated_at).toLocaleDateString() : null;
  return (
    <button
      type="button"
      className={cn(
        'flex min-w-0 items-center gap-3 rounded-md text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring',
        grid ? 'min-h-24 border px-4 py-3' : 'w-full px-3 py-2',
      )}
      onClick={() => onOpen(item)}
      {...(!item.deleted_at && isMovableWorkspaceItemKind(item.kind) && {
        ...drag,
        draggable: true,
        onDragStart: (event: DragEvent<HTMLButtonElement>) => {
          drag?.onDragStart(event);
          event.dataTransfer.effectAllowed = 'copyMove';
          event.dataTransfer.setData(workspaceDragType, JSON.stringify({ id: item.id, kind: item.kind }));
        },
      })}
    >
      <Icon className="size-4 shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium" title={item.name}>{item.name}</span>
        {grid && <span className="text-xs text-muted-foreground">{item.is_agent_skill ? 'Agent skill' : label}</span>}
      </span>
      {!grid && item.is_agent_skill && <Badge variant="secondary">Agent skill</Badge>}
      {!grid && updated && <span className="hidden shrink-0 text-xs text-muted-foreground sm:block">{updated}</span>}
    </button>
  );
}

function folderDropProps(folderId: string | null, onMove: MoveItem) {
  return {
    onDragOver(event: DragEvent<HTMLElement>) {
      if (!event.dataTransfer.types.includes(workspaceDragType)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
    },
    onDrop(event: DragEvent<HTMLElement>) {
      const payload = event.dataTransfer.getData(workspaceDragType);
      if (!payload) return;
      event.preventDefault();
      event.stopPropagation();
      try {
        const item: unknown = JSON.parse(payload);
        if (item && typeof item === 'object' && 'id' in item && typeof item.id === 'string' &&
          'kind' in item && isMovableWorkspaceItemKind(item.kind)) {
          onMove({ id: item.id, kind: item.kind }, folderId);
        }
      } catch {
        // Ignore drag data from another app.
      }
    },
  };
}

function FolderRow({
  folder, folders, layout, sort, onOpen, onMove, ancestors,
}: {
  folder: Folder; folders: Folder[]; layout: Layout; sort: WorkspaceSort;
  onOpen: (item: WorkspaceItem) => void; onMove: MoveItem; ancestors: ReadonlySet<string>;
}) {
  const [expanded, setExpanded] = useState(false);
  const grid = layout === 'grid';
  return (
    <li className="min-w-0">
      <div
        className={cn('flex min-w-0 items-center gap-1 rounded-md hover:bg-muted', grid ? 'min-h-24 border px-4 py-3' : 'px-2')}
        {...folderDropProps(folder.id, onMove)}
      >
        {!grid && (
          <Button type="button" size="icon" variant="ghost" className="size-7" aria-expanded={expanded}
            aria-label={`${expanded ? 'Collapse' : 'Expand'} ${folder.name}`} onClick={() => setExpanded(!expanded)}>
            {expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
          </Button>
        )}
        <Link href={workspaceFolderHref(folder.id)} className="flex min-w-0 flex-1 items-center gap-3 rounded-md py-2 text-sm font-medium">
          <FolderIcon className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate">{folder.name}</span>
        </Link>
        <FolderActions folder={folder} folders={folders} />
      </div>
      {expanded && !grid && (
        <div className="ml-6 border-l pl-2">
          <WorkspaceRows folderId={folder.id} folders={folders} layout="list" sort={sort} search="" trash={false}
            onOpen={onOpen} onMove={onMove} ancestors={new Set([...ancestors, folder.id])} />
        </div>
      )}
    </li>
  );
}

function WorkspaceRows({
  folderId, folders, layout, sort, search, trash, onOpen, onMove, ancestors = new Set(),
}: {
  folderId: string | null; folders: Folder[]; layout: Layout; sort: WorkspaceSort; search: string; trash: boolean;
  onOpen: (item: WorkspaceItem) => void; onMove: MoveItem; ancestors?: ReadonlySet<string>;
}) {
  const rows = useInfiniteQuery({
    queryKey: [...filesWorkspaceKey, 'items', folderId, search, trash, sort],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => listWorkspaceItems({ folderId, search, trash, sort, offset: pageParam }, signal),
    getNextPageParam: (page, _pages, offset) => page.length === workspacePageSize ? offset + workspacePageSize : undefined,
  });
  const entries = rows.data?.pages.flat() ?? [];
  const folderRows = trash ? [] : folders.filter((folder) => !ancestors.has(folder.id) &&
    (search && !folderId ? folder.name.toLowerCase().includes(search.toLowerCase()) :
      folder.parent_id === folderId && (!search || folder.name.toLowerCase().includes(search.toLowerCase()))))
    .sort((a, b) => {
      const compare = sort.field === 'updated_at' ? a.updated_at.localeCompare(b.updated_at) : itemNameOrder.compare(a.name, b.name);
      return sort.direction === 'asc' ? compare : -compare;
    });
  return (
    <>
      <ul aria-label={layout === 'grid' ? 'Files grid' : 'Files list'}
        className={layout === 'grid' ? 'grid grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-3' : 'space-y-0.5'}>
        {folderRows.map((folder) => <FolderRow key={folder.id} {...{ folder, folders, layout, sort, onOpen, onMove, ancestors }} />)}
        {entries.map((item) => <li className="min-w-0" key={`${item.kind}:${item.id}`}><FilesItem item={item} grid={layout === 'grid'} onOpen={onOpen} /></li>)}
      </ul>
      {rows.isPending && <p role="status" className="p-3 text-sm text-muted-foreground">Loading files…</p>}
      {rows.isError && <div className="flex items-center gap-3 p-3"><p role="alert" className="text-sm text-destructive">Could not load files.</p>
        <Button size="sm" variant="outline" onClick={() => void rows.refetch()}>Retry</Button></div>}
      {!rows.isPending && !rows.isError && !entries.length && !folderRows.length && (
        <p className="p-3 text-sm text-muted-foreground">{trash ? 'Trash is empty.' : search ? 'No matching files.' : 'This folder is empty.'}</p>
      )}
      {rows.hasNextPage && <Button className="mt-3" variant="ghost" onClick={() => void rows.fetchNextPage()} disabled={rows.isFetchingNextPage}>Load more</Button>}
    </>
  );
}

type PendingUpload = { id: string; file: File; folderId: string | null; progress: number; error?: string };

export function FilesWorkspace({ folderId = null }: { folderId?: string | null }) {
  const { data: folders = [], isPending: foldersPending, isError: foldersError, refetch: refetchFolders } = useFolders();
  const cache = useQueryClient();
  const { router } = usePaneNavigation();
  const { toast } = useToast();
  useSupabaseRealtimeInvalidation({ table: 'forms', queryKey: filesWorkspaceKey });
  const moveNote = useUpdateNote();
  const createFolder = useCreateFolder();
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
  const trash = trashParam === 'true';
  const folder = folders.find(({ id }) => id === folderId);
  const nativeLabel = nativeDraft ? itemPresentation[nativeDraft.kind].label : '';

  useSupabaseRealtimeInvalidation({ table: 'notes_documents', queryKey: filesWorkspaceKey });
  useEffect(() => {
    const timer = window.setTimeout(() => setSearchTerm(search.trim()), 200);
    return () => window.clearTimeout(timer);
  }, [search]);

  function open(item: WorkspaceItem) {
    router.push(itemPresentation[item.kind].href(item.id));
  }

  function move(item: ItemIdentity, destination: string | null) {
    void (async () => {
      try {
        if (item.kind === 'document') await moveNote.mutateAsync({ id: item.id, updates: { folder_id: destination }, silent: true });
        else if (item.kind === 'database') {
          const current = await getDatabase(item.id);
          const result = await changeDatabase(item.id, {
            type: 'move-database', folderId: destination, expectedSchemaRevision: current.database.schemaRevision,
          }, crypto.randomUUID());
          if (result.status === 'conflict') throw new Error('This database changed. Try moving it again.');
        } else if (item.kind === 'workbook') {
          const current = await getWorkbook(item.id);
          const result = await changeWorkbook(item.id, {
            type: 'move', folderId: destination, expectedStructureRevision: current.structureRevision, requestId: crypto.randomUUID(),
          });
          if (result.status === 'conflict') throw new Error('This spreadsheet changed. Try moving it again.');
        } else await changeWorkspaceFile(item.id, { type: 'move', folderId: destination });
        await cache.invalidateQueries({ queryKey: filesWorkspaceKey });
        toast({ title: 'Moved to folder' });
      } catch (error) {
        toast({ title: 'Could not move item', description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
      }
    })();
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
        <AdminPageActionButton icon={<Upload />} label="Upload files" onClick={() => uploadInput.current?.click()} />
        <AdminPageActionButton icon={<Plus />} createShortcut label="Create document" onClick={() => setDialog('document')} />
        {nativeCreateKinds.map((kind) => {
          const { icon: Icon, label } = itemPresentation[kind];
          return <AdminPageActionButton key={kind} icon={<Icon />} label={`Create ${label.toLowerCase()}`} onClick={() => {
            setNativeName('');
            setNativeError(null);
            setNativeDraft({ kind, id: crypto.randomUUID(), requestId: crypto.randomUUID() });
          }} />;
        })}
        <AdminPageActionButton icon={<FolderPlus />} label="New folder" onClick={() => setDialog('folder')} />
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
      {pendingUploads.length > 0 && <ul aria-label="Uploads" className="space-y-2 border-b px-4 pb-3">
        {pendingUploads.map((item) => <li key={item.id} className="flex flex-wrap items-center gap-2 text-sm">
          <span className="max-w-64 truncate">{item.file.name}</span>
          {item.error ? <><span role="alert" className="text-destructive">{item.error}</span>
            <Button size="sm" variant="ghost" onClick={() => void upload(item)}>Retry</Button>
            <Button size="sm" variant="ghost" onClick={() => setPendingUploads((current) => current.filter(({ id }) => id !== item.id))}>Dismiss</Button></>
            : <progress aria-label={`Uploading ${item.file.name}`} max={100} value={item.progress} />}
        </li>)}
      </ul>}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4" {...folderDropProps(folderId, move)}>
        {foldersError ? <Button variant="outline" onClick={() => void refetchFolders()}>Retry loading folders</Button>
          : foldersPending ? <p role="status" className="p-3 text-sm text-muted-foreground">Loading folders…</p>
          : folderId && !folder ? <p className="p-3 text-sm text-muted-foreground">Folder unavailable.</p>
          : <WorkspaceRows {...{ folderId, folders, sort, trash }} layout={layout === 'grid' ? 'grid' : 'list'}
              search={searchTerm} onOpen={open} onMove={move} ancestors={folderId ? new Set([folderId]) : undefined} />}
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
