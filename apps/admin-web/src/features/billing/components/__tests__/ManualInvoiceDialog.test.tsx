import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ManualInvoiceDialog } from '../ManualInvoiceDialog';

jest.mock('@/shared/components/AdminPageActions', () => ({
  AdminPageActions: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('@/shared/components/admin-page-action-button', () => ({
  AdminPageActionButton: ({ label, onClick }: { label: string; onClick: () => void }) => <button onClick={onClick}>{label}</button>,
}));
jest.mock('@/shared/components/dialog-shell', () => ({
  AdminDialogShell: ({ children, footer }: { children: ReactNode; footer: ReactNode }) => <>{children}{footer}</>,
}));
jest.mock('@/features/sessions/hooks/useStudentSearchForFilter', () => ({ useStudentSearchForFilter: () => ({}) }));
jest.mock('@/shared/hooks', () => ({ useCurrentStaff: () => ({ data: { id: 'staff-1' } }) }));
jest.mock('../../api/workQueues', () => ({ estimateBillingCharges: jest.fn() }));
jest.mock('../../hooks/useInvoicesQuery', () => ({ invoicesKeys: { all: ['invoices'] } }));

const originalFetch = globalThis.fetch;
const reference = '63e2faff-7b1a-4efd-80be-d7e20fb0657a';

afterEach(() => {
  localStorage.clear();
  globalThis.fetch = originalFetch;
});

it('replays the same request after reopening the invoice dialog', async () => {
  const storageKey = `pending-manual-invoice:staff-1:${reference}`;
  localStorage.setItem(storageKey, '51c3b007-9872-4efd-b75b-eaa542ee0964');
  localStorage.setItem('pending-manual-invoice:staff-1:another', 'student-2');
  const fetchInvoice = jest.fn().mockResolvedValue({
    ok: true, json: async () => ({ invoiceId: 'issued-invoice', status: 'paid' }),
  } as Response);
  globalThis.fetch = fetchInvoice;
  render(<QueryClientProvider client={new QueryClient()}><ManualInvoiceDialog /></QueryClientProvider>);

  fireEvent.click(screen.getByRole('button', { name: 'Create invoice' }));
  fireEvent.click(screen.getByRole('button', { name: 'Retry invoice' }));
  await waitFor(() => expect(fetchInvoice).toHaveBeenCalledWith('/api/billing/manual-invoice', expect.objectContaining({
    method: 'POST', body: JSON.stringify({ resumeId: reference }),
  })));
  expect(await screen.findByRole('link', { name: 'View invoice' })).toHaveAttribute('href', '/invoices/issued-invoice');
  expect(localStorage.getItem(storageKey)).toBeNull();
  expect(localStorage.getItem('pending-manual-invoice:staff-1:another')).toBe('student-2');
});
