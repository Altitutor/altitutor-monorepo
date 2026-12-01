import { Image } from 'expo-image';
import { Stack, useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { ChoiceMenu } from '@/components/choice-menu';
import { useTutorInbox } from '@/features/notifications/inbox';
import { useTheme } from '@/hooks/use-theme';
import { withHaptic } from '@/lib/haptics';

const paths = {
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
};

type ViewMenu = { label: string; selected: boolean; onPress: () => void }[];

export function HeaderActions({ viewMenu }: { viewMenu?: ViewMenu }) {
  const router = useRouter();
  const theme = useTheme();
  const [choosingView, setChoosingView] = useState(false);
  const inbox = useTutorInbox();
  const unread = inbox.data?.filter((row) => !row.read_at).length ?? 0;
  const label = unread ? `Notifications, ${unread} unread` : 'Notifications';
  const openInbox = withHaptic(() => router.push('/notifications'));
  const openMenu = withHaptic(() => router.push('/settings'));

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
        <Stack.Toolbar.Button icon={unread ? 'bell.badge.fill' : 'bell'} accessibilityLabel={label} onPress={openInbox} />
        <Stack.Toolbar.Button icon="line.3.horizontal" accessibilityLabel="Menu" onPress={openMenu}>
          Menu
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
    );
  }

  const icon = (name: string, symbol: keyof typeof paths, onPress: () => void) => (
    <Pressable accessibilityRole="button" accessibilityLabel={name} onPress={onPress}
      style={({ pressed }) => ({ padding: 12, opacity: pressed ? 0.6 : 1 })}>
      <Image accessibilityIgnoresInvertColors
        source={{ uri: `data:image/svg+xml;utf8,${encodeURIComponent(
          `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="${theme.primary}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths[symbol]}</svg>`,
        )}` }} style={{ width: 24, height: 24 }} />
      {symbol === 'bell' && unread > 0 ? (
        <View style={{ position: 'absolute', top: 4, right: 4, minWidth: 16, paddingHorizontal: 3, borderRadius: 9, backgroundColor: theme.danger }}>
          <Text style={{ color: theme.background, fontSize: 10, fontWeight: '700', textAlign: 'center' }}>{unread}</Text>
        </View>
      ) : null}
    </Pressable>
  );

  return (
    <>
      <Stack.Screen options={{ headerRight: () => (
        <View style={{ flexDirection: 'row' }}>
          {viewMenu ? icon('Calendar view', 'calendar', withHaptic(() => setChoosingView(true))) : null}
          {icon(label, 'bell', openInbox)}
          {icon('Menu', 'menu', openMenu)}
        </View>
      ) }} />
      {viewMenu ? <ChoiceMenu title="Calendar view" visible={choosingView} onClose={() => setChoosingView(false)} choices={viewMenu} /> : null}
    </>
  );
}
