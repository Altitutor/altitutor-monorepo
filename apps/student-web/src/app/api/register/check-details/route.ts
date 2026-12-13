import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getServerSupabaseAdmin } from '@/shared/lib/supabase/server';
import { resolveRegistrationStudentId } from '@/features/registration/lib/public-registration-token';
import { captureApiError } from '@/lib/sentry/capture-api-error';

const checks = new Map<string, {count: number; until: number}>();
export async function POST(request: NextRequest) {
  try {
    const parsed = z.object({token: z.string().min(1).max(200), login_email: z.string().trim().email()}).safeParse(await request.json());
    if (!parsed.success) return NextResponse.json({error: 'Enter a valid login email'}, {status: 400});
    const {token, login_email} = parsed.data;
    if (checks.size >= 1000) {
      for (const [key,value] of checks) if(value.until < Date.now()) checks.delete(key);
      if (!checks.has(token) && checks.size >= 1000) return NextResponse.json({error: 'Please try again shortly'}, {status: 429});
    }
    const previous = checks.get(token);
    const window = previous && previous.until > Date.now() ? previous : {count: 0, until: Date.now()+3600000};
    if (window.count >= 30) return NextResponse.json({error: 'Please wait before trying another email'}, {status: 429});
    window.count++; checks.set(token, window);
    if (checks.size > 1000) for (const [key,value] of checks) if(value.until < Date.now()) checks.delete(key);
    const admin = getServerSupabaseAdmin();
    const id = await resolveRegistrationStudentId(admin, token);
    if (!id) return NextResponse.json({error: 'This registration link is unavailable'}, {status: 404});
    const {data: student, error: studentError} = await admin.from('students').select('status,user_id').eq('id',id).single();
    if (studentError || !student || student.status !== 'TRIAL') return NextResponse.json({error: 'This registration is unavailable'}, {status: 409});
    if (student.user_id) return NextResponse.json({available: true});
    const {data, error} = await admin.rpc('check_registration_login_email', {p_student_id: id, p_email: login_email});
    if(error) throw error;
    return NextResponse.json({available: data === true});
  } catch (error) {
    captureApiError(error, '/api/register/check-details');
    return NextResponse.json({error: 'Unable to check your login email. Please try again.'}, {status: 500});
  }
}
