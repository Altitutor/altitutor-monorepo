import { Image } from 'expo-image';
import { Stack } from 'expo-router';
import { Pressable, Text, TextInput, View } from 'react-native';

import { useTheme } from '@/hooks/use-theme';
import { withHaptic } from '@/lib/haptics';

import type { SearchItem, SearchItemKind } from './search-model';

const icons: Record<SearchItemKind, { symbol: string; path: string }> = {
  page: { symbol: 'rectangle', path: '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M4 9h16"/>' },
  subject: { symbol: 'books.vertical', path: '<rect x="4" y="5" width="5" height="14" rx="1"/><rect x="10" y="4" width="5" height="15" rx="1"/><path d="m17 6 3-1 3 13-3 1z"/>' },
  topic: { symbol: 'folder', path: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>' },
  file: { symbol: 'doc.text', path: '<path d="M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h6"/>' },
  flashcards: { symbol: 'rectangle.on.rectangle', path: '<rect x="3" y="8" width="14" height="12" rx="2"/><path d="M8 4h11a2 2 0 0 1 2 2v9"/>' },
  class: { symbol: 'person.2', path: '<circle cx="8" cy="7" r="3"/><path d="M2 19v-2a6 6 0 0 1 12 0v2m1-15a3 3 0 0 1 0 6m2 3a5 5 0 0 1 5 5v1"/>' },
};

export function SearchField({ value, onChange, placeholder }: { value: string; onChange: (value: string) => void; placeholder: string }) {
  const theme = useTheme();
  if (process.env.EXPO_OS === 'ios') {
    return <Stack.Screen options={{ headerSearchBarOptions: {
      placement: 'automatic',
      placeholder,
      autoCapitalize: 'none',
      hideWhenScrolling: false,
      obscureBackground: false,
      onChangeText: (event) => onChange(event.nativeEvent.text),
      onCancelButtonPress: () => onChange(''),
    } }} />;
  }

  return (
    <TextInput
      accessibilityLabel={placeholder}
      value={value}
      onChangeText={onChange}
      autoCapitalize="none"
      autoCorrect={false}
      placeholder={placeholder}
      placeholderTextColor={theme.textSecondary}
      returnKeyType="search"
      style={{ minHeight: 48, borderRadius: 14, borderCurve: 'continuous', paddingHorizontal: 14, fontSize: 16, color: theme.text, backgroundColor: theme.backgroundElement }}
    />
  );
}

export function SearchResultRow({ item, onPress }: { item: SearchItem; onPress: () => void }) {
  const theme = useTheme();
  const icon = icons[item.kind ?? 'page'];
  const color = item.color || theme.primary;
  const path = item.parents?.join(' › ');
  const detail = [item.detail, item.destination.webPath ? 'Opens Tutor Web' : null].filter(Boolean).join(' · ');
  const fallbackIcon = `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="${theme.primary}" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round">${icon.path}</svg>`)}`;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[path, item.title, detail].filter(Boolean).join(', ')}
      accessibilityHint={item.drillsDown ? 'Shows the contents of this folder' : undefined}
      onPress={withHaptic(onPress)}
      style={({ pressed }) => ({ minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, opacity: pressed ? 0.65 : 1 })}>
      <View style={{ alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8 }}>
        <View style={{ width: 3, minHeight: 22, borderRadius: 2, backgroundColor: item.color ? color : 'transparent' }} />
        <Image accessible={false} source={process.env.EXPO_OS === 'ios' ? `sf:${icon.symbol}` : fallbackIcon}
          tintColor={process.env.EXPO_OS === 'ios' ? theme.primary : undefined} style={{ width: 21, height: 21 }} />
      </View>
      <View style={{ flex: 1, gap: 3 }}>
        {path ? <Text style={{ color: theme.textSecondary, fontSize: 13 }}>{path}</Text> : null}
        <Text style={{ color: theme.text, fontSize: 16, fontWeight: '600' }}>{item.title}</Text>
        {detail ? <Text style={{ color: theme.textSecondary, fontSize: 13 }}>{detail}</Text> : null}
      </View>
      {item.drillsDown ? <Text accessible={false} style={{ color: theme.textSecondary, fontSize: 22 }}>›</Text> : null}
    </Pressable>
  );
}
