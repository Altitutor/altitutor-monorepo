"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { UcatPresenceSession, UcatSessionCall, useBoundedRoomAccess, type UcatPresenceCommand } from "@altitutor/ui";
import { Button } from "@/components/ui/button";
import { StudentLiveSet, type LiveSetAttempt } from "./student-live-set";
import { StudentLiveTrainer } from "./student-live-trainer";
import { StudentLiveModule } from "./student-live-module";
import { StudentLiveMock } from "./student-live-mock";
import { StudentSessionSetReview } from "./student-session-set-review";
import { StudentWaitingOverview, useStudentSessionOverview } from "./student-waiting-overview";
import { StudentLiveBlockList } from "./student-live-block-list";
import { OnlineCastView } from "./online-cast-audience";
import { useOnlineCastSnapshot } from "../hooks/use-online-cast-snapshot";

type LiveBlock = { id: string; position: number; resource_kind: string; resource_id: string; visited_at: string | null };
type LiveState = { started_at: string | null; ended_at: string | null; active_block_id: string | null; current_attempt: LiveSetAttempt | null; revision: number; blocks: LiveBlock[] };
type ReviewItem = { block_id: string; module_block_id?: string; position: number; resource_kind: string; label: string; completed: boolean; score: number | null; total: number | null; answered?: number | null; question_count?: number | null; items_completed?: number | null };

class RoomRequestError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function roomRequest(sessionId: string, action: "presence" | "state", command?: UcatPresenceCommand) {
  const response = await fetch(`/api/ucat/live-sessions/${encodeURIComponent(sessionId)}/${action}`, {
    method: action === "state" ? "GET" : "POST",
    cache: "no-store",
    ...(command ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(command), keepalive: command.action === "leave" } : {}),
  });
  if (!response.ok) throw new RoomRequestError(response.status === 403 ? "You are not currently assigned to this session. Please contact AdminStaff." : "Could not connect to this session. Please try again.", response.status);
  return response.json() as Promise<unknown>;
}

export function StudentLiveSession({ sessionId }: { sessionId: string }) {
  const router = useRouter();
  const [exiting, setExiting] = useState(false);
  const [callMode, setCallMode] = useState<"loading" | "online" | "in-person" | "error">("loading");
  const [presence, setPresence] = useState<{ sessionId: string; generation: number; client: UcatPresenceSession } | null>(null);
  const generation = useRef(0);
  const instance = useId();
  useEffect(() => {
    const client = new UcatPresenceSession(async (command) => await roomRequest(sessionId, "presence", command) as { revision?: number });
    setPresence({ sessionId, generation: ++generation.current, client });
    return () => { client.stop(); };
  }, [sessionId]);
  const room = useQuery({
    queryKey: ["ucat", "live-session", sessionId, instance, presence?.generation],
    enabled: !exiting && presence?.sessionId === sessionId,
    queryFn: async () => {
      if (!presence || !await presence.client.heartbeat()) throw new Error("Presence is no longer active");
      const joinedAt = Date.now();
      return { ...await roomRequest(sessionId, "state") as LiveState, joinedAt };
    },
    refetchInterval: exiting ? false : 5000,
    retry: false,
  });
  const denied = room.error instanceof RoomRequestError && [401, 403, 409].includes(room.error.status);
  const roomWithinWindow = useBoundedRoomAccess(room.isError, room.data?.joinedAt ?? 0);
  const preserveCall = room.isError && !denied && roomWithinWindow && room.isFetchedAfterMount && Boolean(room.data && !room.data.ended_at);
  const cast = useOnlineCastSnapshot(callMode === "online" && !room.isError && room.isFetchedAfterMount && roomWithinWindow && Boolean(room.data?.started_at) && !room.data?.ended_at && !exiting ? sessionId : null);
  const overview = useStudentSessionOverview(sessionId, room.isFetchedAfterMount && !room.isError && Boolean(room.data?.started_at) && !room.data?.ended_at && !exiting);
  const review = useQuery({
    queryKey: ["ucat", "live-session", sessionId, "review"],
    enabled: room.isFetchedAfterMount && Boolean(room.data?.ended_at),
    queryFn: async () => {
      const [response, nested] = await Promise.all(["review", "module-review"].map((action) => fetch(`/api/ucat/live-sessions/${encodeURIComponent(sessionId)}/${action}`, { cache: "no-store" })));
      if (!response.ok || !nested.ok) throw new Error("Could not load your session review.");
      return [...await response.json() as ReviewItem[], ...await nested.json() as ReviewItem[]].sort((a, b) => a.position - b.position);
    },
  });
  const activeIndex = room.data?.blocks.findIndex((block) => block.id === room.data?.active_block_id) ?? -1;
  const active = activeIndex >= 0 ? room.data?.blocks[activeIndex] : undefined;
  const exit = () => {
    setExiting(true);
    presence?.client.stop();
    router.push("/sessions");
  };

  if (room.isError && !preserveCall) return <main className="space-y-4 p-6"><p role="alert">{room.error.message}</p><Button asChild variant="outline"><Link href="/sessions">Back to sessions</Link></Button></main>;
  if (room.isPending || !room.isFetchedAfterMount || !room.data) return <main className="p-6">Joining session…</main>;
  if (!roomWithinWindow) return <main className="space-y-4 p-6"><p role="alert">Could not verify session access. Please try again.</p><Button asChild variant="outline"><Link href="/sessions">Back to sessions</Link></Button></main>;

  return <main className="space-y-6 p-6">
    <header className="flex items-center justify-between gap-4"><div><h1 className="text-xl font-semibold">{room.data.started_at && !room.data.ended_at ? overview.data?.name ?? "UCAT session" : "UCAT session"}</h1>{room.data.started_at && !room.data.ended_at ? <div className="flex items-center gap-3 text-sm text-muted-foreground"><span>Live</span>{activeIndex >= 0 ? <span>Block {activeIndex + 1} of {room.data.blocks.length}</span> : null}</div> : null}</div><Button variant="destructive" disabled={exiting} onClick={() => void exit()}>Exit</Button></header>
    {!room.data.ended_at && !exiting && room.isFetchedAfterMount && roomWithinWindow ? <UcatSessionCall sessionId={sessionId} roomUncertain={room.isError} onModeChange={setCallMode} cast={cast.access === "available" ? <OnlineCastView sessionId={sessionId} access={cast.access} snapshot={cast.snapshot} /> : undefined} /> : null}
    {room.isError ? <p role="alert">{room.error.message}</p> : null}
    {!room.isError && (room.data.ended_at ? <section className="space-y-4"><h2 className="text-lg font-semibold">Session review</h2><p>This session has ended. Review the work you started below.</p>{review.isPending ? <p role="status">Loading your work…</p> : review.isError ? <p role="alert">{review.error.message}</p> : review.data.length === 0 ? <p>You did not start any exercises in this session.</p> : <ol className="space-y-3">{review.data.map((item) => <li key={`${item.block_id}-${item.module_block_id ?? ""}`} className="rounded-lg border p-4"><h3 className="font-semibold">Block {item.position + 1}: {item.label}</h3><p>{item.completed ? "Complete" : "Partial"}{item.score !== null ? ` · Score: ${item.score}${item.total === null ? "" : ` / ${item.total}`}` : ""}{item.answered != null ? ` · ${item.answered} / ${item.question_count} answered` : ""}{item.items_completed != null ? ` · ${item.items_completed} ${item.items_completed === 1 ? "item" : "items"} completed` : ""}</p>{item.resource_kind === "set" || item.resource_kind === "question" || item.resource_kind === "stem" || item.resource_kind === "mock" ? <StudentSessionSetReview sessionId={sessionId} blockId={item.block_id} moduleBlockId={item.module_block_id} kind={item.resource_kind === "mock" ? "mock" : item.resource_kind === "set" ? "set" : "questions"} /> : null}</li>)}</ol>}</section> : room.data.started_at ? <div className="space-y-6"><section className="min-w-0 space-y-4"><h2 className="text-lg font-semibold">Current block</h2>{active?.resource_kind === "set" ? <StudentLiveSet key={active.id} sessionId={sessionId} blockId={active.id} setId={active.resource_id} initialAttempt={room.data.current_attempt} /> : active?.resource_kind === "question" || active?.resource_kind === "stem" ? <StudentLiveSet key={active.id} sessionId={sessionId} blockId={active.id} setId={active.resource_id} initialAttempt={room.data.current_attempt} kind="questions" /> : active?.resource_kind === "skill-trainer" ? <StudentLiveTrainer key={active.id} sessionId={sessionId} blockId={active.id} /> : active?.resource_kind === "learning-module" ? <StudentLiveModule key={active.id} sessionId={sessionId} blockId={active.id} /> : active?.resource_kind === "mock" ? <StudentLiveMock key={active.id} sessionId={sessionId} blockId={active.id} /> : <p>{active ? active.resource_kind.replaceAll("-", " ") : "Waiting for your tutor."}</p>}</section><StudentLiveBlockList sessionId={sessionId} blocks={room.data.blocks} activeBlockId={room.data.active_block_id} /></div> : <section className="space-y-4"><h2 className="text-lg font-semibold">Waiting room</h2><StudentWaitingOverview sessionId={sessionId} /><p>Wait for your tutor to start the session.</p></section>)}
  </main>;
}
