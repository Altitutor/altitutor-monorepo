import { notFound } from 'next/navigation';
import { WorkspaceEditorPrototype } from './workspace-editor-prototype';

export default async function WorkspaceEditorPrototypePage({
  searchParams,
}: {
  searchParams: Promise<{ editor?: string; variant?: string }>;
}) {
  if (process.env.NODE_ENV === 'production') notFound();
  const query = await searchParams;
  return <WorkspaceEditorPrototype editor={query.editor === 'workbook' ? 'workbook' : 'database'}
    variant={query.variant === 'sidebar' ? 'sidebar' : 'table'} />;
}
