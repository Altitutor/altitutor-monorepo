'use client';

import { useCallback, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { buildFutureSessionCharges } from '@altitutor/shared';
import { utcToAdelaideDate } from '@/features/bookings/utils/dateTimeHelpers';
import { pricingApi } from '@/features/billing/api/pricing';
import { subjectPricingOverridesApi } from '@/features/billing/api/subject-pricing-overrides';
import { fetchStudentSubsidies } from '@/features/students/api/subsidies';
import { formatCurrency } from '@/shared/utils/pricing';
import { formatDateTime } from '@/shared/utils';
import { EntityActionChip } from '@/shared/components/EntityActionChip';
import { useSessionsWithDetails } from '../../hooks/useSessionsQuery';
import type { StudentSession } from '../../types/absence';
import type { AbsenceFinancialEvidence } from '../../hooks/useIndependentAbsenceData';
import { SessionsCalendarView } from '../SessionsCalendarView';
import { absenceSessionLabel, type AbsenceDraft } from './AbsenceDecisionCard';

export function describeAbsenceInvoice(
  treatment: AbsenceDraft['treatment'],
  evidence: AbsenceFinancialEvidence | undefined,
  chargeableIfAttended: boolean,
  attended: boolean,
) {
  if (!evidence) return 'Invoice details unavailable';
  if (!chargeableIfAttended) return 'The original session is non-billable';
  if (attended) return 'The original is payable because attendance was recorded';
  const { invoice, line, credit } = evidence;
  if (treatment === 'charge') {
    if (credit) return 'Restore the original charge on a new invoice';
    if (invoice) return 'Keep the existing original charge';
    return 'Bill the original session as scheduled';
  }
  if (credit) return 'The original charge is already credited';
  if (!invoice || !line) return 'Skip the original session charge';
  if (line.amount_cents <= 0) return 'The original invoice has no charge to credit';
  if (invoice.status === 'draft') return 'Credit the original charge after the draft invoice is finalized';
  if (invoice.status === 'paid') return 'Issue a credit note and apply the credit to the customer balance';
  return 'Issue a credit note against the original invoice';
}

type AttendanceBySession = NonNullable<ReturnType<typeof useSessionsWithDetails>['data']>['sessionStudents'];

export function findAbsenceAttendance(
  attendance: AttendanceBySession,
  id: string,
  studentId: string,
) {
  return attendance[id]?.find((attendee) => attendee.id === studentId);
}

export function getPreviousReplacement(session: StudentSession) {
  return session.replacementAssignmentId === session.sessionsStudentsId ? null : session.replacement;
}

export function PreviousReplacementEffect({
  session, evidence, attendance, studentId,
}: {
  session: StudentSession;
  evidence: Record<string, AbsenceFinancialEvidence>;
  attendance: AttendanceBySession;
  studentId: string;
}) {
  const previous = getPreviousReplacement(session);
  const assignmentId = session.replacementAssignmentId;
  if (!previous || !assignmentId) return null;
  const prior = evidence[assignmentId];
  const attended = findAbsenceAttendance(attendance, previous.id, studentId)?.actual_attended === true;
  let effect = 'Remove the original replacement booking without an invoice adjustment';
  if (attended) effect = 'Keep the attended replacement and its existing billing';
  else if (session.replacementPlannedAbsence) effect = 'Keep the previous replacement’s recorded absence and billing';
  else if (prior?.credit) effect = 'The previous replacement is already credited';
  else if (prior?.invoice && prior.line && prior.line.amount_cents > 0) {
    effect = prior.invoice.status === 'paid'
      ? 'Remove the booking and apply a credit note to the customer balance'
      : prior.invoice.status === 'draft'
        ? 'Remove the booking and credit the draft once finalized'
        : 'Remove the booking and issue a credit note against the previous replacement invoice';
  }
  return (
    <div className="space-y-1 rounded-md border bg-muted/30 p-2.5 text-sm">
      <p className="font-medium">Previous replacement</p>
      <div className="flex flex-wrap items-center gap-1.5">
        <EntityActionChip entityType="session" entityId={previous.id} label={absenceSessionLabel(previous)} />
        {prior?.invoice && <EntityActionChip entityType="invoice" entityId={prior.invoice.id} label={prior.invoice.stripe_invoice_number || 'Invoice'} />}
      </div>
      <p>{effect}</p>
    </div>
  );
}

const noInterviewRounds: [] = [];

export function AbsenceReview({
  sessions, decisions, studentId, studentName, evidence, attendance,
}: {
  sessions: StudentSession[];
  decisions: Record<string, AbsenceDraft>;
  studentId: string;
  studentName: string;
  evidence: Record<string, AbsenceFinancialEvidence>;
  attendance: AttendanceBySession;
}) {
  const firstDate = sessions[0]?.start_at ? utcToAdelaideDate(sessions[0].start_at) : undefined;
  const [dateRange, setDateRange] = useState<{ from: string; to: string }>();
  const changeRange = useCallback((from: string, to: string) => {
    setDateRange((previous) => previous?.from === from && previous.to === to ? previous : { from, to });
  }, []);
  const calendar = useSessionsWithDetails({
    studentId, rangeStart: dateRange?.from, rangeEnd: dateRange?.to,
    includeInactive: false,
  }, { enabled: !!dateRange });
  const pricing = useQuery({ queryKey: ['billing-pricing'], queryFn: pricingApi.getBillingPricing });
  const overrides = useQuery({ queryKey: ['subject-pricing-overrides'], queryFn: subjectPricingOverridesApi.getAllSubjectOverrides });
  const subsidies = useQuery({ queryKey: ['student-subsidies', studentId], queryFn: () => fetchStudentSubsidies(studentId) });
  const targets = sessions.flatMap(({ id }) => decisions[id]?.target ?? []);
  const absenceIds = new Set(sessions.map(({ id }) => id));
  const targetIds = new Set(targets.map(({ id }) => id));
  const removed = new Set(sessions.flatMap((session) => {
    const previous = getPreviousReplacement(session);
    return previous && previous.id !== decisions[session.id]?.target?.id && !session.replacementPlannedAbsence
      && findAbsenceAttendance(attendance, previous.id, studentId)?.actual_attended !== true ? [previous.id] : [];
  }));
  const rows = new Map([...(calendar.data?.sessions ?? []).filter((session) => !removed.has(session.id)),
    ...sessions, ...targets].map((session) => [session.id, session]));
  const calendarSource = {
    sessions: [...rows.values()],
    classesById: { ...calendar.data?.classesById, ...Object.fromEntries([...sessions, ...targets].flatMap((item) => item.class ? [[item.class.id, item.class]] : [])) },
    subjectsById: { ...calendar.data?.subjectsById, ...Object.fromEntries([...sessions, ...targets].flatMap((item) => item.subject ? [[item.subject.id, item.subject]] : [])) },
    sessionStudents: calendar.data?.sessionStudents ?? {},
    sessionStaff: calendar.data?.sessionStaff ?? {},
    tutorLogs: calendar.data?.tutorLogs ?? {},
  };
  const pricingRows = targets.flatMap((target) => {
    const subjectId = target.subject_id ?? target.class?.subject_id;
    if (!target.billing_type || !subjectId || !target.start_at || !target.end_at) return [];
    return [{ id: target.id, subjectId, billingType: target.billing_type, startAt: target.start_at, endAt: target.end_at }];
  });
  const charges = pricing.data && overrides.data && subsidies.data
    ? buildFutureSessionCharges(pricingRows, {
      studentId, pricing: pricing.data, pricingOverrides: overrides.data, subsidies: subsidies.data,
    })
    : [];
  return (
    <>
      <section className="space-y-2" aria-label="Student calendar preview">
        <h3 className="font-semibold">{studentName}’s calendar</h3>
        <div className="rounded-lg border bg-card p-3">
          {calendar.isError && <p className="mb-2 text-sm text-destructive">The rest of the student’s calendar could not be loaded.</p>}
          <SessionsCalendarView
            compact
            initialDate={firstDate}
            source={calendarSource}
            roundEvents={noInterviewRounds}
            visibleProperties={['class']}
            onRangeChange={changeRange}
            renderSessionActions={(session) => absenceIds.has(session.id)
              ? <span className="rounded bg-muted px-1 text-[10px]">Absent</span>
              : targetIds.has(session.id) ? <span aria-label="Replacement" className="rounded bg-primary/15 px-1 text-[10px]">Added</span> : null}
          />
        </div>
      </section>
      <section className="space-y-3" aria-label="Expected session and invoice effects">
        <h3 className="font-semibold">Expected session and invoice effects</h3>
        {sessions.map((session) => {
          const decision = decisions[session.id];
          const financial = evidence[session.sessionsStudentsId];
          const attendee = findAbsenceAttendance(attendance, session.id, studentId);
          const charge = charges.find(({ id }) => id === decision.target?.id);
          const target = decision.target;
          const replacementPrice = target?.type === 'HOMEWORK_HELP' ? 'Free' :
            charge ? formatCurrency(charge.amountCents, charge.currency) : 'Normal session pricing';
          return (
            <article key={session.id} className="space-y-2 rounded-md border bg-card p-3 text-sm">
              <EntityActionChip entityType="session" entityId={session.id} label={absenceSessionLabel(session)} />
              <p>{session.start_at && formatDateTime(session.start_at)} · Planned absence</p>
              {target ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span>Replacement</span>
                  <EntityActionChip entityType="session" entityId={target.id} label={absenceSessionLabel(target)} />
                  <span>{target.start_at && formatDateTime(target.start_at)} · {replacementPrice}</span>
                </div>
              ) : <p>No replacement booked</p>}
              <p className="border-t pt-2 font-medium">
                {describeAbsenceInvoice(decision.treatment, financial,
                  !!session.billing_type && !attendee?.was_trial && !attendee?.actual_was_trial,
                  attendee?.actual_attended === true)}
              </p>
              {financial?.invoice && (
                <EntityActionChip entityType="invoice" entityId={financial.invoice.id} label={financial.invoice.stripe_invoice_number || 'Invoice'} />
              )}
              {session.replacement && session.replacement.id !== target?.id && (
                <PreviousReplacementEffect session={session} evidence={evidence} attendance={attendance} studentId={studentId} />
              )}
            </article>
          );
        })}
      </section>
    </>
  );
}
