import { AppState } from 'react-native';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { requireOptionalNativeModule } from 'expo';
import { channel } from 'expo-updates';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { ResourceNavigationProvider } from '@/features/resources/resource-navigation';
import { useTheme } from '@/hooks/use-theme';
import { useNotificationNavigation, usePushRegistration } from '@/lib/notifications';
import { AuthProvider, useAuth } from '@/providers/auth-provider';
import { ThemePreferenceProvider, useThemePreference } from '@/providers/theme-preference-provider';

const sheet = {
  presentation: 'formSheet' as const,
  sheetAllowedDetents: [0.5, 1],
  sheetGrabberVisible: true,
  headerShown: true,
  headerLargeTitleEnabled: false,
};

function RootLayout() {
  const [queryClient] = useState(() => new QueryClient());
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void queryClient.invalidateQueries({ queryKey: ['scheduling-timezones'] });
    });
    return () => subscription.remove();
  }, [queryClient]);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <QueryClientProvider client={queryClient}>
        <ThemePreferenceProvider>
          <AuthProvider>
            <ResourceNavigationProvider>
              <AppNavigation />
            </ResourceNavigationProvider>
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

function AppNavigation() {
  const { resolvedScheme } = useThemePreference();
  const theme = useTheme();
  const segments: readonly string[] = useSegments();
  const settingsExpanded = segments[0] === 'settings' && segments.length > 1;
  const { session } = useAuth();
  useReturnToLogin();
  useNotificationNavigation(Boolean(session));
  usePushRegistration(session?.user.id);
  return (
    <ThemeProvider value={resolvedScheme === 'dark' ? DarkTheme : DefaultTheme}>
      <Stack
        screenOptions={{
          headerShown: false,
          headerTintColor: theme.primary,
          headerShadowVisible: false,
          headerStyle: { backgroundColor: theme.background },
          headerBackButtonDisplayMode: 'minimal',
          contentStyle: { backgroundColor: theme.background },
        }}
      >
        <Stack.Screen name="index" />
        <Stack.Screen name="(auth)" />
        <Stack.Screen name="auth-return" options={{ headerShown: false, title: 'Signing in' }} />
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="flashcards/study" options={{ headerShown: true, title: 'Study', headerLargeTitleEnabled: false, headerStyle: { backgroundColor: theme.background }, contentStyle: { backgroundColor: theme.background } }} />
        <Stack.Screen name="flashcards/manage/index" options={{ headerShown: true, title: 'Manage flashcards', headerLargeTitleEnabled: false }} />
        <Stack.Screen name="flashcards/manage/[flashcardId]" options={{ ...sheet, title: 'Review card', sheetInitialDetentIndex: 1 }} />
        <Stack.Screen name="flashcards/settings" options={{ ...sheet, title: 'Flashcard settings', sheetAllowedDetents: [1] }} />
        <Stack.Screen name="free-study-info" options={{ ...sheet, title: 'Free study' }} />
        <Stack.Screen name="resource-subject/[subjectId]" options={{ headerShown: true, title: 'Topics', headerLargeTitleEnabled: false }} />
        <Stack.Screen
          name="session/[sessionId]"
          options={{ presentation: 'formSheet', sheetAllowedDetents: [0.5, 0.9], sheetInitialDetentIndex: 0, sheetGrabberVisible: true, headerShown: true, title: 'Session' }}
        />
        <Stack.Screen name="interview/[interviewId]" options={{ ...sheet, title: 'Interview' }} />
        <Stack.Screen name="session-absence/[sessionId]" options={{ ...sheet, title: 'Log an absence', sheetAllowedDetents: [0.65, 1] }} />
        <Stack.Screen name="billing-management" options={{ presentation: 'formSheet', title: 'Manage billing' }} />
        <Stack.Screen name="invoice-viewer" options={{ presentation: 'formSheet', title: 'Invoice' }} />
        <Stack.Screen name="settings" options={{ headerShown: false, presentation: 'formSheet', sheetAllowedDetents: settingsExpanded ? [1] : [0.5, 1], sheetGrabberVisible: true }} />
        <Stack.Screen name="notifications" options={{ ...sheet, title: 'Notifications' }} />
        <Stack.Screen name="resource-topic/[topicId]" options={{ headerShown: true, title: 'Topic', headerLargeTitleEnabled: false }} />
        <Stack.Screen name="flashcard-topic/[topicId]" options={{ headerShown: true, title: 'Topic flashcards', headerLargeTitleEnabled: false }} />
        <Stack.Screen name="lesson-document/[documentId]" options={{ headerShown: true, title: 'Lesson PDF', headerLargeTitleEnabled: false }} />
        <Stack.Screen name="resource-file/[fileId]" options={{ headerShown: true, title: 'Resource', headerLargeTitleEnabled: false }} />
        <Stack.Screen name="topic-navigator" options={{ ...sheet, title: 'Topics' }} />
        <Stack.Screen name="file-navigator" options={{ ...sheet, title: 'Files' }} />
      </Stack>
      <StatusBar style={resolvedScheme === 'dark' ? 'light' : 'dark'} />
    </ThemeProvider>
  );
}

function useReturnToLogin() {
  const { loading, session } = useAuth();
  const segments = useSegments();
  const router = useRouter();
  useEffect(() => {
    if (loading || session) return;
    const root = segments[0];
    if (!root || root === '(auth)' || root === 'auth-return') return;
    if (router.canDismiss()) router.dismissAll();
    router.replace('/(auth)/login');
  }, [loading, router, segments, session]);
}
