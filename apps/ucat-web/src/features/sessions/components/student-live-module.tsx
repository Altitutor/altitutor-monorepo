"use client";

import { useQuery } from "@tanstack/react-query";
import type { Json } from "@altitutor/shared";
import { LearningTextBlock } from "@/features/learning/components/learning-text-block";
import { LearningWorkedSolution } from "@/features/learning/components/learning-worked-solution";
import { getVideoEmbedUrl } from "@/features/learning/lib/video-embed-url";
import { StudentLiveTrainer } from "./student-live-trainer";
import { StudentLiveSet } from "./student-live-set";

type ModuleBlock = { id: string; block_type: string; content: Json | null; skill_trainer_id: string | null; question_id: string | null; question_stem_id: string | null };
type ModuleContent = { title: string; description: string | null; blocks: ModuleBlock[] };

export function StudentLiveModule({ sessionId, blockId }: { sessionId: string; blockId: string }) {
  const lessonQuery = useQuery({
    queryKey: ["ucat", "live-session", sessionId, "module", blockId],
    queryFn: async () => {
      const response = await fetch(`/api/ucat/live-sessions/${encodeURIComponent(sessionId)}/module-content?blockId=${encodeURIComponent(blockId)}`, { cache: "no-store" });
      if (!response.ok) throw new Error("Could not load this learning module.");
      return await response.json() as ModuleContent;
    },
    retry: false,
  });
  if (lessonQuery.isPending) return <p role="status">Loading learning module…</p>;
  if (lessonQuery.isError) return <p role="alert">{lessonQuery.error.message}</p>;
  return <article className="space-y-6"><header><h3 className="text-xl font-semibold">{lessonQuery.data.title}</h3>{lessonQuery.data.description ? <p className="text-muted-foreground">{lessonQuery.data.description}</p> : null}</header>
    {lessonQuery.data.blocks.map((block, index) => {
      const content = block.content && typeof block.content === "object" && !Array.isArray(block.content) ? block.content : {};
      if (block.block_type === "text") {
        const previous = lessonQuery.data.blocks[index - 1];
        const solution = previous?.block_type === "question" || previous?.block_type === "question_stem";
        const text = block.content ? <LearningTextBlock block={block} onViewed={() => undefined} trackViewing={false} /> : <div className="min-h-24" />;
        return solution ? <LearningWorkedSolution key={block.id} locked={!block.content}>{text}</LearningWorkedSolution> : block.content ? <div key={block.id}>{text}</div> : null;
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
      if (block.block_type === "skill_trainer" && block.skill_trainer_id) return <StudentLiveTrainer key={block.id} sessionId={sessionId} blockId={blockId} moduleBlockId={block.id} />;
      if (block.block_type === "question" || block.block_type === "question_stem") {
        const questionId = block.block_type === "question" ? block.question_id : block.question_stem_id;
        return questionId ? <StudentLiveSet key={block.id} sessionId={sessionId} blockId={blockId} setId={questionId} initialAttempt={null} kind="questions" moduleBlockId={block.id} /> : <p key={block.id} role="alert">This lesson question is unavailable.</p>;
      }
      return null;
    })}
  </article>;
}
