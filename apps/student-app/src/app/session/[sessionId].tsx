import { calendarTimeRange, calendarVenueTime } from '@altitutor/native-calendar/model';
import { useSchedulingTimezones } from '@/hooks/use-scheduling-timezones';
import { useLocalSearchParams, useRouter } from 'expo-router';

import { NativeAction } from '@/components/native-action';
import { Card, EmptyBlock, ErrorBlock, KeyValueRow, LoadingBlock, StudentScreen, Value } from '@/components/student-ui';
import { canLogSessionAbsence } from '@/features/sessions/absence';
import { formatSessionDate, sessionDisplayTitle, sessionTypeLabel } from '@/features/sessions/session-display';
import { SessionLogFiles } from '@/features/sessions/session-log-files';
import { readSessionPeople, SessionPeopleRow } from '@/features/sessions/session-people';
import { SessionSheetHeader } from '@/features/sessions/session-sheet-header';
import { useProfile, useSessionAttendance, useSessionDetail } from '@/hooks/use-student-data';

function attendanceLabel(plannedAbsence: boolean | null, markedAbsent: boolean | null | undefined) {
  if (markedAbsent === true) return 'Absent';
  if (markedAbsent === false) return 'Attended';
  if (plannedAbsence) return 'Not attending';
  return 'Planning to attend';
}

export default function SessionModalScreen() {
  const clocks = useSchedulingTimezones();
  const router = useRouter();
  const { sessionId, cancelledAt } = useLocalSearchParams<{ sessionId: string; cancelledAt?: string }>();
  const session = useSessionDetail(sessionId);
  const attendance = useSessionAttendance(sessionId);
  const profile = useProfile();
  const detail = session.data;
  const cancellationDate = cancelledAt && Number.isFinite(Date.parse(cancelledAt)) ? cancelledAt : undefined;
  const subject = detail ? sessionDisplayTitle(detail) : cancellationDate ? 'Session cancelled' : 'Session';

  return (
    <>
      <SessionSheetHeader title={subject} closeLabel="Close session" />
      <StudentScreen title={subject} largeTitle={false}>
        {session.isPending ? <LoadingBlock label="Loading session..." /> : null}
        {session.isError ? <ErrorBlock message={session.error.message} /> : null}
        {session.isSuccess && !detail ? <EmptyBlock>{cancellationDate ? `This session was cancelled. It was scheduled for ${formatSessionDate(cancellationDate, clocks.timezone)} at ${calendarTimeRange({ start: cancellationDate, end: null }, clocks.timezone)}.` : 'Session not found.'}</EmptyBlock> : null}
        {detail ? (
          <>
            <Card>
              <KeyValueRow label="Date"><Value align="right">{detail.start_at ? formatSessionDate(detail.start_at, clocks.timezone) : 'To be confirmed'}</Value></KeyValueRow>
              {detail.start_at ? (<>
                <KeyValueRow label="Time"><Value align="right">{calendarTimeRange({ start: detail.start_at, end: detail.end_at }, clocks.timezone)}</Value></KeyValueRow>
                {clocks.venueTimezone !== clocks.timezone ? <KeyValueRow label="Venue time"><Value align="right">{calendarVenueTime({ start: detail.start_at, end: detail.end_at }, clocks)?.replace(/^Venue /, "")}</Value></KeyValueRow> : null}
              </>) : null}
              <KeyValueRow label="Room"><Value align="right">{detail.room ?? 'To be confirmed'}</Value></KeyValueRow>
              <KeyValueRow label="Type"><Value align="right">{sessionTypeLabel(detail.session_type)}</Value></KeyValueRow>
              <KeyValueRow label="Attendance"><Value align="right">{attendanceLabel(detail.planned_absence, attendance.data)}</Value></KeyValueRow>
              {canLogSessionAbsence(detail, attendance.data) ? (
                <NativeAction
                  label="Log absence"
                  onPress={() => router.push({ pathname: '/session-absence/[sessionId]', params: { sessionId } })}
                  block
                  secondary
                />
              ) : null}
            </Card>
            <Card>
              <SessionPeopleRow label="Tutors" people={readSessionPeople(detail.staff)} currentStudentId={null} />
              <SessionPeopleRow label="Students" people={readSessionPeople(detail.students)} currentStudentId={profile.data?.id ?? null} />
            </Card>
            <SessionLogFiles sessionID={sessionId} />
          </>
        ) : null}
      </StudentScreen>
    </>
  );
}
