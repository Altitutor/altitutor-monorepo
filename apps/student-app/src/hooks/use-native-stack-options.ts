import { useTheme } from '@/hooks/use-theme';

export function useNativeStackOptions({ largeTitle = true } = {}) {
  const theme = useTheme();

  const nativeLargeTitle = largeTitle && process.env.EXPO_OS === 'ios';

  return {
    headerShown: true,
    headerBackButtonDisplayMode: 'minimal' as const,
    headerLargeTitleEnabled: nativeLargeTitle,
    headerLargeTitleStyle: { color: theme.text },
    headerTitleStyle: { color: theme.text },
    headerTransparent: nativeLargeTitle,
    headerLargeTitleShadowVisible: false,
    headerShadowVisible: false,
    headerTintColor: theme.primary,
    ...(nativeLargeTitle ? {} : { headerStyle: { backgroundColor: theme.background } }),
    contentStyle: { backgroundColor: theme.background },
    scrollEdgeEffects: { top: 'automatic', bottom: 'automatic' } as const,
  };
}
