'use client';

import { useEffect, useRef, useState } from 'react';
import { editableFormDraft, formDraftPayload, FormRequestError, saveWorkspaceForm } from '../api/workspace-form';
import type { AdminFormRow } from '../types';

type Attempt = { snapshot: AdminFormRow; revision: string };
type Recovery = { draft: AdminFormRow; attempt?: Attempt };
type SaveState = 'saved' | 'pending' | 'failed' | 'conflict';

function readRecovery(key: string): Recovery | null {
  try {
    const value = sessionStorage.getItem(key);
    return value ? JSON.parse(value) as Recovery : null;
  } catch {
    return null;
  }
}

function persistRecovery(key: string, recovery: Recovery | null) {
  try {
    if (recovery) sessionStorage.setItem(key, JSON.stringify(recovery));
    else sessionStorage.removeItem(key);
  } catch {
    // Leave the current editor state available if browser storage is disabled.
  }
}

export function useFormDraft(initial: AdminFormRow, staffId: string, onSaved: () => void) {
  const key = `files-form-draft:${staffId}:${initial.id}`;
  const [recovered] = useState(() => initial.archived_at ? null : readRecovery(key));
  const [draft, setDraft] = useState(recovered?.draft ?? initial);
  const [status, setStatus] = useState<SaveState>(recovered ? 'pending' : 'saved');
  const [error, setError] = useState<string | null>(null);
  const [staffDraft, setStaffDraft] = useState<AdminFormRow | null>(null);
  const latest = useRef(draft);
  const lastServerDraft = useRef(initial);
  const attempt = useRef(recovered?.attempt);
  const busy = useRef(false);
  const mounted = useRef(false);
  const saveCallback = useRef(onSaved);
  useEffect(() => { saveCallback.current = onSaved; }, [onSaved]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (lastServerDraft.current === initial) return;
    lastServerDraft.current = initial;
    // A server refresh updates a clean view. Pending edits keep their base
    // revision and resolve through the normal compare-and-set path.
    if (status !== 'saved') return;
    latest.current = initial;
    setDraft(initial);
  }, [initial, status]);

  function update(patch: Partial<AdminFormRow>) {
    const next = { ...latest.current, ...patch };
    latest.current = next;
    setDraft(next);
    persistRecovery(key, { draft: next, attempt: attempt.current });
    if (status === 'saved' || (status === 'failed' && !attempt.current)) setStatus('pending');
  }

  function adopt(form: AdminFormRow) {
    latest.current = form;
    attempt.current = undefined;
    setDraft(form);
    setStatus('saved');
    setStaffDraft(null);
    setError(null);
    persistRecovery(key, null);
  }

  function resolveConflict(keepMine: boolean) {
    if (!staffDraft) return;
    if (!keepMine || staffDraft.archived_at) {
      adopt(staffDraft);
      saveCallback.current();
      return;
    }
    const next = { ...staffDraft, ...editableFormDraft(latest.current) };
    latest.current = next;
    attempt.current = undefined;
    setDraft(next);
    setStatus('pending');
    setStaffDraft(null);
    setError(null);
    persistRecovery(key, { draft: next });
  }

  useEffect(() => {
    if (status !== 'pending' || busy.current) return;
    const timer = window.setTimeout(async () => {
      const sent = attempt.current ?? { snapshot: latest.current, revision: crypto.randomUUID() };
      attempt.current = sent;
      busy.current = true;
      setError(null);
      persistRecovery(key, { draft: latest.current, attempt: sent });
      try {
        const { form } = await saveWorkspaceForm(sent.snapshot.id,
          formDraftPayload(sent.snapshot, sent.revision));
        if (!mounted.current) return;
        attempt.current = undefined;
        const current = latest.current;
        const unchangedSinceSend = current === sent.snapshot || (
          JSON.stringify(editableFormDraft(current)) === JSON.stringify(editableFormDraft(sent.snapshot))
        );
        const next = unchangedSinceSend ? form : { ...form, ...editableFormDraft(current) };
        latest.current = next;
        setDraft(next);
        setStatus(unchangedSinceSend ? 'saved' : 'pending');
        persistRecovery(key, unchangedSinceSend ? null : { draft: next });
        saveCallback.current();
      } catch (reason) {
        if (!mounted.current) return;
        if (reason instanceof FormRequestError && reason.status === 409 && reason.currentForm) {
          setStaffDraft(reason.currentForm);
          setStatus('conflict');
          saveCallback.current();
        } else {
          if (reason instanceof FormRequestError && reason.status < 500) {
            attempt.current = undefined;
            persistRecovery(key, { draft: latest.current });
          }
          setStatus('failed');
        }
        setError(reason instanceof Error ? reason.message : 'Could not save the draft.');
      } finally {
        busy.current = false;
      }
    }, 400);
    return () => window.clearTimeout(timer);
  }, [draft, key, status]);

  useEffect(() => {
    if (status === 'saved') return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = '';
    }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [status]);

  return {
    draft, status, error, staffDraft, update, adopt, resolveConflict,
    retry: () => setStatus('pending'),
  };
}
