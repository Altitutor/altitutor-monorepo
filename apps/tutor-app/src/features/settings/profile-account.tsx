import { CalendarTimezoneField } from '@altitutor/native-calendar';
import { useState } from 'react';
import { Text, TextInput, type TextStyle } from 'react-native';

import { NativeAction } from '@/components/native-action';
import { Card, ErrorBlock, Label, SectionTitle } from '@/components/tutor-ui';
import { useSchedulingTimezones, useUpdateSchedulingTimezone } from '@/hooks/use-scheduling-timezones';
import { useTheme } from '@/hooks/use-theme';
import { supabase } from '@/lib/supabase';

export function ProfileAccount({ inputStyle }: { inputStyle: TextStyle }) {
  const theme = useTheme();
  const { query: calendar, venueTimezone } = useSchedulingTimezones();
  const saveTimezone = useUpdateSchedulingTimezone();
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function updatePassword() {
    setError(null);
    setSaved(false);
    if (password.length < 8 || !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[0-9]/.test(password)) {
      setError('Use at least 8 characters, including uppercase and lowercase letters and a number.');
      return;
    }
    if (password !== confirmation) {
      setError('Passwords do not match.');
      return;
    }

    setSaving(true);
    try {
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) throw updateError;
      setPassword('');
      setConfirmation('');
      setSaved(true);
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : 'Unable to update your password.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Card>
        {calendar.data ? <CalendarTimezoneField current={calendar.data.calendarTimezone} venueTimezone={venueTimezone} theme={theme} saving={saveTimezone.isPending} onSave={(timezone) => saveTimezone.mutate(timezone)} /> : null}
        {calendar.isPending ? <Label>Loading calendar timezone…</Label> : null}
        {calendar.error || saveTimezone.error ? <ErrorBlock message={(saveTimezone.error ?? calendar.error)?.message ?? 'Unable to load the calendar timezone.'} /> : null}
      </Card>
      <SectionTitle>Change password</SectionTitle>
      <Card>
        <Label>New password</Label>
        <TextInput accessibilityLabel="New password" autoComplete="new-password" secureTextEntry
          autoCapitalize="none" editable={!saving} value={password} onChangeText={setPassword} style={inputStyle} />
        <Label>Confirm new password</Label>
        <TextInput accessibilityLabel="Confirm new password" autoComplete="new-password" secureTextEntry
          autoCapitalize="none" editable={!saving} value={confirmation} onChangeText={setConfirmation} style={inputStyle} />
      </Card>
      {error ? <ErrorBlock message={error} /> : null}
      {saved && !password ? (
        <Text accessibilityLiveRegion="polite" style={{ color: theme.success }}>Password updated.</Text>
      ) : null}
      <NativeAction label={saving ? 'Updating password…' : 'Update password'} block color={theme.primary}
        disabled={!password || !confirmation || saving} onPress={() => { void updatePassword(); }} />
    </>
  );
}
