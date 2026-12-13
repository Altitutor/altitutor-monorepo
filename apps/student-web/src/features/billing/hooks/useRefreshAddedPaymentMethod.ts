import { useEffect, useRef, useState } from 'react';
import { useToast } from '@altitutor/ui';
import type { usePaymentMethods } from './usePaymentMethods';

const REFRESH_INTERVAL_MS = 2_000;
const REFRESH_TIMEOUT_MS = 10_000;

type RefetchBilling = ReturnType<typeof usePaymentMethods>['refetch'];
type RefreshOutcome = 'saved' | 'delayed' | 'cancelled';

function waitForSavedCard(
  refetch: RefetchBilling,
  studentId: string,
  stripePaymentMethodId: string,
  signal: AbortSignal,
): Promise<RefreshOutcome> {
  return new Promise((resolve) => {
    let finished = false;
    let nextRead: ReturnType<typeof setTimeout> | undefined;

    const finish = (outcome: RefreshOutcome) => {
      finished = true;
      clearTimeout(deadline);
      clearTimeout(nextRead);
      signal.removeEventListener('abort', cancel);
      resolve(outcome);
    };

    const cancel = () => finish('cancelled');
    const deadline = setTimeout(() => finish('delayed'), REFRESH_TIMEOUT_MS);
    signal.addEventListener('abort', cancel, { once: true });

    const read = async () => {
      const { data } = await refetch({ cancelRefetch: false });
      if (finished) return;

      const cardSaved = data?.student_id === studentId && data.payment_methods?.some(
        (method) => method.stripe_payment_method_id === stripePaymentMethodId,
      );

      if (cardSaved) {
        finish('saved');
      } else {
        nextRead = setTimeout(() => void read(), REFRESH_INTERVAL_MS);
      }
    };

    void read();
  });
}

export function useRefreshAddedPaymentMethod(refetch: RefetchBilling, studentId: string) {
  const { toast } = useToast();
  const lifecycle = useRef<AbortController | null>(null);
  const [pendingCount, setPendingCount] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    lifecycle.current = controller;
    return () => controller.abort();
  }, []);

  async function refreshAddedPaymentMethod(stripePaymentMethodId: string) {
    const signal = lifecycle.current?.signal;
    if (!studentId || !signal || signal.aborted) return;

    setPendingCount((count) => count + 1);
    const outcome = await waitForSavedCard(refetch, studentId, stripePaymentMethodId, signal);
    if (signal.aborted) return;

    setPendingCount((count) => count - 1);
    if (outcome === 'saved') {
      toast({ title: 'Success', description: 'Payment method added successfully' });
    } else {
      toast({
        title: 'Card confirmed by Stripe',
        description: 'Your card is still being synced. Refresh this page to check for it.',
      });
    }
  }

  return { refreshAddedPaymentMethod, isWaitingForCard: pendingCount > 0 };
}
