import { FileWorkspaceDetail } from '@/features/files-workspace/components/FileWorkspaceDetail';

export default async function WorkspaceFilePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <FileWorkspaceDetail id={id} />;
}
