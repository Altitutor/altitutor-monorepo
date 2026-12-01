import { MEETINGS_CALENDAR_ID, ScheduleCalendar, sessionCalendarId, useCalendarFilters, type CalendarJump } from '@altitutor/native-calendar';
import {
  addAdelaideDays, adelaideMinutes, calendarViewOptions, startOfAdelaideWeek, type CalendarItem, type CalendarMode,
} from '@altitutor/native-calendar/model';
import { useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { View } from 'react-native';

import { ChoiceMenu } from '@/components/choice-menu';
import { HeaderActions } from '@/components/header-actions';
import { ErrorBlock } from '@/components/tutor-ui';
import { useTheme } from '@/hooks/use-theme';

import { useTutorCalendarSessions } from './queries';
import { adelaideDayRange, sessionIsCancelled, sessionTitle } from './session-model';

const DEFAULT_MINUTE = 9 * 60;

export function ClassesScreen() {
  const router = useRouter();
  const theme = useTheme();
  const { hidden } = useCalendarFilters();
  const [mode, setMode] = useState<CalendarMode>(1);
  const [anchor, setAnchor] = useState(() => new Date());
  const [agendaWindow, setAgendaWindow] = useState({ earlier: 0, later: 0 });
  const [jump, setJump] = useState<CalendarJump>({ key: 0, minute: DEFAULT_MINUTE });
  const weekStart = startOfAdelaideWeek(anchor).getTime();
  const earlierDays = mode === 'list' ? agendaWindow.earlier : 0;
  const laterDays = mode === 'list' ? agendaWindow.later : 0;
  const range = useMemo(() => adelaideDayRange(
    addAdelaideDays(new Date(weekStart), -21 - earlierDays),
    63 + earlierDays + laterDays,
  ), [earlierDays, laterDays, weekStart]);
  const sessions = useTutorCalendarSessions(range);
  const items = useMemo(() => (sessions.data ?? []).flatMap((session): CalendarItem[] => {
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
  }), [hidden, sessions.data, theme.success]);

  const shift = useCallback((days: number) => setAnchor((current) => addAdelaideDays(current, days)), []);
  const showToday = () => {
    const now = new Date();
    setAnchor(now);
    setAgendaWindow({ earlier: 0, later: 0 });
    setJump((current) => ({ key: current.key + 1, minute: adelaideMinutes(now) }));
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
      <ScheduleCalendar
        theme={theme}
        anchor={anchor}
        mode={mode}
        items={items}
        jump={jump}
        loading={sessions.isPending}
        loadingRange={sessions.isFetching}
        choiceMenu={ChoiceMenu}
        onOpen={(item) => router.push({ pathname: '/session/[sessionId]', params: { sessionId: item.id } })}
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
