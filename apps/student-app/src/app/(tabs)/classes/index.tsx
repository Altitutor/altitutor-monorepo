import { INTERVIEWS_CALENDAR_ID, MEETINGS_CALENDAR_ID, ScheduleCalendar, sessionCalendarId, useCalendarFilters, type CalendarJump } from '@altitutor/native-calendar';
import {
  shiftCalendarDay, calendarMinutes, calendarDateRange, calendarViewOptions, parseCalendarDate,
  calendarWeekStart, type CalendarItem, type CalendarMode,
} from '@altitutor/native-calendar/model';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';

import { ChoiceMenu } from '@/components/choice-menu';
import { HeaderActions } from '@/components/header-actions';
import { ErrorBlock } from '@/components/student-ui';
import { sessionIsCancelled } from '@/features/classes/calendar-model';
import { useSchedulingTimezones } from '@/hooks/use-scheduling-timezones';
import { useCalendarInterviews } from '@/features/sessions/interview-calendar';
import { sessionDisplayTitle } from '@/features/sessions/session-display';
import { useCalendarSessions, useSessionDetail } from '@/hooks/use-student-data';
import { useTheme } from '@/hooks/use-theme';

const DEFAULT_MINUTE = 9 * 60;

export default function ClassesScreen() {
  const router = useRouter();
  const theme = useTheme();
  const clocks = useSchedulingTimezones();
  const { timezone } = clocks;
  const { date, sessionId, notificationKey, cancelled } = useLocalSearchParams<{ date?: string; sessionId?: string; notificationKey?: string; cancelled?: string }>();
  const { hidden, reveal } = useCalendarFilters();
  const [mode, setMode] = useState<CalendarMode>(1);
  const [anchor, setAnchor] = useState(() => parseCalendarDate(date, timezone) ?? new Date());
  const [agendaWindow, setAgendaWindow] = useState({ earlier: 0, later: 0 });
  const [jump, setJump] = useState<CalendarJump>({ key: 0, minute: DEFAULT_MINUTE });
  const [sessionToOpen, setSessionToOpen] = useState<{ id: string; cancelledAt?: string } | null>(null);
  const lastLink = useRef<string | null>(null);
  const linkedSession = useSessionDetail(sessionId ?? '');
  const weekStart = calendarWeekStart(anchor, timezone).toISOString();
  const earlierDays = mode === 'list' ? agendaWindow.earlier : 0;
  const laterDays = mode === 'list' ? agendaWindow.later : 0;
  const range = useMemo(() => calendarDateRange(
    shiftCalendarDay(new Date(weekStart), -21 - earlierDays, timezone),
    63 + earlierDays + laterDays,
    timezone,
  ), [earlierDays, laterDays, timezone, weekStart]);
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
        cancelledLabel: 'Absent',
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
  const shift = useCallback((days: number) => setAnchor((current) => shiftCalendarDay(current, days, timezone)), [timezone]);
  const showToday = () => {
    const now = new Date();
    moveTo(now, calendarMinutes(now, timezone));
  };

  useEffect(() => {
    if (!date && !sessionId) return;
    if (clocks.query.isPending || (sessionId && linkedSession.isPending)) return;
    const key = JSON.stringify([notificationKey, date, sessionId]);
    if (lastLink.current === key) return;
    lastLink.current = key;

    const start = parseCalendarDate(linkedSession.data?.start_at ?? undefined, timezone);
    const day = start ?? parseCalendarDate(date, timezone);
    if (day) moveTo(day, start ? calendarMinutes(start, timezone) : DEFAULT_MINUTE);
    if (linkedSession.data) reveal(sessionCalendarId(linkedSession.data));
    if (sessionId) setSessionToOpen({ id: sessionId, cancelledAt: cancelled === 'true' ? date : undefined });
  }, [cancelled, clocks.query.isPending, date, linkedSession.data, linkedSession.isPending, moveTo, notificationKey, reveal, sessionId, timezone]);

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
  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <HeaderActions viewMenu={calendarViewOptions.map((item) => ({
        label: item.label,
        selected: item.id === mode,
        onPress: () => {
          if (item.id === mode) return;
          if (item.id === 'list') showToday();
          setMode(item.id);
        },
      }))} />
      {error ? <ErrorBlock message={error.message} /> : null}
      <ScheduleCalendar
        theme={theme}
        clocks={clocks}
        anchor={anchor}
        mode={mode}
        items={items}
        jump={jump}
        loading={loading}
        loadingRange={sessions.isFetching}
        choiceMenu={ChoiceMenu}
        onOpen={openEvent}
        onShift={shift}
        onSelectDay={setAnchor}
        onLoadEarlier={() => setAgendaWindow((window) => ({ ...window, earlier: window.earlier + 28 }))}
        onLoadLater={() => setAgendaWindow((window) => ({ ...window, later: window.later + 28 }))}
        onToday={showToday}
        onFilters={() => router.push({ pathname: '/(tabs)/classes/calendar-filters', params: { interviews: String(interviews.hasInterviews) } })}
      />
    </View>
  );
}
