import { adelaideDateKey } from '@/features/classes/session-model';
import { useTheme } from '@/hooks/use-theme';

export function DashboardDatePicker({ date, onChange }: { date: Date; onChange: (date: Date) => void }) {
  const theme = useTheme();
  return (
    <input type="date" aria-label="Choose dashboard date" value={adelaideDateKey(date)}
      onChange={(event) => {
        if (!event.currentTarget.value) return;
        onChange(new Date(`${event.currentTarget.value}T02:00:00Z`));
      }}
      style={{ background: theme.backgroundElement, color: theme.text, borderColor: theme.border, borderRadius: 12, fontSize: 16, minHeight: 44, paddingInline: 8 }} />
  );
}
