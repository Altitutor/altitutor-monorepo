/** @jest-environment node */
import { POST as log } from '../route';
import { POST as undo } from '../../undo/route';

const mockGetClaims = jest.fn();
const mockStaff = jest.fn();
const mockRpc = jest.fn();

jest.mock('@/shared/lib/supabase/server-ssr', () => ({
  createClient: async () => ({
    auth: { getClaims: mockGetClaims },
    from: () => {
      const query = { select: () => query, eq: () => query, maybeSingle: mockStaff };
      return query;
    },
    rpc: mockRpc,
  }),
}));

jest.mock('@/lib/sentry/capture-api-error', () => ({ captureApiError: jest.fn() }));

const actor = '10000000-0000-4000-8000-000000000001';
const other = '10000000-0000-4000-8000-000000000002';

describe.each([['log', log], ['undo', undo]] as const)('%s Staff absence', (action, post) => {
  const operation = {
    staff_id: other,
    original_sessions_staff_id: other,
    action: action === 'log' ? 'log' : 'undo_log',
  };

  function submit(staffId = actor) {
    return post(new Request('http://localhost/api/staff-absences/' + action, {
      method: 'POST',
      body: JSON.stringify({ staffId, operations: [operation] }),
    }));
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockGetClaims.mockResolvedValue({ data: { claims: { sub: actor } } });
    mockStaff.mockResolvedValue({ data: { id: actor, role: 'ADMINSTAFF', status: 'ACTIVE' } });
    mockRpc.mockResolvedValue({ data: { success: true } });
  });

  it('requires a signed-in operator', async () => {
    mockGetClaims.mockResolvedValue({ data: null });
    expect((await submit()).status).toBe(401);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('rejects an actor who differs from the authenticated staff record', async () => {
    expect((await submit(other)).status).toBe(403);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it.each([
    { role: 'ADMINSTAFF', status: 'INACTIVE' },
    { role: 'TUTOR', status: 'ACTIVE' },
  ])('denies a $status $role', async (staff) => {
    mockStaff.mockResolvedValue({ data: { id: actor, ...staff } });
    expect((await submit()).status).toBe(403);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('preserves the operation with the staff ID resolved from the session', async () => {
    expect((await submit()).status).toBe(200);
    expect(mockRpc).toHaveBeenCalledWith(action + '_staff_absences', {
      logged_by_staff_id: actor, operations: [operation],
    });
  });
});
