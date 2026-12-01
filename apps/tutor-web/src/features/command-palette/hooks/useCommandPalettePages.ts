import { useMemo } from 'react';
import { useUcatAccess } from '@/features/ucat/shared/hooks/useUcatAccess';
import {
  staticPages,
  ucatPages,
  type CommandPalettePage,
} from '../config/commandPalette.config';

export function useCommandPalettePages(): CommandPalettePage[] {
  const ucatAccess = useUcatAccess();
  const isUcatTutor = Boolean(ucatAccess.data);

  return useMemo(() => {
    const pages = [...staticPages];
    if (isUcatTutor) pages.push(...ucatPages);
    return pages;
  }, [isUcatTutor]);
}
