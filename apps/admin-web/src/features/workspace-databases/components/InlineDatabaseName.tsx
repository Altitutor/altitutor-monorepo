'use client';

import { useEffect, useRef } from 'react';
import { Input } from '@altitutor/ui';

export function InlineDatabaseName({ name, label, onSave, onClose }: {
  name: string;
  label: string;
  onSave: (name: string) => void;
  onClose: () => void;
}) {
  const completed = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => input.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);

  function finish(raw: string | null) {
    if (completed.current) return;
    completed.current = true;
    const next = raw?.trim();
    if (next && next !== name) onSave(next);
    onClose();
  }

  return (
    <Input ref={input} type="text" aria-label={label} defaultValue={name} maxLength={160}
      className="h-7 min-w-0" onFocus={(event) => event.currentTarget.select()}
      onBlur={(event) => finish(event.currentTarget.value)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Enter' || event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          finish(event.key === 'Escape' ? null : event.currentTarget.value);
        }
      }} />
  );
}
