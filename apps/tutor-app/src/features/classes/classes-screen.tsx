import { INTERVIEWS_CALENDAR_ID, MEETINGS_CALENDAR_ID, ScheduleCalendar, sessionCalendarId, useCalendarFilters, type CalendarJump } from '@altitutor/native-calendar';
import {
  shiftCalendarDay, calendarMinutes, calendarViewOptions, calendarWeekStart, calendarDateRange, type CalendarItem, type CalendarMode,
} from '@altitutor/native-calendar/model';
import { useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { View } from 'react-native';

import { ChoiceMenu } from '@/components/choice-menu';
import { HeaderActions } from '@/components/header-actions';
import { ErrorBlock } from '@/components/tutor-ui';
import { useTheme } from '@/hooks/use-theme';
import { useSchedulingTimezones } from '@/hooks/use-scheduling-timezones';

import { useTutorCalendarSessions } from './queries';
import { sessionIsCancelled, sessionTitle } from './session-model';
import { asInterviewCalendarItem, useTutorInterviewRounds } from './tutor-interview-calendar';

const DEFAULT_MINUTE = 9 * 60;

export function ClassesScreen() {
  const router = useRouter();
  const theme = useTheme();
  const clocks = useSchedulingTimezones();
  const { timezone } = clocks;
  const { hidden } = useCalendarFilters();
  const [mode, setMode] = useState<CalendarMode>(1);
  const [anchor, setAnchor] = useState(() => new Date());
  const [agendaWindow, setAgendaWindow] = useState({ earlier: 0, later: 0 });
  const [jump, setJump] = useState<CalendarJump>({ key: 0, minute: DEFAULT_MINUTE });
  const weekStart = calendarWeekStart(anchor, timezone).getTime();
  const earlierDays = mode === 'list' ? agendaWindow.earlier : 0;
  const laterDays = mode === 'list' ? agendaWindow.later : 0;
  const range = useMemo(() => calendarDateRange(
    shiftCalendarDay(new Date(weekStart), -21 - earlierDays, timezone),
    63 + earlierDays + laterDays,
    timezone,
  ), [earlierDays, laterDays, timezone, weekStart]);
  const sessions = useTutorCalendarSessions(range);
  const rounds = useTutorInterviewRounds();
  const sessionItems = useMemo(() => {
    // The operational view can return one row for each assignment to a session.
    const uniqueSessions = new Map(sessions.data?.map((session) => [session.session_id, session]));
    return Array.from(uniqueSessions.values()).flatMap((session): CalendarItem[] => {
      if (!session.session_id || !session.start_at) return [];
      const calendarId = sessionCalendarId(session);
      if (hidden.has(calendarId)) return [];
      const isMeeting = calendarId === MEETINGS_CALENDAR_ID;
      return [{
        id: session.session_id,
        title: sessionTitle(session),
        start: session.start_at,
        end: session.end_at,
        color: isMeeting ? theme.success : session.subject_color,
        cancelled: sessionIsCancelled(session),
        kind: isMeeting ? 'meeting' : 'session',
      }];
    });
  }, [hidden, sessions.data, theme.success]);

  const interviewItems = useMemo(() => {
    if (hidden.has(INTERVIEWS_CALENDAR_ID)) return [];
    const from = Date.parse(range.from);
    const to = Date.parse(range.to);
    return (rounds.data ?? []).flatMap((round) => {
      const item = asInterviewCalendarItem(round);
      return item?.end && Date.parse(item.start) < to && Date.parse(item.end) > from ? [item] : [];
    });
  }, [hidden, range, rounds.data]);

  const shift = useCallback((days: number) => setAnchor((current) => shiftCalendarDay(current, days, timezone)), [timezone]);
  const showToday = () => {
    const now = new Date();
    setAnchor(now);
    setAgendaWindow({ earlier: 0, later: 0 });
    setJump((current) => ({ key: current.key + 1, minute: calendarMinutes(now, timezone) }));
  };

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
      {sessions.isError ? <ErrorBlock message={sessions.error.message} /> : null}
      {rounds.isError ? <ErrorBlock message={rounds.error.message} /> : null}
      <ScheduleCalendar
        theme={theme}
        clocks={clocks}
        anchor={anchor}
        mode={mode}
        items={[...sessionItems, ...interviewItems]}
        jump={jump}
        loading={sessions.isPending || rounds.isLoading}
        loadingRange={sessions.isFetching}
        choiceMenu={ChoiceMenu}
        onOpen={(item) => {
          if (item.kind === 'interview') {
            router.push({ pathname: '/interview/[interviewId]', params: { interviewId: item.id } });
            return;
          }
          router.push({ pathname: '/session/[sessionId]', params: { sessionId: item.id } });
        }}
        onShift={shift}
        onSelectDay={setAnchor}
        onLoadEarlier={() => setAgendaWindow((window) => ({ ...window, earlier: window.earlier + 28 }))}
        onLoadLater={() => setAgendaWindow((window) => ({ ...window, later: window.later + 28 }))}
        onToday={showToday}
        onFilters={() => router.push({
          pathname: '/(authenticated)/(tabs)/classes/calendar-filters', params: range,
        })}
      />
    </View>
  );
}
