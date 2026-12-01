import { Stack, useLocalSearchParams, useRouter } from 'expo-router';

import { withHaptic } from '@/lib/haptics';

export function TutorLogsBackButton() {
  const router = useRouter();
  const { source } = useLocalSearchParams<{ source?: string }>();
  if (source !== 'tutor-logs' || process.env.EXPO_OS !== 'ios') return null;

  function goBack() {
    if (router.canGoBack()) router.back();
    else router.replace('/settings/tutor-logs');
  }

  // UIKit suppresses its default Back button when the previous root screen is the Menu sheet.
  return (
    <Stack.Toolbar placement="left">
      <Stack.Toolbar.Button icon="chevron.left" accessibilityLabel="Back to Tutor logs" onPress={withHaptic(goBack)} />
    </Stack.Toolbar>
  );
}
