import { Image } from 'expo-image';
import { StyleSheet, Text, View } from 'react-native';

import { useTheme } from '@/hooks/use-theme';

const icon = require('../../assets/images/icon.png');

export function BrandSplash() {
  const theme = useTheme();
  return (
    <View accessibilityLabel="Opening Altitutor Tutor" accessibilityRole="progressbar"
      style={[styles.screen, { backgroundColor: theme.background }]}>
      <Image source={icon} style={styles.icon} contentFit="contain" />
      <Text style={[styles.label, { color: theme.text }]}>Altitutor Tutor</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 18 },
  icon: { width: 112, height: 112, borderRadius: 24, borderCurve: 'continuous' },
  label: { fontSize: 22, fontWeight: '700' },
});
