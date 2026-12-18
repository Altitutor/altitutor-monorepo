/** @jest-environment node */

import { createClient } from "@supabase/supabase-js";
import { finalizeExamAttemptOnServer } from "../finalize-attempt";
import { completeStudentSetAttempt } from "@/lib/ucat/set-attempts/complete-student-set-attempt";

jest.mock("@/lib/ucat/set-attempts/complete-student-set-attempt");
jest.mock("@/lib/ucat/practice-day-discount");

it("finalizes a mock in section order when PostgREST embeds each section as an object", async () => {
  const ensureSetOrder: string[] = [];
  const mockUpdates: unknown[] = [];
  const admin = createClient("http://localhost", "synthetic-key", {
    auth: { persistSession: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input));
        const selection = url.searchParams.get("select");
        switch (url.pathname) {
          case "/rest/v1/student_ucat_mock_attempts":
            if (init?.method === "PATCH") {
              mockUpdates.push(JSON.parse(String(init.body)));
              return Response.json([{ id: "mock-attempt" }]);
            }
            return Response.json([
              {
                ucat_mock_id: "mock",
                completed_at: mockUpdates.length
                  ? "2026-12-18T00:00:00Z"
                  : null,
                discarded_at: null,
                expired_at: null,
              },
            ]);
          case "/rest/v1/question_sets":
            if (selection === "id,sections") {
              return Response.json([
                { id: "verbal", sections: [{ section_number: 1 }] },
                { id: "judgement", sections: [{ section_number: 4 }] },
              ]);
            }
            expect(selection).toBe(
              "id,section:ucat_sections!inner(section_number)",
            );
            return Response.json([
              { id: "judgement", section: { section_number: 4 } },
              { id: "verbal", section: { section_number: 1 } },
            ]);
          case "/rest/v1/student_question_set_attempts":
            if (selection === "id") {
              const setId = url.searchParams.get("question_set_id")?.slice(3);
              ensureSetOrder.push(setId ?? "");
              return Response.json([{ id: `${setId}-attempt` }]);
            }
            return Response.json([
              {
                question_set_id: "verbal",
                score_points: 2,
                total_points: 3,
                scaled_score: 700,
              },
              {
                question_set_id: "judgement",
                score_points: 3,
                total_points: 4,
                scaled_score: 800,
              },
            ]);
          default:
            throw new Error(`Unexpected table: ${url.pathname}`);
        }
      },
    },
  });
  const answers = [
    {
      questionSetId: "verbal",
      questionId: "answered-question",
      isFlagged: true,
      wasTimed: true,
      mode: "mock" as const,
    },
  ];

  const finalize = () =>
    finalizeExamAttemptOnServer(
      admin,
      "student",
      "mock",
      "mock-attempt",
      answers,
      {
        grantDiscount: false,
      },
    );

  await expect(finalize()).resolves.toMatchObject({ newlyCompleted: true });
  expect(ensureSetOrder).toEqual(["verbal", "judgement"]);
  expect(completeStudentSetAttempt).toHaveBeenCalledWith(
    admin,
    "student",
    "verbal-attempt",
    [
      expect.objectContaining({
        questionId: "answered-question",
        isFlagged: true,
      }),
    ],
    { grantDiscount: false },
  );
  expect(completeStudentSetAttempt).toHaveBeenCalledWith(
    admin,
    "student",
    "judgement-attempt",
    [],
    { grantDiscount: false },
  );
  expect(mockUpdates).toEqual([
    expect.objectContaining({
      completed_at: expect.any(String),
      score_points: 2,
      total_points: 3,
      scaled_score: 700,
      engine_snapshot: null,
    }),
  ]);
  await expect(finalize()).resolves.toMatchObject({ newlyCompleted: false });
  expect(completeStudentSetAttempt).toHaveBeenCalledTimes(2);
  expect(mockUpdates).toHaveLength(1);
});
