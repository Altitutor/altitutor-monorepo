import { captureApiError } from '@/lib/sentry/capture-api-error';
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import type { Database, Json } from '@altitutor/shared';
import { createStudentRequestClient, getStudentRequestToken } from '@/shared/lib/supabase/request-client';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { operations } = body;

    // Validate required fields
    if (!operations || !Array.isArray(operations)) {
      return NextResponse.json({ error: 'operations array is required' }, { status: 400 });
    }

    // Get authenticated user's supabase client
    const token = getStudentRequestToken(request);
    if (request.headers.has('authorization') && !token) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const userClient = await createStudentRequestClient(request);
    if (token) {
      const { data: { user }, error: authError } = await userClient.auth.getUser(token);
      if (authError || !user || user.is_anonymous) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      }
    }

    // Verify user is a student
    const { data: isStudent, error: studentCheckError } = await userClient.rpc('is_student');

    if (studentCheckError) {
      console.error('Error checking student status:', studentCheckError);
      captureApiError(studentCheckError, '/api/absences/log');
      return NextResponse.json({ error: 'Failed to verify student status' }, { status: 500 });
    }

    if (!isStudent) {
      return NextResponse.json({ error: 'Unauthorized: User is not a student' }, { status: 403 });
    }

    // Get current student's ID
    const { data: studentId, error: studentIdError } = await userClient.rpc('current_student_id');

    if (studentIdError || !studentId) {
      console.error('Error getting student ID:', studentIdError);
      captureApiError(studentIdError, '/api/absences/log');
      return NextResponse.json({ error: 'Failed to get student ID' }, { status: 500 });
    }

    // Get Supabase client with service role key for RPC call
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || !supabaseServiceKey) {
      console.error('Missing Supabase configuration');
      return NextResponse.json({ error: 'Server configuration error' }, { status: 500 });
    }

    const supabase = createClient<Database>(supabaseUrl, supabaseServiceKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });

    const sessionStudentIds = operations
      .map((operation) =>
        operation && typeof operation === 'object'
          ? (operation as { original_sessions_students_id?: unknown }).original_sessions_students_id
          : null,
      )
      .filter((value): value is string => typeof value === 'string');

    if (sessionStudentIds.length !== operations.length) {
      return NextResponse.json({ error: 'Each operation must identify a session booking' }, { status: 400 });
    }

    const { data: invoicedSessionIds, error: invoiceCheckError } = await supabase.rpc(
      'get_invoiced_sessions_students_ids',
      { p_sessions_students_ids: sessionStudentIds },
    );

    if (invoiceCheckError) {
      captureApiError(invoiceCheckError, '/api/absences/log');
      return NextResponse.json({ error: 'Could not safely verify the session billing status' }, { status: 503 });
    }

    if (invoicedSessionIds.length > 0) {
      return NextResponse.json(
        { error: 'This session has already been invoiced. Please contact Altitutor to change it.' },
        { status: 409 },
      );
    }

    // Call the RPC function
    const { data, error } = await supabase.rpc('log_student_absences_self', {
      operations: operations as Json,
      logged_by_student_id: studentId,
    });

    if (error) {
      console.error('Error calling log_student_absences_self RPC:', error);
      captureApiError(error, '/api/absences/log');
      return NextResponse.json({ error: error.message || 'Failed to log absences' }, { status: 500 });
    }

    // Check if the RPC function returned an error in the result
    type RpcResult = { success: boolean; error?: string } | unknown;
    if (data && typeof data === 'object' && 'success' in data && !(data as RpcResult & { success: boolean }).success) {
      const errorResult = data as RpcResult & { success: boolean; error?: string };
      return NextResponse.json({ error: errorResult.error || 'Failed to log absences' }, { status: 400 });
    }

    return NextResponse.json({ success: true, data });
  } catch (error) {
    captureApiError(error, '/api/absences/log');
    const errorMessage = error instanceof Error ? error.message : 'An unexpected error occurred';
    console.error('Unexpected error in log absences API route:', error);
    return NextResponse.json({ error: errorMessage }, { status: 500 });
  }
}
