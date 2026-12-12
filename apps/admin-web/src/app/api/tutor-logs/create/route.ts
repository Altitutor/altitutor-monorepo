import { captureApiError } from '@/lib/sentry/capture-api-error';
import { NextResponse } from 'next/server';
import { createManualMeetingProvider, retireManualMeetingRooms } from '@altitutor/shared/manual-meetings/server';
import { createClient as createServiceClient } from '@supabase/supabase-js';
import { createClient as createUserClient } from '@/shared/lib/supabase/server-ssr';
import type { Database } from '@altitutor/shared';
import type { TutorLogFormData } from '@/features/tutor-logs/types';

export async function POST(request: Request) {
  try {
    const userClient = await createUserClient();
    const {
      data: { user },
      error: authError,
    } = await userClient.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { data: isAdmin, error: adminError } = await userClient.rpc('is_adminstaff_active');

    if (adminError || !isAdmin) {
      return NextResponse.json(
        { error: 'Forbidden: Admin access required' },
        { status: 403 }
      );
    }

    const { data: actorStaffId, error: actorError } = await userClient.rpc('current_staff_id');

    if (actorError || !actorStaffId) {
      return NextResponse.json(
        { error: 'Failed to resolve the authenticated admin staff member' },
        { status: 500 }
      );
    }

    const body = await request.json();
    const { data, loggedForStaffId } = body as {
      data: TutorLogFormData;
      loggedForStaffId: string;
    };

    // Validate required fields
    if (!data || !data.sessionId) {
      return NextResponse.json(
        { error: 'sessionId is required' },
        { status: 400 }
      );
    }

    if (!loggedForStaffId) {
      return NextResponse.json(
        { error: 'loggedForStaffId is required' },
        { status: 400 }
      );
    }

    // Get Supabase client with service role key for RPC call
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || !supabaseServiceKey) {
      return NextResponse.json(
        { error: 'Server configuration error' },
        { status: 500 }
      );
    }

    const supabase = createServiceClient<Database>(supabaseUrl, supabaseServiceKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });

    const { data: sessionToLog, error: sessionToLogError } = await supabase
      .from('sessions')
      .select('id, status, calendar_tombstone_until')
      .eq('id', data.sessionId)
      .maybeSingle();

    if (sessionToLogError) {
      captureApiError(sessionToLogError, "/api/tutor-logs/create");
      return NextResponse.json({ error: 'Failed to verify session' }, { status: 500 });
    }

    if (!sessionToLog) {
      return NextResponse.json({ error: 'Session not found' }, { status: 404 });
    }

    if (sessionToLog.status !== 'ACTIVE' || sessionToLog.calendar_tombstone_until !== null) {
      return NextResponse.json(
        { error: 'Cannot log an inactive or cancelled session.' },
        { status: 400 }
      );
    }

    const { data: assignment, error: assignmentError } = await supabase
      .from('sessions_staff')
      .select('id')
      .eq('session_id', data.sessionId)
      .eq('staff_id', loggedForStaffId)
      .maybeSingle();

    if (assignmentError) {
      captureApiError(assignmentError, "/api/tutor-logs/create");
      return NextResponse.json({ error: 'Failed to verify staff assignment' }, { status: 500 });
    }

    if (!assignment) {
      return NextResponse.json(
        { error: 'The staff member logged for must be assigned to the session' },
        { status: 400 }
      );
    }

    // Prepare data for RPC call
    const staffAttendance = (data.staffAttendance || []).map((sa) => ({
      staffId: sa.staffId,
      attended: sa.attended,
      type: sa.type,
    }));

    const studentAttendance = (data.studentAttendance || []).map((sa) => ({
      studentId: sa.studentId,
      attended: sa.attended,
      sendAutomatedText: !(data.automatedTextSuppressedStudentIds ?? []).includes(sa.studentId),
    }));

    const parentAttendance = (data.parentAttendance || []).map((pa) => ({
      parentId: pa.parentId,
      attended: pa.attended,
      sendAutomatedText: !(data.automatedTextSuppressedParentIds ?? []).includes(pa.parentId),
    }));

    const topics = (data.topics || []).map((t) => ({
      topicId: t.topicId,
      studentIds: t.studentIds || [],
    }));

    const topicFiles = (data.topicFiles || []).map((tf) => ({
      topicsFilesId: tf.topicsFilesId,
      topicId: tf.topicId,
      studentIds: tf.studentIds || [],
    }));

    // Ensure notes is an array of non-empty strings
    // Filter out any invalid values and ensure all are strings
    // Trim whitespace only when submitting (not during typing)
    const notes: string[] = Array.isArray(data.notes)
      ? data.notes
          .filter((note): note is string => typeof note === 'string' && note.trim().length > 0)
          .map((note) => String(note).trim())
      : [];

    // Prepare RPC parameters
    // The RPC function now handles both NULL and empty arrays correctly
    // Pass empty arrays as [] - the function will handle serialization issues
    const rpcParams = {
      p_session_id: data.sessionId,
      p_created_by: actorStaffId,
      p_logged_for_staff_id: loggedForStaffId,
      p_staff_attendance: staffAttendance.length > 0 ? staffAttendance : [],
      p_student_attendance: studentAttendance.length > 0 ? studentAttendance : [],
      p_parent_attendance: parentAttendance.length > 0 ? parentAttendance : [],
      p_topics: topics.length > 0 ? topics : [],
      p_topic_files: topicFiles.length > 0 ? topicFiles : [],
      p_notes: notes.length > 0 ? notes : [],
    };

    // Call the RPC function
    const { data: result, error } = await supabase.rpc('create_tutor_log', rpcParams);

    if (error) {
      captureApiError(error, "/api/tutor-logs/create");
      return NextResponse.json(
        { error: error.message || 'Failed to create tutor log' },
        { status: 500 }
      );
    }

    // Check if the RPC function returned an error in the result
    type RpcResult = { success: boolean; error?: string } | unknown;
    if (result && typeof result === 'object' && 'success' in result && !(result as RpcResult & { success: boolean }).success) {
      const errorResult = result as RpcResult & { success: boolean; error?: string };
      return NextResponse.json(
        { error: errorResult.error || 'Failed to create tutor log' },
        { status: 400 }
      );
    }

    const dailyKey = process.env.DAILY_API_KEY;
    if (dailyKey) {
      try {
        const cleanup = await retireManualMeetingRooms(supabase, createManualMeetingProvider(dailyKey), data.sessionId);
        if (cleanup.failed) captureApiError(new Error('Meeting room retirement will retry after logging'), '/api/tutor-logs/create');
      } catch {
        captureApiError(new Error('Meeting room retirement failed after logging'), '/api/tutor-logs/create');
      }
    }
    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    captureApiError(error, "/api/tutor-logs/create");
    return NextResponse.json(
      { error: 'An unexpected error occurred' },
      { status: 500 }
    );
  }
}
