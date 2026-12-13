'use client';

import { createContext, useContext, useEffect, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { createPortal } from 'react-dom';
import { usePathname } from 'next/navigation';
import { AdminPageActions } from '@/shared/components/AdminPageActions';

export type PanePageTitle = { pathname: string; title: string; folderId: string | null; section?: { label: string; control: ReactNode } };

export const PanePageHeaderTarget = createContext<{
  setTitle: Dispatch<SetStateAction<PanePageTitle | null>>;
  status: HTMLDivElement | null;
} | null>(null);

/** Render the returned node to supply status and actions to the current pane's header. */
export function usePanePageHeader({ title, folderId = null, section, status, actions }: {
  title?: string;
  folderId?: string | null;
  section?: PanePageTitle['section'];
  status?: ReactNode;
  actions?: ReactNode;
}) {
  const pathname = usePathname();
  const target = useContext(PanePageHeaderTarget);
  const setTitle = target?.setTitle;

  useEffect(() => {
    if (!title || !setTitle) return;
    const entry: PanePageTitle = { pathname, title, folderId, ...(section && { section }) };
    setTitle(entry);
    return () => setTitle((current) => current === entry ? null : current);
  }, [folderId, pathname, section, setTitle, title]);

  return [
    target?.status && status ? createPortal(status, target.status, 'save-status') : null,
    actions ? <AdminPageActions key="page-actions">{actions}</AdminPageActions> : null,
  ];
}
