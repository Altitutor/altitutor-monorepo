/** @jest-environment node */

import { patchWorkbookRequest, readWorkbookRequest } from '../request';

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

describe('workbook formatting request', () => {
  const patch = {
    requestId: '2f281e0a-6c5f-4c19-b34f-a356a2a37fbc',
    type: 'edit-cells',
    sheetId: '55e49406-870f-40d7-8470-26d17b990d6b',
    expectedGridRevision: 1,
  };
  const cell = { row: 1, column: 1, input: null, expectedVersion: 0 };

  it('accepts a formatted blank cell and preserves compatibility with older edits', () => {
    expect(patchWorkbookRequest.safeParse({ ...patch, changes: [cell] }).success).toBe(true);
    const format = { kind: 'percent', fill: '#FEF08A', bold: true };
    expect(patchWorkbookRequest.parse({ ...patch, changes: [{ ...cell, format }] }))
      .toMatchObject({ changes: [{ format }] });
  });

  it.each([{ fill: 'transparent' }, { bold: false }, { arbitrary: true }])(
    'rejects unsupported style data %o',
    (format) => {
      expect(patchWorkbookRequest.safeParse({ ...patch, changes: [{ ...cell, format }] }).success).toBe(false);
    },
  );
});
