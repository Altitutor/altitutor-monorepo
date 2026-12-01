import { randomUUID } from 'expo-crypto';
import { useLocalSearchParams } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';

import { FilterPills } from '@/components/filter-pills';
import { NativeAction } from '@/components/native-action';
import { Card, ErrorBlock, LoadingBlock, StudentScreen } from '@/components/student-ui';
import { type FlashcardManageAction } from '@/features/flashcards/flashcard-api';
import { FlashcardContent } from '@/features/flashcards/flashcard-content';
import { flashcardKeys, useManageFlashcardAction, useManageFlashcards } from '@/features/flashcards/flashcard-hooks';
import { groupFlashcards } from '@/features/flashcards/flashcard-manager-model';
import { useTheme } from '@/hooks/use-theme';
import { withHaptic } from '@/lib/haptics';

export default function ManageFlashcardDetailScreen() {
  const { flashcardId } = useLocalSearchParams<{ flashcardId: string }>();
  const theme = useTheme();
  const queryClient = useQueryClient();
  const cards = useManageFlashcards();
  const action = useManageFlashcardAction();
  const group = useMemo(() => groupFlashcards(cards.data ?? []).find((entry) => entry.id === flashcardId) ?? null, [cards.data, flashcardId]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [revealedId, setRevealedId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const active = group?.cards.find((card) => card.id === selectedId) ?? group?.cards[0] ?? null;
  const showAnswer = Boolean(active && revealedId === active.id);
  const toggleFace = withHaptic(() => setRevealedId((current) => current === active?.id ? null : active?.id ?? null));
  const suspendColor = '#E8B435';

  async function run(actionName: FlashcardManageAction) {
    if (!active || pending) return;
    setPending(true);
    setMessage(null);
    try {
      await action.mutateAsync({ reviewCardId: active.id, action: actionName, requestId: randomUUID() });
      const result = await cards.refetch();
      if (result.error) throw result.error;
      await queryClient.invalidateQueries({ queryKey: flashcardKeys.all });
      setMessage(`${actionName[0].toUpperCase()}${actionName.slice(1)} saved.`);
    } catch {
      setMessage('Could not confirm that change. The card list has been refreshed; please try again.');
      await cards.refetch();
    } finally {
      setPending(false);
    }
  }

  function confirmForget() {
    Alert.alert('Forget this review card?', 'Its schedule will reset to New. Review history is retained on the server.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Forget', style: 'destructive', onPress: () => { void run('forget'); } },
    ]);
  }

  return (
    <StudentScreen title="Review card" largeTitle={false}>
      {cards.isPending ? <LoadingBlock label="Loading review card…" /> : null}
      {cards.isError ? <ErrorBlock message="Could not load this flashcard." /> : null}
      {!active && !cards.isPending ? <ErrorBlock message="This flashcard is no longer available." /> : null}
      {active && group ? (
        <View style={{ gap: 14 }}>
          <Text selectable style={{ color: theme.text, fontSize: 16, fontWeight: '600' }}>
            {[active.subject_short_name, active.topic_code, active.topic_name].filter(Boolean).join(' · ')}
          </Text>
          <FilterPills
            choices={group.cards.map((reviewCard) => ({ id: reviewCard.id, label: `Cloze ${reviewCard.cloze_index}` }))}
            selected={active.id}
            onSelect={(id) => {
              setSelectedId(id);
              setRevealedId(null);
              setMessage(null);
            }}
          />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <Text selectable style={{ backgroundColor: theme.backgroundSelected, color: theme.text, fontSize: 14, fontWeight: '700', borderRadius: 20, paddingVertical: 5, paddingHorizontal: 10 }}>
              {active.suspended_at ? 'Suspended' : active.buried_until ? 'Buried' : active.state}
            </Text>
            <Text selectable style={{ color: theme.textSecondary, flexShrink: 1 }}>
              {active.suspended_at || active.buried_until ? active.state : new Date(active.due_at) <= new Date() ? 'Due now' : `Due ${new Date(active.due_at).toLocaleString()}`}
              {active.leech_at ? ' · Leech suggested' : ''}
            </Text>
          </View>
          <Card>
            <Pressable accessibilityRole="button" accessibilityLabel={showAnswer ? 'Show front of card' : 'Show answer'} onPress={toggleFace}
              style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', columnGap: 12, minHeight: 44 }}>
              <Text style={{ color: theme.text, fontWeight: '700' }}>{showAnswer ? 'Answer' : 'Front'}</Text>
              <Text style={{ color: theme.primary }}>{showAnswer ? 'Show front' : 'Show answer'}</Text>
            </Pressable>
            <FlashcardContent key={active.id} card={active} showAnswer={showAnswer} onFacePress={toggleFace} />
          </Card>
          {message ? <Text selectable accessibilityLiveRegion="polite" style={{ color: theme.textSecondary }}>{message}</Text> : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <View style={{ flexGrow: 1, minWidth: 86 }}>
              <NativeAction label={active.suspended_at ? 'Resume' : 'Suspend'} secondary={Boolean(active.suspended_at)}
                color={active.suspended_at ? undefined : suspendColor} labelColor={active.suspended_at ? undefined : '#302100'}
                onPress={() => { void run(active.suspended_at ? 'resume' : 'suspend'); }} disabled={pending} />
            </View>
            <View style={{ flexGrow: 1, minWidth: 70 }}>
              <NativeAction label={active.buried_until ? 'Unbury' : 'Bury'} secondary
                onPress={() => { void run(active.buried_until ? 'unbury' : 'bury'); }} disabled={pending} />
            </View>
            <View style={{ flexGrow: 1, minWidth: 74 }}>
              <NativeAction label="Forget" secondary color={theme.danger} labelColor={theme.danger} onPress={confirmForget} disabled={pending} />
            </View>
          </View>
        </View>
      ) : null}
    </StudentScreen>
  );
}
