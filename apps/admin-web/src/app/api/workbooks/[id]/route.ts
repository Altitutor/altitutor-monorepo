import { z } from 'zod';
import {
  patchWorkbookRequest, readWorkbookRequest, requireWorkbookUser, workbookResponse, workbookRequestError,
} from '@/features/spreadsheets/server/request';

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: Context) {
  const access = await requireWorkbookUser();
  if ('response' in access) return access.response;
  const id = z.guid().safeParse((await context.params).id);
  if (!id.success) return workbookResponse({ error: 'Workbook not found.' }, 404);

  const { data, error } = await access.db.rpc('read_workspace_workbook', { p_id: id.data });
  return error ? workbookRequestError(error) : workbookResponse(data);
}

export async function PATCH(request: Request, context: Context) {
  const access = await requireWorkbookUser();
  if ('response' in access) return access.response;
  const id = z.guid().safeParse((await context.params).id);
  if (!id.success) return workbookResponse({ error: 'Workbook not found.' }, 404);
  const body = await readWorkbookRequest(request, 2_600_000);
  if ('response' in body) return body.response;
  const parsed = patchWorkbookRequest.safeParse(body.body);
  if (!parsed.success) return workbookResponse({ error: 'Check the workbook change and try again.' }, 400);

  const { requestId, ...change } = parsed.data;
  const { data, error } = await access.db.rpc('patch_workspace_workbook', {
    p_id: id.data,
    p_request_id: requestId,
    p_change: change,
  });
  if (error) return workbookRequestError(error);
  const conflict = data && typeof data === 'object' && !Array.isArray(data) && data.status === 'conflict';
  return workbookResponse(data, conflict ? 409 : 200);
}
