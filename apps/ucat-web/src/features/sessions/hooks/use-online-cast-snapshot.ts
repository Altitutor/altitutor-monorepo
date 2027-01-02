'use client';

import { useEffect, useState } from 'react';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { onlineCastHint, onlineCastSnapshot, type OnlineCastSnapshot } from '@/lib/ucat/live-sessions/online-cast-contract';

const POLL_MS = 5_000;
const ACCESS_TTL_MS = 30_000;
const REQUEST_TIMEOUT_MS = 10_000;
type View = { scope: string | null; access: 'checking' | 'available' | 'unavailable'; snapshot: OnlineCastSnapshot | null };

export function useOnlineCastSnapshot(sessionId: string | null): Omit<View, 'scope'> {
  const [view, setView] = useState<View>({ scope: sessionId, access: 'checking', snapshot: null });
  useEffect(() => {
    setView({ scope: sessionId, access: 'checking', snapshot: null });
    if (!sessionId) return;
    let disposed = false;
    let sequence = 0;
    let pending: AbortController | null = null;
    let queued = false;
    let expiresAt = 0;
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;
    let requestTimer: ReturnType<typeof setTimeout> | undefined;
    let unsubscribe: (() => void) | undefined;

    const clear = () => {
      sequence += 1;
      pending?.abort();
      pending = null;
      queued = false;
      expiresAt = 0;
      clearTimeout(expiryTimer);
      clearTimeout(requestTimer);
      if (!disposed) setView({ scope: sessionId, access: 'unavailable', snapshot: null });
    };
    const refresh = () => {
      if (disposed) return;
      if (expiresAt && Date.now() >= expiresAt) clear();
      if (pending) { queued = true; return; }
      const controller = new AbortController();
      pending = controller;
      const version = ++sequence;
      const startedAt = Date.now();
      requestTimer = setTimeout(() => {
        if (pending !== controller) return;
        sequence += 1;
        pending = null;
        queued = false;
        controller.abort();
        if (!expiresAt && !disposed) setView({ scope: sessionId, access: 'unavailable', snapshot: null });
      }, REQUEST_TIMEOUT_MS);
      void (async () => {
        try {
          const response = await fetch(`/api/ucat/live-sessions/${sessionId}/online-cast`, { cache: 'no-store', signal: controller.signal });
          if (disposed || version !== sequence) return;
          if (response.status === 401 || response.status === 403 || response.status === 409) { clear(); return; }
          if (!response.ok) return;
          const parsed = onlineCastSnapshot.safeParse(await response.json());
          if (disposed || version !== sequence) return;
          if (!parsed.success || Date.now() >= startedAt + ACCESS_TTL_MS) { clear(); return; }
          expiresAt = startedAt + ACCESS_TTL_MS;
          clearTimeout(expiryTimer);
          expiryTimer = setTimeout(clear, Math.max(0, expiresAt - Date.now()));
          setView({ scope: sessionId, access: 'available', snapshot: parsed.data });
        } catch {
          // A failed read cannot extend the last server-authorized window.
          if (!disposed && version === sequence && !expiresAt) setView({ scope: sessionId, access: 'unavailable', snapshot: null });
        } finally {
          if (pending === controller) {
            pending = null;
            clearTimeout(requestTimer);
            if (queued && !disposed) { queued = false; refresh(); }
          }
        }
      })();
    };
    refresh();
    const poll = setInterval(refresh, POLL_MS);
    const recover = () => refresh();
    window.addEventListener('online', recover);
    window.addEventListener('focus', recover);
    window.addEventListener('pageshow', recover);
    document.addEventListener('visibilitychange', recover);
    void (async () => {
      try {
        const client = getSupabaseBrowserClient();
        await client.realtime.setAuth();
        if (disposed) return;
        const channel = client.channel(`ucat-online-cast:${sessionId}`, { config: { private: true } })
          .on('broadcast', { event: 'changed' }, (message: unknown) => {
            if (message && typeof message === 'object' && 'payload' in message && onlineCastHint.safeParse(message.payload).success) refresh();
          })
          .subscribe((status) => { if (status === 'SUBSCRIBED') refresh(); });
        unsubscribe = () => { void client.removeChannel(channel); };
      } catch {
        // Polling remains the authorization and recovery path without Realtime.
      }
    })();
    return () => {
      disposed = true;
      clear();
      clearInterval(poll);
      window.removeEventListener('online', recover);
      window.removeEventListener('focus', recover);
      window.removeEventListener('pageshow', recover);
      document.removeEventListener('visibilitychange', recover);
      unsubscribe?.();
    };
  }, [sessionId]);
  return view.scope === sessionId ? { access: view.access, snapshot: view.snapshot } : { access: 'checking', snapshot: null };
}
