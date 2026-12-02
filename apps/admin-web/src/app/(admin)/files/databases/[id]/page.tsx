import { WorkspaceDatabaseEditor } from '@/features/workspace-databases/components/WorkspaceDatabaseEditor';

export default async function WorkspaceDatabasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <WorkspaceDatabaseEditor key={id} id={id} />;
}
