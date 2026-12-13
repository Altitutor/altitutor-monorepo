'use client';
import { useDiscontinuationToast } from '@/features/students/hooks/useDiscontinuationToast';
import { EntitySidebarSection } from '@/shared/components/EntitySidebarCard';


import type { TablesUpdate } from "@altitutor/shared";
import { PersonAccountDialog } from '@/features/auth/components/PersonAccountDialog';
import { StudentEducationDetails } from '@/features/students/components/tabs/StudentEducationDetails';
import { EntityPropertiesLayout, EntityPropertiesToggle } from '@/shared/components/EntityPropertiesLayout';
import { PrimaryEntityBreadcrumb } from '@/shared/components/PrimaryEntityBreadcrumb';
import { insetAdminPageHeaderClass } from "@/shared/components/adminPageHeaderStyle";
import { StudentOnlineTab } from '@/features/students/components/StudentOnlineTab';
import { studentAccountAction } from '@/features/students/utils/studentAccountAction';
import { useAdminPageViewParam } from '@/shared/hooks/useAdminPageViewParam';

import { NoteAlertPills } from '@/shared/components/NoteAlertPills';
import { useRef, useState, use } from 'react';
import { StudentOnboardingSidebar } from '@/features/onboarding/components/StudentOnboardingSidebar';
import { useOnboardingJourneys } from '@/features/onboarding/api/queries';
import { useCanonicalStudentId } from '@/features/student-merges/useCanonicalStudentId';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { SegmentedTabPanel, SegmentedTabPanelContent } from "@altitutor/ui";
import { Button } from "@altitutor/ui";
import { ArrowLeft, Loader2 } from "lucide-react";
import { FormResponseCommands } from '@/features/forms/components/FormResponseCommands';
import { ActionsMenu } from '@/shared/components/ActionsMenu';
import { useCurrentStaff } from '@/shared/hooks';
import { useQuickActions } from '@/shared/contexts/QuickActionsContext';
import { AddToHomeworkHelpDialog } from '@/features/students/components/AddToHomeworkHelpDialog';
import { LogAbsenceDialog } from '@/features/sessions/components/absences/LogAbsenceDialog';
import { BookSessionModal } from '@/features/bookings/components/BookSessionModal';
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
import { useStudentDetails } from '@/features/students/hooks/useStudentsQuery';
import { useQueryClient } from '@tanstack/react-query';
import { 
  DetailsTab,
  ClassesTab,
  DetailsFormData
} from '@/features/students/components/tabs';
import { StudentSessionsTab } from '@/features/students/components/StudentSessionsTab';
import { StudentBillingTab } from '@/features/students/components/StudentBillingTab';
import { StudentFiles } from '@/features/students/components/StudentFiles';
import { AddParentModal } from '@/features/parents/components/AddParentModal';
import { parentsKeys } from '@/features/parents/hooks/useParentsQuery';
import { ParentSearchPopover } from '@/features/students/components/ParentSearchPopover';
import { EntityCommunicationPanel } from '@/features/activity/components/EntityCommunicationPanel';
import {
  useStudentEditFlow,
  useStudentMutations,
  useStudentModals,
  useAllParents,
  useStudentActions,
} from '@/features/students/hooks';
import { EnrollStudentModal } from '@/features/enrollments/components/EnrollStudentModal';
import { classesApi } from '@/shared/api';
import { useStudentClasses } from '@/features/students/hooks/useStudentClasses';
import { currentEnrolledClassIds } from '@/features/students/utils/classEnrollments';
import { useToast } from '@altitutor/ui';
import type { ClassWithExpandedSubject } from '@altitutor/shared';
import { StudentExitRequestDialog } from '@/features/forms/components/StudentExitRequestDialog';
import { DiscontinueStudentConfirmDialog } from '@/features/students/components/DiscontinueStudentConfirmDialog';
import { ReEnrollStudentConfirmDialog } from '@/features/students/components/ReEnrollStudentConfirmDialog';
import { studentsApi } from '@/features/students/api';
import { AdminLoadingSkeleton } from '@/shared/components';
import { useEntityNavigation } from '@/shared/contexts/EntityNavigation';
import {
  invalidateStudentClassSurfaces,
  invalidateStudentDetail,
} from '@/shared/lib/query-invalidation';

export default function StudentDetailPage(props: { params: Promise<{ id: string }> }) {
  const params = use(props.params);
  const id = useCanonicalStudentId(params.id) ?? "";
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const accountFromDirectory = searchParams.get('account') === 'open';
  const enrolFromConversation = searchParams.get('enrol') === 'open';
  const sidebarForm = useRef<HTMLDivElement>(null);
  const [sectionDraft, setSectionDraft] = useState<TablesUpdate<"students"> | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const { data: journeys = [] } = useOnboardingJourneys({ studentId: id });
  const queryClient = useQueryClient();
  const { data: currentStaff } = useCurrentStaff();
  const { toast } = useToast();
  const showDiscontinuationToast = useDiscontinuationToast();
  const { openCheckInModal } = useQuickActions();
  const entityModals = useEntityNavigation();

  // Data fetching
  const { data: studentDetails, isLoading: loadingStudent } = useStudentDetails(id, !!id);
  const student = studentDetails?.student || null;
  const studentSubjects = studentDetails?.subjects || [];
  const parents = studentDetails?.parents || [];

  // Business logic hooks
  const editFlow = useStudentEditFlow({
    initialSubjects: studentSubjects,
    initialParents: parents,
  });

  const mutations = useStudentMutations({
    studentId: id,
    onSuccess: () => {
      void invalidateStudentDetail(queryClient, id);
      editFlow.reset();
    },
  });

  const modals = useStudentModals();

  const { data: allParentsData } = useAllParents({
    enabled: editFlow.isEditing,
  });
  const allParents = allParentsData || [];

  // Get student classes for enroll modal
  const { data: studentClasses = [] } = useStudentClasses(id);

  // UI state
  const [requestedTab, setActiveTab] = useAdminPageViewParam(['activity', 'online', 'classes', 'sessions', 'files', 'billing'] as const, 'sessions', 'tab');
  const activeTab = requestedTab === 'classes' ? 'sessions' : requestedTab;
  const [isAddParentModalOpen, setIsAddParentModalOpen] = useState(false);
  const [isHomeworkHelpOpen, setIsHomeworkHelpOpen] = useState(false);
  const [isEnrollModalOpen, setIsEnrollModalOpen] = useState(false);
  const [isDiscontinueDialogOpen, setIsDiscontinueDialogOpen] = useState(false);
  const [isDiscontinuationLinkOpen, setIsDiscontinuationLinkOpen] = useState(false);
  const [isDiscontinuing, setIsDiscontinuing] = useState(false);
  const [isReEnrollDialogOpen, setIsReEnrollDialogOpen] = useState(false);
  const [isReEnrolling, setIsReEnrolling] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const restoreStudent = async () => {
    setIsRestoring(true);
    try {
      await studentsApi.restoreStudent(id);
      await queryClient.invalidateQueries({ queryKey: ['students'] });
      toast({ title: 'Student restored', description: 'Ended services and released contact details remain unchanged.' });
    } catch (error) {
      toast({ title: 'Unable to restore Student', description: error instanceof Error ? error.message : 'Please try again.', variant: 'destructive' });
    } finally { setIsRestoring(false); }
  };

  // Handle details submit
  const handleDetailsSubmit = async (data: DetailsFormData) => {
    if (!student) return;

    await mutations.updateDetails(
      data,
      {
        toAdd: editFlow.subjectsToAdd,
        toRemove: editFlow.subjectsToRemove,
      },
      {
        toAdd: editFlow.parentsToAdd,
        toRemove: editFlow.parentsToRemove,
      },
      sectionDraft ?? undefined,
    );
  };

  // Handle student deletion
  const handleDeleteStudent = async () => {
    if (!student) return;

    try {
      await mutations.deleteStudent();
      modals.closeDeleteDialog();
      router.push('/students');
    } catch (error) {
      // Error handling is done in the hook
    }
  };

  const handleStudentUpdated = () => {
    void invalidateStudentDetail(queryClient, id);
  };

  // Handle enrollment
  const closeEnrolment = () => {
    setIsEnrollModalOpen(false);
    if (enrolFromConversation) {
      const updated = new URLSearchParams(searchParams);
      updated.delete('enrol');
      router.replace(updated.size ? `${pathname}?${updated}` : pathname, { scroll: false });
    }
  };
  const handleEnroll = async (params: {
    studentId: string;
    classId: string;
    enrolledAt: Date;
    staffId: string;
  }) => {
    try {
      await classesApi.enrollStudent(params.classId, params.studentId, params.enrolledAt, params.staffId);
      await invalidateStudentClassSurfaces(queryClient, id);
      closeEnrolment();
      handleStudentUpdated();
      toast({
        title: 'Success',
        description: 'Student enrolled successfully.',
      });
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

  // Fetch classes for enrollment modal
  const fetchClassesForEnrollment = async (): Promise<ClassWithExpandedSubject[]> => {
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

  const accountAction = student && !student.deleted_at ? studentAccountAction(student) : undefined;
  const canOpenAccount = accountAction && (accountAction.type !== 'details' || student?.status === null);
  const closeAccount = () => {
    setAccountOpen(false);
    if (!accountFromDirectory) return;
    const query = new URLSearchParams(searchParams.toString());
    query.delete('account');
    router.replace(query.size ? `${pathname}?${query}` : pathname, { scroll: false });
  };

  const startDetailsEdit = () => {
    setSectionDraft({});
    editFlow.startEdit();
  };

  // Centralized action handlers
  const studentActions = useStudentActions({
    studentId: id,
    student,
    onEditDetails: startDetailsEdit,
    onPasswordResetOrRegistration: canOpenAccount ? () => setAccountOpen(true) : undefined,
    passwordResetLabel: accountAction?.label,
    onLogAbsence: modals.openLogAbsence,
    onAddToHomeworkHelp: () => setIsHomeworkHelpOpen(true),
    onBookTrialSession: modals.openBookTrialSession,
    onBookDraftingSession: modals.openBookDraftingSession,
    onBookSubsidyInterview: modals.openBookSubsidyInterview,
    onBookCheckIn: student
      ? () =>
          openCheckInModal({
            students: [
              {
                id: student.id,
                first_name: student.first_name,
                last_name: student.last_name,
              },
            ],
          })
      : undefined,
    onSendDiscontinuationLink: () => setIsDiscontinuationLinkOpen(true),
    onDiscontinue: () => setIsDiscontinueDialogOpen(true),
    onReEnroll: () => setIsReEnrollDialogOpen(true),
    onDelete: modals.openDeleteDialog,
  });

  if (loadingStudent) {
    return <AdminLoadingSkeleton />;
  }

  if (!student) {
    return (
      <div className="p-4">
        <div className="flex items-center gap-2 mb-3">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => router.push('/students')}
            className="border"
          >
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <h1 className="text-3xl font-bold tracking-tight">Student Not Found</h1>
        </div>
      </div>
    );
  }

  const activityLayout = activeTab === 'activity';
  const hasOnboarding = !student.deleted_at && (student.status === 'TRIAL' || journeys.some(journey => journey.student_id === id && !journey.closed_at));

  return (
    <EntityPropertiesLayout editing={editFlow.isEditing} id="student-properties-sidebar" sidebar={<>
      <div className="flex h-full min-h-0 flex-col overflow-hidden">
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 [--detail-page-gutter:1rem]" ref={sidebarForm}>
        <DetailsTab
          key={`${id}:${editFlow.isEditing}`}
          hideAccount
          student={student}
          isEditing={editFlow.isEditing}
          isLoading={mutations.isUpdatingDetails}
          onEdit={startDetailsEdit}
          onCancelEdit={editFlow.cancelEdit}
          onSubmit={handleDetailsSubmit}
          studentSubjects={editFlow.isEditing ? editFlow.tempStudentSubjects : studentSubjects}
          parents={editFlow.isEditing ? editFlow.tempStudentParents : parents}
          onViewParent={(parentId) => entityModals.openParent(parentId, { defaultTab: 'messages' })}
          onRemoveParent={editFlow.isEditing ? editFlow.removeParent : undefined}
          addParentButton={editFlow.isEditing ? <ParentSearchPopover allParents={allParents} selectedParents={editFlow.tempStudentParents} onSelectParent={editFlow.assignParent} onCreateNewParent={() => setIsAddParentModalOpen(true)} /> : undefined}
        />
        <StudentEducationDetails
          student={student}
          draft={editFlow.isEditing ? sectionDraft : null}
          onChange={(patch) => setSectionDraft((current) => ({ ...current, ...patch }))}
        />
        {!editFlow.isEditing && (
          <EntitySidebarSection title="Account">
            <p className="text-sm text-muted-foreground">{student.user_id ? 'Has account' : 'No account'}</p>
          </EntitySidebarSection>

        )}
      {hasOnboarding && <EntitySidebarSection title="Onboarding journey"><StudentOnboardingSidebar studentId={id} /></EntitySidebarSection>}
        </div>
        {editFlow.isEditing && <div className="flex shrink-0 justify-end gap-2 border-t bg-background p-4"><Button variant="outline" onClick={editFlow.cancelEdit} disabled={mutations.isUpdatingDetails}>Cancel</Button><Button disabled={mutations.isUpdatingDetails} onClick={() => sidebarForm.current?.querySelector('form')?.requestSubmit()}>{mutations.isUpdatingDetails && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save Changes</Button></div>}
      </div>
</>}>
    <div className={activityLayout ? 'flex min-w-0 min-h-0 flex-1 flex-col overflow-hidden px-4 [--detail-page-gutter:1rem]' : 'min-w-0 flex-1 overflow-y-auto px-4 pb-4 [--detail-page-gutter:1rem]'}>
      {/* Header */}
      <div className={insetAdminPageHeaderClass} data-admin-page-header>
        <PrimaryEntityBreadcrumb label={`${student.first_name ?? ""} ${student.last_name ?? ""}`.trim()} />
        <NoteAlertPills entityType="student" entityId={student.id} />

        {!student.deleted_at && <FormResponseCommands record={{ type: "student", id: student.id, title: `${student.first_name ?? ""} ${student.last_name ?? ""}`.trim() }} />}
        {!student.deleted_at && <ActionsMenu
          type="student"
          emailRecipient={student.email}
          entityId={student.id}
          copyTagDisplayText={`${student.first_name || ''} ${student.last_name || ''}`.trim()}
          {...studentActions}
        />}
        {student.deleted_at && currentStaff?.role === 'ADMINSTAFF' && <Button onClick={() => void restoreStudent()} disabled={isRestoring}>{isRestoring ? 'Restoring…' : 'Restore Student'}</Button>}
        <EntityPropertiesToggle />
      </div>

      {student.deleted_at && <p role="status" className="my-4 rounded-md border p-4 text-sm">Deleted {new Date(student.deleted_at).toLocaleString()}. History is retained. Restore this Student before editing their details or starting new services. Their existing login can also restore the record; released contact details belong to their current owners.</p>}
      {/* Sections */}
      <SegmentedTabPanel
        value={activeTab}
        onValueChange={setActiveTab}
        className={activityLayout ? 'flex min-h-0 flex-1 flex-col gap-3' : 'space-y-6'}
        selectorClassName={activityLayout ? 'px-0' : undefined}
        options={[
          { value: 'sessions', label: 'Sessions' },
          { value: 'activity', label: 'Activity' },
          ...((studentDetails?.onlineRelationships?.length ?? 0) > 0 ? [{ value: 'online' as const, label: 'Online' }] : []),
          { value: 'files', label: 'Files' },
          { value: 'billing', label: 'Billing' },
        ]}
      >
        <SegmentedTabPanelContent when="online" activeTab={activeTab} className="space-y-6"><StudentOnlineTab student={student} /></SegmentedTabPanelContent>
        <SegmentedTabPanelContent when="sessions" activeTab={activeTab} className="space-y-6">
          <ClassesTab
            student={student}
            onStudentUpdated={handleStudentUpdated}
          />
          <div className="border-t pt-6">
          <StudentSessionsTab student={student} />
          </div>
        </SegmentedTabPanelContent>

        <SegmentedTabPanelContent when="files" activeTab={activeTab} className="space-y-6">
          <StudentFiles studentId={id} />
        </SegmentedTabPanelContent>

        <SegmentedTabPanelContent when="billing" activeTab={activeTab} className="space-y-6">
          <StudentBillingTab student={student} />
        </SegmentedTabPanelContent>

        <SegmentedTabPanelContent when="activity" activeTab={activeTab} keepMounted className="-mx-4 flex min-h-0 flex-1 flex-col overflow-hidden">
          <EntityCommunicationPanel
            enabled={activeTab === 'activity'}
            recordActivity
            allowForm={!student.deleted_at}
            entityType="student"
            entityId={id}
            className="min-h-0 flex-1"
          />
        </SegmentedTabPanelContent>
      </SegmentedTabPanel>

      <AddParentModal
        isOpen={isAddParentModalOpen}
        onClose={() => setIsAddParentModalOpen(false)}
        onParentAdded={async newParent => {
          if (!newParent) return;
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: ['students', 'all-parents'] }),
            queryClient.invalidateQueries({ queryKey: parentsKeys.lists() }),
          ]);
          editFlow.assignParent(newParent);
          setIsAddParentModalOpen(false);
        }}
      />
      <AddToHomeworkHelpDialog
        key={student.id}
        isOpen={isHomeworkHelpOpen}
        onClose={() => setIsHomeworkHelpOpen(false)}
        student={student}
      />

      {/* Log Absence Dialog */}
      {currentStaff && (
        <LogAbsenceDialog
          isOpen={modals.isLogAbsenceDialogOpen}
          onClose={modals.closeLogAbsence}
          staffId={currentStaff.id}
          initialStudentId={id}
          allowPastSessions={true}
        />
      )}

      {/* Book Drafting Session Modal */}
      <BookSessionModal
        isOpen={modals.isBookTrialSessionModalOpen}
        onClose={modals.closeBookTrialSession}
        sessionType="TRIAL_SESSION"
        initialStudentId={id}
        onBookingCreated={() => {
          modals.closeBookTrialSession();
          handleStudentUpdated();
        }}
      />

      <BookSessionModal
        isOpen={modals.isBookDraftingSessionModalOpen}
        onClose={modals.closeBookDraftingSession}
        sessionType="DRAFTING"
        initialStudentId={id}
        onBookingCreated={() => {
          modals.closeBookDraftingSession();
          handleStudentUpdated();
        }}
      />

      {/* Book Subsidy Interview Modal */}
      <BookSessionModal
        isOpen={modals.isBookSubsidyInterviewModalOpen}
        onClose={modals.closeBookSubsidyInterview}
        sessionType="SUBSIDY_INTERVIEW"
        initialStudentId={id}
        onBookingCreated={() => {
          modals.closeBookSubsidyInterview();
          handleStudentUpdated();
        }}
      />

      {/* Delete Confirmation Dialog */}
      {student && (
        <AlertDialog open={modals.isDeleteDialogOpen} onOpenChange={modals.closeDeleteDialog}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Are you absolutely sure?</AlertDialogTitle>
              <AlertDialogDescription>
                This will hide the Student
                "{student.first_name} {student.last_name}" and block their access while retaining all history. Resolve active enrolments, future bookings, subscriptions and open checkouts first. Their existing login or an AdminStaff restore can make the record available again.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                onClick={handleDeleteStudent}
                disabled={mutations.isDeleting}
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              >
                {mutations.isDeleting ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Deleting...
                  </>
                ) : (
                  'Delete'
                )}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}

      {/* Enroll Student Modal */}
      {student && currentStaff && (
        <EnrollStudentModal
          isOpen={isEnrollModalOpen || enrolFromConversation}
          onClose={closeEnrolment}
          context="student"
          student={student}
          studentSubjects={studentSubjects}
          enrolledClassIds={currentEnrolledClassIds(studentClasses)}
          onFetchClasses={fetchClassesForEnrollment}
          onEnroll={handleEnroll}
          currentStaffId={currentStaff.id}
        />
      )}

      {/* Send Discontinuation Link Dialog */}
      {student && (
        <StudentExitRequestDialog
          open={isDiscontinuationLinkOpen}
          onOpenChange={setIsDiscontinuationLinkOpen}
          studentId={student.id}
          studentName={`${student.first_name} ${student.last_name}`}
          studentPhone={student.phone}
          workflowKey="student_discontinuation"
          onCreated={() => void invalidateStudentDetail(queryClient, student.id)}
        />
      )}

      {student && (
        <DiscontinueStudentConfirmDialog
          isOpen={isDiscontinueDialogOpen}
          onOpenChange={setIsDiscontinueDialogOpen}
          studentName={`${student.first_name} ${student.last_name}`}
          isDiscontinuing={isDiscontinuing}
          onConfirm={async () => {
            if (!currentStaff) return false;

            try {
              setIsDiscontinuing(true);
              const result = await studentsApi.discontinueStudent(student.id, currentStaff.id);
              if (!result.success) throw new Error(result.error);
              await invalidateStudentDetail(queryClient, student.id);
              showDiscontinuationToast(result.undoId, () => invalidateStudentDetail(queryClient, student.id));
              return true;
            } catch (error) {
              toast({
                title: 'Discontinue failed',
                description: error instanceof Error ? error.message : 'There was an error discontinuing the student. Please try again.',
                variant: 'destructive',
              });
              return false;
            } finally {
              setIsDiscontinuing(false);
            }
          }}
        />
      )}

      {/* Re-enroll Confirmation Dialog */}
      {student && (
        <ReEnrollStudentConfirmDialog
          isOpen={isReEnrollDialogOpen}
          onOpenChange={setIsReEnrollDialogOpen}
          studentName={`${student.first_name} ${student.last_name}`}
          isReEnrolling={isReEnrolling}
          onConfirm={async () => {
            try {
              setIsReEnrolling(true);
              await studentsApi.reEnrollStudent(student.id);
              await invalidateStudentDetail(queryClient, student.id);
              toast({
                title: 'Success',
                description: 'Student re-enrolled successfully.',
              });
              return true;
            } catch (error) {
              toast({
                title: 'Re-enroll failed',
                description: error instanceof Error ? error.message : 'There was an error re-enrolling the student. Please try again.',
                variant: 'destructive',
              });
              return false;
            } finally {
              setIsReEnrolling(false);
            }
          }}
        />
      )}
      <PersonAccountDialog type="student" person={student} parents={parents} open={Boolean(canOpenAccount && (accountOpen || accountFromDirectory))} onClose={closeAccount} />
    </div>

    </EntityPropertiesLayout>
  );
}
