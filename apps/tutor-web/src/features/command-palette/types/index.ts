import type { TutorSearchEntity, TutorSubjectSummary } from '@altitutor/shared';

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
