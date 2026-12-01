import { useLocalSearchParams, useRouter } from 'expo-router';

import { NativeAction } from '@/components/native-action';
import { Card, EmptyBlock, ErrorBlock, KeyValueRow, LoadingBlock, StudentScreen, Value } from '@/components/student-ui';
import { canLogSessionAbsence } from '@/features/sessions/absence';
import { formatAdelaideSessionDate, formatAdelaideSessionTime, sessionDisplayTitle, sessionTypeLabel } from '@/features/sessions/session-display';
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
        {session.isSuccess && !detail ? <EmptyBlock>{cancellationDate ? `This session was cancelled. It was scheduled for ${formatAdelaideSessionDate(cancellationDate)} at ${formatAdelaideSessionTime(cancellationDate, null)}.` : 'Session not found.'}</EmptyBlock> : null}
        {detail ? (
          <>
            <Card>
              <KeyValueRow label="Date"><Value align="right">{detail.start_at ? formatAdelaideSessionDate(detail.start_at) : 'To be confirmed'}</Value></KeyValueRow>
              {detail.start_at ? (
                <KeyValueRow label="Time"><Value align="right">{formatAdelaideSessionTime(detail.start_at, detail.end_at)}</Value></KeyValueRow>
              ) : null}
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
