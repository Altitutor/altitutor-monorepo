import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated from 'react-native-reanimated';

import { useCalendarClocks, useCalendarTheme } from './calendar-theme';
import { withHaptic } from './calendar-haptics';

import {
  calendarDateKey,
  shiftCalendarDay,
  calendarDayNumber,
  calendarTimeRange,
  calendarVenueTime,
  calendarWeekStripDays,
  parseCalendarDate,
  type CalendarItem,
} from './calendar-model';
import { useCalendarPager, useCalendarPageStyle } from './calendar-pager';

export function WeekStrip({ anchor, span, onSelect }: {
  anchor: Date;
  span: 1 | 3;
  onSelect: (date: Date) => void;
}) {
  const theme = useCalendarTheme();
  const { timezone } = useCalendarClocks();
  const fullDate = new Intl.DateTimeFormat('en-AU', { timeZone: timezone, dateStyle: 'full' });
  const narrowWeekday = new Intl.DateTimeFormat('en-AU', { timeZone: timezone, weekday: 'narrow' });
  const { width } = useWindowDimensions();
  const index = calendarDayNumber(anchor, timezone);
  const { createPan, position } = useCalendarPager(index, 7, width, (days) => onSelect(shiftCalendarDay(anchor, days, timezone)));
  const pageStyle = useCalendarPageStyle(position, index, 7, width);
  const today = calendarDateKey(new Date(), timezone);

  return (
    <GestureDetector gesture={createPan()} touchAction="pan-y">
      <View style={{ overflow: 'hidden', borderBottomColor: theme.border, borderBottomWidth: StyleSheet.hairlineWidth }}>
        <Animated.View style={[styles.weekPages, pageStyle]}>
          {[-7, 0, 7].map((offset) => {
            const selectedDate = shiftCalendarDay(anchor, offset, timezone);
            const selected = calendarDayNumber(selectedDate, timezone);
            return (
              <View
                key={offset}
                accessibilityElementsHidden={offset !== 0}
                importantForAccessibility={offset === 0 ? 'auto' : 'no-hide-descendants'}
                style={[styles.week, { width }]}>
                {calendarWeekStripDays(selectedDate, span, timezone).map((date) => {
                  const key = calendarDateKey(date, timezone);
                  const selectionOffset = calendarDayNumber(date, timezone) - selected;
                  const selectedDay = selectionOffset >= 0 && selectionOffset < span;
                  const first = selectionOffset === 0;
                  const last = selectionOffset === span - 1;
                  return (
                    <Pressable
                      key={key}
                      accessibilityRole="button"
                      accessibilityLabel={fullDate.format(date)}
                      accessibilityState={{ selected: selectedDay }}
                      onPress={withHaptic(() => onSelect(date))}
                      style={styles.weekDay}>
                      <Text style={{ color: theme.textSecondary, fontSize: 11, fontWeight: '600' }}>{narrowWeekday.format(date)}</Text>
                      <View style={styles.weekMarkerRow}>
                        {selectedDay && span > 1 ? <View style={[
                          styles.weekSelection,
                          {
                            backgroundColor: theme.backgroundSelected,
                            left: first ? '50%' : 0,
                            right: last ? '15%' : 0,
                            borderTopRightRadius: last ? 15 : 0,
                            borderBottomRightRadius: last ? 15 : 0,
                          },
                        ]} /> : null}
                        <View style={[styles.weekMarker, first && { backgroundColor: theme.primary }]}>
                          <Text style={{
                            color: first ? theme.backgroundElement : key === today ? theme.danger : theme.text,
                            fontSize: 16,
                            fontWeight: selectedDay ? '700' : '500',
                            fontVariant: ['tabular-nums'],
                          }}>
                            {Number(key.slice(8))}
                          </Text>
                        </View>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            );
          })}
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

export function SessionList({ anchor, jumpKey, items, loading, onOpen, loadingRange, onLoadEarlier, onLoadLater }: {
  anchor: Date;
  jumpKey: number;
  items: CalendarItem[];
  loading: boolean;
  onOpen: (item: CalendarItem) => void;
  loadingRange: boolean;
  onLoadEarlier: () => void;
  onLoadLater: () => void;
}) {
  const theme = useCalendarTheme();
  const clocks = useCalendarClocks();
  const { timezone } = clocks;
  const fullDate = new Intl.DateTimeFormat('en-AU', { timeZone: timezone, dateStyle: 'full' });
  const scroller = useRef<ScrollView>(null);
  const offsets = useRef(new Map<string, number>());
  const dragStart = useRef<number | null>(null);
  const target = calendarDateKey(anchor, timezone);
  const todo = useRef<string | null>(target);
  const [viewportHeight, setViewportHeight] = useState(0);
  const today = calendarDateKey(new Date(), timezone);
  const groups = useMemo(() => {
    const buckets = new Map<string, CalendarItem[]>([[target, []]]);
    const sorted = [...items].sort((first, second) => Date.parse(first.start) - Date.parse(second.start));
    for (const item of sorted) {
      const key = calendarDateKey(new Date(item.start), timezone);
      const group = buckets.get(key);
      if (group) group.push(item);
      else buckets.set(key, [item]);
    }
    return [...buckets.entries()].sort(([first], [second]) => first.localeCompare(second));
  }, [items, target, timezone]);

  useEffect(() => {
    todo.current = target;
    if (loading) return;
    const frame = requestAnimationFrame(() => {
      const offset = offsets.current.get(target);
      if (offset != null && todo.current === target) {
        scroller.current?.scrollTo({ y: offset, animated: false });
        todo.current = null;
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [jumpKey, loading, target]);

  function extendRange(event: NativeSyntheticEvent<NativeScrollEvent>) {
    const { contentOffset, layoutMeasurement, contentSize } = event.nativeEvent;
    const start = dragStart.current;
    if (start === null || loadingRange) return;
    if (contentOffset.y < start - 10 && contentOffset.y < 104) {
      dragStart.current = null;
      onLoadEarlier();
    } else if (contentOffset.y > start + 10 && contentOffset.y + layoutMeasurement.height > contentSize.height - 120) {
      dragStart.current = null;
      onLoadLater();
    }
  }

  if (loading) return <AgendaSkeleton />;

  const hasRangeControls = Platform.OS !== 'ios';
  const children: ReactNode[] = hasRangeControls ? [
    <RangeControl key="earlier" earlier disabled={loadingRange} onPress={onLoadEarlier} />,
  ] : [];
  const stickyHeaderIndices: number[] = [];
  for (const [key, dayItems] of groups) {
    const past = key < today;
    const active = key === today;
    const date = parseCalendarDate(key, timezone);
    stickyHeaderIndices.push(children.length);
    children.push(
      <View
        key={`${key}-date`}
        onLayout={(event) => {
          const y = event.nativeEvent.layout.y;
          offsets.current.set(key, y);
          if (todo.current === key) {
            todo.current = null;
            scroller.current?.scrollTo({ y, animated: false });
          }
        }}
        style={[styles.agendaHeader, { backgroundColor: theme.background, borderBottomColor: theme.border }]}>
        <Text
          accessibilityRole="header"
          style={{ color: active ? theme.primary : theme.textSecondary, fontSize: 14, fontWeight: active ? '700' : '600' }}>
          {date ? fullDate.format(date) : key}
        </Text>
        {active ? <View style={[styles.agendaTodayDot, { backgroundColor: theme.accent }]} /> : null}
      </View>,
      <View key={`${key}-items`} style={styles.agendaDay}>
        {dayItems.length === 0 ? <Text style={{ color: theme.textSecondary, paddingVertical: 12 }}>No events</Text> : null}
        {dayItems.map((item) => (
          <Pressable
            key={item.id}
            accessibilityRole="button"
            accessibilityLabel={`${item.title}, ${[calendarTimeRange(item, timezone), calendarVenueTime(item, clocks)].filter(Boolean).join(", ")}${item.cancelled ? `, ${item.cancelledLabel ?? 'Cancelled'}` : ''}`}
            onPress={withHaptic(() => onOpen(item))}
            style={[styles.agendaEvent, item.cancelled && { opacity: 0.55 }]}>
            <View style={[styles.agendaDot, { backgroundColor: past ? theme.textSecondary : item.color ?? theme.accent }]} />
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={{
                color: past ? theme.textSecondary : theme.text,
                fontSize: 16,
                fontWeight: '600',
                textDecorationLine: item.cancelled ? 'line-through' : 'none',
              }}>
                {item.title}
              </Text>
              <Text style={{ color: theme.textSecondary, fontSize: 13 }}>{calendarTimeRange(item, timezone)}</Text>
              {clocks.venueTimezone !== timezone && <Text style={{ color: theme.textSecondary, fontSize: 12 }}>{calendarVenueTime(item, clocks)}</Text>}
            </View>
          </Pressable>
        ))}
      </View>,
    );
  }
  if (hasRangeControls) {
    children.push(<RangeControl key="later" disabled={loadingRange} onPress={onLoadLater} />);
  }

  return (
    <ScrollView
      ref={scroller}
      style={{ flex: 1 }}
      maintainVisibleContentPosition={{ minIndexForVisible: hasRangeControls ? 1 : 0 }}
      alwaysBounceVertical
      accessibilityActions={loadingRange ? undefined : [
        { name: 'earlier', label: 'Load earlier dates' },
        { name: 'later', label: 'Load later dates' },
      ]}
      onAccessibilityAction={({ nativeEvent }) => {
        if (loadingRange) return;
        if (nativeEvent.actionName === 'earlier') onLoadEarlier();
        if (nativeEvent.actionName === 'later') onLoadLater();
      }}
      onScrollBeginDrag={({ nativeEvent }) => { dragStart.current = nativeEvent.contentOffset.y; }}
      onScrollEndDrag={extendRange}
      onMomentumScrollEnd={extendRange}
      onLayout={(event) => setViewportHeight(event.nativeEvent.layout.height)}
      contentInsetAdjustmentBehavior="never"
      contentContainerStyle={{ paddingBottom: Math.max(110, viewportHeight - 85) }}
      stickyHeaderIndices={stickyHeaderIndices}>
      {children}
    </ScrollView>
  );
}

function RangeControl({ earlier, disabled, onPress }: {
  earlier?: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const theme = useCalendarTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={earlier ? 'Load earlier dates' : 'Load later dates'}
      disabled={disabled}
      onPress={withHaptic(onPress)}
      style={styles.rangeControl}>
      <Text style={{ color: theme.textSecondary, fontSize: 19, opacity: disabled ? 0.5 : 1 }}>
        {earlier ? '↑' : '↓'}
      </Text>
    </Pressable>
  );
}

function AgendaSkeleton() {
  const theme = useCalendarTheme();
  return (
    <View accessibilityRole="progressbar" accessibilityLabel="Loading calendar" accessible style={{ flex: 1, gap: 24, padding: 18 }}>
      {[0, 1, 2].map((row) => (
        <View key={row} style={{ gap: 8 }}>
          <View style={{ width: 132, height: 15, borderRadius: 6, backgroundColor: theme.backgroundSelected }} />
          <View style={{ width: '100%', height: 46, borderRadius: 8, backgroundColor: theme.backgroundSelected }} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  weekPages: { flexDirection: 'row', alignSelf: 'flex-start' },
  week: { flexDirection: 'row', paddingHorizontal: 8, paddingVertical: 5 },
  weekDay: { flex: 1, alignItems: 'center', gap: 2, minHeight: 44 },
  weekMarkerRow: { width: '100%', alignItems: 'center', justifyContent: 'center', height: 32 },
  weekMarker: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  weekSelection: { position: 'absolute', top: 2, bottom: 2 },
  agendaHeader: { paddingHorizontal: 18, paddingTop: 10, paddingBottom: 8, borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: 'row', alignItems: 'center', gap: 8 },
  agendaTodayDot: { width: 7, height: 7, borderRadius: 4 },
  agendaDay: { paddingHorizontal: 18, paddingVertical: 4 },
  agendaEvent: { flexDirection: 'row', gap: 11, minHeight: 55, alignItems: 'center' },
  agendaDot: { width: 8, height: 8, borderRadius: 4 },
  rangeControl: { alignItems: 'center', justifyContent: 'center', minHeight: 44 },
});
