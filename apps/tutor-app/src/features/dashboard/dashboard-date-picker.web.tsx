import { calendarDateKey, parseCalendarDate } from '@altitutor/native-calendar/model';
import { useTheme } from '@/hooks/use-theme';

export function DashboardDatePicker({ date, timezone, onChange }: { date: Date; timezone: string; onChange: (date: Date) => void }) {
  const theme = useTheme();
  return (
    <input type="date" aria-label="Choose dashboard date" value={calendarDateKey(date, timezone)}
      onChange={(event) => {
        if (!event.currentTarget.value) return;
        const chosen = parseCalendarDate(event.currentTarget.value, timezone);
        if (chosen) onChange(chosen);
      }}
      style={{ background: theme.backgroundElement, color: theme.text, borderColor: theme.border, borderRadius: 12, fontSize: 16, minHeight: 44, paddingInline: 8 }} />
  );
}
