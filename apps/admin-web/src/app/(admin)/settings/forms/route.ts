import { filesFormsHref } from '@/features/files-workspace/constants';

export function GET() {
  return new Response(null, { status: 307, headers: { Location: filesFormsHref } });
}
