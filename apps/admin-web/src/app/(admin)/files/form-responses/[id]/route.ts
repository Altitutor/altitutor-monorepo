import { workspaceFormResponsesHref } from '@/features/files-workspace/constants';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return Response.redirect(new URL(workspaceFormResponsesHref((await params).id), request.url), 307);
}
