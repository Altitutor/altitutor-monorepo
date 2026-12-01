import {
  CalendarFilterList, INTERVIEWS_CALENDAR_ID, MEETINGS_CALENDAR_ID, sessionCalendarId, useCalendarFilters,
  type CalendarFilterGroup,
} from '@altitutor/native-calendar';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Pressable, ScrollView, Text } from 'react-native';

import { ErrorBlock } from '@/components/student-ui';
import { interviewCalendarColor } from '@/features/sessions/interview-calendar';
import { sessionDisplayTitle } from '@/features/sessions/session-display';
import { useStudentClasses } from '@/hooks/use-student-data';
import { useTheme } from '@/hooks/use-theme';
import { withHaptic } from '@/lib/haptics';

export default function CalendarFiltersScreen() {
  const { interviews } = useLocalSearchParams<{ interviews?: string }>();
  const router = useRouter();
  const classes = useStudentClasses();
  const { hidden, toggle } = useCalendarFilters();
  const theme = useTheme();
  const groups = new Map<string, CalendarFilterGroup>();
  const included = new Set<string>();
  for (const entry of classes.data ?? []) {
    const { class_id, subject_id, subject_name, subject_color } = entry;
    if (!class_id || included.has(class_id) || sessionCalendarId(entry) !== class_id) continue;
    included.add(class_id);
    const key = subject_id ?? 'other';
    const group = groups.get(key) ?? { id: key, title: subject_name?.trim() || 'Other', rows: [] };
    group.rows.push({
      id: class_id,
      label: sessionDisplayTitle(entry),
      detail: entry.schedule_summary_short || entry.cohort_label,
      color: subject_color || theme.primary,
    });
    groups.set(key, group);
  }

  const other = groups.get('other') ?? { id: 'other', title: 'Other', rows: [] };
  other.rows.push({ id: MEETINGS_CALENDAR_ID, label: 'Meetings', color: theme.success });
  if (interviews === 'true') other.rows.push({ id: INTERVIEWS_CALENDAR_ID, label: 'Interviews', color: interviewCalendarColor });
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
      {classes.isError ? <ErrorBlock message={classes.error.message} /> : null}
      <CalendarFilterList theme={theme} groups={[...groups.values()]} hidden={hidden} toggle={toggle} />
    </ScrollView>
  );
}
