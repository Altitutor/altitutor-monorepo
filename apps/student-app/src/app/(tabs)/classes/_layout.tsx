import { Stack } from 'expo-router';

import { CalendarFiltersProvider } from '@altitutor/native-calendar';
import { useNativeStackOptions } from '@/hooks/use-native-stack-options';

export default function ClassesLayout() {
  const options = useNativeStackOptions({ largeTitle: false });
  return (
    <CalendarFiltersProvider>
      <Stack screenOptions={options}>
        <Stack.Screen name="index" options={{ title: 'Calendar', headerLargeTitleEnabled: false }} />
        <Stack.Screen name="calendar-filters" options={{
          title: 'Classes',
          presentation: 'formSheet',
          sheetAllowedDetents: [0.55, 1],
          sheetGrabberVisible: true,
          headerLargeTitleEnabled: false,
        }} />
      </Stack>
    </CalendarFiltersProvider>
  );
}
