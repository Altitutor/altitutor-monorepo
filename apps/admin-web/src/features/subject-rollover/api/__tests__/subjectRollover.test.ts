import { previewSubjectRollover } from '../subjectRollover';

const mockRpc = jest.fn();

jest.mock('@/shared/lib/supabase/client', () => ({
  getSupabaseClient: () => ({ rpc: mockRpc }),
}));

it('accepts PostgreSQL UUIDs from existing student and subject records', async () => {
  const row = {
    studentId: '10000000-0000-0000-0000-000000000001',
    studentName: 'A Student',
    yearLevel: 11,
    sourceSubjectId: '20000000-0000-0000-0000-000000000001',
    sourceSubjectName: 'Foundation',
    nextSubjects: [{ id: '20000000-0000-0000-0000-000000000002', name: 'Advanced' }],
    appliedSubjectId: null,
    appliedSubjectName: null,
  };
  mockRpc.mockResolvedValue({ data: [row], error: null });

  await expect(previewSubjectRollover(2026)).resolves.toEqual([row]);
});
