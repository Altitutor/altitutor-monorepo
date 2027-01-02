import type { SectionProgress } from "@altitutor/shared";

export type ProgressSummaryResponse = {
  sectionProgress: SectionProgress[];
  hasPartialSessionWork?: boolean;
};
