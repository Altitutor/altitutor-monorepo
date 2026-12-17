"use client";

import React, { useCallback, useEffect, useState } from "react";
import { UcatLiveCall, type UcatLiveCallTicket } from "./ucat-live-call";

type Props = { sessionId: string; cast?: React.ReactNode; onModeChange?: (mode: "loading" | "online" | "in-person" | "error") => void };

export function UcatSessionCall({ sessionId, cast, onModeChange }: Props) {
  const endpoint = `/api/ucat/live-sessions/${encodeURIComponent(sessionId)}/call`;
  const [mode, setMode] = useState<{ endpoint: string; value: "loading" | "online" | "in-person" | "error" }>({ endpoint, value: "loading" });
  const getTicket = useCallback(async (signal: AbortSignal): Promise<UcatLiveCallTicket> => {
    const response = await fetch(endpoint, { method: "POST", cache: "no-store", signal });
    if (!response.ok) throw new Error("Session call unavailable");
    const ticket: unknown = await response.json();
    if (!ticket || typeof ticket !== "object" || !("url" in ticket) || typeof ticket.url !== "string" || !("token" in ticket) || typeof ticket.token !== "string") throw new Error("Invalid call ticket");
    return { url: ticket.url, token: ticket.token };
  }, [endpoint]);

  useEffect(() => {
    let active = true;
    let controller: AbortController | null = null;
    let deadline: number | null = null;
    setMode({ endpoint, value: "loading" });
    const refresh = async () => {
      if (controller) return;
      const request = new AbortController();
      controller = request;
      const timeout = window.setTimeout(() => { request.abort(); if (controller === request) controller = null; if (active) setMode({ endpoint, value: "error" }); }, 10_000);
      deadline = timeout;
      try {
        const response = await fetch(endpoint, { cache: "no-store", signal: request.signal });
        const value: unknown = response.ok ? await response.json() : null;
        if (!value || typeof value !== "object" || !("online" in value) || typeof value.online !== "boolean") throw new Error("Call mode unavailable");
        if (active && !request.signal.aborted) setMode({ endpoint, value: value.online ? "online" : "in-person" });
      } catch { if (active && controller === request) setMode({ endpoint, value: "error" }); }
      finally { window.clearTimeout(timeout); if (deadline === timeout) deadline = null; if (controller === request) controller = null; }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 15_000);
    return () => { active = false; controller?.abort(); if (deadline !== null) window.clearTimeout(deadline); window.clearInterval(timer); };
  }, [endpoint]);

  useEffect(() => { onModeChange?.(mode.endpoint === endpoint ? mode.value : "loading"); }, [endpoint, mode, onModeChange]);

  if (mode.endpoint !== endpoint || mode.value === "loading") return <p role="status">Checking session call…</p>;
  if (mode.value === "error") return <p role="alert">Could not check the session call. Trying again…</p>;
  if (mode.value === "in-person") return null;
  return <UcatLiveCall getTicket={getTicket} cast={cast} />;
}
