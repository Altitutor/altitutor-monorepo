import { z } from 'zod';
import { captureApiError } from '@/lib/sentry/capture-api-error';
import { createClient } from '@/shared/lib/supabase/server-ssr';

const requestBody = z.object({
  staffId: z.guid(),
  operations: z.array(z.record(z.string(), z.json())),
});

export async function handleStaffAbsenceOperation(request: Request, command: 'log' | 'undo') {
  const endpoint = '/api/staff-absences/' + command;
  try {
    const client = await createClient();
    const { data: identity, error: identityError } = await client.auth.getClaims();
    if (identityError || !identity?.claims.sub) {
      return Response.json({ error: 'Sign in to change Staff absences.' }, { status: 401 });
    }
    const parsed = requestBody.safeParse(await request.json().catch(() => undefined));
    if (!parsed.success) {
      return Response.json({ error: 'Choose valid Staff absence actions.' }, { status: 400 });
    }

    const { data: actor, error: actorError } = await client.from('staff')
      .select('id, role, status').eq('user_id', identity.claims.sub).maybeSingle();
    if (actorError || identity.claims.client_id || actor?.role !== 'ADMINSTAFF' ||
        actor.status !== 'ACTIVE' || actor.id !== parsed.data.staffId) {
      return Response.json({ error: 'Active AdminStaff access is required.' }, { status: 403 });
    }

    const operations = parsed.data.operations.map((operation) => {
      const cleaned = { ...operation };
      if (command === 'log' && cleaned.action === 'log') delete cleaned.replacement_staff_id;
      return cleaned;
    });
    const { data, error } = await client.rpc(command === 'log' ? 'log_staff_absences' : 'undo_staff_absences', {
      operations, logged_by_staff_id: actor.id,
    });
    if (error) {
      if (error.code === '42501') {
        return Response.json({ error: 'Active AdminStaff access is required.' }, { status: 403 });
      }
      captureApiError(error, endpoint);
      return Response.json({ error: 'Could not change Staff absences.' }, { status: 500 });
    }
    if (data && typeof data === 'object' && !Array.isArray(data) && data.success === false) {
      return Response.json({ error: data.error ?? 'Could not change Staff absences.' }, { status: 400 });
    }
    return Response.json({ success: true, data });
  } catch (error) {
    captureApiError(error, endpoint);
    return Response.json({ error: 'Could not change Staff absences.' }, { status: 500 });
  }
}
