import {
  defaultStudentReminderMinutes,
  pushCategoryLabels,
  studentPushCategories,
  studentReminderMinutes,
  type StudentReminderMinutes,
} from '@altitutor/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Platform, StyleSheet, Switch, Text, View } from 'react-native';

import { SettingsDropdown } from '@/components/settings-dropdown';
import { Card, ErrorBlock, Label, StudentScreen } from '@/components/student-ui';
import { useTheme } from '@/hooks/use-theme';
import {
  disablePushNotifications,
  enablePushNotifications,
  getPushPreferences,
  pushEnabledOnDevice,
  setPushPreference,
  setSessionReminderMinutes,
} from '@/lib/notifications';

const preferencesKey = ['student-push-preferences'] as const;
const deviceKey = ['student-push-device'] as const;
const reminderLabels: Record<StudentReminderMinutes, string> = {
  15: '15 minutes before',
  30: '30 minutes before',
  60: '1 hour before',
  120: '2 hours before',
  1440: '1 day before',
};

export default function NotificationSettingsScreen() {
  const theme = useTheme();
  const queryClient = useQueryClient();
  const device = useQuery({ queryKey: deviceKey, queryFn: pushEnabledOnDevice });
  const preferences = useQuery({ queryKey: preferencesKey, queryFn: getPushPreferences });
  const deviceMutation = useMutation({
    mutationFn: (enabled: boolean) => enabled ? enablePushNotifications() : disablePushNotifications(),
    onSuccess: (_, enabled) => { queryClient.setQueryData(deviceKey, enabled); },
  });
  const preferenceMutation = useMutation({
    mutationFn: (update: { category: Parameters<typeof setPushPreference>[0]; enabled: boolean } | { reminderMinutes: StudentReminderMinutes }) =>
      'category' in update ? setPushPreference(update.category, update.enabled) : setSessionReminderMinutes(update.reminderMinutes),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: preferencesKey }),
  });
  const disabled = preferences.isPending || preferences.isError || preferenceMutation.isPending;
  const lead = preferences.data?.reminderMinutes ?? defaultStudentReminderMinutes;
  const error = device.error ?? preferences.error ?? deviceMutation.error ?? preferenceMutation.error;

  return (
    <StudentScreen title="Notification settings">
      {error ? <ErrorBlock message={error.message} /> : null}
      <Card>
        <View style={styles.row}>
          <Text style={[styles.label, { color: theme.text }]}>Push notifications on this device</Text>
          <Switch
            accessibilityLabel="Push notifications on this device"
            value={Boolean(device.data)}
            onValueChange={(enabled) => deviceMutation.mutate(enabled)}
            disabled={device.isPending || deviceMutation.isPending || Platform.OS === 'web'}
            trackColor={{ true: theme.accent }}
          />
        </View>
        <Label>Notification preferences apply across your devices.</Label>
      </Card>
      <Card divided>
        {studentPushCategories.map((category) => (
          <View key={category} style={styles.row}>
            <Text style={[styles.label, { color: theme.text }]}>{pushCategoryLabels[category]}</Text>
            <Switch
              accessibilityLabel={pushCategoryLabels[category]}
              value={preferences.data?.categories[category] ?? true}
              onValueChange={(enabled) => preferenceMutation.mutate({ category, enabled })}
              disabled={disabled}
              trackColor={{ true: theme.accent }}
            />
          </View>
        ))}
        <View style={styles.row}>
          <Text style={[styles.label, { color: theme.text }]}>Remind me</Text>
          <SettingsDropdown label="Remind me" value={String(lead)} valueLabel={reminderLabels[lead]} disabled={disabled}
            options={studentReminderMinutes.map((minutes) => ({ id: String(minutes), title: reminderLabels[minutes] }))}
            onSelect={(value) => {
              const reminderMinutes = studentReminderMinutes.find((minutes) => String(minutes) === value);
              if (reminderMinutes !== undefined && reminderMinutes !== lead) preferenceMutation.mutate({ reminderMinutes });
            }} />
        </View>
      </Card>
    </StudentScreen>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 48, flexDirection: 'row', gap: 12, justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 14 },
  label: { flex: 1, fontSize: 16, fontWeight: '500' },
});
