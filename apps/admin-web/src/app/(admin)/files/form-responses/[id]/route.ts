import { workspaceFormResponsesHref } from '@/features/files-workspace/constants';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const location = workspaceFormResponsesHref((await params).id);
  return new Response(null, { status: 307, headers: { Location: location } });
}
