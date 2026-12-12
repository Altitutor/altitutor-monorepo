import type { ToastInput } from '@altitutor/ui';
import { getErrorMessage } from '@/shared/utils';

export function classUndoToastAction(
  toast: (input: ToastInput) => void,
  failureTitle: string,
  undo: () => Promise<void>,
): NonNullable<ToastInput['action']> {
  const runUndo = () => {
    void undo().catch((error: unknown) => {
      const sessionIsLocked = error && typeof error === 'object' &&
        'code' in error && error.code === '55P03';
      toast({
        title: failureTitle,
        description: getErrorMessage(error),
        variant: 'destructive',
        action: sessionIsLocked ? { label: 'Retry Undo', onClick: runUndo } : undefined,
      });
    });
  };

  return { label: 'Undo', onClick: runUndo };
}
