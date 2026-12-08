import { calendarVenueTime } from '@altitutor/native-calendar/model';
import { useSchedulingTimezones } from '@/hooks/use-scheduling-timezones';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Linking } from 'react-native';

import { NativeAction } from '@/components/native-action';
import { Card, EmptyBlock, ErrorBlock, KeyValueRow, LoadingBlock, TutorScreen, Value } from '@/components/tutor-ui';
import { tutorWebUrl } from '@/lib/tutor-web';

import { sessionDate, sessionTime } from './session-model';
import { asInterviewCalendarItem, useTutorInterviewRounds } from './tutor-interview-calendar';

export default function TutorInterviewScreen() {
  const clocks = useSchedulingTimezones();
  const { interviewId } = useLocalSearchParams<{ interviewId: string }>();
  const rounds = useTutorInterviewRounds();
  const [openError, setOpenError] = useState(false);
  const round = rounds.data?.find(({ id }) => id === interviewId);
  const appointment = round ? asInterviewCalendarItem(round) : null;

  async function openInterview() {
    setOpenError(false);
    try {
      await Linking.openURL(tutorWebUrl(`/interviews/rounds/${encodeURIComponent(interviewId)}`));
    } catch {
      setOpenError(true);
    }
  }

  return (
    <TutorScreen title={round?.name || 'Interview'} largeTitle={false}
      refreshing={rounds.isRefetching} onRefresh={() => void rounds.refetch()}>
      {rounds.isLoading ? <LoadingBlock label="Loading interview…" /> : null}
      {rounds.error ? <ErrorBlock message={rounds.error.message} /> : null}
      {rounds.isSuccess && !round ? <EmptyBlock>This interview is unavailable.</EmptyBlock> : null}
      {round ? (
        <>
          <Card divided>
            <KeyValueRow label="Date"><Value align="right">{appointment ? sessionDate(appointment.start, clocks.timezone) : 'To be confirmed'}</Value></KeyValueRow>
            {appointment ? (
              <><KeyValueRow label="Time"><Value align="right">{sessionTime(appointment.start, appointment.end, clocks.timezone)}</Value></KeyValueRow>
              {clocks.venueTimezone !== clocks.timezone ? <KeyValueRow label="Venue time"><Value align="right">{calendarVenueTime(appointment, clocks)?.replace(/^Venue /, "")}</Value></KeyValueRow> : null}</>
            ) : null}
            <KeyValueRow label="Delivery"><Value align="right">{round.delivery === 'online' ? 'Online' : 'In person'}</Value></KeyValueRow>
            <KeyValueRow label="Stations"><Value align="right">{round.stationCount}</Value></KeyValueRow>
            <KeyValueRow label="Status"><Value align="right">{round.phase === 'completed' ? 'Completed' : round.startedAt ? 'In progress' : 'Scheduled'}</Value></KeyValueRow>
          </Card>
          <NativeAction label="Open interview in Tutor web" onPress={() => { void openInterview(); }} block />
          {openError ? <ErrorBlock message="Could not open the interview in your browser." /> : null}
        </>
      ) : null}
    </TutorScreen>
  );
}
