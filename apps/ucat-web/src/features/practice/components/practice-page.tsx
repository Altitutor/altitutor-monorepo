"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { UcatPageHeader } from "@/features/layout";
import { AppPageSkeleton } from "@/features/layout/components/app-page-skeleton";
import { usePracticeFilters } from "@/features/practice/hooks/use-practice-filters";
import {
  STEM_FILTERS_STEP_COPY,
  StemFiltersPanel,
  type StemFiltersWizardStep,
} from "@/features/practice/components/stem-filters-panel";
import type { PracticeSelectionInput } from "@/features/practice/model/types";
import type { PracticeSessionStartInput } from "@/features/practice/api/create-practice-session";
import {
  PracticeStartDialogs,
  usePracticeStart,
} from "@/features/practice/components/practice-start";
import type { PracticeReviewTiming } from "@/features/practice/lib/session-storage";
import { Button } from "@/components/ui/button";
import { UCAT_PRIMARY_ACTION_BUTTON } from "@/lib/ucat-surface-motion";
import { useUcatStaggerMotion } from "@/shared/hooks/use-ucat-stagger-motion";
import { resolvePracticeTimingScope } from "@/features/practice/model/practice-timing-policy";

export function PracticePage() {
  const { containerVariants, itemVariants } = useUcatStaggerMotion();
  const practiceStart = usePracticeStart();
  const filters = usePracticeFilters({
    timeControlType: "perQuestion",
    showUnlimitedOption: true,
  });
  const [reviewTiming, setReviewTiming] =
    useState<PracticeReviewTiming>("atEnd");
  const [wizardHeader, setWizardHeader] = useState<{
    title: string;
    subtitle: string;
    canGoBack: boolean;
    isTransitioning: boolean;
  }>({
    title: STEM_FILTERS_STEP_COPY[0].title,
    subtitle: STEM_FILTERS_STEP_COPY[0].subtitle,
    canGoBack: false,
    isTransitioning: false,
  });
  const wizardGoBackRef = useRef<(() => void) | null>(null);
  const handleWizardStepChange = useCallback((state: StemFiltersWizardStep) => {
    wizardGoBackRef.current = state.goBack;
    setWizardHeader((prev) => {
      if (
        prev.title === state.title &&
        prev.subtitle === state.subtitle &&
        prev.canGoBack === state.canGoBack &&
        prev.isTransitioning === state.isTransitioning
      ) {
        return prev;
      }
      return {
        title: state.title,
        subtitle: state.subtitle,
        canGoBack: state.canGoBack,
        isTransitioning: state.isTransitioning,
      };
    });
  }, []);
  useEffect(() => {
    if (
      resolvePracticeTimingScope({
        timePerQuestionSeconds: filters.input.timePerQuestionSeconds,
        unlimited: filters.questionCountMode === "unlimited",
        reviewTiming,
      }) === "invalid"
    ) {
      setReviewTiming("afterEachStem");
    }
  }, [
    filters.input.timePerQuestionSeconds,
    filters.questionCountMode,
    reviewTiming,
  ]);

  const buildStartInput = useCallback(
    (
      payload: PracticeSelectionInput & {
        unlimited?: boolean;
        reviewTiming: PracticeReviewTiming;
      },
      ucatSectionId: string,
    ): PracticeSessionStartInput => ({
      payload,
      ucatSectionId,
      filterMeta: {
        sectionLabel: filters.selectedSectionLabel,
        categoryLabels:
          payload.categoryIds.length > 0
            ? filters.selectedCategories.map((c) => c.name)
            : [],
        examTimePerQuestionSeconds: filters.sectionTimePerQuestionSeconds,
      },
    }),
    [
      filters.sectionTimePerQuestionSeconds,
      filters.selectedCategories,
      filters.selectedSectionLabel,
    ],
  );

  function handleStart() {
    const ucatSectionId = filters.selectedSection?.id;
    if (!ucatSectionId) return;
    const unlimited = filters.questionCountMode === "unlimited";
    const payload = {
      ...filters.input,
      unlimited: unlimited || undefined,
      reviewTiming,
    };
    practiceStart.start(buildStartInput(payload, ucatSectionId));
  }

  if (filters.loadFailed) {
    return (
      <div className="space-y-6">
        <UcatPageHeader title="Practice" />
        <p role="alert" className="text-sm text-muted-foreground">
          We couldn’t load the practice filters.
        </p>
        <Button type="button" onClick={filters.retryFilters}>
          Try again
        </Button>
      </div>
    );
  }

  if (filters.isLoading) {
    return <AppPageSkeleton variant="detail" />;
  }

  const actionButton = (
    <Button
      type="button"
      onClick={() => !practiceStart.isStarting && handleStart()}
      disabled={
        practiceStart.isStarting ||
        practiceStart.activeAttemptLoading ||
        !filters.selectedSection?.id
      }
      className={UCAT_PRIMARY_ACTION_BUTTON}
    >
      {practiceStart.isStarting || practiceStart.activeAttemptLoading
        ? "Loading…"
        : "Start practice"}
    </Button>
  );

  return (
    <motion.div
      className="space-y-6"
      variants={containerVariants}
      initial="hidden"
      animate="show"
    >
      <motion.div id="tour-practice-header" variants={itemVariants}>
        <UcatPageHeader
          title={wizardHeader.title}
          description={wizardHeader.subtitle}
          onBack={
            wizardHeader.canGoBack
              ? () => {
                  wizardGoBackRef.current?.();
                }
              : undefined
          }
          backDisabled={wizardHeader.isTransitioning}
        />
      </motion.div>
      <motion.div variants={itemVariants}>
        <StemFiltersPanel
          input={filters.input}
          selectedSection={filters.selectedSection}
          sectionCategories={filters.sectionCategories}
          selectedCategories={filters.selectedCategories}
          matchingCount={filters.matchingCount}
          maxQuestionsInSection={filters.maxQuestionsInSection}
          selectedSectionLabel={filters.selectedSectionLabel}
          performanceFilter={filters.performanceFilter}
          previewTimeLabel={filters.previewTimeLabel}
          sectionLabels={filters.sectionLabels}
          onSectionChange={filters.handleSectionChange}
          onCategoryChange={filters.handleCategoryChange}
          onPerformanceFilterChange={filters.handlePerformanceFilterChange}
          onTimeModeChange={filters.handleTimeModeChange}
          onTimeSpeedChange={filters.handleTimeSpeedChange}
          onQuestionCountChange={filters.handleQuestionCountChange}
          onCustomTimeMinutesChange={filters.handleCustomTimeMinutesChange}
          onTimePerQuestionChange={filters.handleTimePerQuestionChange}
          timeControlType="perQuestion"
          sectionTimePerQuestionSeconds={filters.sectionTimePerQuestionSeconds}
          showUnlimitedOption={filters.showUnlimitedOption}
          questionCountMode={filters.questionCountMode}
          onQuestionCountModeChange={filters.handleQuestionCountModeChange}
          reviewTiming={reviewTiming}
          onReviewTimingChange={setReviewTiming}
          fixedQuestionCountLimit={practiceStart.freeQuestionLimit}
          actionButton={actionButton}
          hideStepHeader
          onWizardStepChange={handleWizardStepChange}
        />
      </motion.div>
      <PracticeStartDialogs practiceStart={practiceStart} />
    </motion.div>
  );
}
