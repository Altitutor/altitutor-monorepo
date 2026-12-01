import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { HeaderActions } from '@/components/header-actions';
import { ErrorBlock } from '@/components/student-ui';
import { DayBoard, type CalendarJump } from '@/features/classes/calendar-day-board';
import { INTERVIEWS_CALENDAR_ID, MEETINGS_CALENDAR_ID, sessionCalendarId, useCalendarFilters } from '@/features/classes/calendar-filters';
import { addAdelaideDays, adelaideMinutes, parseCalendarDate, sessionIsCancelled, startOfAdelaideWeek, type CalendarItem, type CalendarSpan } from '@/features/classes/calendar-model';
import { SessionList, WeekStrip } from '@/features/classes/class-calendar';
import { startOfAdelaideDay } from '@/features/dashboard/timetable';
import { useCalendarInterviews } from '@/features/sessions/interview-calendar';
import { sessionDisplayTitle } from '@/features/sessions/session-display';
import { useCalendarSessions, useSessionDetail } from '@/hooks/use-student-data';
import { useTheme } from '@/hooks/use-theme';
import { withHaptic } from '@/lib/haptics';

type CalendarMode = CalendarSpan | 'list';

const modes: { id: CalendarMode; label: string }[] = [
  { id: 1, label: '1 day' },
  { id: 3, label: '3 days' },
  { id: 7, label: 'Week' },
  { id: 'list', label: 'List' },
];
const monthLabel = new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Adelaide', month: 'long', year: 'numeric' });
const DEFAULT_MINUTE = 9 * 60;

export default function ClassesScreen() {
  const router = useRouter();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { date, sessionId, notificationKey, cancelled } = useLocalSearchParams<{ date?: string; sessionId?: string; notificationKey?: string; cancelled?: string }>();
  const { hidden, reveal } = useCalendarFilters();
  const [mode, setMode] = useState<CalendarMode>(1);
  const [anchor, setAnchor] = useState(() => parseCalendarDate(date) ?? new Date());
  const [agendaWindow, setAgendaWindow] = useState({ earlier: 0, later: 0 });
  const [jump, setJump] = useState<CalendarJump>({ key: 0, minute: DEFAULT_MINUTE });
  const [sessionToOpen, setSessionToOpen] = useState<{ id: string; cancelledAt?: string } | null>(null);
  const lastLink = useRef<string | null>(null);
  const linkedSession = useSessionDetail(sessionId ?? '');
  const weekStart = startOfAdelaideWeek(anchor).toISOString();
  const earlierDays = mode === 'list' ? agendaWindow.earlier : 0;
  const laterDays = mode === 'list' ? agendaWindow.later : 0;
  const range = useMemo(() => {
    const monday = new Date(weekStart);
    return {
      from: startOfAdelaideDay(addAdelaideDays(monday, -21 - earlierDays)).toISOString(),
      to: startOfAdelaideDay(addAdelaideDays(monday, 42 + laterDays)).toISOString(),
    };
  }, [earlierDays, laterDays, weekStart]);
  const sessions = useCalendarSessions(range.from, range.to);
  const interviews = useCalendarInterviews(range.from, range.to);
  const items = useMemo<CalendarItem[]>(() => {
    const sessionItems = (sessions.data ?? []).flatMap((session): CalendarItem[] => {
      if (!session.session_id || !session.start_at) return [];
      const calendarId = sessionCalendarId(session);
      if (hidden.has(calendarId)) return [];
      const meeting = calendarId === MEETINGS_CALENDAR_ID;
      return [{
        id: session.session_id,
        title: sessionDisplayTitle(session),
        start: session.start_at,
        end: session.end_at,
        color: meeting ? theme.success : session.subject_color,
        cancelled: sessionIsCancelled(session),
        classId: session.class_id,
        kind: meeting ? 'meeting' : 'session',
      }];
    });
    return hidden.has(INTERVIEWS_CALENDAR_ID) ? sessionItems : [...sessionItems, ...interviews.items];
  }, [hidden, interviews.items, sessions.data, theme.success]);

  const moveTo = useCallback((day: Date, minute: number) => {
    setAnchor(day);
    setAgendaWindow({ earlier: 0, later: 0 });
    setJump((current) => ({ key: current.key + 1, minute }));
  }, []);
  const shift = useCallback((days: number) => setAnchor((current) => addAdelaideDays(current, days)), []);
  const showToday = () => {
    const now = new Date();
    moveTo(now, adelaideMinutes(now));
  };

  useEffect(() => {
    if (!date && !sessionId) return;
    if (sessionId && linkedSession.isPending) return;
    const key = JSON.stringify([notificationKey, date, sessionId]);
    if (lastLink.current === key) return;
    lastLink.current = key;

    const start = parseCalendarDate(linkedSession.data?.start_at ?? undefined);
    const day = start ?? parseCalendarDate(date);
    if (day) moveTo(day, start ? adelaideMinutes(start) : DEFAULT_MINUTE);
    if (linkedSession.data) reveal(sessionCalendarId(linkedSession.data));
    if (sessionId) setSessionToOpen({ id: sessionId, cancelledAt: cancelled === 'true' ? date : undefined });
  }, [cancelled, date, linkedSession.data, linkedSession.isPending, moveTo, notificationKey, reveal, sessionId]);

  const openSession = useCallback((id: string, cancelledAt?: string) => {
    router.push({ pathname: '/session/[sessionId]', params: { sessionId: id, cancelledAt } });
  }, [router]);

  useFocusEffect(useCallback(() => {
    if (!sessionToOpen) return;
    const frame = requestAnimationFrame(() => {
      setSessionToOpen(null);
      openSession(sessionToOpen.id, sessionToOpen.cancelledAt);
    });
    return () => cancelAnimationFrame(frame);
  }, [openSession, sessionToOpen]));

  function openEvent(item: CalendarItem) {
    if (item.kind === 'interview') {
      router.push({ pathname: '/interview/[interviewId]', params: { interviewId: item.id } });
    } else {
      openSession(item.id);
    }
  }

  const loading = sessions.isPending && !sessions.data;
  const error = sessions.error ?? interviews.error;
  const page = mode === 7 ? 7 : 1;
  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <HeaderActions viewMenu={modes.map((item) => ({
        label: item.label,
        selected: item.id === mode,
        onPress: () => {
          if (item.id === mode) return;
          if (item.id === 'list') showToday();
          setMode(item.id);
        },
      }))} />
      {error ? <ErrorBlock message={error.message} /> : null}
      {mode === 'list' ? (
        <SessionList
          anchor={anchor}
          jumpKey={jump.key}
          items={items}
          loading={loading}
          onOpen={openEvent}
          loadingRange={sessions.isFetching}
          onLoadEarlier={() => setAgendaWindow((window) => ({ ...window, earlier: window.earlier + 28 }))}
          onLoadLater={() => setAgendaWindow((window) => ({ ...window, later: window.later + 28 }))}
        />
      ) : (
        <>
          <View style={styles.dayNavigation}>
            <Text accessibilityRole="header" style={{ color: theme.text, fontSize: 17, fontWeight: '700', flex: 1 }}>
              {monthLabel.format(anchor)}
            </Text>
            <Pressable accessibilityRole="button" accessibilityLabel={mode === 7 ? 'Previous week' : 'Previous day'} onPress={withHaptic(() => shift(-page))} style={styles.arrow}>
              <Text style={{ color: theme.primary, fontSize: 24 }}>‹</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={mode === 7 ? 'Next week' : 'Next day'} onPress={withHaptic(() => shift(page))} style={styles.arrow}>
              <Text style={{ color: theme.primary, fontSize: 24 }}>›</Text>
            </Pressable>
          </View>
          {mode === 7 ? null : <WeekStrip anchor={anchor} span={mode} onSelect={setAnchor} />}
          <DayBoard anchor={anchor} span={mode} items={items} jump={jump} loading={loading} onOpen={openEvent} onShift={shift} />
        </>
      )}
      <View pointerEvents="box-none" style={[styles.footer, { bottom: Math.max(12, insets.bottom + 8) }]}>
        <FloatingAction label="Today" onPress={showToday} />
        <FloatingAction
          label="Classes"
          onPress={() => router.push({ pathname: '/(tabs)/classes/calendar-filters', params: { interviews: String(interviews.hasInterviews) } })}
        />
      </View>
    </View>
  );
}

function FloatingAction({ label, onPress }: { label: string; onPress: () => void }) {
  const theme = useTheme();
  const button = (
    <Pressable
      accessibilityRole="button"
      onPress={withHaptic(onPress)}
      style={({ pressed }) => [styles.floatingButton, { opacity: pressed ? 0.7 : 1 }]}>
      <Text style={{ color: theme.primary, fontSize: 15, fontWeight: '700' }}>{label}</Text>
    </Pressable>
  );
  if (process.env.EXPO_OS === 'ios' && isLiquidGlassAvailable()) {
    return <GlassView isInteractive style={styles.glass}>{button}</GlassView>;
  }
  return <View style={[styles.glass, { backgroundColor: theme.backgroundElement, borderColor: theme.border, borderWidth: StyleSheet.hairlineWidth }]}>{button}</View>;
}

const styles = StyleSheet.create({
  dayNavigation: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16 },
  arrow: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  footer: { position: 'absolute', left: 16, right: 16, flexDirection: 'row', justifyContent: 'space-between' },
  glass: { borderRadius: 24 },
  floatingButton: { minHeight: 46, minWidth: 64, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 15 },
});
