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

function track(diagnostic: ReturnType<typeof createResourceFileDiagnostic>, caller: 'detail' | 'list' | 'signed_url_lookup') {
  const read = diagnostic.begin(caller);
  if (!read) throw new Error('Expected an active diagnostic read');
  return read;
}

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
  track(diagnostic, 'detail');
  track(diagnostic, 'list');
  const signed = track(diagnostic, 'signed_url_lookup');
  const result = await client.from('vstudent_topics_files').select('*')
    .eq('code', 'private-resource').abortSignal(signed.signal);
  signed.finish(result.status, result.error?.code);
  diagnostic.render('file_retry');
  const retry = track(diagnostic, 'signed_url_lookup');
  const retryFetch = observeResourceFileFetch('private-public-key', jest.fn().mockResolvedValue(new Response(null, { status: 200 })));
  await retryFetch('/vstudent_topics_files', { signal: retry.signal });
  retry.finish(200);
  diagnostic.render('pdf_loading');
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
    reads: [{ caller: 'detail' }, { caller: 'list' }, { caller: 'signed_url_lookup' }, { caller: 'signed_url_lookup', result: 'ok' }],
    presentation: [{ state: 'file_retry' }, { state: 'pdf_loading' }, { state: 'pdf_ready' }],
    disposition: 'preview_recovered',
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
  const read = track(diagnostic, 'detail');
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
    presentation: [{ state: 'access_retry' }],
    disposition: 'window_elapsed',
  });
  expect(JSON.stringify(evidence)).not.toMatch(/private-|Bearer/);
});

it('keeps ordinary errors and failures outside tracked reads silent', async () => {
  const diagnostic = createResourceFileDiagnostic();
  const read = track(diagnostic, 'list');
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
    const read = track(diagnostic, 'detail');
    await watchedFetch('/vstudent_topics_files', { signal: read.signal });
    read.finish(401, '42501');
    const detach = diagnostic.attach();
    expect(() => {
      detach();
      jest.runAllTicks();
    }).not.toThrow();
  }
  expect(capture).toHaveBeenCalledTimes(1);
});

it('keeps a stale preview distinct from recovery after a background denial', async () => {
  const diagnostic = createResourceFileDiagnostic();
  const fetch = observeResourceFileFetch('public-key', jest.fn()
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(new Response(null, { status: 200 })));
  diagnostic.render('pdf_ready');
  track(diagnostic, 'list');
  await jest.advanceTimersByTimeAsync(600_000);
  const read = track(diagnostic, 'signed_url_lookup');
  await fetch('/vstudent_topics_files', { signal: read.signal });
  read.finish(401, '42501');
  await jest.advanceTimersByTimeAsync(10);
  const retry = track(diagnostic, 'signed_url_lookup');
  await fetch('/vstudent_topics_files', { signal: retry.signal });
  retry.finish(200);
  diagnostic.render('pdf_ready');
  expect(capture).not.toHaveBeenCalled();
  await jest.advanceTimersByTimeAsync(29_990);
  expect(capture).toHaveBeenCalledWith(expect.objectContaining({
    presentationAtDenial: 'pdf_ready',
    disposition: 'preview_retained',
    presentation: [],
    reads: [
      expect.objectContaining({ startedMs: 0, finishedMs: 0, result: 'denied' }),
      expect.objectContaining({ startedMs: 10, finishedMs: 10, result: 'ok' }),
    ],
  }));
});

it('requires a later successful read from the denied caller and a newly rendered preview', async () => {
  const diagnostic = createResourceFileDiagnostic();
  const fetch = observeResourceFileFetch('public-key', jest.fn()
    .mockResolvedValueOnce(new Response(null, { status: 200 }))
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValue(new Response(null, { status: 200 })));
  const earlier = track(diagnostic, 'signed_url_lookup');
  await fetch('/vstudent_topics_files', { signal: earlier.signal });
  const denied = track(diagnostic, 'signed_url_lookup');
  await fetch('/vstudent_topics_files', { signal: denied.signal });
  denied.finish(401, '42501');
  earlier.finish(200);

  const other = track(diagnostic, 'list');
  await fetch('/vstudent_topics_files', { signal: other.signal });
  other.finish(200);
  diagnostic.render('pdf_retry');
  diagnostic.render('pdf_ready');
  expect(capture).not.toHaveBeenCalled();

  const retry = track(diagnostic, 'signed_url_lookup');
  await fetch('/vstudent_topics_files', { signal: retry.signal });
  retry.finish(200);
  diagnostic.render('pdf_ready');
  expect(capture).not.toHaveBeenCalled();
  diagnostic.render('pdf_loading');
  diagnostic.render('pdf_ready');
  expect(capture).toHaveBeenCalledWith(expect.objectContaining({ disposition: 'preview_recovered' }));
});

it('keeps the read that proves recovery when the bounded history rolls over', async () => {
  const diagnostic = createResourceFileDiagnostic();
  const fetch = observeResourceFileFetch('public-key', jest.fn()
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValue(new Response(null, { status: 200 })));
  const denied = track(diagnostic, 'detail');
  await fetch('/vstudent_topics_files', { signal: denied.signal });
  denied.finish(401, '42501');
  diagnostic.render('pdf_retry');

  await jest.advanceTimersByTimeAsync(20);
  const retry = track(diagnostic, 'detail');
  await fetch('/vstudent_topics_files', { signal: retry.signal });
  await jest.advanceTimersByTimeAsync(5);
  retry.finish(200);
  for (let index = 0; index < 12; index += 1) {
    await jest.advanceTimersByTimeAsync(10);
    const list = track(diagnostic, 'list');
    await fetch('/vstudent_topics_files', { signal: list.signal });
    list.finish(200);
  }

  expect(capture).not.toHaveBeenCalled();
  diagnostic.render('pdf_loading');
  await jest.advanceTimersByTimeAsync(10);
  diagnostic.render('pdf_ready');

  expect(capture).toHaveBeenCalledTimes(1);
  const evidence = capture.mock.calls[0][0] as Parameters<typeof sendResourceFileDiagnostic>[1];
  expect(evidence.disposition).toBe('preview_recovered');
  expect(evidence.denied).toMatchObject({ caller: 'detail', finishedMs: 0, result: 'denied' });
  expect(evidence.reads).toHaveLength(12);
  expect(evidence.reads[0]).toMatchObject({ caller: 'detail', startedMs: 20, finishedMs: 25, result: 'ok' });
  expect(evidence.reads.map(read => read.startedMs)).toEqual([20, 45, 55, 65, 75, 85, 95, 105, 115, 125, 135, 145]);
  expect(evidence.presentation.at(-1)).toEqual({ state: 'pdf_ready', ms: 155 });
});

it.each(['route_left', 'session_changed'] as const)('retains an in-flight denial after unmount as %s and isolates later observations', async (disposition) => {
  const diagnostic = createResourceFileDiagnostic();
  const detach = diagnostic.attach();
  let respond!: (response: Response) => void;
  const deferred = new Promise<Response>(resolve => { respond = resolve; });
  const fetch = observeResourceFileFetch('public-key', jest.fn().mockReturnValue(deferred));
  const read = track(diagnostic, 'detail');
  diagnostic.render('pdf_loading');
  const response = fetch('/vstudent_topics_files', { signal: read.signal });
  detach();
  await jest.advanceTimersByTimeAsync(100);
  if (disposition === 'session_changed') observeResourceFileAuth(true, 'boundary');
  const nextRoute = createResourceFileDiagnostic();
  track(nextRoute, 'list');
  nextRoute.render('pdf_ready');
  expect(diagnostic.begin('list')).toBeUndefined();
  diagnostic.render('pdf_retry');
  respond(new Response(null, { status: 401 }));
  await response;
  read.finish(401, '42501');
  expect(capture).toHaveBeenCalledWith(expect.objectContaining({
    disposition,
    presentationAtDenial: 'pdf_loading',
    lastPresentation: 'pdf_loading',
    reads: [expect.objectContaining({ caller: 'detail' })],
    presentation: [{ state: 'pdf_loading', ms: -100 }],
  }));
});

it('expires late responses after the grace period and ignores requests dispatched after exit', async () => {
  const diagnostic = createResourceFileDiagnostic();
  const detach = diagnostic.attach();
  const fetch = observeResourceFileFetch('public-key', jest.fn().mockResolvedValue(new Response(null, { status: 401 })));
  const dispatched = track(diagnostic, 'detail');
  const pending = track(diagnostic, 'list');
  await fetch('/vstudent_topics_files', { signal: dispatched.signal });
  detach();
  await jest.advanceTimersByTimeAsync(100);
  await fetch('/vstudent_topics_files', { signal: pending.signal });
  pending.finish(401, '42501');
  await jest.advanceTimersByTimeAsync(5_000);
  dispatched.finish(401, '42501');
  expect(capture).not.toHaveBeenCalled();
});

it.each(['image_unobserved', 'unsupported'] as const)('retains an explicit %s rendered outcome', async (state) => {
  const diagnostic = createResourceFileDiagnostic();
  const read = track(diagnostic, 'detail');
  const fetch = observeResourceFileFetch('public-key', jest.fn().mockResolvedValue(new Response(null, { status: 401 })));
  await fetch('/vstudent_topics_files', { signal: read.signal });
  read.finish(401, '42501');
  diagnostic.render(state);
  await jest.advanceTimersByTimeAsync(30_000);
  expect(capture).toHaveBeenCalledWith(expect.objectContaining({
    presentationAtDenial: 'unobserved',
    lastPresentation: state,
    disposition: 'window_elapsed',
  }));
});
