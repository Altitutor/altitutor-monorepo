import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { sessionsApi } from '../api/sessions';
import type { Tables } from '@altitutor/shared';
import type { FlattenedSessionDetail, SessionStaff, SessionStudent } from '../utils/session-helpers';
import {
  parseSessionParentList,
  parseSessionStaffList,
  parseSessionStudentList,
  parseTutorLogParentAttendance,
} from '../utils/parseSessionDetailJson';
import { processSessionParents, type ProcessedParent, type TutorLogParentAttendance } from '../utils/sessionParents';

export interface UseSessionModalDataProps {
  isOpen: boolean;
  sessionId: string | null;
}

export interface ProcessedStudent {
  student: Tables<'students'>;
  plannedStatus: 'attending' | 'attending-extra' | 'absent' | 'rescheduled';
  actualStatus: 'not-logged' | 'attended' | 'did-not-attend';
}

export interface ProcessedStaff {
  staff: Tables<'staff'> & { subjects?: Array<{ id: string; name: string }> };
  plannedStatus: 'attending';
  actualStatus: 'not-logged' | 'attended' | 'did-not-attend';
  staffType?: string;
  sessionsStaffType?: string | null;
}

interface TutorLogStudentAttendance {
  student_id: string;
  attended: boolean;
  was_trial?: boolean;
}

interface TutorLogStaffAttendance {
  staff_id: string;
  attended: boolean;
  type?: string;
}

interface TutorLog {
  id: string;
  tutor_log_id: string | null;
  created_by?: string | null;
  created_by_first_name?: string | null;
  created_by_last_name?: string | null;
  student_attendance?: TutorLogStudentAttendance[];
  staff_attendance?: TutorLogStaffAttendance[];
  parent_attendance?: TutorLogParentAttendance[];
  topics?: Array<{ id: string; name: string; subject_id: string }>;
  files?: Array<{
    id: string;
    topic_id: string;
    canonicalResourceID?: string;
    code?: string;
    filename?: string;
  }>;
}

function parseSessionStudentsFromJson(json: unknown): SessionStudent[] | undefined {
  const students = parseSessionStudentList(json).filter((student) => student.id);
  return students.length > 0 ? students : undefined;
}

function parseSessionStaffFromJson(json: unknown): SessionStaff[] | undefined {
  const staff = parseSessionStaffList(json).filter((member) => member.id);
  return staff.length > 0 ? staff : undefined;
}

export interface UseSessionModalDataReturn {
  // Data
  session: FlattenedSessionDetail | null;
  tutorLog: TutorLog | null;
  allTopics: Tables<'topics'>[];
  studentsData: ProcessedStudent[];
  staffData: ProcessedStaff[];
  parentsData: ProcessedParent[];
  subject: Tables<'subjects'> | null;

  // State
  isLoading: boolean;
  hasDetailLoadError: boolean;

  // Actions
  retryLoad: () => Promise<void>;
  refresh: () => Promise<void>;
}

/**
 * Hook for loading and processing session modal data
 * Handles fetching session, tutor log, topics, and processing attendance data
 */
export function useSessionModalData({ isOpen, sessionId }: UseSessionModalDataProps): UseSessionModalDataReturn {
  const [data, setData] = useState<FlattenedSessionDetail | null>(null);
  const [tutorLog, setTutorLog] = useState<TutorLog | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [failedSessionId, setFailedSessionId] = useState<string | null>(null);
  const [allTopics, setAllTopics] = useState<Tables<'topics'>[]>([]);
  // The opening changes on close/reopen even if the selected session is the same.
  const opening = useMemo(() => isOpen && sessionId ? { sessionId } : null, [isOpen, sessionId]);
  const versions = useRef<{ load: number; detail: number; opening: typeof opening }>({
    load: 0,
    detail: 0,
    opening: null,
  });

  const fetchDetails = useCallback(async (id: string) => {
    const version = ++versions.current.detail;
    try {
      const result = await sessionsApi.getSessionWithDetails(id);
      if (version === versions.current.detail) {
        setData(result?.session_id ? {
          ...result,
          session_id: result.session_id,
          students: parseSessionStudentsFromJson(result.students),
          staff: parseSessionStaffFromJson(result.staff),
          parents: parseSessionParentList(result.parents),
        } as FlattenedSessionDetail : null);
        setFailedSessionId(null);
      }
      return result;
    } catch (error) {
      if (version === versions.current.detail) {
        setData((current) => current?.session_id === id ? current : null);
        setFailedSessionId(id);
      }
      throw error;
    }
  }, []);

  const load = useCallback(async () => {
    if (!opening || versions.current.opening !== opening) return;
    const { sessionId } = opening;
    const version = ++versions.current.load;
    const isCurrentLoad = () => version === versions.current.load;
    setIsLoading(true);
    setFailedSessionId(null);
    try {
      const result = await fetchDetails(sessionId);
      if (!isCurrentLoad()) return;

      // Fetch tutor log for this session
      const logResult = await sessionsApi.getTutorLogBySessionId(sessionId);
      if (!isCurrentLoad()) return;
      // Transform logResult to match TutorLog type
      if (logResult && logResult.tutor_log_id) {
        // Parse JSON arrays with proper type guards
        const parseStudentAttendance = (json: unknown): TutorLogStudentAttendance[] | undefined => {
          if (!Array.isArray(json)) return undefined;
          const result: TutorLogStudentAttendance[] = [];
          for (const item of json) {
            if (typeof item === 'object' && item !== null && 'student_id' in item && 'attended' in item) {
              result.push({
                student_id: String(item.student_id),
                attended: Boolean(item.attended),
                was_trial: 'was_trial' in item ? Boolean(item.was_trial) : undefined,
              });
            }
          }
          return result.length > 0 ? result : undefined;
        };

        const parseStaffAttendance = (json: unknown): TutorLogStaffAttendance[] | undefined => {
          if (!Array.isArray(json)) return undefined;
          const result: TutorLogStaffAttendance[] = [];
          for (const item of json) {
            if (typeof item === 'object' && item !== null && 'staff_id' in item && 'attended' in item) {
              result.push({
                staff_id: String(item.staff_id),
                attended: Boolean(item.attended),
                type: 'type' in item && typeof item.type === 'string' ? item.type : undefined,
              });
            }
          }
          return result.length > 0 ? result : undefined;
        };

        const parseTopics = (json: unknown): Array<{ id: string; name: string; subject_id: string }> | undefined => {
          if (!Array.isArray(json)) return undefined;
          const result: Array<{
            id: string;
            name: string;
            subject_id: string;
          }> = [];
          for (const item of json) {
            if (typeof item !== 'object' || item === null || !('subject_id' in item)) continue;
            if ('topic_id' in item && 'topic_name' in item) {
              // The view's id identifies the log-topic link, rather than the topic.
              result.push({
                id: String(item.topic_id),
                name: String(item.topic_name),
                subject_id: String(item.subject_id),
              });
            } else if ('id' in item && 'name' in item) {
              result.push({
                id: String(item.id),
                name: String(item.name),
                subject_id: String(item.subject_id),
              });
            }
          }
          return result.length > 0 ? result : undefined;
        };

        const parseFiles = (
          json: unknown
        ):
          | Array<{
              id: string;
              topic_id: string;
              canonicalResourceID?: string;
              code?: string;
              filename?: string;
            }>
          | undefined => {
          if (!Array.isArray(json)) return undefined;
          const result: Array<{
            id: string;
            topic_id: string;
            canonicalResourceID?: string;
            code?: string;
            filename?: string;
          }> = [];
          for (const item of json) {
            if (typeof item === 'object' && item !== null && 'id' in item && 'topic_id' in item) {
              result.push({
                id: String(item.id),
                topic_id: String(item.topic_id),
                canonicalResourceID: 'topics_files_id' in item && typeof item.topics_files_id === 'string' ? item.topics_files_id : undefined,
                code: 'code' in item && typeof item.code === 'string' ? item.code : undefined,
                filename: 'filename' in item && typeof item.filename === 'string' ? item.filename : undefined,
              });
            }
          }
          return result.length > 0 ? result : undefined;
        };

        setTutorLog({
          id: logResult.tutor_log_id,
          tutor_log_id: logResult.tutor_log_id,
          created_by:
            'created_by' in logResult && typeof logResult.created_by === 'string' ? logResult.created_by : null,
          created_by_first_name:
            'created_by_first_name' in logResult &&
            typeof logResult.created_by_first_name === 'string'
              ? logResult.created_by_first_name
              : null,
          created_by_last_name:
            'created_by_last_name' in logResult &&
            typeof logResult.created_by_last_name === 'string'
              ? logResult.created_by_last_name
              : null,
          student_attendance: parseStudentAttendance(logResult.student_attendance),
          staff_attendance: parseStaffAttendance(logResult.staff_attendance),
          parent_attendance: parseTutorLogParentAttendance(logResult.parent_attendance),
          topics: parseTopics(logResult.topics),
          files: parseFiles(logResult.files),
        });
      } else {
        setTutorLog(null);
      }

      // Fetch all topics for the subject to derive topic codes
      // Use session's subject_id from result
      const subjectId = result?.subject_id;
      if (subjectId) {
        const { topicsApi } = await import('@/features/topics/api');
        const topicsData = await topicsApi.getTopicsBySubject(subjectId);
        if (!isCurrentLoad()) return;
        // Filter to ensure valid topics
        const validTopics = (topicsData || []).filter(
          (t): t is Tables<'topics'> =>
            t !== null &&
            typeof t === 'object' &&
            'id' in t &&
            'name' in t &&
            typeof t.id === 'string' &&
            typeof t.name === 'string'
        );
        setAllTopics(validTopics);
      }

      // Also fetch topics if tutor log exists and has topics with subject_id
      if (logResult?.topics && Array.isArray(logResult.topics) && logResult.topics.length > 0) {
        const firstTopic = logResult.topics[0];
        // Type guard to check if topic has subject_id
        const topicSubjectId =
          typeof firstTopic === 'object' && firstTopic !== null && 'subject_id' in firstTopic
            ? typeof firstTopic.subject_id === 'string'
              ? firstTopic.subject_id
              : undefined
            : undefined;
        if (topicSubjectId && topicSubjectId !== subjectId) {
          // If different subject, fetch those topics too
          const { topicsApi } = await import('@/features/topics/api');
          const topicsData = await topicsApi.getTopicsBySubject(topicSubjectId);
          if (!isCurrentLoad()) return;
          const validTopics = (topicsData || []).filter(
            (t): t is Tables<'topics'> =>
              t !== null &&
              typeof t === 'object' &&
              'id' in t &&
              'name' in t &&
              typeof t.id === 'string' &&
              typeof t.name === 'string'
          );
          // Merge with existing topics
          setAllTopics((prev) => {
            const existingIds = new Set(prev.map((t) => t.id));
            const newTopics = validTopics.filter((t) => !existingIds.has(t.id));
            return [...prev, ...newTopics];
          });
        }
      }
    } catch (error) {
      if (isCurrentLoad()) console.error('Failed to load session:', error);
    } finally {
      if (isCurrentLoad()) setIsLoading(false);
    }
  }, [fetchDetails, opening]);

  useEffect(() => {
    if (opening) {
      const activeVersions = versions.current;
      activeVersions.opening = opening;
      void load();
      return () => {
        activeVersions.opening = null;
        activeVersions.load++;
        activeVersions.detail++;
      };
    } else if (!isOpen) {
      // Delay state reset to allow exit animation to complete
      const timer = setTimeout(() => {
        setData(null);
        setTutorLog(null);
        setAllTopics([]);
        setFailedSessionId(null);
      }, 300); // Match Sheet animation duration
      return () => clearTimeout(timer);
    }
  }, [isOpen, opening, load]);

  const refresh = useCallback(async () => {
    if (!opening || versions.current.opening !== opening) return;
    try {
      await fetchDetails(opening.sessionId);
    } catch (error) {
      console.error('Failed to refresh session:', error);
    }
  }, [fetchDetails, opening]);

  // Process session data
  const session = data;
  const sessionsStudents = useMemo(() => {
    const students = (data?.students || []) as SessionStudent[];
    return students.map((student) => ({
      student_id: student.id,
      student: student as unknown as Tables<'students'>,
      planned_absence: Boolean(student.planned_absence),
      is_extra: Boolean(student.is_extra),
      is_rescheduled: Boolean(student.is_rescheduled),
      is_credited: Boolean(student.is_credited),
    }));
  }, [data?.students]);

  const sessionsStaff = useMemo(() => {
    const staff = (data?.staff || []) as SessionStaff[];
    return staff.map((staffMember) => ({
      staff_id: staffMember.id,
      staff: staffMember as unknown as Tables<'staff'>,
      type: staffMember.type,
    }));
  }, [data?.staff]);

  // Build subject object from flattened fields
  const subject = useMemo(() => {
    if (!session?.subject_name) return null;
    return {
      id: session.subject_id ?? '',
      name: session.subject_name,
      curriculum: session.subject_curriculum,
      discipline: session.subject_discipline,
      level: session.subject_level,
      color: session.subject_color,
      year_level: session.subject_year_level,
      short_name: session.subject_short_name,
      long_name: session.subject_long_name,
    } as Tables<'subjects'>;
  }, [session]);

  // Build student attendance map from tutor log
  const actualStudentAttendance = useMemo(() => {
    const attendance: Record<string, { attended: boolean; was_trial?: boolean }> = {};
    if (tutorLog?.student_attendance) {
      tutorLog.student_attendance.forEach((att) => {
        attendance[att.student_id] = {
          attended: att.attended,
          was_trial: att.was_trial ?? false,
        };
      });
    }
    return attendance;
  }, [tutorLog?.student_attendance]);

  // Build staff attendance map from tutor log
  const actualStaffAttendance = useMemo(() => {
    const attendance: Record<string, { attended: boolean; type?: string }> = {};
    if (tutorLog?.staff_attendance) {
      tutorLog.staff_attendance.forEach((att) => {
        attendance[att.staff_id] = { attended: att.attended, type: att.type };
      });
    }
    return attendance;
  }, [tutorLog?.staff_attendance]);

  const hasTutorLog = !!tutorLog;

  // Process students with attendance status
  const studentsData = useMemo(() => {
    return sessionsStudents.map((ss) => {
      const plannedStatus: ProcessedStudent['plannedStatus'] = ss.planned_absence
        ? ss.is_rescheduled
          ? 'rescheduled'
          : 'absent'
        : ss.is_extra
          ? 'attending-extra'
          : 'attending';
      const studentId = ss.student_id || (ss.student && 'id' in ss.student ? String(ss.student.id) : '');
      const actualAttendance = studentId ? actualStudentAttendance[studentId] : undefined;
      const wasTrialActual = actualAttendance?.was_trial ?? false;
      const actualStatus = !hasTutorLog
        ? ('not-logged' as const)
        : actualAttendance?.attended
          ? wasTrialActual
            ? ('attended' as const)
            : ('attended' as const)
          : ('did-not-attend' as const);

      return {
        student: ss.student,
        plannedStatus,
        actualStatus,
      };
    });
  }, [sessionsStudents, actualStudentAttendance, hasTutorLog]);

  // Process staff with attendance status
  const staffData = useMemo(() => {
    return sessionsStaff.map((sf) => {
      const plannedStatus: 'attending' = 'attending' as const;
      const actualAttendance = actualStaffAttendance[sf.staff_id];
      const actualStatus = !hasTutorLog
        ? ('not-logged' as const)
        : actualAttendance?.attended
          ? ('attended' as const)
          : ('did-not-attend' as const);

      return {
        staff: sf.staff,
        plannedStatus,
        actualStatus,
        staffType: actualAttendance?.type,
        sessionsStaffType: sf.type ?? null,
      };
    });
  }, [sessionsStaff, actualStaffAttendance, hasTutorLog]);

  const parentsData = useMemo(
    () => processSessionParents(data?.parents ?? [], tutorLog?.parent_attendance ?? [], hasTutorLog),
    [data?.parents, tutorLog?.parent_attendance, hasTutorLog]
  );

  return {
    session,
    tutorLog,
    allTopics,
    studentsData,
    staffData,
    parentsData,
    subject,
    isLoading: sessionId !== null && isLoading,
    hasDetailLoadError: failedSessionId !== null && failedSessionId === sessionId,
    retryLoad: load,
    refresh,
  };
}
