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

export function CalendarThemeProvider({ theme, children }: { theme: CalendarTheme; children: ReactNode }) {
  return <CalendarThemeContext value={theme}>{children}</CalendarThemeContext>;
}

export function useCalendarTheme(): CalendarTheme {
  const theme = use(CalendarThemeContext);
  if (!theme) throw new Error('Calendar theme provider is missing.');
  return theme;
}
