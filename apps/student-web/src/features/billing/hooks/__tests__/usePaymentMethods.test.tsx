import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { paymentMethodsApi, type BillingData, type PaymentMethodData } from '../../api/payment-methods';
import { useDeletePaymentMethod, usePaymentMethods, useSetDefaultPaymentMethod } from '../usePaymentMethods';

let mockUserId = 'user-1';
const mockToast = jest.fn();

jest.mock('@/shared/lib/supabase/auth', () => ({
  useAuthStore: () => ({ user: { id: mockUserId }, loading: false }),
}));
jest.mock('@altitutor/ui', () => ({
  useToast: () => ({ toast: mockToast }),
}));
jest.mock('../../api/payment-methods', () => ({
  paymentMethodsApi: {
    getPaymentMethods: jest.fn(),
    setDefaultPaymentMethod: jest.fn(),
    deletePaymentMethod: jest.fn(),
  },
}));

const mockedApi = jest.mocked(paymentMethodsApi);
const card: PaymentMethodData = {
  id: 'card-1',
  stripe_payment_method_id: 'pm_synthetic',
  is_default: false,
  card_brand: 'visa',
  card_last4: '4242',
  card_exp_month: 1,
  card_exp_year: 2030,
  card_country: null,
  created_at: '2026-01-01',
};
const billing: BillingData = {
  student_id: 'student-1',
  stripe_customer_id: 'cus_synthetic',
  created_at: null,
  updated_at: null,
  payment_methods: [card],
  default_payment_method: null,
};

function createClient() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity, refetchOnMount: false, refetchOnWindowFocus: false },
    },
  });
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, wrapper };
}

describe('student payment methods', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUserId = 'user-1';
    mockedApi.getPaymentMethods.mockResolvedValue(billing);
  });

  afterEach(() => focusManager.setFocused(undefined));

  it('refreshes fresh cached data on entry and when the window regains focus', async () => {
    const { client, wrapper } = createClient();
    client.setQueryData(['payment-methods', mockUserId], { ...billing, payment_methods: [] });

    const { result } = renderHook(() => usePaymentMethods(), { wrapper });
    await waitFor(() => expect(result.current.data?.payment_methods).toEqual([card]));

    mockedApi.getPaymentMethods.mockResolvedValue({ ...billing, payment_methods: [] });
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });

    await waitFor(() => expect(result.current.data?.payment_methods).toEqual([]));
    expect(mockedApi.getPaymentMethods).toHaveBeenCalledTimes(2);
  });

  it('uses a separate cache when the signed-in student changes', async () => {
    const { wrapper } = createClient();
    const { result, rerender } = renderHook(() => usePaymentMethods(), { wrapper });
    await waitFor(() => expect(result.current.data?.payment_methods).toEqual([card]));

    mockedApi.getPaymentMethods.mockResolvedValue({ ...billing, student_id: 'student-2', payment_methods: [] });
    mockUserId = 'user-2';
    rerender();
    expect(result.current.data).toBeUndefined();

    await waitFor(() => expect(result.current.data?.student_id).toBe('student-2'));
  });

  it('uses the existing default and remove actions and refetches the scoped list after each', async () => {
    const { wrapper } = createClient();
    const { result } = renderHook(() => ({
      billing: usePaymentMethods(),
      setDefault: useSetDefaultPaymentMethod(),
      remove: useDeletePaymentMethod(),
    }), { wrapper });
    await waitFor(() => expect(result.current.billing.data?.payment_methods).toEqual([card]));

    const updatedCard = { ...card, is_default: true };
    mockedApi.setDefaultPaymentMethod.mockResolvedValue(undefined);
    mockedApi.getPaymentMethods.mockResolvedValue({
      ...billing, payment_methods: [updatedCard], default_payment_method: updatedCard,
    });
    await act(async () => result.current.setDefault.mutateAsync(card.id));
    expect(mockedApi.setDefaultPaymentMethod).toHaveBeenCalledWith(card.id);
    await waitFor(() => expect(result.current.billing.data?.default_payment_method).toEqual(updatedCard));

    // Model an allowed non-default removal. The server remains responsible for the guard.
    mockedApi.getPaymentMethods.mockResolvedValue(billing);
    await act(async () => result.current.billing.refetch());
    mockedApi.deletePaymentMethod.mockResolvedValue(undefined);
    mockedApi.getPaymentMethods.mockResolvedValue({ ...billing, payment_methods: [] });
    await act(async () => result.current.remove.mutateAsync(card.id));
    expect(mockedApi.deletePaymentMethod).toHaveBeenCalledWith(card.id);
    await waitFor(() => expect(result.current.billing.data?.payment_methods).toEqual([]));
    expect(mockedApi.getPaymentMethods).toHaveBeenCalledTimes(4);
  });
});
