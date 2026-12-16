"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { RichContentBlock } from "@/features/question-engine/components/rich-content-block";

type ReviewQuestion = {
  position: number;
  content: {
    stem: { stemText: unknown };
    question: { questionText: unknown; answerExplanation: unknown };
    answerOptions: Array<{ id: string; answerText: unknown; answerKeyValue: string | null }>;
  };
  response: { kind: "single_select"; selectedOptionId: string | null } | { kind: "placement"; placements: Record<string, string> } | null;
};

function Content({ value }: { value: unknown }) {
  return <RichContentBlock json={value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null} plainText={typeof value === "string" ? value : ""} textTone="theme" />;
}

export function StudentSessionSetReview({ sessionId, blockId, moduleBlockId, kind = "set", liveFeedback = false }: { sessionId: string; blockId: string; moduleBlockId?: string; kind?: "set" | "questions" | "mock"; liveFeedback?: boolean }) {
  const [open, setOpen] = useState(false);
  const action = moduleBlockId ? liveFeedback ? "module-questions-feedback" : "module-questions-review" : kind === "mock" ? "mock-review" : kind === "questions" ? "questions-review" : "set-review";
  const review = useQuery({
    queryKey: ["ucat", "live-session", sessionId, action, blockId, moduleBlockId], enabled: open,
    queryFn: async () => {
      const query = new URLSearchParams({ blockId, ...(moduleBlockId ? { moduleBlockId } : {}) });
      const response = await fetch(`/api/ucat/live-sessions/${encodeURIComponent(sessionId)}/${action}?${query}`, { cache: "no-store" });
      if (!response.ok) throw new Error("Could not load this attempt.");
      return await response.json() as { questions: ReviewQuestion[] };
    },
  });
  return <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)} className="mt-3">
    <summary className="cursor-pointer font-medium">Review answers</summary>
    {review.isPending ? <p role="status">Loading attempt…</p> : review.isError ? <p role="alert">{review.error.message}</p> : <ol className="space-y-4 pt-3">{review.data.questions.map(({ content, response, position }) => <li key={position} className="space-y-2 rounded-lg border p-4">
      <h4 className="font-semibold">Question {position}</h4><Content value={content.stem.stemText} /><Content value={content.question.questionText} />
      <ul className="space-y-2">{content.answerOptions.map((option) => {
        const selected = response?.kind === "single_select" && response.selectedOptionId === option.id;
        const placement = response?.kind === "placement" ? response.placements[option.id] : undefined;
        return <li key={option.id} className="rounded border p-2"><Content value={option.answerText} /><p className="text-sm text-muted-foreground">{selected ? "Your answer · " : placement ? `Your answer: ${placement} · ` : ""}{option.answerKeyValue ? `Expected: ${option.answerKeyValue}` : ""}</p></li>;
      })}</ul>
      {!response || (response.kind === "single_select" && !response.selectedOptionId) || (response.kind === "placement" && Object.keys(response.placements).length === 0) ? <p>Not answered</p> : null}
      {content.question.answerExplanation ? <div><h5 className="font-medium">Explanation</h5><Content value={content.question.answerExplanation} /></div> : null}
    </li>)}</ol>}
  </details>;
}
