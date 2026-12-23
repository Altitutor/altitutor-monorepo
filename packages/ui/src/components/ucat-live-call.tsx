"use client";

import React, { useEffect, useRef, useState } from "react";
import type { DailyCall, DailyParticipant } from "@daily-co/daily-js";
import { Button } from "./button";
import { InterviewGroupVideoStage } from "./interview-video-stage";

export type UcatLiveCallTicket = { url: string; token: string };

type Props = {
  getTicket: (signal: AbortSignal) => Promise<UcatLiveCallTicket>;
  cast?: React.ReactNode;
  allowAdmission?: boolean;
  canAdmit?: () => boolean;
  onJoinedChange?: (joined: boolean) => void;
};

// Daily permits one call object per page, so a failed teardown must block a replacement.
let closing = Promise.resolve();
function closeCall(instance: DailyCall) {
  closing = instance.destroy().then(() => undefined);
  void closing.catch(() => undefined);
}

function Participant({ participant, focus }: { participant: DailyParticipant; focus: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [soundBlocked, setSoundBlocked] = useState(false);
  const videoTrack = participant.tracks.video.state === "playable" ? participant.tracks.video.persistentTrack : undefined;
  const audioTrack = !participant.local && participant.tracks.audio.state === "playable" ? participant.tracks.audio.persistentTrack : undefined;
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    let current = true;
    const tracks = [videoTrack, audioTrack].filter((track): track is MediaStreamTrack => Boolean(track));
    element.srcObject = tracks.length ? new MediaStream(tracks) : null;
    if (tracks.length) void element.play().then(() => { if (current) setSoundBlocked(false); }).catch(() => { if (current && audioTrack) setSoundBlocked(true); });
    return () => { current = false; element.srcObject = null; };
  }, [audioTrack, videoTrack]);
  return <div className="relative h-full w-full bg-slate-900 text-white">
    <video ref={video} autoPlay playsInline muted={participant.local} className="h-full w-full object-cover" />
    <button type="button" onClick={focus} className="absolute inset-0 w-full text-left" aria-label={`Focus ${participant.local ? "your video" : participant.user_name || "participant"}`}>
      {!videoTrack ? <span className="absolute inset-0 flex items-center justify-center">Camera off</span> : null}
      <span className="absolute bottom-2 left-2 rounded bg-black/70 px-2 py-1 text-xs">{participant.local ? "You" : participant.user_name || "Participant"}</span>
    </button>
    {soundBlocked ? <Button type="button" size="sm" className="absolute right-2 top-2" onClick={() => { void video.current?.play().then(() => setSoundBlocked(false)).catch(() => setSoundBlocked(true)); }}>Enable sound</Button> : null}
  </div>;
}

export function UcatLiveCall({ getTicket, cast, allowAdmission = true, canAdmit, onJoinedChange }: Props) {
  const call = useRef<DailyCall | null>(null);
  const [participants, setParticipants] = useState<DailyParticipant[]>([]);
  const [focus, setFocus] = useState<string | null>(null);
  const [speaker, setSpeaker] = useState<string | null>(null);
  const [grid, setGrid] = useState(true);
  const [audio, setAudio] = useState(false);
  const [video, setVideo] = useState(false);
  const [devicePending, setDevicePending] = useState(false);
  const [deviceError, setDeviceError] = useState<string | null>(null);
  const [status, setStatus] = useState("Connecting to the call…");
  const [error, setError] = useState<string | null>(null);
  const [connectionAttempt, setConnectionAttempt] = useState(0);
  useEffect(() => {
    let disposed = false;
    let instance: DailyCall | null = null;
    const controller = new AbortController();
    const update = () => { if (!disposed && instance) setParticipants(Object.values(instance.participants())); };
    const connect = async () => {
      try {
        const ticket = await getTicket(controller.signal);
        if (disposed) return;
        const url = new URL(ticket.url);
        if (url.protocol !== "https:" || !url.hostname.endsWith(".daily.co") || !ticket.token) throw new Error("Invalid call ticket");
        const { default: Daily } = await import("@daily-co/daily-js");
        await closing;
        if (disposed) return;
        instance = Daily.createCallObject({ startAudioOff: true, startVideoOff: true });
        call.current = instance;
        instance.on("participant-joined", update).on("participant-updated", update).on("participant-left", update)
          .on("active-speaker-change", (event) => { if (!disposed && event?.activeSpeaker?.peerId) setSpeaker(event.activeSpeaker.peerId); })
          .on("left-meeting", () => {
            if (disposed || !instance) return;
            const old = instance; instance = null;
            if (call.current === old) call.current = null;
            setParticipants([]); setAudio(false); setVideo(false); setDevicePending(false); setDeviceError(null); setFocus(null); setSpeaker(null); setStatus("");
            onJoinedChange?.(false);
            setError("The call disconnected. Reconnect to return to the session.");
            closeCall(old);
          });
        if (canAdmit && !canAdmit()) throw new Error("Call authorization is not current");
        await instance.join({ url: ticket.url, token: ticket.token, startAudioOff: true, startVideoOff: true });
        if (!disposed) { update(); setStatus(""); onJoinedChange?.(true); }
      } catch {
        if (instance) { if (call.current === instance) call.current = null; closeCall(instance); instance = null; }
        if (!disposed) { onJoinedChange?.(false); setError("Could not connect to the call. Check your connection and reconnect."); setStatus(""); }
      }
    };
    void connect();
    return () => {
      disposed = true;
      controller.abort();
      onJoinedChange?.(false);
      if (instance) { const old = instance; instance = null; if (call.current === old) call.current = null; closeCall(old); }
    };
  }, [getTicket, connectionAttempt, canAdmit, onJoinedChange]);
  const toggle = async (kind: "audio" | "video") => {
    const instance = call.current;
    if (!instance || devicePending) return;
    const next = kind === "audio" ? !audio : !video;
    setDevicePending(true); setDeviceError(null);
    try {
      if (kind === "audio") { await instance.setLocalAudio(next); if (call.current === instance) setAudio(next); }
      else { await instance.setLocalVideo(next); if (call.current === instance) setVideo(next); }
    } catch { if (call.current === instance) setDeviceError(`Could not change the ${kind === "audio" ? "microphone" : "camera"}. Check browser permissions.`); }
    finally { if (call.current === instance) setDevicePending(false); }
  };
  return <section aria-label="Session call" className="space-y-2">
    {status ? <p role="status">{status}</p> : null}{error || deviceError ? <p role="alert">{error ?? deviceError}</p> : null}
    {error && allowAdmission ? <Button type="button" variant="outline" onClick={() => { setError(null); setStatus("Connecting to the call…"); setConnectionAttempt((value) => value + 1); }}>Reconnect</Button> : null}
    <InterviewGroupVideoStage aspectVideo label={grid ? "Session call grid" : "Session call focus"} grid={grid} activeSpeakerId={focus && (focus === "tutor-cast" ? Boolean(cast) : participants.some((participant) => participant.session_id === focus)) ? focus : speaker} participants={[...participants.map((participant) => ({ id: participant.session_id, content: <Participant participant={participant} focus={() => { setFocus(participant.session_id); setGrid(false); }} /> })), ...(cast ? [{ id: "tutor-cast", content: <div className="relative h-full w-full bg-slate-900"><div className="h-full overflow-auto">{cast}</div><button type="button" className="absolute bottom-2 left-2 rounded bg-black/70 px-2 py-1 text-xs text-white" onClick={() => { setFocus("tutor-cast"); setGrid(false); }}>Focus tutor cast</button></div> }] : [])]} />
    <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" disabled={!call.current || Boolean(status) || Boolean(error) || devicePending} onClick={() => void toggle("audio")}>{audio ? "Mute microphone" : "Turn microphone on"}</Button><Button type="button" variant="outline" disabled={!call.current || Boolean(status) || Boolean(error) || devicePending} onClick={() => void toggle("video")}>{video ? "Turn camera off" : "Turn camera on"}</Button><Button type="button" variant="outline" onClick={() => { setFocus(null); setGrid((current) => !current); }}>{grid ? "Speaker view" : "Grid view"}</Button></div>
  </section>;
}
