'use client';

import { useEffect, useRef, useState } from 'react';
import { Input } from '@altitutor/ui';

export function WorkspaceInlineName({ name, maxLength, onSave, onClose }: {
  name: string;
  maxLength?: number;
  onSave: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const [value, setValue] = useState(name);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const focus = requestAnimationFrame(() => {
      input.current?.focus({ preventScroll: true });
      input.current?.select();
    });
    return () => cancelAnimationFrame(focus);
  }, []);

  return <form className="min-w-0 flex-1 px-2 py-1" onSubmit={async (event) => {
    event.preventDefault();
    const next = value.trim();
    if (saving || !next) return;
    if (next === name) { onClose(); return; }
    setSaving(true);
    setError('');
    try {
      await onSave(next);
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not rename this item.');
      setSaving(false);
    }
  }}>
    <Input ref={input} aria-label={`Rename ${name}`} className="h-8" maxLength={maxLength}
      value={value} onChange={(event) => setValue(event.target.value)} readOnly={saving}
      aria-invalid={!!error} onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          if (!saving) onClose();
        }
      }} />
    {error && <p role="alert" className="mt-1 text-xs text-destructive">{error}</p>}
  </form>;
}
