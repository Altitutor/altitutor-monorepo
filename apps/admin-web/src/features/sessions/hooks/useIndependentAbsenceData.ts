import { useQuery } from '@tanstack/react-query';
import type { Tables } from '@altitutor/shared';
import { getSupabaseClient } from '@/shared/lib/supabase/client';
import { absencesApi } from '../api/absences';

type Invoice = Pick<Tables<'invoices'>, 'id' | 'status' | 'stripe_invoice_number' | 'currency'>;
type InvoiceLine = Pick<Tables<'invoice_items'>, 'id' | 'invoice_id' | 'sessions_students_id' | 'amount_cents' | 'line_kind'>;
type Adjustment = Pick<Tables<'session_billing_adjustments'>, 'sessions_students_id' | 'kind' | 'status'>;
type Credit = Pick<Tables<'credit_notes'>, 'id' | 'invoice_id' | 'source_invoice_item_id' | 'status' | 'amount_cents'>;

export type AbsenceFinancialEvidence = {
  invoice: Invoice | undefined;
  line: InvoiceLine | undefined;
  credit: Credit | undefined;
  adjustment: Adjustment | undefined;
  treatment: 'charge' | 'credit' | undefined;
  replacementAssignmentId: string | undefined;
};
export const absenceEvidenceKey = ['absence-financial-evidence'] as const;

export function useAbsenceFinancialEvidence(ids: string[]) {
  const assignmentIds = [...new Set(ids)].sort();
  return useQuery({
    queryKey: [...absenceEvidenceKey, assignmentIds],
    enabled: assignmentIds.length > 0,
    queryFn: async (): Promise<Record<string, AbsenceFinancialEvidence>> => {
      const supabase = getSupabaseClient();
      const [lines, adjustments, assignments] = await Promise.all([
        supabase.from('invoice_items')
          .select('id,invoice_id,sessions_students_id,amount_cents,line_kind')
          .in('sessions_students_id', assignmentIds).in('line_kind', ['session_charge', 'restoration_charge'])
          .eq('is_fee', false).eq('is_subsidy', false).is('deleted_at', null)
          .order('created_at', { ascending: false }).order('id', { ascending: false }),
        supabase.from('session_billing_adjustments').select('sessions_students_id,kind,status')
          .in('sessions_students_id', assignmentIds).in('status', ['pending', 'processing', 'retryable', 'failed'])
          .order('created_at', { ascending: false }).order('id', { ascending: false }),
        supabase.from('sessions_students').select('id,absence_billing_treatment,rescheduled_sessions_students_id').in('id', assignmentIds),
      ]);
      if (lines.error) throw lines.error;
      if (adjustments.error) throw adjustments.error;
      if (assignments.error) throw assignments.error;
      const invoiceIds = [...new Set(lines.data.map((line) => line.invoice_id))];
      const lineIds = lines.data.map((line) => line.id);
      const [invoices, credits] = await Promise.all([
        invoiceIds.length ? supabase.from('invoices').select('id,status,stripe_invoice_number,currency')
          .in('id', invoiceIds).is('deleted_at', null).in('status', ['draft', 'open', 'paid']) : { data: [], error: null },
        lineIds.length ? supabase.from('credit_notes').select('id,invoice_id,source_invoice_item_id,status,amount_cents')
          .in('source_invoice_item_id', lineIds).neq('status', 'void') : { data: [], error: null },
      ]);
      if (invoices.error) throw invoices.error;
      if (credits.error) throw credits.error;
      const invoiceById = new Map(invoices.data.map((invoice) => [invoice.id, invoice]));
      const creditByLine = new Map(credits.data.map((credit) => [credit.source_invoice_item_id, credit]));
      const assignmentById = new Map(assignments.data.map((assignment) => [assignment.id, assignment]));
      return Object.fromEntries(assignmentIds.map((id) => {
        const line = lines.data.find((item) => item.sessions_students_id === id && invoiceById.has(item.invoice_id));
        const assignment = assignmentById.get(id);
        const treatment = assignment?.absence_billing_treatment;
        return [id, {
          line,
          invoice: line ? invoiceById.get(line.invoice_id) : undefined,
          credit: line ? creditByLine.get(line.id) : undefined,
          adjustment: adjustments.data.find((row) => row.sessions_students_id === id),
          replacementAssignmentId: assignment?.rescheduled_sessions_students_id ?? undefined,
          treatment: treatment === 'charge' || treatment === 'credit' ? treatment : undefined,
        }];
      }));
    },
    refetchInterval: (query) => Object.values(query.state.data ?? {}).some(({ adjustment }) =>
      adjustment && adjustment.status !== 'failed') ? 10_000 : false,
  });
}

export function useAbsenceReplacementOptions(originalId: string, studentId: string, enabled: boolean) {
  const regular = useQuery({
    queryKey: ['absence-regular-targets', originalId, studentId],
    queryFn: () => absencesApi.getAvailableRescheduleSessions({ originalSessionId: originalId, studentId, dateRangeDays: 7 }),
    enabled,
  });
  const homework = useQuery({
    queryKey: ['absence-homework-targets', studentId],
    enabled,
    queryFn: async () => {
      const supabase = getSupabaseClient();
      const now = new Date();
      const [available, assigned] = await Promise.all([
        supabase.from('sessions').select('*').eq('type', 'HOMEWORK_HELP').eq('status', 'ACTIVE')
          .is('deleted_at', null).is('calendar_tombstone_until', null)
          .gt('start_at', now.toISOString()).lte('start_at', new Date(now.getTime() + 56 * 86400000).toISOString())
          .order('start_at'),
        supabase.from('sessions_students').select('session_id, session:sessions!inner(type)')
          .eq('student_id', studentId).eq('session.type', 'HOMEWORK_HELP'),
      ]);
      if (available.error) throw available.error;
      if (assigned.error) throw assigned.error;
      const assignedIds = new Set(assigned.data.map(({ session_id }) => session_id));
      return available.data.filter((session) => !assignedIds.has(session.id));
    },
  });
  return {
    sessions: [...(regular.data ?? []), ...(homework.data ?? [])],
    loading: regular.isLoading || homework.isLoading,
    error: regular.error ?? homework.error,
  };
}
