'use client';

import { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { SearchableSelect, Button } from '@altitutor/ui';
import { Loader2 } from 'lucide-react';
import type { Tables } from '@altitutor/shared';
import { studentsApi } from '@/features/students/api/students';
import { staffApi } from '@/features/staff/api/staff';
import { parentsApi } from '@/features/parents/api/parents';

export type MeetingEntityKind = 'student' | 'staff' | 'parent';
type Entity = Tables<'students'> | Tables<'staff'> | Tables<'parents'>;

type BaseMeetingEntitySearchAddProps = {
  placeholder: string;
  existingIds: string[];
  disabled?: boolean;
  onCreate?: () => void;
  includeInactive?: boolean;
  liveUcatSessionId?: string;
  scope?: 'class-session';
  saving?: boolean;
};

export type MeetingEntitySearchAddProps =
  | (BaseMeetingEntitySearchAddProps & {
      kind: 'student';
      onPick: (row: Tables<'students'>) => Promise<void>;
    })
  | (BaseMeetingEntitySearchAddProps & {
      kind: 'staff';
      onPick: (row: Tables<'staff'>) => Promise<void>;
    })
  | (BaseMeetingEntitySearchAddProps & {
      kind: 'parent';
      onPick: (row: Tables<'parents'>) => Promise<void>;
    });

const ADD_LABEL: Record<MeetingEntityKind, string> = {
  student: 'Add student',
  staff: 'Add staff',
  parent: 'Add parent',
};

export function MeetingEntitySearchAdd(props: MeetingEntitySearchAddProps) {
  const { kind, placeholder, existingIds, onPick, disabled = false } = props;
  const isClassSession = props.scope === 'class-session';
  const addLabel = isClassSession ? 'Add to this session' : ADD_LABEL[kind];
  const searchLimit = isClassSession ? 50 : 20;
  const [menuOpen, setMenuOpen] = useState(false);
  const [liveSearch, setLiveSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const excluded = new Set(existingIds);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(liveSearch), 300);
    return () => clearTimeout(t);
  }, [liveSearch]);

  useEffect(() => {
    if (!menuOpen) setLiveSearch('');
  }, [menuOpen]);

  const { data: rows = [], isFetching } = useQuery({
    queryKey: ['meeting-entity-search', kind, debounced, props.includeInactive ?? false, props.scope, props.liveUcatSessionId],
    queryFn: async () => {
      const search = { search: debounced, limit: searchLimit, offset: 0 };
      if (kind === 'student') {
        if (props.liveUcatSessionId) {
          const candidates = await studentsApi.liveUcatRosterCandidates(props.liveUcatSessionId, debounced);
          if (candidates !== null) return candidates;
        }
        const { students } = await studentsApi.listMinimal({
          ...search,
          statuses: props.includeInactive ? [] : ['ACTIVE', 'TRIAL'],
          orderBy: 'first_name',
          ascending: true,
        });
        return students as Tables<'students'>[];
      }
      if (kind === 'staff') {
        if (isClassSession) {
          const { staff } = await staffApi.listMinimal({
            ...search,
            statuses: ['ACTIVE', 'TRIAL'],
            orderBy: 'first_name',
            ascending: true,
          });
          return staff as Tables<'staff'>[];
        }
        const { staff } = props.includeInactive
          ? await staffApi.listMinimal(search)
          : await staffApi.searchForAbsence({ search: debounced, page: 0, pageSize: 20 });
        return staff as Tables<'staff'>[];
      }
      const { parents } = await parentsApi.list({
        search: debounced,
        limit: 20,
        offset: 0,
        orderBy: 'last_name',
        ascending: true,
      });
      return parents as Tables<'parents'>[];
    },
    enabled: menuOpen,
    staleTime: props.liveUcatSessionId ? 0 : 20_000,
  });

  const label = (row: Entity) =>
    `${row.first_name ?? ''} ${row.last_name ?? ''}`.trim();

  const filtered = rows.filter((r) => !excluded.has(r.id));

  const handlePick = async (item: Entity | null) => {
    if (!item || disabled) return;
    if (kind === 'student') {
      await onPick(item as Tables<'students'>);
    } else if (kind === 'staff') {
      await onPick(item as Tables<'staff'>);
    } else {
      await onPick(item as Tables<'parents'>);
    }
  };

  const selection = isClassSession
    ? {
        awaitSelection: true as const,
        onValueChange: async (item: Entity | null) => {
          try {
            await handlePick(item);
            return true;
          } catch {
            // The Session detail reports the error. Keep the search ready for retry.
            return false;
          }
        },
      }
    : { onValueChange: (item: Entity | null) => void handlePick(item) };

  return (
    <div className="inline-flex max-w-sm">
      <SearchableSelect
        open={menuOpen}
        onOpenChange={setMenuOpen}
        items={filtered}
        value={null}
        {...selection}
        getItemId={(r) => r.id}
        getItemLabel={label}
        onSearchChange={setLiveSearch}
        loading={isFetching || (isClassSession && liveSearch !== debounced)}
        placeholder={addLabel}
        searchPlaceholder={placeholder}
        emptyMessage="No matches"
        disabled={disabled}
        showChevron={false}
        trigger={
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="shrink-0 aria-disabled:opacity-50"
            // Keep the Class trigger focusable while the popover is saving.
            disabled={!isClassSession && disabled}
            aria-disabled={isClassSession && disabled ? true : undefined}
            aria-busy={props.saving || undefined}
            aria-label={isClassSession ? `${addLabel} (${kind})` : undefined}
          >
            {props.saving && <Loader2 className="animate-spin" aria-hidden="true" />}
            {addLabel}
          </Button>
        }
        footer={props.onCreate ? <Button type="button" variant="ghost" className="w-full justify-start" onClick={() => { setMenuOpen(false); props.onCreate?.(); }}>Create new {kind}</Button> : undefined}
        className="w-[min(100%,280px)]"
      />
    </div>
  );
}
