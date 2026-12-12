'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, Button, Input, Label, SearchableSelect,
} from '@altitutor/ui';
import { AdminPageActions } from '@/shared/components/AdminPageActions';
import { AdminPageActionButton } from '@/shared/components/admin-page-action-button';
import { AdminDialogShell } from '@/shared/components/dialog-shell';
import { useCurrentStaff } from '@/shared/hooks';
import { useStudentSearchForFilter } from '@/features/sessions/hooks/useStudentSearchForFilter';
import { estimateBillingCharges } from '../api/workQueues';
import { invoicesKeys } from '../hooks/useInvoicesQuery';
import { manualInvoiceRequest, type ManualInvoiceRequest } from '../manual-invoice';

const paymentCollection = [
  { id: 'send_invoice', label: 'Request payment in full' },
  { id: 'charge_automatically', label: 'Charge customer' },
  { id: 'installments', label: 'Request payment in installments' },
] as const;
const termsOptions = [7, 14, 30];
const installmentCounts = [2, 3, 4, 6, 12];
const aud = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });
const sessionDate = new Intl.DateTimeFormat('en-AU', {
  day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Australia/Adelaide',
});
type Session = Parameters<typeof estimateBillingCharges>[0][number] & { session_name: string };
interface BillingDetails {
  linked: boolean;
  installmentsAvailable: boolean;
  paymentMethod: { stripe_payment_method_id: string; card_brand: string | null; card_last4: string | null } | null;
  to: string[];
  sessions: Session[];
}
interface DraftLine {
  id: string;
  sessionId: string | null;
  description: string;
  amount: string;
}
interface IssuedInvoice {
  invoiceId: string;
  status: string;
  invoicePdf: string | null;
  hostedInvoiceUrl: string | null;
  paymentWarning: string | null;
  emailWarning: string | null;
}

const fullName = (student: { first_name: string; last_name: string }) =>
  `${student.first_name} ${student.last_name}`.trim();
const sessionLabel = (session: Session) => `${session.session_name} · ${sessionDate.format(new Date(session.session_start_at))}`;
const savedCardLabel = (paymentMethod: BillingDetails['paymentMethod'] | undefined) =>
  paymentMethod ? `${paymentMethod.card_brand ?? 'Card'} ending in ${paymentMethod.card_last4 ?? '••••'}` : null;
const centsOf = (value: string) => /^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(value.trim())
  ? Math.round(Number(value) * 100) : NaN;

function pendingInvoices(storageKey: string) {
  try {
    return Object.keys(localStorage).filter((key) => key.startsWith(storageKey)).flatMap((key) => {
      const studentId = localStorage.getItem(key);
      return studentId ? [{ id: key.slice(storageKey.length), studentId }] : [];
    });
  } catch {
    return [];
  }
}

function ManualInvoiceEditor({ onClose, storageKey }: { onClose: () => void; storageKey: string }) {
  const queryClient = useQueryClient();
  const [studentSearch, setStudentSearch] = useState('');
  const students = useStudentSearchForFilter(studentSearch);
  const [student, setStudent] = useState<NonNullable<typeof students.data>['students'][number] | null>(null);
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [collection, setCollection] = useState<(typeof paymentCollection)[number]['id']>('send_invoice');
  const [terms, setTerms] = useState(30);
  const [installmentCount, setInstallmentCount] = useState(4);
  const [ccText, setCcText] = useState('');
  const [memo, setMemo] = useState('');
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [resume, setResume] = useState<{ id: string; studentId: string } | null>(() => pendingInvoices(storageKey)[0] ?? null);
  const [canCancelUnstarted, setCanCancelUnstarted] = useState(false);
  const [review, setReview] = useState<ManualInvoiceRequest | null>(null);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [uncertain, setUncertain] = useState(Boolean(resume));
  const [issued, setIssued] = useState<IssuedInvoice | null>(null);

  const details = useQuery({
    queryKey: ['manual-invoice-billing', student?.id],
    enabled: Boolean(student),
    queryFn: async () => {
      const response = await fetch(`/api/billing/manual-invoice?studentId=${encodeURIComponent(student!.id)}`);
      if (!response.ok) throw new Error('Could not load student billing details.');
      const data: BillingDetails = await response.json();
      return data;
    },
  });
  const sessions = details.data?.sessions;
  const estimates = useQuery({
    queryKey: ['manual-invoice-estimates', student?.id, sessions],
    enabled: Boolean(sessions?.length),
    queryFn: () => estimateBillingCharges(sessions ?? []),
  });
  const available = (sessions ?? []).filter((session) =>
    !lines.some(({ sessionId }) => sessionId === session.sessions_students_id));
  const chargeCustomer = collection === 'charge_automatically';
  const installments = collection === 'installments' ? { count: installmentCount, everyDays: terms } : null;
  const collectionOptions = paymentCollection.filter((option) =>
    option.id !== 'installments' || details.data?.installmentsAvailable);
  const collectionSummary = chargeCustomer
    ? savedCardLabel(details.data?.paymentMethod) || 'No saved payment method'
    : installments
      ? `${installments.count} installments every ${installments.everyDays} days`
      : `Payment due in ${terms} days`;
  const paymentMethod = details.data?.paymentMethod;
  const to = review?.to ?? details.data?.to ?? [];
  const cc = [...new Set(ccText.split(/[,;\n]+/).map((email) => email.trim().toLowerCase()).filter(Boolean))]
    .filter((email) => !to.includes(email));
  const savedCard = savedCardLabel(paymentMethod);
  const total = lines.reduce((sum, line) => sum + (centsOf(line.amount) || 0), 0);
  const dirty = !issued && (Boolean(student) || lines.length > 0 || Boolean(memo || ccText) || collection !== 'send_invoice' || terms !== 30);

  function requestClose() {
    if (submitting || confirmDiscard) return;
    if (dirty) setConfirmDiscard(true);
    else onClose();
  }

  function updateLine(id: string, change: Partial<DraftLine>) {
    setLines((current) => current.map((line) => line.id === id ? { ...line, ...change } : line));
    setError('');
  }

  function addSession(session: Session) {
    const estimate = estimates.data?.[session.sessions_students_id];
    setLines((current) => [...current, {
      id: crypto.randomUUID(),
      sessionId: session.sessions_students_id,
      description: sessionLabel(session),
      amount: estimate?.currency.toLowerCase() === 'aud' ? (estimate.amountCents / 100).toFixed(2) : '',
    }]);
  }

  function reviewInvoice() {
    if (!student || !details.data?.linked) return;
    const pending = pendingInvoices(storageKey).find((operation) => operation.studentId === student.id);
    if (pending) {
      setError('Check the existing request for this student before issuing another invoice.');
      setCanCancelUnstarted(false);
      setUncertain(true);
      setResume(pending);
      return;
    }
    const parsed = manualInvoiceRequest.safeParse({
      id: crypto.randomUUID(),
      studentId: student.id,
      collection,
      paymentMethodId: chargeCustomer ? paymentMethod?.stripe_payment_method_id ?? null : null,
      terms: installments ? installments.count * installments.everyDays : terms,
      installments, memo, to, cc,
      lines: lines.map((line) => ({
        sessionStudentId: line.sessionId,
        description: line.description,
        amountCents: centsOf(line.amount),
      })),
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Check the invoice details.');
      return;
    }
    if (cc.length && !to.length) {
      setError('Set a billing recipient before adding CC addresses.');
      return;
    }
    setError('');
    setReview(parsed.data);
  }

  async function issueInvoice() {
    const operation = review ?? resume;
    if (!operation || submitting) return;
    const operationKey = `${storageKey}${operation.id}`;
    try {
      localStorage.setItem(operationKey, operation.studentId);
    } catch {
      setError('Invoice recovery storage is unavailable. Enable browser storage before issuing this invoice.');
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      const response = await fetch('/api/billing/manual-invoice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(review ?? { resumeId: operation.id }),
      });
      if (response.status >= 500) setUncertain(true);
      if (!response.ok) {
        const payload: { error?: string; operationCancelled?: boolean; operationUnrecorded?: boolean } = await response.json();
        setError(payload.error ?? 'Could not issue the invoice.');
        setCanCancelUnstarted(Boolean(payload.operationUnrecorded));
        if (payload.operationCancelled) setUncertain(false);
        if (payload.operationCancelled || (response.status < 500 && !uncertain)) {
          localStorage.removeItem(operationKey);
          setResume(null);
          setReview(null);
          void details.refetch();
        }
        return;
      }
      const invoice: IssuedInvoice = await response.json();
      localStorage.removeItem(operationKey);
      setResume(null);
      setIssued(invoice);
      setReview(null);
      setUncertain(false);
      void queryClient.invalidateQueries({ queryKey: invoicesKeys.all });
    } catch {
      setUncertain(true);
      setError('The result could not be verified. Retry the same request to check its outcome.');
    } finally {
      setSubmitting(false);
    }
  }

  async function cancelUnstarted() {
    if (!resume || submitting) return;
    setSubmitting(true);
    try {
      const response = await fetch('/api/billing/manual-invoice', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resumeId: resume.id, studentId: resume.studentId }),
      });
      if (!response.ok) {
        const payload: { error?: string } = await response.json();
        setError(payload.error ?? 'Could not safely cancel this request.');
        if (response.status === 409) setCanCancelUnstarted(false);
        return;
      }
      localStorage.removeItem(`${storageKey}${resume.id}`);
      setResume(null);
      setUncertain(false);
      setCanCancelUnstarted(false);
      setError('');
    } catch {
      setError('Could not safely cancel this request. Try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <AdminDialogShell
        open
        onClose={requestClose}
        closeDisabled={submitting}
        title={issued ? 'Invoice issued' : resume ? 'Resume invoice' : 'Create invoice'}
        subtitle={review ? 'Review the invoice and recipients before submitting.' : undefined}
        dialogContentProps={review ? undefined : { 'aria-describedby': undefined }}
        fillHeight
        contentClassName="md:max-w-5xl"
        bodyClassName="p-0"
        footer={issued ? <Button onClick={onClose}>Done</Button> : (
          <>
            <Button variant="outline" disabled={submitting} onClick={requestClose}>Cancel</Button>
            {resume ? (
              <>
                {canCancelUnstarted && <Button variant="outline" disabled={submitting} onClick={() => void cancelUnstarted()}>
                  Cancel unstarted request
                </Button>}
                <Button variant="outline" disabled={submitting} onClick={() => {
                  setResume(null);
                  setCanCancelUnstarted(false);
                  setUncertain(false);
                  setError('');
                }}>Create invoice for another student</Button>
                <Button disabled={submitting} onClick={() => void issueInvoice()}>
                  {submitting ? 'Checking invoice…' : 'Retry invoice'}
                </Button>
              </>
            ) : review ? (
              <>
                <Button variant="outline" disabled={submitting || uncertain} onClick={() => setReview(null)}>Back to draft</Button>
                <Button disabled={submitting} onClick={() => void issueInvoice()}>
                  {submitting ? 'Submitting…' : uncertain ? 'Retry invoice' : chargeCustomer ? 'Charge customer' : 'Issue invoice'}
                </Button>
              </>
            ) : (
              <Button disabled={!student || !details.data?.linked || !lines.length || (chargeCustomer && !paymentMethod)} onClick={reviewInvoice}>
                Review invoice
              </Button>
            )}
          </>
        )}
      >
        <div className="grid min-h-full md:grid-cols-[minmax(0,1fr)_minmax(16rem,0.62fr)]">
          <section aria-label="Invoice details" className="space-y-5 px-6 py-5">
            {error && <p role="alert" className="rounded-md border border-destructive p-3 text-sm text-destructive">{error}</p>}
            {issued ? (
              <div className="space-y-3">
                {issued.paymentWarning && <p role="status" className="text-sm">{issued.paymentWarning}</p>}
                {issued.emailWarning && <p role="status" className="text-sm">{issued.emailWarning}</p>}
                <div className="flex flex-wrap gap-2">
                  <Button asChild variant="outline"><Link href={`/invoices/${issued.invoiceId}`}>View invoice</Link></Button>
                  {issued.hostedInvoiceUrl && <Button asChild variant="outline"><a href={issued.hostedInvoiceUrl} target="_blank" rel="noopener noreferrer">Hosted invoice</a></Button>}
                  {issued.invoicePdf && <Button asChild variant="outline"><a href={issued.invoicePdf} target="_blank" rel="noopener noreferrer">Download PDF</a></Button>}
                </div>
              </div>
            ) : resume ? (
              <div className="space-y-2 text-sm">
                <p>Check the outcome or resume the original invoice request.</p>
                <p>Request reference <code>{resume.id}</code></p>
                {pendingInvoices(storageKey).filter((operation) => operation.id !== resume.id).map((operation) => (
                  <Button key={operation.id} type="button" variant="outline" disabled={submitting} onClick={() => {
                    setResume(operation);
                    setCanCancelUnstarted(false);
                    setError('');
                  }}>Check request {operation.id.slice(0, 8)}</Button>
                ))}
              </div>
            ) : review ? (
              <div className="space-y-2 text-sm">
                <p>{chargeCustomer ? `Charge ${savedCard} for this invoice.` : 'Issue an invoice the customer can pay through the Stripe-hosted link.'}</p>
                {uncertain && <p>Request reference: <code>{review.id}</code></p>}
              </div>
            ) : (
              <>
                <div className="space-y-2">
                  <Label>Student</Label>
                  <SearchableSelect
                    items={students.data?.students ?? []}
                    value={student}
                    onValueChange={(item) => {
                      if (item?.id === student?.id) return;
                      setStudent(item);
                      if (installments) setCollection('send_invoice');
                      setLines((current) => current.filter(({ sessionId }) => !sessionId));
                      setError('');
                    }}
                    getItemId={(item) => item.id}
                    getItemLabel={fullName}
                    ariaLabel="Student"
                    placeholder="Select a student"
                    searchPlaceholder="Search students"
                    onSearchChange={setStudentSearch}
                    loading={students.isFetching}
                    fullWidth
                  />
                  {details.isLoading && <p className="text-sm text-muted-foreground">Loading billing details…</p>}
                  {details.isError && <p role="alert" className="text-sm text-destructive">Could not load billing details.</p>}
                  {student && details.data && !details.data.linked && (
                    <p className="text-sm text-muted-foreground">
                      This student needs a Stripe billing customer.{' '}
                      <Link className="underline" href={`/settings/stripe-sync?studentId=${student.id}`}>Open Stripe Sync</Link>
                    </p>
                  )}
                </div>
                <div className="space-y-3">
                  <h2 className="text-sm font-semibold">Line items</h2>
                  {lines.map((line, index) => (
                    <div key={line.id} className="grid grid-cols-[minmax(0,1fr)_6.5rem_auto] items-end gap-2">
                      <div className="space-y-1">
                        <Label htmlFor={`invoice-description-${line.id}`}>{line.sessionId ? 'Linked Student Session' : `Custom item ${index + 1}`}</Label>
                        <Input id={`invoice-description-${line.id}`} value={line.description} maxLength={500} readOnly={Boolean(line.sessionId)}
                          onChange={(event) => updateLine(line.id, { description: event.target.value })} />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor={`invoice-amount-${line.id}`}>Amount (AUD)</Label>
                        <Input id={`invoice-amount-${line.id}`} inputMode="decimal" value={line.amount} placeholder="0.00"
                          onChange={(event) => updateLine(line.id, { amount: event.target.value })} />
                      </div>
                      <Button aria-label={`Remove item ${index + 1}`} size="icon" variant="ghost"
                        onClick={() => setLines((current) => current.filter(({ id }) => id !== line.id))}><Trash2 /></Button>
                    </div>
                  ))}
                  <div className="flex flex-wrap items-center gap-2">
                    <SearchableSelect
                      items={available}
                      value={null}
                      onValueChange={(item) => { if (item) addSession(item); }}
                      getItemId={(item) => item.sessions_students_id}
                      getItemLabel={sessionLabel}
                      searchPlaceholder="Search sessions"
                      emptyMessage="No eligible sessions match"
                      trigger={<Button type="button" variant="outline" disabled={!student || details.isLoading || estimates.isLoading || lines.length >= 100}><Plus /> Add an uninvoiced session</Button>}
                    />
                    <Button type="button" variant="outline" disabled={lines.length >= 100} onClick={() => setLines((current) => [
                      ...current, { id: crypto.randomUUID(), sessionId: null, description: '', amount: '' },
                    ])}><Plus /> Add custom item</Button>
                  </div>
                </div>
                <div className="space-y-2">
                  <Label>Payment collection</Label>
                  <SearchableSelect
                    items={collectionOptions}
                    value={collectionOptions.find(({ id }) => id === collection) ?? null}
                    onValueChange={(item) => { if (item) setCollection(item.id); }}
                    getItemId={(item) => item.id}
                    getItemLabel={(item) => item.label}
                    ariaLabel="Payment collection"
                    fullWidth
                  />
                </div>
                {installments && (
                  <div className="space-y-2">
                    <Label>Number of payments</Label>
                    <SearchableSelect items={installmentCounts} value={installmentCount}
                      onValueChange={(value) => { if (value) setInstallmentCount(value); }}
                      getItemId={String} getItemLabel={(value) => `${value} payments`}
                      ariaLabel="Number of payments" fullWidth />
                  </div>
                )}
                <div className="grid gap-4 sm:grid-cols-[10rem_minmax(0,1fr)]">
                  {chargeCustomer ? (
                    <div className="space-y-2">
                      <p className="text-sm font-medium">Payment method</p>
                      <p className="text-sm text-muted-foreground">{savedCard || 'No saved payment method'}</p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <Label>{installments ? 'Payment interval' : 'Payment terms'}</Label>
                      <SearchableSelect items={termsOptions} value={terms}
                        onValueChange={(value) => { if (value) setTerms(value); }}
                        getItemId={String} getItemLabel={(value) => `${value} days`}
                        ariaLabel={installments ? "Payment interval" : "Payment terms"} fullWidth />
                    </div>
                  )}
                  <div className="space-y-2">
                    <Label htmlFor="manual-invoice-memo">Memo (optional)</Label>
                    <Input id="manual-invoice-memo" value={memo} maxLength={500} onChange={(event) => setMemo(event.target.value)} />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="manual-invoice-cc">CC (optional)</Label>
                  <Input id="manual-invoice-cc" value={ccText} maxLength={2550} placeholder="Separate addresses with commas"
                    onChange={(event) => setCcText(event.target.value)} />
                </div>
              </>
            )}
          </section>

          <aside aria-label="Invoice summary" className="space-y-4 border-t bg-muted/30 px-6 py-5 md:border-l md:border-t-0">
            <h2 className="text-sm font-semibold">Invoice summary</h2>
            <div className="space-y-1 text-sm">
              <p className="font-medium">{student ? fullName(student) : 'Select a student'}</p>
              <p className="text-muted-foreground">{collectionSummary}</p>
            </div>
            <div className="space-y-2 border-y py-3 text-sm">
              {lines.length === 0 && <p className="text-muted-foreground">No line items yet.</p>}
              {lines.map((line) => (
                <div className="flex justify-between gap-3" key={line.id}>
                  <span className="min-w-0 break-words">{line.description || 'Custom item'}</span>
                  <span className="tabular-nums">{Number.isFinite(centsOf(line.amount)) ? aud.format(centsOf(line.amount) / 100) : '—'}</span>
                </div>
              ))}
            </div>
            <div className="flex justify-between text-sm font-semibold"><span>Invoice total</span><span>{aud.format(total / 100)} AUD</span></div>
            {memo && <p className="break-words text-sm text-muted-foreground">{memo}</p>}
            {student && <div className="space-y-1 break-words text-sm">
              <p><span className="font-medium">To</span> {to.join(', ') || 'No billing recipients configured'}</p>
              {cc.length > 0 && <p><span className="font-medium">CC</span> {cc.join(', ')}</p>}
            </div>}
          </aside>
        </div>
      </AdminDialogShell>
      <AlertDialog open={confirmDiscard} onOpenChange={setConfirmDiscard}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{uncertain ? 'Close invoice with an unresolved result?' : 'Discard invoice draft?'}</AlertDialogTitle>
            <AlertDialogDescription>
              {uncertain ? `Keep request reference ${review?.id} for reconciliation.` : 'The invoice details you entered will be lost.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction onClick={onClose}>{uncertain ? 'Close invoice' : 'Discard draft'}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

export function ManualInvoiceDialog() {
  const [open, setOpen] = useState(false);
  const staffId = useCurrentStaff().data?.id;
  return (
    <>
      <AdminPageActions>
        <AdminPageActionButton icon={<Plus />} createShortcut label="Create invoice" disabled={!staffId} onClick={() => setOpen(true)} />
      </AdminPageActions>
      {open && staffId && <ManualInvoiceEditor key={staffId} storageKey={`pending-manual-invoice:${staffId}:`} onClose={() => setOpen(false)} />}
    </>
  );
}
