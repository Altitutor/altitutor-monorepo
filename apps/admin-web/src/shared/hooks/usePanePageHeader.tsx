'use client';

import { createContext, useContext, useEffect, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { createPortal } from 'react-dom';
import { usePathname } from 'next/navigation';
import { AdminPageActions } from '@/shared/components/AdminPageActions';

export type PanePageTitle = { pathname: string; title: string; folderId: string | null };

export const PanePageHeaderTarget = createContext<{
  setTitle: Dispatch<SetStateAction<PanePageTitle | null>>;
  status: HTMLDivElement | null;
} | null>(null);

/** Render the returned node to supply status and actions to the current pane's header. */
export function usePanePageHeader({ title, folderId = null, status, actions }: {
  title?: string;
  folderId?: string | null;
  status?: ReactNode;
  actions?: ReactNode;
}) {
  const pathname = usePathname();
  const target = useContext(PanePageHeaderTarget);
  const setTitle = target?.setTitle;

  useEffect(() => {
    if (!title || !setTitle) return;
    const entry: PanePageTitle = { pathname, title, folderId };
    setTitle(entry);
    return () => setTitle((current) => current === entry ? null : current);
  }, [folderId, pathname, setTitle, title]);

  return [
    target?.status && status ? createPortal(status, target.status, 'save-status') : null,
    actions ? <AdminPageActions key="page-actions">{actions}</AdminPageActions> : null,
  ];
}
