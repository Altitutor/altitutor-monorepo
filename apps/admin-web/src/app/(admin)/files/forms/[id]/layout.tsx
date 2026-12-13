import type { ReactNode } from 'react';
import { FormsWorkspacePage } from '@/features/forms/components/FormsWorkspacePage';

export default async function FormWorkspaceLayout({ children, params }: {
  children: ReactNode;
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <><FormsWorkspacePage id={id} />{children}</>;
}
