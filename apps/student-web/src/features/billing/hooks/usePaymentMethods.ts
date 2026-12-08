import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useToast } from '@altitutor/ui';
import { paymentMethodsApi, type BillingData } from '../api/payment-methods';
import { useAuthStore } from '@/shared/lib/supabase/auth';

function paymentMethodsKey(userId: string | undefined) {
  return ['payment-methods', userId] as const;
}

export function usePaymentMethods() {
  const { user, loading: authLoading } = useAuthStore();

  return useQuery({
    queryKey: paymentMethodsKey(user?.id),
    queryFn: ({ signal }) => paymentMethodsApi.getPaymentMethods(signal),
    enabled: !authLoading && !!user,
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
  });
}

export function useCreateSetupIntent() {
  return useMutation({
    mutationFn: (studentId: string) => paymentMethodsApi.createSetupIntent(studentId),
  });
}

export function useSetDefaultPaymentMethod() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuthStore();

  return useMutation({
    mutationFn: (paymentMethodId: string) => paymentMethodsApi.setDefaultPaymentMethod(paymentMethodId),
    onMutate: () => ({ queryKey: paymentMethodsKey(user?.id) }),
    onSuccess: (_, paymentMethodId, { queryKey }) => {
      // Optimistically update the cache
      queryClient.setQueryData(queryKey, (old: BillingData | null | undefined) => {
        if (!old || !old.payment_methods) return old;
        
        return {
          ...old,
          payment_methods: old.payment_methods.map((pm) => ({
            ...pm,
            is_default: pm.id === paymentMethodId,
          })),
          default_payment_method: old.payment_methods.find((pm) => pm.id === paymentMethodId) || null,
        };
      });
      
      // Then refetch to ensure consistency
      void queryClient.invalidateQueries({ queryKey });
      
      toast({
        title: 'Success',
        description: 'Default payment method updated',
      });
    },
    onError: (error: Error) => {
      toast({
        title: 'Error',
        description: error.message || 'Failed to update default payment method',
        variant: 'destructive',
      });
    }
  });
}

export function useDeletePaymentMethod() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuthStore();

  return useMutation({
    mutationFn: (paymentMethodId: string) => paymentMethodsApi.deletePaymentMethod(paymentMethodId),
    onMutate: () => ({ queryKey: paymentMethodsKey(user?.id) }),
    onSuccess: (_, paymentMethodId, { queryKey }) => {
      // Optimistically remove from cache
      queryClient.setQueryData(queryKey, (old: BillingData | null | undefined) => {
        if (!old || !old.payment_methods) return old;
        
        const filteredMethods = old.payment_methods.filter((pm) => pm.id !== paymentMethodId);
        
        return {
          ...old,
          payment_methods: filteredMethods,
          default_payment_method: old.default_payment_method?.id === paymentMethodId 
            ? null 
            : old.default_payment_method,
        };
      });
      
      // Then refetch to ensure consistency
      void queryClient.invalidateQueries({ queryKey });
      
      toast({
        title: 'Success',
        description: 'Payment method removed',
      });
    },
    onError: (error: Error) => {
      toast({
        title: 'Error',
        description: error.message || 'Failed to remove payment method',
        variant: 'destructive',
      });
    }
  });
}
