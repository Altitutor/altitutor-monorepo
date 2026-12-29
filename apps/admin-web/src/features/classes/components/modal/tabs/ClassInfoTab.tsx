'use client';

import { useEffect, useRef, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { AlertTriangle, Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import { DEFAULT_VENUE_TIMEZONE, schedulingDateKey, type Tables } from '@altitutor/shared';
import { Badge, Button, ClassStatusBadge, DurationPicker, Input, Label, SearchableSelect, SmartDatePickerField, TimePicker, addMinutesToTime, durationMinutesBetween, shiftStartKeepingDuration } from '@altitutor/ui';
import { getSubjectColorStyle } from '@/shared/utils';
import { formatCurrency } from '@/shared/utils/pricing';
import { formatTime, getDayOfWeek } from '@/shared/utils/datetime';
import { useCalendarTimezone } from '@/features/scheduling/hooks/useCalendarTimezone';
import { useVenueTimezone } from '@/features/scheduling/hooks/useVenueTimezone';
import { useBillingPricing, useSubjectPricingOverrides } from '@/features/billing';
import { useApplyClassSchedule, useClassScheduleTimeline, usePreviewClassSchedule } from '../../../hooks/useClassesQuery';
import type { ClassBillingType, ClassSchedulePlan, ClassScheduleProposal, ClassScheduleRow, ScheduledOfferingType, StoredClassSchedule } from '../../../types/schedule';
import { buildClassScheduleProposal, resolveClassScheduleRows, resolveScheduleEffectiveFrom, validateClassScheduleRows } from '../../../utils/classScheduleForm';
import { calculateStandardClassSessionPrice, resolveStandardClassRate } from '../../../utils/classPricing';
import { partitionClassScheduleTimeline } from '../../../utils/classScheduleTimeline';
import { GeneratedTimetablePreview } from '../../GeneratedTimetablePreview';
import { PropertyForm, PropertyFormRow } from '@/shared/components/PropertyForm';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((label, value) => ({ label, value }));
const FREQUENCIES = [{ label: 'Every week', value: 1 as const }, { label: 'Every fortnight', value: 2 as const }];
const STATUSES = [{ label: 'Active', value: 'ACTIVE' as const }, { label: 'Inactive', value: 'INACTIVE' as const }];
const BILLING_TYPES: Array<{ label: string; value: ClassBillingType }> = [
  { label: 'Class', value: 'CLASS' },
  { label: 'Exam course', value: 'EXAM_COURSE' },
  { label: 'Drafting', value: 'DRAFTING' },
];
const OFFERING_TYPES: Array<{ label: string; value: ScheduledOfferingType }> = [
  { label: 'Class', value: 'CLASS' },
  { label: 'Homework Help', value: 'HOMEWORK_HELP' },
];

function billingTypeLabel(value: ClassBillingType | null): string {
  if (!value) return 'Free';
  return BILLING_TYPES.find((option) => option.value === value)?.label ?? value;
}

interface ClassInfoTabProps {
  classData: Tables<'classes'>;
  subject?: Tables<'subjects'> | null;
  subjects: Tables<'subjects'>[];
  isEditing: boolean;
  isLoading: boolean;
  onEdit: () => void;
  onCancelEdit: () => void;
  onSaved: () => void;
}

interface ScheduleConfigurationCardProps {
  title: string;
  revision: StoredClassSchedule;
  subjectId: string | null;
  pricingDate: string;
  pricing: Tables<'billing_pricing'>[];
  overrides: Tables<'billing_pricing_overrides'>[];
  isPricingLoading: boolean;
}

function ScheduleConfigurationCard({
  title,
  revision,
  subjectId,
  pricingDate,
  pricing,
  overrides,
  isPricingLoading,
}: ScheduleConfigurationCardProps) {
  const standardRate = revision.sessionType === 'CLASS' && revision.billingType
    ? resolveStandardClassRate(
        revision.billingType,
        subjectId,
        new Date(`${pricingDate}T12:00:00Z`),
        pricing,
        overrides
      )
    : null;

  return (
    <div className="space-y-3 rounded-md border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-medium">{title}</h4>
        <Badge variant="outline">
          {revision.sessionType === 'HOMEWORK_HELP' ? 'Homework Help · Free' : billingTypeLabel(revision.billingType)}
        </Badge>
      </div>
      {revision.scheduleType === 'CUSTOM' || revision.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Custom timetable — see Sessions for dated times and prices.</p>
      ) : (
        <div className="divide-y">
          {revision.rows.map((row) => {
            const sessionPrice = revision.sessionType === 'CLASS'
              ? calculateStandardClassSessionPrice(row.startTime, row.endTime, standardRate)
              : null;
            return (
              <div key={row.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-sm first:pt-0 last:pb-0">
                <div>
                  <span>{getDayOfWeek(row.dayOfWeek)} {formatTime(row.startTime)}–{formatTime(row.endTime)}</span>
                  {row.room ? <span className="text-muted-foreground"> · {row.room}</span> : null}
                </div>
                <span className="font-medium">
                  {revision.sessionType === 'HOMEWORK_HELP'
                    ? 'Free'
                    : isPricingLoading
                    ? 'Loading price…'
                    : sessionPrice
                      ? `${formatCurrency(sessionPrice.amountCents, sessionPrice.currency)}/session`
                      : 'Price not configured'}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function ClassInfoTab({ classData, subject, subjects, isEditing, isLoading, onEdit, onCancelEdit, onSaved }: ClassInfoTabProps) {
  const { data: venueTimezone } = useVenueTimezone(isEditing);
  const { data: calendarTimezone } = useCalendarTimezone(isEditing);
  const scheduleTimezone = classData.schedule_timezone ?? DEFAULT_VENUE_TIMEZONE;
  const today = schedulingDateKey(new Date(), scheduleTimezone);
  const earliestEffectiveDate = resolveScheduleEffectiveFrom(classData.session_start_date, today);
  const { data: scheduleTimeline, isLoading: isScheduleLoading } = useClassScheduleTimeline(classData.id);
  const { data: billingPricing = [], isLoading: isBillingPricingLoading } = useBillingPricing();
  const { data: pricingOverrides = [], isLoading: isPricingOverridesLoading } = useSubjectPricingOverrides();
  const storedSchedule = scheduleTimeline?.[scheduleTimeline.length - 1];
  const previewMutation = usePreviewClassSchedule();
  const applyMutation = useApplyClassSchedule();
  const [level, setLevel] = useState('');
  const [sessionType, setSessionType] = useState<ScheduledOfferingType>('CLASS');
  const [subjectId, setSubjectId] = useState<string | null>(null);
  const [billingType, setBillingType] = useState<ClassBillingType>('CLASS');
  const [rows, setRows] = useState<ClassScheduleRow[]>([]);
  const [frequencyWeeks, setFrequencyWeeks] = useState<1 | 2>(1);
  const [classStatus, setClassStatus] = useState<'ACTIVE' | 'INACTIVE'>('ACTIVE');
  const [effectiveFrom, setEffectiveFrom] = useState(today);
  const [endDate, setEndDate] = useState(classData.session_end_date);
  const [proposal, setProposal] = useState<ClassScheduleProposal | null>(null);
  const [plan, setPlan] = useState<ClassSchedulePlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const actionsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isEditing || isScheduleLoading || scheduleTimeline === undefined) return;
    setLevel(classData.cohort_label ?? classData.level ?? '');
    setSessionType(storedSchedule?.sessionType ?? (classData.session_type === 'HOMEWORK_HELP' ? 'HOMEWORK_HELP' : 'CLASS'));
    setSubjectId(classData.subject_id);
    setBillingType(storedSchedule?.billingType ?? classData.billing_type ?? 'CLASS');
    setRows(resolveClassScheduleRows(storedSchedule?.rows, {
      dayOfWeek: classData.day_of_week, startTime: classData.start_time, endTime: classData.end_time, room: classData.room,
    }, () => crypto.randomUUID()));
    setFrequencyWeeks(storedSchedule?.frequencyWeeks ?? 1);
    setClassStatus(classData.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE');
    setEffectiveFrom(
      storedSchedule?.effectiveFrom && storedSchedule.effectiveFrom >= earliestEffectiveDate
        ? storedSchedule.effectiveFrom
        : earliestEffectiveDate
    );
    setEndDate(classData.session_end_date);
    setProposal(null); setPlan(null); setError(null);
  }, [classData, earliestEffectiveDate, isEditing, isScheduleLoading, scheduleTimeline, storedSchedule]);

  useEffect(() => {
    if (error) actionsRef.current?.scrollIntoView({ block: 'nearest' });
  }, [error]);

  const markChanged = () => { setProposal(null); setPlan(null); setError(null); };
  const updateRow = (id: string, patch: Partial<ClassScheduleRow>) => {
    setRows((current) => current.map((row) => row.id === id ? { ...row, ...patch } : row));
    markChanged();
  };

  const preview = async () => {
    if (sessionType === 'CLASS' && !subjectId) return setError('A subject is required for a Class.');
    const validationError = validateClassScheduleRows(rows);
    if (validationError) return setError(validationError);
    if (!endDate || endDate < classData.session_start_date) return setError('The Class end date must be on or after its start date.');
    if (endDate < earliestEffectiveDate) {
      return setError(`Extend the session end date to ${format(parseISO(earliestEffectiveDate), 'd MMM yyyy')} or later.`);
    }
    if (effectiveFrom < earliestEffectiveDate || effectiveFrom > endDate) {
      const earliest = format(parseISO(earliestEffectiveDate), 'd MMM yyyy');
      const latest = format(parseISO(endDate), 'd MMM yyyy');
      return setError(`Choose an effective date between ${earliest} and ${latest}.`);
    }
    const nextProposal = buildClassScheduleProposal({
      classId: classData.id, sessionType,
      subjectId: sessionType === 'CLASS' ? subjectId : null,
      cohortLabel: level, startDate: classData.session_start_date, endDate,
      billingType: sessionType === 'CLASS' ? billingType : null,
      effectiveFrom, timezone: scheduleTimezone, anchorDate: storedSchedule?.anchorDate ?? classData.session_start_date, frequencyWeeks, rows, status: classStatus,
    });
    setError(null);
    try {
      setPlan(await previewMutation.mutateAsync(nextProposal));
      setProposal(nextProposal);
    } catch (previewError) {
      setError(previewError instanceof Error ? previewError.message : 'Unable to preview these changes.');
    }
  };

  const apply = async () => {
    if (!proposal || !plan) return;
    try {
      await applyMutation.mutateAsync({ proposal, expectedProposalHash: plan.proposal_hash });
      onSaved();
    } catch (applyError) {
      setError(applyError instanceof Error ? applyError.message : 'Unable to update this Class.');
    }
  };
  const busy = isLoading || isScheduleLoading || previewMutation.isPending || applyMutation.isPending;
  const { current: currentSchedule, upcoming: upcomingSchedules } = partitionClassScheduleTimeline(
    scheduleTimeline,
    today
  );
  const endedSchedule = !currentSchedule && upcomingSchedules.length === 0
    ? scheduleTimeline?.find((revision) => revision.effectiveTo < today)
    : undefined;
  const isPricingLoading = isBillingPricingLoading || isPricingOverridesLoading;

  if (isEditing) {
    return (
      <form id="class-edit-form" className="flex min-h-0 flex-1 flex-col gap-6" onSubmit={(event) => { event.preventDefault(); void (plan ? apply() : preview()); }}>
        {busy && rows.length === 0 ? <div className="flex justify-center p-10"><Loader2 className="h-5 w-5 animate-spin" /></div> : !plan ? <>
          <PropertyForm className="items-center">
            <Label>Offering type:</Label>
            <div>
              <SearchableSelect<(typeof OFFERING_TYPES)[number]> items={OFFERING_TYPES} value={OFFERING_TYPES.find((item) => item.value === sessionType) ?? null} onValueChange={(item) => { setSessionType(item?.value ?? 'CLASS'); markChanged(); }} getItemId={(item) => item.value} getItemLabel={(item) => item.label} disabled />
              <p className="mt-1 text-xs text-muted-foreground">Type is fixed after Sessions have been generated.</p>
            </div>
            <Label htmlFor="level">Level:</Label>
            <Input id="level" value={level} onChange={(event) => { setLevel(event.target.value); markChanged(); }} disabled={busy} placeholder="e.g., A/B/C/D" />

            {sessionType === 'CLASS' ? <>
              <Label>Subject:</Label>
              <SearchableSelect<Tables<'subjects'>> items={subjects} value={subjects.find((item) => item.id === subjectId) ?? null} onValueChange={(item) => { setSubjectId(item?.id ?? null); markChanged(); }} getItemLabel={(item) => item.long_name ?? ''} getItemId={(item) => item.id} placeholder="Select subject" disabled={busy} />

              <Label>Billing type:</Label>
              <SearchableSelect<(typeof BILLING_TYPES)[number]> items={BILLING_TYPES} value={BILLING_TYPES.find((item) => item.value === billingType) ?? null} onValueChange={(item) => { setBillingType(item?.value ?? 'CLASS'); markChanged(); }} getItemId={(item) => item.value} getItemLabel={(item) => item.label} placeholder="Select billing type" disabled={busy} />
            </> : <>
              <Label>Student billing:</Label><p className="text-sm text-muted-foreground">Free — students are not billed.</p>
            </>}

            <Label>Status:</Label>
            <SearchableSelect<(typeof STATUSES)[number]> items={STATUSES} value={STATUSES.find((item) => item.value === classStatus) ?? null} onValueChange={(item) => { setClassStatus(item?.value ?? 'ACTIVE'); markChanged(); }} getItemId={(item) => item.value} getItemLabel={(item) => item.label} disabled={busy} />

            <Label>Session start date:</Label>
            <div className="text-sm">{format(new Date(classData.session_start_date), 'MMM d, yyyy')}</div>

            <Label>Session end date:</Label>
            <SmartDatePickerField value={endDate} minDate={effectiveFrom || classData.session_start_date} onChange={(value) => { setEndDate(value ?? ''); markChanged(); }} />

            <Label htmlFor="class-schedule-effective-date">
              Changes effective from:
              <span className="sr-only"> {effectiveFrom ? format(parseISO(effectiveFrom), 'd MMM yyyy') : 'Select date'}</span>
            </Label>
            <SmartDatePickerField id="class-schedule-effective-date" value={effectiveFrom} minDate={today} onChange={(value) => { setEffectiveFrom(value ?? ''); markChanged(); }} />

            <Label>Repeat:</Label>
            <SearchableSelect<(typeof FREQUENCIES)[number]> items={FREQUENCIES} value={FREQUENCIES.find((item) => item.value === frequencyWeeks) ?? null} onValueChange={(item) => { setFrequencyWeeks(item?.value ?? 1); markChanged(); }} getItemId={(item) => String(item.value)} getItemLabel={(item) => item.label} disabled={busy} />
          </PropertyForm>
          <div className="space-y-3 border-t pt-6">
            <div><h3 className="font-medium">Repeating timetable</h3><p className="text-sm text-muted-foreground">Add every day and time this class runs. Changes only reconcile future Sessions.</p></div>
            {rows.map((row, index) => <div key={row.id} className="grid gap-3 rounded-md border p-3 md:grid-cols-[1.2fr_1fr_1fr_1.2fr_auto]">
              <div className="flex min-w-0 flex-col gap-2"><Label>Day {index + 1}</Label><SearchableSelect<(typeof DAYS)[number]> items={DAYS} value={DAYS.find((day) => day.value === row.dayOfWeek) ?? null} onValueChange={(day) => updateRow(row.id, { dayOfWeek: day?.value ?? 1 })} getItemId={(day) => String(day.value)} getItemLabel={(day) => day.label} disabled={busy} fullWidth /></div>
              <div className="space-y-2"><Label>Start</Label><TimePicker aria-label={`Start time for schedule row ${index + 1}`} value={row.startTime} disabled={busy} onChange={(startTime) => { const next = shiftStartKeepingDuration(row.startTime, row.endTime, startTime); if (next) updateRow(row.id, next); }} /></div>
              <div className="space-y-2"><Label>Duration</Label><DurationPicker aria-label={`Duration for schedule row ${index + 1}`} value={durationMinutesBetween(row.startTime, row.endTime)} disabled={busy} onChange={(minutes) => { const endTime = addMinutesToTime(row.startTime, minutes); if (endTime) updateRow(row.id, { endTime }); }} /></div>
              <div className="space-y-2"><Label>Room</Label><Input value={row.room} disabled={busy} onChange={(event) => updateRow(row.id, { room: event.target.value })} /></div>
              <div className="flex items-end"><Button type="button" size="icon" variant="ghost" className="text-destructive hover:bg-destructive/10 hover:text-destructive" aria-label={`Remove schedule row ${index + 1}`} disabled={busy || rows.length === 1} onClick={() => { setRows((current) => current.filter((item) => item.id !== row.id)); markChanged(); }}><Trash2 className="h-4 w-4" /></Button></div>
            </div>)}
            <Button type="button" variant="outline" disabled={busy} onClick={() => { setRows((current) => [...current, { id: crypto.randomUUID(), dayOfWeek: 1, startTime: '16:00', endTime: '17:30', room: '' }]); markChanged(); }}><Plus className="mr-2 h-4 w-4" />Add day / time</Button>
          </div>
        </> : <div className="space-y-4">
          <div><h3 className="font-medium">Review Class changes</h3><p className="text-sm text-muted-foreground">Confirm the future Session changes before they are applied.</p></div>
          <div className="grid grid-cols-3 gap-3"><div className="rounded-md border p-3"><strong className="block text-2xl">{plan.counts.create}</strong><span className="text-sm text-muted-foreground">create</span></div><div className="rounded-md border p-3"><strong className="block text-2xl">{plan.counts.cancel}</strong><span className="text-sm text-muted-foreground">remove</span></div><div className="rounded-md border p-3"><strong className="block text-2xl">{plan.counts.protected}</strong><span className="text-sm text-muted-foreground">protected</span></div></div>
          {plan.counts.protected > 0 && <div className="flex gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950"><AlertTriangle className="h-4 w-4 shrink-0" />Exceptional or enriched Sessions will remain unchanged.</div>}
          {plan.conflicts.length > 0 && <div className="rounded-md border border-amber-300 p-3 text-sm"><div className="font-medium">Warnings</div>{plan.conflicts.map((conflict) => <p key={conflict.message}>{conflict.message}</p>)}</div>}
          <GeneratedTimetablePreview
            occurrences={plan.occurrences}
            timezone={scheduleTimezone}
            venueTimezone={venueTimezone}
            calendarTimezone={calendarTimezone ?? undefined}
          />
          {plan.removals.length > 0 && <div className="max-h-64 divide-y overflow-y-auto rounded-md border">{plan.removals.map((removal) => <div key={removal.session_id} className="flex justify-between p-3 text-sm"><span>{new Date(removal.start_at).toLocaleString('en-AU', { timeZone: 'Australia/Adelaide' })}</span><span>{removal.action.toLowerCase()}</span></div>)}</div>}
          <Button type="button" variant="outline" disabled={busy} onClick={() => { setPlan(null); setProposal(null); }}>Back to editing</Button>
        </div>}
        <div ref={actionsRef} className="sticky bottom-0 z-10 -mx-4 mt-auto flex shrink-0 flex-col gap-2 border-t bg-background px-4 py-4">
          {error && <div role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-400">{error}</div>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={onCancelEdit}>Cancel</Button>
            <Button type="submit" disabled={busy || rows.length === 0}>
              {(previewMutation.isPending || applyMutation.isPending) && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {plan ? 'Apply offering changes' : 'Review changes'}
            </Button>
          </div>
        </div>
      </form>
    );
  }

  return <div className="space-y-6 pb-6 px-1 pt-4">
    <div className="flex items-center justify-between"><h3 className="text-lg font-semibold">Class information</h3><Button variant="outline" size="sm" onClick={onEdit}><Pencil className="h-4 w-4 mr-2" />Edit</Button></div>
    <PropertyForm>
      <PropertyFormRow label="Offering type">
        {classData.session_type === 'HOMEWORK_HELP' ? 'Homework Help' : 'Class'}
      </PropertyFormRow>
      <PropertyFormRow label="Level">
        {classData.level || '-'}
      </PropertyFormRow>
      <PropertyFormRow label="Status">
        <div>
          <ClassStatusBadge value={classData.status === 'ACTIVE' || classData.status === 'INACTIVE' ? classData.status : null} />
        </div>
      </PropertyFormRow>
      {classData.session_type === 'CLASS' ? (
        <PropertyFormRow label="Subject">
          {subject ? (() => {
            const { style, textColorClass } = getSubjectColorStyle(subject);
            return (
              <div>
                <Badge
                  className={!subject.color ? 'bg-gray-100 text-gray-800' : textColorClass}
                  style={style.backgroundColor ? style : undefined}
                >
                  {subject.long_name ?? ''}
                </Badge>
              </div>
            );
          })() : '-'}
        </PropertyFormRow>
      ) : null}
      <PropertyFormRow label="Session start date">
        {classData.session_start_date ? format(new Date(classData.session_start_date), 'MMM d, yyyy') : 'Not set'}
      </PropertyFormRow>
      <PropertyFormRow label="Session end date">
        {classData.session_end_date ? format(new Date(classData.session_end_date), 'MMM d, yyyy') : 'Not set'}
      </PropertyFormRow>
    </PropertyForm>
    <div className="space-y-3">
      <h3 className="text-base font-semibold">Schedule and standard price</h3>
      {isScheduleLoading ? (
        <div className="flex justify-center p-6"><Loader2 className="h-5 w-5 animate-spin" /></div>
      ) : (
        <>
          {currentSchedule ? (
            <ScheduleConfigurationCard
              title="Current schedule"
              revision={currentSchedule}
              subjectId={classData.subject_id}
              pricingDate={today}
              pricing={billingPricing}
              overrides={pricingOverrides}
              isPricingLoading={isPricingLoading}
            />
          ) : null}
          {upcomingSchedules.map((revision) => (
            <ScheduleConfigurationCard
              key={revision.id}
              title={`${currentSchedule ? 'From' : 'Starts'} ${format(new Date(`${revision.effectiveFrom}T12:00:00Z`), 'MMM d, yyyy')}`}
              revision={revision}
              subjectId={classData.subject_id}
              pricingDate={revision.effectiveFrom}
              pricing={billingPricing}
              overrides={pricingOverrides}
              isPricingLoading={isPricingLoading}
            />
          ))}
          {endedSchedule ? (
            <ScheduleConfigurationCard
              title="Schedule"
              revision={endedSchedule}
              subjectId={classData.subject_id}
              pricingDate={today}
              pricing={billingPricing}
              overrides={pricingOverrides}
              isPricingLoading={isPricingLoading}
            />
          ) : null}
          {!currentSchedule && upcomingSchedules.length === 0 && !endedSchedule ? (
            <p className="text-sm text-muted-foreground">No active or upcoming schedule is configured.</p>
          ) : null}
        </>
      )}
    </div>
  </div>;
}
