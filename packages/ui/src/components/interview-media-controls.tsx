"use client";

import React, { useEffect, useRef, useState } from "react";
import type { DailyParticipant } from "@daily-co/daily-js";
import { CameraOff, Volume2 } from "lucide-react";
import { cn } from "../lib/cn";
import { Button } from "./button";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

export function MediaControl({
  label,
  pressed,
  disabled,
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          disabled={disabled}
          aria-label={label}
          aria-pressed={pressed}
          onClick={onClick}
          className={cn(
            "rounded-full text-white hover:bg-white/20 hover:text-white",
            pressed === false && "bg-red-600 text-white hover:bg-red-500",
          )}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top">{label}</TooltipContent>
    </Tooltip>
  );
}

export function ParticipantMedia({ participant, name, onFocus }: {
  participant: DailyParticipant;
  name?: string;
  onFocus?: () => void;
}) {
  const label = name || participant.user_name || "Participant";
  const video = useRef<HTMLVideoElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const [soundBlocked, setSoundBlocked] = useState(false);
  const videoTrack =
    participant.tracks.video.state === "playable"
      ? participant.tracks.video.persistentTrack
      : undefined;
  const audioTrack =
    participant.tracks.audio.state === "playable"
      ? participant.tracks.audio.persistentTrack
      : undefined;
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    element.srcObject = videoTrack ? new MediaStream([videoTrack]) : null;
    if (videoTrack) void element.play().catch(() => undefined);
    return () => {
      element.srcObject = null;
    };
  }, [videoTrack]);
  useEffect(() => {
    const element = audio.current;
    if (!element || participant.local) return;
    element.srcObject = audioTrack ? new MediaStream([audioTrack]) : null;
    if (audioTrack)
      void element
        .play()
        .then(() => setSoundBlocked(false))
        .catch(() => setSoundBlocked(true));
    return () => {
      if (audioTrack) element.pause();
      element.srcObject = null;
    };
  }, [audioTrack, participant.local]);
  return (
    <div className="relative h-full min-h-0 overflow-hidden bg-slate-950">
      <video
        ref={video}
        muted
        playsInline
        autoPlay
        aria-label={
          participant.local
            ? "Your video preview"
            : `${label} video`
        }
        className={`h-full w-full object-contain ${participant.local ? "-scale-x-100" : ""}`}
      />
      {!videoTrack && (
        <div className="absolute inset-0 flex items-center justify-center text-slate-400">
          <CameraOff className="h-8 w-8" aria-hidden />
        </div>
      )}
      {!participant.local && <audio ref={audio} autoPlay />}
      <span className="absolute left-2 top-2 rounded bg-black/70 px-2 py-1 text-xs text-white">
        {participant.local ? "You" : label}
      </span>
      {onFocus && (
        <button type="button" onClick={onFocus}
          aria-label={participant.local ? "Focus your video" : "Focus " + label}
          className="absolute inset-0 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-300" />
      )}
      {soundBlocked && (
        <Button
          className="absolute right-2 top-2"
          size="sm"
          variant="secondary"
          onClick={() => {
            void audio.current
              ?.play()
              .then(() => setSoundBlocked(false))
              .catch(() => setSoundBlocked(true));
          }}
        >
          <Volume2 className="mr-2 h-4 w-4" />
          Enable sound
        </Button>
      )}
    </div>
  );
}
