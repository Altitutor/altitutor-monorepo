import { useRouter } from 'expo-router';
import { openBrowserAsync } from 'expo-web-browser';
import { useState } from 'react';
import { Alert, Linking, Share } from 'react-native';

import { NativeAction } from '@/components/native-action';
import { Card, ErrorBlock, TappableRow, TutorScreen } from '@/components/tutor-ui';
import { getCalendarSubscription } from '@/features/classes/api';
import { useTheme } from '@/hooks/use-theme';
import { haptic, withHaptic } from '@/lib/haptics';
import { useAuth } from '@/providers/auth-provider';

export default function SettingsScreen() {
  const router = useRouter();
  const theme = useTheme();
  const { signOut } = useAuth();

  const [addingCalendar, setAddingCalendar] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function addScheduleToCalendar() {
    if (addingCalendar) return;
    setAddingCalendar(true);
    setError(null);
    try {
      const { subscriptionUrl } = await getCalendarSubscription();
      const calendarUrl = new URL(subscriptionUrl);
      const webcalUrl = subscriptionUrl.replace(/^https?:\/\//u, 'webcal://');
      try {
        await Linking.openURL(webcalUrl);
      } catch (failure) {
        if (process.env.EXPO_OS === 'ios') {
          await Share.share({ url: subscriptionUrl });
          return;
        }
        if (process.env.EXPO_OS !== 'android') throw failure;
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
      setError('Unable to add the schedule. Check that a calendar app is available and try again.');
    } finally {
      setAddingCalendar(false);
    }
  }

  function runSignOut() {
    setError(null);
    haptic('warning');
    void signOut().catch((failure: unknown) => {
      setError(failure instanceof Error ? failure.message : 'Unable to sign out. Please try again.');
    });
  }

  function confirmSignOut() {
    if (process.env.EXPO_OS === 'web') {
      runSignOut();
      return;
    }
    Alert.alert('Sign out?', 'You can sign back in to access your tutor account.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out',
        style: 'destructive',
        onPress: runSignOut,
      },
    ]);
  }

  return (
    <TutorScreen title="Menu">
      <Card divided>
        <TappableRow title="App settings" onPress={withHaptic(() => router.push('/settings/app-settings'))} />
        <TappableRow title="My profile" onPress={withHaptic(() => router.push('/settings/profile'))} />
        <TappableRow title="Notification settings" onPress={withHaptic(() => router.push('/settings/notification-settings'))} />
        <TappableRow title="Tutor logs" onPress={withHaptic(() => router.push('/settings/tutor-logs'))} />
        <TappableRow title="Privacy policy" onPress={withHaptic(() => {
          void openBrowserAsync('https://altitutor.com/privacy-policy/').catch(() => {
            Alert.alert('Could not open privacy policy', 'Visit https://altitutor.com/privacy-policy/ in your browser.');
          });
        })} />
        <TappableRow title={addingCalendar ? 'Adding schedule…' : 'Add schedule to calendar'} onPress={addingCalendar ? undefined : withHaptic(() => { void addScheduleToCalendar(); })} />
      </Card>
      {error ? <ErrorBlock message={error} /> : null}
      <NativeAction label="Sign out" secondary block color={theme.danger} labelColor={theme.danger} onPress={confirmSignOut} />
    </TutorScreen>
  );
}
