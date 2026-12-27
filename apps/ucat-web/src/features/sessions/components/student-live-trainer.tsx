"use client";

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isUcatSkillTrainerKey } from "@altitutor/shared";
import { Button } from "@/components/ui/button";
import { SkillTrainerPlayPage } from "@/features/skill-trainer/components/skill-trainer-play-page";
import type { SkillTrainerAttemptState, SubmitActionPayload } from "@/features/skill-trainer/types/attempt";

type TrainerContent = {
  trainer: { key: string; name: string };
  hasItems: boolean;
};

export function StudentLiveTrainer({ sessionId, blockId, moduleBlockId }: { sessionId: string; blockId: string; moduleBlockId?: string }) {
  const queryClient = useQueryClient();
  const [session, setSession] = useState<SkillTrainerAttemptState | null>(null);
  const [completeScore, setCompleteScore] = useState<number | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const liveAdapter = useMemo(() => {
    const request = async (body: Record<string, unknown>) => {
      const response = await fetch(`/api/ucat/live-sessions/${encodeURIComponent(sessionId)}/trainer-attempt`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, blockId, ...(moduleBlockId ? { moduleBlockId } : {}) }) });
      if (!response.ok) throw new Error("Could not save trainer progress. Rejoin to restore it.");
      return await response.json() as SkillTrainerAttemptState;
    };
    return { start: () => request({ command: "start" }), submit: (action: SubmitActionPayload, version: number) => request({ command: "submit", action, expectedVersion: version }), expire: (version: number) => request({ command: "expire", expectedVersion: version }) };
  }, [sessionId, blockId, moduleBlockId]);
  const content = useQuery({
    queryKey: ["ucat", "live-session", sessionId, "trainer", blockId, moduleBlockId],
    queryFn: async () => {
      const action = moduleBlockId ? "module-trainer-content" : "trainer-content";
      const query = new URLSearchParams({ blockId, ...(moduleBlockId ? { moduleBlockId } : {}) });
      const response = await fetch(`/api/ucat/live-sessions/${encodeURIComponent(sessionId)}/${action}?${query}`, { cache: "no-store" });
      if (!response.ok) throw new Error("Could not load this skill trainer.");
      return await response.json() as TrainerContent;
    },
    retry: false,
  });

  function complete(score: number) {
    setCompleteScore(score);
    if (moduleBlockId) void queryClient.invalidateQueries({ queryKey: ["ucat", "live-session", sessionId, "module", blockId] });
  }

  async function start() {
    setStarting(true);
    setStartError(null);
    try {
      const restored = await liveAdapter.start();
      if (restored.isCompleted) complete(restored.attempt.score);
      setSession(restored);
    } catch (error) { setStartError(error instanceof Error ? error.message : "Could not start this trainer."); }
    finally { setStarting(false); }
  }

  if (content.isPending) return <p role="status">Loading skill trainer…</p>;
  if (content.isError) return <p role="alert">{content.error.message}</p>;
  if (!content.data.hasItems || !isUcatSkillTrainerKey(content.data.trainer.key)) return <p role="alert">This trainer has no available items.</p>;
  if (session && completeScore === null) return <div className="min-h-[520px] rounded-lg border p-4"><SkillTrainerPlayPage trainerKey={session.attempt.config_snapshot.trainer_key} embedded initialState={session} liveAdapter={liveAdapter} onComplete={complete} onRestart={() => void start()} /></div>;
  if (completeScore !== null) return <section><h3 className="font-semibold">Skill trainer complete</h3><p>Score: {completeScore}</p>{!moduleBlockId ? <p>Wait for your tutor to advance the session.</p> : null}</section>;
  return <section className="space-y-4 rounded-lg border p-6"><h3 className="font-semibold">{content.data.trainer.name}</h3><Button disabled={starting} onClick={() => void start()}>{starting ? "Starting…" : "Start skill trainer"}</Button>{startError ? <p role="alert">{startError}</p> : null}</section>;
}
