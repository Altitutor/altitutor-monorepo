import { captureApiError } from '@/lib/sentry/capture-api-error';
import { after, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '@altitutor/shared';
import { manualMeetingAdminAccess } from '@/features/bookings/server/manual-meeting-access';
import { reconcileManualMeetingRoster } from '@/features/bookings/server/reconcile-manual-meeting';
import { z } from 'zod';

const rosterOperations = z.array(z.object({ original_sessions_staff_id: z.guid() }));

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { operations, staffId } = body;

    // Validate required fields
    if (!operations || !Array.isArray(operations)) {
      return NextResponse.json(
        { error: 'operations array is required' },
        { status: 400 }
      );
    }

    if (!staffId) {
      return NextResponse.json(
        { error: 'staffId is required' },
        { status: 400 }
      );
    }

    // Get Supabase client with service role key for RPC call
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || !supabaseServiceKey) {
      console.error('Missing Supabase configuration');
      return NextResponse.json(
        { error: 'Server configuration error' },
        { status: 500 }
      );
    }

    const supabase = createClient<Database>(supabaseUrl, supabaseServiceKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });

    // Clean up operations - remove replacement_staff_id for 'log' actions
    const cleanedOperations = operations.map((op: unknown) => {
      const operation = op as { action: string; replacement_staff_id?: unknown };
      if (operation.action === 'log') {
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { replacement_staff_id, ...rest } = operation;
        return rest;
      }
      return op;
    });

    const relevant = rosterOperations.safeParse(cleanedOperations);
    if (!relevant.success) return NextResponse.json({ error: 'Invalid staff assignment.' }, { status: 400 });
    const assignmentIds = relevant.data.map((operation) => operation.original_sessions_staff_id);
    const { data: assignments, error: assignmentError } = await supabase.from('sessions_staff')
      .select('session_id,sessions!inner(manual_meetings!inner(session_id))').in('id', assignmentIds);
    if (assignmentError) throw assignmentError;
    const managedIds = [...new Set(assignments.map((assignment) => assignment.session_id))];
    const access = managedIds.length ? await manualMeetingAdminAccess() : null;
    if (access && access.status !== 200) return NextResponse.json({ error: 'Admin access required.' }, { status: access.status });
    if (access && access.staffId !== staffId) return NextResponse.json({ error: 'Staff identity does not match.' }, { status: 403 });

    // Call the RPC function
    const { data, error } = await supabase.rpc('log_staff_absences', {
      operations: cleanedOperations as unknown as Database['public']['Functions']['log_staff_absences']['Args']['operations'],
      logged_by_staff_id: staffId,
    });

    if (error) {
      captureApiError(error, "/api/staff-absences/log");
      return NextResponse.json(
        { error: error.message || 'Failed to log staff absences' },
        { status: 500 }
      );
    }

    // Check if the RPC function returned an error in the result
    if (data && typeof data === 'object' && 'success' in data && !data.success) {
      const errorData = data as { error?: string };
      return NextResponse.json(
        { error: errorData.error || 'Failed to log staff absences' },
        { status: 400 }
      );
    }

    if (access) after(async () => {
      try {
        await Promise.all(managedIds.map((sessionId) => reconcileManualMeetingRoster(access, sessionId)));
      } catch {
        captureApiError(new Error('Could not reconcile meeting invitations after a staff absence'), '/api/staff-absences/log');
      }
    });
    return NextResponse.json({ success: true, data });
  } catch (error) {
    captureApiError(error, "/api/staff-absences/log");
    console.error('Unexpected error in log staff absences API route:', error);
    return NextResponse.json(
      { error: 'An unexpected error occurred' },
      { status: 500 }
    );
  }
}

