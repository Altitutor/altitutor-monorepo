import { AppState } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { requireOptionalNativeModule } from 'expo';
import { channel } from 'expo-updates';
import { useEffect, useState } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { BrandSplash } from '@/components/brand-splash';
import { AuthProvider, useAuth } from '@/providers/auth-provider';
import { ThemePreferenceProvider, useThemePreference } from '@/providers/theme-preference-provider';

function RootLayout() {
  const [queries] = useState(() => new QueryClient());
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void queries.invalidateQueries({ queryKey: ['scheduling-timezones'] });
    });
    return () => subscription.remove();
  }, [queries]);
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <QueryClientProvider client={queries}>
        <ThemePreferenceProvider>
          <AuthProvider>
            <Navigation />
          </AuthProvider>
        </ThemePreferenceProvider>
      </QueryClientProvider>
    </GestureHandlerRootView>
  );
}

function withReleaseObservation() {
  if (channel !== 'production' || !requireOptionalNativeModule('ExpoObserve')) return RootLayout;
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- Expo Go cannot evaluate the native module.
  const { ObserveRoot } = require('expo-observe') as typeof import('expo-observe');
  return ObserveRoot.wrap(RootLayout);
}

export default withReleaseObservation();

function Navigation() {
  const { status } = useAuth();
  const { resolvedScheme } = useThemePreference();
  const dark = resolvedScheme === 'dark';
  const loading = status === 'loading';
  return (
    <ThemeProvider value={dark ? DarkTheme : DefaultTheme}>
      {loading ? <BrandSplash /> : (
        <Stack screenOptions={{ headerShown: false }}>
          <Stack.Protected guard={status === 'allowed'}>
            <Stack.Screen name="(authenticated)" />
          </Stack.Protected>
          <Stack.Protected guard={status !== 'allowed'}>
            <Stack.Screen name="login" />
          </Stack.Protected>
        </Stack>
      )}
      <StatusBar style={dark ? 'light' : 'dark'} />
    </ThemeProvider>
  );
}
