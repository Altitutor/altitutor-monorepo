'use client';

import { BookingTimeSummary } from './BookingTimeSummary';
import { ReactNode } from 'react';
import Image from 'next/image';
import { useTheme } from 'next-themes';
import { Button } from '@altitutor/ui';
import { Badge } from '@altitutor/ui';
import { Loader2 } from 'lucide-react';
import { studentBtnOutline, studentBtnPrimary } from '@/shared/lib/student-visual';
import { cn } from '@/shared/utils';
import { FlowStepIndicator } from '@/shared/components/FlowStepIndicator';

interface BookingFlowProps {
  title: string;
  description?: string;
  steps: Array<{
    id: string;
    title: string;
    component: ReactNode;
  }>;
  currentStep: number;
  onStepChange?: (step: number) => void;
  onNext?: () => void;
  onBack?: () => void;
  onConfirm?: () => void;
  isSubmitting?: boolean;
  canProceed?: boolean;
  selectedSlot?: { startAt: string; endAt: string; availableStaffIds?: string[] } | null;
  showSlotSummary?: boolean;
}

export function BookingFlow({
  title,
  description,
  steps,
  currentStep,
  onStepChange: _onStepChange,
  onNext,
  onBack,
  onConfirm,
  isSubmitting = false,
  canProceed = true,
  selectedSlot,
  showSlotSummary,
}: BookingFlowProps) {
  const { resolvedTheme } = useTheme();
  const currentStepData = steps[currentStep];
  const isLastStep = currentStep === steps.length - 1;
  const isFirstStep = currentStep === 0;

  // Calculate duration in minutes
  const durationMinutes = selectedSlot
    ? Math.round((new Date(selectedSlot.endAt).getTime() - new Date(selectedSlot.startAt).getTime()) / (1000 * 60))
    : 60;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <div className="flex items-center justify-between gap-4">
          <h1 className="text-2xl font-bold">{title}</h1>
          <div className="flex-shrink-0 h-12 flex items-center">
            <Image 
              src={resolvedTheme === 'dark' ? "/images/logo-banner-dark.svg" : "/images/logo-banner-light.svg"}
              alt="Altitutor Student" 
              width={160} 
              height={36}
              priority
              className="object-contain"
              style={{ height: 'auto' }}
            />
          </div>
        </div>
        {description && <p className="text-muted-foreground mt-2">{description}</p>}
      </div>

      <FlowStepIndicator steps={steps} currentStep={currentStep} />

      {/* Pills for date/time and duration - Show only in details step (step 2) */}
      {selectedSlot && (showSlotSummary ?? currentStep === 2) && (
        <div className="flex flex-wrap gap-2">
          <Badge variant="secondary" className="text-sm py-1.5 px-3">
            <BookingTimeSummary startAt={selectedSlot.startAt} endAt={selectedSlot.endAt} />
          </Badge>
          <Badge variant="secondary" className="text-sm py-1.5 px-3">
            {durationMinutes}m
          </Badge>
        </div>
      )}

      {/* Current Step Content */}
      <div className="space-y-6">
        <div key={currentStepData.id} className="student-flow-step">
          {currentStepData.component}
        </div>
        <div className="flex gap-2 pt-4 border-t">
          {!isFirstStep && (
            <Button
              variant="outline"
              className={studentBtnOutline}
              onClick={onBack}
              disabled={isSubmitting}
            >
              Back
            </Button>
          )}
          <div className="flex-1" />
          {!isLastStep ? (
            <Button
              onClick={onNext}
              disabled={isSubmitting}
              className={cn(
                studentBtnPrimary,
                !canProceed && 'opacity-50 cursor-not-allowed'
              )}
            >
              Next
            </Button>
          ) : (
            <Button
              className={studentBtnPrimary}
              onClick={onConfirm}
              disabled={!canProceed || isSubmitting}
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Confirming...
                </>
              ) : (
                'Confirm Booking'
              )}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

