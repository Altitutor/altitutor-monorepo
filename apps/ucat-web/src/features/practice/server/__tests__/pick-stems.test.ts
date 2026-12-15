import type { SupabaseClient } from "@supabase/supabase-js";
import {
  maximumTieredWholeStemDose,
  maximumWholeStemDose,
  pickStems,
} from "../pick-stems";

describe("maximumWholeStemDose", () => {
  it("reports only a whole-stem dose that fits the target", () => {
    expect(maximumWholeStemDose([6, 6], 10)).toBe(6);
    expect(maximumWholeStemDose([12], 10)).toBe(0);
    expect(maximumWholeStemDose([7, 3, 6], 10)).toBe(10);
    expect(maximumTieredWholeStemDose([[6], [3], [4], []], 10)).toBe(9);
  });
});

describe("pickStems", () => {
  it("keeps tag-only recommendations relevant and excludes the source stem", async () => {
    const result = await pickStems(
      {} as SupabaseClient,
      {
        section: "verbal_reasoning",
        questionCount: 5,
        categoryIds: [],
        questionTagIds: ["inference"],
        recommendation: { excludeStemId: "source" },
        unansweredOnly: false,
        incorrectOnly: false,
        timeMode: "off",
        timeSpeedMultiplier: 1,
        customTimeMinutes: null,
      },
      {
        deterministic: true,
        preloaded: {
          sections: [
            {
              id: "section",
              section_number: 1,
              time_per_question: 60,
              number_of_questions: 44,
            },
          ],
          stems: [
            {
              id: "source",
              section_id: "section",
              question_stem_category_id: null,
              question_ids: ["reviewed"],
              question_tag_ids: ["inference"],
            },
            {
              id: "similar",
              section_id: "section",
              question_stem_category_id: null,
              question_ids: ["apply"],
              question_tag_ids: ["inference"],
            },
            {
              id: "unrelated",
              section_id: "section",
              question_stem_category_id: null,
              question_ids: ["other"],
              question_tag_ids: ["comprehension"],
            },
          ],
          attempts: [],
        },
      },
    );

    expect(result).toMatchObject({
      chosenStemIds: ["similar"],
      questionCount: 1,
      totalMatchingQuestions: 1,
    });
  });

  it("reuses a preloaded catalogue snapshot without issuing database queries", async () => {
    const from = jest.fn();
    const result = await pickStems(
      { from } as unknown as SupabaseClient,
      {
        section: "verbal_reasoning",
        questionCount: 2,
        categoryIds: ["category-1"],
        questionTagIds: ["tag-1"],
        unansweredOnly: false,
        incorrectOnly: false,
        timeMode: "off",
        timeSpeedMultiplier: 1,
        customTimeMinutes: null,
        timePerQuestionSeconds: null,
      },
      {
        deterministic: true,
        preloaded: {
          sections: [
            {
              id: "section-1",
              section_number: 1,
              time_per_question: 60,
              number_of_questions: 44,
            },
          ],
          stems: [
            {
              id: "stem-1",
              section_id: "section-1",
              question_stem_category_id: "category-1",
              question_ids: ["question-1", "question-2"],
              question_tag_ids: ["tag-1"],
            },
          ],
          attempts: [],
        },
      },
    );

    expect(result).toMatchObject({
      chosenStemIds: ["stem-1"],
      questionCount: 2,
    });
    expect(from).not.toHaveBeenCalled();
  });


  it("asks the database for matching tag-only stems before paging across the catalogue", async () => {
    const range = jest.fn(async () => ({
      data: [
        {
          id: "previously-correct-match",
          section_id: "section-1",
          question_stem_category_id: null,
          question_ids: ["same-skill-question"],
          question_tag_ids: ["skill"],
        },
      ],
      error: null,
    }));
    const overlaps = jest.fn(() => ({ order: jest.fn(() => ({ range })) }));
    const from = jest.fn((relation: string) => {
      if (relation === "vstudent_ucat_sections") {
        return {
          select: () => ({
            in: async () => ({
              data: [{ id: "section-1", section_number: 1, number_of_questions: 44 }],
              error: null,
            }),
          }),
        };
      }
      if (relation === "vstudent_ucat_practice_stem_index") {
        return { select: () => ({ eq: () => ({ overlaps }) }) };
      }
      if (relation === "vstudent_ucat_my_question_attempts") {
        return {
          select: () => ({
            in: () => ({
              eq: () => ({
                order: () => ({
                  range: async () => ({
                    data: [{
                      question_id: "same-skill-question",
                      is_submitted: true,
                      score: 1,
                    }],
                    error: null,
                  }),
                }),
              }),
            }),
          }),
        };
      }
      throw new Error("Unexpected practice selection relation");
    });
    const rpc = jest.fn(async () => ({
      data: { candidates: [], total_matching_questions: 1000 },
      error: null,
    }));

    const result = await pickStems({ from, rpc } as unknown as SupabaseClient, {
      section: "verbal_reasoning",
      questionCount: 5,
      categoryIds: [],
      questionTagIds: ["skill"],
      recommendation: {},
      unansweredOnly: false,
      incorrectOnly: false,
      timeMode: "off",
      timeSpeedMultiplier: 1,
      customTimeMinutes: null,
    });

    expect(overlaps).toHaveBeenCalledWith("question_tag_ids", ["skill"]);
    expect(rpc).not.toHaveBeenCalled();
    expect(result.chosenStemIds).toEqual(["previously-correct-match"]);
  });

  it("selects from one bounded database candidate response", async () => {
    const from = jest.fn((relation: string) => {
      if (relation === "vstudent_ucat_sections") {
        return {
          select: jest.fn(() => ({
            in: jest.fn(async () => ({
              data: [
                {
                  id: "section-1",
                  section_number: 1,
                  time_per_question: 60,
                  number_of_questions: 44,
                },
              ],
              error: null,
            })),
          })),
        };
      }

      throw new Error(`Unexpected relation: ${relation}`);
    });
    const rpc = jest.fn(async () => ({
      data: {
        total_matching_questions: 2,
        candidates: [
          {
            id: "stem-1",
            section_id: "section-1",
            question_stem_category_id: "category-1",
            question_ids: ["question-1", "question-2"],
            question_tag_ids: [],
            question_count: 2,
            matching_question_count: 2,
            fallback_tier: 1,
            matched_tag_ids: [],
          },
        ],
      },
      error: null,
    }));

    const result = await pickStems({ from, rpc } as unknown as SupabaseClient, {
      section: "verbal_reasoning",
      questionCount: 2,
      categoryIds: [],
      unansweredOnly: false,
      incorrectOnly: false,
      timeMode: "off",
      timeSpeedMultiplier: 1,
      customTimeMinutes: null,
      timePerQuestionSeconds: null,
    });

    expect(result.chosenStemIds).toEqual(["stem-1"]);
    expect(result.questionCount).toBe(2);
    expect(result.totalMatchingQuestions).toBe(2);
    expect(from.mock.calls.map(([relation]) => relation)).toEqual([
      "vstudent_ucat_sections",
    ]);
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("exhausts diverse unattempted tag matches before category-valid fallbacks", async () => {
    const sectionQuery = {
      select: jest.fn(() => ({
        in: jest.fn(async () => ({
          data: [
            {
              id: "section-1",
              section_number: 1,
              time_per_question: 60,
              number_of_questions: 44,
            },
          ],
          error: null,
        })),
      })),
    };
    const stems = [
      {
        id: "tag-a-1",
        section_id: "section-1",
        question_stem_category_id: "category-a",
        question_ids: ["question-a-1"],
        question_tag_ids: ["tag-a"],
      },
      {
        id: "tag-a-2",
        section_id: "section-1",
        question_stem_category_id: "category-a",
        question_ids: ["question-a-2"],
        question_tag_ids: ["tag-a"],
      },
      {
        id: "tag-b-1",
        section_id: "section-1",
        question_stem_category_id: "category-b",
        question_ids: ["question-b-1"],
        question_tag_ids: ["tag-b"],
      },
      {
        id: "untagged",
        section_id: "section-1",
        question_stem_category_id: "category-b",
        question_ids: ["question-u-1"],
        question_tag_ids: [],
      },
      {
        id: "outside-category",
        section_id: "section-1",
        question_stem_category_id: "category-c",
        question_ids: ["question-c-1"],
        question_tag_ids: ["tag-b"],
      },
    ];
    const from = jest.fn((relation: string) => {
      if (relation === "vstudent_ucat_sections") return sectionQuery;
      throw new Error(`Unexpected relation: ${relation}`);
    });
    const rpc = jest.fn(async () => ({
      data: {
        total_matching_questions: 4,
        candidates: stems
          .filter((stem) =>
            ["category-a", "category-b"].includes(
              stem.question_stem_category_id,
            ),
          )
          .map((stem) => ({
            ...stem,
            question_count: 1,
            matching_question_count: 1,
            fallback_tier: stem.question_tag_ids.length ? 0 : 1,
            matched_tag_ids: stem.question_tag_ids,
          })),
      },
      error: null,
    }));
    jest.spyOn(Math, "random").mockReturnValue(0.5);

    const result = await pickStems({ from, rpc } as unknown as SupabaseClient, {
      section: "verbal_reasoning",
      questionCount: 3,
      categoryIds: ["category-a", "category-b"],
      questionTagIds: ["tag-a", "tag-b"],
      unansweredOnly: false,
      incorrectOnly: false,
      timeMode: "off",
      timeSpeedMultiplier: 1,
      customTimeMinutes: null,
      timePerQuestionSeconds: null,
    });

    expect(result.chosenStemIds).toHaveLength(3);
    expect(result.chosenStemIds).toEqual(
      expect.arrayContaining(["tag-a-1", "tag-b-1"]),
    );
    expect(result.chosenStemIds).not.toContain("outside-category");
    expect(result.chosenStemIds.at(-1)).not.toBe("untagged");
    expect(rpc).toHaveBeenCalledWith(
      "get_student_ucat_practice_candidates",
      expect.objectContaining({
        p_category_ids: ["category-a", "category-b"],
      }),
    );
  });
});
