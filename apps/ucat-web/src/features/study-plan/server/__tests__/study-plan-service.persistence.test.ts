/** @jest-environment node */

import type { Database } from "@altitutor/shared";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  CURRENT_PREPARATION_VERSIONS,
  prepareStudent,
} from "@/features/preparation";
import {
  createExtraStudyTask,
  getCurrentPreparation,
  getStudyPlan,
  loadDevelopmentCatalogSandboxCase,
  saveStudyPlanProfile,
  suggestAlternativeStudyGuidance,
  updateStudyPlanTask,
} from "@/features/study-plan/server/study-plan-service";
import { generateExtraStudyTasks } from "@/features/study-plan/lib/generator";
import { buildAlternativeNextStep } from "@/features/study-plan/lib/next-step-guidance";
import { supabaseAdmin } from "@/lib/supabase/admin";

jest.mock("server-only", () => ({}));
jest.mock("@/features/preparation", () => {
  const actual = jest.requireActual("@/features/preparation");
  return { ...actual, prepareStudent: jest.fn() };
});
jest.mock("@/lib/supabase/admin", () => ({
  supabaseAdmin: { from: jest.fn(), rpc: jest.fn() },
}));
jest.mock("@/features/study-plan/lib/generator", () => {
  const actual = jest.requireActual("@/features/study-plan/lib/generator");
  return { ...actual, generateExtraStudyTasks: jest.fn() };
});
jest.mock("@/features/study-plan/lib/next-step-guidance", () => {
  const actual = jest.requireActual(
    "@/features/study-plan/lib/next-step-guidance",
  );
  return { ...actual, buildAlternativeNextStep: jest.fn() };
});

type QueryResult = { data: unknown; error: null; count?: number };
type RecordedUpdate = {
  table: string;
  payload: Record<string, unknown>;
  filters: Map<string, unknown>;
};
type RecordedUpsert = {
  table: string;
  payload: unknown;
};
type RecordedInsert = { table: string; payload: unknown };
type QueryChain = {
  select: jest.Mock<QueryChain, []>;
  update: jest.Mock<QueryChain, [Record<string, unknown>]>;
  insert: jest.Mock<QueryChain, [unknown]>;
  upsert: jest.Mock<QueryChain, [unknown]>;
  eq: jest.Mock<QueryChain, [string, unknown]>;
  or: jest.Mock<QueryChain, [string]>;
  is: jest.Mock<QueryChain, [string, unknown]>;
  lt: jest.Mock<QueryChain, [string, unknown]>;
  gte: jest.Mock<QueryChain, []>;
  lte: jest.Mock<QueryChain, [string, unknown]>;
  in: jest.Mock<QueryChain, [string, unknown]>;
  not: jest.Mock<QueryChain, []>;
  neq: jest.Mock<QueryChain, []>;
  order: jest.Mock<QueryChain, []>;
  range: jest.Mock<QueryChain, [number, number]>;
  limit: jest.Mock<QueryChain, []>;
  maybeSingle: jest.Mock<Promise<QueryResult>, []>;
  single: jest.Mock<Promise<QueryResult>, []>;
  then: (
    resolve: (value: QueryResult) => unknown,
    reject?: (reason: unknown) => unknown,
  ) => Promise<unknown>;
};

const profile = {
  id: "f5000000-0000-4000-8000-000000000001",
  student_id: "10000000-0000-0000-0000-000000000001",
  study_plan_enabled: true,
  target_score: 2400,
  test_year: 2026,
  test_date: "2026-09-01",
  available_days: [{ weekday: 2, maxMinutes: 60 }],
  preferred_mock_weekday: 2,
  setup_completed_at: "2026-08-01T00:00:00.000Z",
  last_generated_at: "2026-08-04T00:00:00.000Z",
  next_weekly_replan_on: "2026-08-18",
  created_at: "2026-08-01T00:00:00.000Z",
  updated_at: "2026-08-01T00:00:00.000Z",
};

const oldGeneration = {
  id: "6c3461ba-66ce-4a5f-8b46-4ea34d7b402f",
  student_id: "10000000-0000-0000-0000-000000000001",
  profile_id: "f5000000-0000-4000-8000-000000000001",
  reason: "weekly",
  planning_date: "2026-09-01",
  starts_on: "2026-08-04",
  ends_on: "2026-08-25",
  input_snapshot: {
    versions: {
      ...CURRENT_PREPARATION_VERSIONS,
      policy: "evidence-driven-preparation-policy-v2",
    },
    completedMockCount: 0,
  },
  projection_snapshot: {},
  capacity_risk: null,
  generated_at: "2026-08-04T00:00:00.000Z",
  superseded_at: null,
};

const replacementGeneration = {
  ...oldGeneration,
  id: "cc091e39-b2b8-423e-8c99-c396957ba091",
  reason: "significant_activity",
  input_snapshot: { versions: CURRENT_PREPARATION_VERSIONS },
  generated_at: "2026-08-11T00:00:00.000Z",
};

function createDatabaseHarness(
  options: {
    currentPolicy?: boolean;
    generalTaskHistory?: Array<{
      generation_id: string;
      learning_module_id: string;
      scheduled_date: string;
      status: "planned" | "partial" | "in_progress";
    }>;
    missedWorkCount?: number;
    studyPlanEnabled?: boolean;
    wasEnabled?: boolean;
    recentTimingEvidence?: boolean;
    completedMockCount?: number;
    taskType?: "practice" | "review";
    taskStatus?: "planned" | "in_progress" | "skipped";
    refreshDeadLetteredAt?: string;
  } = {},
) {
  const updates: RecordedUpdate[] = [];
  const upserts: RecordedUpsert[] = [];
  const inserts: RecordedInsert[] = [];
  let replacementPersisted = false;
  let profileUpserted = false;
  const activeGeneration = options.currentPolicy
    ? {
        ...oldGeneration,
        input_snapshot: { versions: CURRENT_PREPARATION_VERSIONS },
      }
    : oldGeneration;

  function resultFor(
    table: string,
    filters: Map<string, unknown>,
    single: boolean,
  ): QueryResult {
    if (table === "students" && single) {
      return {
        data: {
          id: "10000000-0000-0000-0000-000000000001",
          timezone: "Australia/Adelaide",
        },
        error: null,
      };
    }
    if (table === "vstudent_ucat_my_activity_start" && single) {
      return {
        data: {
          student_id: "10000000-0000-0000-0000-000000000001",
          timezone: "Australia/Adelaide",
        },
        error: null,
      };
    }
    if (table === "vstudent_ucat_study_plan_profiles" && single) {
      return { data: profile, error: null };
    }
    if (table === "ucat_student_study_plan_profiles" && single) {
      return {
        data: {
          ...profile,
          study_plan_enabled:
            profileUpserted && options.studyPlanEnabled != null
              ? options.studyPlanEnabled
              : (options.wasEnabled ?? true),
        },
        error: null,
      };
    }
    if (table === "ucat_student_study_plan_generations" && single) {
      return {
        data: replacementPersisted ? replacementGeneration : activeGeneration,
        error: null,
      };
    }
    if (table === "ucat_student_preparation_refresh_requests" && single) {
      return {
        data: options.refreshDeadLetteredAt
          ? {
              requested_at: "2026-08-11T00:00:00.000Z",
              completed_at: "2026-08-10T00:00:00.000Z",
              dead_lettered_at: options.refreshDeadLetteredAt,
            }
          : null,
        error: null,
      };
    }
    if (
      table === "ucat_student_study_plan_tasks" &&
      single &&
      filters.has("id")
    ) {
      return {
        data: {
          id: "a5980000-0000-4000-8000-000000000829",
          status: options.taskStatus ?? "planned",
          task_type: options.taskType ?? "practice",
          generation_id: "6c3461ba-66ce-4a5f-8b46-4ea34d7b402f",
          scheduled_date: "2026-08-11",
          sort_order: 0,
          started_at: null,
        },
        error: null,
      };
    }
    if (
      table === "ucat_student_study_plan_tasks" &&
      filters.get("section_id") === null
    ) {
      return {
        data: (options.generalTaskHistory ?? []).filter(
          (task) =>
            (!filters.has("generation_id") ||
              task.generation_id === filters.get("generation_id")) &&
            (!filters.has("scheduled_date") ||
              task.scheduled_date === filters.get("scheduled_date")) &&
            (!filters.has("scheduled_date:lte") ||
              task.scheduled_date <= String(filters.get("scheduled_date:lte"))),
        ),
        error: null,
      };
    }
    if (single) return { data: null, error: null };
    if (
      table === "ucat_student_study_plan_tasks" &&
      filters.has("scheduled_date:lt")
    ) {
      return {
        data: null,
        error: null,
        count: options.missedWorkCount ?? 0,
      };
    }
    if (table === "student_ucat_mock_attempts") {
      return {
        data: null,
        error: null,
        count: options.completedMockCount ?? 0,
      };
    }
    if (options.recentTimingEvidence && table === "ucat_sections") {
      return {
        data: [
          {
            id: "f659f363-ffcc-4ade-ad2f-8a9dd3a4dfcc",
            name: "Verbal Reasoning",
            section_number: 1,
            number_of_questions: 44,
            time_per_question: 40,
          },
        ],
        error: null,
      };
    }
    if (
      options.recentTimingEvidence &&
      table === "vstudent_ucat_preparation_timing_evidence"
    ) {
      return {
        data: [
          {
            evidence_session_id: "50000000-0000-0000-0000-000000000005",
            source: "practice",
            section_id: "f659f363-ffcc-4ade-ad2f-8a9dd3a4dfcc",
            completed_at: "2026-08-10T01:00:00.000Z",
            prescribed_pace: 1,
            observed_pace: 1,
            accuracy: 0.8,
            section_equivalents: 3,
            category_ids: [],
            breadth: "broad",
          },
        ],
        error: null,
      };
    }
    if (
      options.recentTimingEvidence &&
      table === "ucat_student_study_plan_generations"
    ) {
      return { data: [activeGeneration], error: null };
    }
    return { data: [], error: null };
  }

  function query(table: string) {
    let updatePayload: Record<string, unknown> | null = null;
    const filters = new Map<string, unknown>();
    const chain: QueryChain = {
      select: jest.fn((): QueryChain => chain),
      update: jest.fn((payload: Record<string, unknown>) => {
        updatePayload = payload;
        return chain;
      }),
      insert: jest.fn((payload: unknown) => {
        inserts.push({ table, payload });
        return chain;
      }),
      upsert: jest.fn((payload: unknown) => {
        upserts.push({ table, payload });
        if (table === "ucat_student_study_plan_profiles") {
          profileUpserted = true;
        }
        return chain;
      }),
      eq: jest.fn((column: string, value: unknown) => {
        filters.set(column, value);
        return chain;
      }),
      or: jest.fn((value: string) => {
        filters.set("or", value);
        return chain;
      }),
      is: jest.fn((column: string, value: unknown) => {
        filters.set(column, value);
        return chain;
      }),
      lt: jest.fn((column: string, value: unknown) => {
        filters.set(`${column}:lt`, value);
        return chain;
      }),
      gte: jest.fn(() => chain),
      lte: jest.fn((column: string, value: unknown) => {
        filters.set(`${column}:lte`, value);
        return chain;
      }),
      in: jest.fn((column: string, value: unknown) => {
        filters.set(`${column}:in`, value);
        return chain;
      }),
      not: jest.fn(() => chain),
      neq: jest.fn(() => chain),
      order: jest.fn(() => chain),
      range: jest.fn((_from: number, _to: number) => chain),
      limit: jest.fn(() => chain),
      maybeSingle: jest.fn(async () => resultFor(table, filters, true)),
      single: jest.fn(async () => resultFor(table, filters, true)),
      then: (
        resolve: (value: QueryResult) => unknown,
        reject?: (reason: unknown) => unknown,
      ) => {
        if (updatePayload) {
          updates.push({
            table,
            payload: updatePayload,
            filters: new Map(filters),
          });
        }
        return Promise.resolve(resultFor(table, filters, false)).then(
          resolve,
          reject,
        );
      },
    };
    return chain;
  }

  const admin = supabaseAdmin!;
  jest.mocked(admin.from).mockImplementation((table) => query(table) as never);
  const rpc = admin.rpc as unknown as jest.MockedFunction<
    (name: string, args: unknown) => Promise<QueryResult>
  >;
  rpc.mockImplementation((name, args) => {
    if (name === "ucat_preparation_skill_trainer_activities") {
      const { p_student_id } = args as { p_student_id: string };
      return query(name).eq(
        "student_id",
        p_student_id,
      ) as unknown as Promise<QueryResult>;
    }
    return (async () => {
      if (name === "get_ucat_skill_trainers_with_items") {
        return { data: [], error: null };
      }
      if (name === "get_student_ucat_score_projection_evidence") {
        return { data: [], error: null };
      }
      if (name === "get_student_ucat_completed_benchmark_sections") {
        return { data: [], error: null };
      }
      if (name === "get_student_ucat_activity_tag_weakness_signals") {
        return { data: [], error: null };
      }
      if (name === "ucat_study_plan_task_has_active_work") {
        return { data: false, error: null };
      }
      if (name === "get_student_ucat_study_plan_forecast_history") {
        return {
          data: {
            generations: [
              {
                id: activeGeneration.id,
                generated_at: activeGeneration.generated_at,
                superseded_at: activeGeneration.superseded_at,
                projection_snapshot: activeGeneration.projection_snapshot,
              },
            ],
            tasks: [],
          },
          error: null,
        };
      }
      if (name === "batch_update_ucat_study_plan_tasks") {
        const updates = (args as { p_updates?: unknown[] })?.p_updates ?? [];
        return { data: updates.length, error: null };
      }
      replacementPersisted = true;
      return { data: "cc091e39-b2b8-423e-8c99-c396957ba091", error: null };
    })();
  });

  const studentClient = {
    from: jest.fn((table: string) => query(table)),
  } as unknown as SupabaseClient<Database>;

  return { admin, studentClient, updates, upserts, inserts };
}

function mockReplacementPlan() {
  const activityCandidates = [
    {
      id: "canonical-practice-vr",
      kind: "practice",
      requirement: "optional",
      sectionId: "f659f363-ffcc-4ade-ad2f-8a9dd3a4dfcc",
      categoryIds: ["688dac8f-03e3-43aa-97e3-90a2f7e68b04"],
      questionTagIds: [],
      learningModuleId: null,
      skillTrainerId: null,
      sourceAttemptId: null,
      scope: "category",
      dose: { questionCount: 10, sectionEquivalents: 0.25 },
      duration: { practiceMinutes: 15, reviewMinutes: 5 },
      objective: "reliable_weakness",
      reasonCode: "preparation.practice.reliable_weakness",
      studentReason: "Reliable evidence shows this is useful next.",
      ranking: {
        milestone: 1,
        weakness: 2,
        uncertainty: 0,
        targetGap: 0,
        tagSampling: 0,
        missedExposure: 0,
        total: 3,
      },
    },
  ];
  jest.mocked(prepareStudent).mockReturnValue({
    generatedAt: "2026-08-11T00:00:00.000Z",
    seed: "replacement-seed",
    versions: CURRENT_PREPARATION_VERSIONS,
    timingProfile: {},
    progressionEvents: [],
    assessment: { sections: [] },
    currentScore: {
      status: "unavailable",
      currentEstimate: null,
      confidence: null,
      uncertainty: null,
      sections: [],
    },
    trajectory: { status: "unavailable", history: [], points: [] },
    immediateGuidance: [],
    activityCandidates,
    explanationTrace: [],
    plan: {
      tasks: [
        {
          scheduledDate: "2026-08-12",
          sortOrder: 0,
          taskType: "practice",
          title: "Regenerated future work",
          description: "Practice",
          rationale: "Respond to current evidence",
          estimatedMinutes: 20,
          targetUnits: 10,
          sectionId: null,
          questionStemCategoryId: null,
          questionTagId: null,
          learningModuleId: null,
          questionSetId: null,
          mockId: null,
          skillTrainerId: null,
          launchPath: "/practice",
          launchConfig: {},
        },
      ],
      endsOn: "2026-09-01",
      capacityRisk: {
        level: "none",
        availableStudyDaysPerWeek: 1,
        recommendedStudyDaysPerWeek: 2,
        outstandingSectionEquivalents: 1,
        schedulableSectionEquivalents: 2,
        message: null,
      },
      sectionTargets: [],
      readiness: { mode: "learning", sections: [] },
    },
  } as never);
}

describe("Study plan persistence orchestration (DEV-398 and ADR 0016)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers().setSystemTime(new Date("2026-08-11T01:00:00.000Z"));
    mockReplacementPlan();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("builds the development catalog preview without loading unused score evidence", async () => {
    const { studentClient } = createDatabaseHarness({ currentPolicy: true });

    await loadDevelopmentCatalogSandboxCase(
      studentClient,
      "10000000-0000-0000-0000-000000000001",
    );

    expect(studentClient.from).not.toHaveBeenCalledWith(
      "vstudent_ucat_score_projection_evidence",
    );
  });

  it("records a manual skip without regenerating the canonical plan", async () => {
    const { admin, studentClient, updates } = createDatabaseHarness();

    await updateStudyPlanTask(
      studentClient,
      "10000000-0000-0000-0000-000000000001",
      "a5980000-0000-4000-8000-000000000829",
      "skip",
    );

    expect(updates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          table: "ucat_student_study_plan_tasks",
          payload: expect.objectContaining({ status: "skipped" }),
        }),
      ]),
    );
    expect(updates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          payload: expect.objectContaining({ skipped_reason: "manual" }),
        }),
      ]),
    );
    expect(admin.rpc).not.toHaveBeenCalledWith(
      "replace_ucat_study_plan_generation",
      expect.anything(),
    );
  });

  it("delegates active-task discard to the atomic attempt lifecycle", async () => {
    const { admin, studentClient, updates } = createDatabaseHarness({
      taskStatus: "in_progress",
    });

    await updateStudyPlanTask(
      studentClient,
      "10000000-0000-0000-0000-000000000001",
      "a5980000-0000-4000-8000-000000000829",
      "discard",
    );

    expect(admin.rpc).toHaveBeenCalledWith("discard_ucat_study_plan_task", {
      p_student_id: "10000000-0000-0000-0000-000000000001",
      p_task_id: "a5980000-0000-4000-8000-000000000829",
    });
    expect(updates).toHaveLength(0);
  });

  it("does not recreate orphaned in-progress state when undoing a skip", async () => {
    const { admin, studentClient, updates } = createDatabaseHarness({
      taskStatus: "skipped",
    });

    await updateStudyPlanTask(
      studentClient,
      "10000000-0000-0000-0000-000000000001",
      "a5980000-0000-4000-8000-000000000829",
      "unskip",
    );

    expect(admin.rpc).toHaveBeenCalledWith(
      "ucat_study_plan_task_has_active_work",
      { p_task_id: "a5980000-0000-4000-8000-000000000829" },
    );
    expect(updates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          payload: expect.objectContaining({
            status: "planned",
            started_at: null,
          }),
        }),
      ]),
    );
  });

  it("loads current Preparation identity and plan profile through Student facades", async () => {
    const { admin, studentClient } = createDatabaseHarness();

    await getCurrentPreparation(
      studentClient,
      "10000000-0000-0000-0000-000000000001",
    );

    expect(studentClient.from).toHaveBeenCalledWith(
      "vstudent_ucat_my_activity_start",
    );
    expect(studentClient.from).toHaveBeenCalledWith(
      "vstudent_ucat_study_plan_profiles",
    );
    expect(
      jest
        .mocked(admin.from)
        .mock.calls.some(
          ([table]) => (table as string) === "ucat_student_study_plan_profiles",
        ),
    ).toBe(false);
  });

  it("reports a dead-lettered refresh separately from an in-progress refresh", async () => {
    const { studentClient } = createDatabaseHarness({
      currentPolicy: true,
      refreshDeadLetteredAt: "2026-08-11T01:00:00.000Z",
    });

    const plan = await getStudyPlan(
      studentClient,
      "10000000-0000-0000-0000-000000000001",
      {
        allowAutomaticReplan: false,
        reconcileTasks: false,
      },
    );

    expect(plan.refreshPending).toBe(false);
    expect(plan.refreshFailed).toBe(true);
  });

  it("persists review completion without advancing future work from scheduling", async () => {
    const { admin, studentClient, updates } = createDatabaseHarness({
      taskType: "review",
    });

    await updateStudyPlanTask(
      studentClient,
      "10000000-0000-0000-0000-000000000001",
      "a5980000-0000-4000-8000-000000000829",
      "complete",
    );

    expect(updates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          table: "ucat_student_study_plan_tasks",
          payload: expect.objectContaining({
            status: "completed",
            completed_units: 1,
          }),
        }),
      ]),
    );
    expect(admin.rpc).not.toHaveBeenCalledWith(
      "replace_ucat_study_plan_generation",
      expect.anything(),
    );
  });

  it("replaces future work after a newly completed mock", async () => {
    const { admin, studentClient } = createDatabaseHarness({
      currentPolicy: true,
      completedMockCount: 1,
    });

    await getStudyPlan(studentClient, "10000000-0000-0000-0000-000000000001", {
      reconcileTasks: false,
    });

    expect(prepareStudent).toHaveBeenCalledWith(
      expect.objectContaining({
        goal: expect.objectContaining({ preservePlanThrough: "2026-08-11" }),
        evidence: expect.objectContaining({ completedMockCount: 1 }),
      }),
    );
    expect(admin.rpc).toHaveBeenCalledWith(
      "replace_ucat_study_plan_generation",
      expect.objectContaining({ p_reason: "mock_completed" }),
    );
  });

  it("replaces an active generation when its preparation policy version is stale", async () => {
    const { admin, studentClient, upserts } = createDatabaseHarness();

    await getStudyPlan(studentClient, "10000000-0000-0000-0000-000000000001", {
      reconcileTasks: false,
    });

    expect(admin.rpc).toHaveBeenCalledWith(
      "get_student_ucat_score_projection_evidence",
      { p_student_id: "10000000-0000-0000-0000-000000000001" },
    );
    expect(admin.rpc).toHaveBeenCalledWith(
      "get_student_ucat_completed_benchmark_sections",
      { p_student_id: "10000000-0000-0000-0000-000000000001" },
    );
    expect(studentClient.from).not.toHaveBeenCalledWith(
      "vstudent_ucat_score_projection_evidence",
    );
    expect(admin.rpc).toHaveBeenCalledWith(
      "replace_ucat_study_plan_generation",
      expect.objectContaining({
        p_reason: "significant_activity",
        p_input_snapshot: expect.objectContaining({
          versions: CURRENT_PREPARATION_VERSIONS,
        }),
      }),
    );
    expect(
      upserts.some((upsert) => upsert.table === "ucat_preparation_snapshots"),
    ).toBe(false);
  });

  it("does not regenerate future work merely because the active generation contains missed work", async () => {
    const { admin, studentClient } = createDatabaseHarness({
      currentPolicy: true,
      missedWorkCount: 1,
    });

    await getStudyPlan(studentClient, "10000000-0000-0000-0000-000000000001", {
      reconcileTasks: false,
    });

    expect(admin.rpc).not.toHaveBeenCalledWith(
      "replace_ucat_study_plan_generation",
      expect.anything(),
    );
  });

  it("retires the calendar and persists recent-workload Preparation output when the plan is disabled", async () => {
    const { admin, studentClient, updates, upserts } = createDatabaseHarness({
      studyPlanEnabled: false,
      recentTimingEvidence: true,
    });

    await saveStudyPlanProfile(
      studentClient,
      "10000000-0000-0000-0000-000000000001",
      {
        studyPlanEnabled: false,
        targetScore: 2400,
        testYear: 2026,
        testDate: "2026-09-01",
        availableDays: [{ weekday: 2 }],
        preferredMockWeekday: 2,
        sjtPreference: "a_little",
      },
    );

    expect(prepareStudent).toHaveBeenCalledWith(
      expect.objectContaining({
        goal: expect.objectContaining({
          profile: expect.objectContaining({ studyPlanEnabled: false }),
        }),
        evidence: expect.objectContaining({
          forecast: expect.objectContaining({
            recentCoreSectionEquivalentsPerWeek: 1,
          }),
        }),
      }),
    );
    expect(updates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          table: "ucat_student_study_plan_generations",
          payload: expect.objectContaining({
            superseded_at: expect.any(String),
          }),
        }),
      ]),
    );
    expect(
      upserts.some((upsert) => upsert.table === "ucat_preparation_snapshots"),
    ).toBe(false);
    expect(admin.rpc).not.toHaveBeenCalledWith(
      "replace_ucat_study_plan_generation",
      expect.objectContaining({
        p_reason: "profile_changed",
      }),
    );
  });

  it("refreshes the Preparation snapshot for a Student who already has the plan disabled", async () => {
    const { admin, studentClient, upserts } = createDatabaseHarness({
      wasEnabled: false,
      studyPlanEnabled: false,
      recentTimingEvidence: true,
    });

    await saveStudyPlanProfile(
      studentClient,
      "10000000-0000-0000-0000-000000000001",
      {
        studyPlanEnabled: false,
        targetScore: 2400,
        testYear: 2026,
        testDate: "2026-09-01",
        availableDays: [{ weekday: 2 }],
        preferredMockWeekday: 2,
        sjtPreference: "a_little",
      },
    );

    expect(prepareStudent).toHaveBeenCalledWith(
      expect.objectContaining({
        goal: expect.objectContaining({
          profile: expect.objectContaining({ studyPlanEnabled: false }),
        }),
        evidence: expect.objectContaining({
          forecast: expect.objectContaining({
            recentCoreSectionEquivalentsPerWeek: 1,
          }),
        }),
      }),
    );
    expect(
      upserts.some((upsert) => upsert.table === "ucat_preparation_snapshots"),
    ).toBe(false);
    expect(admin.rpc).not.toHaveBeenCalledWith(
      "replace_ucat_study_plan_generation",
      expect.anything(),
    );
  });

  it("wires canonical Preparation candidates into alternative guidance", async () => {
    const { studentClient } = createDatabaseHarness();
    jest.mocked(buildAlternativeNextStep).mockReturnValue({
      taskType: "practice",
      title: "Canonical alternative",
      description: "Practice a useful section.",
      rationale: "Reliable evidence shows this is useful next.",
      estimatedMinutes: 20,
      sectionId: "f659f363-ffcc-4ade-ad2f-8a9dd3a4dfcc",
      questionStemCategoryId: "688dac8f-03e3-43aa-97e3-90a2f7e68b04",
      learningModuleId: null,
      questionSetId: null,
      mockId: null,
      skillTrainerId: null,
      launchPath: "/practice",
      launchConfig: { optional: true },
      sourceAttemptType: null,
      sourceAttemptId: null,
    });

    const alternative = await suggestAlternativeStudyGuidance(
      studentClient,
      "10000000-0000-0000-0000-000000000001",
      { excludedKeys: [], currentTaskTypes: [] },
    );

    expect(buildAlternativeNextStep).toHaveBeenCalledWith(
      expect.objectContaining({
        activityCandidates: [
          {
            id: "canonical-practice-vr",
            kind: "practice",
            requirement: "optional",
            sectionId: "f659f363-ffcc-4ade-ad2f-8a9dd3a4dfcc",
            categoryIds: ["688dac8f-03e3-43aa-97e3-90a2f7e68b04"],
            questionTagIds: [],
            learningModuleId: null,
            skillTrainerId: null,
            sourceAttemptId: null,
            scope: "category",
            dose: { questionCount: 10, sectionEquivalents: 0.25 },
            duration: { practiceMinutes: 15, reviewMinutes: 5 },
            objective: "reliable_weakness",
            reasonCode: "preparation.practice.reliable_weakness",
            studentReason: "Reliable evidence shows this is useful next.",
            ranking: {
              milestone: 1,
              weakness: 2,
              uncertainty: 0,
              targetGap: 0,
              tagSampling: 0,
              missedExposure: 0,
              total: 3,
            },
          },
        ],
        readiness: expect.objectContaining({ sections: [] }),
      }),
      { excludedKeys: [], currentTaskTypes: [] },
    );
    expect(alternative).toMatchObject({
      title: "Canonical alternative",
      launchConfig: { optional: true },
    });
  });

  it("wires canonical Preparation candidates into Give me more and persists the task", async () => {
    const { studentClient, inserts } = createDatabaseHarness({
      currentPolicy: true,
    });
    jest.mocked(generateExtraStudyTasks).mockReturnValue([
      {
        scheduledDate: "2026-08-11",
        sortOrder: 0,
        taskType: "practice",
        title: "Canonical extra practice",
        description: "Optional extension.",
        rationale: "Reliable evidence shows this is useful next.",
        estimatedMinutes: 20,
        targetUnits: 10,
        sectionId: "f659f363-ffcc-4ade-ad2f-8a9dd3a4dfcc",
        questionStemCategoryId: "688dac8f-03e3-43aa-97e3-90a2f7e68b04",
        questionTagId: null,
        learningModuleId: null,
        questionSetId: null,
        mockId: null,
        skillTrainerId: null,
        launchPath: "/practice",
        launchConfig: { optional: true },
      },
    ]);

    await createExtraStudyTask(
      studentClient,
      "10000000-0000-0000-0000-000000000001",
      {
        minutes: 30,
        sectionKey: null,
      },
    );

    expect(generateExtraStudyTasks).toHaveBeenCalledWith(
      expect.objectContaining({
        activityCandidates: [
          {
            id: "canonical-practice-vr",
            kind: "practice",
            requirement: "optional",
            sectionId: "f659f363-ffcc-4ade-ad2f-8a9dd3a4dfcc",
            categoryIds: ["688dac8f-03e3-43aa-97e3-90a2f7e68b04"],
            questionTagIds: [],
            learningModuleId: null,
            skillTrainerId: null,
            sourceAttemptId: null,
            scope: "category",
            dose: { questionCount: 10, sectionEquivalents: 0.25 },
            duration: { practiceMinutes: 15, reviewMinutes: 5 },
            objective: "reliable_weakness",
            reasonCode: "preparation.practice.reliable_weakness",
            studentReason: "Reliable evidence shows this is useful next.",
            ranking: {
              milestone: 1,
              weakness: 2,
              uncertainty: 0,
              targetGap: 0,
              tagSampling: 0,
              missedExposure: 0,
              total: 3,
            },
          },
        ],
        readiness: expect.objectContaining({ sections: [] }),
      }),
    );
    expect(inserts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          table: "ucat_student_study_plan_tasks",
          payload: expect.arrayContaining([
            expect.objectContaining({ title: "Canonical extra practice" }),
          ]),
        }),
      ]),
    );
  });
});
