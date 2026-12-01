import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { StudentSessionDetail } from '@/lib/student-api';
import { studentWebUrl } from '@/lib/student-web';
import { supabase } from '@/lib/supabase';

type ReplacementSession = {
  id: string;
  start: string;
  end: string | null;
  title: string | null;
  room: string | null;
};

type AbsenceOperation = {
  student_id: string;
  original_sessions_students_id: string;
  action: 'reschedule';
  target_session_id: string;
};

export function canLogSessionAbsence(
  session: StudentSessionDetail,
  markedAbsent?: boolean | null,
  now = Date.now(),
): boolean {
  return session.session_type === 'CLASS' &&
    Boolean(session.session_student_id && session.start_at && Date.parse(session.start_at) > now) &&
    session.planned_absence === false &&
    markedAbsent !== true;
}

function readRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

async function listReplacementSessions(sessionId: string, studentId: string): Promise<ReplacementSession[]> {
  const { data, error } = await supabase.rpc('get_available_reschedule_sessions', {
    p_original_session_id: sessionId,
    p_student_id: studentId,
    p_date_range_days: 7,
  });
  if (error) throw new Error(error.message);
  const entries: unknown = typeof data === 'string' ? JSON.parse(data) : data;
  if (!Array.isArray(entries)) throw new Error('Could not load replacement sessions.');
  return entries.flatMap((entry): ReplacementSession[] => {
    const row = readRecord(entry);
    if (!row) return [];
    const id = text(row.id);
    const start = text(row.start_at);
    if (!id || !start) return [];
    const cls = readRecord(row.class);
    const subject = readRecord(row.subject);
    return [{
      id,
      start,
      end: text(row.end_at),
      title: text(row.short_name) ?? text(cls?.short_name) ?? text(subject?.short_name) ?? text(subject?.name),
      room: text(row.room) ?? text(cls?.room),
    }];
  });
}

export function useReplacementSessions(sessionId: string, studentId: string | null, eligible: boolean) {
  return useQuery({
    queryKey: ['student', 'absence', 'replacements', sessionId, studentId],
    enabled: eligible && Boolean(studentId),
    queryFn: () => studentId ? listReplacementSessions(sessionId, studentId) : [],
  });
}

export function useLogSessionAbsence() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (operation: AbsenceOperation) => {
      const { data, error } = await supabase.auth.getSession();
      if (error) throw error;
      if (!data.session) throw new Error('Please sign in to log an absence.');
      const response = await fetch(studentWebUrl('/api/absences/log'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${data.session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ operations: [operation] }),
        signal: AbortSignal.timeout(30_000),
      });
      const result = readRecord(await response.json().catch(() => null));
      if (!response.ok || result?.success !== true) {
        throw new Error(text(result?.error) ?? 'Could not log your absence. Please try again.');
      }
    },
    onSuccess: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: ['student', 'calendar'] }),
      queryClient.invalidateQueries({ queryKey: ['student', 'sessions'] }),
      queryClient.invalidateQueries({ queryKey: ['student', 'classes'] }),
      queryClient.invalidateQueries({ queryKey: ['student', 'absence'] }),
    ]),
  });
}

export type { ReplacementSession };
