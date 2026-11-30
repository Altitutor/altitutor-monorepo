'use client';

import { FormControl, FormField, FormItem } from '@altitutor/ui';
import type { UseFormReturn } from 'react-hook-form';
import { PrioritySelect } from '@/shared/components/PrioritySelect';
import type { TaskFormData } from '../../types';

export function TaskPriorityPill({
  form,
  pill = true,
}: {
  form: UseFormReturn<TaskFormData>;
  pill?: boolean;
}) {
  return (
    <FormField
      control={form.control}
      name="priority"
      render={({ field }) => (
        <FormItem data-shortcut-field="p">
          <FormControl>
            <PrioritySelect pill={pill} value={field.value ?? 0} onValueChange={field.onChange} />
          </FormControl>
        </FormItem>
      )}
    />
  );
}
