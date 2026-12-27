"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { motion } from "motion/react";
import { CalendarDays } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@altitutor/ui";
import { UcatPageHeader } from "@/features/layout";
import { AppPageSkeleton } from "@/features/layout/components/app-page-skeleton";
import { cn } from "@/lib/utils";
import { sessionCardIconChipClassName } from "@/features/sessions/lib/session-card-icon-chip";
import { useStudentLegacySessionIds, useStudentSessionLifecycle, useStudentUcatSessions } from "@/features/sessions/hooks/use-sessions";
import {
  getUcatSessionAdelaideDayStatus,
  type StudentUcatSession,
  type StudentLiveSessionState,
} from "@/features/sessions/api/sessions-api";
import {
  UcatClickableCardContent,
} from "@/shared/components/ucat-clickable-card";
import { ucatClickableCardClassName } from "@/lib/ucat-surface-motion";
import { useUcatStaggerMotion } from "@/shared/hooks/use-ucat-stagger-motion";

const ADELAIDE_TZ = "Australia/Adelaide";

function SessionCard({
  session,
  legacy = false,
  liveState,
}: {
  session: StudentUcatSession;
  legacy?: boolean;
  liveState?: StudentLiveSessionState;
}) {
  const status = getUcatSessionAdelaideDayStatus(session.start_at);
  const isFutureDay = status === "future";
  const isToday = status === "today";
  const isAbsentLogged = session.tutor_log_marked_absent === true;
  const lifecycle = liveState?.ended_at ? "Ended" : liveState?.started_at ? "Live" : "Upcoming";
  const action = lifecycle === "Ended" ? "Review session" : lifecycle === "Live" ? "Join session" : "Enter waiting room";

  const href = session.session_id
    ? `/sessions/${encodeURIComponent(session.session_id)}${legacy ? "/history" : ""}`
    : "#";

  const canNavigate = !!session.session_id && (!legacy || !isAbsentLogged);

  const dateLabel = session.start_at
    ? new Intl.DateTimeFormat("en-AU", {
        timeZone: ADELAIDE_TZ,
        weekday: "short",
        day: "2-digit",
        month: "short",
        year: "numeric",
      }).format(new Date(session.start_at))
    : "Date TBC";

  const timeLabel =
    session.start_at && session.end_at
      ? `${new Intl.DateTimeFormat("en-AU", {
          timeZone: ADELAIDE_TZ,
          hour: "numeric",
          minute: "2-digit",
        }).format(new Date(session.start_at))} – ${new Intl.DateTimeFormat(
          "en-AU",
          {
            timeZone: ADELAIDE_TZ,
            hour: "numeric",
            minute: "2-digit",
          },
        ).format(new Date(session.end_at))}`
      : null;

  const surfaceClassName = cn(
    ucatClickableCardClassName({ interactive: canNavigate }),
    isToday && canNavigate && "ring-1 ring-primary/20",
    !canNavigate && "opacity-[0.55]",
  );

  const iconVariant = isToday && canNavigate
    ? "today"
    : isFutureDay
      ? "future"
      : "default";

  const cardContent = (
    <UcatClickableCardContent
      layout="inline"
      iconNode={
        <div className={sessionCardIconChipClassName(iconVariant)}>
          <CalendarDays className="h-5 w-5" aria-hidden />
        </div>
      }
      title={dateLabel}
      titleAddon={
        <>
          {isToday ? (
            <Badge
              variant="secondary"
              className="h-5 shrink-0 px-2 py-0 text-[10px] font-semibold uppercase tracking-wide"
            >
              Today
            </Badge>
          ) : null}
          {!legacy ? (
            <Badge variant="secondary" className="h-5 shrink-0 px-2 py-0 text-[10px] font-semibold uppercase tracking-wide">
              {lifecycle}
            </Badge>
          ) : null}
          {isAbsentLogged ? (
            <Badge
              variant="outline"
              className="h-5 shrink-0 border-destructive/40 px-2 py-0 text-[10px] font-semibold uppercase tracking-wide text-destructive"
            >
              Absent
            </Badge>
          ) : null}
        </>
      }
      description={legacy ? timeLabel : [timeLabel, action].filter(Boolean).join(" · ")}
      showChevron={canNavigate}
    />
  );

  if (canNavigate) {
    return (
      <Link href={href} className={surfaceClassName}>
        {cardContent}
      </Link>
    );
  }

  return (
    <button
      type="button"
      className={cn(surfaceClassName, "w-full cursor-pointer text-left")}
      disabled
    >
      {cardContent}
    </button>
  );
}

export function SessionsListPage() {
  const { containerVariants, itemVariants } = useUcatStaggerMotion();
  const { data: sessions, isLoading, error } = useStudentUcatSessions(true);
  const archive = useStudentLegacySessionIds();
  const lifecycle = useStudentSessionLifecycle();
  const [showPreviousSessions, setShowPreviousSessions] = useState(false);

  const headerDescription = "Join your UCAT sessions or open resources from an earlier session.";

  const { hasPastSessions, visibleSessions } = useMemo(() => {
    if (!sessions?.length) {
      return { hasPastSessions: false, visibleSessions: [] as { session: StudentUcatSession; liveState?: StudentLiveSessionState }[] };
    }
    const legacyIds = new Set(archive.data ?? []);
    const states = new Map((lifecycle.data ?? []).map((state) => [state.session_id, state]));
    let hasPast = false;
    const withStatus = sessions.filter(({ session_id }) =>
      states.has(session_id) && (!legacyIds.has(session_id) || states.get(session_id)?.started_at),
    ).map((session) => {
      const dayStatus = getUcatSessionAdelaideDayStatus(session.start_at);
      const liveState = states.get(session.session_id);
      const isLive = !!liveState?.started_at && !liveState.ended_at;
      if (dayStatus === "past" && !isLive) hasPast = true;
      return { session, dayStatus, isLive, liveState };
    });
    const visible = withStatus
      .filter(({ dayStatus, isLive }) => showPreviousSessions || dayStatus !== "past" || isLive)
      .map(({ session, liveState }) => ({ session, liveState }));
    return { hasPastSessions: hasPast, visibleSessions: visible };
  }, [archive.data, lifecycle.data, sessions, showPreviousSessions]);

  if (isLoading || archive.isLoading || lifecycle.isLoading) {
    return <AppPageSkeleton variant="list" />;
  }

  if (error || archive.error || lifecycle.error) {
    return (
      <div className="space-y-6">
        <div id="tour-sessions-page">
          <UcatPageHeader title="Sessions" description={headerDescription} />
        </div>
        <p className="text-sm text-red-600 dark:text-red-400">
          {error instanceof Error ? error.message : archive.error instanceof Error ? archive.error.message : lifecycle.error instanceof Error ? lifecycle.error.message : "Failed to load sessions"}
        </p>
      </div>
    );
  }

  if (!sessions || sessions.length === 0) {
    return (
      <div className="space-y-6">
        <div id="tour-sessions-page">
          <UcatPageHeader title="Sessions" description={headerDescription} />
        </div>
        <p className="text-sm text-muted-foreground">
          You don&apos;t have any UCAT sessions yet.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div id="tour-sessions-page">
        <UcatPageHeader title="Sessions" description={headerDescription} />
      </div>
      {hasPastSessions ? (
        <div className="flex justify-end">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setShowPreviousSessions((v) => !v)}
          >
            {showPreviousSessions
              ? "Hide previous sessions"
              : "Show previous sessions"}
          </Button>
        </div>
      ) : null}
      {visibleSessions.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {hasPastSessions
            ? "No current or upcoming sessions. Show previous sessions to see past classes."
            : "No sessions to display."}
        </p>
      ) : (
        <motion.div
          className="flex flex-col gap-4"
          variants={containerVariants}
          initial="hidden"
          animate="show"
        >
          {visibleSessions.map(({ session, liveState }) => (
            <motion.div
              key={`${session.session_id}-${session.session_student_id ?? "s"}`}
              variants={itemVariants}
            >
              <SessionCard session={session} liveState={liveState} />
            </motion.div>
          ))}
        </motion.div>
      )}
      {archive.data?.length ? <section className="space-y-4"><h2 className="text-lg font-semibold">Legacy session resources</h2><p className="text-sm text-muted-foreground">Resources from sessions before live teaching.</p><div className="flex flex-col gap-4">{sessions.filter((session) => archive.data.includes(session.session_id) && (getUcatSessionAdelaideDayStatus(session.start_at) === "past" || !lifecycle.data?.some((state) => state.session_id === session.session_id && state.started_at))).map((session) => <SessionCard key={`legacy-${session.session_id}`} session={session} legacy />)}</div></section> : null}
    </div>
  );
}
