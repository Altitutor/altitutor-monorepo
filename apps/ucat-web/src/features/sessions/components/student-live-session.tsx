"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { UcatPresenceSession, UcatRoomColumns, UcatRoomHeader, UcatSessionCall, useBoundedRoomAccess, type UcatRoomParticipant, type UcatPresenceCommand } from "@altitutor/ui";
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
  const controller = command?.action === "leave" ? null : new AbortController();
  const timeout = controller ? setTimeout(() => controller.abort(), 8_000) : null;
  try {
    const response = await fetch(`/api/ucat/live-sessions/${encodeURIComponent(sessionId)}/${action}`, {
      method: action === "state" ? "GET" : "POST",
      cache: "no-store",
      ...(controller ? { signal: controller.signal } : {}),
      ...(command ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(command), keepalive: command.action === "leave" } : {}),
    });
    if (!response.ok) throw new RoomRequestError(response.status === 403 ? "You are not currently assigned to this session. Please contact AdminStaff." : "Could not connect to this session. Please try again.", response.status);
    return await response.json() as unknown;
  } finally {
    if (timeout !== null) clearTimeout(timeout);
  }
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
  const overview = useStudentSessionOverview(sessionId, room.isFetchedAfterMount && !room.isError && roomWithinWindow && Boolean(room.data) && !room.data?.ended_at && !exiting);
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

  const waiting = !room.data.started_at && !room.data.ended_at;
  const live = Boolean(room.data.started_at && !room.data.ended_at && !room.isError);
  const showingCast = cast.access === "available" && Boolean(cast.snapshot && cast.snapshot.status !== "waiting");
  const participants: UcatRoomParticipant[] = room.isError ? [] : [
    ...(overview.data?.tutors ?? []).map(({ name }) => ({ name, role: "tutor" as const })),
    ...(overview.data?.students ?? []).map(({ name, joined }) => ({ name, role: "student" as const, present: joined })),
  ];

  return (
    <main className="flex h-dvh min-h-0 flex-col overflow-hidden bg-background">
      <UcatRoomHeader name={overview.data?.name ?? "UCAT session"} connected={!room.isError}
        phase={room.data.ended_at ? "Review" : waiting ? "Waiting" : "Live"}
        startedAt={room.data.started_at} participants={participants}>
        <Button variant="destructive" disabled={exiting} onClick={exit}>Exit</Button>
      </UcatRoomHeader>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden p-4 md:p-5">
        {room.isError && <p role="alert">{room.error.message}</p>}
        <UcatRoomColumns waitingOnline={waiting && (callMode === "online" || overview.data?.online === true)}
          media={!room.data.ended_at && !exiting ? <UcatSessionCall
            sessionId={sessionId} waiting={waiting} roomUncertain={room.isError} onModeChange={setCallMode}
            cast={showingCast ? <OnlineCastView sessionId={sessionId} access={cast.access} snapshot={cast.snapshot} /> : undefined}
          /> : null}
          sidebar={live ? <StudentLiveBlockList sessionId={sessionId} blocks={room.data.blocks} activeBlockId={room.data.active_block_id} /> : null}>
          {!room.isError && (room.data.ended_at ? <section className="space-y-4"><h2 className="text-lg font-semibold">Session review</h2><p>This session has ended. Review the work you started below.</p>{review.isPending ? <p role="status">Loading your work…</p> : review.isError ? <p role="alert">{review.error.message}</p> : review.data.length === 0 ? <p>You did not start any exercises in this session.</p> : <ol className="space-y-3">{review.data.map((item) => <li key={`${item.block_id}-${item.module_block_id ?? ""}`} className="rounded-lg border p-4"><h3 className="font-semibold">Block {item.position + 1}: {item.label}</h3><p>{item.completed ? "Complete" : "Partial"}{item.score !== null ? ` · Score: ${item.score}${item.total === null ? "" : ` / ${item.total}`}` : ""}{item.answered != null ? ` · ${item.answered} / ${item.question_count} answered` : ""}{item.items_completed != null ? ` · ${item.items_completed} ${item.items_completed === 1 ? "item" : "items"} completed` : ""}</p>{item.resource_kind === "set" || item.resource_kind === "question" || item.resource_kind === "stem" || item.resource_kind === "mock" ? <StudentSessionSetReview sessionId={sessionId} blockId={item.block_id} moduleBlockId={item.module_block_id} kind={item.resource_kind === "mock" ? "mock" : item.resource_kind === "set" ? "set" : "questions"} /> : null}</li>)}</ol>}</section> : live ? <section className="min-w-0 space-y-4"><h2 className="text-lg font-semibold">Current block</h2>{active?.resource_kind === "set" ? <StudentLiveSet key={active.id} sessionId={sessionId} blockId={active.id} setId={active.resource_id} initialAttempt={room.data.current_attempt} /> : active?.resource_kind === "question" || active?.resource_kind === "stem" ? <StudentLiveSet key={active.id} sessionId={sessionId} blockId={active.id} setId={active.resource_id} initialAttempt={room.data.current_attempt} kind="questions" /> : active?.resource_kind === "skill-trainer" ? <StudentLiveTrainer key={active.id} sessionId={sessionId} blockId={active.id} /> : active?.resource_kind === "learning-module" ? <StudentLiveModule key={active.id} sessionId={sessionId} blockId={active.id} /> : active?.resource_kind === "mock" ? <StudentLiveMock key={active.id} sessionId={sessionId} blockId={active.id} /> : <p>{active ? active.resource_kind.replaceAll("-", " ") : "Waiting for your tutor."}</p>}</section> :
            <section className="space-y-4 rounded-xl border bg-card p-5">
              <h2 className="text-lg font-semibold">Waiting room</h2>
              <StudentWaitingOverview overview={overview} />
              <p className="text-sm text-muted-foreground">Wait for your tutor to start the session.</p>
            </section>)}
        </UcatRoomColumns>
      </div>
    </main>
  );
}
