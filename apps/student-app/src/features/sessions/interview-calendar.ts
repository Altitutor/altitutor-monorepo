import type { StudentInterviewRoundSummary } from '@altitutor/shared';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { INTERVIEWS_CALENDAR_COLOR as interviewCalendarColor, type CalendarItem } from '@altitutor/native-calendar/model';
import { supabase } from '@/lib/supabase';

const interviewRoundsKey = ['student', 'interview-summary'] as const;
const pageSize = 100;

export { interviewCalendarColor };

async function listRoundSummaries(signal: AbortSignal): Promise<StudentInterviewRoundSummary[]> {
  const rounds: StudentInterviewRoundSummary[] = [];
  let afterId: string | null = null;
  for (;;) {
    let query = supabase.from('vstudent_interview_round_summaries')
      .select('id, data')
      .order('id')
      .limit(pageSize);
    if (afterId) query = query.gt('id', afterId);
    const { data, error } = await query.abortSignal(signal);
    if (error) throw new Error(error.message);
    for (const row of data) {
      if (row.data) rounds.push(row.data as unknown as StudentInterviewRoundSummary);
    }
    if (data.length < pageSize) return rounds;
    afterId = data.at(-1)?.id ?? null;
    if (!afterId) return rounds;
  }
}

export function interviewTime(round: StudentInterviewRoundSummary): { start: string; end: string } | null {
  const start = round.scheduledAt ?? round.startedAt;
  if (!start) return null;
  const startTime = Date.parse(start);
  if (!Number.isFinite(startTime)) return null;
  const projectedEnd = round.scheduledEndAt;
  const end = projectedEnd && Date.parse(projectedEnd) > startTime
    ? projectedEnd
    : new Date(startTime + 30 * 60_000).toISOString();
  return { start, end };
}

export function useCalendarInterviews(fromIso: string, toIso: string) {
  const query = useQuery({
    queryKey: interviewRoundsKey,
    queryFn: ({ signal }) => listRoundSummaries(signal),
    staleTime: 60_000,
  });
  const items = useMemo(() => {
    const from = Date.parse(fromIso);
    const to = Date.parse(toIso);
    return (query.data ?? []).flatMap((round): CalendarItem[] => {
      const time = interviewTime(round);
      if (!time || Date.parse(time.start) >= to || Date.parse(time.end) <= from) return [];
      return [{
        id: round.id,
        kind: 'interview',
        title: round.name,
        ...time,
        color: interviewCalendarColor,
        cancelled: false,
      }];
    });
  }, [fromIso, toIso, query.data]);

  return { items, hasInterviews: Boolean(query.data?.length), isPending: query.isPending, error: query.error };
}

export function useCalendarInterview(interviewId: string) {
  return useQuery({
    queryKey: [...interviewRoundsKey, interviewId],
    enabled: Boolean(interviewId),
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.from('vstudent_interview_round_summaries')
        .select('data')
        .eq('id', interviewId)
        .abortSignal(signal)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return (data?.data ?? null) as unknown as StudentInterviewRoundSummary | null;
    },
  });
}
