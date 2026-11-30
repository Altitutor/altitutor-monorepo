'use client';

import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@altitutor/ui';
import { cn } from '@/shared/utils';

export function CountBadgeTooltip({ rows }: { rows: ReadonlyArray<{ name: string; count: number | string }> }) {
  return (
    <dl className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 text-xs">
      {rows.map(({ name, count }) => (
        <div key={name} className="contents">
          <dt>{name}</dt>
          <dd className="justify-self-end rounded-full bg-red-500 px-1.5 font-bold tabular-nums text-white">{count}</dd>
        </div>
      ))}
    </dl>
  );
}

export function RedCountBadge({ count, tooltip, breakdown, className }: {
  count: number | string;
  tooltip: string;
  breakdown?: ReadonlyArray<{ name: string; count: number | string }>;
  className?: string;
}) {
  if (Number(count) === 0) return null;

  return <TooltipProvider delayDuration={0}><Tooltip>
    <TooltipTrigger asChild>
      <span tabIndex={0} aria-label={tooltip} className={cn('shrink-0 rounded-full bg-red-500 px-1.5 text-xs font-bold tabular-nums text-white', className)}>{count}</span>
    </TooltipTrigger>
    <TooltipContent className="max-w-sm">
      <CountBadgeTooltip rows={breakdown ?? [{ name: tooltip, count }]} />
    </TooltipContent>
  </Tooltip></TooltipProvider>;
}
