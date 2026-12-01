import {
  formatResourceFileLabel,
  formatResourceTypeLabel,
  groupFilesByType,
  pairFilesWithSolutions,
  type TutorResourceFile,
} from '@altitutor/shared';
import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useTheme } from '@/hooks/use-theme';

import { TopicFileCard } from './topic-file-card';
import { resourceTypeSymbol } from './topic-path';

export function ResourceFileGrid({ files, selectedId, onOpen }: {
  files: TutorResourceFile[];
  selectedId?: string;
  onOpen: (file: TutorResourceFile) => void;
}) {
  const theme = useTheme();
  const groups = useMemo(() => Object.entries(groupFilesByType(files)).map(([type, entries]) => ({
    type,
    pairs: pairFilesWithSolutions(entries),
  })), [files]);

  return groups.map(({ type, pairs }) => (
    <View key={type} style={styles.group}>
      <Text style={[styles.title, { color: theme.textSecondary }]}>{formatResourceTypeLabel(type)}</Text>
      {pairs.map(({ primary, solution }) => (
        <View key={primary.id} style={styles.pair}>
          <TopicFileCard
            title={formatResourceFileLabel(primary)}
            icon={resourceTypeSymbol(primary.type)}
            highlighted={primary.id === selectedId}
            onPress={() => onOpen(primary)}
          />
          {solution ? (
            <TopicFileCard
              title={formatResourceFileLabel(solution)}
              eyebrow="Solution"
              icon="checkmark.seal"
              highlighted={solution.id === selectedId}
              onPress={() => onOpen(solution)}
            />
          ) : null}
        </View>
      ))}
    </View>
  ));
}

const styles = StyleSheet.create({
  group: { gap: 12 },
  pair: { flexDirection: 'row', alignItems: 'stretch', gap: 10 },
  title: { fontSize: 12, fontWeight: '700', letterSpacing: 0.5, textTransform: 'uppercase', marginTop: 6 },
});
