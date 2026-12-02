import { createWorkspaceDatabase } from '@/features/workspace-databases/contract';
import { databaseError, databaseRpcError, requireDatabaseAccess } from '@/features/workspace-databases/server/access';

export async function POST(request: Request) {
  const access = await requireDatabaseAccess();
  if ('response' in access) return access.response;

  const body = createWorkspaceDatabase.safeParse(await request.json().catch(() => undefined));
  if (!body.success) return databaseError('Enter a valid database name and folder.');
  const { id, name, folderId, requestId } = body.data;
  const { data, error } = await access.db.rpc('workspace_database_create', {
    p_id: id, p_name: name, p_folder_id: folderId ?? undefined, p_request_id: requestId,
  });
  if (error) return databaseRpcError(error);
  return Response.json(data, { status: 201 });
}
