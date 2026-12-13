import { canPrintToOffice, flattenTopicFilesForNav } from '@altitutor/shared';
import { useQuery } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useNavigation, useRoute, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ErrorBlock } from '@/components/tutor-ui';
import { useTheme } from '@/hooks/use-theme';
import { withHaptic } from '@/lib/haptics';

import { getOfficePrintAccess } from './office-print-api';
import { useResourceTopicFiles } from './resource-hooks';
import { setRouteParams, useFileNavigation } from './resource-navigation';
import { ResourcePlayer } from './resource-player';
import { ResourceToolbar } from './resource-toolbar';
import { getResourceFile, getResourceFileUrl } from './resources-api';

export default function ResourceFileScreen() {
  const { fileId, topicId: topicParam, title: titleParam } = useLocalSearchParams<{ fileId: string; topicId?: string; title?: string }>();
  const router = useRouter();
  const navigation = useNavigation();
  const route = useRoute();
  const navigationRef = useFileNavigation();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const direct = useQuery({
    queryKey: ['tutor-resource-file', fileId],
    queryFn: () => getResourceFile(fileId),
    enabled: !topicParam,
  });
  const topicId = topicParam ?? direct.data?.topicId;
  const files = useResourceTopicFiles(topicId);
  const ordered = useMemo(() => flattenTopicFilesForNav(files.data ?? []), [files.data]);
  const index = ordered.findIndex((entry) => entry.id === fileId);
  const file = files.data?.find((entry) => entry.id === fileId) ?? direct.data;
  const previous = index > 0 ? ordered[index - 1] : null;
  const next = index >= 0 ? ordered[index + 1] : null;
  const counterpart = file?.isSolutions
    ? ordered.find((entry) => entry.id === file.isSolutionsOfId)
    : ordered.find((entry) => entry.isSolutionsOfId === file?.id);
  const signed = useQuery({
    queryKey: ['tutor-resource-signed-url', fileId, file?.bucket, file?.storagePath],
    queryFn: () => file ? getResourceFileUrl(file) : null,
    enabled: Boolean(file && !file.externalUrl),
    staleTime: 45 * 60_000,
  });
  const printable = Boolean(file && canPrintToOffice(file));
  const access = useQuery({
    queryKey: ['tutor-office-print-access'],
    queryFn: getOfficePrintAccess,
    enabled: printable,
    staleTime: 60_000,
  });
  const showPrint = printable && access.isSuccess && access.data !== 'off';
  const title = file?.filename || titleParam || 'Resource';
  const loading = (!topicParam && direct.isPending) ||
    (!file && Boolean(topicId) && files.isPending) ||
    Boolean(file && !file.externalUrl && signed.isPending);
  const error = direct.error ?? (file ? signed.error : files.error);

  const openFile = useCallback((id: string) => {
    const entry = ordered.find((candidate) => candidate.id === id);
    if (!entry) return;
    setRouteParams(navigation, route.key, { fileId: id, topicId: entry.topicId, title: entry.filename });
  }, [navigation, ordered, route.key]);

  useEffect(() => {
    if (!file || !files.data) return;
    const current = { currentId: file.id, files: files.data, jump: openFile };
    navigationRef.current = current;
    return () => {
      if (navigationRef.current === current) navigationRef.current = null;
    };
  }, [file, files.data, navigationRef, openFile]);

  const print = withHaptic(() => {
    router.push({ pathname: '/office-print/[fileId]', params: { fileId } });
  });

  return (
    <View style={{ flex: 1, backgroundColor: theme.background, paddingBottom: process.env.EXPO_OS === 'ios' ? 0 : 56 + Math.max(insets.bottom, 12) }}>
      <Stack.Screen options={{
        title,
        headerLargeTitleEnabled: false,
        ...(process.env.EXPO_OS !== 'ios' ? {
          headerRight: showPrint ? () => (
            <Pressable accessibilityRole="button" accessibilityLabel="Print to office" onPress={print} style={{ minHeight: 44, minWidth: 44, justifyContent: 'center' }}>
              <Text style={{ color: theme.primary, fontSize: 16, fontWeight: '600' }}>Print</Text>
            </Pressable>
          ) : undefined,
        } : {}),
      }} />
      {process.env.EXPO_OS === 'ios' && showPrint ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button icon="printer" accessibilityLabel="Print to office" onPress={print} />
        </Stack.Toolbar>
      ) : null}
      {loading ? <ActivityIndicator color={theme.primary} style={{ marginTop: 24 }} /> : null}
      {error ? <ErrorBlock message={error.message} /> : null}
      {!loading && !error && !file ? <Text style={{ color: theme.textSecondary, padding: 20 }}>This file is no longer available.</Text> : null}
      {!loading && !error && file ? <ResourcePlayer key={file.id} file={file} url={signed.data ?? null} /> : null}
      {file && files.data ? (
        <ResourceToolbar
          previous={() => previous && openFile(previous.id)}
          next={() => next && openFile(next.id)}
          previousDisabled={!previous}
          nextDisabled={!next}
          onNavigator={() => router.push('/file-navigator')}
          onSolutions={counterpart && !file.isSolutions ? () => openFile(counterpart.id) : undefined}
          onReturnToFile={counterpart && file.isSolutions ? () => openFile(counterpart.id) : undefined}
          previousLabel="Previous file"
          nextLabel="Next file"
          navigatorLabel="File navigator"
        />
      ) : null}
    </View>
  );
}
