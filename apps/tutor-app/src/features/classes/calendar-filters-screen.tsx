import {
  CalendarFilterList, INTERVIEWS_CALENDAR_ID, MEETINGS_CALENDAR_ID, sessionCalendarId, useCalendarFilters, type CalendarFilterGroup,
} from '@altitutor/native-calendar';
import { INTERVIEWS_CALENDAR_COLOR } from '@altitutor/native-calendar/model';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Pressable, ScrollView, Text } from 'react-native';

import { Card, ErrorBlock, LoadingBlock, TappableRow } from '@/components/tutor-ui';
import { useTheme } from '@/hooks/use-theme';
import { withHaptic } from '@/lib/haptics';

import { useTutorCalendarSessions, useTutorClasses } from './queries';
import { sessionTitle } from './session-model';
import { useTutorInterviewRounds } from './tutor-interview-calendar';

export function CalendarFiltersScreen() {
  const { from, to } = useLocalSearchParams<{ from?: string; to?: string }>();
  const router = useRouter();
  const theme = useTheme();
  const { hidden, toggle } = useCalendarFilters();
  const classes = useTutorClasses();
  const sessions = useTutorCalendarSessions(from && to ? { from, to } : null);
  const interviews = useTutorInterviewRounds();
  const groups = new Map<string, CalendarFilterGroup>();
  const included = new Set<string>();

  function addClass(
    id: string | null,
    entry: Parameters<typeof sessionTitle>[0] & { subject_id: string | null; subject_color: string | null },
    detail?: string | null,
  ) {
    if (!id || included.has(id) || sessionCalendarId({ class_id: id, session_type: entry.session_type }) !== id) return;
    included.add(id);
    const key = entry.subject_id ?? 'other';
    const group = groups.get(key) ?? { id: key, title: entry.subject_name?.trim() || 'Other', rows: [] };
    group.rows.push({ id, label: sessionTitle(entry), color: entry.subject_color || theme.primary, detail });
    groups.set(key, group);
  }

  for (const entry of classes.data ?? []) {
    addClass(entry.id, entry, entry.schedule_summary_short || entry.cohort_label);
  }
  for (const entry of sessions.data ?? []) {
    addClass(entry.class_id, entry);
  }

  const other = groups.get('other') ?? { id: 'other', title: 'Other', rows: [] };
  other.rows.push({ id: MEETINGS_CALENDAR_ID, label: 'Meetings', color: theme.success });
  if (interviews.data?.some(({ scheduledAt }) => scheduledAt)) {
    other.rows.push({ id: INTERVIEWS_CALENDAR_ID, label: 'Interviews', color: INTERVIEWS_CALENDAR_COLOR });
  }
  groups.delete('other');
  groups.set('other', other);

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{ gap: 24, padding: 18, paddingBottom: 36 }}>
      <Stack.Screen options={{
        headerRight: () => (
          <Pressable accessibilityRole="button" onPress={withHaptic(() => router.back())} hitSlop={10}>
            <Text style={{ color: theme.primary, fontWeight: '700' }}>Done</Text>
          </Pressable>
        ),
      }} />
      {classes.isPending ? <LoadingBlock label="Loading your classes…" /> : null}
      {classes.isError ? <ErrorBlock message={classes.error.message} /> : null}
      <CalendarFilterList theme={theme} groups={[...groups.values()]} hidden={hidden} toggle={toggle} />
      <Card>
        <TappableRow title="My classes" onPress={withHaptic(() => router.replace('/classes/my-classes'))} />
      </Card>
    </ScrollView>
  );
}
