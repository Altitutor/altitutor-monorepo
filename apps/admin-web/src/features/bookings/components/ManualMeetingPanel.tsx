"use client";

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { manualMeetingStatusLabels } from '@altitutor/shared';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, Button } from '@altitutor/ui';
import { manualMeetingQueryKey, updateManualMeeting, type ManualMeetingDetails } from '../api/manual-meeting-details';
import { ManualMeetingHost } from './ManualMeetingHost';
import { ManualMeetingInvitations } from './ManualMeetingInvitations';

export function ManualMeetingPanel({ sessionId, details, onChanged }: {
  sessionId: string;
  details: ManualMeetingDetails;
  onChanged: () => Promise<unknown>;
}) {
  const [cancelOpen, setCancelOpen] = useState(false);
  const [hostOpen, setHostOpen] = useState(false);
  const queryClient = useQueryClient();
  const { status, format, confirmation, restorable } = details;
  const active = status === 'booked' || status === 'confirmed';
  const update = useMutation({
    mutationFn: (action: 'confirm' | 'cancel' | 'restore') => updateManualMeeting(sessionId, { action }),
    onSuccess: async (_result, action) => {
      if (action === 'cancel') {
        setCancelOpen(false);
        setHostOpen(false);
      }
      await Promise.all([queryClient.invalidateQueries({ queryKey: manualMeetingQueryKey(sessionId) }), onChanged()]);
    },
  });

  return (
    <section aria-label="Meeting booking" className="space-y-4 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto">
          <h2 className="font-semibold">Meeting booking</h2>
          <p className="text-sm text-muted-foreground">{manualMeetingStatusLabels[status]} · {format === 'online' ? 'Online' : 'In person'}</p>
          {status === 'confirmed' && <p className="text-xs text-muted-foreground">{confirmation === 'guest_link' ? 'Confirmed through an invitation' : 'Confirmed by AdminStaff'}</p>}
        </div>
        {status === 'booked' && <Button variant="outline" disabled={update.isPending} onClick={() => update.mutate('confirm')}>Confirm booking</Button>}
        {active && <Button variant="outline" disabled={update.isPending} onClick={() => setCancelOpen(true)}>Cancel meeting</Button>}
        {status === 'cancelled' && restorable && <Button disabled={update.isPending} onClick={() => update.mutate('restore')}>Restore meeting</Button>}
      </div>
      {active && <ManualMeetingInvitations sessionId={sessionId} />}
      {active && format === 'online' && (hostOpen ? <ManualMeetingHost sessionId={sessionId} /> : <Button variant="outline" onClick={() => setHostOpen(true)}>Open host controls</Button>)}
      {details.roomCleanupPending && <p role="status" className="text-sm text-muted-foreground">Invitations are closed. The meeting provider is still closing the online room.</p>}
      {update.isError && !cancelOpen && <p role="alert" className="text-sm text-destructive">{update.error.message}</p>}
      <AlertDialog open={cancelOpen} onOpenChange={setCancelOpen}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Cancel this meeting?</AlertDialogTitle>
            <AlertDialogDescription>Current invitations will close. If you restore this meeting, recipients will get fresh invitations.</AlertDialogDescription></AlertDialogHeader>
          {update.isError && <p role="alert" className="text-sm text-destructive">{update.error.message}</p>}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={update.isPending}>Keep meeting</AlertDialogCancel>
            <AlertDialogAction disabled={update.isPending} onClick={() => update.mutate('cancel')}>Cancel meeting</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
