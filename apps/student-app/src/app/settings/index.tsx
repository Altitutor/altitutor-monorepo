import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, Linking, Platform } from 'react-native';

import { NativeAction } from '@/components/native-action';
import { Card, StudentScreen, TappableRow } from '@/components/student-ui';
import { useTheme } from '@/hooks/use-theme';
import { supabase } from '@/lib/supabase';
import { studentWebUrl } from '@/lib/student-web';
import { haptic, withHaptic } from '@/lib/haptics';
import { useAuth } from '@/providers/auth-provider';

export default function SettingsScreen() {
  const router = useRouter();
  const theme = useTheme();
  const { signOut } = useAuth();

  const [addingCalendar, setAddingCalendar] = useState(false);

  async function addScheduleToCalendar() {
    if (addingCalendar) return;
    setAddingCalendar(true);
    try {
      const { data, error } = await supabase.auth.getSession();
      if (error || !data.session) throw new Error('Please sign in to add your schedule.');
      const response = await fetch(studentWebUrl('/api/calendar'), {
        method: 'POST',
        headers: { Authorization: `Bearer ${data.session.access_token}` },
      });
      const result = await response.json() as { subscriptionUrl?: string };
      if (!response.ok || !result.subscriptionUrl) throw new Error('Could not create a calendar subscription.');
      const calendarUrl = new URL(result.subscriptionUrl);
      const webcalUrl = result.subscriptionUrl.replace(/^https?:\/\//u, 'webcal://');
      try {
        await Linking.openURL(webcalUrl);
      } catch (error) {
        if (Platform.OS !== 'android') throw error;
        const googleCalendar = new URL('https://calendar.google.com/calendar/r');
        googleCalendar.searchParams.set('cid', calendarUrl.toString());
        Alert.alert('Subscribe to your calendar', 'Your default calendar app did not open the subscription. Open Google Calendar instead?', [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Open Google Calendar',
            onPress: () => {
              void Linking.openURL(googleCalendar.toString()).catch(() => {
                Alert.alert('Unable to open Google Calendar', 'Please try again.');
              });
            },
          },
        ]);
      }
    } catch {
      Alert.alert('Unable to add schedule', 'Check that a calendar app is available and try again.');
    } finally {
      setAddingCalendar(false);
    }
  }

  function confirmSignOut() {
    Alert.alert('Sign out?', 'Your classes and resources stay with your account.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out',
        style: 'destructive',
        onPress: () => {
          haptic('warning');
          void signOut().catch((error: unknown) => {
            Alert.alert('Unable to sign out', error instanceof Error ? error.message : 'Please try again.');
          });
        },
      },
    ]);
  }

  return (
    <StudentScreen title="Menu">
      <Card divided>
        <TappableRow title="App settings" onPress={withHaptic(() => router.push('/settings/app-settings'))} />
        <TappableRow title="My profile" onPress={withHaptic(() => router.push('/settings/profile'))} />
        <TappableRow title="Notification settings" onPress={withHaptic(() => router.push('/settings/notification-settings'))} />
        <TappableRow title={addingCalendar ? 'Adding schedule…' : 'Add schedule to calendar'} onPress={addingCalendar ? undefined : withHaptic(() => { void addScheduleToCalendar(); })} />
      </Card>
      <NativeAction label="Sign out" secondary block color={theme.danger} labelColor={theme.danger} onPress={confirmSignOut} />
    </StudentScreen>
  );
}
