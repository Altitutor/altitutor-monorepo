import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useTheme } from '@/hooks/use-theme';
import { withHaptic } from '@/lib/haptics';

export function ChoiceMenu({ title, visible, onClose, choices }: {
  title: string;
  visible: boolean;
  onClose: () => void;
  choices: { id?: string; label: string; selected?: boolean; onPress: () => void }[];
}) {
  const theme = useTheme();
  return (
    <Modal transparent animationType="fade" visible={visible} onRequestClose={onClose}>
      <View style={styles.overlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close menu" />
        <View accessibilityViewIsModal style={[styles.menu, { backgroundColor: theme.backgroundElement }]}>
          <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{title}</Text>
          <ScrollView style={styles.choices}>{choices.map((choice) => (
            <Pressable
              key={choice.id ?? choice.label}
              accessibilityRole={choice.selected === undefined ? "button" : "radio"}
              accessibilityState={choice.selected === undefined ? undefined : { checked: choice.selected }}
              onPress={withHaptic(() => { onClose(); choice.onPress(); })}
              style={[styles.row, { borderTopColor: theme.border }]}
            >
              <Text style={{ color: theme.text, flex: 1, fontSize: 16 }}>{choice.label}</Text>
              {choice.selected ? <Text style={{ color: theme.primary }}>✓</Text> : null}
            </Pressable>
          ))}</ScrollView>
          <Pressable accessibilityRole="button" onPress={onClose} style={[styles.row, { borderTopColor: theme.border }]}>
            <Text style={{ color: theme.primary, fontSize: 16 }}>Cancel</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#0006', padding: 24 },
  menu: { width: '100%', maxWidth: 340, maxHeight: '90%', borderRadius: 18, borderCurve: 'continuous', overflow: 'hidden' },
  choices: { flexGrow: 0, flexShrink: 1 },
  title: { fontWeight: '700', fontSize: 18, padding: 16 },
  row: { minHeight: 48, borderTopWidth: StyleSheet.hairlineWidth, alignItems: 'center', flexDirection: 'row', paddingHorizontal: 16, paddingVertical: 8 },
});
