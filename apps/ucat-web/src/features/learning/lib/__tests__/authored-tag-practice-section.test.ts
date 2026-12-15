import { resolveAuthoredTagPracticeSection } from "../authored-tag-practice-section";

const taxonomy = [
  {
    id: "qr",
    parent_question_tag_id: null,
    ucat_section_id: "quantitative_reasoning",
  },
  { id: "graphs", parent_question_tag_id: "qr", ucat_section_id: null },
  { id: "percentages", parent_question_tag_id: "qr", ucat_section_id: null },
  {
    id: "dm",
    parent_question_tag_id: null,
    ucat_section_id: "decision_making",
  },
  { id: "general", parent_question_tag_id: null, ucat_section_id: null },
];

it("resolves multiple authored tags whose roots share one section", () => {
  expect(
    resolveAuthoredTagPracticeSection(["graphs", "percentages"], taxonomy),
  ).toBe("quantitative_reasoning");
});

it.each([[["graphs", "dm"]], [["graphs", "general"]], [["missing-tag"]], [[]]])(
  "rejects authored tag scope that does not resolve to one section (%j)",
  (ids) => {
    expect(resolveAuthoredTagPracticeSection(ids, taxonomy)).toBeNull();
  },
);
