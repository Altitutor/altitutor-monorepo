import { Stack, useRouter } from 'expo-router';
import { Pressable, Text } from 'react-native';

import { useTheme } from '@/hooks/use-theme';

export function SessionSheetHeader({ title, closeLabel }: { title: string; closeLabel: string }) {
  const router = useRouter();
  const theme = useTheme();

  return (
    <>
      <Stack.Screen
        options={{
          title,
          headerShown: true,
          headerLargeTitleEnabled: false,
          headerTintColor: theme.primary,
          ...(process.env.EXPO_OS !== 'ios' ? {
            headerRight: () => (
              <Pressable accessibilityLabel={closeLabel} accessibilityRole="button" onPress={() => router.back()} style={{ padding: 8 }}>
                <Text style={{ color: theme.primary, fontSize: 16, fontWeight: '600' }}>Close</Text>
              </Pressable>
            ),
          } : {}),
        }}
      />
      {process.env.EXPO_OS === 'ios' ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button accessibilityLabel={closeLabel} icon="xmark" onPress={() => router.back()} />
        </Stack.Toolbar>
      ) : null}
    </>
  );
}
