import { FormResponsesTable } from '@/features/workspace-databases/components/FormResponsesTable';

export default async function FormResponsesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <FormResponsesTable formId={id} />;
}
