'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Loader2, Plus, Trash2 } from 'lucide-react';
import {
  Button,
  Input,
  Label,
  SearchableSelect,
  SmartDatePickerField,
  TimePicker,
  DurationPicker,
  addMinutesToTime,
  durationMinutesBetween,
  shiftStartKeepingDuration,
  useToast,
} from '@altitutor/ui';
import { schedulingDateKey, type Tables } from '@altitutor/shared';
import { useCalendarTimezone } from '@/features/scheduling/hooks/useCalendarTimezone';
import { useVenueTimezone } from '@/features/scheduling/hooks/useVenueTimezone';
import { SubjectSelectPopover } from '@/features/subjects/components/SubjectSelectPopover';
import { AdminDialogShell } from '@/shared/components';
import { cn, getErrorMessage, showEntityCreatedToast } from '@/shared/utils';
import { useApplyClassSchedule, usePreviewClassSchedule } from '../hooks/useClassesQuery';
import type {
  ClassBillingType,
  ClassSchedulePlan,
  ClassScheduleProposal,
  ClassScheduleRow,
  ScheduledOfferingType,
} from '../types/schedule';
import {
  buildClassScheduleProposal,
  resolveScheduleEffectiveFrom,
  validateClassScheduleRows,
} from '../utils/classScheduleForm';
import { GeneratedTimetablePreview } from './GeneratedTimetablePreview';
import { PropertyForm } from '@/shared/components/PropertyForm';

const DAY_OPTIONS = [
  { value: 0, label: 'Sunday' },
  { value: 1, label: 'Monday' },
  { value: 2, label: 'Tuesday' },
  { value: 3, label: 'Wednesday' },
  { value: 4, label: 'Thursday' },
  { value: 5, label: 'Friday' },
  { value: 6, label: 'Saturday' },
] as const;

const FREQUENCY_OPTIONS = [
  { value: 1 as const, label: 'Every week' },
  { value: 2 as const, label: 'Every fortnight' },
];

const BILLING_TYPE_OPTIONS: Array<{ value: ClassBillingType; label: string }> = [
  { value: 'CLASS', label: 'Class' },
  { value: 'EXAM_COURSE', label: 'Exam course' },
  { value: 'DRAFTING', label: 'Drafting' },
];

const OFFERING_TYPE_OPTIONS: Array<{ value: ScheduledOfferingType; label: string }> = [
  { value: 'CLASS', label: 'Class' },
  { value: 'HOMEWORK_HELP', label: 'Homework Help' },
];

const STEP_TITLES = ['Offering details', 'Repeating timetable', 'Review sessions'];

interface AddClassModalProps {
  isOpen: boolean;
  onClose: () => void;
  onClassAdded: () => void;
}

function newScheduleRow(): ClassScheduleRow {
  return {
    id: crypto.randomUUID(),
    dayOfWeek: 1,
    startTime: '16:00',
    endTime: '17:30',
    room: '',
  };
}

export function AddClassModal({ isOpen, onClose, onClassAdded }: AddClassModalProps) {
  const router = useRouter();
  const { toast } = useToast();
  const previewMutation = usePreviewClassSchedule();
  const applyMutation = useApplyClassSchedule();
  const { data: venueTimezone, isError: venueTimezoneError } = useVenueTimezone(isOpen);
  const { data: calendarTimezone } = useCalendarTimezone(isOpen);
  const venueToday = venueTimezone ? schedulingDateKey(new Date(), venueTimezone) : '';
  const [step, setStep] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [classId, setClassId] = useState('');
  const [cohortLabel, setCohortLabel] = useState('');
  const [offeringType, setOfferingType] = useState<ScheduledOfferingType>('CLASS');
  const [selectedSubject, setSelectedSubject] = useState<Tables<'subjects'> | null>(null);
  const [billingType, setBillingType] = useState<ClassBillingType>('CLASS');
  const [chosenStartDate, setStartDate] = useState<string | null>(null);
  const [chosenEndDate, setEndDate] = useState<string | null>(null);
  const startDate = chosenStartDate ?? venueToday;
  const endDate = chosenEndDate ?? (venueToday ? `${venueToday.slice(0, 4)}-12-31` : '');
  const [frequencyWeeks, setFrequencyWeeks] = useState<1 | 2>(1);
  const [rows, setRows] = useState<ClassScheduleRow[]>([]);
  const [proposal, setProposal] = useState<ClassScheduleProposal | null>(null);
  const [plan, setPlan] = useState<ClassSchedulePlan | null>(null);

  const reset = () => {
    setStep(0);
    setError(null);
    setClassId(crypto.randomUUID());
    setCohortLabel('');
    setOfferingType('CLASS');
    setSelectedSubject(null);
    setBillingType('CLASS');
    setStartDate(null);
    setEndDate(null);
    setFrequencyWeeks(1);
    setRows([newScheduleRow()]);
    setProposal(null);
    setPlan(null);
  };

  useEffect(() => {
    if (isOpen) {
      reset();
    }
    // Reset is intentionally scoped to dialog openings.
  }, [isOpen]);

  const updateRow = (id: string, patch: Partial<ClassScheduleRow>) => {
    setRows((current) => current.map((row) => (row.id === id ? { ...row, ...patch } : row)));
    setPlan(null);
  };

  const validateDetails = () => {
    if (offeringType === 'CLASS' && !selectedSubject) return 'A subject is required for a Class.';
    if (!startDate || !endDate) return 'Offering start and end dates are required.';
    if (endDate < startDate) return 'Offering end date must be on or after its start date.';
    if (endDate < venueToday) return 'Offering end date must be today or later. Sessions are only created from today.';
    return null;
  };

  const handleNext = async () => {
    setError(null);
    if (step === 0) {
      const detailsError = validateDetails();
      if (detailsError) {
        setError(detailsError);
        return;
      }
      setStep(1);
      return;
    }

    if (!venueTimezone) return;
    const rowsError = validateClassScheduleRows(rows);
    if (rowsError) {
      setError(rowsError);
      return;
    }

    const nextProposal = buildClassScheduleProposal({
      classId,
      sessionType: offeringType,
      subjectId: offeringType === 'CLASS' ? selectedSubject?.id ?? null : null,
      billingType: offeringType === 'CLASS' ? billingType : null,
      cohortLabel,
      startDate,
      endDate,
      effectiveFrom: resolveScheduleEffectiveFrom(startDate, venueToday),
      timezone: venueTimezone,
      frequencyWeeks,
      rows,
    });

    try {
      const nextPlan = await previewMutation.mutateAsync(nextProposal);
      setProposal(nextProposal);
      setPlan(nextPlan);
      setStep(2);
    } catch (previewError) {
      setError(getErrorMessage(previewError));
    }
  };

  const handleConfirm = async () => {
    if (!proposal || !plan) return;
    setError(null);
    try {
      const result = await applyMutation.mutateAsync({
        proposal,
        expectedProposalHash: plan.proposal_hash,
      });
      showEntityCreatedToast({
        toast,
        router,
        entityType: 'class',
        entityId: result.class_id ?? classId,
        message: 'Class and Sessions created successfully.',
      });
      onClassAdded();
      onClose();
    } catch (applyError) {
      setError(getErrorMessage(applyError));
    }
  };

  const isBusy = previewMutation.isPending || applyMutation.isPending;

  return (
    <AdminDialogShell
      fillHeight
      open={isOpen}
      onClose={onClose}
      title="Add Class"
      subtitle={`Step ${step + 1} of 3: ${STEP_TITLES[step]}`}
      contentClassName="md:max-w-[760px]"
      headerExtra={
        <div className="px-6 pb-4">
          <div className="flex gap-2" aria-label="Class creation progress">
            {STEP_TITLES.map((title, index) => (
              <div
                key={title}
                className={cn('h-1 flex-1 rounded-full', index <= step ? 'bg-primary' : 'bg-muted')}
              />
            ))}
          </div>
        </div>
      }
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <div>
            {step > 0 && (
              <Button type="button" variant="outline" disabled={isBusy} onClick={() => setStep((current) => current - 1)}>
                Back
              </Button>
            )}
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={isBusy}>Cancel</Button>
            {step < 2 ? (
              <Button type="button" onClick={handleNext} disabled={isBusy || !venueTimezone}>
                {previewMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {step === 1 ? 'Preview sessions' : 'Next'}
              </Button>
            ) : (
              <Button type="button" onClick={handleConfirm} disabled={isBusy || !plan}>
                {applyMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Create Class
              </Button>
            )}
          </div>
        </div>
      }
    >
      {!venueTimezone && <p role={venueTimezoneError ? 'alert' : 'status'} className="mb-4 text-sm">
        {venueTimezoneError ? 'Unable to load the venue timezone. Reopen this form to retry.' : 'Loading venue timezone…'}
      </p>}
      {error && <div className="mb-4 rounded-md bg-destructive/10 p-3 text-sm text-destructive">{error}</div>}

      <div className="space-y-5">
          {step === 0 && (
            <div className="space-y-5">
              <PropertyForm className="items-center">
                <Label>Offering type *</Label>
                <SearchableSelect<(typeof OFFERING_TYPE_OPTIONS)[number]>
                  items={OFFERING_TYPE_OPTIONS}
                  value={OFFERING_TYPE_OPTIONS.find((option) => option.value === offeringType) ?? null}
                  onValueChange={(option) => {
                    setOfferingType(option?.value ?? 'CLASS');
                    setPlan(null);
                  }}
                  getItemId={(option) => option.value}
                  getItemLabel={(option) => option.label}
                  placeholder="Select offering type"
                />
                {offeringType === 'CLASS' ? <>
                  <Label>Subject *</Label>
                  <div className="w-full">
                    <SubjectSelectPopover
                      selectedSubject={selectedSubject}
                      onSelectSubject={setSelectedSubject}
                      placeholder="Select subject"
                    />
                  </div>
                </> : null}
                <Label htmlFor="cohort-label">Offering name / code</Label>
                <Input
                  id="cohort-label"
                  value={cohortLabel}
                  onChange={(event) => setCohortLabel(event.target.value)}
                  placeholder="A, B, Interview Course"
                />
                {offeringType === 'CLASS' ? <>
                  <Label>Billing type *</Label>
                  <SearchableSelect<(typeof BILLING_TYPE_OPTIONS)[number]>
                    items={BILLING_TYPE_OPTIONS}
                    value={BILLING_TYPE_OPTIONS.find((option) => option.value === billingType) ?? null}
                    onValueChange={(option) => setBillingType(option?.value ?? 'CLASS')}
                    getItemId={(option) => option.value}
                    getItemLabel={(option) => option.label}
                    placeholder="Select billing type"
                  />
                </> : <>
                  <Label>Student billing</Label>
                  <p className="text-sm text-muted-foreground">Free — students are not billed.</p>
                </>}
                <Label>Start date *</Label>
                <SmartDatePickerField value={startDate} onChange={(value) => setStartDate(value ?? '')} />
                <Label>End date *</Label>
                <SmartDatePickerField
                  value={endDate}
                  onChange={(value) => setEndDate(value ?? '')}
                  minDate={startDate > venueToday ? startDate : venueToday || undefined}
                />
              </PropertyForm>
              <p className="text-sm text-muted-foreground">
                {venueTimezone
                  ? `The timetable repeats in ${venueTimezone.replaceAll('_', ' ')}. Sessions are generated from today or the offering start date, whichever is later.`
                  : 'Sessions are generated from today or the offering start date, whichever is later.'}
              </p>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-5">
              <PropertyForm className="items-center">
                <Label>Repeat</Label>
                <SearchableSelect<(typeof FREQUENCY_OPTIONS)[number]>
                  items={FREQUENCY_OPTIONS}
                  value={FREQUENCY_OPTIONS.find((option) => option.value === frequencyWeeks) ?? null}
                  onValueChange={(option) => {
                    setFrequencyWeeks(option?.value ?? 1);
                    setPlan(null);
                  }}
                  getItemId={(option) => String(option.value)}
                  getItemLabel={(option) => option.label}
                />
              </PropertyForm>

              <div className="space-y-3 border-t pt-5">
                {rows.map((row, index) => (
                  <div key={row.id} className="grid gap-3 rounded-md border p-3 md:grid-cols-[1.2fr_1fr_1fr_1.2fr_auto]">
                    <div className="flex min-w-0 flex-col gap-2">
                      <Label>Day {index + 1}</Label>
                      <SearchableSelect<(typeof DAY_OPTIONS)[number]>
                        items={[...DAY_OPTIONS]}
                        value={DAY_OPTIONS.find((day) => day.value === row.dayOfWeek) ?? null}
                        onValueChange={(day) => updateRow(row.id, { dayOfWeek: day?.value ?? 1 })}
                        getItemId={(day) => String(day.value)}
                        getItemLabel={(day) => day.label}
                        fullWidth
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor={`start-${row.id}`}>Start</Label>
                      <TimePicker
                        id={`start-${row.id}`}
                        aria-label={`Start time for day ${index + 1}`}
                        value={row.startTime}
                        onChange={(startTime) => {
                          const next = shiftStartKeepingDuration(row.startTime, row.endTime, startTime);
                          if (next) updateRow(row.id, next);
                        }}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor={`duration-${row.id}`}>Duration</Label>
                      <DurationPicker
                        id={`duration-${row.id}`}
                        aria-label={`Duration for day ${index + 1}`}
                        value={durationMinutesBetween(row.startTime, row.endTime)}
                        onChange={(minutes) => {
                          const endTime = addMinutesToTime(row.startTime, minutes);
                          if (endTime) updateRow(row.id, { endTime });
                        }}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor={`room-${row.id}`}>Room</Label>
                      <Input
                        id={`room-${row.id}`}
                        value={row.room}
                        onChange={(event) => updateRow(row.id, { room: event.target.value })}
                        placeholder="Optional"
                      />
                    </div>
                    <div className="flex items-end">
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                        aria-label={`Remove schedule row ${index + 1}`}
                        disabled={rows.length === 1}
                        onClick={() => setRows((current) => current.filter((item) => item.id !== row.id))}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                ))}
                <Button type="button" variant="outline" onClick={() => setRows((current) => [...current, newScheduleRow()])}>
                  <Plus className="mr-2 h-4 w-4" /> Add day / time
                </Button>
              </div>
            </div>
          )}

          {step === 2 && plan && (
            <div className="space-y-5">
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-md border p-3">
                  <div className="text-2xl font-semibold">{plan.counts.create}</div>
                  <div className="text-sm text-muted-foreground">Sessions to create</div>
                </div>
                <div className="rounded-md border p-3">
                  <div className="text-2xl font-semibold">{plan.counts.preserve}</div>
                  <div className="text-sm text-muted-foreground">Sessions kept</div>
                </div>
                <div className="rounded-md border p-3">
                  <div className="text-2xl font-semibold">{plan.counts.cancel}</div>
                  <div className="text-sm text-muted-foreground">Future Sessions removed</div>
                </div>
              </div>

              {plan.counts.protected > 0 && (
                <div className="flex gap-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  {plan.counts.protected} exceptional or enriched Sessions will be kept unchanged.
                </div>
              )}

              {plan.conflicts.length > 0 && (
                <div className="rounded-md border border-amber-300 p-3 text-sm">
                  <div className="font-medium">Warnings</div>
                  {plan.conflicts.map((conflict) => <p key={conflict.message}>{conflict.message}</p>)}
                </div>
              )}

              <GeneratedTimetablePreview
                occurrences={plan.occurrences}
                timezone={proposal?.timezone ?? venueTimezone}
                venueTimezone={proposal?.timezone ?? venueTimezone}
                calendarTimezone={calendarTimezone ?? undefined}
              />
            </div>
          )}
      </div>
    </AdminDialogShell>
  );
}
