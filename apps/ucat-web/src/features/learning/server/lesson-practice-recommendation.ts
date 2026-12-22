import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@altitutor/shared";
import { resolveAuthoredTagPracticeSection } from "../lib/authored-tag-practice-section";
import type { LearningModuleBlockRow, LearningModuleRow } from "../types";
import { buildPracticeRecommendation } from "@/features/practice/lib/practice-recommendation";
import { expandQuestionTagIds } from "@/features/study-plan/lib/tag-hierarchy";
import { captureApiError } from "@/lib/sentry/capture-api-error";

/** Undefined allows example fallback. Null denotes an ambiguous authored scope. */
export async function fetchLessonPracticeRecommendation(
  admin: SupabaseClient<Database>,
  student: SupabaseClient<Database>,
  lesson: LearningModuleRow,
) {
  if (!lesson.id) return undefined;

  const categoryQuery = admin
    .from("ucat_learning_module_question_stem_categories")
    .select(
      "question_stem_category_id, question_stem_categories!inner(name, ucat_section_id, ucat_sections(section_number))",
    )
    .eq("learning_module_id", lesson.id);
  const [categories, tags, taxonomy] = await Promise.all([
    lesson.ucat_section_id
      ? categoryQuery.eq(
          "question_stem_categories.ucat_section_id",
          lesson.ucat_section_id,
        )
      : categoryQuery,
    admin
      .from("ucat_learning_module_question_tags")
      .select("question_tag_id")
      .eq("learning_module_id", lesson.id),
    admin
      .from("question_tags")
      .select("id, parent_question_tag_id, ucat_section_id"),
  ]);

  const error = categories.error ?? tags.error ?? taxonomy.error;
  if (error) {
    captureApiError(error, "/api/ucat/learning-modules/[id]");
    return undefined;
  }

  let mappings = categories.data ?? [];
  if (!lesson.ucat_section_id && mappings.length > 0) {
    const { data: visible, error: visibilityError } = await student
      .from("vstudent_ucat_question_stem_categories")
      .select("id")
      .in(
        "id",
        mappings.map((row) => row.question_stem_category_id),
      );
    if (visibilityError) {
      captureApiError(visibilityError, "/api/ucat/learning-modules/[id]");
      return undefined;
    }

    const visibleIds = new Set((visible ?? []).map((row) => row.id));
    mappings = mappings.filter((row) =>
      visibleIds.has(row.question_stem_category_id),
    );
    const sections = new Set(
      mappings.map((row) => row.question_stem_categories.ucat_section_id),
    );
    if (sections.size > 1) return null;
  }

  const authoredTagIds = (tags.data ?? []).map((row) => row.question_tag_id);
  const tagTaxonomy = taxonomy.data ?? [];
  const mappedCategory = mappings[0]?.question_stem_categories;
  let section =
    lesson.section_number ?? mappedCategory?.ucat_sections?.section_number;
  let ucatSectionId = lesson.ucat_section_id ?? mappedCategory?.ucat_section_id;

  if (!ucatSectionId && authoredTagIds.length > 0) {
    const tagSectionId = resolveAuthoredTagPracticeSection(
      authoredTagIds,
      tagTaxonomy,
    );
    if (!tagSectionId) return undefined;

    const { data: visibleSection, error: sectionError } = await student
      .from("vstudent_ucat_sections")
      .select("id, section_number")
      .eq("id", tagSectionId)
      .maybeSingle();
    if (sectionError) {
      captureApiError(sectionError, "/api/ucat/learning-modules/[id]");
      return undefined;
    }
    if (!visibleSection?.id || visibleSection.section_number == null)
      return undefined;

    section = visibleSection.section_number;
    ucatSectionId = visibleSection.id;
  }

  return (
    buildPracticeRecommendation({
      section,
      ucatSectionId,
      categoryIds: mappings.map((row) => row.question_stem_category_id),
      categoryLabels: mappings.map((row) => row.question_stem_categories.name),
      questionTagIds: expandQuestionTagIds(authoredTagIds, tagTaxonomy),
    }) ?? undefined
  );
}

const EXAMPLE_PRACTICE_METADATA =
  "question_stems!inner(section_id, ucat_sections(section_number), question_stem_categories(id,name)), questions_question_tags(tag_id)";

/** Only use example references already authorized by the student's lesson-block view. */
export async function fetchLessonPracticeRecommendationFromExamples(
  admin: SupabaseClient<Database>,
  lesson: LearningModuleRow,
  blocks: readonly LearningModuleBlockRow[],
) {
  const questionIds: string[] = [];
  const stemIds: string[] = [];
  for (const block of blocks) {
    if (block.block_type === "question" && block.question_id) {
      questionIds.push(block.question_id);
    }
    if (block.block_type === "question_stem" && block.question_stem_id) {
      stemIds.push(block.question_stem_id);
    }
  }

  if (!questionIds.length && !stemIds.length) return null;
  const fetchExamples = (column: "id" | "question_stem_id", ids: string[]) =>
    ids.length > 0
      ? admin
          .from("ucat_questions")
          .select(EXAMPLE_PRACTICE_METADATA)
          .in(column, [...new Set(ids)])
          .is("deleted_at", null)
          .is("question_stems.deleted_at", null)
          .eq("question_stems.status", "published")
      : Promise.resolve({ data: [], error: null });
  const [questions, stems] = await Promise.all([
    fetchExamples("id", questionIds),
    fetchExamples("question_stem_id", stemIds),
  ]);

  const error = questions.error ?? stems.error;
  if (error) {
    captureApiError(error, "/api/ucat/learning-modules/[id]");
    return null;
  }

  const examples = [...(questions.data ?? []), ...(stems.data ?? [])].filter(
    ({ question_stems: stem, questions_question_tags: tags }) =>
      (stem.question_stem_categories || tags.length > 0) &&
      (!lesson.ucat_section_id || stem.section_id === lesson.ucat_section_id),
  );
  const sectionIds = new Set(
    examples.map(({ question_stems: stem }) => stem.section_id),
  );
  const firstStem = examples[0]?.question_stems;
  if (!firstStem || sectionIds.size !== 1) return null;

  const categories = new Map<string, string>();
  const tagIds = new Set<string>();
  for (const {
    question_stems: stem,
    questions_question_tags: tags,
  } of examples) {
    const category = stem.question_stem_categories;
    if (category) categories.set(category.id, category.name);
    for (const { tag_id } of tags) tagIds.add(tag_id);
  }
  return buildPracticeRecommendation({
    section: lesson.section_number ?? firstStem.ucat_sections?.section_number,
    ucatSectionId: firstStem.section_id,
    categoryIds: [...categories.keys()],
    categoryLabels: [...categories.values()],
    questionTagIds: [...tagIds],
  });
}
