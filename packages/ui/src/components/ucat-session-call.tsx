"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { UcatLiveCall, type UcatLiveCallTicket } from "./ucat-live-call";

type Props = { sessionId: string; waiting?: boolean; cast?: React.ReactNode; roomUncertain?: boolean; onModeChange?: (mode: "loading" | "online" | "in-person" | "error") => void };
type Mode = "loading" | "online" | "in-person" | "error" | "stale";
const AUTHORIZATION_WINDOW_MS = 30_000;

export function UcatSessionCall({ sessionId, waiting, cast, roomUncertain = false, onModeChange }: Props) {
  const endpoint = `/api/ucat/live-sessions/${encodeURIComponent(sessionId)}/call`;
  const [mode, setMode] = useState<{ endpoint: string; value: Mode }>({ endpoint, value: "loading" });
  const [participantNames, setParticipantNames] = useState<ReadonlyMap<string, string>>();
  const fresh = useRef(false);
  const roomFresh = useRef(!roomUncertain);
  roomFresh.current = !roomUncertain;
  const validUntil = useRef(0);
  const joined = useRef(false);
  const onJoinedChange = useCallback((value: boolean) => {
    joined.current = value;
    if (!value && (!fresh.current || !roomFresh.current)) setMode({ endpoint, value: "error" });
  }, [endpoint]);
  const canAdmit = useCallback(() => roomFresh.current && fresh.current && Date.now() < validUntil.current, []);
  const getTicket = useCallback(async (signal: AbortSignal): Promise<UcatLiveCallTicket> => {
    if (!canAdmit()) throw new Error("Call authorization is not current");
    const response = await fetch(endpoint, { method: "POST", cache: "no-store", signal });
    if (!response.ok || !canAdmit()) throw new Error("Session call unavailable");
    const ticket: unknown = await response.json();
    if (!canAdmit() || !ticket || typeof ticket !== "object" || !("url" in ticket) || typeof ticket.url !== "string" || !("token" in ticket) || typeof ticket.token !== "string") throw new Error("Invalid call ticket");
    return { url: ticket.url, token: ticket.token };
  }, [endpoint, canAdmit]);

  useEffect(() => {
    let active = true;
    let controller: AbortController | null = null;
    let deadline: number | null = null;
    let expiration: number | null = null;
    let expiresAt = 0;
    fresh.current = false; joined.current = false;
    setMode({ endpoint, value: "loading" });
    setParticipantNames(undefined);
    const unavailable = (denied = false) => {
      fresh.current = false;
      setMode({ endpoint, value: !denied && joined.current && Date.now() < expiresAt ? "stale" : "error" });
    };
    const refresh = async () => {
      if (controller) return;
      const request = new AbortController();
      controller = request;
      const timeout = window.setTimeout(() => { request.abort(); if (controller === request) controller = null; if (active) unavailable(); }, 10_000);
      deadline = timeout;
      try {
        const response = await fetch(endpoint, { cache: "no-store", signal: request.signal });
        if (!active || request.signal.aborted) return;
        if ([401, 403, 409].includes(response.status)) { unavailable(true); return; }
        const value: unknown = response.ok ? await response.json() : null;
        if (!value || typeof value !== "object" || !("online" in value) || typeof value.online !== "boolean") throw new Error("Call mode unavailable");
        if (!active || request.signal.aborted) return;
        fresh.current = true;
        expiresAt = Date.now() + AUTHORIZATION_WINDOW_MS;
        validUntil.current = expiresAt;
        if (expiration !== null) window.clearTimeout(expiration);
        expiration = window.setTimeout(() => { if (active) { fresh.current = false; setMode({ endpoint, value: "error" }); } }, AUTHORIZATION_WINDOW_MS);
        const names = new Map<string, string>();
        if ("participants" in value && Array.isArray(value.participants)) {
          for (const participant of value.participants) {
            if (participant && typeof participant === "object" && typeof participant.id === "string" && typeof participant.name === "string") {
              names.set(participant.id, participant.name);
            }
          }
        }
        setParticipantNames(names);
        setMode({ endpoint, value: value.online ? "online" : "in-person" });
      } catch { if (active && controller === request) unavailable(); }
      finally { window.clearTimeout(timeout); if (deadline === timeout) deadline = null; if (controller === request) controller = null; }
    };
    const checkExpiration = () => { if (expiresAt && Date.now() >= expiresAt) { fresh.current = false; setMode({ endpoint, value: "error" }); } };
    document.addEventListener("visibilitychange", checkExpiration);
    window.addEventListener("pageshow", checkExpiration);
    void refresh();
    const timer = window.setInterval(() => void refresh(), 15_000);
    return () => { active = false; fresh.current = false; joined.current = false; controller?.abort(); if (deadline !== null) window.clearTimeout(deadline); if (expiration !== null) window.clearTimeout(expiration); window.clearInterval(timer); document.removeEventListener("visibilitychange", checkExpiration); window.removeEventListener("pageshow", checkExpiration); };
  }, [endpoint]);

  useEffect(() => { onModeChange?.(!roomUncertain && mode.endpoint === endpoint && mode.value !== "stale" ? mode.value : "error"); }, [endpoint, mode, onModeChange, roomUncertain]);

  if (mode.endpoint !== endpoint || mode.value === "loading") return <p role="status">Checking session call…</p>;
  if (mode.value === "error") return <p role="alert">Could not check the session call. Trying again…</p>;
  if (mode.value === "in-person") return null;
  if (roomUncertain && !joined.current) return <p role="alert">Could not check the session call. Trying again…</p>;
  const uncertain = roomUncertain || mode.value === "stale";
  return <><UcatLiveCall waiting={waiting} participantNames={uncertain ? undefined : participantNames} getTicket={getTicket} canAdmit={canAdmit} cast={!uncertain ? cast : undefined} allowAdmission={!uncertain} onJoinedChange={onJoinedChange} />{uncertain ? <p role="status">Checking session access; reconnect is temporarily unavailable.</p> : null}</>;
}
