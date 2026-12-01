'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
  AlertDialogTrigger, Button, Input, Label, Table, TableBody, TableCell,
  TableHead, TableHeader, TableRow,
} from '@altitutor/ui';
import { insetAdminPageHeaderClass } from '@/shared/components/adminPageHeaderStyle';
import {
  applySubjectRollover, previewSubjectRollover, type SubjectRolloverChoice,
  type SubjectRolloverRow,
} from './api/subjectRollover';

const currentYear = () => Number(new Intl.DateTimeFormat('en-AU', {
  year: 'numeric', timeZone: 'Australia/Adelaide',
}).format(new Date()));

const rowKey = (row: SubjectRolloverRow) => `${row.studentId}/${row.sourceSubjectId ?? ''}`;
const selectClassName = 'h-9 rounded-md border border-input bg-background px-3 text-sm';

export function SubjectRolloverPage() {
  const queryClient = useQueryClient();
  const [yearInput, setYearInput] = useState(() => String(currentYear()));
  const [plan, setPlan] = useState<{ year: number; rows: SubjectRolloverRow[] } | null>(null);
  const [decisions, setDecisions] = useState<Record<string, string>>({});
  const [studentFilter, setStudentFilter] = useState('');
  const [filter, setFilter] = useState('all');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState('');

  const rows = plan?.rows ?? [];
  const nextValue = (row: SubjectRolloverRow) =>
    decisions[rowKey(row)] ?? (row.nextSubjects.length === 1 ? row.nextSubjects[0].id : '');
  const needsChoice = (row: SubjectRolloverRow) =>
    !row.appliedSubjectId && row.nextSubjects.length > 1 && nextValue(row) === '';
  const unresolved = rows.filter(needsChoice).length;
  const choices = rows.flatMap<SubjectRolloverChoice>((row) => {
    const selected = nextValue(row);
    if (!row.sourceSubjectId || row.appliedSubjectId || !selected || selected === 'skip') return [];
    return [{
      student_id: row.studentId,
      source_subject_id: row.sourceSubjectId,
      next_subject_id: selected,
      reviewed_subject_ids: row.nextSubjects.map((subject) => subject.id).sort(),
    }];
  });
  const visibleRows = rows.filter((row) =>
    row.studentName.toLowerCase().includes(studentFilter.trim().toLowerCase()) &&
    (filter === 'all' || (filter === 'choices' && needsChoice(row)) ||
      (filter === 'unmatched' && !row.appliedSubjectId && row.nextSubjects.length === 0)),
  );

  async function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const year = Number(yearInput);
    setPending(true);
    setPlan(null);
    setDecisions({});
    setStudentFilter('');
    setFilter('all');
    setError('');
    setResult('');
    try {
      setPlan({ year, rows: await previewSubjectRollover(year) });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load the rollover preview.');
    } finally {
      setPending(false);
    }
  }

  async function apply() {
    if (!plan || pending || unresolved || !choices.length) return;
    setPending(true);
    setError('');
    setResult('');
    try {
      const count = await applySubjectRollover(plan.year, choices);
      setResult(`Applied ${count} subject progression${count === 1 ? '' : 's'}.`);
      setPlan(null);
      setDecisions({});
      void queryClient.invalidateQueries();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not apply the rollover.');
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-6 p-4 md:p-6">
      <header className={insetAdminPageHeaderClass}>
        <Link className="text-sm text-primary hover:underline" href="/students">Students</Link>
        <h1 className="text-2xl font-semibold">End of year rollover</h1>
        <p className="text-sm text-muted-foreground">
          Review next year’s subject assignments for active in-person students. Class placement is handled separately.
        </p>
      </header>

      <form onSubmit={preview} className="flex flex-wrap items-end gap-3">
        <div className="space-y-2">
          <Label htmlFor="rollover-source-year">Source year</Label>
          <Input id="rollover-source-year" type="number" required min={2000} max={currentYear()}
            value={yearInput} onChange={(event) => setYearInput(event.target.value)} disabled={pending} />
        </div>
        <Button type="submit" variant="outline" disabled={pending}>
          {plan ? 'Refresh preview' : 'Preview rollover'}
        </Button>
      </form>

      {pending && <p role="status" className="text-sm text-muted-foreground">Working…</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {result && <p role="status" className="text-sm">{result}</p>}

      {plan && (
        <section aria-labelledby="rollover-plan-title" className="space-y-4">
          <h2 id="rollover-plan-title" className="text-lg font-semibold">{plan.year} to {plan.year + 1}</h2>
          <div className="flex flex-wrap items-center gap-3">
            <Input aria-label="Filter by student name" placeholder="Find a student" value={studentFilter}
              onChange={(event) => setStudentFilter(event.target.value)} className="max-w-64" />
            <select aria-label="Filter rollover rows" className={selectClassName} value={filter}
              onChange={(event) => setFilter(event.target.value)}>
              <option value="all">All students</option>
              <option value="choices">Needs a choice ({unresolved})</option>
              <option value="unmatched">No automatic suggestion</option>
            </select>
          </div>

          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Student</TableHead>
                  <TableHead>{plan.year} subject</TableHead>
                  <TableHead>{plan.year + 1} subject</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleRows.map((row) => (
                  <TableRow key={rowKey(row)}>
                    <TableCell>
                      <Link className="font-medium text-primary hover:underline" href={`/students/${row.studentId}`}>
                        {row.studentName}
                      </Link>
                      {row.yearLevel && <span className="ml-2 text-muted-foreground">Year {row.yearLevel}</span>}
                    </TableCell>
                    <TableCell>{row.sourceSubjectName ?? 'No source-year class enrolment'}</TableCell>
                    <TableCell>
                      {row.appliedSubjectId ? (
                        <span>Applied{row.appliedSubjectName && ` · ${row.appliedSubjectName}`}</span>
                      ) : row.nextSubjects.length > 0 ? (
                        <select
                          aria-label={`Next subject for ${row.studentName}, ${row.sourceSubjectName}`}
                          className={selectClassName}
                          disabled={pending}
                          value={nextValue(row)}
                          onChange={(event) => setDecisions((previous) => ({ ...previous, [rowKey(row)]: event.target.value }))}
                        >
                          {row.nextSubjects.length > 1 && <option value="">Choose a subject</option>}
                          {row.nextSubjects.map((subject) => (
                            <option key={subject.id} value={subject.id}>{subject.name}</option>
                          ))}
                          <option value="skip">Skip this run</option>
                        </select>
                      ) : (
                        <span className="text-muted-foreground">Review separately</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
                {visibleRows.length === 0 && (
                  <TableRow><TableCell colSpan={3}>No students match this view.</TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button disabled={pending || unresolved > 0 || choices.length === 0}>Apply rollover</Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Apply rollover to {plan.year + 1}?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Assign {choices.length} next subject{choices.length === 1 ? '' : 's'}.
                    Existing subject access and class enrolments will be kept.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Back to review</AlertDialogCancel>
                  <AlertDialogAction onClick={() => void apply()}>Confirm rollover</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
            <p className="text-sm text-muted-foreground">
              {choices.length} ready to apply{unresolved > 0 && ` · ${unresolved} need a choice or skip`}
            </p>
          </div>
        </section>
      )}
    </div>
  );
}
