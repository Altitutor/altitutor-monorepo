'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';
import { Button } from '@altitutor/ui';
import { useQuery } from '@tanstack/react-query';
import { BUSINESS_TIMEZONE, schedulingDayBounds } from '@altitutor/shared';
import { classesApi } from '@/features/classes/api/classes';
import { Loader2, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  useAssignStaffData,
  useAssignStaffConflicts,
  useAssignStaffFlow,
} from '../hooks';
import {
  AssignStaffStep1SelectClassOrStaff,
  AssignStaffStep2SelectDate,
  AssignStaffStep3Summary,
} from './steps';
import { adelaideCalendarDate } from '../utils/enrollmentStartDates';
import type { AssignStaffModalProps } from '../types/enrollment';
import { AdminDialogShell } from '@/shared/components/dialog-shell';

export function AssignStaffModal({
  isOpen,
  onClose,
  context,
  staff,
  staffSubjects = [],
  assignedClassIds = [],
  classData,
  classSubject,
  classStaff = [],
  assignedStaffIds = [],
  onAssign,
  currentStaffId,
}: AssignStaffModalProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [selectedClassIds, setSelectedClassIds] = useState<string[]>([]);
  const [selectedStaffIds, setSelectedStaffIds] = useState<string[]>([]);
  const [assignmentDate, setAssignmentDate] = useState('');
  const today = adelaideCalendarDate(new Date());
  const [searchQuery, setSearchQuery] = useState('');
  const [dayFilters, setDayFilters] = useState<number[]>([]);
  const [subjectFilters, setSubjectFilters] = useState<string[]>([]);

  // Fetch data using hooks
  const { classes, staff: staffList, isFetching } = useAssignStaffData({
    isOpen,
    step,
    context,
    searchQuery,
    dayFilters,
    subjectFilters,
    classData,
    staff,
  });

  // Get available days from classes
  const availableDays = useMemo(() => {
    const daysSet = new Set<number>();
    classes.forEach(c => {
      if (c.day_of_week !== undefined && c.day_of_week !== null) {
        daysSet.add(c.day_of_week);
      }
    });
    return Array.from(daysSet).sort();
  }, [classes]);

  // Filter classes/staff based on already assigned
  const filteredClasses = useMemo(() => {
    return classes.filter(c => !assignedClassIds.includes(c.id));
  }, [classes, assignedClassIds]);

  const filteredStaff = useMemo(() => {
    return staffList.filter(s => !assignedStaffIds.includes(s.id));
  }, [staffList, assignedStaffIds]);

  // Get selected items for display
  const selectedClasses = filteredClasses.filter(c => selectedClassIds.includes(c.id));
  const selectedStaff = filteredStaff.filter(s => selectedStaffIds.includes(s.id));

  const assignmentClassIds = context === 'class' && classData ? [classData.id] : selectedClassIds;
  const { data: upcomingSessions, isError: sessionsUnavailable, isPending: sessionsLoading } = useQuery({
    queryKey: ['classes', 'staff-assignment-sessions', assignmentClassIds, today],
    queryFn: () => classesApi.getUpcomingStaffAssignmentSessions(
      assignmentClassIds, schedulingDayBounds(today, BUSINESS_TIMEZONE).start,
    ),
    enabled: isOpen && step >= 2 && assignmentClassIds.length > 0,
  });
  const assignmentDates = useMemo(() => Array.from(new Set(
    (upcomingSessions ?? []).flatMap((session) => session.start_at ? [adelaideCalendarDate(new Date(session.start_at))] : []),
  )).slice(0, 16), [upcomingSessions]);
  const availableDate = assignmentDates.includes(assignmentDate);
  useEffect(() => {
    if (step === 2 && !availableDate) setAssignmentDate(assignmentDates[0] ?? '');
  }, [assignmentDates, availableDate, step]);

  // Check conflicts
  const {
    staffConflicts,
    classConflicts,
    staffUnavailability,
    classUnavailability,
  } = useAssignStaffConflicts({
    context,
    step,
    selectedStaffId: context === 'staff' ? staff?.id || null : null,
    selectedClassIds: context === 'staff' ? selectedClassIds : [],
    selectedStaffIds: context === 'class' ? selectedStaffIds : [],
    staff,
    classData,
    classes: filteredClasses,
    staffList: filteredStaff,
    assignmentDate,
    enabled: isOpen && step === 1,
  });

  // Flow management
  const { isAssigning, handleConfirm } = useAssignStaffFlow({
    isOpen,
    context,
    onAssign,
    currentStaffId,
    staff,
    classData,
    selectedStaffIds,
    selectedClassIds,
    assignmentDate,
    onClose,
  });

  // Reset state when modal opens/closes
  useEffect(() => {
    if (isOpen) {
      setStep(1);
      setSelectedClassIds([]);
      setSelectedStaffIds([]);
      setAssignmentDate('');
      setSearchQuery('');
      setDayFilters([]);
      setSubjectFilters([]);
    }
  }, [isOpen]);

  const toggleDay = useCallback((day: number) => {
    setDayFilters(prev => 
      prev.includes(day)
        ? prev.filter(d => d !== day)
        : [...prev, day]
    );
  }, []);

  const toggleSubject = useCallback((subjectId: string) => {
    setSubjectFilters(prev => 
      prev.includes(subjectId)
        ? prev.filter(id => id !== subjectId)
        : [...prev, subjectId]
    );
  }, []);

  const clearFilters = useCallback(() => {
    setSearchQuery('');
    setDayFilters([]);
    setSubjectFilters([]);
  }, []);

  const toggleClass = useCallback((classId: string) => {
    setSelectedClassIds(prev => 
      prev.includes(classId)
        ? prev.filter(id => id !== classId)
        : [...prev, classId]
    );
  }, []);

  const toggleStaff = useCallback((staffId: string) => {
    setSelectedStaffIds(prev => 
      prev.includes(staffId)
        ? prev.filter(id => id !== staffId)
        : [...prev, staffId]
    );
  }, []);

  const handleNext = () => {
    if (step === 1) {
      if (context === 'staff' && selectedClassIds.length > 0) {
        setStep(2);
      } else if (context === 'class' && selectedStaffIds.length > 0) {
        setStep(2);
      }
    } else if (step === 2) {
      setStep(3);
    }
  };

  const handleBack = () => {
    if (step > 1) {
      setStep((step - 1) as 1 | 2);
    }
  };

  const canProceed =
    step === 1
      ? (context === 'staff' && selectedClassIds.length > 0) || (context === 'class' && selectedStaffIds.length > 0)
      : !sessionsUnavailable && availableDate;

  const stepDescription =
    step === 1 ? 'Choose Class or Staff' : step === 2 ? 'Choose Date' : 'Summary & Confirm';

  return (
    <AdminDialogShell
      open={isOpen}
      onClose={onClose}
      fillHeight
      title="Assign Staff"
      subtitle={`Step ${step} of 3: ${stepDescription}`}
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
        <div className="flex w-full justify-between sm:justify-between">
          <div className="flex gap-2">
            {step > 1 && (
              <Button variant="outline" onClick={handleBack} disabled={isAssigning}>
                <ChevronLeft className="h-4 w-4 mr-2" />
                Back
              </Button>
            )}
          </div>

          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose} disabled={isAssigning}>
              Cancel
            </Button>

            {step < 3 ? (
              <Button onClick={handleNext} disabled={!canProceed}>
                Next
                <ChevronRight className="h-4 w-4 ml-2" />
              </Button>
            ) : (
              <Button onClick={handleConfirm} disabled={isAssigning || !canProceed}>
                {isAssigning ? (
                  <>
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                    Assigning...
                  </>
                ) : (
                  'Confirm Assignment'
                )}
              </Button>
            )}
          </div>
        </div>
      }
    >
      <div className="h-full overflow-y-auto">
        <div className="p-6">
          {step === 1 && (
            <AssignStaffStep1SelectClassOrStaff
              context={context}
              isFetching={isFetching}
              classData={classData}
              classSubject={classSubject}
              classStaff={classStaff}
              staff={staff}
              staffSubjects={staffSubjects}
              filteredClasses={filteredClasses}
              filteredStaff={filteredStaff}
              availableDays={availableDays}
              selectedClassIds={selectedClassIds}
              selectedStaffIds={selectedStaffIds}
              onToggleClass={toggleClass}
              onToggleStaff={toggleStaff}
              searchQuery={searchQuery}
              dayFilters={dayFilters}
              subjectFilters={subjectFilters}
              onSearchChange={setSearchQuery}
              onToggleDay={toggleDay}
              onToggleSubject={toggleSubject}
              onClearFilters={clearFilters}
              staffConflicts={staffConflicts}
              classConflicts={classConflicts}
              staffUnavailability={staffUnavailability}
              classUnavailability={classUnavailability}
            />
          )}

          {step === 2 && (
            <AssignStaffStep2SelectDate
              context={context}
              assignmentDate={assignmentDate}
              onDateChange={setAssignmentDate}
              assignmentDates={assignmentDates}
              upcomingSessions={upcomingSessions ?? []}
              sessionsUnavailable={sessionsUnavailable}
              sessionsLoading={sessionsLoading}
              classData={classData}
              classSubject={classSubject}
              classStaff={classStaff}
              selectedStaff={selectedStaff}
              staff={staff}
              staffSubjects={staffSubjects}
              selectedClasses={selectedClasses}
            />
          )}

          {step === 3 && (
            <AssignStaffStep3Summary
              context={context}
              selectedStaff={selectedStaff}
              selectedClasses={selectedClasses}
              staff={staff}
              staffSubjects={staffSubjects}
              classData={classData}
              classSubject={classSubject}
              classStaff={classStaff}
              assignmentDate={assignmentDate}
              staffConflicts={staffConflicts}
              classConflicts={classConflicts}
              staffUnavailability={staffUnavailability}
              classUnavailability={classUnavailability}
            />
          )}
        </div>
      </div>
    </AdminDialogShell>
  );
}
