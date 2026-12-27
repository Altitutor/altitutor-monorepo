import type { getClient } from '@sentry/nextjs';
import { sendBrowserDiagnosticEnvelope } from './browser-diagnostic-envelope';

export const resourceFileDiagnosticsEnabled =
  process.env.NEXT_PUBLIC_STUDENT_RESOURCE_FILE_DIAGNOSTICS === 'true';

type Caller = 'detail' | 'list' | 'signed_url_lookup';
export type ResourceFilePresentation =
  | 'checking' | 'access_required' | 'access_retry'
  | 'file_unavailable' | 'file_retry'
  | 'pdf_loading' | 'pdf_error' | 'pdf_retry' | 'pdf_ready' | 'pdf_unobserved'
  | 'image_unobserved' | 'external_unobserved' | 'unsupported';
type Disposition = 'preview_recovered' | 'preview_retained' | 'route_left' | 'window_elapsed' | 'session_changed';
type Presence = 'present' | 'absent' | 'unknown';
type Credential = 'missing' | 'public' | 'authenticated_claim' | 'other_bearer';
type SessionChange = 'boundary' | 'same_account_refresh' | 'same_account_notice';

const windowMs = 30_000;
const exitGraceMs = 5_000;
const maxReads = 12;
const maxPresentations = 8;

let auth: { epoch: number; presence: Presence; refreshedAt?: number } = { epoch: 0, presence: 'unknown' };

export function observeResourceFileAuth(present: boolean | undefined, change: SessionChange) {
  auth = {
    epoch: change === 'boundary' ? auth.epoch + 1 : auth.epoch,
    presence: present === undefined ? 'unknown' : present ? 'present' : 'absent',
    refreshedAt: change === 'same_account_refresh' ? performance.now() :
      change === 'same_account_notice' ? auth.refreshedAt : undefined,
  };
}

type ReadResult = 'ok' | 'denied' | 'other_failure';
type Read = {
  caller: Caller;
  startedAt: number;
  startedOrder: number;
  sessionAtStart: Presence;
  completion?: { at: number; result: ReadResult };
};
type ReadEvidence = Pick<Read, 'caller' | 'sessionAtStart'> & {
  startedMs: number;
  finishedMs?: number;
  result?: ReadResult;
};
type Observation = { state: ResourceFilePresentation; at: number; epoch: number };
type Dispatch = {
  credential: Credential;
  dispatchDelayMs: number;
  browserSession: Presence;
  refreshOrder: 'before_read' | 'before_dispatch' | 'after_dispatch' | 'unobserved';
  epoch: number;
  gatewayRequestId?: string;
};
type DeniedRead = ReadEvidence & Omit<Dispatch, 'epoch'>;
type Evidence = {
  denied: DeniedRead;
  reads: ReadEvidence[];
  presentationAtDenial: ResourceFilePresentation | 'unobserved';
  lastPresentation: ResourceFilePresentation | 'unobserved';
  presentation: { state: ResourceFilePresentation; ms: number }[];
  disposition: Disposition;
};

let sink: ((evidence: Evidence) => void) | undefined;
let lastCaptureAt = -windowMs;

export function setResourceFileDiagnosticSink(capture: typeof sink) {
  sink = capture;
  lastCaptureAt = -windowMs;
}

export function sendResourceFileDiagnostic(client: NonNullable<ReturnType<typeof getClient>>, evidence: Evidence) {
  sendBrowserDiagnosticEnvelope(client, {
    message: 'Student resource file read diagnostic',
    fingerprint: ['student-resource-file-read-diagnostic'],
    tags: { 'student_resource_file.diagnostic': 'true' },
    contexts: { student_resource_file: { ...evidence, status: 401, sql_code: '42501' } },
  });
}

function credentialClass(header: string | null, publicKey: string): Credential {
  const bearer = header?.match(/^Bearer (.+)$/i)?.[1];
  if (!bearer) return 'missing';
  if (bearer === publicKey) return 'public';
  try {
    const claims = JSON.parse(atob(bearer.split('.')[1].replaceAll('-', '+').replaceAll('_', '/')));
    if (claims.role === 'authenticated') return 'authenticated_claim';
  } catch { /* Unparseable or non-JWT credentials are still classified as a bearer. */ }
  return 'other_bearer';
}

// The signal marks this request in memory and is never aborted or sent over HTTP.
type ObservedRead = { startedAt: number; acceptsDispatch: () => boolean; dispatch?: Dispatch };
const observedReads = new WeakMap<AbortSignal, ObservedRead>();
const gatewayIdPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

export function observeResourceFileFetch(publicKey: string, fetcher: typeof fetch = (...args) => fetch(...args)): typeof fetch {
  return async (input, init) => {
    const attempt = init?.signal && observedReads.get(init.signal);
    if (!attempt?.acceptsDispatch()) return fetcher(input, init);
    const dispatchedAt = performance.now();
    const { epoch, presence, refreshedAt } = auth;
    const dispatch: Dispatch = {
      credential: credentialClass(new Headers(init?.headers).get('authorization'), publicKey),
      dispatchDelayMs: Math.round(dispatchedAt - attempt.startedAt),
      browserSession: presence,
      refreshOrder: refreshedAt === undefined || dispatchedAt - refreshedAt > windowMs ? 'unobserved' :
        refreshedAt >= attempt.startedAt ? 'before_dispatch' : 'before_read',
      epoch,
    };
    attempt.dispatch = dispatch;
    const response = await fetcher(input, init);
    if (auth.epoch === epoch && auth.refreshedAt !== undefined && auth.refreshedAt > dispatchedAt) {
      dispatch.refreshOrder = 'after_dispatch';
    }
    const gatewayId = response.headers.get('sb-request-id');
    if (gatewayId && gatewayIdPattern.test(gatewayId)) dispatch.gatewayRequestId = gatewayId;
    return response;
  };
}

export function createResourceFileDiagnostic() {
  const reads: Read[] = [];
  const presentation: Observation[] = [];
  let epoch: number | undefined;
  let failure: { at: number; order: number; denied: DeniedRead; prior?: Observation } | undefined;
  let lastPresentation: Observation | undefined;
  let order = 0;
  let recoveryRead: Read | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let attachment: object | undefined;
  let leftAt: number | undefined;
  let complete = false;

  function readEvidence(read: Read, anchor: number): ReadEvidence {
    return {
      caller: read.caller,
      startedMs: Math.round(read.startedAt - anchor),
      sessionAtStart: read.sessionAtStart,
      ...(read.completion && {
        finishedMs: Math.round(read.completion.at - anchor),
        result: read.completion.result,
      }),
    };
  }

  function finish(disposition: Disposition) {
    if (!failure || complete) return;
    const { at, denied, prior } = failure;
    const witness = disposition === 'preview_recovered' ? recoveryRead : undefined;
    recoveryRead = undefined;
    complete = true;
    clearTimeout(timer);
    if (typeof window !== 'undefined') window.removeEventListener('pagehide', leave);
    const now = performance.now();
    if (!sink || now - lastCaptureAt < windowMs) return;
    lastCaptureAt = now;
    const retainedReads = reads.filter(read => read.startedAt >= at - windowMs);
    if (witness && !retainedReads.includes(witness)) {
      // An evicted witness started before all reads still in the buffer.
      if (retainedReads.length === maxReads) retainedReads.shift();
      retainedReads.unshift(witness);
    }
    try {
      sink({
        denied,
        reads: retainedReads.map(read => readEvidence(read, at)),
        presentationAtDenial: prior?.state ?? 'unobserved',
        lastPresentation: lastPresentation?.state ?? 'unobserved',
        presentation: presentation.filter(entry => entry.epoch === epoch && entry.at >= at - windowMs)
          .map(entry => ({ state: entry.state, ms: Math.round(entry.at - at) })),
        disposition,
      });
    } catch { /* Observability must not affect reads or rendering. */ }
  }

  function leave() {
    leftAt ??= performance.now();
    finish(epoch === auth.epoch ? 'route_left' : 'session_changed');
  }

  function settle(now: number) {
    if (!failure || complete) return;
    if (epoch !== auth.epoch) finish('session_changed');
    else if (leftAt !== undefined) finish('route_left');
    else if (now >= failure.at + windowMs) {
      finish(failure.prior?.state === 'pdf_ready' && failure.prior === lastPresentation
        ? 'preview_retained'
        : 'window_elapsed');
    }
  }

  function begin(caller: Caller) {
    const startedAt = performance.now();
    settle(startedAt);
    if (complete || leftAt !== undefined) return;
    epoch ??= auth.epoch;
    if (epoch !== auth.epoch) return;
    if (lastPresentation?.epoch !== epoch) lastPresentation = undefined;
    const read: Read = { caller, startedAt, startedOrder: ++order, sessionAtStart: auth.presence };
    if (reads.length === maxReads) reads.shift();
    reads.push(read);
    const attempt: ObservedRead = {
      startedAt,
      acceptsDispatch: () => !complete && leftAt === undefined && epoch === auth.epoch &&
        performance.now() - startedAt <= windowMs,
    };
    const signal = new AbortController().signal;
    observedReads.set(signal, attempt);
    return {
      signal,
      finish(status: number, code?: string) {
        if (!observedReads.delete(signal)) return;
        const now = performance.now();
        settle(now);
        if (complete || !attempt.dispatch || now - startedAt > windowMs ||
          (leftAt !== undefined && now - leftAt > exitGraceMs)) return;
        const permissionDenied = status === 401 && code === '42501';
        if (!permissionDenied && (leftAt !== undefined || epoch !== auth.epoch)) return;
        const result = permissionDenied ? 'denied' : status >= 200 && status < 300 ? 'ok' : 'other_failure';
        read.completion = { at: now, result };
        if (failure) {
          if (result === 'ok' && caller === failure.denied.caller && read.startedOrder > failure.order) {
            recoveryRead ??= read;
          }
          return;
        }
        if (!permissionDenied) return;
        const { epoch: dispatchEpoch, ...dispatch } = attempt.dispatch;
        if (epoch !== dispatchEpoch) return;
        failure = { at: now, order: ++order, denied: { ...readEvidence(read, now), ...dispatch }, prior: lastPresentation };
        settle(now);
        if (!complete) {
          if (typeof window !== 'undefined') window.addEventListener('pagehide', leave, { once: true });
          timer = setTimeout(() => settle(performance.now()), windowMs);
        }
      },
    };
  }

  function render(state: ResourceFilePresentation) {
    const now = performance.now();
    settle(now);
    if (complete || leftAt !== undefined || (epoch !== undefined && epoch !== auth.epoch)) return;
    if (lastPresentation?.state === state && lastPresentation.epoch === auth.epoch) return;
    lastPresentation = { state, at: now, epoch: auth.epoch };
    if (presentation.length === maxPresentations) presentation.shift();
    presentation.push(lastPresentation);
    if (recoveryRead && state === 'pdf_ready') finish('preview_recovered');
  }

  function attach() {
    const mounted = {};
    attachment = mounted;
    return () => queueMicrotask(() => {
      if (attachment !== mounted) return;
      leave();
      attachment = undefined;
    });
  }

  return { begin, render, attach };
}
