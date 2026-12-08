import { DateTimePicker } from '@expo/ui/community/datetime-picker';
import { useState } from 'react';
import { Pressable, Text, useWindowDimensions } from 'react-native';

import { calendarDateKey, parseCalendarDate } from '@altitutor/native-calendar/model';
import { useTheme } from '@/hooks/use-theme';
import { haptic } from '@/lib/haptics';

export function DashboardDatePicker({ date, timezone, onChange }: { date: Date; timezone: string; onChange: (date: Date) => void }) {
  const theme = useTheme();
  const dateLabel = new Intl.DateTimeFormat('en-AU', { timeZone: timezone, day: 'numeric', month: 'short' });
  const { fontScale } = useWindowDimensions();
  const [androidOpen, setAndroidOpen] = useState(false);
  const [year, month, day] = calendarDateKey(date, timezone).split('-').map(Number);

  function selectDate(value: Date) {
    setAndroidOpen(false);
    haptic();
    // Android's Material date dialog returns midnight UTC for the selected calendar day.
    const selected = process.env.EXPO_OS === 'android'
      ? Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate(), 2)
      : Date.UTC(value.getFullYear(), value.getMonth(), value.getDate(), 2);
    const dayKey = new Date(selected).toISOString().slice(0, 10);
    const chosen = parseCalendarDate(dayKey, timezone);
    if (chosen) onChange(chosen);
  }

  const picker = (
    <DateTimePicker mode="date" display={process.env.EXPO_OS === 'ios' ? 'compact' : 'default'}
      value={new Date(year, month - 1, day, 12)} accentColor={theme.primary} locale="en_AU"
      onValueChange={(_event, value) => selectDate(value)} onDismiss={() => setAndroidOpen(false)}
      style={process.env.EXPO_OS === 'ios' ? { width: 148 * Math.min(1.3, fontScale), minHeight: 44 } : undefined}
      testID="dashboard-date-picker" />
  );
  if (process.env.EXPO_OS !== 'android') return picker;

  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel={`Choose dashboard date, ${dateLabel.format(date)}`}
        onPress={() => { haptic(); setAndroidOpen(true); }}
        style={{ minHeight: 44, borderRadius: 12, justifyContent: 'center', paddingHorizontal: 12, backgroundColor: theme.backgroundElement }}>
        <Text style={{ color: theme.primary, fontWeight: '600' }}>{dateLabel.format(date)}</Text>
      </Pressable>
      {androidOpen ? picker : null}
    </>
  );
}
