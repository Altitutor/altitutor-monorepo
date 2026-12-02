/** @jest-environment node */

import { readWorkbookRequest } from '../request';

jest.mock('server-only', () => ({}));
jest.mock('@/shared/lib/supabase/server-ssr', () => ({ createClient: jest.fn() }));

function command(headers: Record<string, string>) {
  return new Request('http://localhost:3010/api/workbooks', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: '{"title":"Plan"}',
  });
}

describe('workbook command request origin', () => {
  it('accepts a same-origin browser command after the server rewrites the URL host', async () => {
    await expect(readWorkbookRequest(command({
      origin: 'http://127.0.0.1:3010',
      'sec-fetch-site': 'same-origin',
    }), 4096)).resolves.toEqual({ body: { title: 'Plan' } });
  });

  it.each(['cross-site', 'same-site'])('rejects %s browser commands', async (site) => {
    const result = await readWorkbookRequest(command({
      origin: 'http://localhost:3010',
      'sec-fetch-site': site,
    }), 4096);
    expect(result.response?.status).toBe(403);
  });

  it('still verifies the origin when the client omits fetch metadata', async () => {
    const result = await readWorkbookRequest(command({ origin: 'https://other.example' }), 4096);
    expect(result.response?.status).toBe(403);
    await expect(readWorkbookRequest(command({ origin: 'http://localhost:3010' }), 4096))
      .resolves.toEqual({ body: { title: 'Plan' } });
  });
});
