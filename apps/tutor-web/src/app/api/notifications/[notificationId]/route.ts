import { captureApiError } from '@/lib/sentry/capture-api-error';
import { NextRequest, NextResponse } from 'next/server';
import { getServiceRoleClient } from '@/shared/lib/supabase/service-role';
import { createClient } from '@/shared/lib/supabase/server-ssr';

/**
 * PATCH /api/notifications/[notificationId]
 * Mark a notification as read (only if it belongs to current tutor)
 * 
 * Authorization:
 * - User must be an active tutor
 * - Notification must belong to the current tutor
 */
export async function PATCH(
  request: NextRequest,
  props: { params: Promise<{ notificationId: string }> }
) {
  const params = await props.params;
  try {
    const body = (await request.json().catch(() => ({}))) as { dismiss?: boolean; runningGenerationId?: unknown };
    // Get the authenticated user's supabase client
    const userClient = await createClient(request);
    
    // Verify user is a tutor
    const { data: isTutor, error: tutorCheckError } = await userClient.rpc('is_tutor');
    
    if (tutorCheckError) {
      console.error('Error checking tutor status:', tutorCheckError);
      captureApiError(tutorCheckError, "/api/notifications/[notificationId]");
      return NextResponse.json(
        { error: 'Failed to verify tutor status' },
        { status: 500 }
      );
    }
    
    if (!isTutor) {
      return NextResponse.json(
        { error: 'Unauthorized: User is not a tutor' },
        { status: 403 }
      );
    }
    
    // Get current tutor's staff ID
    const { data: tutorId, error: tutorIdError } = await userClient.rpc('current_tutor_id');
    
    if (tutorIdError || !tutorId) {
      console.error('Error getting tutor ID:', tutorIdError);
      captureApiError(tutorIdError, "/api/notifications/[notificationId]");
      return NextResponse.json(
        { error: 'Failed to get tutor ID' },
        { status: 500 }
      );
    }
    
    // Verify the notification exists and belongs to this tutor
    // Use vtutor_notifications view to check (it filters by current_tutor_id)
    const { data: existingNotification, error: noteError } = await userClient
      .from('vtutor_notifications')
      .select('id, staff_id')
      .eq('id', params.notificationId)
      .maybeSingle();
    
    if (noteError) {
      console.error('Error checking notification:', noteError);
      captureApiError(noteError, "/api/notifications/[notificationId]");
      return NextResponse.json(
        { error: 'Failed to verify notification' },
        { status: 500 }
      );
    }
    
    if (!existingNotification) {
      return NextResponse.json(
        { error: 'Notification not found or does not belong to you' },
        { status: 404 }
      );
    }
    
    // Double-check staff_id matches (should be redundant since view filters, but extra safety)
    const notificationStaffId = (existingNotification as { id: string; staff_id: string | null }).staff_id;
    if (!notificationStaffId || notificationStaffId !== tutorId) {
      return NextResponse.json(
        { error: 'Unauthorized: You can only mark your own notifications as read' },
        { status: 403 }
      );
    }
    
    // Use service role client to update the notification
    const serviceClient = getServiceRoleClient();
    
    const now = new Date().toISOString();
    let update = serviceClient
      .from('notifications')
      .update(
        body.dismiss
          ? {
              dismissed_at: now,
              updated_at: now,
            }
          : { read_at: now, updated_at: now },
      )
      .eq('id', params.notificationId)
      .eq('staff_id', tutorId);

    if (!body.dismiss && typeof body.runningGenerationId === 'string') {
      // Completion reuses the row and resets read state. A delayed handoff should only read the running notice.
      update = update
        .eq('notification_type', 'ucat.ai_generation.running')
        .eq('metadata->>generationRunId', body.runningGenerationId)
        .is('read_at', null);
    }
    const { error } = await update;

    if (error) {
      console.error('Error updating notification:', error);
      captureApiError(error, "/api/notifications/[notificationId]");
      return NextResponse.json(
        { error: body.dismiss ? 'Failed to dismiss notification' : 'Failed to mark notification as read' },
        { status: 500 }
      );
    }

    if (body.dismiss) {
      const { error: readError } = await serviceClient
        .from('notifications')
        .update({ read_at: now, updated_at: now })
        .eq('id', params.notificationId)
        .eq('staff_id', tutorId)
        .is('read_at', null);

      if (readError) {
        console.error('Error marking dismissed notification as read:', readError);
        captureApiError(readError, "/api/notifications/[notificationId]");
        return NextResponse.json(
          { error: 'Failed to dismiss notification' },
          { status: 500 }
        );
      }
    }
    
    return NextResponse.json({ success: true });
    
  } catch (error) {
    captureApiError(error, "/api/notifications/[notificationId]");
    console.error('Error in PATCH /api/notifications/[notificationId]:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
