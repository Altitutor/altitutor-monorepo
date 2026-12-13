import { useRouter } from 'expo-router';
import { Pressable, Text, View } from 'react-native';

import { HeaderActions } from '@/components/header-actions';
import { Card, ErrorBlock, LoadingBlock, StudentScreen } from '@/components/student-ui';
import { useFlashcardSnapshot } from '@/features/flashcards/flashcard-hooks';
import { useResourceSubjects } from '@/hooks/use-student-data';
import { useTheme } from '@/hooks/use-theme';
import { withHaptic } from '@/lib/haptics';
import { useThemePreference } from '@/providers/theme-preference-provider';

function StudyChoice({ title, totals, color, onPress }: {
  title: string;
  totals: { total: number; new: number; learning: number; review: number };
  color?: string | null;
  onPress: () => void;
}) {
  const theme = useTheme();
  const { resolvedScheme } = useThemePreference();
  const counts = [
    { label: 'New', count: totals.new, color: resolvedScheme === 'dark' ? '#91C6FF' : '#185FA5' },
    { label: 'Learning', count: totals.learning, color: theme.warning },
    { label: 'Review', count: totals.review, color: theme.success },
  ];

  return (
    <Pressable accessibilityRole="button" onPress={withHaptic(onPress)} style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}>
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          {color ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: color }} /> : null}
          <Text style={{ color: theme.text, fontSize: 17, fontWeight: '700', flex: 1 }}>{title}</Text>
          <Text style={{ color: theme.textSecondary }} accessible={false}>›</Text>
        </View>
        <Text style={{ color: theme.textSecondary, fontVariant: ['tabular-nums'] }}>
          {totals.total} {totals.total === 1 ? 'card' : 'cards'} total
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 6 }}>
          {counts.map((item) => (
            <Text key={item.label} accessibilityLabel={`${item.count} ${item.label.toLowerCase()} available to study`} style={{ color: item.color, fontSize: 14, fontVariant: ['tabular-nums'], fontWeight: '700' }}>
              {item.count} {item.label}
            </Text>
          ))}
        </View>
      </Card>
    </Pressable>
  );
}

export default function FlashcardsScreen() {
  const router = useRouter();
  const theme = useTheme();
  const snapshot = useFlashcardSnapshot();
  const subjects = useResourceSubjects();
  const subjectColors = new Map(subjects.data?.map((subject) => [subject.id, subject.color]));
  const data = snapshot.data;

  return (
    <>
      <HeaderActions showManageFlashcards />
      <StudentScreen title="Flashcards">
        {snapshot.isPending ? <LoadingBlock label="Loading flashcards…" /> : null}
        {snapshot.isError ? <ErrorBlock message="Could not load flashcards. Check your connection and try again." /> : null}
        {data && data.catalogTotal > 0 ? (
          <>
            <StudyChoice
              title="Study all"
              totals={{ ...data.counts, total: data.catalogTotal, learning: data.counts.learning + data.counts.relearning }}
              onPress={() => router.push('/flashcards/study')}
            />
            {data.subjects.filter((subject) => subject.total > 0).map((subject) => (
              <StudyChoice
                key={subject.id}
                title={subject.name}
                totals={subject}
                color={subjectColors.get(subject.id)}
                onPress={() => router.push({ pathname: '/flashcards/study', params: { subjectId: subject.id } })}
              />
            ))}
          </>
        ) : null}
        {data?.catalogTotal === 0 ? <Text selectable style={{ color: theme.textSecondary }}>No flashcards are available yet.</Text> : null}
      </StudentScreen>
    </>
  );
}
