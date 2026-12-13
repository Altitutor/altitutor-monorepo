import { getPublishedWorkspaceFileUrl, listPublishedWorkspaceFiles, publishedWorkspaceFilePath, type PublishedWorkspaceFile } from '@altitutor/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Linking, Text, View } from 'react-native';

import { ErrorBlock } from '@/components/student-ui';
import { useTheme } from '@/hooks/use-theme';
import { supabase } from '@/lib/supabase';
import { studentWebUrl } from '@/lib/student-web';
import { TopicFileCard } from './topic-file-card';

export function PublishedWorkspaceFiles() {
  const theme = useTheme();
  const files = useQuery({ queryKey: ['student', 'resources', 'published-workspace-files'], queryFn: ({ signal }) => listPublishedWorkspaceFiles(supabase, signal) });
  const open = useMutation({ mutationFn: async (file: PublishedWorkspaceFile) => {
    const { data, error } = await supabase.auth.getSession();
    if (error || !data.session) throw new Error('Sign in to open this file.');
    const endpoint = studentWebUrl(publishedWorkspaceFilePath(file.id));
    await Linking.openURL(await getPublishedWorkspaceFileUrl(endpoint, data.session.access_token));
  } });
  if (!files.data?.length && !files.isError) return null;
  return <View style={{ gap: 8 }}>
    <Text accessibilityRole="header" style={{ color: theme.text, fontSize: 19, fontWeight: '600' }}>Published files</Text>
    {files.error && <ErrorBlock message={files.error.message} />}
    {open.error && <ErrorBlock message={open.error.message} />}
    {files.data?.map((file) => <TopicFileCard key={file.id} title={file.filename} icon="doc" onPress={() => { if (!open.isPending) open.mutate(file); }} />)}
  </View>;
}
