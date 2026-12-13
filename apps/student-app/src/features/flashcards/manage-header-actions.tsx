import { Image } from 'expo-image';
import { Stack, useRouter } from 'expo-router';
import { useState } from 'react';
import { Modal, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/hooks/use-theme';
import { withHaptic } from '@/lib/haptics';

import type { FlashcardManageFilters } from './flashcard-manager-model';

type Sort = FlashcardManageFilters['sort'];
const sorts: { value: Sort; label: string }[] = [
  { value: 'order', label: 'Card order' },
  { value: 'due', label: 'Due date' },
  { value: 'state', label: 'Study state' },
];

export function ManageHeaderActions({ sort, setSort }: { sort: Sort; setSort: (sort: Sort) => void }) {
  const router = useRouter();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [sortOpen, setSortOpen] = useState(false);
  const openSettings = withHaptic(() => router.push('/flashcards/settings'));

  if (process.env.EXPO_OS === 'ios') {
    return (
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Menu icon="arrow.up.arrow.down" accessibilityLabel="Sort flashcards">
          {sorts.map((option) => (
            <Stack.Toolbar.MenuAction key={option.value} isOn={option.value === sort} onPress={withHaptic(() => setSort(option.value))}>
              {option.label}
            </Stack.Toolbar.MenuAction>
          ))}
        </Stack.Toolbar.Menu>
        <Stack.Toolbar.Button icon="gearshape" accessibilityLabel="Flashcard settings" onPress={openSettings} />
      </Stack.Toolbar>
    );
  }

  function button(label: string, path: string, onPress: () => void) {
    const uri = `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none" color="${theme.background}" stroke="${theme.primary}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`)}`;
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={{ padding: 12 }}>
        <Image source={{ uri }} style={{ height: 24, width: 24 }} />
      </Pressable>
    );
  }

  return (
    <>
      <Stack.Screen options={{ headerRight: () => (
        <View style={{ flexDirection: 'row' }}>
          {button('Sort flashcards', '<path d="m3 7 4-4 4 4M7 3v18m6-4 4 4 4-4M17 21V3"/>', withHaptic(() => setSortOpen(true)))}
          {button('Flashcard settings', '<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="8" cy="6" r="2" fill="currentColor"/><circle cx="15" cy="12" r="2" fill="currentColor"/><circle cx="9" cy="18" r="2" fill="currentColor"/>', openSettings)}
        </View>
      ) }} />
      <Modal visible={sortOpen} transparent statusBarTranslucent animationType="none" onRequestClose={() => setSortOpen(false)}>
        <View style={{ flex: 1 }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Close sort options" onPress={() => setSortOpen(false)} style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }} />
          <View accessibilityRole="menu" style={{ position: 'absolute', top: insets.top + 48, right: insets.right + 48, minWidth: 170, borderRadius: 14, borderCurve: 'continuous', backgroundColor: theme.backgroundElement, borderWidth: 1, borderColor: theme.border, boxShadow: '0 8px 24px rgba(0, 0, 0, 0.18)' }}>
            {sorts.map((option) => (
              <Pressable key={option.value} accessibilityRole="menuitem" accessibilityState={{ selected: option.value === sort }}
                onPress={withHaptic(() => { setSortOpen(false); setSort(option.value); })}
                style={{ minHeight: 44, paddingHorizontal: 14, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 16 }}>
                <Text style={{ color: theme.text }}>{option.label}</Text>
                {option.value === sort ? <Text style={{ color: theme.primary }} accessible={false}>✓</Text> : null}
              </Pressable>
            ))}
          </View>
        </View>
      </Modal>
    </>
  );
}
