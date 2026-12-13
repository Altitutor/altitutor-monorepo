import {
  createWorkbookRequest, readWorkbookRequest, requireWorkbookUser, workbookResponse, workbookRequestError,
} from '@/features/spreadsheets/server/request';

export async function POST(request: Request) {
  const access = await requireWorkbookUser();
  if ('response' in access) return access.response;
  const body = await readWorkbookRequest(request, 4096);
  if ('response' in body) return body.response;
  const parsed = createWorkbookRequest.safeParse(body.body);
  if (!parsed.success) return workbookResponse({ error: 'Enter a valid workbook name and folder.' }, 400);

  const { id, title, folderId } = parsed.data;
  const { data, error } = await access.db.rpc('create_workspace_workbook', {
    p_id: id,
    p_title: title,
    p_folder_id: folderId ?? undefined,
  });
  if (error) return workbookRequestError(error);
  return workbookResponse(data, 201);
}
