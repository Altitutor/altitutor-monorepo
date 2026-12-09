"use client";

import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { Supabase, type Tables, type TablesUpdate } from '@altitutor/shared';
import { Label, SearchableSelect, SearchableSelectFieldTrigger, CalendarEventTimes, DurationPicker, ScheduleClockFields, useScheduleClock } from '@altitutor/ui';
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
    subjectId: z.string().optional().nullable(),
    classId: z.string().optional().nullable(),
  })
  .refine((data) => data.type !== 'DRAFTING' || Boolean(data.subjectId), {
    message: 'Subject is required for drafting sessions',
    path: ['subjectId'],
  });

export type SessionEditFormData = z.infer<typeof sessionEditSchema> & {
  startAt: string;
  endAt: string;
};

export function sessionEditUpdate(data: SessionEditFormData): TablesUpdate<'sessions'> {
  return {
    type: data.type,
    start_at: data.startAt,
    end_at: data.endAt,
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

  const schedule = useScheduleClock(session.start_at ?? null);
  const originalDuration = session.start_at && session.end_at
    ? Date.parse(session.end_at) - Date.parse(session.start_at)
    : null;
  const [duration, setDuration] = useState<number | null>(null);
  const durationMs = duration === null ? originalDuration : duration * 60_000;
  const endAt = schedule.instant && durationMs && durationMs > 0
    ? new Date(Date.parse(schedule.instant) + durationMs).toISOString() : null;
  const [scheduleError, setScheduleError] = useState<string | null>(null);

  const defaultValues: z.infer<typeof sessionEditSchema> = {
    type: sessionEditSchema.shape.type.safeParse(session.type).data ?? 'CLASS',
    subjectId: session.subject?.id ?? session.class?.subject?.id ?? session.subject_id ?? null,
    classId: session.class_id ?? null,
  };

  const form = useForm<z.infer<typeof sessionEditSchema>>({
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
      onSubmit={form.handleSubmit(async (data) => {
        if (!schedule.instant || !endAt) {
          setScheduleError('Choose a valid start time and duration.');
          return;
        }
        setScheduleError(null);
        await onSubmit?.({ ...data, startAt: schedule.instant, endAt });
      })}
      className="space-y-4"
    >
      <ScheduleClockFields clock={schedule} disabled={isUpdating} />
      <PropertyForm className="items-center">
        <Label htmlFor={`${formId}-duration`}>Duration</Label>
        <DurationPicker
          id={`${formId}-duration`}
          value={duration ?? (originalDuration && originalDuration > 0 ? Math.round(originalDuration / 60_000) : null)}
          onChange={setDuration}
          disabled={isUpdating}
        />
      </PropertyForm>
      {schedule.instant && endAt && <CalendarEventTimes start={schedule.instant} end={endAt} timezones={schedule.timezones} showDate />}
      {scheduleError && <p role="alert" className="text-sm text-destructive">{scheduleError}</p>}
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
