import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createClient } from '@supabase/supabase-js';
import { useBreadcrumbs } from '../useBreadcrumbs';
import { notesKeys } from '@/features/notes/api/queryKeys';
import { usePathname } from 'next/navigation';

jest.mock('next/navigation', () => ({
  usePathname: jest.fn(),
  useSearchParams: () => new URLSearchParams(),
}));
jest.mock('@/shared/lib/supabase/client', () => ({ getSupabaseClient: () => client }));
jest.mock('@/shared/hooks/useSupabaseRealtimeInvalidation', () => ({
  useSupabaseRealtimeInvalidation: () => undefined,
}));

const validId = '11111111-1111-4111-8111-111111111111';
const missingId = '22222222-2222-4222-8222-222222222222';
const invisibleId = '33333333-3333-4333-8333-333333333333';
const failureId = '44444444-4444-4444-8444-444444444444';
const transportId = '55555555-5555-4555-8555-555555555555';

const client = createClient('http://localhost:9999', 'synthetic-key', {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { fetch: async (input, init) => {
    const url = new URL(String(input));
    const id = url.searchParams.get('id')?.replace('eq.', '');
    if (id === transportId) throw new TypeError('Fixture network failure');
    const single = new Headers(init?.headers).get('accept') === 'application/vnd.pgrst.object+json';
    const rows = id === validId ? [{ id, title: 'Fixture document' }] : [];
    const status = id === failureId ? 500 : single && !rows.length ? 406 : 200;
    const body = id === failureId
      ? { code: 'XX000', message: 'Fixture query failure' }
      : status === 406
        ? { code: 'PGRST116', message: 'Cannot coerce the result to a single JSON object', details: 'The result contains 0 rows' }
        : single ? rows[0] : rows;
    return { ok: status === 200, status, statusText: '', headers: new Headers(),
      text: async () => JSON.stringify(body) } as Response;
  } },
});

function openDocument(id: string) {
  jest.mocked(usePathname).mockReturnValue(`/documents/${id}`);
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={cache}>{children}</QueryClientProvider>
  );
  const view = renderHook(() => useBreadcrumbs(), { wrapper });
  return { ...view, state: () => cache.getQueryState(notesKeys.detail(id)) };
}

it('loads the document title on the detail route', async () => {
  const { result } = openDocument(validId);
  await waitFor(() => expect(result.current).toContainEqual({ label: 'Fixture document', href: undefined }));
});

it.each([['missing', missingId], ['invisible', invisibleId]])(
  'treats %s documents as absent on the detail route', async (_case, id) => {
    const { state } = openDocument(id);
    await waitFor(() => expect(state()?.fetchStatus).toBe('idle'));
    expect(state()?.error).toBeNull();
    expect(state()?.status).toBe('success');
    expect(state()?.data).toBeNull();
  },
);

it('keeps query failures distinct from absence on the detail route', async () => {
  const { state } = openDocument(failureId);
  await waitFor(() => expect(state()?.status).toBe('error'));
  expect(state()?.error).toMatchObject({ code: 'XX000' });
});

it('keeps transport failures distinct from absence on the detail route', async () => {
  const { state } = openDocument(transportId);
  await waitFor(() => expect(state()?.status).toBe('error'), { timeout: 15000 });
  expect(state()?.error).toMatchObject({ message: expect.stringContaining('Fixture network failure') });
}, 20000);
