import type { QuestionTagHierarchyRow } from "@/features/study-plan/lib/tag-hierarchy";

type ScopedTag = QuestionTagHierarchyRow & { ucat_section_id: string | null };

/** Resolve authored tag roots only when every tag belongs to the same section. */
export function resolveAuthoredTagPracticeSection(
  authoredTagIds: readonly string[],
  taxonomy: readonly ScopedTag[],
): string | null {
  const byId = new Map(taxonomy.map((tag) => [tag.id, tag]));
  const sectionIds = new Set<string>();

  for (const tagId of authoredTagIds) {
    let tag = byId.get(tagId);
    const visited = new Set<string>();
    while (tag?.parent_question_tag_id && !visited.has(tag.id)) {
      visited.add(tag.id);
      tag = byId.get(tag.parent_question_tag_id);
    }
    if (!tag?.ucat_section_id || tag.parent_question_tag_id) return null;
    sectionIds.add(tag.ucat_section_id);
  }

  return sectionIds.size === 1
    ? (sectionIds.values().next().value ?? null)
    : null;
}
