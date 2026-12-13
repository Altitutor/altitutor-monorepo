import { filesFormsHref } from '@/features/files-workspace/constants';

export function GET(request: Request) {
  return Response.redirect(new URL(filesFormsHref, request.url), 307);
}
