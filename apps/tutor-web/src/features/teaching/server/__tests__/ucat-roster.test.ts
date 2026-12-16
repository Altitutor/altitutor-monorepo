/** @jest-environment node */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@altitutor/shared';
import { addTeachingStudent } from '../students';

jest.mock('@/shared/lib/supabase/service-role', () => ({ getServiceRoleClient: () => ({ from: () => {
  const query = { select: () => query, eq: () => query, in: () => query, maybeSingle: async () => ({ data: { id: '10000000-0000-0000-0000-000000000005' }, error: null }) };
  return query;
} }) }));

function clientFor(subjectName: string) {
  return { from: (view: string) => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: view === 'vtutor_tutor_log' ? null : { session_id: '50000000-0000-0000-0000-000000000005', session_type: 'HOMEWORK_HELP', subject_name: subjectName }, error: null }) }) }) }) } as unknown as SupabaseClient<Database>;
}
const input = { sessionId: '50000000-0000-0000-0000-000000000005', studentId: '10000000-0000-0000-0000-000000000005' };
it('DEV-598 does not allow a tutor to add students to a UCAT session through teaching attendance', async () => {
  await expect(addTeachingStudent(clientFor('UCAT'), input)).rejects.toMatchObject({ status: 403, message: 'Only AdminStaff can change a UCAT session roster.' });
});
it('DEV-598 leaves non-UCAT attendance available', async () => {
  await expect(addTeachingStudent(clientFor('Mathematics'), input)).resolves.toBeUndefined();
});
