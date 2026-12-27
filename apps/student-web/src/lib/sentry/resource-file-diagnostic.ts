import type { getClient } from '@sentry/nextjs';
import { sendBrowserDiagnosticEnvelope } from './browser-diagnostic-envelope';

export const resourceFileDiagnosticsEnabled =
  process.env.NEXT_PUBLIC_STUDENT_RESOURCE_FILE_DIAGNOSTICS === 'true';

type Caller = 'detail' | 'list' | 'signed_url_lookup';
type Presentation = 'checking' | 'access_required' | 'access_retry' | 'file_retry' | 'viewer' | 'pdf_ready';
type Disposition = 'pdf_ready' | 'route_left' | 'window_elapsed' | 'session_changed';
type Presence = 'present' | 'absent' | 'unknown';
type Credential = 'missing' | 'public' | 'authenticated_claim' | 'other_bearer';
type SessionChange = 'boundary' | 'same_account_refresh' | 'same_account_notice';

const windowMs = 30_000;
const maxReads = 12;

let auth: { epoch: number; presence: Presence; refreshedAt?: number } = { epoch: 0, presence: 'unknown' };

export function observeResourceFileAuth(present: boolean | undefined, change: SessionChange) {
  auth = {
    epoch: change === 'boundary' ? auth.epoch + 1 : auth.epoch,
    presence: present === undefined ? 'unknown' : present ? 'present' : 'absent',
    refreshedAt: change === 'same_account_refresh' ? performance.now() :
      change === 'same_account_notice' ? auth.refreshedAt : undefined,
  };
}

type ReadStart = {
  caller: Caller;
  ms: number;
  sessionAtStart: Presence;
  result?: 'ok' | 'denied' | 'other_failure';
};
type Dispatch = {
  credential: Credential;
  dispatchDelayMs: number;
  browserSession: Presence;
  refreshOrder: 'before_read' | 'before_dispatch' | 'after_dispatch' | 'unobserved';
  epoch: number;
  gatewayRequestId?: string;
};
type DeniedRead = ReadStart & Omit<Dispatch, 'epoch'>;
type Evidence = {
  denied: DeniedRead;
  reads: ReadStart[];
  presentation: Presentation[];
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
const observedReads = new WeakMap<AbortSignal, { startedAt: number; dispatch?: Dispatch }>();
const gatewayIdPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

export function observeResourceFileFetch(publicKey: string, fetcher: typeof fetch = (...args) => fetch(...args)): typeof fetch {
  return async (input, init) => {
    const attempt = init?.signal && observedReads.get(init.signal);
    if (!attempt) return fetcher(input, init);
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
  const createdAt = performance.now();
  const reads: ReadStart[] = [];
  let readEpoch = auth.epoch;
  let denied: DeniedRead | undefined;
  let failureEpoch: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let attachment: object | undefined;
  let presentation: Presentation[] = [];
  let complete = false;

  function leave() {
    finish(failureEpoch === auth.epoch ? 'route_left' : 'session_changed');
  }

  function finish(disposition: Disposition) {
    if (!denied || complete) return;
    complete = true;
    clearTimeout(timer);
    if (typeof window !== 'undefined') window.removeEventListener('pagehide', leave);
    const now = performance.now();
    if (!sink || now - lastCaptureAt < windowMs) return;
    lastCaptureAt = now;
    try {
      sink({ denied, reads: [...reads], presentation, disposition });
    } catch { /* Observability must not affect reads or rendering. */ }
  }

  function begin(caller: Caller) {
    const startedAt = performance.now();
    const read: ReadStart = { caller, ms: Math.round(startedAt - createdAt), sessionAtStart: auth.presence };
    if (denied && failureEpoch !== auth.epoch) finish('session_changed');
    if (!denied && readEpoch !== auth.epoch) {
      reads.length = 0;
      presentation = [];
      readEpoch = auth.epoch;
    }
    if (!complete) {
      if (reads.length === maxReads) reads.shift();
      reads.push(read);
    }
    const attempt: { startedAt: number; dispatch?: Dispatch } = { startedAt };
    const signal = new AbortController().signal;
    observedReads.set(signal, attempt);
    return {
      signal,
      finish(status: number, code?: string) {
        observedReads.delete(signal);
        if (complete || (denied && failureEpoch !== auth.epoch)) return;
        const permissionDenied = status === 401 && code === '42501';
        read.result = permissionDenied ? 'denied' : status >= 200 && status < 300 ? 'ok' : 'other_failure';
        if (denied || !permissionDenied || !attempt.dispatch) return;
        const { epoch, ...dispatch } = attempt.dispatch;
        denied = { ...read, ...dispatch };
        failureEpoch = epoch;
        if (epoch !== auth.epoch) finish('session_changed');
        else if (presentation.at(-1) === 'pdf_ready') finish('pdf_ready');
        else {
          if (typeof window !== 'undefined') window.addEventListener('pagehide', leave, { once: true });
          timer = setTimeout(() => finish(failureEpoch === auth.epoch ? 'window_elapsed' : 'session_changed'), windowMs);
        }
      },
    };
  }

  function render(state: Presentation) {
    if (complete) return;
    if (denied && failureEpoch !== auth.epoch) {
      finish('session_changed');
      return;
    }
    if (presentation.at(-1) !== state) presentation = [...presentation.slice(-7), state];
    if (state === 'pdf_ready') finish('pdf_ready');
  }

  function attach() {
    const mounted = {};
    attachment = mounted;
    return () => queueMicrotask(() => {
      if (attachment !== mounted) return;
      leave();
      complete = true;
      attachment = undefined;
    });
  }

  return { begin, render, attach };
}
