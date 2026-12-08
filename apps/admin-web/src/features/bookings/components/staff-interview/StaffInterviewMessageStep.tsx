"use client";

import { useMemo, useState, useEffect } from "react";
import { bookingNotificationDateTime } from "@altitutor/shared";
import { Button } from "@altitutor/ui";
import { useVenueTimezone } from "@/features/scheduling/hooks/useVenueTimezone";
import { useSessionWithTutorLog } from "@/features/sessions/hooks/useSessionsQuery";
import { useCurrentStaff } from "@/shared/hooks";
import { getBookingConfirmationUrl } from "@/shared/utils/invites";
import {
  getBookingConfirmationMessageForClient,
  getSenderNameFromStaff,
} from "@/features/messages/api/systemTemplates";
import { BookingNotifyMessageScreen } from "../BookingNotifyMessageScreen";
import type { NotifyRecipient } from "../BookingNotifyMessageScreen";

const EMPTY_RECIPIENTS: NotifyRecipient[] = [];

export interface StaffInterviewMessageStepProps {
  sessionId: string;
  additionalRecipients?: NotifyRecipient[];
}

export function StaffInterviewMessageStep({
  sessionId,
  additionalRecipients = EMPTY_RECIPIENTS,
}: StaffInterviewMessageStepProps) {
  const { data: currentStaff } = useCurrentStaff();
  const { data: sessionData, isLoading } = useSessionWithTutorLog(
    sessionId,
    !!sessionId,
  );

  const sessionsStaff = (sessionData?.sessionsStaff ?? []).filter(
    (row) => !row.planned_absence,
  );
  const staffList = sessionsStaff
    .map(
      (row) =>
        (
          row as {
            staff?: {
              id: string;
              first_name: string | null;
              last_name: string | null;
              phone_number?: string | null;
            } | null;
          }
        ).staff,
    )
    .filter((s): s is NonNullable<typeof s> => !!s);

  const recipients: NotifyRecipient[] = useMemo(
    () =>
      staffList.map((staff) => ({
        type: "staff" as const,
        id: staff.id,
        label:
          `${staff.first_name ?? ""} ${staff.last_name ?? ""}`.trim() ||
          "Staff",
        value: staff.phone_number ?? undefined,
      })),
    [staffList],
  );

  const allRecipients = useMemo(
    () => [
      ...new Map(
        [...recipients, ...additionalRecipients].map((row) => [
          `${row.type}:${row.id}`,
          row,
        ]),
      ).values(),
    ],
    [recipients, additionalRecipients],
  );

  const venue = useVenueTimezone();
  const [defaultDraft, setDefaultDraft] = useState("");
  useEffect(() => {
    if (!sessionData || allRecipients.length === 0) return;
    const session =
      (sessionData as { session?: { start_at?: string; end_at?: string } })
        .session ?? (sessionData as { start_at?: string; end_at?: string });
    if (session?.start_at && !venue.data) return;
    const { sessionDate, sessionTime } = session?.start_at && venue.data
      ? bookingNotificationDateTime(session.start_at, session.end_at ?? null, venue.data)
      : {};
    const bookingUrl = getBookingConfirmationUrl(sessionId);
    const firstName = allRecipients[0]?.label?.split(" ")[0] || "there";
    const senderName = getSenderNameFromStaff(currentStaff);

    let cancelled = false;
    (async () => {
      const draft = await getBookingConfirmationMessageForClient({
        firstName,
        bookingUrl,
        sessionDate,
        sessionTime,
        sessionType: "STAFF_INTERVIEW",
        senderName,
      });
      if (cancelled) return;
      setDefaultDraft(draft);
    })();
    return () => {
      cancelled = true;
    };
  }, [sessionData, sessionId, allRecipients, currentStaff, venue.data]);

  if (isLoading || venue.isPending) {
    return (
      <div className="py-8 text-center text-muted-foreground">
        Loading session staff...
      </div>
    );
  }

  if (venue.isError && !venue.data) {
    return (
      <div role="alert" className="space-y-2 py-8 text-center text-sm">
        <p>Unable to load the venue timezone for the booking message.</p>
        <Button type="button" variant="outline" size="sm" onClick={() => void venue.refetch()}>Retry</Button>
      </div>
    );
  }

  return (
    <BookingNotifyMessageScreen
      successMessage="Staff interview has been booked successfully"
      recipients={allRecipients}
      defaultDraft={defaultDraft}
    />
  );
}
