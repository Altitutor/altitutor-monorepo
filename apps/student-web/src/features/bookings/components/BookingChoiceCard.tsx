import type { ReactNode } from 'react';
import { studentCardCn } from '@/shared/lib/student-visual';

export function BookingChoiceCard({
  label,
  selected,
  children,
}: {
  label: string;
  selected: boolean;
  children: ReactNode;
}) {
  return (
    <label className={studentCardCn(
      'flex cursor-pointer items-center gap-3 p-3',
      selected ? 'ring-2 ring-foreground/15' : undefined,
    )}>
      {children}
      <span className="min-w-0 flex-1 text-sm font-medium">{label}</span>
    </label>
  );
}
