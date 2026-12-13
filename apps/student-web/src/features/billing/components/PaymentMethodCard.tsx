'use client';

import { useState } from 'react';
import { Button, SkeletonPaymentMethodCard } from '@altitutor/ui';
import { CreditCard, Plus } from 'lucide-react';
import { usePaymentMethods } from '../hooks/usePaymentMethods';
import { useRefreshAddedPaymentMethod } from '../hooks/useRefreshAddedPaymentMethod';
import { useAuthStore } from '@/shared/lib/supabase/auth';
import { AddPaymentMethodModal } from './AddPaymentMethodModal';
import { PaymentMethodsList } from './PaymentMethodsList';
import { useProfile } from '@/shared/hooks';
import { studentBtnPrimary } from '@/shared/lib/student-visual';

export function PaymentMethodCard() {
  const { user } = useAuthStore();
  return <StudentPaymentMethods key={user?.id} />;
}

function StudentPaymentMethods() {
  const { data: billing, isLoading, refetch } = usePaymentMethods();
  const { data: profile } = useProfile();
  const [isModalOpen, setIsModalOpen] = useState(false);

  // Get student ID from billing view (primary) or profile view (fallback)
  // Both views return the student_id, so we should always have it once data loads
  const studentId = billing?.student_id || profile?.id || '';
  const { refreshAddedPaymentMethod, isWaitingForCard } = useRefreshAddedPaymentMethod(refetch, studentId);

  if (isLoading) {
    return <SkeletonPaymentMethodCard />;
  }

  // Handle payment_methods - should already be transformed to array by API layer
  const paymentMethods = billing?.payment_methods ?? [];
  
  const hasPaymentMethods = paymentMethods.length > 0;

  return (
    <div className="space-y-4">
      {isWaitingForCard && (
        <p role="status" className="text-sm text-muted-foreground">
          Waiting for your new card to appear…
        </p>
      )}
      {hasPaymentMethods ? (
        <PaymentMethodsList 
          paymentMethods={paymentMethods} 
          onAddPaymentMethod={studentId ? () => setIsModalOpen(true) : undefined}
        />
      ) : (
        <div className="text-center py-8 space-y-4">
          <div className="flex justify-center">
            <div className="p-4 bg-muted rounded-full">
              <CreditCard className="h-8 w-8 text-muted-foreground" />
            </div>
          </div>
          <div className="space-y-2">
            <h3 className="font-semibold">No payment method on file</h3>
            <p className="text-sm text-muted-foreground max-w-md mx-auto">
              Add a payment method to enable automatic billing for your sessions
            </p>
          </div>
          <Button 
            className={studentBtnPrimary}
            onClick={() => setIsModalOpen(true)}
            disabled={!studentId}
          >
            <Plus className="h-4 w-4 mr-2" />
            Add Payment Method
          </Button>
        </div>
      )}

      {/* Always render modal, but it will handle missing studentId internally */}
      <AddPaymentMethodModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onAdded={(stripePaymentMethodId) => void refreshAddedPaymentMethod(stripePaymentMethodId)}
        studentId={studentId}
      />
    </div>
  );
}

