"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Json } from "@altitutor/shared";
import { Button } from "@/components/ui/button";
import { LearningTextBlock } from "@/features/learning/components/learning-text-block";
import { getVideoEmbedUrl } from "@/features/learning/lib/video-embed-url";
import { StudentLiveTrainer } from "./student-live-trainer";
import { StudentLiveSet } from "./student-live-set";

type ModuleBlock = { id: string; block_type: string; content: Json | null; skill_trainer_id: string | null; question_id: string | null; question_stem_id: string | null };
type ModuleScore = { score_points: number | null; total_points: number | null; trainer_points: number | null };
type ModuleContent = {
  title: string;
  description: string | null;
  blocks: ModuleBlock[];
  activityCount: number;
  completeCount: number;
  completion: ModuleScore | null;
};

export function StudentLiveModule({ sessionId, blockId }: { sessionId: string; blockId: string }) {
  const [viewingContent, setViewingContent] = useState(false);
  const queryClient = useQueryClient();
  const queryKey = ["ucat", "live-session", sessionId, "module", blockId];
  const moduleUrl = `/api/ucat/live-sessions/${encodeURIComponent(sessionId)}`;
  const lessonQuery = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      const response = await fetch(`${moduleUrl}/module-content?blockId=${encodeURIComponent(blockId)}`, { cache: "no-store", signal });
      if (!response.ok) throw new Error("Could not load this learning module.");
      return await response.json() as ModuleContent;
    },
    retry: false,
  });
  const finish = useMutation({
    mutationFn: async () => {
      const response = await fetch(`${moduleUrl}/finish-module`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ blockId }),
      });
      const result: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const message = result && typeof result === "object" && "error" in result && typeof result.error === "string"
          ? result.error
          : "Could not finish this learning module.";
        throw new Error(message);
      }
      return result as ModuleScore;
    },
    onSuccess: async (completion) => {
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData<ModuleContent>(queryKey, (current) => current ? { ...current, completion } : current);
      setViewingContent(false);
    },
    onError: () => void queryClient.invalidateQueries({ queryKey }),
  });

  if (lessonQuery.isPending) return <p role="status">Loading learning module…</p>;
  if (!lessonQuery.data) return <p role="alert">{lessonQuery.error?.message}</p>;
  const lesson = lessonQuery.data;
  if (lesson.completion && !viewingContent) {
    const { score_points, total_points, trainer_points } = lesson.completion;
    return (
      <section className="space-y-3 rounded-lg border p-6">
        <div role="status" className="space-y-1">
          <h3 className="text-xl font-semibold">Learning module complete</h3>
          <p>{lesson.title}</p>
          {score_points !== null && total_points !== null ? <p>Score: {score_points} / {total_points}</p> : null}
          {trainer_points !== null ? <p>Skill trainer points: {trainer_points}</p> : null}
          <p className="text-muted-foreground">Wait for your tutor to advance the session.</p>
        </div>
        <Button type="button" variant="outline" onClick={() => setViewingContent(true)}>View learning module</Button>
      </section>
    );
  }
  return <article className="space-y-6"><header><h3 className="text-xl font-semibold">{lesson.title}</h3>{lesson.description ? <p className="text-muted-foreground">{lesson.description}</p> : null}</header>
    {lesson.blocks.map((block, index) => {
      const content = block.content && typeof block.content === "object" && !Array.isArray(block.content) ? block.content : {};
      if (block.block_type === "text") {
        const previous = lesson.blocks[index - 1];
        const solution = previous?.block_type === "question" || previous?.block_type === "question_stem";
        if (solution) return null;
        return block.content ? <div key={block.id}><LearningTextBlock block={block} onViewed={() => undefined} trackViewing={false} /></div> : null;
      }
      if (block.block_type === "video") {
        const url = typeof content.url === "string" ? getVideoEmbedUrl(content.url) : null;
        return url ? <div key={block.id} className="space-y-2"><div className="aspect-video w-full overflow-hidden rounded-lg border"><iframe src={url} title="Lesson video" className="size-full" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" /></div><p className="text-sm text-muted-foreground">If the video does not play, check your connection and try again.</p></div> : <p key={block.id}>Video URL not configured.</p>;
      }
      if (block.block_type === "file") {
        const query = new URLSearchParams({ blockId, moduleBlockId: block.id });
        const url = `/api/ucat/live-sessions/${encodeURIComponent(sessionId)}/module-file?${query}`;
        const label = typeof content.label === "string" ? content.label : "Lesson file";
        return <section key={block.id} className="space-y-3"><div className="flex justify-end"><a className="text-sm underline" href={`${url}&download=1`} target="_blank" rel="noreferrer">Download {label}</a></div><iframe src={url} title={label} className="h-[50vh] w-full rounded-lg border" /></section>;
      }
      if (lesson.completion) return null;
      if (block.block_type === "skill_trainer" && block.skill_trainer_id) return <StudentLiveTrainer key={block.id} sessionId={sessionId} blockId={blockId} moduleBlockId={block.id} />;
      if (block.block_type === "question" || block.block_type === "question_stem") {
        const questionId = block.block_type === "question" ? block.question_id : block.question_stem_id;
        return questionId ? <StudentLiveSet key={block.id} sessionId={sessionId} blockId={blockId} setId={questionId} initialAttempt={null} kind="questions" moduleBlockId={block.id} /> : <p key={block.id} role="alert">This lesson question is unavailable.</p>;
      }
      return null;
    })}
    {lesson.completion ? (
      <Button type="button" variant="outline" onClick={() => setViewingContent(false)}>Return to result</Button>
    ) : (
      <footer className="space-y-2">
        {lesson.completeCount < lesson.activityCount ? <p className="text-sm text-muted-foreground">{lesson.completeCount} of {lesson.activityCount} activities complete</p> : null}
        <Button type="button" disabled={lesson.completeCount !== lesson.activityCount || finish.isPending} onClick={() => finish.mutate()}>
          {finish.isPending ? "Finishing…" : "Finish learning module"}
        </Button>
        {finish.isError ? <p role="alert">{finish.error.message}</p> : null}
      </footer>
    )}
  </article>;
}
