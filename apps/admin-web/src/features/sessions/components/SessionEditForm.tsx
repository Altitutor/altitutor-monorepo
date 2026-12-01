"use client";

import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { Supabase, type Tables, type TablesUpdate } from '@altitutor/shared';
import { Label, SearchableSelect, SearchableSelectFieldTrigger, SmartDatePickerField, TimePicker, DurationPicker, addMinutesToTime, durationMinutesBetween, shiftStartKeepingDuration } from '@altitutor/ui';
import { formatSessionType } from '@/shared/utils';
import { SubjectSelectPopover } from '@/features/subjects/components/SubjectSelectPopover';
import { ClassSelectPopover } from '@/features/classes/components/ClassSelectPopover';
import type { MinimalClass } from '@/features/classes/api/classes';
import { PropertyForm } from '@/shared/components/PropertyForm';
import type { SessionDetailsSession } from '../types';

const SESSION_TYPES = Supabase.Constants.public.Enums.session_type;
const SESSION_TYPE_ITEMS = SESSION_TYPES.map((id) => ({ id, label: formatSessionType(id) }));

const sessionEditSchema = z
  .object({
    type: z.enum(SESSION_TYPES),
    date: z.string().min(1, 'Date is required'),
    startTime: z.string().min(1, 'Start time is required'),
    endTime: z.string().min(1, 'Duration is required'),
    subjectId: z.string().optional().nullable(),
    classId: z.string().optional().nullable(),
  })
  .refine((data) => data.endTime > data.startTime, {
    message: 'Duration must finish after the start time',
    path: ['endTime'],
  })
  .refine((data) => data.type !== 'DRAFTING' || Boolean(data.subjectId), {
    message: 'Subject is required for drafting sessions',
    path: ['subjectId'],
  });

export type SessionEditFormData = z.infer<typeof sessionEditSchema>;

/** Extract date (YYYY-MM-DD) from ISO string */
function toLocalDateString(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Extract time (HH:mm) from ISO string */
function toLocalTimeString(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  const h = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${h}:${min}`;
}

export function sessionEditUpdate(data: SessionEditFormData): TablesUpdate<'sessions'> {
  return {
    type: data.type,
    start_at: new Date(`${data.date}T${data.startTime}`).toISOString(),
    end_at: new Date(`${data.date}T${data.endTime}`).toISOString(),
    subject_id: data.type === 'CLASS' || data.type === 'DRAFTING' ? data.subjectId ?? null : null,
    class_id: data.type === 'CLASS' ? data.classId ?? null : null,
  };
}

export function SessionEditForm({
  session,
  formId,
  onSubmit,
  isUpdating = false,
}: {
  session: SessionDetailsSession;
  formId: string;
  onSubmit?: (data: SessionEditFormData) => Promise<void>;
  isUpdating?: boolean;
}) {
  const [selectedSubject, setSelectedSubject] = useState<Tables<'subjects'> | null>(null);
  const [selectedClass, setSelectedClass] = useState<MinimalClass | null>(null);

  const defaultValues: SessionEditFormData = {
    type: sessionEditSchema.shape.type.safeParse(session.type).data ?? 'CLASS',
    date: toLocalDateString(session.start_at),
    startTime: toLocalTimeString(session.start_at),
    endTime: toLocalTimeString(session.end_at),
    subjectId: session.subject?.id ?? session.class?.subject?.id ?? session.subject_id ?? null,
    classId: session.class_id ?? null,
  };

  const form = useForm<SessionEditFormData>({
    resolver: zodResolver(sessionEditSchema),
    defaultValues,
  });
  const formType = form.watch('type');

  const formSubjectId = form.watch('subjectId');
  const formClassId = form.watch('classId');
  const displaySubject =
    selectedSubject ??
    (formSubjectId && session.subject?.id === formSubjectId
      ? (session.subject as Tables<'subjects'>)
      : formSubjectId && session.class?.subject?.id === formSubjectId
        ? (session.class?.subject as Tables<'subjects'>)
        : null);
  const displayClass =
    selectedClass ?? (formClassId && session.class?.id === formClassId ? (session.class as MinimalClass) : null);

  useEffect(() => {
    if (formType !== 'CLASS' && formType !== 'DRAFTING') {
      form.setValue('subjectId', null, { shouldValidate: false });
      setSelectedSubject(null);
    }
    if (formType !== 'CLASS') {
      form.setValue('classId', null, { shouldValidate: false });
      setSelectedClass(null);
    }
  }, [formType, form]);

  return (
    <form
      id={formId}
      onSubmit={form.handleSubmit(async (data) => { await onSubmit?.(data); })}
      className="space-y-4"
    >
      <PropertyForm className="items-center">
        <Label htmlFor={`${formId}-type`}>Type</Label>
        <div>
          <Controller
            control={form.control}
            name="type"
            render={({ field }) => (
              <SearchableSelect<{ id: string; label: string }>
                items={SESSION_TYPE_ITEMS}
                value={SESSION_TYPE_ITEMS.find((t) => t.id === field.value) ?? null}
                onValueChange={(v) => v && field.onChange(v.id)}
                getItemId={(item) => item.id}
                getItemLabel={(item) => item.label}
                placeholder="Session type"
                disabled={isUpdating}
                trigger={
                  <SearchableSelectFieldTrigger id={`${formId}-type`}>
                    {SESSION_TYPE_ITEMS.find((t) => t.id === field.value)?.label ?? 'Session type'}
                  </SearchableSelectFieldTrigger>
                }
              />
            )}
          />
        </div>
        <Label htmlFor={`${formId}-date`}>Date</Label>
        <div>
          <Controller
            control={form.control}
            name="date"
            render={({ field }) => (
              <SmartDatePickerField
                id={`${formId}-date`}
                value={field.value}
                onChange={(value) => field.onChange(value ?? '')}
                onBlur={field.onBlur}
                disabled={isUpdating}
              />
            )}
          />
          {form.formState.errors.date && (
            <p className="text-sm text-destructive mt-0.5">{form.formState.errors.date.message}</p>
          )}
        </div>
        <Label htmlFor={`${formId}-start-time`}>Start time</Label>
        <div>
          <Controller
            control={form.control}
            name="startTime"
            render={({ field }) => (
              <TimePicker
                id={`${formId}-start-time`}
                aria-label="Start time"
                value={field.value}
                onChange={(nextStart) => {
                  const next = shiftStartKeepingDuration(field.value, form.getValues('endTime'), nextStart);
                  if (!next) {
                    form.setError('endTime', { message: 'Duration must finish on the same day' });
                    return;
                  }
                  form.clearErrors('endTime');
                  field.onChange(next.startTime);
                  form.setValue('endTime', next.endTime, { shouldValidate: true });
                }}
                disabled={isUpdating}
              />
            )}
          />
          {form.formState.errors.startTime && (
            <p className="text-sm text-destructive mt-0.5">{form.formState.errors.startTime.message}</p>
          )}
        </div>
        <Label htmlFor={`${formId}-duration`}>Duration</Label>
        <div>
          <Controller
            control={form.control}
            name="endTime"
            render={({ field }) => (
              <DurationPicker
                id={`${formId}-duration`}
                aria-label="Duration"
                value={durationMinutesBetween(form.watch('startTime'), field.value)}
                onChange={(minutes) => {
                  const endTime = addMinutesToTime(form.getValues('startTime'), minutes);
                  if (!endTime) {
                    form.setError('endTime', { message: 'Duration must finish on the same day' });
                    return;
                  }
                  form.clearErrors('endTime');
                  field.onChange(endTime);
                }}
                disabled={isUpdating}
              />
            )}
          />
          {form.formState.errors.endTime && (
            <p className="text-sm text-destructive mt-0.5">{form.formState.errors.endTime.message}</p>
          )}
        </div>
        {(formType === 'CLASS' || formType === 'DRAFTING') && (
          <>
            <Label htmlFor={`${formId}-subject`}>Subject</Label>
            <div>
              <Controller
                control={form.control}
                name="subjectId"
                render={({ field }) => (
                  <SubjectSelectPopover
                    selectedSubject={displaySubject}
                    onSelectSubject={(s) => {
                      setSelectedSubject(s);
                      field.onChange(s?.id ?? null);
                      setSelectedClass(null);
                      form.setValue('classId', null, {
                        shouldValidate: false,
                      });
                    }}
                    placeholder="Select subject"
                    trigger={
                      <SearchableSelectFieldTrigger id={`${formId}-subject`} disabled={isUpdating}>
                        {displaySubject?.long_name ?? 'Select subject'}
                      </SearchableSelectFieldTrigger>
                    }
                  />
                )}
              />
              {form.formState.errors.subjectId && (
                <p className="text-sm text-destructive mt-0.5">{form.formState.errors.subjectId.message}</p>
              )}
            </div>
            {formType === 'CLASS' && (
              <>
                <Label htmlFor={`${formId}-class`}>Class</Label>
                <div>
                  <Controller
                    control={form.control}
                    name="classId"
                    render={({ field }) => (
                      <ClassSelectPopover
                        selectedClass={displayClass}
                        onSelectClass={(c) => {
                          setSelectedClass(c);
                          field.onChange(c?.id ?? null);
                        }}
                        subjectId={formSubjectId ?? null}
                        placeholder="Select class"
                        disabled={isUpdating}
                        trigger={
                          <SearchableSelectFieldTrigger id={`${formId}-class`} disabled={isUpdating}>
                            {displayClass?.long_name?.trim() ?? displayClass?.short_name ?? displayClass?.id ?? 'Select class'}
                          </SearchableSelectFieldTrigger>
                        }
                      />
                    )}
                  />
                </div>
              </>
            )}
          </>
        )}
      </PropertyForm>
    </form>
  );
}
