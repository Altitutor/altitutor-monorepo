import { EntityActionChip } from '@/shared/components/EntityActionChip';
import { SubjectChip } from '@/shared/components/SubjectChip';
import { openEntityReference } from '@/shared/utils/entityReference';
import { useState, useMemo, useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Tables, ClassWithExpandedSubject } from "@altitutor/shared";
import { Button } from "@altitutor/ui";
import { Label, Switch } from "@altitutor/ui";
import { useToast } from "@altitutor/ui";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@altitutor/ui";
import { Loader2, Plus, UserCheck, Minus } from "lucide-react";
import { studentsApi } from '@/features/students/api/students';
import { classesApi } from '@/shared/api';
import { ViewClassModal } from '@/features/classes';
import { ClassCard } from '@/shared/components/ClassCard';
import type { EnrollmentReviewDraft, UnenrollmentReviewDraft } from '@/features/enrollments/types/enrollment';
import { EnrollStudentModal, ChangeClassModal, UnenrollStudentModal } from '@/features/enrollments';
import { useCurrentStaff } from '@/shared/hooks';
import { useStudentClasses, type StudentClass } from '@/features/students/hooks/useStudentClasses';
import { useStudentWithSubjects } from '@/features/students/hooks/useStudentsQuery';
import { SubjectSearchPopover } from '@/features/subjects/components/SubjectSearchPopover';
import { getErrorMessage, getSubjectColorStyle } from '@/shared/utils';
import { StudentExitRequestDialog } from '@/features/forms/components/StudentExitRequestDialog';
import {
  invalidateStudentClassSurfaces,
  invalidateStudentDetail,
} from '@/shared/lib/query-invalidation';
import {
  currentEnrolledClassIds,
  groupStudentClassesBySubject,
  isScheduledClassEnrolment,
} from '@/features/students/utils/classEnrollments';

interface ClassesTabProps {
  student: Tables<'students'>;
  onStudentUpdated?: () => void;
}

export function ClassesTab({
  student,
  onStudentUpdated
}: ClassesTabProps) {
  const { toast, dismiss } = useToast();
  const queryClient = useQueryClient();
  const { data: currentStaff } = useCurrentStaff();
  const [isReEnrolling, setIsReEnrolling] = useState(false);
  
  // Use React Query hooks for data fetching
  const { data: classesData = [], isLoading, error } = useStudentClasses(student.id);
  const { data: studentWithSubjects } = useStudentWithSubjects(student.id);
  
  const studentSubjects = useMemo(() => studentWithSubjects?.subjects || [], [studentWithSubjects?.subjects]);
  const classes = useMemo(() => classesData, [classesData]);
  
  const [showPreviousEnrollments, setShowPreviousEnrollments] = useState(false);
  // Modal state for class viewing
  const [selectedClassId, setSelectedClassId] = useState<string | null>(null);
  const [isClassModalOpen, setIsClassModalOpen] = useState(false);
  
  // Modal states for enrollment workflows
  const [isEnrollModalOpen, setIsEnrollModalOpen] = useState(false);
  const [enrolReview, setEnrolReview] = useState<{ draft: EnrollmentReviewDraft; revision: number } | null>(null);
  const [unenrolReview, setUnenrolReview] = useState<{ draft: UnenrollmentReviewDraft; revision: number } | null>(null);
  const [isEnrollModalSubjectId, setIsEnrollModalSubjectId] = useState<string | null>(null);
  const [pendingSameSubjectEnroll, setPendingSameSubjectEnroll] = useState<{
    subjectId: string;
    subjectName: string;
  } | null>(null);
  const [isChangeClassModalOpen, setIsChangeClassModalOpen] = useState(false);
  const [scheduledReplacementClassId, setScheduledReplacementClassId] = useState<string | null>(null);
  const [cancelEnrolmentTarget, setCancelEnrolmentTarget] = useState<StudentClass | null>(null);
  const [isCancellingEnrolment, setIsCancellingEnrolment] = useState(false);
  const [isUnenrollModalOpen, setIsUnenrollModalOpen] = useState(false);
  const [isUnenrollmentLinkOpen, setIsUnenrollmentLinkOpen] = useState(false);
  const [selectedClass, setSelectedClass] = useState<StudentClass | null>(null);
  
  const classesBySubject = useMemo(
    () => groupStudentClassesBySubject(classes, studentSubjects, showPreviousEnrollments),
    [classes, studentSubjects, showPreviousEnrollments]
  );

  // Modal handlers
  const handleClassClick = (classId: string) => {
    setSelectedClassId(classId);
    setIsClassModalOpen(true);
  };

  const openEnrollModal = (subjectId?: string) => {
    setScheduledReplacementClassId(null);
    setIsEnrollModalSubjectId(subjectId || null);
    setIsEnrollModalOpen(true);
  };

  const handleAddClassClick = (subjectId: string, existingClassCount: number, subjectName: string) => {
    if (student.status !== 'ACTIVE') {
      toast({
        title: 'Cannot Enroll',
        description: 'Student must be active to be enrolled in classes',
        variant: 'destructive',
      });
      return;
    }

    if (existingClassCount > 0) {
      setPendingSameSubjectEnroll({ subjectId, subjectName });
      return;
    }

    openEnrollModal(subjectId);
  };

  const handleSameSubjectEnrollProceed = () => {
    if (!pendingSameSubjectEnroll) return;
    openEnrollModal(pendingSameSubjectEnroll.subjectId);
    setPendingSameSubjectEnroll(null);
  };

  const findClass = (classId: string) =>
    classes.find((candidate) => candidate.class.id === classId && !candidate.isPreviousEnrollment)
    ?? classes.find((candidate) => candidate.class.id === classId);

  const openChangeClassModal = (classId: string) => {
    const cls = findClass(classId);
    if (!cls) return;
    setSelectedClass(cls);
    if (isScheduledClassEnrolment(cls.enrollment?.enrolled_at) && cls.subject?.id) {
      setScheduledReplacementClassId(cls.class.id);
      setIsEnrollModalSubjectId(cls.subject.id);
      setIsEnrollModalOpen(true);
      return;
    }
    setIsChangeClassModalOpen(true);
  };

  const confirmCancelEnrolment = async () => {
    if (!cancelEnrolmentTarget || !currentStaff) return;
    setIsCancellingEnrolment(true);
    try {
      const studentId = student.id;
      const undoId = await classesApi.cancelScheduledEnrolment({
        studentId: studentId,
        classId: cancelEnrolmentTarget.class.id,
      });
      await invalidateStudentClassSurfaces(queryClient, studentId);
      onStudentUpdated?.();
      toast({
        title: 'Enrolment cancelled',
        description: 'The student was removed from the class before it started.',
        action: undoId ? {
          label: 'Undo',
          onClick: () => {
            void classesApi.undoClassEnrolmentEnd(undoId).then(async () => {
              await invalidateStudentClassSurfaces(queryClient, studentId);
              onStudentUpdated?.();
              toast({ title: 'Cancellation undone' });
            }).catch((error: unknown) => {
              toast({ title: 'Could not undo cancellation', description: getErrorMessage(error), variant: 'destructive' });
            });
          },
        } : undefined,
      });
      setCancelEnrolmentTarget(null);
    } catch (err) {
      console.error('Failed to cancel enrolment:', err);
      toast({
        title: 'Cancel failed',
        description: getErrorMessage(err),
        variant: 'destructive',
      });
    } finally {
      setIsCancellingEnrolment(false);
    }
  };

  const openUnenrollModal = (classId: string) => {
    const cls = findClass(classId);
    if (cls) {
      setSelectedClass(cls);
      setIsUnenrollModalOpen(true);
    }
  };

  const openUnenrollmentLink = (classId: string) => {
    const cls = findClass(classId);
    if (cls) {
      setSelectedClass(cls);
      setIsUnenrollmentLinkOpen(true);
    }
  };

  // Handle enrollment
  const handleEnroll = async (params: {
    studentId: string;
    classId: string;
    enrolledAt: Date;
    staffId: string;
  }, reopenReview?: () => void) => {
    const replacingClassId = scheduledReplacementClassId;
    let enrolment: Tables<'classes_students'> | undefined;
    try {
      if (replacingClassId) {
        await classesApi.replaceScheduledEnrolment({
          studentId: params.studentId,
          oldClassId: replacingClassId,
          newClassId: params.classId,
          enrolledAt: params.enrolledAt,
          staffId: params.staffId,
        });
        setScheduledReplacementClassId(null);
      } else {
        enrolment = await classesApi.enrollStudent(params.classId, params.studentId, params.enrolledAt, params.staffId);
      }
      const undoId = enrolment && await classesApi.canUndoNewClassEnrolment(enrolment.id) ? enrolment.id : undefined;
      await invalidateStudentClassSurfaces(queryClient, student.id);
      onStudentUpdated?.();
      const toastId = undoId ? `undo-class-change-${undoId}` : undefined;
      toast({
        id: toastId,
        title: 'Success',
        description: replacingClassId
          ? 'Student moved to the new class.'
          : 'Student enrolled successfully.',
        action: undoId ? {
          label: 'Undo',
          onClick: () => {
            void classesApi.undoNewScheduledEnrolment(undoId).then(async () => {
              await invalidateStudentClassSurfaces(queryClient, params.studentId);
              onStudentUpdated?.();
              toast({ title: 'Enrolment undone' });
              reopenReview?.();
            }).catch((error: unknown) => {
              toast({ title: 'Could not undo enrolment', description: getErrorMessage(error), variant: 'destructive' });
            });
          },
        } : undefined,
      });
      return toastId ? () => dismiss(toastId) : undefined;
    } catch (err) {
      console.error('Failed to enroll student:', err);
      toast({
        title: replacingClassId ? 'Change failed' : 'Enrollment failed',
        description: getErrorMessage(err),
        variant: 'destructive',
      });
      throw err;
    }
  };

  // Handle change class
  const handleChangeClass = async (params: {
    studentId: string;
    oldClassId: string;
    newClassId: string;
    lastOldClassDate: string;
    firstNewClassDate: string;
    staffId: string;
  }) => {
    try {
      await classesApi.changeClass(params);
      await invalidateStudentClassSurfaces(queryClient, student.id);
      onStudentUpdated?.();
      toast({
        title: 'Success',
        description: 'Student moved to new class successfully.',
      });
    } catch (err) {
      console.error('Failed to change class:', err);
      toast({
        title: 'Change failed',
        description: getErrorMessage(err),
        variant: 'destructive',
      });
      throw err;
    }
  };

  // Handle unenrollment
  const handleUnenroll = async (params: {
    studentId: string;
    classId: string;
    unenrolledAt: Date;
    reason: import('@tiptap/core').JSONContent;
    staffId: string;
  }, reopenReview?: () => void) => {
    try {
      const undoId = await classesApi.unenrollStudentWithReason(params);
      await invalidateStudentClassSurfaces(queryClient, student.id);
      onStudentUpdated?.();
      const toastId = undoId ? `undo-class-change-${undoId}` : undefined;
      toast({
        id: toastId,
        title: 'Success',
        description: 'Student unenrolled successfully.',
        action: undoId ? {
          label: 'Undo',
          onClick: () => {
            void classesApi.undoClassEnrolmentEnd(undoId).then(async () => {
              await invalidateStudentClassSurfaces(queryClient, params.studentId);
              onStudentUpdated?.();
              toast({ title: 'Unenrolment undone' });
              reopenReview?.();
            }).catch((error: unknown) => {
              toast({ title: 'Could not undo unenrolment', description: getErrorMessage(error), variant: 'destructive' });
            });
          },
        } : undefined,
      });
      return toastId ? () => dismiss(toastId) : undefined;
    } catch (err) {
      console.error('Failed to unenroll student:', err);
      toast({
        title: 'Unenrollment failed',
        description: getErrorMessage(err),
        variant: 'destructive',
      });
      throw err;
    }
  };

  // Fetch classes for enrollment modal - filtered by subject ID (uses classesApi which correctly maps short_name/long_name)
  const fetchClassesForSubject = useCallback(
    (subjectId: string) => classesApi.fetchClassesForSubject(subjectId),
    []
  );

  // Fetch classes for change class modal
  const fetchClassesForChange = async (): Promise<ClassWithExpandedSubject[]> => {
    const { classes, classSubjects, classStaff, classStudents } = await classesApi.getAllClassesWithDetails();
    return classes.map(c => {
      return {
        ...c,
        subject: classSubjects[c.id],
        staff: classStaff[c.id] || [],
        students: classStudents[c.id] || []
      } as ClassWithExpandedSubject;
    });
  };

  const changeSubject = async (subjectId: string, linked: boolean) => {
    const refresh = async () => {
      await invalidateStudentDetail(queryClient, student.id);
      onStudentUpdated?.();
    };
    try {
      const undoId = await studentsApi.setStudentSubject(student.id, subjectId, linked);
      await refresh();
      toast({
        title: linked ? 'Subject added' : 'Subject removed',
        action: undoId ? {
          label: 'Undo',
          onClick: () => {
            void studentsApi.undoStudentSubject(undoId).then(async () => {
              await refresh();
              toast({ title: 'Subject change undone' });
            }).catch((error: unknown) => {
              toast({ title: 'Could not undo subject change', description: getErrorMessage(error), variant: 'destructive' });
            });
          },
        } : undefined,
      });
    } catch (error) {
      toast({ title: linked ? 'Add failed' : 'Remove failed', description: getErrorMessage(error), variant: 'destructive' });
    }
  };

  const handleAddSubject = (subject: Tables<'subjects'>) => changeSubject(subject.id, true);

  // Handle removing a subject
  const handleRemoveSubject = async (subjectId: string) => {
    // Check if student is enrolled in any current classes for this subject
    const subjectClasses = classesBySubject.find((group) => group.subjectId === subjectId)?.classes || [];
    if (subjectClasses.some((classData) => !classData.isPreviousEnrollment)) {
      toast({
        title: 'Cannot Remove Subject',
        description: 'Cannot remove subject because the student is enrolled in classes for this subject. Please unenroll from all classes first.',
        variant: 'destructive',
      });
      return;
    }

    await changeSubject(subjectId, false);
  };

  // Handle re-enroll student
  const handleReEnroll = async () => {
    try {
      setIsReEnrolling(true);
      await studentsApi.reEnrollStudent(student.id);
      await invalidateStudentDetail(queryClient, student.id);
      onStudentUpdated?.();
      toast({
        title: 'Success',
        description: 'Student re-enrolled successfully.',
      });
    } catch (error) {
      console.error('Failed to re-enroll student:', error);
      toast({
        title: 'Re-enroll failed',
        description: error instanceof Error ? error.message : 'There was an error re-enrolling the student. Please try again.',
        variant: 'destructive',
      });
    } finally {
      setIsReEnrolling(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex-1 flex justify-center items-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex-1 flex justify-center items-center">
        <div className="text-center">
          <p className="text-red-500 mb-2">Failed to load classes</p>
          <Button variant="outline" onClick={() => void invalidateStudentClassSurfaces(queryClient, student.id)}>
            Try Again
          </Button>
        </div>
      </div>
    );
  }

  if (!currentStaff) {
    return null;
  }

  const renderClassCard = (classData: StudentClass) => {
    const isPrevious = Boolean(classData.isPreviousEnrollment);
    const isScheduled = !isPrevious && isScheduledClassEnrolment(classData.enrollment?.enrolled_at);
    return (
      <ClassCard
        key={classData.enrollment?.id ?? classData.class.id}
        class={classData.class}
        subject={classData.subject}
        staff={classData.staff}
        students={classData.students}
        enrollment={classData.enrollment}
        greyedOut={isPrevious}
        onClick={() => handleClassClick(classData.class.id)}
        onChangeClass={isPrevious ? undefined : () => openChangeClassModal(classData.class.id)}
        onCancelEnrolment={isScheduled ? () => setCancelEnrolmentTarget(classData) : undefined}
        onUnenroll={isPrevious || isScheduled ? undefined : () => openUnenrollModal(classData.class.id)}
        onSendUnenrollmentLink={isPrevious || isScheduled ? undefined : () => openUnenrollmentLink(classData.class.id)}
        hideActions={isPrevious}
      />
    );
  };

  return (
    <>
      <div className="flex min-h-0 min-w-0 flex-col">
        <div className="min-h-0 min-w-0">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 mb-4 flex-wrap">
          <h3 className="text-base font-medium">Classes</h3>
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <Switch
                id="show-previous-enrollments"
                checked={showPreviousEnrollments}
                onCheckedChange={setShowPreviousEnrollments}
              />
              <Label htmlFor="show-previous-enrollments" className="text-sm font-normal whitespace-nowrap">
                Show previous enrollments
              </Label>
            </div>
          </div>
        </div>

        <div className="space-y-4 pb-6">
          {classesBySubject.map((group) => {
            if (group.subjectId === '__no_subject__') {
              return (
                <div key={group.subjectId} className="space-y-2">
                  {group.classes.map(renderClassCard)}
                </div>
              );
            }

            const subject = group.subject;
            if (!subject) return null;

            const shortName = subject.short_name ?? subject.long_name ?? subject.name ?? '';
            const { style, textColorClass } = getSubjectColorStyle(subject);
            const currentClassCount = group.classes.filter((classData) => !classData.isPreviousEnrollment).length;

            return (
              <div key={group.subjectId} className="flex items-start gap-4">
                <div className="flex-shrink-0 pt-2">
                  {group.isAssignedSubject && !student.deleted_at ? (
                    <EntityActionChip
                      entityType="subject"
                      entityId={subject.id}
                      label={shortName}
                      className={subject.color ? textColorClass : undefined}
                      style={style}
                      onClick={() => openEntityReference('subject', subject.id)}
                      hoverActions={[{
                        id: 'remove-student-subject',
                        context: {type:'student',id:student.id,label:[student.first_name,student.last_name].filter(Boolean).join(' ') || 'Student'},
                        title: currentClassCount > 0 ? 'Remove subject (end current enrolment first)' : 'Remove subject',
                        icon: Minus,
                        disabled: currentClassCount > 0,
                        destructive: true,
                        action: () => { void handleRemoveSubject(group.subjectId); },
                      }]}
                    />
                  ) : (
                    <SubjectChip subject={subject} />
                  )}
                </div>

                <div className="flex-1 space-y-2 min-w-0">
                  {group.classes.map(renderClassCard)}
                  {group.isAssignedSubject && (
                    <div
                      className={`border-2 border-dashed rounded-lg p-4 flex items-center justify-center transition-colors ${
                        student.status === 'ACTIVE'
                          ? 'hover:border-primary/50 cursor-pointer'
                          : 'opacity-50 cursor-not-allowed'
                      }`}
                      onClick={() => {
                        handleAddClassClick(
                          group.subjectId,
                          currentClassCount,
                          subject.long_name ?? subject.short_name ?? subject.name ?? 'this subject'
                        );
                      }}
                    >
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="flex items-center gap-2"
                        disabled={!!student.deleted_at || student.status !== 'ACTIVE'}
                      >
                        <Plus className="h-4 w-4" />
                        <span>Add Class</span>
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          <div className="flex items-start gap-4">
            <div className="flex-shrink-0 pt-2">
              <SubjectSearchPopover
                selectedSubjects={studentSubjects}
                onSelectSubject={handleAddSubject}
                trigger={
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 rounded-full border-2 border-dashed border-muted-foreground/40 bg-transparent px-2.5 py-0.5 text-xs font-semibold text-muted-foreground hover:border-primary/50 hover:text-foreground"
                  >
                    <Plus className="h-3 w-3" />
                    Add subject
                  </button>
                }
              />
            </div>
          </div>

          {studentSubjects.length === 0 && classesBySubject.length === 0 && (
            <div className="text-center py-8 text-muted-foreground">
              <p>No subjects assigned. Add a subject to get started.</p>
            </div>
          )}

          {!student.deleted_at && student.status === 'DISCONTINUED' && (
            <div className="mt-8 pt-6 border-t">
              <h4 className="text-sm font-medium mb-4">Actions</h4>
              <div className="flex gap-2">
                <Button
                  variant="default"
                  size="sm"
                  onClick={handleReEnroll}
                  disabled={isReEnrolling}
                >
                  {isReEnrolling ? (
                    <>
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      Re-enrolling...
                    </>
                  ) : (
                    <>
                      <UserCheck className="h-4 w-4 mr-2" />
                      Re-enroll
                    </>
                  )}
                </Button>
              </div>
            </div>
          )}
        </div>
        </div>

        {/* Class Modal */}
        {selectedClassId && (
          <ViewClassModal
            classId={selectedClassId}
            isOpen={isClassModalOpen}
            onClose={() => {
              setIsClassModalOpen(false);
              setSelectedClassId(null);
            }}
            onClassUpdated={() => {
              void invalidateStudentClassSurfaces(queryClient, student.id);
            }}
          />
        )}
      </div>

      {/* Enrollment Modals */}
      <EnrollStudentModal
        key={`enrol-${enrolReview?.revision ?? 0}`}
        reviewDraft={enrolReview?.draft}
        onRestoreReview={(draft) => {
          setEnrolReview((current) => ({ draft, revision: (current?.revision ?? 0) + 1 }));
          setIsEnrollModalOpen(true);
        }}
        isOpen={isEnrollModalOpen}
        onClose={() => {
          setIsEnrollModalOpen(false);
          setEnrolReview(null);
          setIsEnrollModalSubjectId(null);
          setScheduledReplacementClassId(null);
        }}
        context="student"
        student={student}
        studentSubjects={studentSubjects}
        enrolledClassIds={currentEnrolledClassIds(classes)}
        onFetchClasses={isEnrollModalSubjectId ? () => fetchClassesForSubject(isEnrollModalSubjectId) : undefined}
        subjectId={isEnrollModalSubjectId || undefined}
        onEnroll={handleEnroll}
        currentStaffId={currentStaff.id}
      />

      {selectedClass && (
        <ChangeClassModal
          isOpen={isChangeClassModalOpen}
          onClose={() => {
            setIsChangeClassModalOpen(false);
            setSelectedClass(null);
          }}
          student={student}
          studentSubjects={studentSubjects}
          oldClass={selectedClass.class}
          oldClassSubject={selectedClass.subject}
          oldClassStaff={selectedClass.staff}
          onFetchClasses={fetchClassesForChange}
          onChange={handleChangeClass}
          currentStaffId={currentStaff.id}
        />
      )}

      {selectedClass && (
        <UnenrollStudentModal
          key={`unenrol-${unenrolReview?.revision ?? 0}`}
          reviewDraft={unenrolReview?.draft}
          onRestoreReview={(draft) => {
            setSelectedClass(selectedClass);
            setUnenrolReview((current) => ({ draft, revision: (current?.revision ?? 0) + 1 }));
            setIsUnenrollModalOpen(true);
          }}
          isOpen={isUnenrollModalOpen}
          onClose={() => {
            setIsUnenrollModalOpen(false);
            setUnenrolReview(null);
            setSelectedClass(null);
          }}
          student={student}
          studentSubjects={studentSubjects}
          class={selectedClass.class}
          classSubject={selectedClass.subject}
          classStaff={selectedClass.staff}
          onUnenroll={handleUnenroll}
          currentStaffId={currentStaff.id}
        />
      )}

      {selectedClass && (
        <StudentExitRequestDialog
          open={isUnenrollmentLinkOpen}
          onOpenChange={(next) => {
            setIsUnenrollmentLinkOpen(next);
            if (!next) setSelectedClass(null);
          }}
          studentId={student.id}
          studentName={[student.first_name, student.last_name].filter(Boolean).join(' ')}
          studentPhone={student.phone}
          workflowKey="student_unenrolment"
          classId={selectedClass.class.id}
          onCreated={() => void invalidateStudentDetail(queryClient, student.id)}
        />
      )}

      <AlertDialog
        open={cancelEnrolmentTarget !== null}
        onOpenChange={(open) => {
          if (!open && !isCancellingEnrolment) setCancelEnrolmentTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel enrolment?</AlertDialogTitle>
            <AlertDialogDescription>
              {student.first_name} has not started {cancelEnrolmentTarget?.class.long_name ?? 'this class'}. Cancelling removes the enrolment and the lessons reserved for them. It does not send a message.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isCancellingEnrolment}>Keep enrolment</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={isCancellingEnrolment}
              onClick={(event) => {
                event.preventDefault();
                void confirmCancelEnrolment();
              }}
            >
              {isCancellingEnrolment ? 'Cancelling…' : 'Cancel enrolment'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={pendingSameSubjectEnroll !== null}
        onOpenChange={(open) => {
          if (!open) setPendingSameSubjectEnroll(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Student Already Enrolled</AlertDialogTitle>
            <AlertDialogDescription>
              This student is already enrolled in a class for {pendingSameSubjectEnroll?.subjectName}. Do you want to proceed?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleSameSubjectEnrollProceed}>
              Proceed
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
