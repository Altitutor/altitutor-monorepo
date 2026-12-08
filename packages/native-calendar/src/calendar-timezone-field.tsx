import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { parseCalendarTimezonePreference } from '@altitutor/shared/scheduling-timezone';

import type { CalendarTheme } from './calendar-theme';

export function CalendarTimezoneField({ current, venueTimezone, theme, saving, onSave }: {
  current: string | null;
  venueTimezone: string;
  theme: CalendarTheme;
  saving: boolean;
  onSave: (timezone: string | null) => void;
}) {
  const [draft, setDraft] = useState<string | undefined>();
  const typed = draft ?? current ?? '';
  const identifier = parseCalendarTimezonePreference({ calendarTimezone: typed.trim() });
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={{ color: theme.text, fontWeight: '600' }}>Calendar timezone</Text>
      <Text style={{ color: theme.textSecondary }}>Shared with your web account. The venue is {venueTimezone.replaceAll('_', ' ')}.</Text>
      <TextInput
        accessibilityLabel="Calendar timezone"
        autoCapitalize="none"
        autoCorrect={false}
        editable={!saving}
        placeholder="e.g. Australia/Brisbane"
        placeholderTextColor={theme.textSecondary}
        style={[styles.input, { color: theme.text, borderColor: theme.border }]}
        value={typed}
        onChangeText={setDraft}
      />
      {typed && identifier === undefined ? <Text style={{ color: theme.textSecondary }}>Enter a timezone identifier such as Australia/Brisbane.</Text> : null}
      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          disabled={saving || !identifier || identifier === current}
          onPress={() => { if (identifier) onSave(identifier); }}
          style={styles.button}>
          <Text style={{ color: identifier && identifier !== current ? theme.primary : theme.textSecondary }}>Save timezone</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={saving || (current === null && !typed)}
          onPress={() => { setDraft(undefined); onSave(null); }}
          style={styles.button}>
          <Text style={{ color: current || typed ? theme.primary : theme.textSecondary }}>Use venue timezone</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 8 },
  input: { minHeight: 44, borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, paddingHorizontal: 10 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 16 },
  button: { minHeight: 44, justifyContent: 'center' },
});
