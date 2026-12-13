import {
  defaultPushCategoryEnabled,
  defaultStudentReminderMinutes,
  isExpoPushToken,
  isPushCategory,
  isStudentReminderMinutes,
  pushCategoriesFor,
  type PushCategory,
} from '@altitutor/shared';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '@altitutor/shared';
import { NextResponse } from 'next/server';

const scope = 'student_web' as const;

function serviceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Mobile push service is not configured.');
  return createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function context(request: Request) {
  const match = /^Bearer\s+(\S+)$/u.exec(request.headers.get('authorization') ?? '');
  if (!match) return { response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) } as const;
  const admin = serviceClient();
  const { data: { user }, error: authError } = await admin.auth.getUser(match[1]);
  if (authError || !user) {
    return { response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) } as const;
  }
  const { data: student, error } = await admin.from('students').select('id').eq('user_id', user.id).maybeSingle();
  if (error) throw error;
  if (!student) {
    return { response: NextResponse.json({ error: 'Student profile not found' }, { status: 404 }) } as const;
  }
  return { admin, studentId: student.id } as const;
}

function failure(error: unknown) {
  console.error('[student mobile push] Request failed', error);
  return NextResponse.json({ error: 'Unable to update push notifications.' }, { status: 500 });
}

export async function GET(request: Request) {
  try {
    const resolved = await context(request);
    if ('response' in resolved) return resolved.response;
    const { data, error } = await resolved.admin.from('mobile_push_preferences')
      .select('category, enabled, reminder_minutes').eq('student_id', resolved.studentId).eq('app_scope', scope);
    if (error) throw error;
    const overrides = new Map((data ?? []).map((row) => [row.category, row.enabled]));
    const categories = Object.fromEntries(
      pushCategoriesFor(scope).map((category) => [category, overrides.get(category) ?? defaultPushCategoryEnabled(category)]),
    ) as Record<PushCategory, boolean>;
    const lead = data?.find((row) => row.category === 'session_reminders')?.reminder_minutes;
    const reminderMinutes = isStudentReminderMinutes(lead) ? lead : defaultStudentReminderMinutes;
    return NextResponse.json({ categories, reminderMinutes });
  } catch (error) {
    return failure(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const resolved = await context(request);
    if ('response' in resolved) return resolved.response;
    const body: unknown = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || !('category' in body) || !isPushCategory(scope, body.category)) {
      return NextResponse.json({ error: 'Invalid category preference.' }, { status: 400 });
    }
    const { category } = body;
    const enabled = 'enabled' in body ? body.enabled : undefined;
    const reminderMinutes = 'reminderMinutes' in body ? body.reminderMinutes : undefined;
    if ((typeof enabled !== 'boolean' && reminderMinutes === undefined)
        || (enabled !== undefined && typeof enabled !== 'boolean')
        || (reminderMinutes !== undefined && (category !== 'session_reminders' || !isStudentReminderMinutes(reminderMinutes)))) {
      return NextResponse.json({ error: 'Invalid category preference.' }, { status: 400 });
    }

    const target = { student_id: resolved.studentId, app_scope: scope, category };
    const conflict = 'student_id,app_scope,category';
    const updated_at = new Date().toISOString();
    if (typeof enabled === 'boolean') {
      const { error } = await resolved.admin.from('mobile_push_preferences').upsert({
        ...target, enabled, updated_at,
        ...(isStudentReminderMinutes(reminderMinutes) ? { reminder_minutes: reminderMinutes } : {}),
      }, { onConflict: conflict });
      if (error) throw error;
    } else if (isStudentReminderMinutes(reminderMinutes)) {
      const { error: ensureError } = await resolved.admin.from('mobile_push_preferences')
        .upsert({ ...target, enabled: defaultPushCategoryEnabled(category) }, { onConflict: conflict, ignoreDuplicates: true });
      if (ensureError) throw ensureError;
      const { error } = await resolved.admin.from('mobile_push_preferences')
        .update({ reminder_minutes: reminderMinutes, updated_at }).match(target);
      if (error) throw error;
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request) {
  try {
    const resolved = await context(request);
    if ('response' in resolved) return resolved.response;
    const body: unknown = await request.json();
    if (!body || typeof body !== 'object' || !('token' in body) || !('platform' in body)
        || !isExpoPushToken(body.token) || (body.platform !== 'ios' && body.platform !== 'android')) {
      return NextResponse.json({ error: 'Invalid push device.' }, { status: 400 });
    }
    const { error } = await resolved.admin.from('mobile_push_devices').upsert({
      student_id: resolved.studentId, app_scope: scope,
      expo_push_token: body.token, platform: body.platform,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'expo_push_token' });
    if (error) throw error;
    return NextResponse.json({ success: true });
  } catch (error) {
    return failure(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const resolved = await context(request);
    if ('response' in resolved) return resolved.response;
    const body: unknown = await request.json();
    if (!body || typeof body !== 'object' || !('token' in body) || !isExpoPushToken(body.token)) {
      return NextResponse.json({ error: 'Invalid push token.' }, { status: 400 });
    }
    const { error } = await resolved.admin.from('mobile_push_devices').delete()
      .eq('student_id', resolved.studentId).eq('app_scope', scope).eq('expo_push_token', body.token);
    if (error) throw error;
    return NextResponse.json({ success: true });
  } catch (error) {
    return failure(error);
  }
}
