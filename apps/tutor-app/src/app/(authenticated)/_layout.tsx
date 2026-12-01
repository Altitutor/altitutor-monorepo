import { useQueryClient } from '@tanstack/react-query';
import { Stack, useSegments } from 'expo-router';
import { useCallback } from 'react';

import { inboxQueryKey } from '@/features/notifications/inbox';
import { usePushNavigation, usePushRegistration } from '@/features/notifications/push-registration';
import { ResourceNavigationProvider } from '@/features/resources/resource-navigation';
import { useNativeStackOptions } from '@/hooks/use-native-stack-options';
import { useAuth } from '@/providers/auth-provider';

const sheet = {
  presentation: 'formSheet' as const,
  sheetAllowedDetents: [0.55, 1],
  sheetGrabberVisible: true,
};

export default function AuthenticatedLayout() {
  const options = useNativeStackOptions();
  const { session } = useAuth();
  const segments: readonly string[] = useSegments();
  const settingsIndex = segments.indexOf('settings');
  const settingsExpanded = settingsIndex >= 0 && segments.length > settingsIndex + 1;
  const queries = useQueryClient();
  const userId = session?.user.id;
  const refreshInbox = useCallback(() => {
    void queries.invalidateQueries({ queryKey: inboxQueryKey(userId) });
  }, [queries, userId]);
  usePushRegistration(userId);
  usePushNavigation(userId, refreshInbox);
  return (
    <ResourceNavigationProvider>
      <Stack screenOptions={{ ...options, headerLargeTitleEnabled: false }}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false, title: 'Tutor' }} />
        <Stack.Screen name="session/[sessionId]" options={{ title: 'Session' }} />
        <Stack.Screen name="interview/[interviewId]" options={{ ...sheet, title: 'Interview' }} />
        <Stack.Screen name="class/[classId]" options={{ title: 'Class' }} />
        <Stack.Screen name="log-session/[sessionId]" options={{ title: 'Log session' }} />
        <Stack.Screen name="documentation-document/[documentId]" options={{ title: 'Document' }} />
        <Stack.Screen name="resource-subject/[subjectId]" options={{ title: 'Topics' }} />
        <Stack.Screen name="resource-topic/[topicId]" options={{ title: 'Topic' }} />
        <Stack.Screen name="resource-file/[fileId]" options={{ title: 'Resource' }} />
        <Stack.Screen name="office-print/[fileId]" options={{ ...sheet, title: 'Print to office' }} />
        <Stack.Screen name="settings" options={{
          ...sheet, headerShown: false, sheetAllowedDetents: settingsExpanded ? [1] : [0.5, 1],
        }} />
        <Stack.Screen name="topic-navigator" options={{ ...sheet, title: 'Topics' }} />
        <Stack.Screen name="file-navigator" options={{ ...sheet, title: 'Files' }} />
        <Stack.Screen name="notifications" options={{ ...sheet, title: 'Notifications' }} />
      </Stack>
    </ResourceNavigationProvider>
  );
}
