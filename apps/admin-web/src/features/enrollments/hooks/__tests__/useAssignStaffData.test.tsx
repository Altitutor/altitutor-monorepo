import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { getSupabaseClient } from '@/shared/lib/supabase/client';
import { useAssignStaffData } from '../useAssignStaffData';

jest.mock('@/shared/lib/supabase/client', () => ({ getSupabaseClient: jest.fn() }));

it('preserves Class names from the native picker for the confirmation and retry summary', async () => {
  const classData = {
    id: 'fictional-class',
    short_name: 'Fictional B',
    long_name: 'Fictional Batch Beta',
    day_of_week: 1,
    start_time: '10:00',
    end_time: '11:00',
    status: 'ACTIVE',
  };
  const rpc = jest.fn().mockResolvedValue({
    data: { classes: [classData], classSubjects: {}, classStudents: {}, classStaff: {}, total: 1 },
    error: null,
  });
  jest.mocked(getSupabaseClient).mockReturnValue({ rpc } as unknown as ReturnType<typeof getSupabaseClient>);
  const query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { result, rerender } = renderHook(({ step }: { step: 1 | 3 }) => useAssignStaffData({
    isOpen: true,
    step,
    context: 'staff',
    searchQuery: '',
    dayFilters: [],
    subjectFilters: [],
  }), {
    initialProps: { step: 1 },
    wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={query}>{children}</QueryClientProvider>,
  });
  await waitFor(() => expect(result.current.classes).toHaveLength(1));
  rerender({ step: 3 });
  expect(result.current.classes[0]).toMatchObject({
    long_name: 'Fictional Batch Beta',
    short_name: 'Fictional B',
  });
});
