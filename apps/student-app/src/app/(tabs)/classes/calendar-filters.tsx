import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { ErrorBlock } from '@/components/student-ui';
import { INTERVIEWS_CALENDAR_ID, MEETINGS_CALENDAR_ID, sessionCalendarId, useCalendarFilters } from '@/features/classes/calendar-filters';
import { interviewCalendarColor } from '@/features/sessions/interview-calendar';
import { sessionDisplayTitle } from '@/features/sessions/session-display';
import { useStudentClasses } from '@/hooks/use-student-data';
import { useTheme } from '@/hooks/use-theme';
import { withHaptic } from '@/lib/haptics';

type FilterRow = { id: string; label: string; color: string; detail?: string | null };

export default function CalendarFiltersScreen() {
  const { interviews } = useLocalSearchParams<{ interviews?: string }>();
  const router = useRouter();
  const classes = useStudentClasses();
  const { hidden, toggle } = useCalendarFilters();
  const theme = useTheme();
  const groups = new Map<string, { title: string; rows: FilterRow[] }>();
  const included = new Set<string>();
  for (const entry of classes.data ?? []) {
    const { class_id, subject_id, subject_name, subject_color } = entry;
    if (!class_id || included.has(class_id) || sessionCalendarId(entry) !== class_id) continue;
    included.add(class_id);
    const key = subject_id ?? 'other';
    const group = groups.get(key) ?? { title: subject_name?.trim() || 'Other', rows: [] };
    group.rows.push({
      id: class_id,
      label: sessionDisplayTitle(entry),
      detail: entry.schedule_summary_short || entry.cohort_label,
      color: subject_color || theme.primary,
    });
    groups.set(key, group);
  }

  const other = groups.get('other') ?? { title: 'Other', rows: [] };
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
      {[...groups].map(([key, group]) => (
        <View key={key} style={{ gap: 6 }}>
          <Text accessibilityRole="header" style={{ color: theme.textSecondary, fontWeight: '600', paddingHorizontal: 10 }}>
            {group.title}
          </Text>
          <View style={{ borderRadius: 16, overflow: 'hidden', backgroundColor: theme.backgroundElement }}>
            {group.rows.map((row, index) => {
              const checked = !hidden.has(row.id);
              return (
                <Pressable
                  key={row.id}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked }}
                  accessibilityLabel={row.detail ? `${row.label}, ${row.detail}` : row.label}
                  onPress={withHaptic(() => toggle(row.id))}
                  style={[
                    styles.row,
                    { borderColor: theme.border, borderTopWidth: index ? StyleSheet.hairlineWidth : 0 },
                  ]}>
                  <View style={[styles.checkbox, {
                    borderColor: row.color,
                    backgroundColor: checked ? row.color : 'transparent',
                  }]}>
                    {checked ? <Text style={[styles.checkmark, { color: theme.backgroundElement }]}>✓</Text> : null}
                  </View>
                  <View style={{ flex: 1, gap: 3 }}>
                    <Text style={{ color: theme.text, fontSize: 16, fontWeight: '500' }}>{row.label}</Text>
                    {row.detail ? <Text style={{ color: theme.textSecondary, fontSize: 13 }}>{row.detail}</Text> : null}
                  </View>
                </Pressable>
              );
            })}
          </View>
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 50, paddingVertical: 8, paddingHorizontal: 12 },
  checkbox: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  checkmark: { fontSize: 13, fontWeight: '800', lineHeight: 16 },
});
