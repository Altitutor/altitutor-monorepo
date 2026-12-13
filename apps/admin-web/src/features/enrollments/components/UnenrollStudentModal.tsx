'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';
import type { JSONContent } from '@tiptap/core';
import { Button } from '@altitutor/ui';
import { Loader2, ChevronLeft, ChevronRight } from 'lucide-react';
import { AdminDialogShell } from '@/shared/components/dialog-shell';
import { useUnenrollFlow } from '../hooks';
import {
  UnenrollStep1DateAndReason,
  UnenrollStep2Summary,
  UnenrollStep3MessageScreen,
} from './steps';
import { isTiptapContentEmpty } from '@/shared/utils/plainTextToTiptapJson';
import type { UnenrollStudentModalProps } from '../types/enrollment';
import { useDialogHotkeys } from '@/shared/hooks';

export function UnenrollStudentModal({
  isOpen,
  reviewDraft,
  onRestoreReview,
  onClose,
  student,
  studentSubjects = [],
  class: classData,
  classSubject,
  classStaff = [],
  onUnenroll,
  currentStaffId,
}: UnenrollStudentModalProps) {
  const [step, setStep] = useState<1 | 2 | 3>(reviewDraft ? 2 : 1);
  const [unenrollmentDate, setUnenrollmentDate] = useState(reviewDraft?.date ?? '');
  const [reason, setReason] = useState<JSONContent | undefined>(reviewDraft?.reason);

  // Flow management
  const { isUnenrolling, handleConfirm, unenrollmentSuccess, onConfirmationSending } = useUnenrollFlow({
    isOpen,
    student,
    classData,
    unenrollmentDate,
    reason,
    onUnenroll,
    reopenReview: onRestoreReview && reason ? () => onRestoreReview({ date: unenrollmentDate, reason }) : undefined,
    currentStaffId,
    onClose,
  });

  // Move to step 3 when unenrollment succeeds
  useEffect(() => {
    if (unenrollmentSuccess && step === 2) {
      setStep(3);
    }
  }, [unenrollmentSuccess, step]);

  // Reset state when modal opens/closes
  useEffect(() => {
    if (isOpen) {
      setStep(reviewDraft ? 2 : 1);
      setUnenrollmentDate(reviewDraft?.date ?? '');
      setReason(reviewDraft?.reason);
    }
  }, [isOpen, reviewDraft]);

  const handleNext = useCallback(() => {
    if (step === 1 && unenrollmentDate && unenrollmentDate.trim() !== '') {
      setStep(2);
    }
  }, [step, unenrollmentDate]);

  const getStepTitle = (step: 1 | 2 | 3): string => {
    switch (step) {
      case 1:
        return 'Select Final Session';
      case 2:
        return 'Reason & Confirm';
      case 3:
        return 'Send Message';
      default:
        return '';
    }
  };

  const handleBack = () => {
    if (step === 2) {
      setStep(1);
    }
  };

  const hasNextStep = useMemo(() => step === 1, [step]);
  const isFinalStep = useMemo(() => step === 2, [step]);

  useDialogHotkeys({
    isOpen,
    onNextStep: handleNext,
    hasNextStep,
    onPrimaryAction: isFinalStep ? handleConfirm : undefined,
    isActionDisabled: isUnenrolling || isTiptapContentEmpty(reason),
  });

  return (
    <AdminDialogShell
      open={isOpen}
      onClose={onClose}
      fillHeight
      title="Unenroll Student from Class"
      subtitle={`Step ${step} of 3: ${getStepTitle(step)}`}
      contentClassName="md:max-w-4xl"
      bodyClassName="min-h-0 flex-1 overflow-hidden flex flex-col p-0"
      headerExtra={
        <div className="px-6 pb-4">
          <div className="flex items-center gap-2">
            {Array.from({ length: 3 }).map((_, index) => (
              <div
                key={index}
                className={`flex-1 h-2 rounded-full transition-colors ${
                  index < step - 1
                    ? 'bg-primary'
                    : index === step - 1
                      ? 'bg-primary/50'
                      : 'bg-muted'
                }`}
              />
            ))}
          </div>
        </div>
      }
      footer={
        step === 3 ? (
          <div className="flex w-full justify-end">
            <Button onClick={onClose}>Done</Button>
          </div>
        ) : (
          <div className="flex w-full justify-between sm:justify-between">
            <div className="flex gap-2">
              {step > 1 && (
                <Button variant="outline" onClick={handleBack} disabled={isUnenrolling}>
                  <ChevronLeft className="h-4 w-4 mr-2" />
                  Back
                </Button>
              )}
            </div>

            <div className="flex gap-2">
              {step < 2 ? (
                <Button
                  onClick={handleNext}
                  disabled={!unenrollmentDate || unenrollmentDate.trim() === ''}
                >
                  Next
                  <ChevronRight className="h-4 w-4 ml-2" />
                </Button>
              ) : (
                <Button
                  onClick={handleConfirm}
                  disabled={isUnenrolling || isTiptapContentEmpty(reason)}
                  variant="destructive"
                >
                  {isUnenrolling ? (
                    <>
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      Unenrolling...
                    </>
                  ) : (
                    'Confirm Unenrollment'
                  )}
                </Button>
              )}
            </div>
          </div>
        )
      }
    >
      {step === 3 ? (
        <UnenrollStep3MessageScreen
          student={student}
          classData={classData}
          classSubject={classSubject}
          unenrollmentDate={unenrollmentDate}
          onConfirmationSending={onConfirmationSending}
        />
      ) : (
        <div className="h-full overflow-y-auto">
          <div className="p-6">
            {step === 1 && (
              <UnenrollStep1DateAndReason
                student={student}
                studentSubjects={studentSubjects}
                classData={classData}
                classSubject={classSubject}
                classStaff={classStaff}
                unenrollmentDate={unenrollmentDate}
                reason={reason}
                onDateChange={setUnenrollmentDate}
                onReasonChange={setReason}
              />
            )}

            {step === 2 && (
              <UnenrollStep2Summary
                student={student}
                studentSubjects={studentSubjects}
                classData={classData}
                classSubject={classSubject}
                classStaff={classStaff}
                unenrollmentDate={unenrollmentDate}
                reason={reason ?? { type: 'doc', content: [{ type: 'paragraph', content: [] }] }}
                onReasonChange={setReason}
              />
            )}
          </div>
        </div>
      )}
    </AdminDialogShell>
  );
}
