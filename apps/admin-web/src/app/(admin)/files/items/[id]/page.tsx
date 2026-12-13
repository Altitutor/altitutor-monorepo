import { FilesWorkspace } from '@/features/files-workspace/components/FilesWorkspace';

export default async function WorkspaceFilePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <FilesWorkspace linkedFileId={id} />;
}
