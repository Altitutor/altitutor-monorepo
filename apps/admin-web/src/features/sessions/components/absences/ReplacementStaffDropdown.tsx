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

  return (
    <SearchableSelect<ReplacementStaff>
      items={availableStaff ?? []}
      value={selectedStaff ?? null}
      onValueChange={(staff) => staff && onSelect(staff.id, staff)}
      getItemId={(staff) => staff.id}
      getItemLabel={(staff) => `${staff.first_name} ${staff.last_name}`.trim()}
      ariaLabel="Replacement staff"
      placeholder="Select replacement staff"
      searchPlaceholder="Search by name"
      emptyMessage={isError ? 'Replacement staff could not be loaded.' : 'No available replacement staff found.'}
      loading={isLoading}
      fullWidth
    />
  );
}
