"use client";

import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@altitutor/ui";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { UCAT_CLICKABLE_CARD_SELECTED } from "@/lib/ucat-surface-motion";
import type { PracticeRecommendation } from "../lib/practice-recommendation";
import { sectionLabels } from "../model/sections";
import { PracticeStartDialogs, usePracticeStart } from "./practice-start";

const QUESTION_COUNTS = [5, 10, 15, 20];

export function RecommendedPracticeButton({
  recommendation,
  source,
}: {
  recommendation: PracticeRecommendation;
  source: "lesson" | "question";
}) {
  const [open, setOpen] = useState(false);
  const [questionCount, setQuestionCount] = useState(10);
  const practiceStart = usePracticeStart();

  function start() {
    setOpen(false);
    practiceStart.start({
      ucatSectionId: recommendation.ucatSectionId,
      payload: {
        section: recommendation.section,
        categoryIds: recommendation.categoryIds,
        questionTagIds: recommendation.questionTagIds,
        recommendation: { excludeStemId: recommendation.excludeStemId },
        unansweredOnly: false,
        incorrectOnly: false,
        timeMode: "off",
        timeSpeedMultiplier: 1,
        customTimeMinutes: null,
        timePerQuestionSeconds: null,
        questionCount,
        reviewTiming: "atEnd",
      },
      filterMeta: {
        sectionLabel: sectionLabels[recommendation.section],
        categoryLabels: recommendation.categoryLabels,
      },
    });
  }

  return (
    <div className="space-y-2">
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <Button type="button" variant="outline" size="sm" disabled={practiceStart.isStarting}>
            {practiceStart.isStarting
              ? "Starting practice…"
              : source === "question"
                ? "Practise similar questions"
                : "Practise this topic"}
          </Button>
        </DialogTrigger>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader className="text-left">
            <DialogTitle>How many questions?</DialogTitle>
            <DialogDescription>
              We’ll choose up to that many questions that match {source === "question" ? "this question" : "this lesson"}.
            </DialogDescription>
          </DialogHeader>
          <div role="group" aria-label="Number of questions" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {QUESTION_COUNTS.map((count) => (
              <Button
                key={count}
                type="button"
                variant="outline"
                aria-pressed={questionCount === count}
                className={cn(
                  questionCount === count && [UCAT_CLICKABLE_CARD_SELECTED, "!border-transparent ring-1"],
                )}
                onClick={() => setQuestionCount(count)}
              >
                {count}
              </Button>
            ))}
          </div>
          <Button
            type="button"
            className="w-full"
            onClick={start}
            disabled={practiceStart.isStarting || practiceStart.activeAttemptLoading}
          >
            Start practice
          </Button>
        </DialogContent>
      </Dialog>
      {practiceStart.error ? (
        <p role="alert" className="text-sm text-destructive">
          {practiceStart.error.message}
        </p>
      ) : null}
      <PracticeStartDialogs practiceStart={practiceStart} />
    </div>
  );
}
