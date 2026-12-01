import { INTERVIEWS_CALENDAR_COLOR, type CalendarItem } from '@altitutor/native-calendar/model';
import { interviewRoundDurationMinutes, type TutorInterviewRoundSummary } from '@altitutor/shared';
import { useQuery } from '@tanstack/react-query';

import { supabase } from '@/lib/supabase';
import { useAuth } from '@/providers/auth-provider';

const pageSize = 100;

async function listAssignedRounds(staffId: string, signal: AbortSignal) {
  const rounds: TutorInterviewRoundSummary[] = [];
  let afterId: string | null = null;
  for (;;) {
    let query = supabase.from('vtutor_interview_round_summaries')
      .select('id, data')
      .filter('data->tutors', 'cs', JSON.stringify([{ id: staffId }]))
      .order('id')
      .limit(pageSize);
    if (afterId) query = query.gt('id', afterId);
    const { data, error } = await query.abortSignal(signal);
    if (error) throw new Error(error.message);
    for (const row of data) {
      if (row.data) rounds.push(row.data as unknown as TutorInterviewRoundSummary);
    }
    if (data.length < pageSize) return rounds;
    afterId = data.at(-1)?.id ?? null;
    if (!afterId) return rounds;
  }
}

export function useTutorInterviewRounds() {
  const { profile } = useAuth();
  const staffId = profile?.id;

  return useQuery({
    queryKey: ['tutor', 'assigned-interview-rounds', staffId],
    queryFn: ({ signal }) => staffId ? listAssignedRounds(staffId, signal) : [],
    enabled: Boolean(staffId),
    staleTime: 60_000,
  });
}

export function asInterviewCalendarItem(round: TutorInterviewRoundSummary): CalendarItem | null {
  const start = round.scheduledAt;
  if (!start) return null;
  const startTime = Date.parse(start);
  if (!Number.isFinite(startTime)) return null;
  const duration = interviewRoundDurationMinutes(
    round.readingTimeSeconds,
    round.questionTimeSeconds,
    round.stationCount,
    round.rotationAllowanceSeconds,
  );
  return {
    id: round.id,
    title: round.name,
    start,
    end: new Date(startTime + duration * 60_000).toISOString(),
    color: INTERVIEWS_CALENDAR_COLOR,
    cancelled: false,
    kind: 'interview',
  };
}
