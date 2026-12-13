import { useQuery } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { EmptyBlock, ErrorBlock, LoadingBlock, TutorScreen } from '@/components/tutor-ui';
import { useTheme } from '@/hooks/use-theme';
import { haptic } from '@/lib/haptics';

import { getResourceSubjectCovers } from './resources-api';
import { useResourceSubjects } from './use-resource-subjects';

export default function ResourcesScreen() {
  const router = useRouter();
  const theme = useTheme();
  const [gridWidth, setGridWidth] = useState(0);
  const subjects = useResourceSubjects();
  const subjectIds = useMemo(() => (subjects.data ?? []).map(({ id }) => id), [subjects.data]);
  const covers = useQuery({
    queryKey: ['tutor-resource-subject-covers', subjectIds],
    queryFn: () => getResourceSubjectCovers(subjectIds),
    enabled: subjectIds.length > 0,
    staleTime: 30 * 60_000,
  });
  const gap = 12;
  const cardWidth = (gridWidth - gap) / 2;

  return (
    <TutorScreen title="Resources">
      {subjects.isPending ? <LoadingBlock label="Loading subjects…" /> : null}
      {subjects.isError ? <ErrorBlock message={subjects.error.message} /> : null}
      {subjects.data?.length === 0 ? <EmptyBlock>No subject resources are available.</EmptyBlock> : null}
      <View onLayout={(event) => setGridWidth(event.nativeEvent.layout.width)} style={{ flexDirection: 'row', flexWrap: 'wrap', gap }}>
        {gridWidth > 0 ? subjects.data?.map((subject) => {
          const title = subject.long_name || subject.name || 'Subject';
          const coverUrl = covers.data?.get(subject.id);
          return (
            <Pressable
              key={subject.id}
              accessibilityRole="button"
              accessibilityLabel={title}
              onPressIn={() => haptic()}
              onPress={() => router.push({ pathname: '/resource-subject/[subjectId]', params: { subjectId: subject.id, title: subject.name ?? 'Resources' } })}
              style={{
                width: cardWidth,
                borderRadius: 18,
                borderCurve: 'continuous',
                overflow: 'hidden',
                backgroundColor: theme.backgroundElement,
                boxShadow: '0 1px 2px rgba(0, 0, 0, 0.05)',
              }}
            >
              {coverUrl ? (
                <Image
                  source={{ uri: coverUrl, cacheKey: `tutor-subject-cover-${subject.id}` }}
                  cachePolicy="memory"
                  contentFit="cover"
                  style={{ width: '100%', height: 112, backgroundColor: subject.color ?? theme.backgroundSelected }}
                />
              ) : (
                <View style={{ height: 112, alignItems: 'center', justifyContent: 'center', backgroundColor: subject.color ?? theme.backgroundSelected }}>
                  <Text style={{ color: subject.color ? '#FFFFFF' : theme.primary, fontSize: 28, fontWeight: '700' }}>{title.slice(0, 1)}</Text>
                </View>
              )}
              <Text selectable numberOfLines={2} style={{ color: theme.text, fontSize: 16, fontWeight: '600', padding: 12 }}>{title}</Text>
            </Pressable>
          );
        }) : null}
      </View>
    </TutorScreen>
  );
}
