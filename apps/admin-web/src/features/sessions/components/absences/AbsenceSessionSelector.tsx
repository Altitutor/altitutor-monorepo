"use client";

import { BUSINESS_TIMEZONE } from "@altitutor/shared";
import { utcToAdelaideDate } from "@/features/bookings/utils/dateTimeHelpers";
import { SessionDay, type SessionDayItem } from "../SessionDay";

interface AbsenceSessionSelectorProps {
  sessions: readonly {
    id: string;
    start_at?: string | null;
    long_name?: string | null;
    short_name?: string | null;
    type?: string | null;
  }[];
  selectedSessionIds: ReadonlySet<string>;
  onToggleSession: (id: string) => void;
  isLoading?: boolean;
}

const dayLabel = new Intl.DateTimeFormat("en-AU", {
  timeZone: BUSINESS_TIMEZONE,
  weekday: "long",
  day: "numeric",
  month: "long",
});

export function AbsenceSessionSelector({
  sessions,
  selectedSessionIds,
  onToggleSession,
  isLoading = false,
}: AbsenceSessionSelectorProps) {
  if (isLoading) return <p role="status" className="py-3 text-sm text-muted-foreground">Loading sessions…</p>;
  if (!sessions.length) return <p className="py-3 text-sm text-muted-foreground">No eligible sessions</p>;

  const days = new Map<string, SessionDayItem[]>();
  for (const session of sessions) {
    const day = session.start_at ? utcToAdelaideDate(session.start_at) : "";
    const entries = days.get(day) ?? [];
    entries.push({
      id: session.id,
      label: session.long_name || session.short_name || "Session",
      startsAt: session.start_at,
      sessionType: session.type,
      selected: selectedSessionIds.has(session.id),
      select: () => onToggleSession(session.id),
    });
    days.set(day, entries);
  }
  return (
    <div className="space-y-4">
      {[...days].sort(([left], [right]) => left.localeCompare(right)).map(([day, items]) => (
        <section key={day} className="rounded-md border p-3">
          <h5 className="mb-2 text-sm font-medium">{day ? dayLabel.format(new Date(`${day}T00:00:00Z`)) : "Unscheduled"}</h5>
          <SessionDay items={items} timezone={BUSINESS_TIMEZONE} />
        </section>
      ))}
    </div>
  );
}
