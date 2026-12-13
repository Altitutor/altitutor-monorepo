import type { Enums } from '@altitutor/shared';
import { formatResourceTypeLabel } from '@altitutor/shared';
import { frameLabel, topicLabel } from '../model';
import type { TutorCommandPaletteEntityResult } from '../types';

interface EntityDisplayText {
  title: string;
  subtitle: string | null;
}

export function getEntityDisplayText(result: TutorCommandPaletteEntityResult): EntityDisplayText {
  if (result.type === 'subject') {
    return {
      title: frameLabel({ type: 'subject', subject: result.data }),
      subtitle: result.data.curriculum || null,
    };
  }

  if (result.type === 'topic') {
    return { title: topicLabel(result.data), subtitle: null };
  }

  if (result.type === 'file') {
    const fileTypeLabel = result.data.type
      ? formatResourceTypeLabel(result.data.type as Enums<'resource_type'>)
      : '';
    const title = [result.data.code, fileTypeLabel].filter(Boolean).join(' ').trim();

    return {
      title,
      subtitle: result.data.filename,
    };
  }

  if (result.type === 'flashcards') {
    return { title: 'Flashcards', subtitle: null };
  }

  if (result.type === 'class') {
    return {
      title: result.data.short_name?.trim() || result.data.long_name?.trim() || 'Class',
      subtitle: result.data.long_name?.trim() || result.data.subject_name || null,
    };
  }

  return { title: '', subtitle: null };
}
