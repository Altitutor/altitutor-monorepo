"use client";

import { useId, useState } from "react";
import {
  Button, Dialog, DialogContent, DialogDescription, DialogFooter,
  DialogHeader, DialogTitle, Label, Switch, useToast,
} from "@altitutor/ui";
import { useSessionWithTutorLog, useUpdateSession } from "../hooks/useSessionsQuery";
import { getSessionTitle } from "../utils/session-helpers";
import { SessionEditForm, sessionEditUpdate, type SessionEditFormData } from "./SessionEditForm";
import { ManualMeetingModal } from '@/features/bookings/components/ManualMeetingModal';
import { isManualMeetingType } from '@/features/bookings/api/admin-meetings';
import { useManualMeetingDetails } from '@/features/bookings/api/manual-meeting-details';

export function EditSessionDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const formId = useId();
  const textChoiceId = useId();
  const [sendAutomatedTexts, setSendAutomatedTexts] = useState(true);
  const query = useSessionWithTutorLog(id, true);
  const session = query.data?.session;
  const manualType = session?.type;
  const managedType = isManualMeetingType(manualType);
  const meeting = useManualMeetingDetails(id, managedType);
  const update = useUpdateSession();
  const { toast } = useToast();

  const save = async (data: SessionEditFormData) => {
    try {
      await update.mutateAsync({ id, data: sessionEditUpdate(data), sendAutomatedTexts });
      toast({ title: "Session updated" });
      onClose();
    } catch (error) {
      toast({
        title: "Update failed",
        description: error instanceof Error ? error.message : "Failed to update session. Please try again.",
        variant: "destructive",
      });
    }
  };

  if (meeting.data && isManualMeetingType(manualType) && (meeting.data.status === 'booked' || meeting.data.status === 'confirmed')) {
    return <ManualMeetingModal isOpen onClose={onClose} sessionType={manualType} originalSessionId={id} originalMeetingFormat={meeting.data.format} />;
  }
  const waitingForMeeting = managedType && meeting.isPending;
  const meetingEditBlocked = Boolean(meeting.data) || (managedType && meeting.isError);

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !update.isPending) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit session</DialogTitle>
          <DialogDescription>
            {session ? getSessionTitle(session) : "Change the session details."}
          </DialogDescription>
        </DialogHeader>
        {(query.isPending || waitingForMeeting) && <p role="status">Loading session…</p>}
        {query.isError && (
          <div role="alert" className="flex items-center justify-between gap-2">
            <p>Could not load the session.</p>
            <Button variant="outline" onClick={() => void query.refetch()}>Retry</Button>
          </div>
        )}
        {query.isSuccess && !session && <p role="alert">Session unavailable.</p>}
        {meetingEditBlocked && <p role="alert">{meeting.data ? 'Only Booked or Confirmed meetings can be edited.' : 'Could not check whether this meeting can be edited.'}</p>}
        {session && !waitingForMeeting && !meetingEditBlocked && (
          <>
            <SessionEditForm session={session} formId={formId} onSubmit={save} isUpdating={update.isPending} />
            <div className="flex items-center justify-between gap-4">
              <div className="space-y-1">
                <Label htmlFor={textChoiceId}>Send automated texts</Label>
                <p className="text-sm text-muted-foreground">Allow configured texts for this schedule change.</p>
              </div>
              <Switch id={textChoiceId} checked={sendAutomatedTexts} onCheckedChange={setSendAutomatedTexts} disabled={update.isPending} />
            </div>
          </>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={update.isPending}>Cancel</Button>
          <Button type="submit" form={formId} disabled={!session || update.isPending || waitingForMeeting || meetingEditBlocked}>
            {update.isPending ? "Saving…" : "Save changes"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
