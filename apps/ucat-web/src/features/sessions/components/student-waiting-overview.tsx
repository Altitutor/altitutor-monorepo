"use client";

import { useQuery } from "@tanstack/react-query";
import { z } from "zod";

const waitingOverviewSchema = z.object({
  start_at: z.string().nullable(),
  end_at: z.string().nullable(),
  name: z.string(),
  online: z.boolean(),
  room: z.string().nullable(),
  tutors: z.array(z.object({ name: z.string() })),
  students: z.array(z.object({ name: z.string(), joined: z.boolean() })),
});

export function useStudentSessionOverview(sessionId: string, enabled = true) {
  return useQuery({
    queryKey: ["ucat", "live-session", sessionId, "waiting-overview"],
    enabled,
    queryFn: async () => {
      const response = await fetch(`/api/ucat/live-sessions/${encodeURIComponent(sessionId)}/overview`, { cache: "no-store" });
      if (!response.ok) throw new Error("Could not load session details.");
      const parsed = waitingOverviewSchema.safeParse(await response.json());
      if (!parsed.success) throw new Error("Could not load session details.");
      return parsed.data;
    },
    refetchInterval: 5000,
    retry: false,
  });
}

export function StudentWaitingOverview({ sessionId }: { sessionId: string }) {
  const overview = useStudentSessionOverview(sessionId);
  if (overview.isPending) return <p role="status">Loading session details…</p>;
  if (overview.isError) return <p role="alert">{overview.error.message}</p>;
  const { start_at: start, end_at: end, name, online, room, tutors, students } = overview.data;
  const startTime = start ? new Date(start) : null;
  const endTime = end ? new Date(end) : null;
  const validStart = startTime && Number.isFinite(startTime.getTime()) ? startTime : null;
  const validEnd = endTime && Number.isFinite(endTime.getTime()) ? endTime : null;
  const duration = validStart && validEnd ? Math.round((validEnd.getTime() - validStart.getTime()) / 60_000) : null;
  const scheduled = validStart ? new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Adelaide", weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }).format(validStart) : "Date to be confirmed";
  return <div className="grid gap-4 md:grid-cols-2">
    <section className="rounded-lg border bg-card p-4" aria-label="Session details">
      <h3 className="font-semibold">Session details</h3>
      <p className="mt-2 text-sm">{scheduled}{duration !== null && duration > 0 ? ` · ${duration} minutes` : ""}</p>
      <p className="text-sm text-muted-foreground">{name} · {online ? "Online" : "In person"}{!online && room ? ` · ${room}` : ""}</p>
    </section>
    <section className="rounded-lg border bg-card p-4" aria-label="Participants">
      <h3 className="font-semibold">Participants</h3>
      <p className="mt-2 text-sm">{tutors.length ? tutors.map((tutor) => tutor.name).join(" · ") : "No tutors assigned"}</p>
      <ul className="mt-2 space-y-1 text-sm">{students.map((student, index) => <li key={`${student.name}-${index}`} className="flex justify-between gap-4"><span>{student.name}</span><span className="text-muted-foreground">{student.joined ? "Joined" : "Not joined"}</span></li>)}</ul>
    </section>
  </div>;
}
