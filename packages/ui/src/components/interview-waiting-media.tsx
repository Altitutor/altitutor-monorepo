"use client";

import React, { useEffect, useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import { Button } from "./button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "./dialog";
import { MediaDeviceTest } from "./media-device-test";
import { releaseWaitingInterviewMicrophone } from "../hooks/use-interview-capture";

export function WaitingRoomMedia({
  children, available, disabled, description, onOpen, feedback, keepCallMounted = false,
}: {
  children: React.ReactNode;
  available: boolean;
  disabled?: boolean;
  description: string;
  onOpen?: () => void;
  feedback?: React.ReactNode;
  keepCallMounted?: boolean;
}) {
  const [testing, setTesting] = useState(false);
  const open = testing && available;
  useEffect(() => {
    if (!available) setTesting(false);
  }, [available]);

  return (
    <div className="min-w-0 space-y-3">
      <Dialog open={open} onOpenChange={(next) => {
        setTesting(next);
        if (next) onOpen?.();
      }}>
        {available && <div className="flex justify-end">
          <DialogTrigger asChild>
            <Button type="button" variant="outline" size="sm" disabled={disabled}>
              <SlidersHorizontal aria-hidden />Test audio & video
            </Button>
          </DialogTrigger>
        </div>}
        {open && (
          <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl" primaryShortcut={false}>
            <DialogHeader>
              <DialogTitle>Test audio & video</DialogTitle>
              <DialogDescription>{description}</DialogDescription>
            </DialogHeader>
            {feedback}
            <MediaDeviceTest />
          </DialogContent>
        )}
        {(!open || keepCallMounted) && children}
      </Dialog>
    </div>
  );
}

export function InterviewWaitingMedia({ children, roundId, available }: {
  children: React.ReactNode;
  roundId: string;
  available: boolean;
}) {
  return <WaitingRoomMedia available={available} onOpen={() => releaseWaitingInterviewMicrophone(roundId)}
    description="Check your camera and listen to a test clip before the interview starts.">
    {children}
  </WaitingRoomMedia>;
}
