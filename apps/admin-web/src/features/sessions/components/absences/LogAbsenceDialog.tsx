'use client';

import { useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
  Button, SearchableSelect, Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@altitutor/ui';
import type { Tables } from '@altitutor/shared';
import { AdminDialogShell } from '@/shared/components/dialog-shell';
import { useDialogHotkeys } from '@/shared/hooks/useDialogHotkeys';
import { cn, formatDateTime } from '@/shared/utils';
import { useStudentsSearchForAbsence } from '@/features/students/hooks';
import { useSessionsWithDetails } from '../../hooks/useSessionsQuery';
import { useLogAbsences, useStudentFutureSessions } from '../../hooks/useAbsences';
import { useInitialStudentForAbsence, useMissingStudentSession } from '../../hooks/useAbsenceInitialData';
import { useAbsenceFinancialEvidence } from '../../hooks/useIndependentAbsenceData';
import type {
  AbsenceBillingStatus, AbsenceDecision, AbsenceReasonCategory, IndependentAbsenceOperation,
  OriginalAbsenceBillingTreatment, RescheduleSession, StudentSession,
} from '../../types/absence';
import { AbsenceInvoiceEffect } from '../AbsenceInvoiceEffect';
import { SessionSelect } from '../SessionSelect';
import { AbsenceDecisionCard, absenceSessionLabel, draftForSession, type AbsenceDraft } from './AbsenceDecisionCard';
import { AbsenceMessageScreen } from './AbsenceMessageScreen';
import { AbsenceReview, describeAbsenceInvoice, findAbsenceAttendance, getPreviousReplacement, PreviousReplacementEffect } from './AbsenceReview';

type Step = 'sessions' | 'decisions' | 'review' | 'message';
type Notice = 'unspecified' | 'extended' | 'late' | 'declined';
const allSteps: Step[] = ['sessions', 'decisions', 'review', 'message'];
const sessionSteps: Step[] = ['decisions', 'review', 'message'];
const labels: Record<Step, string> = {
  sessions: 'Select student and sessions',
  decisions: 'Set absence decisions',
  review: 'Review calendar and billing',
  message: 'Absence saved',
};

function recommendedTreatment(notice: Notice): OriginalAbsenceBillingTreatment | '' {
  if (notice === 'late') return 'charge';
  if (notice === 'extended' || notice === 'declined') return 'credit';
  return '';
}

interface LogAbsenceDialogProps {
  isOpen: boolean;
  onClose: () => void;
  staffId: string;
  initialStudentId?: string | null;
  initialSessionId?: string | null;
  allowPastSessions?: boolean;
}

export function LogAbsenceDialog({ isOpen, ...props }: LogAbsenceDialogProps) {
  return isOpen ? <ActiveAbsenceDialog key={`${props.initialStudentId}:${props.initialSessionId}`} {...props} /> : null;
}

function ActiveAbsenceDialog({
  onClose, staffId, initialStudentId, initialSessionId, allowPastSessions = false,
}: Omit<LogAbsenceDialogProps, 'isOpen'>) {
  const [step, setStep] = useState<Step>(initialSessionId ? 'decisions' : 'sessions');
  const [studentOverride, setStudentOverride] = useState<Tables<'students'> | null>();
  const [search, setSearch] = useState('');
  const [studentPickerOpen, setStudentPickerOpen] = useState(false);
  const [sessionPickerOpen, setSessionPickerOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState(new Set(initialSessionId ? [initialSessionId] : []));
  const [draft, setDraft] = useState<Record<string, AbsenceDraft>>({});
  const [notice, setNotice] = useState<Notice>('unspecified');
  const [error, setError] = useState('');
  const [undoOpen, setUndoOpen] = useState(false);
  const [saved, setSaved] = useState<{
    sessions: StudentSession[];
    decisions: AbsenceDecision[];
    replacements: Map<string, RescheduleSession>;
    status?: AbsenceBillingStatus;
    warning?: string;
    cleared?: boolean;
    attendedSessionIds: ReadonlySet<string>;
  }>();
  const submission = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const mutation = useLogAbsences();
  const initialStudent = useInitialStudentForAbsence(initialStudentId ?? undefined, !!initialStudentId);
  const student = studentOverride === undefined ? initialStudent.data : studentOverride;
  const studentId = student?.id ?? (studentOverride === undefined ? initialStudentId : null) ?? '';
  const students = useStudentsSearchForAbsence({ search, pageSize: 20 });
  const future = useStudentFutureSessions(studentId || null, null, allowPastSessions);
  const missing = useMissingStudentSession(
    studentId || undefined, initialSessionId ?? undefined, future.data, !!initialSessionId,
  );
  const sessions = [...(future.data ?? []), ...(missing.data ? [missing.data] : [])];
  const chosen = sessions.filter(({ id }) => selectedIds.has(id));
  const choices = Object.fromEntries(chosen.map((session) => [session.id, draft[session.id] ?? draftForSession(session)]));
  const allTargets = chosen.flatMap((session) => choices[session.id].target?.id ?? []);
  const evidence = useAbsenceFinancialEvidence(chosen.flatMap((session) =>
    session.replacementAssignmentId ? [session.sessionsStudentsId, session.replacementAssignmentId] : [session.sessionsStudentsId],
  ));
  const attendance = useSessionsWithDetails({
    studentId,
    includeInactive: true,
    matchingIds: [...new Set(chosen.flatMap((session) =>
      session.replacement ? [session.id, session.replacement.id] : [session.id],
    ))],
  }, { enabled: !!studentId && chosen.length > 0 && (step === 'review' || undoOpen) });
  const reviewReady = evidence.isSuccess && attendance.isSuccess;
  const recommendation = recommendedTreatment(notice);
  const steps = initialSessionId ? sessionSteps : allSteps;
  const stepIndex = steps.indexOf(step);
  const affectedSessions = saved?.sessions ?? chosen;
  const editing = affectedSessions.length === 1 && affectedSessions[0].plannedAbsence;
  const title = editing ? 'Manage absence' : 'Log absence';
  const invalidTargets = new Set(allTargets).size !== allTargets.length;
  const isPending = submitting || mutation.isPending;

  const policyOverride = (decision: AbsenceDraft) =>
    decision.replacement === 'none' && !!recommendation && !!decision.treatment && decision.treatment !== recommendation;
  const needsReason = (session: StudentSession, decision: AbsenceDraft) =>
    policyOverride(decision) || (!!decision.treatment && !!session.plannedAbsence && decision.treatment !== session.originalBillingTreatment);
  const complete = chosen.length > 0 && chosen.length === selectedIds.size && !invalidTargets
    && chosen.every((session) => {
      const value = choices[session.id];
      return value.treatment && (value.replacement === 'none' || value.target) &&
        (!needsReason(session, value) || value.reason.trim());
    });
  const canAdvance = step === 'sessions' ? !!studentId && chosen.length > 0 :
    complete && (step !== 'review' || reviewReady);

  function update(sessionId: string, value: AbsenceDraft) {
    setDraft((current) => ({ ...current, [sessionId]: value }));
  }

  function applyPolicy() {
    if (!recommendation) return;
    setDraft((current) => ({
      ...current,
      ...Object.fromEntries(chosen.map((session) => [session.id, {
        replacement: 'none', target: null, treatment: recommendation, reason: '',
      } satisfies AbsenceDraft])),
    }));
  }

  function toggleSession(id: string) {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function changeStudent(next: Tables<'students'> | null) {
    if (next?.id !== studentId) {
      setSelectedIds(new Set());
      setDraft({});
      setNotice('unspecified');
    }
    setStudentOverride(next);
  }

  async function submit(clear = false) {
    if (submission.current || !studentId || (clear ? !reviewReady : !canAdvance)) return;
    const operations: IndependentAbsenceOperation[] = [];
    for (const session of chosen) {
      const decision = choices[session.id];
      const base = {
        student_id: studentId,
        original_sessions_students_id: session.sessionsStudentsId,
        expected_updated_at: session.assignmentUpdatedAt,
      };
      if (clear) operations.push({ ...base, mode: 'clear' });
      else if (decision.treatment) operations.push({
        ...base,
        mode: session.plannedAbsence ? 'edit' : 'log',
        target_session_id: decision.target?.id ?? null,
        billing_treatment: decision.treatment,
        reason_note: decision.reason.trim() || undefined,
        policy_override: policyOverride(decision),
      });
    }
    if (!operations.length) return;
    const category: AbsenceReasonCategory = notice === 'extended'
      ? 'extended_absence' : notice === 'late' || editing ? 'admin_discretion' : 'approved_absence';
    setError('');
    submission.current = true;
    setSubmitting(true);
    try {
      const response = await mutation.mutateAsync({ operations, staffId, reason: { category } });
      if (!response.success) {
        setError(response.error ?? 'The absence could not be saved.');
        return;
      }
      setUndoOpen(false);
      setSaved({
        cleared: clear,
        attendedSessionIds: new Set(Object.entries(attendance.data?.sessionStudents ?? {}).filter(([, attendees]) =>
          attendees.some(({ id, actual_attended }) => id === studentId && actual_attended),
        ).map(([id]) => id)),
        sessions: chosen,
        decisions: chosen.map((session) => ({
          sessionId: session.id,
          sessionsStudentsId: session.sessionsStudentsId,
          action: choices[session.id].target ? 'reschedule' : choices[session.id].treatment === 'credit' ? 'credit' : null,
          targetSessionId: choices[session.id].target?.id,
          originalBillingTreatment: choices[session.id].treatment || undefined,
        })),
        replacements: new Map(chosen.flatMap((session) => {
          const target = choices[session.id].target;
          return target ? [[target.id, target] as const] : [];
        })),
        status: response.billing?.status,
        warning: response.warning,
      });
      setStep('message');
    } catch {
      setError('The absence could not be saved. Try again.');
    } finally {
      submission.current = false;
      setSubmitting(false);
    }
  }

  function advance() {
    if (!canAdvance || isPending) return;
    if (step === 'review') void submit();
    else {
      setSessionPickerOpen(false);
      setStudentPickerOpen(false);
      setStep(steps[stepIndex + 1]);
    }
  }
  useDialogHotkeys({
    isOpen: step !== 'message' && !undoOpen,
    onPrimaryAction: advance,
    isActionDisabled: !canAdvance || isPending || studentPickerOpen || sessionPickerOpen,
  });

  return (
    <>
      <AdminDialogShell
        open
        onClose={onClose}
        closeDisabled={isPending}
        title={title}
        subtitle={`Step ${stepIndex + 1} of ${steps.length}: ${saved?.cleared ? 'Absence cleared' : labels[step]}`}
        fillHeight
        contentClassName="md:max-w-4xl"
        bodyClassName="min-h-0 space-y-5"
        headerExtra={
          <div className="flex items-center gap-2 px-6 pb-4" aria-hidden>
            {steps.map((item, index) => (
              <div key={item} className={cn('h-2 flex-1 rounded-full', index < stepIndex ? 'bg-primary' : index === stepIndex ? 'bg-primary/50' : 'bg-muted')} />
            ))}
          </div>
        }
        footer={step === 'message' ? <Button onClick={onClose}>Done</Button> : (
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {stepIndex > 0 && <Button variant="outline" disabled={isPending} onClick={() => setStep(steps[stepIndex - 1])}><ChevronLeft className="mr-2 size-4" />Back</Button>}
              {editing && step === 'decisions' && <Button variant="ghost" disabled={isPending} onClick={() => setUndoOpen(true)}>Undo log absence</Button>}
            </div>
            <Button disabled={!canAdvance || isPending} onClick={advance}>
              {isPending ? 'Saving…' : step === 'review'
                ? editing ? 'Save changes' : chosen.length === 1 ? 'Save absence' : `Save ${chosen.length} absences`
                : <>Next<ChevronRight className="ml-2 size-4" /></>}
            </Button>
          </div>
        )}
      >
        {error && <p role="alert" className="rounded-md border border-destructive/30 p-3 text-sm text-destructive">{error}</p>}
        {step === 'sessions' && (
          <section className="space-y-5" aria-label="Select student and sessions">
            <div className="space-y-1.5">
              <p className="text-sm font-medium">Student</p>
              <SearchableSelect
                items={students.data?.students ?? []}
                value={student ?? null}
                getItemId={(item) => item.id}
                getItemLabel={(item) => `${item.first_name} ${item.last_name}`.trim()}
                onValueChange={changeStudent}
                onSearchChange={setSearch}
                open={studentPickerOpen}
                onOpenChange={setStudentPickerOpen}
                ariaLabel="Student"
                emptyMessage={students.isFetching ? 'Searching…' : 'No students found'}
                placeholder="Select a student"
                allowClear
                clearLabel="Clear student"
                fullWidth
              />
              {students.isError && <p role="alert" className="text-sm text-destructive">Students could not be loaded.</p>}
            </div>
            <div className="space-y-1.5">
              <p className="text-sm font-medium">Missed sessions</p>
              <SessionSelect
                items={sessions}
                value={null}
                onValueChange={() => {}}
                getItemId={(session) => session.id}
                getItemLabel={absenceSessionLabel}
                selectedIds={selectedIds}
                onToggle={(session) => toggleSession(session.id)}
                ariaLabel="Select missed sessions"
                placeholder="Select missed sessions"
                triggerClassName="w-full"
                disabled={!studentId}
                loading={!!studentId && future.isLoading}
                open={sessionPickerOpen}
                onOpenChange={setSessionPickerOpen}
                footer={<Button variant="outline" size="sm" onClick={() => setSessionPickerOpen(false)}>Done</Button>}
              />
              {future.isError && <p role="alert" className="text-sm text-destructive">Sessions could not be loaded.</p>}
            </div>
            {chosen.length > 0 && (
              <ul className="divide-y rounded-md border text-sm" aria-label="Selected sessions">
                {chosen.map((session) => (
                  <li className="flex items-center justify-between gap-2 px-3 py-2" key={session.id}>
                    <span>{absenceSessionLabel(session)}{session.start_at && ` · ${formatDateTime(session.start_at)}`}</span>
                    <Button size="sm" variant="ghost" onClick={() => toggleSession(session.id)}>Remove</Button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        {step === 'decisions' && (
          <>
            {!!initialSessionId && !chosen.length && (
              <p role="status" className="text-sm text-muted-foreground">
                {future.isLoading || missing.isLoading ? 'Loading the original session…' : 'The original session could not be loaded.'}
              </p>
            )}
            {chosen.length > 0 && (
              <div className="space-y-1.5">
                <label htmlFor="absence-notice" className="text-sm font-medium">Notice and policy</label>
                <Select value={notice} onValueChange={(value: Notice) => {
                  setNotice(value);
                  if (chosen.length !== 1) return;
                  const session = chosen[0];
                  const decision = choices[session.id];
                  if (decision.replacement === 'none' && !decision.treatment) {
                    update(session.id, { ...decision, treatment: recommendedTreatment(value) });
                  }
                }}>
                  <SelectTrigger id="absence-notice"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="unspecified">Select a notice outcome</SelectItem>
                    <SelectItem value="extended">Extended absence · replacement impractical</SelectItem>
                    <SelectItem value="late">Late notice · no accepted exception</SelectItem>
                    <SelectItem value="declined">Eligible notice · replacement declined after reattempt</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
            {recommendation && !editing && chosen.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/30 p-3 text-sm">
                <span>Suggested policy outcome · No replacement, {recommendation === 'charge' ? 'keep' : 'waive'} original charge</span>
                <Button size="sm" variant="outline" onClick={applyPolicy}>Apply to {chosen.length} {chosen.length === 1 ? 'session' : 'sessions'}</Button>
              </div>
            )}
            {chosen.map((session) => (
              <AbsenceDecisionCard key={session.sessionsStudentsId} session={session} studentId={studentId}
                value={choices[session.id]} recommended={recommendation}
                usedTargets={new Set(chosen.flatMap((row) => row.id === session.id ? [] : choices[row.id].target?.id ?? []))}
                requiresReason={needsReason(session, choices[session.id])}
                evidence={evidence.data?.[session.sessionsStudentsId]}
                onChange={(value) => update(session.id, value)} />
            ))}
          </>
        )}
        {step === 'review' && (
          evidence.isError || attendance.isError ? <p role="alert" className="text-sm text-destructive">Attendance or invoice details could not be loaded. <Button variant="link" onClick={() => void Promise.all([evidence.refetch(), attendance.refetch()])}>Try again</Button></p> :
          evidence.data && attendance.data ? <AbsenceReview sessions={chosen} studentId={studentId} studentName={student ? `${student.first_name} ${student.last_name}`.trim() : 'Student'}
            decisions={choices} evidence={evidence.data} attendance={attendance.data.sessionStudents} /> :
          <p role="status" className="text-sm text-muted-foreground">Loading attendance and invoice effects…</p>
        )}
        {step === 'message' && saved && (
          <>
            <section className="space-y-2" aria-label="Recorded invoice effects">
              <h3 className="font-semibold">Recorded invoice effects</h3>
              {saved.sessions.map((session) => {
                const targetId = saved.decisions.find(({ sessionId }) => sessionId === session.id)?.targetSessionId;
                const target = !saved.cleared && targetId ? saved.replacements.get(targetId) : undefined;
                const previous = getPreviousReplacement(session);
                return <div key={session.id} className="space-y-1 rounded-md border p-3 text-sm">
                  <p>{absenceSessionLabel(session)}</p>
                  <AbsenceInvoiceEffect assignmentId={session.sessionsStudentsId} cleared={saved.cleared}
                    attended={saved.attendedSessionIds.has(session.id)} />
                  {target && <div className="space-y-1 border-t pt-2">
                    <p>Replacement · {absenceSessionLabel(target)}</p>
                    {target.type === 'HOMEWORK_HELP' ? <p className="text-xs text-muted-foreground">Free Homework Help</p> :
                      <RecordedReplacementEffect originalAssignmentId={session.sessionsStudentsId} />}
                  </div>}
                  {previous && session.replacementAssignmentId && (saved.cleared || previous.id !== targetId) && (
                    <div className="space-y-1 border-t pt-2">
                      <p>Previous replacement · {absenceSessionLabel(previous)}</p>
                      <AbsenceInvoiceEffect assignmentId={session.replacementAssignmentId} previousReplacement
                        attended={saved.attendedSessionIds.has(previous.id)} />
                    </div>
                  )}
                </div>;
              })}
            </section>
            {!saved.cleared && <AbsenceMessageScreen selectedStudent={student ?? null} decisions={saved.decisions} selectedSessionsArray={saved.sessions}
              rescheduledSessionsMap={saved.replacements} billingWarning={saved.warning} billingStatus={saved.status} />}
          </>
        )}
      </AdminDialogShell>
      <AlertDialog open={undoOpen} onOpenChange={setUndoOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Undo log absence?</AlertDialogTitle>
            <AlertDialogDescription>The original session will return to scheduled attendance and normal billing. Any replacement and required billing changes will be handled after confirmation.</AlertDialogDescription>
          </AlertDialogHeader>
          {undoOpen && chosen.map((session) => {
            if (!evidence.data || !attendance.data) return <p key={session.id} className="text-sm text-muted-foreground">
              {evidence.isError || attendance.isError ? 'Attendance or invoice details could not be loaded.' : 'Loading attendance and invoice effects…'}
            </p>;
            const attendee = findAbsenceAttendance(attendance.data.sessionStudents, session.id, studentId);
            return <div key={session.id} className="space-y-2 text-sm">
              <p>{describeAbsenceInvoice('charge', evidence.data[session.sessionsStudentsId],
                !!session.billing_type && !attendee?.was_trial && !attendee?.actual_was_trial,
                attendee?.actual_attended === true)}</p>
              <PreviousReplacementEffect session={session} evidence={evidence.data} attendance={attendance.data.sessionStudents} studentId={studentId} />
            </div>;
          })}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={!reviewReady} onClick={() => void submit(true)}>Undo log absence</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function RecordedReplacementEffect({ originalAssignmentId }: { originalAssignmentId: string }) {
  const query = useAbsenceFinancialEvidence([originalAssignmentId]);
  const replacementId = query.data?.[originalAssignmentId]?.replacementAssignmentId;
  if (query.isError) return <span className="text-xs text-muted-foreground">Replacement invoice effect unavailable</span>;
  if (!replacementId) return <span className="text-xs text-muted-foreground">Loading replacement invoice effect…</span>;
  return <AbsenceInvoiceEffect assignmentId={replacementId} attended={false} replacement />;
}
