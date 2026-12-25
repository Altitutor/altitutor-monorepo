'use client';

import { Badge, Button, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Textarea } from '@altitutor/ui';
import { ArrowRight } from 'lucide-react';
import { EntityActionChip } from '@/shared/components/EntityActionChip';
import { formatCurrency } from '@/shared/utils/pricing';
import { formatDateTime } from '@/shared/utils';
import { SessionSelect } from '../SessionSelect';
import { SessionsCard } from '../SessionsCard';
import type { OriginalAbsenceBillingTreatment, RescheduleSession, StudentSession } from '../../types/absence';
import { useAbsenceReplacementOptions, type AbsenceFinancialEvidence } from '../../hooks/useIndependentAbsenceData';

export type AbsenceDraft = {
  replacement: 'book' | 'none';
  target: RescheduleSession | null;
  treatment: OriginalAbsenceBillingTreatment | '';
  reason: string;
};

export const draftForSession = (session: StudentSession): AbsenceDraft => ({
  replacement: session.plannedAbsence && !session.replacement ? 'none' : 'book',
  target: session.replacement?.id === session.id ? null : session.replacement ?? null,
  treatment: session.plannedAbsence ? session.originalBillingTreatment ?? '' : '',
  reason: '',
});

export function absenceSessionLabel(session: StudentSession | RescheduleSession) {
  return session.long_name || session.short_name || session.class?.long_name || session.subject?.name ||
    (session.type === 'HOMEWORK_HELP' ? 'Homework Help' : 'Session');
}

export function AbsenceDecisionCard({
  session, value, studentId, usedTargets, recommended, requiresReason, evidence, onChange,
}: {
  session: StudentSession;
  value: AbsenceDraft;
  studentId: string;
  usedTargets: ReadonlySet<string>;
  recommended: OriginalAbsenceBillingTreatment | '';
  requiresReason: boolean;
  evidence?: AbsenceFinancialEvidence;
  onChange: (value: AbsenceDraft) => void;
}) {
  const eligible = useAbsenceReplacementOptions(session.id, studentId, value.replacement === 'book');
  const title = absenceSessionLabel(session);
  const homeworkHelp = value.target?.type === 'HOMEWORK_HELP';
  const choices = eligible.sessions.filter((item) => !usedTargets.has(item.id) && item.id !== session.id);
  if (value.target && !choices.some((item) => item.id === value.target?.id)) choices.push(value.target);
  const billingId = `absence-billing-${session.id}`;
  const invoice = evidence?.invoice;

  return (
    <article className="grid min-w-0 items-start gap-3 border-t py-4 sm:grid-cols-[minmax(0,2fr)_auto_minmax(0,3fr)] sm:gap-4" aria-label={title}>
      <div className="min-w-0 space-y-2">
        <SessionsCard session={session} title={title} classData={session.class ?? undefined} subject={session.subject ?? undefined} />
        {session.plannedAbsence && <p className="text-xs text-muted-foreground">Planned absence</p>}
        {invoice ? (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <EntityActionChip entityType="invoice" entityId={invoice.id} label={invoice.stripe_invoice_number || 'Invoice'} />
            <Badge variant="secondary" className="capitalize">{invoice.status}</Badge>
            {evidence.line && <span>{formatCurrency(evidence.line.amount_cents, invoice.currency)}</span>}
          </div>
        ) : evidence && <Badge variant="secondary">No active invoice</Badge>}
      </div>
      <ArrowRight aria-hidden="true" className="size-5 rotate-90 text-muted-foreground sm:mt-3 sm:rotate-0" />
      <div className="min-w-0 space-y-3">
        <fieldset className="grid gap-2 text-sm">
          <legend className="sr-only">Replacement session</legend>
          <label className="inline-flex items-center gap-2">
            <input type="radio" name={`replacement-${session.id}`} className="accent-primary" checked={value.replacement === 'none'}
              onChange={() => onChange({ replacement: 'none', target: null, treatment: recommended, reason: '' })} />
            No replacement
          </label>
          <label className="inline-flex items-center gap-2">
            <input type="radio" name={`replacement-${session.id}`} className="accent-primary" checked={value.replacement === 'book'}
              onChange={() => onChange({ replacement: 'book', target: null, treatment: '', reason: '' })} />
            Book replacement
          </label>
        </fieldset>
        {value.replacement === 'book' && (
          <>
            <SessionSelect
              items={choices}
              value={value.target}
              onValueChange={(target) => {
                if (!target) return;
                const isHomeworkHelp = target.type === 'HOMEWORK_HELP';
                onChange({
                  ...value, target,
                  treatment: isHomeworkHelp ? (homeworkHelp ? value.treatment : '') : 'credit',
                  reason: homeworkHelp === isHomeworkHelp ? value.reason : '',
                });
              }}
              getItemId={(item) => item.id}
              getItemLabel={absenceSessionLabel}
              ariaLabel={`Choose a replacement for ${title}`}
              placeholder="Choose replacement session"
              triggerClassName="w-full"
              loading={eligible.loading}
            />
            {value.target?.start_at && <p className="text-xs text-muted-foreground">{formatDateTime(value.target.start_at)}</p>}
            {eligible.error && <p role="alert" className="text-xs text-destructive">Some replacement sessions could not be loaded.</p>}
          </>
        )}
        {value.target && !homeworkHelp && (
          <p className="rounded-md bg-muted/50 p-2 text-sm">The original charge is waived. The replacement uses its normal price.</p>
        )}
        {(value.replacement === 'none' || homeworkHelp) && (
          <div className="space-y-1.5">
            <label htmlFor={billingId} className="text-sm font-medium">Original session billing</label>
            <Select value={value.treatment} onValueChange={(treatment: OriginalAbsenceBillingTreatment) => onChange({ ...value, treatment })}>
              <SelectTrigger id={billingId}><SelectValue placeholder="Choose how to handle the original" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="charge">Keep original charge</SelectItem>
                <SelectItem value="credit">Waive original charge</SelectItem>
              </SelectContent>
            </Select>
            {homeworkHelp && <p className="text-xs text-muted-foreground">Homework Help is free. This choice applies to the original session.</p>}
          </div>
        )}
        {requiresReason && (
          <label className="block text-sm font-medium">
            Reason for change or override
            <Textarea className="mt-1.5" maxLength={1000} required value={value.reason}
              onChange={(event) => onChange({ ...value, reason: event.target.value })} />
          </label>
        )}
        {value.target && usedTargets.has(value.target.id) && (
          <Button variant="ghost" size="sm" onClick={() => onChange({ ...value, target: null, treatment: '' })}>Choose a different replacement</Button>
        )}
      </div>
    </article>
  );
}
