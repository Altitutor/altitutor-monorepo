import { createContext, use, useCallback, useMemo, useState, type ReactNode } from 'react';

type CalendarFilters = {
  hidden: ReadonlySet<string>;
  toggle: (id: string) => void;
  reveal: (id: string) => void;
};

export const MEETINGS_CALENDAR_ID = 'meetings';
export const INTERVIEWS_CALENDAR_ID = 'interviews';

const CalendarFiltersContext = createContext<CalendarFilters | null>(null);

export function CalendarFiltersProvider({ children }: { children: ReactNode }) {
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = useCallback((id: string) => {
    setHidden((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const reveal = useCallback((id: string) => {
    setHidden((current) => {
      if (!current.has(id)) return current;
      const next = new Set(current);
      next.delete(id);
      return next;
    });
  }, []);

  const filters = useMemo(() => ({ hidden, toggle, reveal }), [hidden, toggle, reveal]);
  return <CalendarFiltersContext value={filters}>{children}</CalendarFiltersContext>;
}

export function useCalendarFilters() {
  const filters = use(CalendarFiltersContext);
  if (!filters) throw new Error('Calendar filters require the calendar layout.');
  return filters;
}

export function sessionCalendarId(session: { session_type?: string | null; class_id: string | null }) {
  if (session.class_id && (!session.session_type || ['CLASS', 'DRAFTING', 'EXAM_COURSE'].includes(session.session_type))) {
    return session.class_id;
  }
  return MEETINGS_CALENDAR_ID;
}
