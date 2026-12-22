import { Badge } from '@altitutor/ui';
import { CalendarX } from 'lucide-react';
import { cn } from '@/shared/utils';

export const PLANNED_ABSENCE_LABEL = 'Planned Absence';

export function PlannedAbsenceBadge({
  density = 'full',
}: {
  density?: 'full' | 'short' | 'icon';
}) {
  return (
    <Badge
      variant="outline"
      className={cn(
        'shrink-0 whitespace-nowrap border-gray-300 bg-gray-50 text-gray-700 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-300',
        density === 'icon' ? 'p-0.5' : 'px-1.5 py-0 leading-4',
      )}
    >
      {density === 'full' ? PLANNED_ABSENCE_LABEL : (
        <>
          <span className="sr-only">{PLANNED_ABSENCE_LABEL}</span>
          {density === 'short' ? (
            <span aria-hidden="true">Absence</span>
          ) : (
            <CalendarX className="size-3" aria-hidden="true" />
          )}
        </>
      )}
    </Badge>
  );
}
