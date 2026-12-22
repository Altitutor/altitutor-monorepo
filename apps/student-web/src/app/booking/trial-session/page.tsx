'use client';

import { useState, useEffect, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { BookingTimeSummary } from '@/features/bookings/components/BookingTimeSummary';
import { BookingFlow } from '@/features/bookings/components/BookingFlow';
import { TimeSlotPicker } from '@/features/bookings/components/TimeSlotPicker';
import { TrialContactForm } from '@/features/bookings/components/TrialContactForm';
import { SubsidyPreferenceStep, type SubsidyPreference } from '@/features/bookings/components/SubsidyPreferenceStep';
import {
  SUBSIDY_APPLICATION_FORM_ID,
  SubsidyApplicationStep,
} from '@/features/bookings/components/SubsidyApplicationStep';
import { trialBookingStepIds } from '@/features/bookings/lib/booking-steps';
import type { FormAnswerPayload, FormBlock } from '@altitutor/shared';
import { StudentExistsError } from '@/features/bookings/components/StudentExistsError';
import { useToast } from '@altitutor/ui';
import type { TrialContactFormValues } from '@/features/bookings/components/TrialContactForm';
import type { UseFormReturn } from 'react-hook-form';
import type { Tables } from '@altitutor/shared';
import { formatSubjectDisplay, getSubjectColorStyle } from '@/shared/utils';
import { Badge } from '@altitutor/ui';
import { cn } from '@/shared/utils';
import { VENUE_ADDRESS } from '@/shared/constants';
import { useSessionDurationMinutes, useMinAdvanceBookingDays } from '@/features/bookings/hooks/useBookingSettings';
import { availableSlotsQueryKey } from '@/features/bookings/hooks/useAvailableSlots';
import { captureStudentEvent, captureStudentEventWhenReady, posthogIdentityHeaders } from '@/shared/lib/analytics/posthog';
import {
  IN_PERSON_ANALYTICS_CONTEXT,
  IN_PERSON_BOOKING_EVENTS,
} from '@/shared/lib/analytics/in-person-booking-event';
import { trialBookingSubjectKey } from '@/features/bookings/lib/trial-contact-academic';

export default function BookTrialPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  
  // Get default trial session duration from booking settings
  const { data: defaultDurationMinutes = 45 } = useSessionDurationMinutes('TRIAL_SESSION');
  const { data: minAdvanceDays = 1 } = useMinAdvanceBookingDays();
  
  // Initialize state from query params
  const [contactData, setContactData] = useState<TrialContactFormValues | null>(null);
  const [selectedSlot, setSelectedSlot] = useState<{ startAt: string; endAt: string; availableStaffIds?: string[] } | null>(null);
  
  // Calculate duration from selected slot, default to booking settings value if no slot selected
  const durationMinutes = selectedSlot
    ? Math.round((new Date(selectedSlot.endAt).getTime() - new Date(selectedSlot.startAt).getTime()) / (1000 * 60))
    : defaultDurationMinutes;
  const [currentStep, setCurrentStep] = useState(() => {
    const stepParam = searchParams.get('step');
    return stepParam ? parseInt(stepParam, 10) : 0;
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isReplacingSlot, setIsReplacingSlot] = useState(false);
  const [showStudentExistsError, setShowStudentExistsError] = useState(false);
  const [contactFormRef, setContactFormRef] = useState<UseFormReturn<TrialContactFormValues> | null>(null);
  const [, setIsFormValid] = useState(false);
  const [selectedSubjects, setSelectedSubjects] = useState<Tables<'subjects'>[]>([]);
  const [isLoadingSubjects, setIsLoadingSubjects] = useState(false);
  const [subsidyPreference, setSubsidyPreference] = useState<SubsidyPreference>('NO');
  const [subsidyForm, setSubsidyForm] = useState<{ name: string; blocks: FormBlock[] } | null>(null);
  const [subsidyAnswers, setSubsidyAnswers] = useState<FormAnswerPayload | null>(null);
  const stepIds = trialBookingStepIds({
    wantsSubsidy: subsidyPreference === 'YES',
    hasSubsidyForm: Boolean(subsidyForm),
  });
  const stepId = stepIds[Math.min(currentStep, stepIds.length - 1)] ?? 'confirm';
  const bookingStartedRef = useRef(false);
  const preferredSubjectKeyRef = useRef(trialBookingSubjectKey(searchParams.get('subject')));

  useEffect(() => {
    let cancelled = false;
    fetch('/api/bookings/subsidy')
      .then(async (response) => (response.ok ? response.json() : null))
      .then((data: { form: { name: string; blocks: FormBlock[] } | null } | null) => {
        if (!cancelled) setSubsidyForm(data?.form ?? null);
      })
      .catch(() => {
        if (!cancelled) setSubsidyForm(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    setCurrentStep((step) => Math.min(step, Math.max(stepIds.length - 1, 0)));
  }, [stepIds.length]);

  useEffect(() => {
    if (bookingStartedRef.current) return;
    bookingStartedRef.current = true;
    captureStudentEventWhenReady(IN_PERSON_BOOKING_EVENTS.started, {
      ...IN_PERSON_ANALYTICS_CONTEXT,
    });
  }, []);

  // Fetch subjects for confirmation step if they're missing
  useEffect(() => {
    if (stepId === 'confirm' && contactData?.subject_ids && contactData.subject_ids.length > 0 && selectedSubjects.length === 0) {
      setIsLoadingSubjects(true);
      // Fetch all subjects and filter by IDs
      fetch('/api/subjects/search?limit=200')
        .then(async (response) => {
          if (!response.ok) throw new Error('Failed to fetch subjects');
          const data = await response.json();
          const subjects = (data.subjects || []).filter((s: Tables<'subjects'>) => 
            contactData.subject_ids?.includes(s.id)
          );
          setSelectedSubjects(subjects);
        })
        .catch((error) => {
          console.error('Error fetching subjects:', error);
        })
        .finally(() => {
          setIsLoadingSubjects(false);
        });
    }
  }, [stepId, contactData?.subject_ids, selectedSubjects.length]);

  // Initialize selectedSlot from query params on mount
  useEffect(() => {
    const timeParam = searchParams.get('time');
    if (timeParam) {
      const [startAt, endAt] = timeParam.split('/');
      if (startAt && endAt && !selectedSlot) {
        setSelectedSlot({ startAt, endAt, availableStaffIds: [] });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // Only run on mount

  // Sync query params with state; only replace when desired params differ from URL to avoid loops
  const lastSyncedParamsRef = useRef<string | null>(null);
  useEffect(() => {
    const params = new URLSearchParams();
    params.set('step', currentStep.toString());
    if (preferredSubjectKeyRef.current) {
      params.set('subject', preferredSubjectKeyRef.current);
    }

    if (selectedSlot) {
      const startDate = new Date(selectedSlot.startAt);
      params.set('date', startDate.toISOString().split('T')[0]);
      params.set('time', `${selectedSlot.startAt}/${selectedSlot.endAt}`);
    }

    const desiredSearch = params.toString();
    const currentSearch = typeof window !== 'undefined' ? window.location.search.slice(1) : '';

    if (desiredSearch === lastSyncedParamsRef.current) return;
    if (desiredSearch === currentSearch) {
      lastSyncedParamsRef.current = desiredSearch;
      return;
    }

    lastSyncedParamsRef.current = desiredSearch;
    router.replace(`/booking/trial-session?${desiredSearch}`, { scroll: false });
  }, [currentStep, selectedSlot, router]);

  const handleSlotSelect = (startAt: string, endAt: string, availableStaffIds: string[]) => {
    setSelectedSlot({ startAt, endAt, availableStaffIds });
    // Don't auto-proceed - user clicks Next button
  };

  const handleContactSubmit = (data: TrialContactFormValues) => {
    if (data.student_email.toLowerCase() !== contactData?.student_email.toLowerCase()) {
      setShowStudentExistsError(false);
    }
    setContactData(data);
    setCurrentStep(3); // Move to subsidy step (step 0 = instructions, step 1 = time, step 2 = contact, step 3 = subsidy, step 4 = confirm)
  };

  const handleConfirmBooking = async () => {
    if (!selectedSlot || !contactData) {
      toast({
        title: 'Missing Information',
        description: 'Please complete all steps',
        variant: 'destructive',
      });
      return;
    }

    setIsSubmitting(true);
    try {
      const selectedSessionType = subsidyPreference === 'YES' ? 'SUBSIDY_INTERVIEW' : 'TRIAL_SESSION';
      const response = await fetch('/api/bookings/trial/public', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...posthogIdentityHeaders() },
        body: JSON.stringify({
          ...contactData,
          start_at: selectedSlot.startAt,
          end_at: selectedSlot.endAt,
          session_type: selectedSessionType,
          form_answers: selectedSessionType === 'SUBSIDY_INTERVIEW' ? subsidyAnswers : undefined,
        }),
      });

      if (!response.ok) {
        const error = await response.json();

        if (error.code === 'SLOT_UNAVAILABLE') {
          captureStudentEvent(IN_PERSON_BOOKING_EVENTS.failed, {
            ...IN_PERSON_ANALYTICS_CONTEXT,
            result_code: 'SLOT_UNAVAILABLE',
            session_type: selectedSessionType,
          });
          // Discard the old picker results before remounting it, so the lost
          // slot cannot be selected again while fresh availability loads.
          queryClient.removeQueries({ queryKey: availableSlotsQueryKey('TRIAL_SESSION') });
          setSelectedSlot(null);
          setIsReplacingSlot(true);
          setCurrentStep(stepIds.indexOf('time'));
          return;
        }
        
        // Handle student exists error (email conflict)
        if (error.error === 'STUDENT_EXISTS') {
          captureStudentEvent(IN_PERSON_BOOKING_EVENTS.failed, {
            ...IN_PERSON_ANALYTICS_CONTEXT,
            result_code: 'STUDENT_EXISTS',
            session_type: selectedSessionType,
          });
          setShowStudentExistsError(true);
          return;
        }
        
        // Handle phone conflict error
        if (error.error === 'PHONE_CONFLICT') {
          captureStudentEvent(IN_PERSON_BOOKING_EVENTS.failed, {
            ...IN_PERSON_ANALYTICS_CONTEXT,
            result_code: 'PHONE_CONFLICT',
            session_type: selectedSessionType,
          });
          toast({
            title: 'Phone Number Already in Use',
            description: error.message || 'This phone number is already associated with another account. Please use a different phone number.',
            variant: 'destructive',
          });
          return;
        }
        
        // Handle other 409 conflicts
        if (response.status === 409) {
          captureStudentEvent(IN_PERSON_BOOKING_EVENTS.failed, {
            ...IN_PERSON_ANALYTICS_CONTEXT,
            result_code: 'CONFLICT',
            session_type: selectedSessionType,
          });
          toast({
            title: 'Conflict',
            description: error.message || 'This information is already associated with another account.',
            variant: 'destructive',
          });
          return;
        }
        
        throw new Error(error.error || error.message || 'Failed to create booking');
      }

      const { session_id, booking_token } = await response.json() as {
        session_id: string;
        booking_token: string | null;
      };

      toast({
        title: 'Booking Confirmed',
        description: 'Your trial session has been booked successfully',
      });

      // Store booking data in sessionStorage for the success page
      const bookingData = {
        session_id,
        booking_token,
        session_type: selectedSessionType,
        start_at: selectedSlot.startAt,
        end_at: selectedSlot.endAt,
        student_first_name: contactData.student_first_name,
        student_last_name: contactData.student_last_name,
        student_email: contactData.student_email,
        student_phone: contactData.student_phone,
        curriculum: contactData.curriculum,
        year_level: contactData.year_level,
        subject_ids: contactData.subject_ids,
        subjects: selectedSubjects.length > 0 ? selectedSubjects : undefined,
      };
      
      sessionStorage.setItem('trial_booking_data', JSON.stringify(bookingData));

      // Redirect to success page
      router.push(booking_token ? `/b/${booking_token}` : `/booking-success?sessionId=${session_id}`);
    } catch (error: unknown) {
      captureStudentEvent(IN_PERSON_BOOKING_EVENTS.failed, {
        ...IN_PERSON_ANALYTICS_CONTEXT,
        result_code: 'BOOKING_FAILED',
      });
      const errorMessage = error instanceof Error ? error.message : 'Failed to create booking. Please try again.';
      toast({
        title: 'Booking Failed',
        description: errorMessage,
        variant: 'destructive',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  // Format address to match user's style (comma instead of slash, remove ", Australia")
  const formattedAddress = VENUE_ADDRESS.replace(' / ', ', ').replace(', Australia', '');

  const steps = [
    {
      id: 'instructions',
      title: 'Instructions',
      component: (
        <div className="space-y-6">
          <div className="prose prose-sm max-w-none">
            <p className="text-base text-foreground mb-6">
              All new students get a completely free trial one-on-one session with one of our tutors. Use the form below to book your session.
            </p>
            
            <div className="space-y-4">
              <h2 className="text-lg font-semibold text-foreground">How it works</h2>
              <ol className="list-decimal list-inside space-y-2 text-foreground">
                <li>You book a trial session at your desired time using the form on this page.</li>
                <li>You will receive an email with confirmation of your booking time</li>
                <li>You come to your trial session at the allocated time at our office ({formattedAddress})</li>
              </ol>
            </div>

            <div className="space-y-4 mt-6">
              <h2 className="text-lg font-semibold text-foreground">What to bring</h2>
              <p className="text-foreground">
                Please bring your school curriculum and any current schoolwork you are working on. All other materials will be provided.
              </p>
            </div>
          </div>
        </div>
      ),
    },
    {
      id: 'time',
      title: 'Select Time',
      component: (
        <div className="space-y-4">
          {isReplacingSlot && (
            <p role="alert" className="rounded-md border border-border bg-muted p-3 text-sm">
              That time is no longer available. Your details are saved here. Please choose another time.
            </p>
          )}
          <TimeSlotPicker
            sessionType="TRIAL_SESSION"
            durationMinutes={defaultDurationMinutes}
            minAdvanceDays={minAdvanceDays}
            onSlotSelect={handleSlotSelect}
            selectedSlot={selectedSlot}
            allowAnonymous={true}
          />
        </div>
      ),
    },
    {
      id: 'contact',
      title: 'Details',
      component: (
        <TrialContactForm
          onSubmit={handleContactSubmit}
          defaultValues={contactData || undefined}
          onFormReady={setContactFormRef}
          onValidityChange={setIsFormValid}
          onSelectedSubjectsChange={setSelectedSubjects}
          preferredSubjectKey={preferredSubjectKeyRef.current}
        />
      ),
    },
    {
      id: 'subsidy',
      title: 'Subsidy Option',
      component: (
        <SubsidyPreferenceStep value={subsidyPreference} onValueChange={setSubsidyPreference} />
      ),
    },
    ...(stepIds.includes('application')
      ? [{
          id: 'application',
          title: 'Subsidy application',
          component: subsidyForm ? (
            <SubsidyApplicationStep
              name={subsidyForm.name}
              blocks={subsidyForm.blocks}
              initialAnswers={subsidyAnswers}
              onComplete={(answers) => {
                setSubsidyAnswers(answers);
                setCurrentStep((step) => step + 1);
              }}
            />
          ) : null,
        }]
      : []),
    {
      id: 'confirm',
      title: 'Confirm Booking',
      component: (
        <div className="space-y-4">
          {showStudentExistsError ? (
            <StudentExistsError />
          ) : selectedSlot && contactData ? (
            <>
              <div>
                <h3 className="text-lg font-semibold mb-4">Booking Details</h3>
                <div className="grid grid-cols-2 gap-x-4 gap-y-3">
                  <div className="text-sm font-medium text-muted-foreground">Student:</div>
                  <div className="text-sm">
                    {contactData.student_first_name} {contactData.student_last_name}
                  </div>
                  
                  <div className="text-sm font-medium text-muted-foreground">Email:</div>
                  <div className="text-sm">{contactData.student_email}</div>
                  
                  {contactData.student_phone && (
                    <>
                      <div className="text-sm font-medium text-muted-foreground">Phone:</div>
                      <div className="text-sm">{contactData.student_phone}</div>
                    </>
                  )}
                  
                  <div className="text-sm font-medium text-muted-foreground">Curriculum:</div>
                  <div className="text-sm">
                    {contactData.curriculum}
                    {contactData.year_level && ` - Year ${contactData.year_level === 'Reception' ? 'Reception' : contactData.year_level}`}
                  </div>
                  
                  {contactData.subject_ids && contactData.subject_ids.length > 0 && (
                    <>
                      <div className="text-sm font-medium text-muted-foreground">Subjects:</div>
                      <div className="text-sm">
                        {isLoadingSubjects ? (
                          <span className="text-muted-foreground">Loading subjects...</span>
                        ) : selectedSubjects.length > 0 ? (
                          <div className="flex flex-wrap gap-2">
                            {selectedSubjects.map((subject) => {
                              const { style, textColorClass } = getSubjectColorStyle(subject);
                              const defaultClass = !subject.color ? 'bg-gray-100 text-gray-800' : '';
                              return (
                                <Badge
                                  key={subject.id}
                                  className={cn(
                                    defaultClass || `${textColorClass} border-0`,
                                    !defaultClass && 'border-0'
                                  )}
                                  style={style.backgroundColor ? style : undefined}
                                >
                                  {formatSubjectDisplay(subject)}
                                </Badge>
                              );
                            })}
                          </div>
                        ) : (
                          `${contactData.subject_ids.length} subject${contactData.subject_ids.length !== 1 ? 's' : ''} selected`
                        )}
                      </div>
                    </>
                  )}
                  
                  <div className="text-sm font-medium text-muted-foreground">When</div>
                  <div className="text-sm">
                    <BookingTimeSummary startAt={selectedSlot.startAt} endAt={selectedSlot.endAt} showDeviceTime />
                  </div>

                  <div className="text-sm font-medium text-muted-foreground">Duration:</div>
                  <div className="text-sm">
                    {durationMinutes} minutes
                  </div>
                </div>
              </div>
              {/* Back/Next buttons are handled by BookingFlow component */}
            </>
          ) : (
            <div className="text-center py-8 text-muted-foreground">
              <p>Please complete the previous steps</p>
            </div>
          )}
        </div>
      ),
    },
  ];

  const handleStepChange = (step: number) => {
    setCurrentStep(step);
  };

  const handleNext = () => {
    if (currentStep === 0) {
      captureStudentEvent(IN_PERSON_BOOKING_EVENTS.stepCompleted, {
        ...IN_PERSON_ANALYTICS_CONTEXT,
        step: 'instructions',
        step_number: 0,
      });
      setCurrentStep(1);
    } else if (currentStep === 1) {
      if (!selectedSlot) {
        toast({
          title: 'Please select a time',
          description: 'You must select a time slot before continuing',
          variant: 'destructive',
        });
        return;
      }
      captureStudentEvent(IN_PERSON_BOOKING_EVENTS.stepCompleted, {
        ...IN_PERSON_ANALYTICS_CONTEXT,
        step: 'time',
        step_number: 1,
      });
      setCurrentStep(isReplacingSlot ? stepIds.indexOf('confirm') : 2);
      setIsReplacingSlot(false);
    } else if (currentStep === 2) {
      // From contact form to subsidy preference
      // Trigger form submission programmatically - this will show field-level errors
      if (contactFormRef) {
        // Trigger validation on all fields to show errors
        contactFormRef.trigger().then((isValid) => {
          if (isValid) {
            captureStudentEvent(IN_PERSON_BOOKING_EVENTS.stepCompleted, {
              ...IN_PERSON_ANALYTICS_CONTEXT,
              step: 'contact',
              step_number: 2,
            });
            contactFormRef.handleSubmit(handleContactSubmit)();
          } else {
            // Form is invalid - errors will be shown on individual fields via FormMessage
            // Also show a toast with summary
            const errors = contactFormRef.formState.errors;
            const errorMessages: string[] = [];
            
            if (errors.student_first_name) {
              errorMessages.push('Student first name is required');
            }
            if (errors.student_email) {
              errorMessages.push(`Student email: ${errors.student_email.message || 'is invalid'}`);
            }
            if (errors.curriculum) {
              errorMessages.push('Please select a curriculum');
            }
            if (errors.year_level) {
              errorMessages.push('Please select a year level');
            }
            if (errors.subject_ids) {
              errorMessages.push(`Subjects: ${errors.subject_ids.message || 'Please select at least one subject'}`);
            }
            // Check parent fields if not skipping
            const skipParentDetails = contactFormRef.getValues('skip_parent_details');
            if (!skipParentDetails) {
              if (errors.parent_first_name) {
                errorMessages.push('Parent first name is required');
              }
              if (errors.parent_last_name) {
                errorMessages.push('Parent last name is required');
              }
              if (errors.parent_email) {
                errorMessages.push(`Parent email: ${errors.parent_email.message || 'is invalid'}`);
              }
              if (errors.parent_phone) {
                errorMessages.push('Parent phone number is required');
              }
            }
            
            if (errorMessages.length > 0) {
              toast({
                title: 'Please fix the following errors',
                description: errorMessages.join(', '),
                variant: 'destructive',
              });
            }
          }
        });
      } else {
        toast({
          title: 'Form not ready',
          description: 'Please wait for the form to load',
          variant: 'destructive',
        });
      }
    } else if (stepId === 'subsidy') {
      captureStudentEvent(IN_PERSON_BOOKING_EVENTS.stepCompleted, {
        ...IN_PERSON_ANALYTICS_CONTEXT,
        step: 'subsidy',
        step_number: 3,
        session_type: subsidyPreference === 'YES' ? 'SUBSIDY_INTERVIEW' : 'TRIAL_SESSION',
      });
      setCurrentStep((step) => step + 1);
    } else if (stepId === 'application') {
      const form = document.getElementById(SUBSIDY_APPLICATION_FORM_ID);
      if (form instanceof HTMLFormElement) form.requestSubmit();
    }
  };

  const handleBack = () => {
    if (currentStep > 0) {
      setCurrentStep(currentStep - 1);
    }
  };

  return (
    <div className="container max-w-4xl py-8">
      <BookingFlow
        title="Book Trial Session"
        steps={steps}
        currentStep={currentStep}
        onStepChange={handleStepChange}
        onNext={handleNext}
        onBack={handleBack}
        onConfirm={stepId === 'confirm' ? handleConfirmBooking : undefined}
        isSubmitting={isSubmitting}
        canProceed={currentStep === 1 ? !!selectedSlot : true}
        selectedSlot={selectedSlot}
      />
    </div>
  );
}
