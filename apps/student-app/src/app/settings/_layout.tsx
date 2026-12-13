import { Stack } from 'expo-router';

import { useNativeStackOptions } from '@/hooks/use-native-stack-options';

export default function SettingsLayout() {
  const options = useNativeStackOptions({ largeTitle: false });
  return (
    <Stack screenOptions={{ ...options, headerLargeTitleEnabled: false }}>
      <Stack.Screen name="index" options={{ title: 'Menu' }} />
      <Stack.Screen name="app-settings" options={{ title: 'App settings' }} />
      <Stack.Screen name="notification-settings" options={{ title: 'Notification settings' }} />
      <Stack.Screen name="profile" options={{ title: 'My profile' }} />
    </Stack>
  );
}
