'use client';

import { SearchableSelect } from '@altitutor/ui';
import { useAvailableReplacementStaff } from '../../hooks';
import type { ReplacementStaff } from '../../types/staff-absence';

interface ReplacementStaffDropdownProps {
  sessionId: string;
  subjectId?: string;
  excludeStaffIds: string[];
  onSelect: (staffId: string, staff: ReplacementStaff) => void;
  selectedStaff?: ReplacementStaff | null;
}

const staffName = (staff: ReplacementStaff) => `${staff.first_name} ${staff.last_name}`.trim();

export function ReplacementStaffDropdown({
  sessionId,
  subjectId,
  excludeStaffIds,
  onSelect,
  selectedStaff,
}: ReplacementStaffDropdownProps) {
  const { data: availableStaff, isLoading, isError } = useAvailableReplacementStaff({
    sessionId,
    subjectId,
    excludeStaffIds,
  });

  const nameCounts = new Map<string, number>();
  for (const staff of availableStaff ?? []) {
    const name = staffName(staff);
    nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
  }

  return (
    <SearchableSelect<ReplacementStaff>
      items={availableStaff ?? []}
      value={selectedStaff ?? null}
      onValueChange={(staff) => staff && onSelect(staff.id, staff)}
      getItemId={(staff) => staff.id}
      getItemLabel={staffName}
      getItemValue={(staff) => `${staffName(staff)} ${staff.email ?? ''} ${staff.id}`}
      renderItem={(staff) => (
        <span className="min-w-0">
          {staffName(staff)}
          {(nameCounts.get(staffName(staff)) ?? 0) > 1 && staff.email && (
            <span className="ml-2 text-xs text-muted-foreground">{staff.email}</span>
          )}
        </span>
      )}
      ariaLabel="Replacement staff"
      placeholder="Select replacement staff"
      searchPlaceholder="Search by name"
      emptyMessage={isError ? 'Replacement staff could not be loaded.' : 'No available replacement staff found.'}
      loading={isLoading}
      fullWidth
    />
  );
}
