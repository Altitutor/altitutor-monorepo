import { useCallback, useEffect, useState } from 'react';

type Selection = { sessionId: string; isOpen: boolean };

export function useSessionModalSelection() {
  const [selection, setSelection] = useState<Selection | null>(null);

  const open = useCallback((sessionId: string) => {
    setSelection({ sessionId, isOpen: true });
  }, []);

  const close = useCallback(() => {
    setSelection((current) => current?.isOpen ? { ...current, isOpen: false } : current);
  }, []);

  useEffect(() => {
    if (!selection || selection.isOpen) return;
    // Retain the closing session for the sheet's exit animation.
    const timer = setTimeout(() => {
      setSelection((current) => current === selection ? null : current);
    }, 300);
    return () => clearTimeout(timer);
  }, [selection]);

  return {
    sessionId: selection?.sessionId ?? null,
    isOpen: selection?.isOpen ?? false,
    open,
    close,
  };
}
