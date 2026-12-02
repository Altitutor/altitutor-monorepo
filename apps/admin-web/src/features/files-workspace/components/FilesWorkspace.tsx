'use client';

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useRouter as useNextRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, FileText, Folder as FolderIcon, FolderPlus, Plus, Settings, Trash2, Upload } from 'lucide-react';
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
import { PageActionsMenu } from '@/shared/components/PageActionsMenu';
import { requestPane } from '@/shared/components/pane-workspace/pane-routing';
import { NewDocumentDialog } from '@/shared/shortcuts/NewDocumentDialog';
import { usePaneNavigation } from '@/shared/hooks/usePaneNavigation';
import { useUrlQueryParam } from '@/shared/hooks/useUrlQueryParam';
import { useSupabaseRealtimeInvalidation } from '@/shared/hooks/useSupabaseRealtimeInvalidation';
import { fetchWorkspaceFile, listWorkspaceFilterTopics, uploadWorkspaceFile, workspaceFileKey, workspacePageSize, type WorkspaceItem } from '../api/files';
import {
  anyLinkedTopic, defaultWorkspaceProperties, defaultWorkspaceSort, noLinkedTopics, readWorkspaceFilters,
  workspaceGroup, workspaceGroupOptions, workspaceProperties, workspaceSortField, type WorkspaceGroup,
} from '../catalog';
import { filesWorkspaceKey, workspaceFolderHref } from '../constants';
import { useWorkspaceDrag } from '../hooks/useWorkspaceDrag';
import { useWorkspaceMoves } from '../hooks/useWorkspaceMoves';
import { FileWorkspaceDetail } from './FileWorkspaceDetail';
import { itemPresentation } from './WorkspaceItemRow';
import { WorkspaceRows, type WorkspaceLayout } from './WorkspaceRows';

const nativeCreateKinds = ['database', 'workbook'] as const;
type NativeCreateKind = typeof nativeCreateKinds[number];
const noFolders = [] as const;
const dropHighlight = 'data-[drop-active=true]:bg-muted data-[drop-active=true]:ring-2 data-[drop-active=true]:ring-inset data-[drop-active=true]:ring-primary/60';
const layoutKey = 'admin-files-layout';
const layoutOptions = [{ value: 'list', label: 'List' }, { value: 'grid', label: 'Grid' }];
const sortOptions = workspaceProperties.filter(({ key }) => key !== 'topics');
const typeOptions = [
  { value: 'folder', label: 'Folder' },
  ...Object.entries(itemPresentation).map(([value, { label }]) => ({ value, label })),
];
const topicModes = [{ value: noLinkedTopics, label: 'No linked topic' }, { value: anyLinkedTopic, label: 'Any linked topic' }];
let sessionLayout: WorkspaceLayout = 'list';

function readLayout(): WorkspaceLayout {
  try {
    const saved = localStorage.getItem(layoutKey);
    return saved === 'grid' || saved === 'list' ? saved : sessionLayout;
  } catch {
    return sessionLayout;
  }
}

function watchLayout(callback: () => void) {
  window.addEventListener(layoutKey, callback);
  window.addEventListener('storage', callback);
  return () => {
    window.removeEventListener(layoutKey, callback);
    window.removeEventListener('storage', callback);
  };
}

type PendingUpload = { id: string; file: File; folderId: string | null; progress: number; error?: string };

export function FilesWorkspace({ folderId: listingFolderId = null, linkedFileId }: {
  folderId?: string | null;
  linkedFileId?: string;
}) {
  const { data: allFolders = noFolders, isPending: foldersPending, isError: foldersError, refetch: refetchFolders } = useFolders();
  const folders = useMemo(() => allFolders.filter(({ deleted_at }) => !deleted_at), [allFolders]);
  const retiredFolders = useMemo(() => allFolders.filter(({ deleted_at }) => !!deleted_at), [allFolders]);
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
  const [dialog, setDialog] = useState<'document' | 'folder' | 'settings' | null>(null);
  const [nativeDraft, setNativeDraft] = useState<{ kind: NativeCreateKind; id: string; requestId: string } | null>(null);
  const [nativeName, setNativeName] = useState('');
  const [creatingNative, setCreatingNative] = useState(false);
  const [nativeError, setNativeError] = useState<string | null>(null);
  const [folderName, setFolderName] = useState('');
  const [search, setSearch] = useUrlQueryParam('search');
  const [layoutParam, setLayoutParam] = useUrlQueryParam('layout');
  const preferredLayout = useSyncExternalStore<WorkspaceLayout>(watchLayout, readLayout, () => 'list');
  const layout: WorkspaceLayout = layoutParam === 'grid' || layoutParam === 'list' ? layoutParam : preferredLayout;
  const [trashParam, setTrash] = useUrlQueryParam('trash');
  const [sort, setSort] = useState(defaultWorkspaceSort);
  const [group, setGroup] = useState<WorkspaceGroup | null>(null);
  const [filters, setFilters] = useState<Record<string, unknown[]>>({});
  const [visible, setVisible] = useState(defaultWorkspaceProperties);
  const topicOptions = useQuery({
    queryKey: ['topics', 'files-workspace-filter'],
    queryFn: ({ signal }) => listWorkspaceFilterTopics(signal),
    staleTime: 5 * 60_000,
  });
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

  function setLayout(next: string) {
    sessionLayout = next === 'grid' ? 'grid' : 'list';
    try { localStorage.setItem(layoutKey, sessionLayout); } catch { /* Keep the current session preference. */ }
    window.dispatchEvent(new Event(layoutKey));
    if (layoutParam) setLayoutParam(sessionLayout === 'grid' ? sessionLayout : '');
  }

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
        <PageActionsMenu label="Files actions">
          <DropdownMenuItem onSelect={() => setDialog('settings')}><Settings className="size-4" />Settings</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setTrash(trash ? '' : 'true')}>
            <Trash2 className="size-4" />{trash ? 'Hide deleted files' : 'Show deleted files'}
          </DropdownMenuItem>
        </PageActionsMenu>
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <AdminPageActionButton icon={<Plus />} trailingIcon={<ChevronDown className="size-3.5" />} compact={false} createShortcut label="Create" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="[&_[role=menuitem]]:gap-2 [&_svg]:size-4 [&_svg]:shrink-0">
            <DropdownMenuItem onSelect={() => uploadInput.current?.click()}><Upload />Upload files</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setDialog('folder')}><FolderPlus />Create folder</DropdownMenuItem>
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
          viewTarget="files-workspace" searchPlaceholder="Search files and topics…" autoApplyDefaultView={false}
          columnHeading="Properties" allowEmptyColumns
          view={{
            value: layout, options: layoutOptions, onChange: setLayout,
            onPresetApply: (settings) => {
              setLayout(settings.layout === 'grid' ? 'grid' : 'list');
              setSort({ field: workspaceSortField(settings.sortBy), direction: settings.sortDirection });
              setGroup(workspaceGroup(settings.groupBy));
              setFilters(settings.filters);
              setVisible(settings.visibleColumns.filter((key) => workspaceProperties.some((property) => property.key === key)));
            },
          }}
          state={{ search, sortBy: sort.field, sortDirection: sort.direction, filters, groupBy: group, page: 1, pageSize: workspacePageSize,
            visibleColumns: visible, columnsConfigured: true }}
          filterDefinitions={[
            { key: 'kind', label: 'Type', options: typeOptions },
            { key: 'topics', label: 'Linked topic', options: [...topicModes, ...(topicOptions.data ?? [])] },
          ]}
          groupByOptions={workspaceGroupOptions}
          columnDefinitions={workspaceProperties}
          defaultVisibleColumns={defaultWorkspaceProperties}
          sortOptions={sortOptions}
          onSearchChange={setSearch} onSortChange={(field, direction) => setSort({ field: workspaceSortField(field), direction })}
          onFiltersChange={setFilters} onGroupByChange={(field) => setGroup(workspaceGroup(field))}
          onVisibleColumnsChange={setVisible} onQuickFilterApply={() => {}}
          onReset={() => {
            setSearch('');
            setSort(defaultWorkspaceSort);
            setGroup(null);
            setFilters({});
            setVisible(defaultWorkspaceProperties);
          }}
        />
      </div>
      {trash && <div className="flex shrink-0 items-center justify-between gap-2 px-4 pb-2">
        <h2 className="text-sm font-medium">Deleted files</h2>
        <Button variant="ghost" size="sm" onClick={() => setTrash('')}>Back to files</Button>
      </div>}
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
          : !trash && folderId && !folder ? <p className="p-3 text-sm text-muted-foreground">Folder unavailable.</p>
          : <WorkspaceRows {...{ folderId, folders, retiredFolders, trash, layout }}
              settings={{ sort, group, filters: readWorkspaceFilters(filters), visible }}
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
      {dialog === 'settings' && <Dialog open onOpenChange={(open) => { if (!open) setDialog(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Files settings</DialogTitle><DialogDescription>Choose how files appear in this workspace.</DialogDescription></DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <p className="text-sm font-medium">Layout</p>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Files layout">
                {layoutOptions.map(({ value, label }) => <Button key={value} size="sm" variant={layout === value ? 'secondary' : 'outline'}
                  aria-pressed={layout === value} onClick={() => setLayout(value)}>{label}</Button>)}
              </div>
            </div>
            <div className="space-y-2">
              <p className="text-sm font-medium">Properties</p>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Visible properties">
                {workspaceProperties.map(({ key, label }) => <Button key={key} size="sm" variant={visible.includes(key) ? 'secondary' : 'outline'}
                  aria-pressed={visible.includes(key)} onClick={() => setVisible((current) =>
                    current.includes(key) ? current.filter((value) => value !== key) : [...current, key])}>{label}</Button>)}
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>}
      {previewId && <FileWorkspaceDetail key={previewId} id={previewId} query={preview} onClose={closePreview} />}
      {dialog === 'folder' && <Dialog open onOpenChange={(open) => { if (!open && !createFolder.isPending) setDialog(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Create folder</DialogTitle><DialogDescription>Create a folder here.</DialogDescription></DialogHeader>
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
