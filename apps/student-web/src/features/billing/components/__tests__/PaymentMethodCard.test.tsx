import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps, PropsWithChildren } from 'react';
import { PaymentMethodCard } from '../PaymentMethodCard';
import type { AddPaymentMethodModal } from '../AddPaymentMethodModal';
import { paymentMethodsApi, type BillingData, type PaymentMethodData } from '../../api/payment-methods';

const mockToast = jest.fn();
let mockAuthUserId = 'user-1';

jest.mock('@/shared/lib/supabase/auth', () => ({
  useAuthStore: () => ({ user: { id: mockAuthUserId }, loading: false }),
}));

jest.mock('@/shared/hooks', () => ({ useProfile: () => ({ data: { id: 'student-1' } }) }));

jest.mock('@altitutor/ui', () => ({
  Button: ({ children, ...props }: ComponentProps<'button'>) => <button {...props}>{children}</button>,
  SkeletonPaymentMethodCard: () => null,
  useToast: () => ({ toast: mockToast }),
}));

jest.mock('../AddPaymentMethodModal', () => ({
  AddPaymentMethodModal: (props: ComponentProps<typeof AddPaymentMethodModal>) =>
    props.isOpen && <button onClick={() => props.onAdded('pm_new')}>Confirm test card</button>,
}));

jest.mock('../PaymentMethodsList', () => ({
  PaymentMethodsList: ({ paymentMethods, onAddPaymentMethod }: {
    paymentMethods: PaymentMethodData[];
    onAddPaymentMethod: () => void;
  }) => (
    <>
      {paymentMethods.map((method) => <div key={method.id}>{method.card_last4}</div>)}
      <button onClick={onAddPaymentMethod}>Add Payment Method</button>
    </>
  ),
}));

jest.mock('../../api/payment-methods', () => ({
  paymentMethodsApi: { getPaymentMethods: jest.fn() },
}));

const mockGetPaymentMethods = jest.mocked(paymentMethodsApi.getPaymentMethods);
const existingCard: PaymentMethodData = {
  id: 'card-1',
  stripe_payment_method_id: 'pm_existing',
  card_last4: '1111',
  card_brand: 'visa',
  card_exp_month: 1,
  card_exp_year: 2030,
  card_country: null,
  created_at: '2026-01-01',
  is_default: true,
};
const newCard: PaymentMethodData = {
  ...existingCard,
  id: 'card-2',
  stripe_payment_method_id: 'pm_new',
  card_last4: '4242',
  is_default: false,
};
const billing: BillingData = {
  student_id: 'student-1',
  stripe_customer_id: 'cus_test',
  created_at: null,
  updated_at: null,
  default_payment_method: existingCard,
  payment_methods: [existingCard],
};

function renderBilling() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return render(<PaymentMethodCard />, { wrapper });
}

async function confirmCard() {
  fireEvent.click(await screen.findByRole('button', { name: 'Add Payment Method' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm test card' }));
}

describe('billing card refresh after Stripe confirmation', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockAuthUserId = 'user-1';
    mockToast.mockClear();
    mockGetPaymentMethods.mockReset().mockResolvedValue(billing);
  });

  afterEach(() => jest.useRealTimers());

  it('refetches immediately after confirmation and waits for the exact new card', async () => {
    const { unmount } = renderBilling();
    await screen.findByText('1111');
    const readsBeforeAdd = mockGetPaymentMethods.mock.calls.length;

    await confirmCard();
    expect(mockGetPaymentMethods).toHaveBeenCalledTimes(readsBeforeAdd + 1);
    expect(screen.getByRole('status')).toHaveTextContent('Waiting for your new card');
    expect(screen.queryByText('4242')).not.toBeInTheDocument();

    mockGetPaymentMethods.mockResolvedValue({ ...billing, payment_methods: [existingCard, newCard] });
    await act(async () => jest.advanceTimersByTimeAsync(2000));
    expect(await screen.findByText('4242')).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    const readsAfterMatch = mockGetPaymentMethods.mock.calls.length;
    await act(async () => jest.advanceTimersByTimeAsync(15_000));
    expect(mockGetPaymentMethods).toHaveBeenCalledTimes(readsAfterMatch);
    unmount();
  });
  it('stops after the deadline even if a refetch is still in flight', async () => {
    renderBilling();
    await screen.findByText('1111');
    mockGetPaymentMethods.mockImplementation(() => new Promise(() => {}));

    await confirmCard();
    await act(async () => jest.advanceTimersByTimeAsync(10_000));

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Card confirmed by Stripe' }));
    const readsAtDeadline = mockGetPaymentMethods.mock.calls.length;
    await act(async () => jest.advanceTimersByTimeAsync(15_000));
    expect(mockGetPaymentMethods).toHaveBeenCalledTimes(readsAtDeadline);
  });

  it('cancels pending refresh on account change', async () => {
    const { rerender } = renderBilling();
    await screen.findByText('1111');
    await confirmCard();

    mockAuthUserId = 'user-2';
    mockGetPaymentMethods.mockResolvedValue({ ...billing, student_id: 'student-2', payment_methods: [] });
    rerender(<PaymentMethodCard />);

    expect(screen.queryByText('1111')).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    const readsAfterSwitch = mockGetPaymentMethods.mock.calls.length;
    await act(async () => jest.advanceTimersByTimeAsync(15_000));
    expect(mockGetPaymentMethods).toHaveBeenCalledTimes(readsAfterSwitch);
    expect(mockToast).not.toHaveBeenCalled();
  });

});
