'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useSelectedLayoutSegment } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Copy, FileDown, Send, Trash2 } from 'lucide-react';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, Badge, Button, DropdownMenu,
  DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, SegmentedControl,
} from '@altitutor/ui';
import { getChangedFormQuestionIds } from '@altitutor/shared';
import {
  filesWorkspaceKey, workspaceFolderHref, workspaceFormHref, workspaceFormResponsesHref,
} from '@/features/files-workspace/constants';
import { FormResponsesTable } from '@/features/workspace-databases/components/FormResponsesTable';
import { formResponseKey } from '@/features/workspace-databases/form-responses';
import { PageActionsMenu } from '@/shared/components/PageActionsMenu';
import { useCopyToClipboard } from '@/shared/hooks';
import { usePaneNavigation } from '@/shared/hooks/usePaneNavigation';
import { usePanePageHeader } from '@/shared/hooks/usePanePageHeader';
import {
  archiveWorkspaceForm, FormRequestError, formRequest, getWorkspaceForm, publishWorkspaceForm, type WorkspaceFormDetail,
} from '../api/workspace-form';
import { useFormDraft } from '../hooks/useFormDraft';
import { FormPreview, FormPropertiesEditor, FormQuestionsEditor } from './FormEditorFields';

type FormAudience = 'student' | 'tutor';

function publicationRequestId(formId: string, staffId: string, revision: string) {
  const key = `files-form-publish:${staffId}:${formId}`;
  const newId = crypto.randomUUID();
  try {
    const existing = sessionStorage.getItem(key)?.split(':');
    if (existing?.[0] === revision && existing[1]) return existing[1];
    sessionStorage.setItem(key, `${revision}:${newId}`);
  } catch {
    // The current editor can also keep the request ID in memory.
  }
  return newId;
}

function formUrl(audience: FormAudience, token: string) {
  const development = process.env.NODE_ENV === 'development';
  const baseUrl = audience === 'student'
    ? process.env.NEXT_PUBLIC_STUDENT_URL || (development ? 'http://localhost:3001' : 'https://student.altitutor.com')
    : process.env.NEXT_PUBLIC_TUTOR_URL || (development ? 'http://localhost:3002' : 'https://tutor.altitutor.com');
  return `${baseUrl.replace(/\/$/, '')}/form/${token}`;
}

export function FormsWorkspacePage({ id }: { id: string }) {
  const currentView = useSelectedLayoutSegment() === 'responses' ? 'responses' : 'editor';
  const detail = useQuery({
    queryKey: [...filesWorkspaceKey, 'form-editor', id],
    queryFn: ({ signal }) => getWorkspaceForm(id, signal),
    retry: false,
  });
  const { refetch } = detail;
  useEffect(() => {
    if (currentView === 'editor') void refetch({ cancelRefetch: false });
  }, [currentView, refetch]);

  const accessDenied = detail.error instanceof FormRequestError && [401, 403, 404].includes(detail.error.status);
  if (detail.data && !accessDenied) return <FormWorkspace key={id + detail.data.staffId}
    initial={detail.data} view={currentView} refreshError={detail.error?.message}
    retryRefresh={() => void refetch()} />;
  if (detail.isError) return <div className="space-y-2 p-4">
    <p role="alert">{detail.error.message}</p>
    <Button variant="outline" onClick={() => void refetch()}>Retry</Button>
  </div>;
  return <p role="status" className="p-4 text-sm text-muted-foreground">Loading form…</p>;
}

function FormWorkspace({ initial, view, refreshError, retryRefresh }: {
  initial: WorkspaceFormDetail;
  view: 'editor' | 'responses';
  refreshError?: string;
  retryRefresh: () => void;
}) {
  const cache = useQueryClient();
  const { router } = usePaneNavigation();
  const { copy } = useCopyToClipboard();
  const { draft, status, error: saveError, staffDraft, update, adopt, resolveConflict, retry } = useFormDraft(
    initial.form, initial.staffId, () => { void cache.invalidateQueries({ queryKey: filesWorkspaceKey }); },
  );
  const { id, archived_at: archived, folder_id: folderId } = draft;
  const [mode, setMode] = useState('view');
  const [editTab, setEditTab] = useState<'properties' | 'questions'>('properties');
  const [showPublished, setShowPublished] = useState(false);
  const [confirmation, setConfirmation] = useState<'publish' | 'archive' | 'block' | null>(null);
  const [blockToDelete, setBlockToDelete] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const shareToken = useRef<{ versionId: string; token: string } | null>(null);
  const publication = useRef<{ revision: string; requestId: string } | null>(null);
  const focusSection = useRef<'editor' | 'responses' | null>(null);
  const published = initial.versions.find((version) => version.id === draft.latest_published_version_id);
  const currentPublication = published && published.draft_revision === draft.draft_revision;
  const viewingPublished = showPublished && !!published;
  const hasChangedQuestions = published && getChangedFormQuestionIds(published.blocks, draft.draft_blocks).length > 0;
  const canShare = !archived && draft.status === 'published' && !!published;
  const section = useMemo(() => {
    const label = view === 'responses' ? 'Responses' : 'Form editor';
    return { label, control: (
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" className="h-9 shrink-0 gap-1 px-2 max-sm:h-11"
            ref={(button) => {
              if (button && focusSection.current === view) {
                focusSection.current = null;
                requestAnimationFrame(() => button.focus());
              }
            }}
            aria-label={`Form section: ${label}`}>{label}<ChevronDown aria-hidden className="size-3.5" /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem onSelect={() => { if (view !== 'editor') {
            setShowPublished(false);
            focusSection.current = 'editor';
            router.push(workspaceFormHref(id));
          } }}>Form editor</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => { if (view !== 'responses') { focusSection.current = 'responses'; router.push(workspaceFormResponsesHref(id)); } }}>Responses</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ) };
  }, [id, router, view]);

  async function copyLink(audience: FormAudience) {
    if (!published) return;
    setActionError(null);
    try {
      const cachedToken = shareToken.current?.versionId === published.id ? shareToken.current.token : undefined;
      const { token } = await formRequest<{ token: string }>(`/api/forms/${id}/share-link`, {
        method: 'POST', body: JSON.stringify({ versionId: published.id, token: cachedToken }),
      });
      shareToken.current = { versionId: published.id, token };
      await copy(formUrl(audience, token), `form-${id}-${audience}`);
    } catch (error) {
      if (error instanceof FormRequestError && error.status === 409) {
        shareToken.current = null;
        void cache.invalidateQueries({ queryKey: [...filesWorkspaceKey, 'form-editor', id], exact: true });
      }
      setActionError(error instanceof Error ? error.message : 'Could not copy the form link.');
    }
  }

  async function publish() {
    if (publishing || status !== 'saved' || archived) return;
    setPublishing(true);
    setActionError(null);
    setConfirmation(null);
    const revision = draft.draft_revision;
    const request = publication.current?.revision === revision ? publication.current
      : { revision, requestId: publicationRequestId(id, initial.staffId, revision) };
    publication.current = request;
    try {
      const { version, token } = await publishWorkspaceForm(id, revision, request.requestId);
      shareToken.current = { versionId: version.id, token };
      // Replaying a successful request returns that publication receipt. A
      // newer staff draft or publication may already be the current state.
      const current = await getWorkspaceForm(id);
      cache.setQueryData([...filesWorkspaceKey, 'form-editor', id], current);
      adopt(current.form);
      void cache.invalidateQueries({ queryKey: filesWorkspaceKey });
      void cache.invalidateQueries({ queryKey: formResponseKey(id) });
      setMode('view');
      setShowPublished(false);
    } catch (error) {
      if (error instanceof FormRequestError && error.status === 409) {
        void cache.invalidateQueries({ queryKey: [...filesWorkspaceKey, 'form-editor', id], exact: true });
      }
      setActionError(error instanceof Error ? error.message : 'Could not publish the form.');
    } finally {
      setPublishing(false);
    }
  }

  async function archive() {
    setArchiving(true);
    setActionError(null);
    setConfirmation(null);
    try {
      await archiveWorkspaceForm(id);
      adopt({ ...draft, status: 'archived', archived_at: new Date().toISOString() });
      void cache.invalidateQueries({ queryKey: filesWorkspaceKey });
      router.push(workspaceFolderHref(folderId));
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not archive the form.');
    } finally {
      setArchiving(false);
    }
  }

  const paneHeader = usePanePageHeader({
    title: draft.name.trim() || 'Untitled form', folderId, section,
    status: view === 'responses' ? <span className="text-xs text-muted-foreground">Read only</span> : null,
    actions: view === 'editor' ? <>
      {!archived && <>
        <SegmentedControl className="max-sm:[&_[role=tab]]:min-h-11" value={mode} onValueChange={(value) => {
          setMode(value);
          setShowPublished(false);
        }} options={[{ value: 'view', label: 'View' }, { value: 'edit', label: 'Edit' }]} />
        <Button size="sm" className="max-sm:h-11" disabled={publishing || archiving || status !== 'saved' || (!!draft.latest_published_version_id && !published) || !!currentPublication}
          onClick={() => setConfirmation('publish')}><Send aria-hidden className="size-4" />{publishing ? 'Publishing…' : 'Publish'}</Button>
      </>}
      <PageActionsMenu label="Form actions">
        <DropdownMenuItem disabled={!canShare} onSelect={() => void copyLink('student')}><Copy />Copy student link</DropdownMenuItem>
        <DropdownMenuItem disabled={!canShare} onSelect={() => void copyLink('tutor')}><Copy />Copy tutor link</DropdownMenuItem>
        <DropdownMenuItem disabled={!published}
          onSelect={() => window.open(`/api/forms/${id}/pdf`, '_blank', 'noopener,noreferrer')}><FileDown />Download PDF</DropdownMenuItem>
        {!archived && <DropdownMenuItem disabled={status !== 'saved' || publishing || archiving}
          className="text-destructive" onSelect={() => setConfirmation('archive')}><Trash2 />Archive form</DropdownMenuItem>}
      </PageActionsMenu>
    </> : null,
  });

  const editing = mode === 'edit' && !archived;
  const preview = viewingPublished ? {
    ...draft, name: published.name ?? initial.form.name, draft_blocks: published.blocks,
    draft_thank_you_message: published.thank_you_message,
  } : draft;
  const confirmTitle = confirmation === 'archive' ? 'Archive form?' : confirmation === 'block' ? 'Delete block?' : 'Publish form?';
  const confirmText = confirmation === 'archive' ? 'Collection links will be revoked. Existing responses stay available.'
    : confirmation === 'block' ? 'This removes the block from the draft.'
    : hasChangedQuestions ? 'This updates the live form. Earlier responses retain their original questions and version.'
    : 'This makes the saved draft available to respondents and live workflows.';

  return (
    <section className="flex h-full min-h-0 flex-col overflow-hidden" aria-label="Form workspace">
      {paneHeader}
      {refreshError && <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2">
        <p role="alert" className="text-sm text-destructive">{refreshError}</p>
        <Button variant="outline" size="sm" onClick={retryRefresh}>Retry refresh</Button>
      </div>}
      {view === 'responses' ? <FormResponsesTable formId={id} /> : (
        <div className="min-h-0 flex-1 overflow-auto">
          <div className="mx-auto max-w-4xl space-y-5 p-4 md:p-6">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary">{archived ? 'Archived' : viewingPublished ? `Published · Version ${published.version_number}`
                : currentPublication && status === 'saved' ? 'Latest draft · Published' : 'Unpublished draft'}</Badge>
              {!editing && published && <Button variant="outline" size="sm" onClick={() => setShowPublished(!showPublished)}>
                {viewingPublished ? 'View latest draft' : `View published v${published.version_number}`}
              </Button>}
              {!archived && <span role="status" className="text-sm text-muted-foreground">
                {status === 'pending' ? 'Saving draft…' : status === 'saved' ? 'Draft saved' : null}
              </span>}
            </div>
            {saveError && <div className="flex flex-wrap items-center gap-2">
              <p role="alert" className="text-sm text-destructive">{saveError}</p>
              {staffDraft ? <>
                <Button variant="outline" size="sm" onClick={() => resolveConflict(false)}>Use staff draft</Button>
                {!staffDraft.archived_at && <Button variant="outline" size="sm" onClick={() => resolveConflict(true)}>Keep my draft and retry</Button>}
              </> : <Button variant="outline" size="sm" onClick={retry}>Retry save</Button>}
            </div>}
            {actionError && <p role="alert" className="text-sm text-destructive">{actionError}</p>}
            {editing ? (
              <fieldset disabled={publishing || archiving} className="min-w-0 space-y-4">
                <SegmentedControl value={editTab} onValueChange={setEditTab}
                  options={[{ value: 'properties', label: 'Properties' }, { value: 'questions', label: 'Questions' }]} />
                {editTab === 'properties' ? <FormPropertiesEditor selected={draft} updateSelected={update} /> : (
                  <FormQuestionsEditor selected={draft} updateSelected={update}
                    updateBlock={(index, block) => update({ draft_blocks: draft.draft_blocks.map((item, i) => i === index ? block : item) })}
                    onRequestDeleteBlock={(blockId) => { setBlockToDelete(blockId); setConfirmation('block'); }} />
                )}
              </fieldset>
            ) : <FormPreview key={viewingPublished ? published.id : 'draft'} form={preview} />}
          </div>
        </div>
      )}
      <AlertDialog open={!!confirmation} onOpenChange={(open) => { if (!open) setConfirmation(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmTitle}</AlertDialogTitle>
            <AlertDialogDescription>{confirmText}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={(event) => {
              event.preventDefault();
              if (confirmation === 'publish') void publish();
              if (confirmation === 'archive') void archive();
              if (confirmation === 'block') {
                update({ draft_blocks: draft.draft_blocks.filter((block) => block.id !== blockToDelete) });
                setConfirmation(null);
              }
            }}>{confirmation === 'archive' ? 'Archive form' : confirmation === 'block' ? 'Delete block' : 'Publish'}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
