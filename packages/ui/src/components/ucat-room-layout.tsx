"use client";

import { useEffect, useState, type ReactNode } from "react";
import { GraduationCap, Maximize2, Minimize2, Users, Wifi, WifiOff } from "lucide-react";
import { cn } from "../lib/cn";
import { Button } from "./button";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./tooltip";

export type UcatRoomParticipant = {
  name: string;
  role: "tutor" | "student";
  present?: boolean;
};

function RoomFullscreen() {
  const [active, setActive] = useState(false);
  const [supported, setSupported] = useState(false);
  useEffect(() => {
    const sync = () => {
      setActive(Boolean(document.fullscreenElement));
      setSupported(
        document.fullscreenEnabled !== false &&
        typeof document.documentElement.requestFullscreen === "function" &&
        typeof document.exitFullscreen === "function",
      );
    };
    sync();
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  if (!supported) return null;

  return (
    <Button type="button" variant="outline" size="icon"
      aria-label={active ? "Exit fullscreen" : "Full screen"}
      onClick={async () => {
        try {
          if (document.fullscreenElement) await document.exitFullscreen();
          else await document.documentElement.requestFullscreen();
        } catch {
          // Room controls remain available when the browser denies fullscreen.
        }
      }}>
      {active ? <Minimize2 aria-hidden /> : <Maximize2 aria-hidden />}
    </Button>
  );
}

function RoomConnectionStatus({ connected }: { connected: boolean }) {
  const [browserOnline, setBrowserOnline] = useState(true);
  useEffect(() => {
    const sync = () => setBrowserOnline(navigator.onLine);
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);

  const label = !browserOnline ? "Offline" : connected ? "Connected" : "Connecting";
  const Icon = browserOnline ? Wifi : WifiOff;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} aria-label={label} className={cn(
          "inline-flex shrink-0 rounded-md p-2 outline-none focus-visible:ring-2 focus-visible:ring-ring",
          !browserOnline ? "text-red-600 dark:text-red-400" : connected
            ? "text-emerald-600 dark:text-emerald-400"
            : "text-amber-700 dark:text-amber-300",
        )}>
          <Icon className="size-4" aria-hidden />
        </span>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function RoomParticipantMenu({ role, participants }: {
  role: UcatRoomParticipant["role"];
  participants: UcatRoomParticipant[];
}) {
  const Icon = role === "tutor" ? GraduationCap : Users;
  const noun = role === "tutor" ? "Tutors" : "Students";
  if (!participants.length) return null;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="sm" aria-label={noun + " (" + participants.length + ")"}
          className="shrink-0 gap-1 px-1.5 tabular-nums">
          <Icon className="size-4" aria-hidden />{participants.length}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="max-h-72 w-64 overflow-y-auto">
        <h2 className="text-sm font-semibold">{noun}</h2>
        <ul className="mt-2 space-y-2 text-sm">
          {participants.map((participant, index) => (
            <li key={participant.name + index} className="flex items-center justify-between gap-3">
              <span>{participant.name}</span>
              {participant.present !== undefined && (
                <span className="shrink-0 text-xs text-muted-foreground">
                  {participant.present ? "Joined" : "Away"}
                </span>
              )}
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

const phaseClass = {
  Waiting: "bg-amber-400 text-amber-950",
  Live: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200",
  Review: "bg-muted text-muted-foreground",
};

function RoomElapsed({ startedAt }: { startedAt: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const start = Date.parse(startedAt);
  if (!Number.isFinite(start)) return null;
  const seconds = Math.max(0, Math.floor((now - start) / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const time = [hours ? String(hours).padStart(2, "0") : null, String(minutes).padStart(2, "0"), String(seconds % 60).padStart(2, "0")].filter(Boolean).join(":");
  return <span role="timer" aria-label="Session elapsed time" className="font-mono text-xl tabular-nums">Elapsed {time}</span>;
}

export function UcatRoomHeader({ name, connected, phase, startedAt, participants = [], children }: {
  name: string;
  connected: boolean;
  phase: keyof typeof phaseClass | null;
  startedAt?: string | null;
  participants?: UcatRoomParticipant[];
  children: ReactNode;
}) {
  return (
    <TooltipProvider delayDuration={150}>
      <header className="z-10 shrink-0 border-b bg-background/95 backdrop-blur">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-3 py-2 sm:px-5 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] md:py-3">
          <div className="col-start-1 row-start-1 flex min-w-0 items-center gap-1">
            <h1 className="min-w-0 truncate font-semibold">{name}</h1>
            <RoomParticipantMenu role="tutor" participants={participants.filter(({ role }) => role === "tutor")} />
            <RoomParticipantMenu role="student" participants={participants.filter(({ role }) => role === "student")} />
            <RoomConnectionStatus connected={connected} />
          </div>
          <div className="col-span-2 row-start-2 flex items-center justify-center gap-3 md:col-span-1 md:col-start-2 md:row-start-1">
            {phase && <span className={cn("rounded-full px-2.5 py-1 text-xs font-semibold", phaseClass[phase])}>{phase}</span>}
            {phase === "Live" && startedAt && <RoomElapsed startedAt={startedAt} />}
          </div>
          <div className="col-start-2 row-start-1 flex flex-wrap justify-end gap-1.5 sm:gap-2 md:col-start-3">
            <RoomFullscreen />
            {children}
          </div>
        </div>
      </header>
    </TooltipProvider>
  );
}

export function UcatRoomColumns({ waitingOnline = false, media, children, sidebar }: {
  waitingOnline?: boolean;
  media?: ReactNode;
  children: ReactNode;
  sidebar?: ReactNode;
}) {
  return (
    <div className={cn(
      "mx-auto grid min-h-0 w-full max-w-[1600px] flex-1 gap-4 overflow-hidden",
      waitingOnline
        ? "max-w-7xl grid-rows-[minmax(0,1fr)_minmax(0,1fr)] md:grid-cols-2 md:grid-rows-1"
        : sidebar && "grid-rows-[minmax(0,1fr)_minmax(0,30%)] md:grid-cols-[minmax(0,1fr)_minmax(16rem,22rem)] md:grid-rows-1",
      !waitingOnline && !sidebar && "max-w-5xl grid-rows-[minmax(0,1fr)]",
    )}>
      <div className="flex min-h-0 min-w-0 flex-col gap-4 overflow-y-auto overscroll-contain">
        {media}
        {!waitingOnline && children}
      </div>
      {waitingOnline ? (
        <div className="min-h-0 min-w-0 overflow-y-auto overscroll-contain">{children}</div>
      ) : sidebar ? (
        <aside className="min-h-0 min-w-0 overflow-y-auto overscroll-contain">{sidebar}</aside>
      ) : null}
    </div>
  );
}
