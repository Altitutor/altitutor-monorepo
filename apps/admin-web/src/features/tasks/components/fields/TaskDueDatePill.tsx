'use client';

import { FormControl, FormField, FormItem, SmartDatePickerField } from '@altitutor/ui';
import { UseFormReturn } from 'react-hook-form';
import { DatePickerPill } from '@/shared/components/DatePickerPill';
import type { TaskFormData } from '../../types';

interface TaskDueDatePillProps {
  form: UseFormReturn<TaskFormData>;
  pill?: boolean;
}

export function TaskDueDatePill({ form, pill = true }: TaskDueDatePillProps) {
  return (
    <FormField
      control={form.control}
      name="dueDate"
      render={({ field }) => (
        <FormItem data-shortcut-field="d">
          <FormControl>
            {pill ? (
              <DatePickerPill value={field.value} onChange={field.onChange} onBlur={field.onBlur} />
            ) : (
              <SmartDatePickerField value={field.value} onChange={field.onChange} onBlur={field.onBlur} />
            )}
          </FormControl>
        </FormItem>
      )}
    />
  );
}
