import { SegmentedControl } from '@expo/ui/community/segmented-control';
import { StyleSheet, Text } from 'react-native';

import { Card, TutorScreen } from '@/components/tutor-ui';
import { useTheme } from '@/hooks/use-theme';
import { haptic } from '@/lib/haptics';
import { useThemePreference, type ThemePreference } from '@/providers/theme-preference-provider';

const modes: ThemePreference[] = ['light', 'dark', 'system'];

export default function AppSettingsScreen() {
  const theme = useTheme();
  const { preference, resolvedScheme, setPreference } = useThemePreference();

  return (
    <TutorScreen title="App settings">
      <Text style={[styles.groupLabel, { color: theme.textSecondary }]}>APPEARANCE</Text>
      <Card>
        <Text style={[styles.rowTitle, { color: theme.text }]}>Theme</Text>
        <SegmentedControl
          values={['Light', 'Dark', 'System']}
          selectedIndex={modes.indexOf(preference)}
          appearance={resolvedScheme}
          onChange={({ nativeEvent }) => {
            const next = modes[nativeEvent.selectedSegmentIndex];
            if (next && next !== preference) {
              haptic();
              setPreference(next);
            }
          }}
        />
      </Card>
    </TutorScreen>
  );
}

const styles = StyleSheet.create({
  groupLabel: { fontSize: 12, fontWeight: '600', letterSpacing: 0.5, paddingHorizontal: 4, marginTop: 8 },
  rowTitle: { fontSize: 16, fontWeight: '500' },
});
