"use client";

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ManualMeetingCallTicket } from '@altitutor/shared';
import { Button, ManualMeetingCall } from '@altitutor/ui';
import { manualMeetingHost } from '../api/manual-meeting-details';

export function ManualMeetingHost({ sessionId }: { sessionId: string }) {
  const [ticket, setTicket] = useState<ManualMeetingCallTicket>();
  const [joined, setJoined] = useState(false);
  const queryClient = useQueryClient();
  const queryKey = ['manual-meeting-host', sessionId, joined ? ticket?.roomId : undefined];
  const host = useQuery({
    queryKey, retry: false, refetchInterval: 4_000, refetchIntervalInBackground: joined,
    queryFn: ({ signal }) => manualMeetingHost(sessionId, joined && ticket ? { action: 'heartbeat', roomId: ticket.roomId } : { action: 'view' }, signal),
  });
  const start = useMutation({
    mutationFn: () => manualMeetingHost(sessionId, { action: 'start' }),
    onSuccess: async (result) => {
      await queryClient.cancelQueries({ queryKey, exact: true });
      queryClient.setQueryData(queryKey, result);
      setJoined(false);
      setTicket(result.ticket);
    },
  });
  const admit = useMutation({
    mutationFn: ({ roomId, visitId }: { roomId: string; visitId: string }) => manualMeetingHost(sessionId, { action: 'admit', roomId, visitId }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['manual-meeting-host', sessionId] }),
  });
  const leave = () => {
    setTicket(undefined);
    setJoined(false);
    if (ticket) void manualMeetingHost(sessionId, { action: 'leave', roomId: ticket.roomId })
      .catch(() => undefined);
  };
  const roomId = host.data?.roomId;
  const active = ticket && (!host.data || roomId === ticket.roomId);
  const error = start.error ?? admit.error ?? host.error;

  return (
    <section aria-label="Online meeting host" className="space-y-3">
      <h3 className="text-sm font-medium">Online room</h3>
      {active ? <ManualMeetingCall ticket={ticket} onPresenceChange={setJoined} onLeave={leave} /> : (
        <Button onClick={() => start.mutate()} disabled={start.isPending}>{start.isPending ? 'Opening room…' : 'Open host room'}</Button>
      )}
      {error && <p role="alert" className="text-sm text-destructive">{error.message}</p>}
      <h4 className="text-sm font-medium">Guest visits</h4>
      {!host.data?.visits.length ? <p className="text-sm text-muted-foreground">No guests in the waiting room.</p> : (
        <ul className="divide-y rounded-md border">
          {host.data.visits.map((visit) => (
            <li key={visit.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
              <span>Visit <span className="font-mono">{visit.id.slice(0, 8)}</span></span>
              {visit.admitted ? <span>Admitted</span> : <Button variant="outline" size="sm"
                disabled={!roomId || !joined || host.isError || !host.data?.present || admit.isPending}
                onClick={() => roomId && admit.mutate({ roomId, visitId: visit.id })}>Admit visit</Button>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
