/** @jest-environment node */
import { POST } from './route';

const mockRpc = jest.fn();
const mockTicket = jest.fn();
jest.mock('@/features/bookings/lib/public-booking-guards', () => ({
  createServiceRoleClient: () => ({ rpc: mockRpc }),
  getPublicBookingVenueTimezone: async () => 'Australia/Adelaide',
}));
jest.mock('@/lib/sentry/capture-api-error', () => ({ captureApiError: jest.fn() }));
jest.mock('@altitutor/shared/manual-meetings/server', () => ({
  createManualMeetingProvider: () => ({}),
  manualMeetingTicket: (...args: unknown[]) => mockTicket(...args),
}));

const token = `m_${'a'.repeat(43)}`;
const proof = '10000000-0000-4000-8000-000000000001';
const booked = { status: 'booked', format: 'online', type: 'CHECK_IN', startAt: '2030-01-01T00:00:00Z', endAt: '2030-01-01T01:00:00Z' };
const request = (action: string, visitProof?: string) => new Request('http://localhost/api/manual-meetings/guest', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, action, visitProof }),
});

beforeEach(() => { jest.resetAllMocks(); });

it('returns no room credential while the visit is waiting', async () => {
  mockRpc.mockResolvedValue({ data: { ...booked, hostPresent: true, admission: 'waiting' }, error: null });
  const response = await POST(request('join', proof));
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ ...booked, hostPresent: true, admission: 'waiting', timezone: 'Australia/Adelaide' });
  expect(mockRpc).toHaveBeenCalledWith('manual_meeting_guest', { p_token: token, p_action: 'join', p_visit_proof: proof });
  expect(mockTicket).not.toHaveBeenCalled();
});

it('withholds a generated credential when cancellation wins the race', async () => {
  mockRpc.mockResolvedValueOnce({ data: { ...booked, room: { id: 'room', visitId: 'first-visit', url: 'https://fixture.daily.co/room' } }, error: null });
  mockRpc.mockResolvedValueOnce({ data: null, error: null });
  mockTicket.mockResolvedValue({ token: 'fictional-call-token' });
  const response = await POST(request('join', proof));
  expect(response.status).toBe(409);
  expect(await response.text()).not.toContain('fictional-call-token');
});

it('denies revoked links and requires a visit proof for admission', async () => {
  mockRpc.mockResolvedValue({ data: null, error: null });
  expect((await POST(request('confirm'))).status).toBe(404);
  expect((await POST(request('join'))).status).toBe(400);
  expect(mockRpc).toHaveBeenCalledTimes(1);
});
