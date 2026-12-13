import { useToast } from '@altitutor/ui';
import { studentsApi } from '../api/students';

export function useDiscontinuationToast() {
  const { toast } = useToast();

  return (undoId: string | undefined, refresh: () => Promise<unknown>) => {
    toast({
      title: 'Student discontinued',
      action: undoId ? {
        label: 'Undo',
        onClick: async () => {
          try {
            await studentsApi.undoDiscontinuation(undoId);
            await refresh();
            toast({ title: 'Discontinuation undone' });
          } catch (error) {
            toast({
              title: 'Could not undo discontinuation',
              description: error instanceof Error ? error.message : 'Please try again.',
              variant: 'destructive',
            });
          }
        },
      } : undefined,
    });
  };
}
