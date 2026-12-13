import { calendarVenueTime } from '@altitutor/native-calendar/model';
import { useSchedulingTimezones } from '@/hooks/use-scheduling-timezones';
import { useRouter } from 'expo-router';

import { Card, TappableRow } from '@/components/tutor-ui';

import type { TutorSession } from './api';
import { sessionDate, sessionIsCancelled, sessionTime, sessionTitle } from './session-model';

export function SessionRows({ sessions, log = false, fromTutorLogs = false }: {
  sessions: TutorSession[];
  log?: boolean;
  fromTutorLogs?: boolean;
}) {
  const clocks = useSchedulingTimezones();
  const router = useRouter();
  return (
    <Card divided>
      {sessions.map((session) => {
        if (!session.session_id) return null;
        const sessionId = session.session_id;
        const detail = [
          session.start_at ? sessionDate(session.start_at, clocks.timezone) : null,
          sessionTime(session.start_at, session.end_at, clocks.timezone),
          session.start_at ? calendarVenueTime({ start: session.start_at, end: session.end_at }, clocks) : null,
          sessionIsCancelled(session) ? 'Cancelled' : session.class_room,
        ].filter(Boolean).join(' · ');
        return (
          <TappableRow
            key={sessionId}
            title={sessionTitle(session)}
            detail={detail}
            accent={session.subject_color}
            onPress={() => router.push({
              pathname: log ? '/log-session/[sessionId]' : '/session/[sessionId]',
              params: fromTutorLogs ? { sessionId, source: 'tutor-logs' } : { sessionId },
            })}
          />
        );
      })}
    </Card>
  );
}
