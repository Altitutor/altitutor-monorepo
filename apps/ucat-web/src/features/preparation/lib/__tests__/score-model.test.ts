import {
  classifyScoreEvidence,
  estimateRepresentativeScore,
  type RepresentativeScoreEvidence,
} from "../score-model";

const NOW = "2026-08-11T00:00:00.000Z";

function evidence(
  overrides: Partial<RepresentativeScoreEvidence> = {},
): RepresentativeScoreEvidence {
  return {
    evidenceSessionId: "session-1",
    source: "set",
    sectionId: "vr",
    sectionNumber: 1,
    completedAt: NOW,
    marksAwarded: 22,
    marksAvailable: 44,
    questionCount: 44,
    sectionQuestionCount: 44,
    sectionCategoryCount: 4,
    wasTimed: true,
    prescribedPace: 1,
    breadth: "broad",
    feedbackWithheld: true,
    isStudentGenerated: false,
    categoryIds: ["category-a", "category-b"],
    ...overrides,
  };
}

describe("representative score model", () => {
  it("classifies only standard, broad, feedback-withheld evidence as representative", () => {
    expect(classifyScoreEvidence(evidence())).toBe("representative_full");
    expect(
      classifyScoreEvidence(
        evidence({ questionCount: 22, marksAvailable: 22 }),
      ),
    ).toBe("representative_partial");
    expect(classifyScoreEvidence(evidence({ breadth: "narrow" }))).toBe(
      "representative_full",
    );
    expect(classifyScoreEvidence(evidence({ prescribedPace: 0.8 }))).toBe(
      "learning_only",
    );
    expect(classifyScoreEvidence(evidence({ feedbackWithheld: false }))).toBe(
      "learning_only",
    );
    expect(classifyScoreEvidence(evidence({ isStudentGenerated: true }))).toBe(
      "learning_only",
    );
    expect(
      classifyScoreEvidence(
        evidence({ breadth: "mixed", questionCount: 22, marksAvailable: 22 }),
      ),
    ).toBe("representative_partial");
  });

  it("pools complementary small sets but withholds repeated narrow coverage", () => {
    const complementary = estimateRepresentativeScore({
      now: NOW,
      modelVersion: "representative-score-v2",
      evidence: [
        evidence({
          evidenceSessionId: "small-a",
          marksAwarded: 7,
          marksAvailable: 12,
          questionCount: 12,
          breadth: "narrow",
          sectionCategoryCount: 5,
          categoryIds: ["category-a"],
        }),
        evidence({
          evidenceSessionId: "small-b",
          marksAwarded: 7,
          marksAvailable: 12,
          questionCount: 12,
          breadth: "narrow",
          sectionCategoryCount: 5,
          categoryIds: ["category-b"],
        }),
        evidence({
          evidenceSessionId: "small-c",
          marksAwarded: 7,
          marksAvailable: 12,
          questionCount: 12,
          breadth: "narrow",
          sectionCategoryCount: 5,
          categoryIds: ["category-c"],
        }),
      ],
    });
    const repeatedNarrow = estimateRepresentativeScore({
      now: NOW,
      modelVersion: "representative-score-v2",
      evidence: [
        evidence({
          evidenceSessionId: "small-a-1",
          marksAwarded: 7,
          marksAvailable: 12,
          questionCount: 12,
          breadth: "narrow",
          categoryIds: ["category-a"],
        }),
        evidence({
          evidenceSessionId: "small-a-2",
          marksAwarded: 7,
          marksAvailable: 12,
          questionCount: 12,
          breadth: "narrow",
          categoryIds: ["category-a"],
        }),
      ],
    });

    expect(complementary.sections[0]?.status).toBe("available");
    expect(repeatedNarrow.sections[0]?.status).toBe("unavailable");
  });

  it("pools marks before conversion, including DM partial marks and omissions", () => {
    const result = estimateRepresentativeScore({
      now: NOW,
      modelVersion: "representative-score-v1",
      evidence: [
        evidence({
          evidenceSessionId: "dm-1",
          sectionId: "dm",
          sectionNumber: 2,
          marksAwarded: 12.5,
          marksAvailable: 23.5,
          questionCount: 18,
          sectionQuestionCount: 35,
        }),
        evidence({
          evidenceSessionId: "dm-2",
          sectionId: "dm",
          sectionNumber: 2,
          marksAwarded: 0,
          marksAvailable: 23.5,
          questionCount: 18,
          sectionQuestionCount: 35,
        }),
      ],
    });

    expect(result.sections[0]).toMatchObject({
      sectionId: "dm",
      qualifyingEvidenceCount: 2,
      representativeMarksAwarded: 12.5,
      representativeMarksAvailable: 47,
    });
    expect(result.sections[0]!.currentEstimate).toBe(480);
  });

  it("withholds a section estimate below half an equivalent", () => {
    const result = estimateRepresentativeScore({
      now: NOW,
      modelVersion: "representative-score-v1",
      evidence: [
        evidence({ questionCount: 20, marksAvailable: 20, marksAwarded: 18 }),
      ],
    });

    expect(result.sections[0]!.status).toBe("unavailable");
  });

  it("keeps an old half-equivalent estimate provisional rather than expiring it", () => {
    const result = estimateRepresentativeScore({
      now: NOW,
      modelVersion: "representative-score-v1",
      evidence: [
        evidence({
          completedAt: "2026-05-13T00:00:00.000Z",
          questionCount: 22,
          marksAvailable: 22,
          marksAwarded: 11,
        }),
      ],
    });

    expect(result.sections[0]!.status).toBe("available");
    expect(result.sections[0]!.confidence).toBe("low");
  });

  it("gives recent repeated evidence more influence than one old conflict", () => {
    const result = estimateRepresentativeScore({
      now: NOW,
      modelVersion: "representative-score-v1",
      evidence: [
        evidence({
          evidenceSessionId: "old",
          completedAt: "2026-05-13T00:00:00.000Z",
          marksAwarded: 44,
        }),
        evidence({ evidenceSessionId: "recent-1", marksAwarded: 22 }),
        evidence({ evidenceSessionId: "recent-2", marksAwarded: 22 }),
      ],
    });

    expect(result.sections[0]!.currentEstimate).toBeLessThan(650);
  });

  it("reports a qualifying perfect half-section as 900 with low confidence", () => {
    const result = estimateRepresentativeScore({
      now: NOW,
      modelVersion: "representative-score-v3",
      evidence: [
        evidence({ questionCount: 22, marksAwarded: 22, marksAvailable: 22 }),
      ],
    });

    expect(result.sections[0]).toMatchObject({
      status: "available",
      currentEstimate: 900,
      confidence: "low",
    });
  });

  it("keeps section and total estimates fixed when only the clock advances", () => {
    const evidenceRows = [
      evidence({ evidenceSessionId: "vr", marksAwarded: 5 }),
      evidence({
        evidenceSessionId: "dm",
        sectionId: "dm",
        sectionNumber: 2,
        marksAwarded: 5,
        marksAvailable: 47,
      }),
      evidence({
        evidenceSessionId: "qr",
        sectionId: "qr",
        sectionNumber: 3,
        marksAwarded: 5,
        marksAvailable: 36,
      }),
    ];
    const first = estimateRepresentativeScore({
      now: NOW,
      modelVersion: "representative-score-v3",
      evidence: evidenceRows,
    });
    const later = estimateRepresentativeScore({
      now: "2026-09-25T00:00:00.000Z",
      modelVersion: "representative-score-v3",
      evidence: evidenceRows,
    });

    expect(first.confidence).toBe("medium");
    expect(later.confidence).toBe("low");
    expect(later.currentEstimate).toBe(first.currentEstimate);
    expect(later.sections.map((section) => section.currentEstimate)).toEqual(
      first.sections.map((section) => section.currentEstimate),
    );
  });

  it("weights newer qualifying attempts by order within the section", () => {
    const strong = evidence({ evidenceSessionId: "strong", marksAwarded: 40 });
    const weak = evidence({ evidenceSessionId: "weak", marksAwarded: 10 });
    const score = (rows: RepresentativeScoreEvidence[]) =>
      estimateRepresentativeScore({
        now: NOW,
        modelVersion: "representative-score-v3",
        evidence: rows,
      }).sections.find((section) => section.sectionId === "vr")
        ?.currentEstimate;

    const olderWeak = { ...weak, completedAt: "2026-06-01T00:00:00.000Z" };
    const strongLatest = score([strong, olderWeak]);
    const weakLatest = score([
      weak,
      { ...strong, completedAt: olderWeak.completedAt },
    ]);

    expect(strongLatest).toBeGreaterThan(weakLatest!);
    expect(strongLatest).toBe(
      score([
        strong,
        { ...olderWeak, completedAt: "2026-08-10T00:00:00.000Z" },
      ]),
    );
    expect(strongLatest).toBe(
      score([
        olderWeak,
        evidence({ evidenceSessionId: "untimed", wasTimed: false }),
        evidence({
          evidenceSessionId: "qr",
          sectionId: "qr",
          sectionNumber: 3,
        }),
        strong,
      ]),
    );
  });

  it("counts repeated rows from one session only once", () => {
    const single = estimateRepresentativeScore({
      now: NOW,
      modelVersion: "representative-score-v1",
      evidence: [evidence()],
    });
    const repeatedRow = estimateRepresentativeScore({
      now: NOW,
      modelVersion: "representative-score-v1",
      evidence: [evidence(), evidence()],
    });

    expect(repeatedRow.sections[0]).toEqual(single.sections[0]);
  });

  it("uses omission-inclusive available marks to qualify a completed form", () => {
    const result = estimateRepresentativeScore({
      now: NOW,
      modelVersion: "representative-score-v1",
      evidence: [
        evidence({
          questionCount: 10,
          marksAwarded: 0,
          marksAvailable: 44,
        }),
      ],
    });

    expect(result.sections[0]).toMatchObject({
      status: "available",
      representativeMarksAwarded: 0,
      representativeMarksAvailable: 44,
    });
  });

  it("maps pooled accuracy through the section-specific scoring authority", () => {
    const result = estimateRepresentativeScore({
      now: NOW,
      modelVersion: "representative-score-v1",
      evidence: [evidence({ marksAwarded: 22 })],
    });

    expect(result.sections[0]!.currentEstimate).toBe(570);
  });

  it("widens uncertainty when independent sessions conflict", () => {
    const consistent = estimateRepresentativeScore({
      now: NOW,
      modelVersion: "representative-score-v1",
      evidence: [
        evidence({ evidenceSessionId: "a", marksAwarded: 22 }),
        evidence({ evidenceSessionId: "b", marksAwarded: 22 }),
      ],
    });
    const inconsistent = estimateRepresentativeScore({
      now: NOW,
      modelVersion: "representative-score-v1",
      evidence: [
        evidence({ evidenceSessionId: "a", marksAwarded: 40 }),
        evidence({ evidenceSessionId: "b", marksAwarded: 4 }),
      ],
    });

    expect(inconsistent.sections[0]!.uncertainty).toBeGreaterThan(
      consistent.sections[0]!.uncertainty!,
    );
  });

  it("narrows uncertainty across independent consistent sessions", () => {
    const oneFull = estimateRepresentativeScore({
      now: NOW,
      modelVersion: "representative-score-v1",
      evidence: [evidence()],
    });
    const twoHalf = estimateRepresentativeScore({
      now: NOW,
      modelVersion: "representative-score-v1",
      evidence: [
        evidence({ evidenceSessionId: "half-a", questionCount: 22, marksAvailable: 22, marksAwarded: 11 }),
        evidence({ evidenceSessionId: "half-b", questionCount: 22, marksAvailable: 22, marksAwarded: 11 }),
      ],
    });

    expect(twoHalf.sections[0]!.uncertainty).toBeLessThan(
      oneFull.sections[0]!.uncertainty!,
    );
  });

  it("moves modestly for one conflict and honestly for repeated recent evidence", () => {
    const baseline = estimateRepresentativeScore({
      now: NOW,
      modelVersion: "representative-score-v1",
      evidence: [
        evidence({ evidenceSessionId: "base-a", marksAwarded: 30 }),
        evidence({ evidenceSessionId: "base-b", marksAwarded: 30 }),
        evidence({ evidenceSessionId: "base-c", marksAwarded: 30 }),
      ],
    });
    const oneConflict = estimateRepresentativeScore({
      now: NOW,
      modelVersion: "representative-score-v1",
      evidence: [
        evidence({ evidenceSessionId: "base-a", marksAwarded: 30 }),
        evidence({ evidenceSessionId: "base-b", marksAwarded: 30 }),
        evidence({ evidenceSessionId: "base-c", marksAwarded: 30 }),
        evidence({ evidenceSessionId: "conflict", marksAwarded: 5 }),
      ],
    });
    const repeatedPoor = estimateRepresentativeScore({
      now: NOW,
      modelVersion: "representative-score-v1",
      evidence: ["a", "b", "c"].map((id) =>
        evidence({ evidenceSessionId: `poor-${id}`, marksAwarded: 5 }),
      ),
    });
    const repeatedStrong = estimateRepresentativeScore({
      now: NOW,
      modelVersion: "representative-score-v1",
      evidence: ["a", "b", "c"].map((id) =>
        evidence({ evidenceSessionId: `strong-${id}`, marksAwarded: 39 }),
      ),
    });

    expect(oneConflict.sections[0]!.currentEstimate).toBeLessThan(
      baseline.sections[0]!.currentEstimate!,
    );
    expect(oneConflict.sections[0]!.currentEstimate).toBeGreaterThan(
      repeatedPoor.sections[0]!.currentEstimate!,
    );
    expect(repeatedStrong.sections[0]!.currentEstimate).toBeGreaterThan(
      baseline.sections[0]!.currentEstimate!,
    );
    expect(oneConflict.sections[0]!.uncertainty).toBeGreaterThan(
      baseline.sections[0]!.uncertainty!,
    );
  });

  it("aggregates cognitive section distributions and keeps SJT separate", () => {
    const result = estimateRepresentativeScore({
      now: NOW,
      modelVersion: "representative-score-v1",
      evidence: [1, 2, 3, 4].map((sectionNumber) =>
        evidence({
          evidenceSessionId: `section-${sectionNumber}`,
          sectionId: `section-${sectionNumber}`,
          sectionNumber,
          marksAwarded: 22,
        }),
      ),
    });

    expect(result.currentEstimate).toBe(1760);
    expect(result.situationalJudgement?.sectionNumber).toBe(4);
    expect(result.modelVersion).toBe("representative-score-v1");
  });
});
