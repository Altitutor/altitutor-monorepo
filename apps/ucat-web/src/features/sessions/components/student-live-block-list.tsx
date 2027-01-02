"use client";

import { useQuery } from "@tanstack/react-query";
import { z } from "zod";

const labelsSchema = z.array(z.object({ id: z.string().uuid(), label: z.string() }).strict());
const kindNames: Record<string, string> = {
  "learning-module": "Learning module",
  "skill-trainer": "Skill trainer",
  question: "Question",
  stem: "Question stem",
  set: "Set",
  mock: "Mock",
};

type Block = { id: string; resource_kind: string; visited_at: string | null };

export function StudentLiveBlockList({ sessionId, blocks, activeBlockId }: { sessionId: string; blocks: Block[]; activeBlockId: string | null }) {
  const labels = useQuery({
    queryKey: ["ucat", "live-session", sessionId, "block-labels"],
    queryFn: async () => {
      const response = await fetch(`/api/ucat/live-sessions/${encodeURIComponent(sessionId)}/block-labels`, { cache: "no-store" });
      if (!response.ok) throw new Error("Could not load block names.");
      return labelsSchema.parse(await response.json());
    },
    refetchInterval: 5000,
    retry: false,
  });
  const names = new Map((labels.isError ? [] : labels.data ?? []).map((item) => [item.id, item.label]));
  return <aside aria-label="Session blocks" className="rounded-lg border bg-card p-4">
    <h2 className="font-semibold">Session blocks</h2>
    <ol className="mt-3 space-y-2">
      {blocks.map((block, index) => {
        const current = block.id === activeBlockId;
        const kind = kindNames[block.resource_kind] ?? "Resource";
        return <li key={block.id} aria-current={current ? "step" : undefined} className={`rounded-md border p-3 ${current ? "bg-muted" : ""}`}>
          <p className="break-words text-sm font-medium">{index + 1}. {names.get(block.id) ?? kind}</p>
          <p className="text-xs text-muted-foreground">{kind} · {current ? "Current" : block.visited_at ? "Visited" : "Upcoming"}</p>
        </li>;
      })}
    </ol>
  </aside>;
}
