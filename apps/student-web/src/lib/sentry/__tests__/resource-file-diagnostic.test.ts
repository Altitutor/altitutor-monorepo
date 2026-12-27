/** @jest-environment node */
import { createClient } from '@supabase/supabase-js';
import {
  createResourceFileDiagnostic,
  observeResourceFileAuth,
  observeResourceFileFetch,
  sendResourceFileDiagnostic,
  setResourceFileDiagnosticSink,
} from '../resource-file-diagnostic';

const capture = jest.fn();

beforeEach(() => {
  jest.useFakeTimers();
  capture.mockReset();
  observeResourceFileAuth(false, 'boundary');
  setResourceFileDiagnosticSink(capture);
});

afterEach(() => {
  setResourceFileDiagnosticSink(undefined);
  jest.useRealTimers();
});

it('links the actual public request to its caller, session ordering and recovered presentation', async () => {
  const diagnostic = createResourceFileDiagnostic();
  const fetch = jest.fn<ReturnType<typeof globalThis.fetch>, Parameters<typeof globalThis.fetch>>().mockResolvedValue(new Response(
    JSON.stringify({ code: '42501', message: 'private-response' }),
    { status: 401, headers: { 'sb-request-id': 'facad000-1111-4111-8111-111111111111' } },
  ));
  const client = createClient('http://localhost:54321', 'private-public-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: observeResourceFileFetch('private-public-key', fetch) },
  });
  const detail = diagnostic.begin('detail');
  const listing = diagnostic.begin('list');
  const signed = diagnostic.begin('signed_url_lookup');
  const result = await client.from('vstudent_topics_files').select('*')
    .eq('code', 'private-resource').abortSignal(signed.signal);
  signed.finish(result.status, result.error?.code);
  detail.finish(200);
  listing.finish(200);
  diagnostic.render('file_retry');
  diagnostic.render('pdf_ready');

  expect(result.error).toMatchObject({ message: 'private-response' });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(capture).toHaveBeenCalledTimes(1);
  const evidence = capture.mock.calls[0][0] as Parameters<typeof sendResourceFileDiagnostic>[1];
  expect(evidence).toMatchObject({
    denied: {
      caller: 'signed_url_lookup',
      credential: 'public',
      sessionAtStart: 'absent',
      browserSession: 'absent',
      gatewayRequestId: 'facad000-1111-4111-8111-111111111111',
    },
    reads: [{ caller: 'detail' }, { caller: 'list' }, { caller: 'signed_url_lookup' }],
    presentation: ['file_retry', 'pdf_ready'],
    disposition: 'pdf_ready',
  });
  const sendEnvelope = jest.fn().mockResolvedValue({});
  sendResourceFileDiagnostic({
    sendEnvelope,
    getOptions: () => ({ release: 'owned-release', environment: 'local' }),
  } as unknown as Parameters<typeof sendResourceFileDiagnostic>[0], evidence);
  const envelope = JSON.stringify(sendEnvelope.mock.calls[0][0]);
  expect(envelope).toContain('owned-release');
  expect(envelope).toContain('Student resource file read diagnostic');
  expect(envelope).not.toMatch(/private-|localhost|authorization|cookie|breadcrumbs|userAgent|replay/i);
});

it('preserves fetch inputs and reports an authenticated claim after a refresh during the read', async () => {
  const diagnostic = createResourceFileDiagnostic();
  observeResourceFileAuth(true, 'boundary');
  const read = diagnostic.begin('detail');
  await jest.advanceTimersByTimeAsync(10);
  observeResourceFileAuth(true, 'same_account_refresh');
  const claims = Buffer.from(JSON.stringify({ role: 'authenticated', sub: 'private-subject' })).toString('base64url');
  const headers = { authorization: `Bearer test.${claims}.private-signature` };
  const init = { signal: read.signal, headers };
  const response = new Response(null, { status: 401, headers: { 'sb-request-id': 'private-invalid-id' } });
  const fetch = jest.fn().mockResolvedValue(response);
  const watchedFetch = observeResourceFileFetch('private-public-key', fetch);

  await expect(watchedFetch('/vstudent_topics_files', init)).resolves.toBe(response);
  expect(fetch).toHaveBeenCalledWith('/vstudent_topics_files', init);
  read.finish(401, '42501');
  diagnostic.render('access_retry');
  await jest.advanceTimersByTimeAsync(30_000);
  expect(capture).toHaveBeenCalledTimes(1);
  const evidence = capture.mock.calls[0][0];
  expect(evidence).toMatchObject({
    denied: {
      caller: 'detail',
      credential: 'authenticated_claim',
      sessionAtStart: 'present',
      browserSession: 'present',
      refreshOrder: 'before_dispatch',
      dispatchDelayMs: 10,
    },
    presentation: ['access_retry'],
    disposition: 'window_elapsed',
  });
  expect(JSON.stringify(evidence)).not.toMatch(/private-|Bearer/);
});

it('keeps ordinary errors and failures outside tracked reads silent', async () => {
  const diagnostic = createResourceFileDiagnostic();
  const read = diagnostic.begin('list');
  const response = new Response(null, { status: 401 });
  const fetch = jest.fn().mockResolvedValue(response);
  const watchedFetch = observeResourceFileFetch('public-key', fetch);
  await watchedFetch('/unrelated');
  await watchedFetch('/vstudent_topics_files', { signal: read.signal });
  read.finish(401, 'PGRST301');
  diagnostic.render('access_retry');
  await jest.advanceTimersByTimeAsync(30_001);
  expect(capture).not.toHaveBeenCalled();
});

it('contains a failing sink and emits at most once per observation window', async () => {
  capture.mockImplementation(() => { throw new Error('synthetic sink failure'); });
  const watchedFetch = observeResourceFileFetch('public-key', jest.fn().mockResolvedValue(new Response(null, { status: 401 })));
  for (let index = 0; index < 2; index++) {
    const diagnostic = createResourceFileDiagnostic();
    const read = diagnostic.begin('detail');
    await watchedFetch('/vstudent_topics_files', { signal: read.signal });
    read.finish(401, '42501');
    expect(() => diagnostic.render('pdf_ready')).not.toThrow();
  }
  expect(capture).toHaveBeenCalledTimes(1);
});
