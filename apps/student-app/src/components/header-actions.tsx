import { Image } from 'expo-image';
import { Stack, useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { ChoiceMenu } from '@/components/choice-menu';
import { useNotifications } from '@/hooks/use-student-data';
import { useTheme } from '@/hooks/use-theme';
import { withHaptic } from '@/lib/haptics';

export function HeaderActions({ viewMenu, showManageFlashcards = false }: {
  showManageFlashcards?: boolean;
  viewMenu?: { label: string; selected: boolean; onPress: () => void }[];
} = {}) {
  const router = useRouter();
  const theme = useTheme();
  const [choosingView, setChoosingView] = useState(false);
  const inbox = useNotifications();
  const unreadCount = inbox.data?.filter((item) => !item.read_at).length ?? 0;
  const notificationLabel = unreadCount ? `Notifications, ${unreadCount} unread` : 'Notifications';
  const manageFlashcards = () => router.push('/flashcards/manage');
  const notifications = () => router.push('/notifications');
  const menu = () => router.push('/settings');
  if (process.env.EXPO_OS === 'ios') {
    return (
      <Stack.Toolbar placement="right">
        {viewMenu ? (
          <Stack.Toolbar.Menu icon="calendar" accessibilityLabel="Calendar view">
            {viewMenu.map((item) => (
              <Stack.Toolbar.MenuAction key={item.label} isOn={item.selected} onPress={withHaptic(item.onPress)}>
                {item.label}
              </Stack.Toolbar.MenuAction>
            ))}
          </Stack.Toolbar.Menu>
        ) : null}
        {showManageFlashcards ? <Stack.Toolbar.Button icon="rectangle.on.rectangle" accessibilityLabel="Manage flashcards" onPress={withHaptic(manageFlashcards)} /> : null}
        <Stack.Toolbar.Button icon={unreadCount ? "bell.badge.fill" : "bell"} accessibilityLabel={notificationLabel} onPress={withHaptic(notifications)} />
        <Stack.Toolbar.Button icon="line.3.horizontal" accessibilityLabel="Menu" onPress={withHaptic(menu)}>
          Menu
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
    );
  }

  const icon = (label: string, symbol: 'bell' | 'menu' | 'calendar' | 'cards', action: () => void) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={withHaptic(action)} style={{ padding: 12 }}>
      <Image
        accessibilityIgnoresInvertColors
        source={{
          uri: `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="${theme.primary}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${symbol === 'menu' ? '<path d="M4 6h16M4 12h16M4 18h16"/>' : symbol === 'calendar' ? '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>' : symbol === 'cards' ? '<rect x="3" y="8" width="14" height="12" rx="2"/><path d="M8 4h11a2 2 0 0 1 2 2v9"/>' : '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/>'}</svg>`)}`,
        }}
        style={{ width: 24, height: 24 }}
      />
      {symbol === 'bell' && unreadCount > 0 ? (
        <View style={{ position: 'absolute', top: 4, right: 4, minWidth: 16, paddingHorizontal: 3, borderRadius: 9, backgroundColor: theme.danger }}>
          <Text style={{ color: theme.background, fontSize: 10, fontWeight: '700', textAlign: 'center' }}>{unreadCount}</Text>
        </View>
      ) : null}
    </Pressable>
  );

  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () => (
            <View style={{ flexDirection: 'row' }}>
              {viewMenu ? icon('Calendar view', 'calendar', () => setChoosingView(true)) : null}
              {showManageFlashcards ? icon('Manage flashcards', 'cards', manageFlashcards) : null}
              {icon(notificationLabel, 'bell', notifications)}
              {icon('Menu', 'menu', menu)}
            </View>
          ),
        }}
      />
      {viewMenu ? <ChoiceMenu title="Calendar view" visible={choosingView} onClose={() => setChoosingView(false)} choices={viewMenu} /> : null}
    </>
  );
}
