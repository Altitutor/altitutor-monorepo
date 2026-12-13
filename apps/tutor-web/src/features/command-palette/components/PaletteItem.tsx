import { ChevronRight, type LucideIcon } from 'lucide-react';
import { Badge, commandPaletteItemActiveStyles, commandPaletteItemInactiveStyles } from '@altitutor/ui';
import type { TutorSubjectSummary } from '@altitutor/shared';
import { cn, getSubjectColorStyle } from '@/shared/utils';
import { highlightText } from '../utils/highlighting';

interface PaletteItemProps {
  id: string;
  title: string;
  icon: LucideIcon;
  subject?: TutorSubjectSummary;
  parents?: string[];
  subtitle?: string | null;
  opensScope?: boolean;
  selected: boolean;
  search: string;
  select: () => void;
  onMouseEnter: () => void;
}

export function PaletteItem({
  id, title, icon: Icon, subject, parents, subtitle, opensScope, selected, search, select, onMouseEnter,
}: PaletteItemProps) {
  const { style, textColorClass } = getSubjectColorStyle(subject);
  const subjectLabel = subject?.short_name || subject?.name;

  return (
    <button
      type="button"
      id={id}
      role="option"
      tabIndex={-1}
      aria-selected={selected}
      className={cn(
        'flex w-full cursor-pointer items-center gap-3 rounded-xl px-4 py-3 text-left text-sm',
        selected ? commandPaletteItemActiveStyles : commandPaletteItemInactiveStyles,
      )}
      onClick={select}
      onMouseEnter={onMouseEnter}
    >
      <Icon aria-hidden="true" className="h-5 w-5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
          {parents?.map((parent, index) => (
            <span key={index} className="inline-flex items-center gap-1 text-muted-foreground">
              {highlightText(parent, search)}
              <ChevronRight aria-hidden="true" className="h-3 w-3 shrink-0" />
            </span>
          ))}
          <span className="break-words font-medium">{highlightText(title, search)}</span>
        </span>
        {subtitle && (
          <span className="block break-words text-xs text-muted-foreground">{highlightText(subtitle, search)}</span>
        )}
      </span>
      {subjectLabel && (
        <Badge
          variant="secondary"
          className={cn('shrink-0 rounded-lg px-2 py-0.5 text-xs', subject?.color && textColorClass)}
          style={style}
        >
          {subjectLabel}
        </Badge>
      )}
      {opensScope && <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />}
    </button>
  );
}
