import { calendarTimeRange, calendarVenueTime } from '@altitutor/native-calendar/model';
import { useSchedulingTimezones } from '@/hooks/use-scheduling-timezones';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useRef, useState } from 'react';

import { NativeAction } from '@/components/native-action';
import { Card, EmptyBlock, ErrorBlock, KeyValueRow, LoadingBlock, SectionTitle, StudentScreen, TappableRow, Value } from '@/components/student-ui';
import { canLogSessionAbsence, useLogSessionAbsence, useReplacementSessions, type ReplacementSession } from '@/features/sessions/absence';
import { formatSessionDate, sessionDisplayTitle } from '@/features/sessions/session-display';
import { SessionSheetHeader } from '@/features/sessions/session-sheet-header';
import { useProfile, useSessionDetail } from '@/hooks/use-student-data';

function SessionConfirmationCard({ label, title, start, end, room }: {
  label: string;
  title: string;
  start: string;
  end: string | null;
  room: string | null;
}) {
  const clocks = useSchedulingTimezones();
  return (
    <>
      <SectionTitle>{label}</SectionTitle>
      <Card>
        <Value>{title}</Value>
        <KeyValueRow label="Date"><Value align="right">{formatSessionDate(start, clocks.timezone)}</Value></KeyValueRow>
        <KeyValueRow label="Time"><Value align="right">{calendarTimeRange({ start: start, end: end }, clocks.timezone)}</Value></KeyValueRow>
                {clocks.venueTimezone !== clocks.timezone ? <KeyValueRow label="Venue time"><Value align="right">{calendarVenueTime({ start: start, end: end }, clocks)?.replace(/^Venue /, "")}</Value></KeyValueRow> : null}
        {room ? <KeyValueRow label="Room"><Value align="right">{room}</Value></KeyValueRow> : null}
      </Card>
    </>
  );
}

export default function SessionAbsenceScreen() {
  const clocks = useSchedulingTimezones();
  const { sessionId } = useLocalSearchParams<{ sessionId: string }>();
  const router = useRouter();
  const session = useSessionDetail(sessionId);
  const profile = useProfile();
  const studentId = profile.data?.id ?? null;
  const detail = session.data;
  const eligible = Boolean(detail && canLogSessionAbsence(detail));
  const replacements = useReplacementSessions(sessionId, studentId, eligible);
  const mutation = useLogSessionAbsence();
  const [replacement, setReplacement] = useState<ReplacementSession | null>(null);
  const submitting = useRef(false);
  const title = mutation.isSuccess ? 'Absence logged' : replacement ? 'Confirm absence' : 'Log absence';
  const originalTitle = detail ? sessionDisplayTitle(detail) : 'Session';

  async function confirm() {
    if (submitting.current || !studentId || !detail?.session_student_id || !replacement || !canLogSessionAbsence(detail)) return;
    submitting.current = true;
    try {
      await mutation.mutateAsync({
        student_id: studentId,
        original_sessions_students_id: detail.session_student_id,
        action: 'reschedule',
        target_session_id: replacement.id,
      });
    } catch {
      // The mutation state supplies the error to the confirmation view.
    } finally {
      submitting.current = false;
    }
  }

  function showReplacements() {
    mutation.reset();
    setReplacement(null);
  }

  const queryError = session.error ?? profile.error ?? replacements.error;
  const loading = session.isPending || profile.isPending || (eligible && studentId !== null && replacements.isPending);

  return (
    <>
      <SessionSheetHeader title={title} closeLabel="Close absence" />
      <StudentScreen title={title} largeTitle={false}>
        {mutation.isSuccess ? (
          <>
            <EmptyBlock>Your absence was logged and the replacement session was added to your calendar.</EmptyBlock>
            <NativeAction label="Done" onPress={() => router.back()} block />
          </>
        ) : replacement && detail?.start_at ? (
          <>
            <SessionConfirmationCard label="Original session" title={originalTitle} start={detail.start_at} end={detail.end_at} room={detail.room} />
            <SessionConfirmationCard label="Replacement session" title={replacement.title ?? originalTitle} start={replacement.start} end={replacement.end} room={replacement.room} />
            {mutation.error ? <ErrorBlock message={mutation.error.message} /> : null}
            {!eligible && !mutation.isPending ? <ErrorBlock message="This session is no longer available to reschedule." /> : null}
            <NativeAction label={mutation.isPending ? 'Confirming…' : 'Confirm absence'} disabled={mutation.isPending || !eligible} onPress={() => void confirm()} block />
            <NativeAction label="Choose a different session" disabled={mutation.isPending} onPress={showReplacements} secondary block />
          </>
        ) : loading ? <LoadingBlock label="Loading replacement sessions…" /> : queryError ? <ErrorBlock message={queryError.message} /> :
          !eligible || !studentId ? <EmptyBlock>This session is no longer available to reschedule.</EmptyBlock> :
          replacements.data?.length ? (
            <Card divided>
              {replacements.data.map((row) => (
                <TappableRow
                  key={row.id}
                  title={formatSessionDate(row.start, clocks.timezone)}
                  detail={[calendarTimeRange({ start: row.start, end: row.end }, clocks.timezone), row.title ?? originalTitle, row.room].filter(Boolean).join(' · ')}
                  onPress={() => setReplacement(row)}
                />
              ))}
            </Card>
          ) : <EmptyBlock>There are no replacement sessions available.</EmptyBlock>}
      </StudentScreen>
    </>
  );
}
