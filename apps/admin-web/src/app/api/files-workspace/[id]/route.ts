import { z } from 'zod';
import type { WorkspaceTopicLink } from '@/features/files-workspace/api/files';
import { filesError, requireFilesWorkspace } from '@/features/files-workspace/server/access';

const uuid = z.guid();
const fileName = z.string().trim().min(1).max(255).regex(/^[^\p{Cc}/\\]+$/u);
const action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('complete-upload') }),
  z.object({ type: z.literal('rename'), name: fileName }),
  z.object({ type: z.literal('set-publication'), published: z.boolean(), expectedPublished: z.boolean() }),
  z.object({
    type: z.literal('move'), folderId: uuid.nullable(), expectedFolderId: uuid.nullable().optional(),
    expectedMoveRevision: z.int().nonnegative().optional(),
  }),
  z.object({ type: z.literal('link-topic'), subjectId: uuid, topicId: uuid }),
  z.object({ type: z.literal('unlink-topic'), topicId: uuid }),
  z.object({ type: z.literal('trash') }),
  z.object({ type: z.literal('restore') }),
]);
type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: RouteContext) {
  const access = await requireFilesWorkspace();
  if ('response' in access) return access.response;
  const { id } = await params;
  if (!uuid.safeParse(id).success) return filesError('File not found.', 404);

  const { data: file, error } = await access.db
    .from('vadmin_workspace_files').select('*').eq('id', id).maybeSingle();
  if (error) return filesError('Could not load the file.', 503);
  if (!file) return filesError('File not found.', 404);

  if (new URL(request.url).searchParams.has('download')) {
    if (file.deleted_at || !file.bucket || !file.storage_path || file.storage_provider !== 'supabase') {
      return filesError('This file is unavailable. Restore it or try again.', 404);
    }
    const { data, error } = await access.admin.storage.from(file.bucket)
      .createSignedUrl(file.storage_path, 60, { download: file.filename || true });
    if (error) return filesError('Could not create a download. Try again.', 503);
    return Response.json({ downloadUrl: data.signedUrl });
  }

  const linkFields = 'topic_id,topics!inner(id,name,code,subject_id,deleted_at,subjects(id,name,long_name,short_name))';
  const [internal, teaching, owner, teachingState] = await Promise.all([
    access.db.from('workspace_file_topics').select(linkFields).eq('file_id', id).is('topics.deleted_at', null),
    access.db.from('topics_files').select(linkFields).eq('file_id', id),
    access.db.from('files').select('staff!files_created_by_fkey(first_name,last_name)').eq('id', id).maybeSingle(),
    access.db.from('topics_files').select('id').eq('file_id', id).limit(1),
  ]);
  if (internal.error || teaching.error || teachingState.error) return filesError('Could not load the file’s topics.', 503);
  const hasTeachingLinks = Boolean(teachingState.data?.length);
  const links = new Map<string, WorkspaceTopicLink>((teaching.data ?? []).filter((link) => !link.topics.deleted_at).map((link) => [
    link.topic_id, { ...link, teaching: true, internal: false },
  ]));
  for (const link of internal.data ?? []) {
    links.set(link.topic_id, { ...link, teaching: links.has(link.topic_id), internal: true });
  }

  const ownerName = [owner.data?.staff?.first_name, owner.data?.staff?.last_name].filter(Boolean).join(' ') || null;
  if (file.deleted_at || !file.bucket || !file.storage_path || file.storage_provider !== 'supabase') {
    const externalUrl = file.external_url?.startsWith('https://') ? file.external_url : null;
    return Response.json({ file, links: [...links.values()], ownerName, hasTeachingLinks, previewUrl: null, downloadUrl: null, externalUrl });
  }

  const preview = await access.admin.storage.from(file.bucket).createSignedUrl(file.storage_path, 900);
  return Response.json({
    file,
    links: [...links.values()],
    ownerName,
    hasTeachingLinks,
    previewUrl: preview.data?.signedUrl ?? null,
    downloadUrl: `/api/files-workspace/${encodeURIComponent(id)}?download`,
    externalUrl: null,
  });
}

export async function PATCH(request: Request, { params }: RouteContext) {
  const access = await requireFilesWorkspace();
  if ('response' in access) return access.response;
  const { id } = await params;
  if (!uuid.safeParse(id).success) return filesError('File not found.', 404);
  const parsed = action.safeParse(await request.json().catch(() => undefined));
  if (!parsed.success) return filesError('Invalid file change.');
  const change = parsed.data;

  if (change.type === 'complete-upload') {
    const { error } = await access.admin.rpc('finish_workspace_file', {
      p_id: id,
      p_staff_id: access.staffId,
    });
    if (error) return filesError('The upload has not finished. Try the upload again.', 409);
    return Response.json({ id });
  }

  const { data: file, error } = await access.db.from('vadmin_workspace_files')
    .select('id,folder_id,deleted_at').eq('id', id).maybeSingle();
  if (error) return filesError('Could not load the file.', 503);
  if (!file) return filesError('File not found.', 404);
  if (file.deleted_at && change.type !== 'restore' && change.type !== 'trash') return filesError('Restore the file first.', 409);

  if (change.type === 'link-topic') {
    const { data: topic } = await access.db.from('topics').select('id')
      .eq('id', change.topicId).eq('subject_id', change.subjectId).is('deleted_at', null).maybeSingle();
    if (!topic) return filesError('Select an active topic in that subject.');
  }

  if (change.type === 'link-topic') {
    // Claim catalog metadata the first time it is organised by staff.
    const { error } = await access.admin.from('workspace_files').upsert({
      file_id: id,
      ready_at: new Date().toISOString(),
    }, { onConflict: 'file_id', ignoreDuplicates: true });
    if (error) return filesError('Could not prepare this file for editing.', 409);
  }

  switch (change.type) {
    case 'set-publication': {
      const { error } = await access.admin.rpc('set_workspace_file_student_publication', {
        p_id: id, p_expected: change.expectedPublished, p_published: change.published,
      });
      if (error?.code === '40001') return filesError('Visibility changed in another session. Reopen the file and try again.', 409);
      if (error) return filesError('Could not change the file’s visibility.', 409);
      break;
    }
    case 'rename': {
      const { error } = await access.db.from('files').update({ filename: change.name }).eq('id', id).is('deleted_at', null);
      if (error) return filesError('Could not rename the file.', 409);
      break;
    }
    case 'move': {
      const expectedFolder = change.expectedFolderId === undefined ? file.folder_id : change.expectedFolderId;
      const { data, error } = await access.admin.rpc('move_workspace_file', {
        p_id: id, p_folder_id: change.folderId ?? undefined, p_expected_folder_id: expectedFolder ?? undefined,
        p_expected_move_revision: change.expectedMoveRevision,
      });
      if (error?.code === '40001') return filesError('This file has already moved. Open its current folder and try again.', 409);
      if (error?.code === 'P0002') return filesError('Restore the file first. It may have changed in another session.', 409);
      if (error || data === null) return filesError('Could not move the file. Check the folder and try again.', 409);
      return Response.json({ id, moveRevision: data });
    }
    case 'link-topic': {
      const { error } = await access.admin.from('workspace_file_topics').upsert(
        { file_id: id, topic_id: change.topicId }, { onConflict: 'file_id,topic_id', ignoreDuplicates: true },
      );
      if (error) return filesError('Could not link the topic.', 409);
      break;
    }
    case 'unlink-topic': {
      const { error } = await access.admin.from('workspace_file_topics').delete().eq('file_id', id).eq('topic_id', change.topicId);
      if (error) return filesError('Could not remove the topic link.', 409);
      break;
    }
    case 'trash':
    case 'restore': {
      const { error } = await access.admin.rpc('set_workspace_file_trash', { p_id: id, p_trash: change.type === 'trash' });
      if (error) return filesError(error.code === '23514' ? 'Remove teaching links before moving this file to trash.' : 'Could not change the file’s availability.', 409);
      break;
    }
  }

  return Response.json({ id });
}
