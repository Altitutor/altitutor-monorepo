"use client";

import { useEffect, useRef, useState } from 'react';
import type { DailyCall } from '@daily-co/daily-js';
import type { ManualMeetingCallTicket } from '@altitutor/shared';
import { Button } from './button';

let previousCallClosed = Promise.resolve();

export function ManualMeetingCall({ ticket, onPresenceChange, onLeave }: {
  ticket: ManualMeetingCallTicket;
  onPresenceChange?: (present: boolean) => void;
  onLeave: () => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [error, setError] = useState(false);
  const listeners = useRef({ onPresenceChange, onLeave });
  useEffect(() => { listeners.current = { onPresenceChange, onLeave }; }, [onPresenceChange, onLeave]);

  useEffect(() => {
    const node = container.current;
    if (!node) return;
    let disposed = false;
    let frame: DailyCall | undefined;
    const joined = () => { if (!disposed) listeners.current.onPresenceChange?.(true); };
    const left = () => {
      if (!disposed) {
        listeners.current.onPresenceChange?.(false);
        listeners.current.onLeave();
      }
    };
    const failed = () => {
      if (!disposed) {
        listeners.current.onPresenceChange?.(false);
        setError(true);
      }
    };
    void (async () => {
      const { default: Daily } = await import('@daily-co/daily-js');
      await previousCallClosed;
      if (disposed) return;
      frame = Daily.createFrame(node, {
        iframeStyle: { width: '100%', height: '100%', border: '0' },
        showLeaveButton: true,
      });
      frame.on('joined-meeting', joined).on('left-meeting', left).on('error', failed);
      await frame.join({ url: ticket.url, token: ticket.token, startAudioOff: true, startVideoOff: true });
    })().catch(failed);
    return () => {
      disposed = true;
      if (!frame) return;
      frame.off('joined-meeting', joined).off('left-meeting', left).off('error', failed);
      previousCallClosed = frame.destroy().then(() => undefined, () => undefined);
    };
  }, [ticket]);

  return (
    <section aria-label="Private online meeting" data-sentry-block className="space-y-3">
      {error && <p role="alert">Could not connect to the room. Leave the call and try again.</p>}
      <div ref={container} className="h-[min(56vh,32rem)] min-h-64 overflow-hidden rounded-lg bg-muted" />
      <Button type="button" variant="outline" onClick={onLeave}>Leave call</Button>
    </section>
  );
}
