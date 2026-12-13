import { Stack } from 'expo-router';

import { useNativeStackOptions } from '@/hooks/use-native-stack-options';

export function TabStack({ title }: { title: string }) {
  const options = useNativeStackOptions();
  return (
    <Stack screenOptions={{ ...options, headerLargeTitleEnabled: false }}>
      <Stack.Screen name="index" options={{ title }} />
    </Stack>
  );
}
