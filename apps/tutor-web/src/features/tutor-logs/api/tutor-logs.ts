import { hasSessionStarted, type Database } from '@altitutor/shared';
import { staffMaySubmitTutorLog } from '@altitutor/shared/pay-tiers';
import { getSupabaseClient } from '@/shared/lib/supabase/client';
import { parseSessionStaffList } from '@/features/sessions/utils/parseSessionDetailJson';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { TutorLogFormData } from '../types';

/**
 * Tutor Logs API client for tutor-web
 *
 * IMPORTANT: Tutor-web can only READ through views (vtutor_tutor_log, vtutor_sessions)
 * All writes (create tutor logs) must go through API route: POST /api/tutor-logs
 */
export const tutorLogsApi = {
  /**
   * Create a tutor log via API route
   */
  createTutorLog: async (data: TutorLogFormData): Promise<{ tutorLogId: string }> => {
    const response = await fetch('/api/tutor-logs', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(data),
    });

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(errorData.error || 'Failed to create tutor log');
    }

    const result = await response.json();

    if (!result.success) {
      throw new Error(result.error || 'Failed to create tutor log');
    }

    // Extract tutor_log_id from RPC result
    type RpcResult = { tutor_log_id?: string };
    const tutorLogId = (result.data as RpcResult)?.tutor_log_id;

    if (!tutorLogId) {
      throw new Error('Tutor log ID not returned from RPC function');
    }

    return { tutorLogId };
  },

  /**
   * Get a tutor log by ID
   * Uses vtutor_tutor_log view
   */
  getTutorLogWithDetails: async (tutorLogId: string) => {
    const supabase = (getSupabaseClient() as SupabaseClient<Database>);
    const { data, error } = await supabase
      .from('vtutor_tutor_log')
      .select('*')
      .eq('tutor_log_id', tutorLogId)
      .maybeSingle();

    if (error) {
      if (error.code === 'PGRST116') {
        return null;
      }
      throw error;
    }

    return data;
  },

  /**
   * Get tutor log by session ID
   * Uses vtutor_tutor_log view
   */
  getTutorLogBySessionId: async (sessionId: string) => {
    const supabase = (getSupabaseClient() as SupabaseClient<Database>);
    const { data, error } = await supabase
      .from('vtutor_tutor_log')
      .select('*')
      .eq('session_id', sessionId)
      .maybeSingle();

    if (error) {
      if (error.code === 'PGRST116') {
        return null;
      }
      throw error;
    }

    return data;
  },

  /**
   * Get tutor log for a session (alias for getTutorLogBySessionId)
   */
  getTutorLogForSession: async (sessionId: string) => {
    return tutorLogsApi.getTutorLogBySessionId(sessionId);
  },

  /**
   * Get sessions that haven't been logged yet for the current tutor
   * Only returns sessions that have started, have no tutor log yet, and may be
   * logged by the current tutor. Check-ins are limited to conducting staff.
   */
  getUnloggedSessions: async (staffId: string): Promise<Array<Database['public']['Views']['vtutor_sessions']['Row'] & {
    id: string;
    class?: {
      id: string;
      level?: string | null;
      subject?: Omit<Database['public']['Tables']['subjects']['Row'], 'show_on_marketing_profiles'>
    }
  }>> => {
    const supabase = (getSupabaseClient() as SupabaseClient<Database>);

    try {
      // Only sessions that have started (instant comparison; start_at is UTC in DB)
      const nowIso = new Date().toISOString();

      const { data: sessions, error: sessionsError } = await supabase
        .from('vtutor_operational_sessions')
        .select('*')
        .in('session_type', ['CLASS', 'CHECK_IN'])
        .eq('session_status', 'ACTIVE')
        .is('calendar_tombstone_until', null)
        .lte('start_at', nowIso)
        .order('start_at', { ascending: false });

      if (sessionsError) throw sessionsError;

      if (!sessions || sessions.length === 0) return [];

      const sessionIds = sessions.map((s) => s.session_id);

      // Filter out sessions that already have logs
      const { data: existingLogs, error: logsError } = await supabase
        .from('vtutor_session_log_state')
        .select('session_id')
        .in('session_id', sessionIds);

      if (logsError) throw logsError;

      const loggedSessionIds = new Set((existingLogs || []).map((log) => log.session_id));

      const unloggedCheckInIds = sessions.flatMap((session) =>
        session.session_type === 'CHECK_IN' &&
        session.session_id &&
        !loggedSessionIds.has(session.session_id)
          ? [session.session_id]
          : [],
      );
      const assignmentTypeBySessionId: Record<string, string | null | undefined> = {};

      if (unloggedCheckInIds.length > 0) {
        const { data: details, error: detailsError } = await supabase
          .from('vtutor_session_detail')
          .select('session_id, staff')
          .in('session_id', unloggedCheckInIds);

        if (detailsError) throw detailsError;

        for (const detail of details ?? []) {
          if (!detail.session_id) continue;
          assignmentTypeBySessionId[detail.session_id] = parseSessionStaffList(detail.staff).find(
            (staff) => staff.id === staffId,
          )?.type;
        }
      }

      // Filter and transform sessions to match expected format
      type TransformedSession = Database['public']['Views']['vtutor_sessions']['Row'] & {
        id: string;
        class?: {
          id: string;
          level?: string | null;
          subject?: Omit<Database['public']['Tables']['subjects']['Row'], 'show_on_marketing_profiles'>;
        };
      };

      return (sessions || [])
        .filter(
          (s) =>
            !loggedSessionIds.has(s.session_id) &&
            hasSessionStarted(s.start_at) &&
            staffMaySubmitTutorLog(
              s.session_type,
              s.session_id ? assignmentTypeBySessionId[s.session_id] : undefined,
            ),
        )
        .map((s): TransformedSession => {
        // Transform vtutor_sessions row to match expected format
        return {
          ...s,
          id: s.session_id || '',
          class: s.class_id ? {
            id: s.class_id,
            level: s.class_level,
            subject: s.subject_id ? {
              deleted_at: null, deleted_by: null,
              prerequisite_subject_id: null,
              id: s.subject_id,
              name: s.subject_name || '',
              curriculum: s.subject_curriculum,
              discipline: s.subject_discipline,
              level: s.subject_level,
              color: s.subject_color,
              year_level: s.subject_year_level,
              created_at: null,
              long_name: null,
              short_name: null,
              updated_at: null,
            } : undefined,
          } : undefined,
        };
      });
    } catch (error) {
      console.error('Error getting unlogged sessions:', error);
      throw error;
    }
  },

  /**
   * Get all tutor logs for the current tutor
   * Note: vtutor_tutor_log is a single-log view, so we can't list all logs directly.
   * This would require a different approach or a list view.
   * For now, returns empty array - individual logs should use getTutorLog
   */
  getAllTutorLogs: async () => {
    // vtutor_tutor_log is designed for single log access
    // To list all logs, we'd need a separate view or query pattern
    // For now, return empty - this method may not be used in tutor-web
    return [];
  },
};
