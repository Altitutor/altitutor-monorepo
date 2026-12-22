'use client';

import { UseFormReturn } from 'react-hook-form';
import { Badge } from '@altitutor/ui';
import { useState, useEffect, type ReactNode } from 'react';
import type { Tables } from '@altitutor/shared';
import { formatSubjectDisplay, getSubjectColorStyle, cn } from '@/shared/utils';
import { studentCardCn } from '@/shared/lib/student-visual';

import type { RegistrationFormValues } from '../validations';

interface RegistrationStep5ConfirmProps {
  form: UseFormReturn<RegistrationFormValues>;
}

const AVAILABILITY_LABELS: Record<string, string> = {
  monday: 'Monday',
  tuesday: 'Tuesday',
  wednesday: 'Wednesday',
  thursday: 'Thursday',
  friday: 'Friday',
  saturday_am: 'Saturday Morning',
  saturday_pm: 'Saturday Afternoon',
  sunday_am: 'Sunday Morning',
  sunday_pm: 'Sunday Afternoon',
};

function ConfirmationRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-y-1 sm:grid-cols-[minmax(0,9rem)_minmax(0,1fr)] sm:gap-x-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0" dir="auto">{children}</dd>
    </div>
  );
}

export function RegistrationStep5Confirm({
  form,
}: RegistrationStep5ConfirmProps) {
  const formData = form.getValues();
  const parents = formData.parents.filter(({ first_name, last_name, email, phone }) =>
    [first_name, last_name, email, phone].some((value) => value.trim()),
  );
  const selectedAvailability = Object.entries(formData.availability)
    .filter(([_, value]) => value === true)
    .map(([key]) => AVAILABILITY_LABELS[key] || key);
  
  const [selectedSubjects, setSelectedSubjects] = useState<Tables<'subjects'>[]>([]);
  const [isLoadingSubjects, setIsLoadingSubjects] = useState(false);

  // Fetch subjects if we have subject_ids but no subject details
  useEffect(() => {
    if (formData.student.subject_ids && formData.student.subject_ids.length > 0 && selectedSubjects.length === 0) {
      setIsLoadingSubjects(true);
      // Fetch all subjects and filter by IDs
      fetch('/api/subjects/search?limit=200')
        .then(async (response) => {
          if (!response.ok) throw new Error('Failed to fetch subjects');
          const data = await response.json();
          const subjects = (data.subjects || []).filter((s: Tables<'subjects'>) => 
            formData.student.subject_ids?.includes(s.id)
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
  }, [formData.student.subject_ids, selectedSubjects.length]);

  return (
    <div className="space-y-6 [overflow-wrap:anywhere]">
      <div>
        <h3 className="text-lg font-semibold">Confirm Your Details</h3>
        <p className="text-sm text-muted-foreground mt-1">
          Please review your information before completing registration.
        </p>
      </div>

      <div className="space-y-4">
        <section className={studentCardCn('min-w-0 space-y-3 p-4 sm:p-5')} aria-labelledby="registration-student-details">
          <h4 id="registration-student-details" className="font-semibold">Student Details</h4>
          <dl className="space-y-3 text-sm">
            <ConfirmationRow label="Name">
              {`${formData.student.first_name} ${formData.student.last_name}`.trim() || 'Not provided'}
            </ConfirmationRow>
            <ConfirmationRow label="Email">{formData.student.email || 'Not provided'}</ConfirmationRow>
            {formData.login_email && formData.login_email !== formData.student.email && (
              <ConfirmationRow label="Login email">{formData.login_email}</ConfirmationRow>
            )}
            <ConfirmationRow label="Phone">{formData.student.phone || 'Not provided'}</ConfirmationRow>
            {formData.student.school && <ConfirmationRow label="School">{formData.student.school}</ConfirmationRow>}
            {formData.student.curriculum && <ConfirmationRow label="Curriculum">{formData.student.curriculum}</ConfirmationRow>}
            {typeof formData.student.year_level === 'number' && (
              <ConfirmationRow label="Year Level">
                {formData.student.year_level === 0 ? 'Reception' : `Year ${formData.student.year_level}`}
              </ConfirmationRow>
            )}
            {formData.student.subject_ids && formData.student.subject_ids.length > 0 && (
              <ConfirmationRow label="Subjects">
                {isLoadingSubjects ? (
                  <span className="text-muted-foreground">Loading subjects...</span>
                ) : selectedSubjects.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {selectedSubjects.map((subject) => {
                      const { style, textColorClass } = getSubjectColorStyle(subject);
                      return (
                        <Badge
                          key={subject.id}
                          className={cn(
                            'min-w-0 max-w-full whitespace-normal border-0',
                            subject.color ? textColorClass : 'bg-muted text-foreground',
                          )}
                          style={style.backgroundColor ? style : undefined}
                        >
                          {formatSubjectDisplay(subject)}
                        </Badge>
                      );
                    })}
                  </div>
                ) : (
                  <span>
                    {formData.student.subject_ids.length} subject{formData.student.subject_ids.length !== 1 ? 's' : ''} selected
                  </span>
                )}
              </ConfirmationRow>
            )}
          </dl>
        </section>

        <section className={studentCardCn('min-w-0 space-y-3 p-4 sm:p-5')} aria-labelledby="registration-parent-details">
          <h4 id="registration-parent-details" className="font-semibold">Parents ({parents.length})</h4>
          {parents.length === 0 && <p className="text-sm text-muted-foreground">No parent details added.</p>}
          {parents.map((parent, index) => {
            const name = `${parent.first_name} ${parent.last_name}`.trim();
            return (
              <div key={parent.id ?? index} className="min-w-0 text-sm">
                {name && <div className="font-medium" dir="auto">{name}</div>}
                {parent.email && <div className="text-muted-foreground" dir="auto">{parent.email}</div>}
                {parent.phone && <div className="text-muted-foreground" dir="auto">{parent.phone}</div>}
              </div>
            );
          })}
        </section>

        {selectedAvailability.length > 0 && (
          <section className={studentCardCn('min-w-0 space-y-3 p-4 sm:p-5')} aria-labelledby="registration-availability">
            <h4 id="registration-availability" className="font-semibold">Availability</h4>
            <div className="flex flex-wrap gap-2">
              {selectedAvailability.map((day) => (
                <Badge key={day} variant="secondary" className="min-w-0 max-w-full whitespace-normal">
                  {day}
                </Badge>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
