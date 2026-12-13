"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  sectionLabels,
  SECTION_KEY_TO_NUMBER,
} from "@/features/practice/model/sections";
import type {
  SectionKey,
  PracticeSelectionInput,
  TimeMode,
} from "@/features/practice/model/types";
import {
  extractTextFromRichJson,
  type JsonLike,
} from "@/features/question-engine/model/rich-text";
import { formatSpeedMultiplier } from "@/features/progress/lib/format-speed-multiplier";

const DEFAULT_QUESTION_COUNT = 20;

type SectionRow = {
  id: string;
  section_number: number;
  time_per_question: number | null;
  number_of_questions: number | null;
};

export type CategoryRow = {
  id: string;
  name: string;
  ucat_section_id: string;
  description: string | null;
};

function categoryDescriptionToText(description: unknown): string | null {
  if (description == null) return null;
  if (typeof description === "string") {
    const trimmed = description.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  const extracted = extractTextFromRichJson(description as JsonLike).trim();
  return extracted.length > 0 ? extracted : null;
}

async function fetchSections(): Promise<SectionRow[]> {
  const supabase = getSupabaseBrowserClient();
  const { data, error } = await supabase
    .from("vstudent_ucat_sections")
    .select("id,section_number,time_per_question,number_of_questions")
    .order("section_number");
  if (error) throw new Error(error.message);
  return (data ?? []) as SectionRow[];
}

async function fetchCategories(): Promise<CategoryRow[]> {
  const supabase = getSupabaseBrowserClient();
  const { data, error } = await supabase
    .from("vstudent_ucat_question_stem_categories")
    .select("id,name,ucat_section_id,description")
    .order("name");
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => ({
    id: row.id as string,
    name: row.name as string,
    ucat_section_id: row.ucat_section_id as string,
    description: categoryDescriptionToText(row.description),
  }));
}

function estimateExamTimeSeconds(
  section: SectionRow | null,
  questionCount: number,
): number | null {
  if (!section?.time_per_question) return null;
  const seconds = questionCount * section.time_per_question;
  return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : null;
}

const initialInput: PracticeSelectionInput = {
  section: "verbal_reasoning",
  unansweredOnly: true,
  incorrectOnly: false,
  categoryIds: [],
  timeMode: "exam",
  timeSpeedMultiplier: 1,
  customTimeMinutes: null,
  questionCount: DEFAULT_QUESTION_COUNT,
  timePerQuestionSeconds: null,
};

const initialPracticeInput: PracticeSelectionInput = {
  ...initialInput,
  timePerQuestionSeconds: 90,
};

export type PerformanceFilter = "any" | "unanswered" | "incorrect";

export type UsePracticeFiltersOptions = {
  /** API path for preview (matching count). */
  previewApiPath?: string;
  /** When 'perQuestion', show time-per-question controls instead of set-level time. For practice page. */
  timeControlType?: "set" | "perQuestion";
  /** When true, show Set/Unlimited toggle for question count (practice page). */
  showUnlimitedOption?: boolean;
};

export function usePracticeFilters(options: UsePracticeFiltersOptions = {}) {
  const {
    previewApiPath = "/api/ucat/practice-stems/preview",
    timeControlType = "set",
    showUnlimitedOption = false,
  } = options;

  const [input, setInput] = useState<PracticeSelectionInput>(
    timeControlType === "perQuestion" ? initialPracticeInput : initialInput,
  );
  const [questionCountMode, setQuestionCountMode] = useState<
    "set" | "unlimited"
  >("set");
  const sectionNumber = SECTION_KEY_TO_NUMBER[input.section];

  const sectionsQuery = useQuery({
    queryKey: ["ucat", "sections", "all"],
    queryFn: fetchSections,
  });

  const categoriesQuery = useQuery({
    queryKey: ["ucat", "categories", "all"],
    queryFn: fetchCategories,
  });

  const selectedSection = useMemo(
    () =>
      sectionsQuery.data?.find(
        (section) => section.section_number === sectionNumber,
      ) ??
      null,
    [sectionNumber, sectionsQuery.data],
  );

  const sectionCategories = useMemo(
    () =>
      categoriesQuery.data?.filter(
        (category) => category.ucat_section_id === selectedSection?.id,
      ) ?? [],
    [categoriesQuery.data, selectedSection],
  );

  const { data: matchingCount } = useQuery({
    queryKey: ["ucat", "stem-filters-preview", input],
    queryFn: async () => {
      const response = await fetch(previewApiPath, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error ?? "Failed to fetch preview");
      }
      const data = (await response.json()) as {
        totalMatchingQuestions: number;
      };
      return data.totalMatchingQuestions;
    },
    enabled: Boolean(selectedSection?.id && categoriesQuery.data),
  });

  const examTimeEstimateSeconds = useMemo(
    () => estimateExamTimeSeconds(selectedSection, input.questionCount),
    [selectedSection, input.questionCount],
  );

  const examTimeEstimateMinutes =
    examTimeEstimateSeconds != null
      ? Math.round(examTimeEstimateSeconds / 60)
      : null;

  const maxQuestionsInSection = selectedSection?.number_of_questions ?? 200;

  const lastSyncedSectionRef = useRef<number | null>(null);

  useEffect(() => {
    const count = selectedSection?.number_of_questions;
    if (
      selectedSection &&
      count != null &&
      count > 0 &&
      selectedSection.section_number === sectionNumber &&
      lastSyncedSectionRef.current !== sectionNumber
    ) {
      lastSyncedSectionRef.current = sectionNumber;
      setInput((c) => ({ ...c, questionCount: Math.max(1, count) }));
    }
  }, [sectionNumber, selectedSection]);

  useEffect(() => {
    if (maxQuestionsInSection < input.questionCount) {
      setInput((c) => ({
        ...c,
        questionCount: Math.max(1, maxQuestionsInSection),
      }));
    }
  }, [maxQuestionsInSection, input.questionCount]);

  // Per-question mode: when section changes or when switching to Timed, use section's time_per_question
  const sectionTimePerQuestionSeconds =
    selectedSection?.time_per_question ?? null;

  useEffect(() => {
    if (timeControlType !== "perQuestion" || !selectedSection) return;
    const sec = selectedSection.time_per_question;
    if (sec == null || sec <= 0) return;
    setInput((c) => {
      const isTimed =
        c.timePerQuestionSeconds != null && c.timePerQuestionSeconds > 0;
      if (isTimed) {
        return { ...c, timePerQuestionSeconds: sec };
      }
      return c;
    });
  }, [timeControlType, selectedSection]);

  const selectedSectionLabel = sectionLabels[input.section];

  const handleSectionChange = useCallback((section: SectionKey) => {
    setInput((current) => ({ ...current, section, categoryIds: [] }));
  }, []);

  const selectedCategories = useMemo(() => {
    if (input.categoryIds.length === 0) return sectionCategories;
    return sectionCategories.filter((c) => input.categoryIds.includes(c.id));
  }, [sectionCategories, input.categoryIds]);

  const handleCategoryChange = useCallback(
    (next: CategoryRow[]) => {
      setInput((current) => ({
        ...current,
        categoryIds:
          next.length === sectionCategories.length ? [] : next.map((c) => c.id),
      }));
    },
    [sectionCategories],
  );

  const performanceFilter: PerformanceFilter = input.unansweredOnly
    ? "unanswered"
    : input.incorrectOnly
      ? "incorrect"
      : "any";

  const handlePerformanceFilterChange = useCallback(
    (mode: PerformanceFilter) => {
      setInput((current) => ({
        ...current,
        unansweredOnly: mode === "unanswered",
        incorrectOnly: mode === "incorrect",
      }));
    },
    [],
  );

  const handleTimeModeChange = useCallback(
    (mode: TimeMode) => {
      setInput((current) => {
        const defaultCustomMinutes =
          examTimeEstimateMinutes != null && examTimeEstimateMinutes > 0
            ? examTimeEstimateMinutes
            : 60;
        return {
          ...current,
          timeMode: mode,
          timeSpeedMultiplier:
            mode === "speed"
              ? Math.min(2, Math.max(0.25, current.timeSpeedMultiplier ?? 1))
              : (current.timeSpeedMultiplier ?? 1),
          customTimeMinutes:
            mode === "custom"
              ? (current.customTimeMinutes ?? defaultCustomMinutes)
              : null,
        };
      });
    },
    [examTimeEstimateMinutes],
  );

  const handleTimeSpeedChange = useCallback((value: number) => {
    setInput((current) => ({
      ...current,
      timeSpeedMultiplier: Math.min(2, Math.max(0.25, value)),
    }));
  }, []);

  const handleQuestionCountChange = useCallback(
    (value: number) => {
      const raw =
        Number.isFinite(value) && value > 0
          ? Math.round(value)
          : DEFAULT_QUESTION_COUNT;
      const clamped = Math.min(raw, maxQuestionsInSection);
      setInput((current) => ({ ...current, questionCount: clamped }));
    },
    [maxQuestionsInSection],
  );

  const handleCustomTimeMinutesChange = useCallback((value: number | null) => {
    setInput((current) => ({ ...current, customTimeMinutes: value }));
  }, []);

  const handleTimePerQuestionChange = useCallback((value: number | null) => {
    setInput((current) => ({ ...current, timePerQuestionSeconds: value }));
  }, []);

  const handleQuestionCountModeChange = useCallback(
    (mode: "set" | "unlimited") => {
      setQuestionCountMode(mode);
    },
    [],
  );

  const speedTimeMinutes =
    examTimeEstimateMinutes != null && input.timeSpeedMultiplier > 0
      ? Math.round(examTimeEstimateMinutes / input.timeSpeedMultiplier)
      : null;

  const previewTimeLabel =
    timeControlType === "perQuestion"
      ? input.timePerQuestionSeconds != null && input.timePerQuestionSeconds > 0
        ? `${Number(input.timePerQuestionSeconds).toFixed(1)} sec per question`
        : "No time limit"
      : input.timeMode === "off"
        ? "No time limit"
        : input.timeMode === "exam"
          ? examTimeEstimateMinutes != null
            ? `${examTimeEstimateMinutes} min`
            : "—"
          : input.timeMode === "speed"
            ? speedTimeMinutes != null
              ? `${speedTimeMinutes} min (${formatSpeedMultiplier(input.timeSpeedMultiplier)} exam speed)`
              : "—"
            : input.customTimeMinutes != null
              ? `${input.customTimeMinutes} min (custom)`
              : "—";

  return {
    input,
    setInput,
    isLoading: sectionsQuery.isPending || categoriesQuery.isPending,
    loadFailed: sectionsQuery.isLoadingError || categoriesQuery.isLoadingError,
    retryFilters: () => {
      void sectionsQuery.refetch();
      void categoriesQuery.refetch();
    },
    selectedSection,
    sectionTimePerQuestionSeconds,
    sectionCategories,
    selectedCategories,
    matchingCount,
    maxQuestionsInSection,
    examTimeEstimateMinutes,
    selectedSectionLabel,
    performanceFilter,
    previewTimeLabel,
    handleSectionChange,
    handleCategoryChange,
    handlePerformanceFilterChange,
    handleTimeModeChange,
    handleTimeSpeedChange,
    handleQuestionCountChange,
    handleCustomTimeMinutesChange,
    handleTimePerQuestionChange,
    handleQuestionCountModeChange,
    sectionLabels,
    timeControlType,
    showUnlimitedOption,
    questionCountMode,
  };
}
