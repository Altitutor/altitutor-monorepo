import { WorkbookEditor } from '@/features/spreadsheets/components/WorkbookEditor';

export default async function WorkbookPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <WorkbookEditor key={id} id={id} />;
}
