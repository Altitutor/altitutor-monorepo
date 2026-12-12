import { EntityActionChip } from '@/shared/components/EntityActionChip';
import { useRegisterRecordActions } from '@/features/command-palette/RecordActionsContext';
import { classStudentReferenceActions } from '@/features/classes/utils/classReferenceActions';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Tables, ClassWithExpandedSubject } from '@altitutor/shared';
import {
  AccountClassBadge,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@altitutor/ui';
import { ArrowRightLeft, Eye, Link, Loader2, MessageSquare, MoreVertical, Plus, UserMinus } from 'lucide-react';
import { ViewStudentModal } from '@/features/students';
import type { EnrollmentReviewDraft, UnenrollmentReviewDraft } from '@/features/enrollments/types/enrollment';
import { EnrollStudentModal, ChangeClassModal, UnenrollStudentModal } from '@/features/enrollments';
import { classesApi } from '@/shared/api';
import { useCurrentStaff } from '@/shared/hooks';
import { useToast } from '@altitutor/ui';
import { useChatStore } from '@/features/messages/state/chatStore';
import { ensureConversationForRelated } from '@/features/messages/api/queries';
import { invalidateClassSurfaces, invalidateStudentClassSurfaces } from '@/shared/lib/query-invalidation';
import { getErrorMessage } from '@/shared/utils';
import { isScheduledClassEnrolment } from '@/features/students/utils/classEnrollments';
import { StudentExitRequestDialog } from '@/features/forms/components/StudentExitRequestDialog';
import type { ClassStudent } from '@/features/classes/api/classes';

interface ClassStudentsTabProps {
  classData: Tables<'classes'>;
  classSubject?: Tables<'subjects'>;
  classStaff: Tables<'staff'>[];
  classStudents: ClassStudent[];
  allStudents: Tables<'students'>[];
  loadingStudents: boolean;
  onViewStudent?: (studentId: string) => void;
  onStudentsUpdated?: () => void;
}

export function ClassStudentsTab({
  classData,
  classSubject,
  classStaff,
  classStudents,
  allStudents,
  loadingStudents,
  onViewStudent: _onViewStudent,
  onStudentsUpdated,
}: ClassStudentsTabProps) {
  const { toast, dismiss } = useToast();
  const { data: currentStaff } = useCurrentStaff();
  const queryClient = useQueryClient();
  const openWindow = useChatStore((s) => s.openWindow);

  // Modal state for student viewing
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(null);
  const [isStudentModalOpen, setIsStudentModalOpen] = useState(false);

  // Modal states for enrollment workflows
  const [isEnrollModalOpen, setIsEnrollModalOpen] = useState(false);
  const [enrolReview, setEnrolReview] = useState<{ draft: EnrollmentReviewDraft; revision: number } | null>(null);
  const [unenrolReview, setUnenrolReview] = useState<{ draft: UnenrollmentReviewDraft; revision: number } | null>(null);
  const [isChangeClassModalOpen, setIsChangeClassModalOpen] = useState(false);
  const [isUnenrollModalOpen, setIsUnenrollModalOpen] = useState(false);
  const [isUnenrollmentLinkOpen, setIsUnenrollmentLinkOpen] = useState(false);
  const [selectedStudent, setSelectedStudent] = useState<Tables<'students'> | null>(null);
  const [replacingStudent, setReplacingStudent] = useState<ClassStudent | null>(null);
  const [cancelEnrolmentStudent, setCancelEnrolmentStudent] = useState<ClassStudent | null>(null);
  const [isCancellingEnrolment, setIsCancellingEnrolment] = useState(false);

  // Modal handlers
  const handleViewStudent = (studentId: string) => {
    setSelectedStudentId(studentId);
    setIsStudentModalOpen(true);
  };

  const openEnrollModal = () => {
    setIsEnrollModalOpen(true);
  };

  const openChangeClassModal = (studentId: string) => {
    const student = classStudents.find((s) => s.id === studentId);
    if (!student) return;
    if (isScheduledClassEnrolment(student.enrolled_at) && classSubject?.id) {
      setReplacingStudent(student);
      return;
    }
    setSelectedStudent(student);
    setIsChangeClassModalOpen(true);
  };

  const openUnenrollModal = (studentId: string) => {
    const student = classStudents.find((s) => s.id === studentId);
    if (student) {
      setSelectedStudent(student);
      setIsUnenrollModalOpen(true);
    }
  };

  const openUnenrollmentLink = (studentId: string) => {
    const student = classStudents.find((candidate) => candidate.id === studentId);
    if (student) {
      setSelectedStudent(student);
      setIsUnenrollmentLinkOpen(true);
    }
  };

  // Handle enrollment
  const handleReplaceScheduledEnrolment = async (params: { studentId: string; classId: string; enrolledAt: Date; staffId: string }) => {
    try {
      await classesApi.replaceScheduledEnrolment({
        studentId: params.studentId,
        oldClassId: classData.id,
        newClassId: params.classId,
        enrolledAt: params.enrolledAt,
        staffId: params.staffId,
      });
      await Promise.all([
        invalidateClassSurfaces(queryClient, classData.id),
        invalidateClassSurfaces(queryClient, params.classId),
      ]);
      onStudentsUpdated?.();
      setReplacingStudent(null);
      toast({
        title: 'Success',
        description: 'Student moved to the new class.',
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

  const confirmCancelEnrolment = async () => {
    if (!cancelEnrolmentStudent || !currentStaff) return;
    setIsCancellingEnrolment(true);
    try {
      const classId = classData.id;
      const undoId = await classesApi.cancelScheduledEnrolment({
        studentId: cancelEnrolmentStudent.id,
        classId: classId,
      });
      await invalidateClassSurfaces(queryClient, classId);
      onStudentsUpdated?.();
      toast({
        title: 'Enrolment cancelled',
        description: 'The student was removed from the class before it started.',
        action: undoId ? {
          label: 'Undo',
          onClick: () => {
            void classesApi.undoClassEnrolmentEnd(undoId).then(async () => {
              await invalidateClassSurfaces(queryClient, classId);
              onStudentsUpdated?.();
              toast({ title: 'Cancellation undone' });
            }).catch((error: unknown) => {
              toast({ title: 'Could not undo cancellation', description: getErrorMessage(error), variant: 'destructive' });
            });
          },
        } : undefined,
      });
      setCancelEnrolmentStudent(null);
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

  const handleEnroll = async (params: { studentId: string; classId: string; enrolledAt: Date; staffId: string }, reopenReview?: () => void) => {
    try {
      const enrolment = await classesApi.enrollStudent(params.classId, params.studentId, params.enrolledAt, params.staffId);
      const canUndo = await classesApi.canUndoNewClassEnrolment(enrolment.id);
      await invalidateClassSurfaces(queryClient, params.classId);
      onStudentsUpdated?.();
      const toastId = canUndo ? `undo-enrolment-${enrolment.id}` : undefined;
      toast({
        id: toastId,
        title: 'Success',
        description: 'Student enrolled successfully.',
        action: canUndo ? {
          label: 'Undo',
          onClick: () => {
            void classesApi.undoNewScheduledEnrolment(enrolment.id).then(async () => {
              await invalidateClassSurfaces(queryClient, params.classId);
              onStudentsUpdated?.();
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
        title: 'Enrollment failed',
        description: 'There was an error enrolling the student. Please try again.',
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
      await Promise.all([
        invalidateClassSurfaces(queryClient, params.oldClassId),
        invalidateClassSurfaces(queryClient, params.newClassId),
        invalidateStudentClassSurfaces(queryClient, params.studentId),
      ]);
      onStudentsUpdated?.();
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
      await invalidateClassSurfaces(queryClient, params.classId);
      onStudentsUpdated?.();
      const toastId = undoId ? `undo-class-change-${undoId}` : undefined;
      toast({
        id: toastId,
        title: 'Success',
        description: 'Student unenrolled successfully.',
        action: undoId ? {
          label: 'Undo',
          onClick: () => {
            void classesApi.undoClassEnrolmentEnd(undoId).then(async () => {
              await invalidateClassSurfaces(queryClient, params.classId);
              onStudentsUpdated?.();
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

  // Handle message student
  const handleMessageStudent = async (studentId: string) => {
    try {
      const conversationId = await ensureConversationForRelated(studentId, 'student');
      if (conversationId) {
        openWindow({ conversationId, title: 'Student' });
      }
    } catch (error) {
      console.error('Failed to open conversation:', error);
      toast({
        title: 'Error',
        description: 'Failed to open conversation. Please try again.',
        variant: 'destructive',
      });
    }
  };

  // Fetch all students for enrollment modal
  const fetchStudentsForEnrollment = async (): Promise<
    Array<
      Tables<'students'> & {
        subjects?: Tables<'subjects'>[];
        isAlreadyEnrolled?: boolean;
        existingClassSubject?: Tables<'subjects'>;
      }
    >
  > => {
    if (!classSubject) {
      return allStudents.map((s) => ({ ...s, subjects: [] }));
    }

    const { getSupabaseClient } = await import('@/shared/lib/supabase/client');
    const supabase = getSupabaseClient();

    // Use search_students_admin RPC to fetch all students linked to this subject
    const { data: rpcResult, error: rpcError } = await supabase.rpc('search_students_admin', {
      p_search: undefined,
      p_statuses: undefined, // Get all statuses
      p_subject_ids: [classSubject.id],
      p_include_relationships: true,
      p_exclude_class_search: false,
      p_limit: 10000, // High limit to get all students
      p_offset: 0,
      p_order_by: 'last_name',
      p_ascending: true,
    });

    if (rpcError) throw rpcError;
    if (!rpcResult) return [];

    const rpcData = rpcResult as {
      students: Array<{
        id: string;
        first_name: string | null;
        last_name: string | null;
        status: string;
        curriculum: string | null;
        year_level: number | null;
        school: string | null;
        email: string | null;
        phone: string | null;
        created_at: string | null;
        updated_at: string | null;
      }>;
      total: number;
    };
    const rpcStudents = rpcData.students || [];

    // Transform RPC response to match Tables<'students'> format
    const students = rpcStudents.map((s) => ({
      id: s.id,
      first_name: s.first_name,
      last_name: s.last_name,
      status: s.status,
      curriculum: s.curriculum || null,
      year_level: s.year_level || null,
      school: s.school || null,
      email: s.email || null,
      phone: s.phone || null,
      created_at: s.created_at || null,
      updated_at: s.updated_at || null,
    })) as Tables<'students'>[];

    // Get student subjects and classes to check enrollment status
    const studentIds = students.map((s) => s.id);
    const { studentSubjects, studentClasses } = await import('@/features/students/api').then((m) =>
      m.studentsApi.getDetailsForStudentIds(studentIds)
    );

    // Check which students are already enrolled in a class for this subject
    return students.map((student) => {
      const studentCls = studentClasses[student.id] || [];
      const hasClassOfSubject = studentCls.some((cls) => cls.subject_id === classSubject.id);
      const existingClass = hasClassOfSubject ? studentCls.find((cls) => cls.subject_id === classSubject.id) : null;

      return {
        ...student,
        subjects: studentSubjects[student.id] || [],
        isAlreadyEnrolled: hasClassOfSubject,
        existingClassSubject: existingClass?.subject || undefined,
      };
    });
  };

  // Fetch all classes for change class modal
  const fetchClassesForChange = async (): Promise<ClassWithExpandedSubject[]> => {
    const {
      classes,
      classSubjects: allClassSubjects,
      classStaff: allClassStaff,
      classStudents: allClassStudents,
    } = await classesApi.getAllClassesWithDetails();
    return classes.map((c) => {
      return {
        ...c,
        subject: allClassSubjects[c.id],
        staff: allClassStaff[c.id] || [],
        students: allClassStudents[c.id] || [],
      } as ClassWithExpandedSubject;
    });
  };

  useRegisterRecordActions('class', classData.id, classData.short_name ?? 'Class', classStudents.flatMap(student => classStudentReferenceActions(
    {id:student.id,label:[student.first_name,student.last_name].filter(Boolean).join(' ') || 'Student'},
    {id:classData.id,label:classData.short_name || classSubject?.short_name || 'Class'},
    {change:()=>openChangeClassModal(student.id),remove:()=>isScheduledClassEnrolment(student.enrolled_at) ? setCancelEnrolmentStudent(student) : openUnenrollModal(student.id)},
  ).map(action => ({...action,ready:()=>Boolean(currentStaff) && !loadingStudents,disabled:!currentStaff}))), {runOnly:true});

  if (!currentStaff) {
    return null;
  }

  return (
    <>
      <div className="flex-1 min-h-0 flex flex-col space-y-4">
        <div className="flex items-center gap-2">
          <h3 className="text-base font-medium">Students ({classStudents.length})</h3>

          <Button variant="outline" size="sm" className="ml-auto flex items-center gap-2" onClick={openEnrollModal}>
            <Plus className="h-4 w-4" />
            <span>Add Student</span>
          </Button>
        </div>

        {loadingStudents ? (
          <div className="flex-1 flex justify-center items-center">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : classStudents.length === 0 ? (
          <div className="rounded-md border p-6 text-center">
            <p className="text-sm text-muted-foreground mb-4">No students enrolled</p>
            <Button variant="outline" onClick={openEnrollModal}>
              <Plus className="h-4 w-4 mr-2" />
              Enroll a student
            </Button>
          </div>
        ) : (
          <div className="overflow-hidden rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Student</TableHead>
                  <TableHead>Enrolled on</TableHead>
                  <TableHead className="w-14">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {[...classStudents]
                  .sort((a, b) => `${a.last_name} ${a.first_name}`.localeCompare(`${b.last_name} ${b.first_name}`))
                  .map((student) => (
                    <TableRow key={student.id}>
                      <TableCell>
                        <div className="flex flex-wrap items-center gap-2">
                          <EntityActionChip entityType="student" entityId={student.id} label={[student.first_name,student.last_name].filter(Boolean).join(' ') || 'Student'} onClick={()=>handleViewStudent(student.id)} hoverActions={classStudentReferenceActions(
                            {id:student.id,label:[student.first_name,student.last_name].filter(Boolean).join(' ') || 'Student'},
                            {id:classData.id,label:classData.short_name || classSubject?.short_name || 'Class'},
                            {change:()=>openChangeClassModal(student.id),remove:()=>isScheduledClassEnrolment(student.enrolled_at) ? setCancelEnrolmentStudent(student) : openUnenrollModal(student.id)},
                          )} />
                          <AccountClassBadge accountClass={student.account_class} />
                        </div>
                      </TableCell>
                      <TableCell>
                        {new Date(student.enrolled_at).toLocaleDateString('en-AU', {
                          timeZone: 'Australia/Adelaide',
                          dateStyle: 'medium',
                        })}
                      </TableCell>
                      <TableCell>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              type="button"
                              variant="outline"
                              size="icon"
                              className="h-8 w-8"
                              aria-label={`Actions for ${student.first_name} ${student.last_name}`}
                            >
                              <MoreVertical className="h-4 w-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onClick={() => handleViewStudent(student.id)}>
                              <Eye className="mr-2 h-4 w-4" />
                              View student
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => handleMessageStudent(student.id)}>
                              <MessageSquare className="mr-2 h-4 w-4" />
                              Message
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => openChangeClassModal(student.id)}>
                              <ArrowRightLeft className="mr-2 h-4 w-4" />
                              Change Class
                            </DropdownMenuItem>
                            {isScheduledClassEnrolment(student.enrolled_at) ? (
                              <DropdownMenuItem
                                className="text-destructive focus:text-destructive"
                                onClick={() => setCancelEnrolmentStudent(student)}
                              >
                                <UserMinus className="mr-2 h-4 w-4" />
                                Cancel enrolment
                              </DropdownMenuItem>
                            ) : (
                              <>
                                <DropdownMenuItem onClick={() => openUnenrollmentLink(student.id)}>
                                  <Link className="mr-2 h-4 w-4" />
                                  Send unenrolment link
                                </DropdownMenuItem>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  className="text-destructive focus:text-destructive"
                                  onClick={() => openUnenrollModal(student.id)}
                                >
                                  <UserMinus className="mr-2 h-4 w-4" />
                                  Unenrol
                                </DropdownMenuItem>
                              </>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </TableCell>
                    </TableRow>
                  ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      {replacingStudent && currentStaff && (
        <EnrollStudentModal
          isOpen
          onClose={() => setReplacingStudent(null)}
          context="student"
          student={replacingStudent}
          subjectId={classSubject?.id}
          enrolledClassIds={[classData.id]}
          onFetchClasses={fetchClassesForChange}
          onEnroll={handleReplaceScheduledEnrolment}
          currentStaffId={currentStaff.id}
        />
      )}

      <AlertDialog
        open={cancelEnrolmentStudent !== null}
        onOpenChange={(open) => {
          if (!open && !isCancellingEnrolment) setCancelEnrolmentStudent(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel enrolment?</AlertDialogTitle>
            <AlertDialogDescription>
              {cancelEnrolmentStudent?.first_name} has not started {classData.long_name ?? 'this class'}. Cancelling removes the enrolment and the lessons reserved for them. It does not send a message.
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

      {/* Enrollment Modals */}
      <EnrollStudentModal
        key={`enrol-${enrolReview?.revision ?? 0}`}
        reviewDraft={enrolReview?.draft}
        onRestoreReview={(draft) => {
          setEnrolReview((current) => ({ draft, revision: (current?.revision ?? 0) + 1 }));
          setIsEnrollModalOpen(true);
        }}
        isOpen={isEnrollModalOpen}
        onClose={() => { setIsEnrollModalOpen(false); setEnrolReview(null); }}
        context="class"
        classData={classData}
        classSubject={classSubject}
        classStaff={classStaff}
        enrolledStudentIds={classStudents.map((s) => s.id)}
        onFetchStudents={fetchStudentsForEnrollment}
        onEnroll={handleEnroll}
        currentStaffId={currentStaff.id}
      />

      {selectedStudent && (
        <ChangeClassModal
          isOpen={isChangeClassModalOpen}
          onClose={() => {
            setIsChangeClassModalOpen(false);
            setSelectedStudent(null);
          }}
          student={selectedStudent}
          oldClass={classData}
          oldClassSubject={classSubject}
          oldClassStaff={classStaff}
          onFetchClasses={fetchClassesForChange}
          onChange={handleChangeClass}
          currentStaffId={currentStaff.id}
        />
      )}

      {selectedStudent && (
        <UnenrollStudentModal
          key={`unenrol-${unenrolReview?.revision ?? 0}`}
          reviewDraft={unenrolReview?.draft}
          onRestoreReview={(draft) => {
            setSelectedStudent(selectedStudent);
            setUnenrolReview((current) => ({ draft, revision: (current?.revision ?? 0) + 1 }));
            setIsUnenrollModalOpen(true);
          }}
          isOpen={isUnenrollModalOpen}
          onClose={() => {
            setIsUnenrollModalOpen(false);
            setUnenrolReview(null);
            setSelectedStudent(null);
          }}
          student={selectedStudent}
          class={classData}
          classSubject={classSubject}
          classStaff={classStaff}
          onUnenroll={handleUnenroll}
          currentStaffId={currentStaff.id}
        />
      )}

      {selectedStudent && (
        <StudentExitRequestDialog
          open={isUnenrollmentLinkOpen}
          onOpenChange={(next) => {
            setIsUnenrollmentLinkOpen(next);
            if (!next) setSelectedStudent(null);
          }}
          studentId={selectedStudent.id}
          studentName={[selectedStudent.first_name, selectedStudent.last_name].filter(Boolean).join(' ')}
          studentPhone={selectedStudent.phone}
          workflowKey="student_unenrolment"
          classId={classData.id}
          onCreated={onStudentsUpdated}
        />
      )}

      {/* Student Modal */}
      {selectedStudentId && (
        <ViewStudentModal
          studentId={selectedStudentId}
          isOpen={isStudentModalOpen}
          onClose={() => {
            setIsStudentModalOpen(false);
            setSelectedStudentId(null);
          }}
          onStudentUpdated={() => {
            // Refresh would be handled by parent component
            // since we don't have direct access to refresh function here
            onStudentsUpdated?.();
          }}
        />
      )}
    </>
  );
}
