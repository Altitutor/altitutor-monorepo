"use client";

import React, { useEffect, useRef, useState } from "react";
import type { DailyCall, DailyParticipant } from "@daily-co/daily-js";
import { Camera, CameraOff, Columns, Mic, MicOff, PictureInPicture } from "lucide-react";
import { Button } from "./button";
import { TooltipProvider } from "./tooltip";
import { cn } from "../lib/cn";
import { captureDevices } from "../lib/interview-media-devices";
import { InterviewDeviceSettings } from "./interview-device-settings";
import { MediaControl, ParticipantMedia } from "./interview-media-controls";
import { WaitingRoomMedia } from "./interview-waiting-media";
import {
  InterviewGroupVideoStage,
  InterviewVideoStage,
  type InterviewVideoView,
} from "./interview-video-stage";

export type UcatLiveCallTicket = { url: string; token: string };

type Props = {
  getTicket: (signal: AbortSignal) => Promise<UcatLiveCallTicket>;
  cast?: React.ReactNode;
  waiting?: boolean;
  participantNames?: ReadonlyMap<string, string>;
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

export function UcatLiveCall({ getTicket, cast, waiting = false, participantNames, allowAdmission = true, canAdmit, onJoinedChange }: Props) {
  const call = useRef<DailyCall | null>(null);
  const [participants, setParticipants] = useState<DailyParticipant[]>([]);
  const [focus, setFocus] = useState<string | null>(null);
  const [speaker, setSpeaker] = useState<string | null>(null);
  const [grid, setGrid] = useState(false);
  const [pairView, setPairView] = useState<InterviewVideoView>("pip");
  const inputSelection = useRef({ audio: "", video: "" });
  const [audio, setAudio] = useState(false);
  const [video, setVideo] = useState(false);
  const [devicePending, setDevicePending] = useState(false);
  const [deviceError, setDeviceError] = useState<string | null>(null);
  const [testError, setTestError] = useState("");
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
        const { audio: audioDeviceId, video: videoDeviceId } = inputSelection.current;
        await instance.join({
          url: ticket.url,
          token: ticket.token,
          startAudioOff: true,
          startVideoOff: true,
          ...(audioDeviceId ? { audioSource: audioDeviceId } : {}),
          ...(videoDeviceId ? { videoSource: videoDeviceId } : {}),
        });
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
  const ready = !!call.current && !status && !error;
  const blocked = !ready || devicePending;
  const focused = focus && (focus === "tutor-cast" ? !!cast : participants.some(({ session_id }) => session_id === focus));
  const activeSpeaker = focused ? focus : speaker ?? participants.find(({ local }) => !local)?.session_id ?? null;
  const aliases = { Student: 0, Tutor: 0 };
  const namedParticipants = participants.map((participant) => {
    const providerName = participant.user_name;
    const name = participantNames?.get(participant.user_id) || (
      !participant.local && (providerName === "Student" || providerName === "Tutor")
        ? providerName + " " + ++aliases[providerName]
        : providerName
    );
    return { participant, name };
  });
  const local = namedParticipants.find(({ participant }) => participant.local);
  const remote = namedParticipants.find(({ participant }) => !participant.local);
  const pair = !waiting && !cast && namedParticipants.length === 2 && local && remote
    ? { local, remote }
    : null;
  const tiles = pair ? [] : namedParticipants.map(({ participant, name }) => ({
    id: participant.session_id,
    content: <ParticipantMedia participant={participant} name={name} onFocus={() => {
      setFocus(participant.session_id);
      setGrid(false);
    }} />,
  }));
  if (cast) {
    tiles.push({
      id: "tutor-cast",
      content: <div className="relative h-full w-full bg-slate-900">
        <div className="h-full overflow-auto">{cast}</div>
        <button type="button" className="absolute bottom-2 left-2 rounded bg-black/70 px-2 py-1 text-xs text-white"
          onClick={() => { setFocus("tutor-cast"); setGrid(false); }}>
          Focus tutor cast
        </button>
      </div>,
    });
  }

  const notice = (status || error || deviceError) && (
    <div className="pointer-events-none absolute inset-x-3 bottom-3 z-20 space-y-2">
      {status && <p role="status" className="text-xs text-white/80">{status}</p>}
      {(error || deviceError) && (
        <div role="alert" className="pointer-events-auto space-y-2 rounded-md bg-black/80 p-3 text-sm text-white">
          <p>{error || deviceError}</p>
          {error && allowAdmission && (
            <Button type="button" variant="outline" size="sm"
              className="border-white/40 bg-transparent text-white hover:bg-white/10 hover:text-white"
              onClick={() => {
                setError(null);
                setStatus("Connecting to the call…");
                setConnectionAttempt((value) => value + 1);
              }}
            >
              Reconnect
            </Button>
          )}
        </div>
      )}
    </div>
  );

  return (
    <WaitingRoomMedia available={waiting && allowAdmission}
      disabled={audio || video || devicePending} keepCallMounted
      description="Check your camera and listen to a test clip before the session starts. Your test stays on this device."
      onOpen={() => {
        setTestError("");
        void captureDevices().then((access) => {
          if (access !== "granted") setTestError("Allow your browser to use your camera and microphone, then try the device checks below.");
        });
      }}
      feedback={testError && <p role="alert" className="text-sm text-destructive">{testError}</p>}>
      <section aria-label="Session call" className={cn(
        "relative mx-auto w-full overflow-hidden rounded-xl bg-slate-950",
        !waiting && "max-w-[52rem]",
      )}>
        {waiting && (
          <div className="flex items-center justify-between gap-2 px-3 pt-3 text-sm text-white">
            <span>Waiting room · {participants.length} connected</span>
            <span className="text-xs text-slate-300">Not recorded</span>
          </div>
        )}
        {pair ? (
          <InterviewVideoStage
            localVideo={<ParticipantMedia {...pair.local} />}
            remoteVideo={<ParticipantMedia {...pair.remote} />}
            view={pairView}
          >
            {notice}
          </InterviewVideoStage>
        ) : (
          <InterviewGroupVideoStage aspectVideo={!waiting} label={grid ? "Session call grid" : "Session call focus"}
            grid={grid} activeSpeakerId={activeSpeaker} participants={tiles}>
            {notice}
          </InterviewGroupVideoStage>
        )}
        <TooltipProvider delayDuration={200}>
          <div className="flex justify-center p-3">
            <div className="flex items-center gap-2 rounded-full bg-black/70 px-3 py-2">
              <MediaControl label={audio ? "Mute microphone" : "Turn microphone on"} pressed={audio}
                disabled={blocked || (!allowAdmission && !audio)} onClick={() => void toggle("audio")}>
                {audio ? <Mic aria-hidden /> : <MicOff aria-hidden />}
              </MediaControl>
              <MediaControl label={video ? "Turn camera off" : "Turn camera on"} pressed={video}
                disabled={blocked || (!allowAdmission && !video)} onClick={() => void toggle("video")}>
                {video ? <Camera aria-hidden /> : <CameraOff aria-hidden />}
              </MediaControl>
              {pair ? (
                <MediaControl label={pairView === "pip" ? "Switch to side by side" : "Switch to picture in picture"}
                  onClick={() => setPairView(pairView === "pip" ? "side-by-side" : "pip")}>
                  {pairView === "pip" ? <Columns aria-hidden /> : <PictureInPicture aria-hidden />}
                </MediaControl>
              ) : (
                <MediaControl label={grid || focused ? "Switch to speaker focus" : "Switch to grid"} onClick={() => {
                  setFocus(null);
                  setGrid(!grid && !focused);
                }}>
                  {grid || focused ? <PictureInPicture aria-hidden /> : <Columns aria-hidden />}
                </MediaControl>
              )}
              <InterviewDeviceSettings call={call.current} callRef={call} selection={inputSelection}
                disabled={blocked || !allowAdmission} canSend={allowAdmission}
                micOn={audio} cameraOn={video} />
            </div>
          </div>
        </TooltipProvider>
      </section>
    </WaitingRoomMedia>
  );
}
