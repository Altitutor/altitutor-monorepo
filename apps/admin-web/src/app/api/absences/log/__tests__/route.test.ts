import { POST } from '../route';
import { captureApiError } from '@/lib/sentry/capture-api-error';

const mockGetUser = jest.fn();
const mockGetSession = jest.fn();
const mockStaffMaybeSingle = jest.fn();
const mockRpc = jest.fn();
const mockFetch = jest.fn();
const mockBillingStatuses = jest.fn();

jest.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({
      status: init?.status ?? 200,
      json: async () => body,
    }),
  },
}));

jest.mock('@/lib/sentry/capture-api-error', () => ({
  captureApiError: jest.fn(),
}));

jest.mock('@/shared/lib/supabase/server-ssr', () => ({
  createClient: () => ({
    auth: { getUser: mockGetUser, getSession: mockGetSession },
    from: (table: string) => {
      if (table !== 'staff') throw new Error(`Unexpected table: ${table}`);
      return {
        select: () => ({
          eq: () => ({ maybeSingle: mockStaffMaybeSingle }),
        }),
      };
    },
  }),
}));

jest.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    rpc: mockRpc,
    from: () => ({ select: () => ({ in: mockBillingStatuses }) }),
  }),
}));

const creditOperation = {
  student_id: 'student-1',
  original_sessions_students_id: 'assignment-1',
  action: 'credit',
};

const rescheduleOperation = {
  student_id: 'student-1',
  original_sessions_students_id: 'assignment-2',
  action: 'reschedule',
  target_session_id: 'session-3',
};

describe('POST /api/absences/log', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  beforeEach(() => {
    jest.resetAllMocks();
    global.fetch = mockFetch;
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://supabase.test';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test-key';
    mockGetUser.mockResolvedValue({
      data: { user: { id: 'admin-user' } },
      error: null,
    });
    mockGetSession.mockResolvedValue({
      data: {
        session: {
          access_token: 'admin-access-token',
          user: { id: 'admin-user' },
        },
      },
      error: null,
    });
    mockStaffMaybeSingle.mockResolvedValue({
      data: { id: 'staff-1', role: 'ADMINSTAFF', status: 'ACTIVE' },
      error: null,
    });
    mockRpc.mockResolvedValue({
      data: {
        success: true,
        operations: [creditOperation, rescheduleOperation],
        billing_adjustment_ids: ['adjustment-credit', 'adjustment-replacement'],
      },
      error: null,
    });
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        adjustmentsOnly: true,
        adjustments: { claimed: 1, succeeded: 1, failed: 0 },
      }),
    });
  });

  const independentDecision = {
    mode: 'log',
    student_id: '10000000-0000-0000-0000-000000000001',
    original_sessions_students_id: '10000000-0000-4000-8000-000000000002',
    target_session_id: '10000000-0000-4000-8000-000000000003',
    billing_treatment: 'charge',
  };

  function independentRequest() {
    return {
      json: async () => ({ operations: [independentDecision], reasonCategory: 'admin_discretion' }),
    } as Request;
  }

  it('submits independently chosen billing and replacement to the service-only command', async () => {
    mockRpc.mockResolvedValueOnce({ data: { success: true, billing_adjustment_ids: [] }, error: null });

    const response = await POST(independentRequest());

    expect(response.status).toBe(200);
    expect(mockRpc).toHaveBeenCalledWith('save_student_absence_decisions', expect.objectContaining({
      operations: [independentDecision], logged_by_staff_id: 'staff-1',
    }));
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each([
    ['processing', 'queued'],
    ['succeeded', 'processed'],
  ])('reports an unclaimed adjustment with persisted status %s as %s', async (status, expected) => {
    mockRpc.mockResolvedValueOnce({
      data: { success: true, billing_adjustment_ids: ['existing-adjustment'] },
      error: null,
    });
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ok: true,
        adjustmentsOnly: true,
        adjustments: { claimed: 0, succeeded: 0, failed: 0 },
      }),
    });
    mockBillingStatuses.mockResolvedValueOnce({ data: [{ status }], error: null });

    const response = await POST(independentRequest());

    expect(mockBillingStatuses).toHaveBeenCalledWith('id', ['existing-adjustment']);
    await expect(response.json()).resolves.toMatchObject({ success: true, billing: { status: expected } });
  });

  it('submits credit and reschedule decisions together through the billing-aware command', async () => {
    const operations = [creditOperation, rescheduleOperation];

    const response = await POST({
      json: async () => ({
        operations,
        reasonCategory: 'approved_absence',
        reasonNote: 'Family provided notice',
      }),
    } as Request);

    expect(response.status).toBe(200);
    expect(mockRpc).toHaveBeenCalledWith('log_student_absences_with_billing', {
      operations,
      logged_by_staff_id: 'staff-1',
      reason_category: 'approved_absence',
      reason_note: 'Family provided notice',
    });
    expect(mockFetch).toHaveBeenCalledWith(
      'http://supabase.test/functions/v1/billing-runner',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer service-role-test-key',
          apikey: 'service-role-test-key',
          'x-admin-token': 'admin-access-token',
        }),
        body: JSON.stringify({
          adjustmentsOnly: true,
          adjustmentIds: ['adjustment-credit', 'adjustment-replacement'],
        }),
      }),
    );

    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({
        success: true,
        billing: {
          status: 'processed',
          claimed: 1,
          succeeded: 1,
          failed: 0,
        },
      }),
    );
  });

  it('keeps the saved absence successful and queues a retry when immediate billing fails', async () => {
    mockFetch.mockRejectedValueOnce(new Error('billing runner timed out'));

    const response = await POST({
      json: async () => ({
        operations: [creditOperation],
        reasonCategory: 'approved_absence',
      }),
    } as Request);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({
        success: true,
        billing: { status: 'queued' },
        warning: 'Absence saved; billing queued for retry.',
      }),
    );
  });

  it.each(['response_headers', 'response_body'] as const)(
    'preserves the saved command when its deadline expires awaiting %s',
    async (stage) => {
      jest.useFakeTimers();
      const aborted = new DOMException('This operation was aborted', 'AbortError');
      mockFetch.mockImplementationOnce((_url: string, init: RequestInit) => {
        const pending = () => new Promise<never>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(aborted), { once: true });
        });
        return stage === 'response_headers'
          ? pending()
          : Promise.resolve({ ok: true, status: 200, json: pending });
      });

      const pendingResponse = POST({
        json: async () => ({ operations: [creditOperation], reasonCategory: 'approved_absence' }),
      } as Request);
      await jest.advanceTimersByTimeAsync(24_999);
      expect(mockFetch).toHaveBeenCalledTimes(1);
      const signal = mockFetch.mock.calls[0][1].signal as AbortSignal;
      expect(signal.aborted).toBe(false);
      await jest.advanceTimersByTimeAsync(1);

      const response = await pendingResponse;
      expect(signal.aborted).toBe(true);
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual(expect.objectContaining({
        success: true,
        data: expect.objectContaining({ billing_adjustment_ids: ['adjustment-credit', 'adjustment-replacement'] }),
        billing: { status: 'queued' },
        warning: 'Absence saved; billing queued for retry.',
      }));
      expect(mockRpc).toHaveBeenCalledTimes(1);
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(captureApiError).toHaveBeenCalledWith(aborted, '/api/absences/log/immediate-billing');
      expect(jest.getTimerCount()).toBe(0);
    },
  );

  it.each([
    {
      name: 'the runner lock is already held',
      response: { ok: true, status: 200, json: async () => ({ ok: true, skipped: true }) },
    },
    {
      name: 'the runner response is malformed',
      response: { ok: true, status: 200, json: async () => ({ ok: true }) },
    },
    {
      name: 'the runner reports an unsuccessful request',
      response: {
        ok: true,
        status: 200,
        json: async () => ({
          ok: false,
          adjustmentsOnly: true,
          adjustments: { claimed: 0, succeeded: 0, failed: 0 },
        }),
      },
    },
    {
      name: 'one of the targeted adjustments fails',
      response: {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          adjustmentsOnly: true,
          adjustments: { claimed: 1, succeeded: 0, failed: 1 },
        }),
      },
    },
  ])('queues durable work when $name', async ({ response: billingResponse }) => {
    mockFetch.mockResolvedValueOnce(billingResponse);

    const response = await POST({
      json: async () => ({
        operations: [creditOperation],
        reasonCategory: 'approved_absence',
      }),
    } as Request);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({
        success: true,
        billing: { status: 'queued' },
        warning: 'Absence saved; billing queued for retry.',
      }),
    );
  });

  it('does not invoke billing when the absence creates no financial adjustment', async () => {
    mockRpc.mockResolvedValueOnce({
      data: { success: true, operations: [creditOperation], billing_adjustment_ids: [] },
      error: null,
    });

    const response = await POST({
      json: async () => ({
        operations: [creditOperation],
        reasonCategory: 'approved_absence',
      }),
    } as Request);

    expect(response.status).toBe(200);
    expect(mockFetch).not.toHaveBeenCalled();
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({
        success: true,
        billing: { status: 'not_required' },
      }),
    );
  });

  it.each([
    { name: 'an empty batch', operations: [] },
    { name: 'an unknown action', operations: [{ ...creditOperation, action: 'cancel' }] },
  ])('rejects $name before invoking the billing command', async ({ operations }) => {
    const response = await POST({
      json: async () => ({ operations, reasonCategory: 'approved_absence' }),
    } as Request);

    expect(response.status).toBe(400);
    expect(mockRpc).not.toHaveBeenCalled();
  });
});
