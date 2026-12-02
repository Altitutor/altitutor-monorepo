import { z } from 'zod';
import { changeWorkspaceDatabase, databaseTimelineMonth, databaseViewConfig } from '@/features/workspace-databases/contract';
import { databaseError, databaseRpcError, requireDatabaseAccess } from '@/features/workspace-databases/server/access';

type RouteContext = { params: Promise<{ id: string }> };
const idSchema = z.guid();
const page = z.object({
  offset: z.union([
    z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(0).max(2_147_483_647)),
    z.null().transform(() => 0),
  ]),
  viewId: idSchema.nullable(),
  trash: z.enum(['true', 'false']).nullable(),
  search: z.string().trim().max(150).nullable(),
  month: databaseTimelineMonth.nullable(),
  browse: z.literal('true').nullable(),
  recordId: idSchema.nullable(),
});

function parseConfig(value: string): unknown {
  if (value.length > 12000) return null;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

export async function GET(request: Request, { params }: RouteContext) {
  const access = await requireDatabaseAccess();
  if ('response' in access) return access.response;
  const { id } = await params;
  if (!idSchema.safeParse(id).success) return databaseError('Database not found.', 404);

  const query = new URL(request.url).searchParams;
  const parsed = page.safeParse({
    offset: query.get('offset'), viewId: query.get('view'), trash: query.get('trash'),
    search: query.get('search'), month: query.get('month'), browse: query.get('browse'), recordId: query.get('record'),
  });
  if (!parsed.success) return databaseError('Choose a valid database page or table view.');

  const temporaryConfig = query.get('config');
  const config = databaseViewConfig.optional().safeParse(temporaryConfig === null ? undefined : parseConfig(temporaryConfig));
  if (!config.success) return databaseError('Choose valid database filters and sorting.');

  const browse = parsed.data.browse === 'true';
  const readConfig = browse ? { ...config.data, sort: config.data?.sort ?? null, filter: config.data?.filter ?? null, browse: true } : config.data;
  const { data, error } = await access.db.rpc('workspace_database_read', {
    p_id: id,
    p_offset: parsed.data.offset,
    p_view_id: parsed.data.viewId ?? undefined,
    p_trash: parsed.data.trash === 'true',
    p_search: parsed.data.search ?? undefined,
    p_config: parsed.data.month ? { ...readConfig, month: parsed.data.month } : readConfig,
    p_record_id: parsed.data.recordId ?? undefined,
  });
  if (error) return databaseRpcError(error);
  return Response.json(data, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function PATCH(request: Request, { params }: RouteContext) {
  const access = await requireDatabaseAccess();
  if ('response' in access) return access.response;
  const { id } = await params;
  if (!idSchema.safeParse(id).success) return databaseError('Database not found.', 404);

  const parsed = changeWorkspaceDatabase.safeParse(await request.json().catch(() => undefined));
  if (!parsed.success) return databaseError('Enter a valid database edit.');
  const { data, error } = await access.db.rpc('workspace_database_change', {
    p_id: id, p_request_id: parsed.data.requestId, p_operation: parsed.data.operation,
  });
  if (error) return databaseRpcError(error);
  const conflict = data && typeof data === 'object' && !Array.isArray(data) && data.status === 'conflict';
  return Response.json(data, { status: conflict ? 409 : 200 });
}
