"use client";

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, useToast } from '@altitutor/ui';
import { manualMeetingQueryKey, updateManualMeeting, useManualMeetingDetails, type ManualMeetingInvitation } from '../api/manual-meeting-details';

const statusLabels: Record<ManualMeetingInvitation['status'], string> = {
  pending: 'Ready to send', sending: 'Sending', sent: 'Sent', failed: 'Delivery failed',
  missing_contact: 'No deliverable contact', unconfirmed: 'Delivery unconfirmed. Check Messages before resending.',
};

export function ManualMeetingInvitations({ sessionId }: { sessionId: string }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const invitations = useManualMeetingDetails(sessionId);
  const send = useMutation({
    mutationFn: ({ invitationId, channel }: { invitationId: string; channel?: 'text' }) =>
      updateManualMeeting(sessionId, { action: 'send', invitationId, channel }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: manualMeetingQueryKey(sessionId) }),
  });

  if (invitations.isPending) return <p role="status" className="text-sm">Loading invitations…</p>;
  if (invitations.isError) return (
    <div className="flex items-center gap-3">
      <p role="alert" className="text-sm">Could not load invitations.</p>
      <Button variant="outline" size="sm" onClick={() => void invitations.refetch()}>Retry</Button>
    </div>
  );

  return (
    <section className="space-y-2" aria-label="Meeting invitations">
      <h3 className="text-sm font-medium">Invitations</h3>
      {!invitations.data?.invitations.length ? <p className="text-sm text-muted-foreground">No recipients selected.</p> : (
        <ul className="divide-y rounded-md border">
          {invitations.data.invitations.map((invitation) => (
            <li key={invitation.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
              <div className="mr-auto">
                <p className="text-sm font-medium">{invitation.name}</p>
                <p className="text-xs text-muted-foreground">{statusLabels[invitation.status]}</p>
              </div>
              {invitation.selected && (
                <Button variant="ghost" size="sm" onClick={() => window.open(invitation.url, '_blank', 'noopener,noreferrer')}>Open invitation</Button>
              )}
              <Button variant="ghost" size="sm" onClick={() => void navigator.clipboard.writeText(invitation.url)
                .then(async () => {
                  try {
                    await updateManualMeeting(sessionId, { action: 'select', invitationId: invitation.id });
                    toast({ title: 'Invitation copied' });
                  } catch {
                    toast({ title: 'Invitation copied. Could not save the recipient.', variant: 'destructive' });
                  }
                }, () => toast({ title: 'Could not copy invitation', variant: 'destructive' }))}>Copy link</Button>
              {['pending', 'failed', 'missing_contact'].includes(invitation.status) && (
                <>
                  <Button variant="outline" size="sm" disabled={send.isPending} onClick={() => send.mutate({ invitationId: invitation.id })}>
                    {invitation.status === 'pending' ? 'Send invitation' : 'Retry delivery'}
                  </Button>
                  {invitations.data?.format === 'in_person' && (
                    <Button variant="outline" size="sm" disabled={send.isPending} onClick={() => send.mutate({ invitationId: invitation.id, channel: 'text' })}>
                      {invitation.status === 'pending' ? 'Send text' : 'Retry by text'}
                    </Button>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {send.isError && <p role="alert" className="text-sm text-destructive">{send.error.message}</p>}
    </section>
  );
}
