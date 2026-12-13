import type { TutorSearchEntity, TutorSubjectSummary } from '@altitutor/shared';
import type { FilterType } from '../utils/filtering';

export interface PaletteTopic {
  id: string;
  code: string | null;
  name: string | null;
}

export type ResourceScope =
  | { type: 'subject'; subject: TutorSubjectSummary }
  | { type: 'topic'; subject: TutorSubjectSummary; topic: PaletteTopic };

export type TutorCommandPaletteEntityResult = TutorSearchEntity & {
  href: string;
  parents: ResourceScope[];
};

export interface UseCommandPaletteSearchOptions {
  search: string;
  enabled?: boolean;
  selectedFilters: FilterType[];
  allFilterTypes: FilterType[];
}
