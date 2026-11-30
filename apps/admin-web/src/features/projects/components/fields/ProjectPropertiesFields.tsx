'use client';

import { useMemo, useState } from 'react';
import { UseFormReturn } from 'react-hook-form';
import {
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  SearchableSelect,
  SearchableSelectFieldTrigger,
  SmartDatePickerField,
} from '@altitutor/ui';
import { cn } from '@/shared/utils';
import { User } from 'lucide-react';
import { useStaffSearch } from '@/features/tasks/hooks/useStaffSearch';
import type { Tables } from '@altitutor/shared';
import type { ProjectFormData, ProjectPriority, ProjectStatus } from '../../types';
import { adjustMembersForLeadChange, type ProjectStaffRef } from '../../utils/projectMembers';
import { ProjectMembersField } from './ProjectMembersField';
import {
  getProjectStatusIcon,
  getProjectStatusIconColor,
  getProjectStatusLabel,
  getProjectPriorityIcon,
  getProjectPriorityLabel,
  getProjectPriorityIconColor,
  PROJECT_STATUS_OPTIONS,
  PRIORITY_OPTIONS,
} from '../../utils/projectUtils';

export function ProjectPropertiesFields({
  form,
  enabled = true,
  knownMembers = [],
}: {
  form: UseFormReturn<ProjectFormData>;
  enabled?: boolean;
  knownMembers?: ProjectStaffRef[];
}) {
  const [leadOpen, setLeadOpen] = useState(false);
  const [leadSearchQuery, setLeadSearchQuery] = useState('');
  const { staff: staffList, isLoading: isLeadLoading } = useStaffSearch(
    leadSearchQuery,
    enabled && leadOpen
  );

  const selectedLeadId = form.watch('projectLeadId');
  const selectedLead = useMemo(
    () => staffList.find((s) => s.id === selectedLeadId) || null,
    [staffList, selectedLeadId]
  ) as Tables<'staff'> | null;

  const selectedStatus = form.watch('status');
  const StatusIcon = getProjectStatusIcon(selectedStatus);
  const statusIconColor = getProjectStatusIconColor(selectedStatus);

  return (
    <div className="space-y-4">
      <FormField
        control={form.control}
        name="status"
        render={({ field }) => {
          const selected = PROJECT_STATUS_OPTIONS.find((o) => o.value === field.value) ?? PROJECT_STATUS_OPTIONS[0];
          return (
            <FormItem data-shortcut-field="s" className="grid grid-cols-[5rem_minmax(0,1fr)] items-center gap-3 space-y-0">
              <FormLabel className="text-muted-foreground">Status</FormLabel>
              <FormControl>
                <SearchableSelect<(typeof PROJECT_STATUS_OPTIONS)[number]>
                  items={PROJECT_STATUS_OPTIONS}
                  value={selected}
                  onValueChange={(item) => field.onChange(item?.value as ProjectStatus)}
                  getItemLabel={(o) => o.label}
                  getItemId={(o) => o.value}
                  fullWidth
                  renderItem={(option) => {
                    const Icon = getProjectStatusIcon(option.value);
                    return <><Icon className={cn('size-4', getProjectStatusIconColor(option.value))} /><span>{option.label}</span></>;
                  }}
                  trigger={
                    <SearchableSelectFieldTrigger>
                      <StatusIcon className={cn('h-4 w-4', statusIconColor)} />
                      <span className="truncate">{getProjectStatusLabel(field.value)}</span>
                    </SearchableSelectFieldTrigger>
                  }
                />
              </FormControl>
              <FormMessage className="col-start-2" />
            </FormItem>
          );
        }}
      />

      <FormField
        control={form.control}
        name="priority"
        render={({ field }) => {
          const p = (field.value ?? 0) as ProjectPriority;
          const PriorityIcon = getProjectPriorityIcon(p);
          const priorityIconColor = getProjectPriorityIconColor(p);
          const selected = PRIORITY_OPTIONS.find((o) => o.value === p) ?? PRIORITY_OPTIONS[0];
          return (
            <FormItem data-shortcut-field="p" className="grid grid-cols-[5rem_minmax(0,1fr)] items-center gap-3 space-y-0">
              <FormLabel className="text-muted-foreground">Priority</FormLabel>
              <FormControl>
                <SearchableSelect<(typeof PRIORITY_OPTIONS)[number]>
                  items={PRIORITY_OPTIONS}
                  value={selected}
                  onValueChange={(item) => field.onChange(item ? (item.value as ProjectPriority) : 0)}
                  getItemLabel={(o) => o.label}
                  getItemId={(o) => String(o.value)}
                  fullWidth
                  renderItem={(option) => {
                    const Icon = getProjectPriorityIcon(option.value);
                    return <><Icon className={cn('size-4', getProjectPriorityIconColor(option.value))} /><span>{option.label}</span></>;
                  }}
                  trigger={
                    <SearchableSelectFieldTrigger>
                      <PriorityIcon className={cn('h-4 w-4', priorityIconColor)} />
                      <span className="truncate">{getProjectPriorityLabel(p)}</span>
                    </SearchableSelectFieldTrigger>
                  }
                />
              </FormControl>
              <FormMessage className="col-start-2" />
            </FormItem>
          );
        }}
      />

      <FormField
        control={form.control}
        name="projectLeadId"
        render={({ field }) => (
          <FormItem data-shortcut-field="a" className="grid grid-cols-[5rem_minmax(0,1fr)] items-center gap-3 space-y-0">
            <FormLabel className="text-muted-foreground">Lead</FormLabel>
            <FormControl>
              <SearchableSelect<Tables<'staff'>>
                items={staffList}
                value={selectedLead}
                onValueChange={(staff) => {
                  const previousLeadId = field.value;
                  const nextLeadId = staff?.id ?? null;
                  field.onChange(nextLeadId);
                  form.setValue(
                    'memberIds',
                    adjustMembersForLeadChange(previousLeadId, nextLeadId, form.getValues('memberIds') ?? []),
                    { shouldDirty: true, shouldTouch: true }
                  );
                }}
                getItemId={(s) => s.id}
                getItemLabel={(s) => `${s.first_name || ''} ${s.last_name || ''}`.trim() || 'Unnamed staff'}
                getItemValue={(s) => `${s.first_name || ''} ${s.last_name || ''}`.trim()}
                fullWidth
                placeholder="Assign lead"
                searchPlaceholder="Search staff..."
                emptyMessage={leadSearchQuery ? 'No staff match your search' : 'No staff found'}
                trigger={
                  <SearchableSelectFieldTrigger>
                    <User className="h-4 w-4 text-muted-foreground flex-shrink-0" />
                    <span className="truncate text-left">
                      {selectedLead
                        ? `${selectedLead.first_name || ''} ${selectedLead.last_name || ''}`.trim()
                        : 'Assign lead'}
                    </span>
                  </SearchableSelectFieldTrigger>
                }
                allowClear
                loading={isLeadLoading}
                contentWidth="340px"
                align="start"
                onSearchChange={setLeadSearchQuery}
                open={leadOpen}
                onOpenChange={setLeadOpen}
                disabled={!enabled}
              />
            </FormControl>
            <FormMessage className="col-start-2" />
          </FormItem>
        )}
      />

      <ProjectMembersField form={form} enabled={enabled} knownMembers={knownMembers} />

      <FormField
        control={form.control}
        name="startDate"
        render={({ field }) => (
          <FormItem data-work-item-property="start-date" className="grid grid-cols-[5rem_minmax(0,1fr)] items-center gap-3 space-y-0">
            <FormLabel className="text-muted-foreground">Start date</FormLabel>
            <FormControl>
              <SmartDatePickerField
                value={field.value || ''}
                onChange={(value) => field.onChange(value)}
              />
            </FormControl>
            <FormMessage className="col-start-2" />
          </FormItem>
        )}
      />

      <FormField
        control={form.control}
        name="targetDate"
        render={({ field }) => (
          <FormItem data-shortcut-field="d" className="grid grid-cols-[5rem_minmax(0,1fr)] items-center gap-3 space-y-0">
            <FormLabel className="text-muted-foreground">Finish date</FormLabel>
            <FormControl>
              <SmartDatePickerField
                value={field.value || ''}
                onChange={(value) => field.onChange(value)}
              />
            </FormControl>
            <FormMessage className="col-start-2" />
          </FormItem>
        )}
      />
    </div>
  );
}
