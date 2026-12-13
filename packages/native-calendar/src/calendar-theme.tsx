import { DEFAULT_VENUE_TIMEZONE } from '@altitutor/shared/scheduling-timezone';
import type { CalendarClocks } from './calendar-model';
import { createContext, use, type ReactNode } from 'react';

export type CalendarTheme = {
  accent: string;
  background: string;
  backgroundElement: string;
  backgroundSelected: string;
  border: string;
  danger: string;
  primary: string;
  text: string;
  textSecondary: string;
};

const CalendarThemeContext = createContext<CalendarTheme | null>(null);

const CalendarClocksContext = createContext<CalendarClocks>({
  timezone: DEFAULT_VENUE_TIMEZONE,
  venueTimezone: DEFAULT_VENUE_TIMEZONE,
});

export function CalendarThemeProvider({ theme, clocks, children }: { theme: CalendarTheme; clocks?: CalendarClocks; children: ReactNode }) {
  return (
    <CalendarThemeContext value={theme}>
      {clocks ? <CalendarClocksContext value={clocks}>{children}</CalendarClocksContext> : children}
    </CalendarThemeContext>
  );
}

export function useCalendarClocks() {
  return use(CalendarClocksContext);
}

export function useCalendarTheme(): CalendarTheme {
  const theme = use(CalendarThemeContext);
  if (!theme) throw new Error('Calendar theme provider is missing.');
  return theme;
}
