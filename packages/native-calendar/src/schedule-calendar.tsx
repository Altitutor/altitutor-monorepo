import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DayBoard, type CalendarChoiceMenu, type CalendarJump } from './calendar-day-board';
import { withHaptic } from './calendar-haptics';
import type { CalendarClocks, CalendarItem, CalendarMode } from './calendar-model';
import { CalendarThemeProvider, useCalendarClocks, useCalendarTheme, type CalendarTheme } from './calendar-theme';
import { SessionList, WeekStrip } from './class-calendar';

type CalendarProps = {
  anchor: Date;
  mode: CalendarMode;
  items: CalendarItem[];
  jump: CalendarJump;
  loading: boolean;
  loadingRange: boolean;
  choiceMenu: CalendarChoiceMenu;
  onOpen: (item: CalendarItem) => void;
  onShift: (days: number) => void;
  onSelectDay: (date: Date) => void;
  onLoadEarlier: () => void;
  onLoadLater: () => void;
  onToday: () => void;
  onFilters: () => void;
};

export function ScheduleCalendar({ theme, clocks, ...props }: CalendarProps & { theme: CalendarTheme; clocks?: CalendarClocks }) {
  return (
    <CalendarThemeProvider theme={theme} clocks={clocks}>
      <CalendarContent {...props} />
    </CalendarThemeProvider>
  );
}

function CalendarContent({
  anchor, mode, items, jump, loading, loadingRange, choiceMenu, onOpen, onShift,
  onSelectDay, onLoadEarlier, onLoadLater, onToday, onFilters,
}: CalendarProps) {
  const theme = useCalendarTheme();
  const { timezone } = useCalendarClocks();
  const monthLabel = new Intl.DateTimeFormat('en-AU', { timeZone: timezone, month: 'long', year: 'numeric' });
  const insets = useSafeAreaInsets();
  const page = mode === 7 ? 7 : 1;

  return (
    <View style={{ flex: 1 }}>
      {mode === 'list' ? (
        <SessionList
          anchor={anchor}
          jumpKey={jump.key}
          items={items}
          loading={loading}
          onOpen={onOpen}
          loadingRange={loadingRange}
          onLoadEarlier={onLoadEarlier}
          onLoadLater={onLoadLater}
        />
      ) : (
        <>
          <View style={styles.dayNavigation}>
            <Text accessibilityRole="header" style={{ color: theme.text, fontSize: 17, fontWeight: '700', flex: 1 }}>
              {monthLabel.format(anchor)}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={mode === 7 ? 'Previous week' : 'Previous day'}
              onPress={withHaptic(() => onShift(-page))}
              style={styles.arrow}>
              <Text style={{ color: theme.primary, fontSize: 24 }}>‹</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={mode === 7 ? 'Next week' : 'Next day'}
              onPress={withHaptic(() => onShift(page))}
              style={styles.arrow}>
              <Text style={{ color: theme.primary, fontSize: 24 }}>›</Text>
            </Pressable>
          </View>
          {mode === 7 ? null : <WeekStrip anchor={anchor} span={mode} onSelect={onSelectDay} />}
          <DayBoard
            anchor={anchor}
            span={mode}
            items={items}
            jump={jump}
            loading={loading}
            onOpen={onOpen}
            onShift={onShift}
            choiceMenu={choiceMenu}
          />
        </>
      )}
      <View pointerEvents="box-none" style={[styles.footer, { bottom: Math.max(12, insets.bottom + 8) }]}>
        <FloatingAction label="Today" onPress={onToday} />
        <FloatingAction label="Classes" onPress={onFilters} />
      </View>
    </View>
  );
}

function FloatingAction({ label, onPress }: { label: string; onPress: () => void }) {
  const theme = useCalendarTheme();
  const button = (
    <Pressable
      accessibilityRole="button"
      onPress={withHaptic(onPress)}
      style={({ pressed }) => [styles.floatingButton, { opacity: pressed ? 0.7 : 1 }]}>
      <Text style={{ color: theme.primary, fontSize: 15, fontWeight: '700' }}>{label}</Text>
    </Pressable>
  );
  if (Platform.OS === 'ios' && isLiquidGlassAvailable()) {
    return <GlassView isInteractive style={styles.glass}>{button}</GlassView>;
  }
  return (
    <View style={[styles.glass, { backgroundColor: theme.backgroundElement, borderColor: theme.border, borderWidth: StyleSheet.hairlineWidth }]}>
      {button}
    </View>
  );
}

const styles = StyleSheet.create({
  dayNavigation: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16 },
  arrow: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  footer: { position: 'absolute', left: 16, right: 16, flexDirection: 'row', justifyContent: 'space-between' },
  glass: { borderRadius: 24 },
  floatingButton: { minHeight: 46, minWidth: 64, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 15 },
});
