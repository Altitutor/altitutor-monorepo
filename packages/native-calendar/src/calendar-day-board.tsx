import { useEffect, useMemo, useState, type ComponentType } from 'react';
import { AppState, Pressable, StyleSheet, Text, View, useWindowDimensions, type TextStyle } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  clamp,
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { useCalendarClocks, useCalendarTheme } from './calendar-theme';
import { withHaptic } from './calendar-haptics';

import {
  calendarDateKey,
  calendarMinutes,
  shiftCalendarDay,
  calendarDayNumber,
  calendarItemMinutes,
  calendarTime,
  calendarTimeRange,
  calendarVenueTime,
  layoutDayEvents,
  visibleCalendarDays,
  type CalendarItem,
  type CalendarSpan,
} from './calendar-model';
import { useCalendarPager, useCalendarPageStyle } from './calendar-pager';

const TIME_RAIL_WIDTH = 52;
const DEFAULT_HOUR_HEIGHT = 72;
const MIN_EVENT_HEIGHT = 34;
const MIN_EVENT_WIDTH = 22;
const GRID_INSET = 10;
const FOOTER_SPACE = 95;
const MINUTE_MS = 60_000;
const hours = Array.from({ length: 25 }, (_, hour) => hour);
export type CalendarJump = { key: number; minute: number };

export type CalendarChoiceMenu = ComponentType<{
  title: string;
  visible: boolean;
  onClose: () => void;
  choices: { id?: string; label: string; selected?: boolean; onPress: () => void }[];
}>;

function useCalendarNow() {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    function update() {
      clearTimeout(timer);
      const time = new Date();
      setNow(time);
      timer = setTimeout(update, MINUTE_MS - (time.getTime() % MINUTE_MS));
    }

    update();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') update();
      else clearTimeout(timer);
    });
    return () => {
      subscription.remove();
      clearTimeout(timer);
    };
  }, []);

  return now;
}

export function DayBoard({
  anchor,
  span,
  items,
  jump,
  loading,
  onOpen,
  onShift,
  choiceMenu: ChoiceMenu,
}: {
  anchor: Date;
  span: CalendarSpan;
  items: CalendarItem[];
  jump: CalendarJump;
  loading: boolean;
  onOpen: (item: CalendarItem) => void;
  onShift: (days: number) => void;
  choiceMenu: CalendarChoiceMenu;
}) {
  const theme = useCalendarTheme();
  const clocks = useCalendarClocks();
  const { timezone } = clocks;
  const dayNames = new Intl.DateTimeFormat('en-AU', { timeZone: timezone, weekday: 'short' });
  const dayDescription = new Intl.DateTimeFormat('en-AU', { timeZone: timezone, dateStyle: 'full' });
  const { width: windowWidth } = useWindowDimensions();
  const [boardWidth, setBoardWidth] = useState(0);
  const width = boardWidth || windowWidth;
  const columnWidth = Math.max(1, (width - TIME_RAIL_WIDTH) / span);
  const step = span === 7 ? 7 : 1;
  const first = visibleCalendarDays(anchor, span, timezone)[0];
  const index = calendarDayNumber(first, timezone);
  const now = useCalendarNow();
  const today = calendarDateKey(now, timezone);
  const firstTime = first.getTime();
  const days = useMemo(() => {
    const start = new Date(firstTime);
    return Array.from({ length: span + step * 2 }, (_, offset) => {
      const date = shiftCalendarDay(start, offset - step, timezone);
      return { date, key: calendarDateKey(date, timezone), visible: offset >= step && offset < step + span };
    });
  }, [firstTime, span, step, timezone]);
  const eventsByDay = useMemo(() => new Map(days.map(({ key }) => [
    key,
    items.flatMap((item) => {
      const minutes = calendarItemMinutes(item, key, timezone);
      return minutes ? [{ item, ...minutes, id: item.id }] : [];
    }),
  ])), [days, items, timezone]);

  const { createPan, position } = useCalendarPager(index, step, columnWidth * step, onShift);
  const datesStyle = useCalendarPageStyle(position, index, step, columnWidth * step);
  const columnsStyle = useCalendarPageStyle(position, index, step, columnWidth * step);
  const scroller = useAnimatedRef<Animated.ScrollView>();
  const hourHeight = useSharedValue(DEFAULT_HOUR_HEIGHT);
  const [layoutHourHeight, setLayoutHourHeight] = useState(DEFAULT_HOUR_HEIGHT);
  const [overflowItems, setOverflowItems] = useState<CalendarItem[]>([]);
  const viewportHeight = useSharedValue(0);
  const scrollY = useSharedValue(0);
  const jumpTarget = useSharedValue(jump);
  const pinchHeight = useSharedValue(DEFAULT_HOUR_HEIGHT);
  const pinchHour = useSharedValue(0);
  const zoomOffset = useSharedValue<number | null>(null);

  useEffect(() => {
    jumpTarget.set(jump);
  }, [jump, jumpTarget]);

  useAnimatedReaction(
    () => ({ jump: jumpTarget.get(), viewport: viewportHeight.get() }),
    (current, previous) => {
      if (current.viewport <= 0) return;
      if (!previous?.viewport || current.jump.key !== previous.jump.key) {
        scrollTo(scroller, 0, Math.max(0, current.jump.minute / 60 - 1) * hourHeight.get(), false);
      }
    },
  );
  useAnimatedReaction(
    () => zoomOffset.get(),
    (offset) => {
      if (offset != null) scrollTo(scroller, 0, offset, false);
    },
  );

  const onScroll = useAnimatedScrollHandler((event) => {
    scrollY.set(event.contentOffset.y);
  });
  const pinch = Gesture.Pinch()
    .onStart((event) => {
      pinchHeight.set(hourHeight.get());
      pinchHour.set((scrollY.get() + event.focalY - GRID_INSET) / hourHeight.get());
    })
    .onUpdate((event) => {
      const nextHeight = clamp(pinchHeight.get() * event.scale, 44, 128);
      hourHeight.set(nextHeight);
      const offset = pinchHour.get() * nextHeight + GRID_INSET - event.focalY;
      zoomOffset.set(Math.max(0, offset));
    })
    .onFinalize(() => {
      zoomOffset.set(null);
      scheduleOnRN(setLayoutHourHeight, hourHeight.get());
    });
  const gridGesture = Gesture.Simultaneous(createPan(), pinch, Gesture.Native());
  const gridStyle = useAnimatedStyle(() => ({ height: 24 * hourHeight.get() + GRID_INSET + MIN_EVENT_HEIGHT }));

  return (
    <View style={styles.fill} onLayout={({ nativeEvent: { layout } }) => {
      viewportHeight.set(layout.height);
      setBoardWidth(layout.width);
    }}>
      {span === 7 ? (
        <GestureDetector gesture={createPan()} touchAction="pan-y">
          <View style={[styles.dates, { paddingLeft: TIME_RAIL_WIDTH, borderColor: theme.border, backgroundColor: theme.background }]}>
            <View style={{ overflow: 'hidden' }}>
              <Animated.View style={[styles.datesRow, datesStyle]}>
                {days.map(({ date, key, visible }) => (
                  <View
                    key={key}
                    accessibilityElementsHidden={!visible}
                    importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
                    accessibilityLabel={dayDescription.format(date)}
                    accessible
                    style={{ width: columnWidth, alignItems: 'center', gap: 2 }}>
                    <Text style={{ color: theme.textSecondary, fontSize: 10 }}>{dayNames.format(date)}</Text>
                    <View style={[styles.dateMarker, key === today && { backgroundColor: theme.primary }]}>
                      <Text style={{ color: key === today ? theme.backgroundElement : theme.text, fontWeight: '600', fontVariant: ['tabular-nums'] }}>
                        {Number(key.slice(8))}
                      </Text>
                    </View>
                  </View>
                ))}
              </Animated.View>
            </View>
          </View>
        </GestureDetector>
      ) : null}
      <GestureDetector gesture={gridGesture} touchAction="pan-y">
        <Animated.ScrollView
          ref={scroller}
          style={styles.fill}
          onScroll={onScroll}
          scrollEventThrottle={16}
          directionalLockEnabled
          contentContainerStyle={{ paddingBottom: FOOTER_SPACE }}
          contentInsetAdjustmentBehavior="never">
          <Animated.View style={[styles.grid, gridStyle]}>
            <View style={StyleSheet.absoluteFill} pointerEvents="none" importantForAccessibility="no-hide-descendants">
              {hours.map((hour) => <HourLine key={hour} hour={hour} hourHeight={hourHeight} />)}
            </View>
            <View style={[styles.viewport, { marginLeft: TIME_RAIL_WIDTH }]}>
              <Animated.View style={[styles.columns, columnsStyle]}>
                {days.map(({ key, visible }) => (
                  <DayColumn
                    key={key}
                    hourHeight={hourHeight}
                    layoutHourHeight={layoutHourHeight}
                    visible={visible}
                    width={columnWidth}
                    compact={span === 7}
                    items={eventsByDay.get(key) ?? []}
                    now={key === today ? now : null}
                    onOpen={onOpen}
                    onOpenOverflow={setOverflowItems}
                  />
                ))}
              </Animated.View>
            </View>
            {loading ? <GridSkeleton minute={jump.minute} hourHeight={hourHeight} columnWidth={columnWidth} /> : null}
          </Animated.View>
        </Animated.ScrollView>
      </GestureDetector>
      <ChoiceMenu
        title="Calendar events"
        visible={overflowItems.length > 0}
        onClose={() => setOverflowItems([])}
        choices={overflowItems.map((item) => ({
          id: item.id,
          label: `${[calendarTimeRange(item, timezone), calendarVenueTime(item, clocks), item.title].filter(Boolean).join(" · ")}`,
          onPress: () => onOpen(item),
        }))}
      />
    </View>
  );
}

function HourLine({ hour, hourHeight }: { hour: number; hourHeight: SharedValue<number> }) {
  const theme = useCalendarTheme();
  const position = useAnimatedStyle(() => ({
    transform: [{ translateY: GRID_INSET + hour * hourHeight.get() }],
  }));
  return (
    <Animated.View style={[styles.hour, position]}>
      <Text style={[styles.hourLabel, { color: theme.textSecondary }]}>
        {`${hour % 12 || 12} ${hour >= 12 && hour < 24 ? 'PM' : 'AM'}`}
      </Text>
      <View style={[styles.hourRule, { backgroundColor: theme.border }]} />
    </Animated.View>
  );
}

function GridSkeleton({ minute, hourHeight, columnWidth }: {
  minute: number;
  hourHeight: SharedValue<number>;
  columnWidth: number;
}) {
  const theme = useCalendarTheme();
  const startHour = Math.min(21, Math.max(1, Math.floor(minute / 60)));
  const position = useAnimatedStyle(() => ({
    transform: [{ translateY: GRID_INSET + startHour * hourHeight.get() }],
  }));
  return (
    <Animated.View
      accessibilityLabel="Loading calendar"
      accessibilityRole="progressbar"
      accessible
      pointerEvents="none"
      style={[styles.gridSkeleton, position, { width: Math.max(8, columnWidth - 14) }]}>
      <View style={[styles.skeletonBlock, { backgroundColor: theme.backgroundSelected }]} />
      <View style={[styles.skeletonBlock, { width: '72%', backgroundColor: theme.backgroundSelected }]} />
    </Animated.View>
  );
}

function DayColumn({ hourHeight, layoutHourHeight, width, items: events, compact, visible, now, onOpen, onOpenOverflow }: {
  hourHeight: SharedValue<number>;
  layoutHourHeight: number;
  width: number;
  items: { item: CalendarItem; startMin: number; endMin: number; id: string }[];
  compact: boolean;
  visible: boolean;
  now: Date | null;
  onOpen: (item: CalendarItem) => void;
  onOpenOverflow: (items: CalendarItem[]) => void;
}) {
  const theme = useCalendarTheme();
  const minimumMinutes = MIN_EVENT_HEIGHT * 60 / layoutHourHeight;
  const footprints = events.map(({ id, startMin, endMin }) => ({
    id, startMin, endMin: Math.max(endMin, startMin + minimumMinutes),
  }));
  const positions = new Map(layoutDayEvents(footprints).map((placement) => [placement.id, placement]));
  const overflow = new Map<number, typeof events>();
  for (const event of events) {
    const place = positions.get(event.id);
    if (!place || (width - 2) / place.columns - 2 >= MIN_EVENT_WIDTH) continue;
    const group = overflow.get(place.cluster) ?? [];
    group.push(event);
    overflow.set(place.cluster, group);
  }
  return (
    <View
      accessibilityElementsHidden={!visible}
      importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
      style={{ width, borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: theme.border }}>
      {events.map(({ item, startMin, endMin }) => {
        const place = positions.get(item.id);
        if (!place) return null;
        const group = overflow.get(place.cluster);
        if (group) {
          if (group[0].id !== item.id) return null;
          return (
            <OverflowEvent
              key={item.id}
              count={group.length}
              startMin={Math.min(...group.map((event) => event.startMin))}
              endMin={Math.max(...group.map((event) => event.endMin))}
              hourHeight={hourHeight}
              onPress={() => onOpenOverflow(group.map((event) => event.item))}
            />
          );
        }
        const slotWidth = (width - 2) / place.columns;
        return (
          <GridEvent
            key={item.id}
            item={item}
            startMin={startMin}
            endMin={endMin}
            left={1 + slotWidth * place.column}
            width={Math.max(1, slotWidth - 2)}
            hourHeight={hourHeight}
            compact={compact || slotWidth < 65}
            onOpen={onOpen}
          />
        );
      })}
      {now ? <CurrentTimeLine now={now} hourHeight={hourHeight} /> : null}
    </View>
  );
}

function CurrentTimeLine({ now, hourHeight }: { now: Date; hourHeight: SharedValue<number> }) {
  const { danger } = useCalendarTheme();
  const { timezone } = useCalendarClocks();
  const minute = calendarMinutes(now, timezone);
  const position = useAnimatedStyle(() => ({
    transform: [{ translateY: GRID_INSET + minute * hourHeight.get() / 60 }],
  }));

  return (
    <Animated.View
      accessible
      accessibilityLabel={`Current time, ${calendarTime(now.toISOString(), timezone)}`}
      pointerEvents="none"
      style={[styles.currentTimeMarker, position]}>
      <View style={[styles.currentTimeDot, { backgroundColor: danger }]} />
      <View style={[styles.currentTimeRule, { backgroundColor: danger }]} />
    </Animated.View>
  );
}

function OverflowEvent({ count, startMin, endMin, hourHeight, onPress }: {
  count: number;
  startMin: number;
  endMin: number;
  hourHeight: SharedValue<number>;
  onPress: () => void;
}) {
  const theme = useCalendarTheme();
  const position = useAnimatedStyle(() => {
    const hour = hourHeight.get();
    return {
      transform: [{ translateY: GRID_INSET + startMin * hour / 60 }],
      height: Math.max(MIN_EVENT_HEIGHT, (endMin - startMin) * hour / 60 - 2),
    };
  });
  return (
    <Animated.View style={[styles.eventPosition, position, { left: 1, right: 1 }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Show ${count} calendar events`}
        onPress={withHaptic(onPress)}
        style={[styles.event, { backgroundColor: theme.backgroundSelected, borderLeftColor: theme.accent, alignItems: 'center', justifyContent: 'center' }]}>
        <Text style={{ color: theme.text, fontSize: 11, fontWeight: '700' }}>{`+${count}`}</Text>
      </Pressable>
    </Animated.View>
  );
}

function GridEvent({ item, startMin, endMin, left, width, hourHeight, compact, onOpen }: {
  item: CalendarItem;
  startMin: number;
  endMin: number;
  left: number;
  width: number;
  hourHeight: SharedValue<number>;
  compact: boolean;
  onOpen: (item: CalendarItem) => void;
}) {
  const theme = useCalendarTheme();
  const clocks = useCalendarClocks();
  const { timezone } = clocks;
  const venue = calendarVenueTime(item, clocks);
  const position = useAnimatedStyle(() => {
    const hour = hourHeight.get();
    const top = GRID_INSET + startMin * hour / 60;
    return {
      transform: [{ translateY: top }],
      height: Math.max(venue ? 39 : MIN_EVENT_HEIGHT, (endMin - startMin) * hour / 60 - 2),
    };
  });
  const color = item.color ?? theme.accent;
  const fontSize = compact ? 9 : 11;
  const timeStyle: TextStyle = { color: theme.textSecondary, fontSize, lineHeight: fontSize + 2, fontVariant: ['tabular-nums'] };
  const narrow = width < 34;
  const formatTime = (value: string) => narrow ? numericalTime(value, timezone) : compact ? shortTime(value, timezone) : calendarTime(value, timezone);
  const ends = item.end ? formatTime(item.end) : null;
  const starts = formatTime(item.start);
  return (
    <Animated.View style={[styles.eventPosition, position, { left, width }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${item.title}, ${[calendarTimeRange(item, timezone), venue].filter(Boolean).join(", ")}${item.cancelled ? `, ${item.cancelledLabel ?? 'Cancelled'}` : ''}`}
        onPress={withHaptic(() => onOpen(item))}
        style={[
          styles.event,
          { backgroundColor: theme.backgroundSelected, borderLeftColor: color, paddingHorizontal: narrow ? 0 : compact ? 2 : 5 },
          item.cancelled && styles.cancelled,
        ]}>
        {compact && !venue ? (
          <>
            <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.65} style={timeStyle}>{starts}</Text>
            {ends ? <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.65} style={timeStyle}>{ends}</Text> : null}
          </>
        ) : (
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.65} style={timeStyle}>{ends ? `${starts} – ${ends}` : starts}</Text>
        )}
        {venue ? <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.65} style={timeStyle}>{compact ? `Venue ${shortTime(item.start, clocks.venueTimezone)}` : venue}</Text> : null}
        <Text
          numberOfLines={2}
          style={{ color: theme.text, fontSize: compact ? 10 : 12, fontWeight: '700', textDecorationLine: item.cancelled ? 'line-through' : 'none' }}>
          {item.title}
        </Text>
      </Pressable>
    </Animated.View>
  );
}

function numericalTime(value: string, timezone: string) {
  const minutes = calendarMinutes(new Date(value), timezone);
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
}

function shortTime(value: string, timezone: string) {
  return calendarTime(value, timezone).replace(/\s*(a|p)\.?m\.?$/i, (_match, half: string) => half.toLowerCase());
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  dates: { borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 4 },
  dateMarker: { borderRadius: 13, minWidth: 26, minHeight: 26, alignItems: 'center', justifyContent: 'center' },
  datesRow: { flexDirection: 'row', alignSelf: 'flex-start' },
  grid: { flexDirection: 'row' },
  columns: { flexDirection: 'row', flex: 1, alignSelf: 'flex-start', height: '100%' },
  viewport: { flex: 1, overflow: 'hidden' },
  hour: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row' },
  hourLabel: { width: TIME_RAIL_WIDTH, marginTop: -8, height: 16, fontSize: 10, textAlign: 'right', paddingRight: 6 },
  hourRule: { position: 'absolute', top: 0, right: 0, left: TIME_RAIL_WIDTH, height: StyleSheet.hairlineWidth },
  currentTimeMarker: { position: 'absolute', top: -4, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', zIndex: 1 },
  currentTimeDot: { width: 8, height: 8, borderRadius: 4 },
  currentTimeRule: { flex: 1, height: 2 },
  gridSkeleton: { position: 'absolute', top: 0, left: TIME_RAIL_WIDTH + 7, gap: 20 },
  skeletonBlock: { height: 42, borderRadius: 8 },
  eventPosition: { position: 'absolute', top: 0 },
  event: { flex: 1, borderRadius: 6, borderCurve: 'continuous', borderLeftWidth: 3, paddingVertical: 2, overflow: 'hidden' },
  cancelled: { opacity: 0.55 },
});
