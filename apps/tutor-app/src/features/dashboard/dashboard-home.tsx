import { useQuery } from '@tanstack/react-query';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { AppState, Text, View } from 'react-native';

import { Card, EmptyBlock, ErrorBlock, LoadingBlock, SectionTitle, TappableRow, TutorScreen } from '@/components/tutor-ui';
import { getDayUpdates, listCalendarSessions } from '@/features/classes/api';
import { operationsKey, useUnloggedSessions } from '@/features/classes/queries';
import { SessionRows } from '@/features/classes/session-list';
import { calendarDateKey, calendarDateRange } from '@altitutor/native-calendar/model';
import { useSchedulingTimezones } from '@/hooks/use-scheduling-timezones';
import { useTheme } from '@/hooks/use-theme';
import { withHaptic } from '@/lib/haptics';
import { useAuth } from '@/providers/auth-provider';

import { DashboardDatePicker } from './dashboard-date-picker';

export function DashboardHome() {
  const router = useRouter();
  const theme = useTheme();
  const { timezone } = useSchedulingTimezones();
  const [currentDate, setCurrentDate] = useState(() => new Date());
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const date = selectedDate ?? currentDate;
  const isToday = calendarDateKey(date, timezone) === calendarDateKey(currentDate, timezone);
  const range = calendarDateRange(date, 1, timezone);
  useFocusEffect(useCallback(() => {
    setCurrentDate(new Date());
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') setCurrentDate(new Date());
    });
    return () => subscription.remove();
  }, []));
  const { profile } = useAuth();
  const sessions = useQuery({
    queryKey: [...operationsKey, 'sessions', range],
    queryFn: () => listCalendarSessions(range),
  });
  const updates = useQuery({
    queryKey: [...operationsKey, 'updates', range],
    queryFn: () => getDayUpdates(range),
  });
  const unlogged = useUnloggedSessions();

  function refresh() {
    setCurrentDate(new Date());
    void sessions.refetch();
    void updates.refetch();
    if (unlogged.isEnabled) void unlogged.refetch();
  }

  return (
    <TutorScreen
      title="Home"
      largeTitle={false}
      refreshing={sessions.isRefetching || updates.isRefetching || unlogged.isRefetching}
      onRefresh={refresh}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Text accessibilityRole="header" style={{ flex: 1, color: theme.text, fontSize: 29, fontWeight: '700' }}>
          Hi, {profile?.first_name?.trim() || 'Tutor'}
        </Text>
        <DashboardDatePicker date={date} timezone={timezone} onChange={(value) => {
          setSelectedDate(calendarDateKey(value, timezone) === calendarDateKey(currentDate, timezone) ? null : value);
        }} />
      </View>
      <SectionTitle>{isToday ? 'Today’s sessions' : 'Sessions'}</SectionTitle>
      {sessions.isPending ? <LoadingBlock label="Loading sessions…" /> : null}
      {sessions.isError ? <ErrorBlock message={sessions.error.message} /> : null}
      {sessions.data?.length ? <SessionRows sessions={sessions.data} /> : null}
      {sessions.data?.length === 0 ? (
        <EmptyBlock>{isToday ? 'You have no sessions today.' : 'You have no sessions on this date.'}</EmptyBlock>
      ) : null}

      <SectionTitle>Updates</SectionTitle>
      {updates.isPending ? <LoadingBlock label="Checking for updates…" /> : null}
      {updates.isError ? <ErrorBlock message={updates.error.message} /> : null}
      {updates.data?.length ? (
        <Card divided>
          {updates.data.map((update) => (
            <TappableRow key={update.id} title={update.label} detail={update.detail} onPress={withHaptic(() => router.push({
              pathname: '/session/[sessionId]',
              params: { sessionId: update.sessionId },
            }))} />
          ))}
        </Card>
      ) : null}
      {updates.data?.length === 0 ? (
        <EmptyBlock>{isToday ? 'No changes for today.' : 'No changes for this date.'}</EmptyBlock>
      ) : null}

      <SectionTitle>Unlogged sessions</SectionTitle>
      {unlogged.isEnabled && unlogged.isPending ? <LoadingBlock label="Checking for unlogged sessions…" /> : null}
      {unlogged.isError ? <ErrorBlock message={unlogged.error.message} /> : null}
      {unlogged.data?.length ? <SessionRows sessions={unlogged.data} log /> : null}
      {unlogged.data?.length === 0 ? <EmptyBlock>You’re up to date.</EmptyBlock> : null}
    </TutorScreen>
  );
}
