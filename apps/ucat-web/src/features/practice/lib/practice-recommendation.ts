import { SECTION_KEY_TO_NUMBER } from "../model/sections";
import type { SectionKey } from "../model/types";

export type PracticeRecommendation = {
  section: SectionKey;
  ucatSectionId: string;
  categoryIds: string[];
  categoryLabels: string[];
  questionTagIds: string[];
  excludeStemId?: string;
};

export function buildPracticeRecommendation({
  section,
  ucatSectionId,
  categoryIds,
  categoryLabels,
  questionTagIds,
  excludeStemId,
}: {
  section?: number | string | null;
  ucatSectionId?: string | null;
  categoryIds: string[];
  categoryLabels: string[];
  questionTagIds: string[];
  excludeStemId?: string;
}): PracticeRecommendation | null {
  const sectionKey = (Object.keys(SECTION_KEY_TO_NUMBER) as SectionKey[]).find(
    (key) => key === section || SECTION_KEY_TO_NUMBER[key] === section,
  );

  if (!sectionKey || !ucatSectionId || !(categoryIds.length || questionTagIds.length)) {
    return null;
  }

  return { section: sectionKey, ucatSectionId, categoryIds, categoryLabels, questionTagIds, excludeStemId };
}
