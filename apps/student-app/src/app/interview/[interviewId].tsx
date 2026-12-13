import { calendarTimeRange, calendarVenueTime } from '@altitutor/native-calendar/model';
import { useSchedulingTimezones } from '@/hooks/use-scheduling-timezones';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Linking } from 'react-native';

import { NativeAction } from '@/components/native-action';
import { Card, EmptyBlock, ErrorBlock, KeyValueRow, Label, LoadingBlock, StudentScreen, Value } from '@/components/student-ui';
import { interviewTime, useCalendarInterview } from '@/features/sessions/interview-calendar';
import { formatSessionDate } from '@/features/sessions/session-display';
import { SessionSheetHeader } from '@/features/sessions/session-sheet-header';
import { studentWebUrl } from '@/lib/student-web';

export default function InterviewScreen() {
  const clocks = useSchedulingTimezones();
  const { interviewId } = useLocalSearchParams<{ interviewId: string }>();
  const query = useCalendarInterview(interviewId);
  const [openError, setOpenError] = useState(false);
  const round = query.data;
  const title = round?.name || 'Interview';
  const time = round ? interviewTime(round) : null;
  const isCompleted = round?.phase === 'completed';
  const action = isCompleted
    ? (round?.hasReleasedResults ? 'View results' : null)
    : 'Open interview';

  async function openInterview() {
    setOpenError(false);
    try {
      const path = `/interviews/rounds/${encodeURIComponent(interviewId)}${isCompleted ? '/results' : ''}`;
      await Linking.openURL(studentWebUrl(path));
    } catch {
      setOpenError(true);
    }
  }

  return (
    <>
      <SessionSheetHeader title={title} closeLabel="Close interview" />
      <StudentScreen title={title} largeTitle={false}>
        {query.isPending ? <LoadingBlock label="Loading interview…" /> : null}
        {query.isError ? <ErrorBlock message={query.error.message} /> : null}
        {query.isSuccess && !round ? <EmptyBlock>Interview not found or access has ended.</EmptyBlock> : null}
        {round ? (
          <>
            <Card>
              <KeyValueRow label="Date"><Value align="right">{time ? formatSessionDate(time.start, clocks.timezone) : 'To be confirmed'}</Value></KeyValueRow>
              {time ? (<>
                <KeyValueRow label="Time"><Value align="right">{calendarTimeRange({ start: time.start, end: time.end }, clocks.timezone)}</Value></KeyValueRow>
                {clocks.venueTimezone !== clocks.timezone ? <KeyValueRow label="Venue time"><Value align="right">{calendarVenueTime({ start: time.start, end: time.end }, clocks)?.replace(/^Venue /, "")}</Value></KeyValueRow> : null}
              </>) : null}
              <KeyValueRow label="Delivery"><Value align="right">{round.delivery === 'online' ? 'Online' : 'In person'}</Value></KeyValueRow>
              <KeyValueRow label="Stations"><Value align="right">{round.stationCount}</Value></KeyValueRow>
            </Card>
            {!isCompleted && round.delivery === 'in_person' ? (
              <Label>Your tutor will select you when you arrive at their station.</Label>
            ) : null}
            {action ? <NativeAction label={action} onPress={() => void openInterview()} block /> : <Label>Awaiting results</Label>}
            {openError ? <ErrorBlock message="Could not open the interview in your browser. Please try again." /> : null}
          </>
        ) : null}
      </StudentScreen>
    </>
  );
}
