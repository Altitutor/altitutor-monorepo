"use client";

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { bookingNotificationDateTime, MANUAL_MEETING_TOKEN, manualMeetingStatusLabels, type ManualMeetingCallTicket, type ManualMeetingGuestResponse } from '@altitutor/shared';
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, ManualMeetingCall } from '@altitutor/ui';
import { VENUE_ADDRESS } from '@/shared/constants';
import { formatSessionType } from '@/shared/utils';

type GuestAction = 'view' | 'confirm' | 'wait' | 'join' | 'leave';

class InvitationUnavailable extends Error {}

async function guestRequest(token: string, action: GuestAction, visitProof?: string, signal?: AbortSignal) {
  const response = await fetch('/api/manual-meetings/guest', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, action, visitProof }), signal,
  });
  if (response.status === 404) throw new InvitationUnavailable('This meeting invitation is unavailable.');
  if (!response.ok) throw new Error('Could not check the meeting. Please try again.');
  return response.json() as Promise<ManualMeetingGuestResponse>;
}

export function GuestMeetingBooking({ token }: { token: string }) {
  const [dismissed, setDismissed] = useState(false);
  const [visitProof, setVisitProof] = useState<string>();
  const [ticket, setTicket] = useState<ManualMeetingCallTicket>();
  const validLink = MANUAL_MEETING_TOKEN.test(token);
  const queryClient = useQueryClient();
  const queryKey = ['manual-meeting-guest', token, visitProof] as const;
  const booking = useQuery({
    queryKey,
    queryFn: ({ signal }) => guestRequest(token, 'view', visitProof, signal),
    enabled: validLink,
    retry: false,
    refetchInterval: (query) => query.state.error instanceof InvitationUnavailable ? false : 4_000,
    refetchIntervalInBackground: Boolean(visitProof),
  });
  const action = useMutation({
    mutationFn: ({ kind, proof }: { kind: GuestAction; proof?: string }) => guestRequest(token, kind, proof),
    onSuccess: async (data, { kind, proof }) => {
      if (kind === 'leave') return;
      if (kind === 'wait' && data.admission === 'busy') throw new Error('The waiting room is busy. Please try again.');
      const activeProof = kind === 'wait' ? proof : visitProof;
      const activeKey = ['manual-meeting-guest', token, activeProof] as const;
      await queryClient.cancelQueries({ queryKey: activeKey, exact: true });
      queryClient.setQueryData(activeKey, data);
      if (kind === 'wait' && data.admission) setVisitProof(proof);
      if (kind === 'join' && data.ticket) setTicket(data.ticket);
    },
  });

  const leave = () => {
    if (visitProof) action.mutate({ kind: 'leave', proof: visitProof });
    setTicket(undefined);
    setVisitProof(undefined);
  };
  const unavailable = !validLink || booking.error instanceof InvitationUnavailable || action.error instanceof InvitationUnavailable;
  const details = booking.data;

  if (unavailable) return (
    <section aria-label="Guest meeting booking" className="mx-auto max-w-xl px-5 py-12">
      <h1 className="text-2xl font-semibold">Meeting invitation unavailable</h1>
      <p className="mt-2 text-muted-foreground">If your meeting was rescheduled or restored, use the latest invitation.</p>
    </section>
  );
  if (!details) return (
    <section aria-label="Guest meeting booking" className="mx-auto max-w-xl px-5 py-12">
      <h1 className="text-2xl font-semibold">Meeting booking</h1>
      {booking.isError ? (
        <div className="mt-4 space-y-3">
          <p role="alert">Could not load the meeting.</p>
          <Button onClick={() => void booking.refetch()}>Retry</Button>
        </div>
      ) : <p role="status" className="mt-3">Loading your invitation…</p>}
    </section>
  );

  const { sessionDate, sessionTime } = bookingNotificationDateTime(details.startAt, details.endAt, details.timezone);
  const booked = details.status === 'booked';
  const online = details.format === 'online';
  const admitted = details.admission === 'admitted';
  const inCall = online && admitted && ticket?.roomId === details.admittedRoom ? ticket : undefined;

  return (
    <section aria-label="Guest meeting booking" className={`mx-auto px-5 py-8 sm:py-12 ${inCall ? 'max-w-4xl' : 'max-w-xl'}`}>
      <section className="space-y-4 rounded-xl border bg-card p-5 shadow-sm sm:p-6">
        <div className="space-y-1">
          <p className="text-sm font-medium text-muted-foreground">{manualMeetingStatusLabels[details.status]}</p>
          <h1 className="text-2xl font-semibold tracking-tight">{formatSessionType(details.type)}</h1>
        </div>
        <dl className="space-y-2 text-sm">
          <div><dt className="font-medium">When</dt><dd className="text-muted-foreground">{sessionDate}, {sessionTime}</dd></div>
          <div><dt className="font-medium">Where</dt><dd className="text-muted-foreground">{online ? 'Online' : VENUE_ADDRESS}</dd></div>
        </dl>
        {booked && <Button variant="outline" onClick={() => setDismissed(false)}>Confirm booking</Button>}
        {online && (
          <section aria-label="Waiting room" className="space-y-3 border-t pt-4">
            <h2 className="font-medium">{inCall ? 'Online room' : 'Waiting room'}</h2>
            <p role="status" className="text-sm text-muted-foreground">
              {details.hostPresent ? 'The host is present.' : 'The host has not joined.'}{' '}
              {visitProof && details.admission === 'waiting' && 'Waiting for the host to admit this visit.'}
              {admitted && !inCall && 'The host has admitted this visit.'}
            </p>
            {details.visitCode && <p className="text-sm text-muted-foreground">Visit code <span className="font-mono">{details.visitCode}</span></p>}
            {inCall ? <ManualMeetingCall ticket={inCall} onLeave={leave} /> : (
              <div className="flex flex-wrap gap-2">
                {!details.admission && <Button disabled={action.isPending} onClick={() => action.mutate({ kind: 'wait', proof: crypto.randomUUID() })}>Enter waiting room</Button>}
                {admitted && <Button disabled={action.isPending} onClick={() => action.mutate({ kind: 'join', proof: visitProof })}>Join meeting</Button>}
                {details.admission && <Button variant="outline" disabled={action.isPending} onClick={leave}>Leave waiting room</Button>}
              </div>
            )}
          </section>
        )}
        {(action.isError || booking.isError) && <p role="alert" className="text-sm text-destructive">{action.error?.message ?? 'Could not refresh the meeting.'}</p>}
      </section>
      <Dialog open={booked && !dismissed} onOpenChange={(open) => setDismissed(!open)}>
        <DialogContent mobilePresentation="bottom-sheet" hideCloseButton>
          <DialogHeader>
            <DialogTitle>Confirm booking</DialogTitle>
            <DialogDescription>Confirm this meeting for {sessionDate} at {sessionTime}.</DialogDescription>
          </DialogHeader>
          {action.isError && <p role="alert" className="text-sm text-destructive">{action.error.message}</p>}
          <DialogFooter>
            <Button variant="outline" disabled={action.isPending} onClick={() => setDismissed(true)}>Continue without confirming</Button>
            <Button disabled={action.isPending} onClick={() => action.mutate({ kind: 'confirm', proof: visitProof })}>Confirm booking</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
