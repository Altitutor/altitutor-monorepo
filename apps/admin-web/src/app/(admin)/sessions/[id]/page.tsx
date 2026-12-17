"use client";

import { sessionsApi } from "@/features/sessions/api/sessions";
import { useCalendarTimezones } from "@altitutor/ui";
import { requestPane } from "@/shared/components/pane-workspace/pane-routing";
import { PrimaryEntityBreadcrumb } from "@/shared/components/PrimaryEntityBreadcrumb";
import { insetAdminPageHeaderClass } from "@/shared/components/adminPageHeaderStyle";

import { useState, use } from "react";
import { useRouter } from "next/navigation";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  SearchableSelectFieldTrigger,
  Button,
  useToast,
} from "@altitutor/ui";
import type { Tables } from "@altitutor/shared";
import { defaultCheckInSessionsStaffType } from "@altitutor/shared/pay-tiers";
import { ArrowLeft, ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { FormResponseCommands } from "@/features/forms/components/FormResponseCommands";
import { SessionSelect } from "@/features/sessions/components/SessionSelect";
import { ActionsMenu } from "@/shared/components/ActionsMenu";
import { useSessionActions } from "@/features/sessions/hooks/useSessionActions";
import { LogSessionModal, EditTutorLogDialog } from "@/features/tutor-logs";
import { useCurrentStaff } from "@/shared/hooks";
import {
  formatSessionLongDate,
  formatSessionNavigationDate,
  getAdjacentSessionSiblings,
  getSessionNavigationLabel,
  getShortSessionName,
  getSessionTitle,
} from "@/features/sessions/utils/session-helpers";
import { useChatStore } from "@/features/messages/state/chatStore";
import { ensureConversationForRelated } from "@/features/messages/api/queries";
import { SegmentedTabPanel, SegmentedTabPanelContent } from "@altitutor/ui";
import { SessionActivityTab } from "@/features/activity/components/tabs/SessionActivityTab";
import { LogAbsenceDialog } from "@/features/sessions/components/absences/LogAbsenceDialog";
import { LogStaffAbsenceDialog } from "@/features/sessions/components/absences/LogStaffAbsenceDialog";
import {
  SessionDetailsTab,
} from "@/features/sessions/components/SessionDetailsTab";
import { sessionEditUpdate, type SessionEditFormData } from "@/features/sessions/components/SessionEditForm";
import { SendBookingConfirmationDialog } from "@/features/sessions/components/SendBookingConfirmationDialog";
import {
  useSessionData,
  useSessionModals,
  useSessionHelpers,
  useAddStudentToSession,
  useAssignStaffToSession,
  useAddParentToSession,
  useRemoveStudentFromSession,
  useRemoveStaffFromSession,
  useRemoveParentFromSession,
  useUndoAbsences,
  useUndoStaffAbsences,
  useUpdateSession,
  useSessionsWithDetails,
} from "@/features/sessions/hooks";
import {
  buildStudentAttendanceMap,
  buildStaffAttendanceMap,
  processSessionStudents,
  processSessionStaff,
} from "@/features/sessions/utils";
import { AdminLoadingSkeleton } from "@/shared/components";
import { useQuickActions } from "@/shared/contexts/QuickActionsContext";
import { useEntityNavigation } from "@/shared/contexts/EntityNavigation";

import { SessionFiles } from "@/features/sessions/components/SessionFiles";
import { RemoveFromSessionConfirmDialog } from "@/features/sessions/components/RemoveFromSessionConfirmDialog";
import { UndoLogAbsenceConfirmDialog } from "@/features/sessions/components/UndoLogAbsenceConfirmDialog";
import { IssuePill } from "@/features/issues";
import { isManualMeetingType } from '@/features/bookings/api/admin-meetings';
import { updateManualMeeting, useManualMeetingDetails } from '@/features/bookings/api/manual-meeting-details';
import { ManualMeetingPanel } from '@/features/bookings/components/ManualMeetingPanel';

type UndoTarget =
  | {
      entityType: "student";
      studentId: string;
      studentName: string;
      sessionsStudentsId: string;
      action: "credit" | "reschedule";
      rescheduledSessionTitle?: string;
    }
  | {
      entityType: "staff";
      staffId: string;
      staffName: string;
      sessionsStaffId: string;
      action: "log" | "swap";
      swappedStaffName?: string;
    };

export default function SessionDetailPage(
  props: {
    params: Promise<{ id: string }>;
  }
) {
  const params = use(props.params);
  return <SessionDetailView key={params.id} id={params.id} />;
}

function SessionDetailView({ id }: { id: string }) {
  const { timezone, venueTimezone } = useCalendarTimezones();
  const router = useRouter();
  const openWindow = useChatStore((s) => s.openWindow);
  const { data: currentStaff } = useCurrentStaff();
  const entityModals = useEntityNavigation();
  const { openEditSession } = useQuickActions();

  // Business logic hooks
  const sessionData = useSessionData({
    sessionId: id,
    enabled: !!id,
  });

  const classId = sessionData.data?.session?.class_id ?? null;
  const adminShiftId = sessionData.data?.session?.admin_shift_id ?? null;
  const siblingScope = classId ? "class" : "admin shift";
  const siblingSessionsQuery = useSessionsWithDetails(
    {
      classId: classId ?? undefined,
      adminShiftId: classId ? undefined : adminShiftId ?? undefined,
      includeInactive: false,
      orderBy: "start_at",
      ascending: true,
    },
    { enabled: !!(classId || adminShiftId) },
  );
  const removeStudentMutation = useRemoveStudentFromSession(true);
  const removeStaffMutation = useRemoveStaffFromSession();
  const removeParentMutation = useRemoveParentFromSession();
  const undoAbsenceMutation = useUndoAbsences();
  const undoStaffAbsenceMutation = useUndoStaffAbsences();
  const updateSessionMutation = useUpdateSession();
  const [undoTarget, setUndoTarget] = useState<UndoTarget | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [pendingSaveData, setPendingSaveData] =
    useState<SessionEditFormData | null>(null);
  const modals = useSessionModals();
  const { toast } = useToast();
  const addStudentMutation = useAddStudentToSession(true);
  const addStaffMutation = useAssignStaffToSession();
  const addParentMutation = useAddParentToSession();
  const [addingParticipant, setAddingParticipant] =
    useState<"Student" | "Staff" | "Parent" | null>(null);

  const handleSessionUpdate = async (data: SessionEditFormData) => {
    if (!id) return;
    try {
      await updateSessionMutation.mutateAsync({ id, data: sessionEditUpdate(data) });
      await sessionData.refresh();
      setIsEditing(false);
      setPendingSaveData(null);
      toast({
        title: "Session updated",
        description: "Session has been updated successfully.",
      });
    } catch (err) {
      console.error("Failed to update session:", err);
      toast({
        title: "Update failed",
        description:
          err instanceof Error
            ? err.message
            : "Failed to update session. Please try again.",
        variant: "destructive",
      });
      throw err;
    }
  };

  const handleSessionFormSubmit = async (data: SessionEditFormData) => {
    setPendingSaveData(data);
  };

  const handleMutationError = (error: unknown) =>
    toast({
      title: "Error",
      description: error instanceof Error ? error.message : "Please try again.",
      variant: "destructive",
    });

  // UI state
  const [activeTab, setActiveTab] = useState("details");
  const meeting = useManualMeetingDetails(id, isManualMeetingType(sessionData.data?.session.type));
  const managedMeeting = meeting.data;

  // Session helpers
  const helpers = useSessionHelpers({
    session: sessionData.data?.session,
    sessionsStudents: sessionData.data?.sessionsStudents || [],
    sessionsStaff: sessionData.data?.sessionsStaff || [],
    tutorLog: sessionData.data?.tutorLog,
    firstClassStaffId: sessionData.firstClassStaffId,
  });

  // Centralized action handlers
  const sessionActions = useSessionActions({
    sessionId: id,
    onLogSession: managedMeeting?.status === 'cancelled' ? undefined : modals.openLogSessionModal,
    onEditTutorLog: modals.openEditTutorLogModal,
    hasTutorLog: helpers.hasTutorLog,
  });

  // Navigation handlers
  const handleOpenSession = (sessionId: string) => {
    modals.reset();
    setIsEditing(false);
    setPendingSaveData(null);
    setUndoTarget(null);
    router.push(`/sessions/${sessionId}`);
  };

  const handleOpenStaff = (staffId: string) => {
    entityModals.openStaff(staffId);
  };

  const handleOpenTopic = (topicId: string) => {
    // Get subject ID from session's subject if available, otherwise from class's subject
    const subjectId = helpers.subject?.id;
    if (subjectId) {
      router.push(`/subjects/${subjectId}/topics/${topicId}`);
    } else {
      // Fallback to old route if subject not available
      router.push(`/topics/${topicId}`);
    }
  };

  const handleOpenFile = (fileId: string) => {
    entityModals.openFilePreview(fileId);
  };

  const handleOpenClass = (classId: string) => {
    router.push(`/classes/${classId}`);
  };

  const handleMessageStudent = async (studentId: string, openInNewPane = false) => {
    try {
      const conversationId = await ensureConversationForRelated(
        studentId,
        "student",
      );
      if (conversationId) {
        if (openInNewPane && requestPane("open", `/messages?conversation=${encodeURIComponent(conversationId)}`)) return;
        openWindow({ conversationId, title: "Student" });
      }
    } catch (error) {
      console.error("Failed to open conversation:", error);
    }
  };

  const handleMessageStaff = async (staffId: string, openInNewPane = false) => {
    try {
      const conversationId = await ensureConversationForRelated(
        staffId,
        "staff",
      );
      if (conversationId) {
        if (openInNewPane && requestPane("open", `/messages?conversation=${encodeURIComponent(conversationId)}`)) return;
        openWindow({ conversationId, title: "Staff" });
      }
    } catch (error) {
      console.error("Failed to open conversation:", error);
    }
  };

  if (sessionData.isLoading) {
    return <AdminLoadingSkeleton />;
  }

  if (!sessionData.data || !sessionData.data.session) {
    return (
      <div className="p-4">
        <div className="flex items-center gap-2 mb-3">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => router.push("/sessions")}
            className="border"
          >
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <h1 className="text-3xl font-bold tracking-tight">
            Session Not Found
          </h1>
        </div>
      </div>
    );
  }

  const {
    session,
    sessionsStudents,
    sessionsStaff,
    tutorLog,
    sessionsParents = [],
  } = sessionData.data;
  const sessionTitle = getSessionTitle(session);

  // Process attendance data
  const actualStudentAttendance = buildStudentAttendanceMap(tutorLog);
  const actualStaffAttendance = buildStaffAttendanceMap(tutorLog);

  // Process students and staff data
  const studentsData = processSessionStudents(
    sessionsStudents,
    actualStudentAttendance,
    helpers.hasTutorLog,
  );
  const staffData = processSessionStaff(
    sessionsStaff,
    actualStaffAttendance,
    helpers.hasTutorLog,
    tutorLog?.created_by ?? undefined,
  );

  const sessionShortName = getShortSessionName(session);
  const siblingSessions = siblingSessionsQuery.data?.sessions ?? [];
  const selectedSiblingSession =
    siblingSessions.find((row) => row.id === id) ?? null;
  const { previous: previousSiblingSession, next: nextSiblingSession } =
    getAdjacentSessionSiblings(siblingSessions, id);
  const allowAbsenceLogging = Boolean(
    session.class_id || session.admin_shift_id,
  );
  const meetingMode = session.type !== "CLASS";
  const adminMeetingMode = session.type === "ADMIN_MEETING";
  const historicalMeetingComplete = helpers.hasTutorLog && isManualMeetingType(session.type);
  const meetingClosed = managedMeeting?.status === 'cancelled' || managedMeeting?.status === 'complete';
  const meetingLoading = isManualMeetingType(session.type) && meeting.isPending;
  const allowAddParticipants = !helpers.hasTutorLog && !meetingClosed;
  const parentsData = sessionsParents.flatMap((row) =>
    row.parent ? [{ parent: row.parent, sessionsParentsId: row.id }] : [],
  );
  // Class candidates exclude all assignment IDs, including rows whose person did not join.
  const existingStudentIds = meetingMode
    ? studentsData.map(({ student }) => student.id)
    : sessionsStudents.map((row) => row.student_id).filter((id): id is string => !!id);
  const existingStaffIds = meetingMode
    ? staffData.map(({ staff }) => staff.id)
    : sessionsStaff.map((row) => row.staff_id).filter((id): id is string => !!id);

  const undoSessionMembership = (undoId: string) => ({
    label: "Undo",
    onClick: () => {
      void sessionsApi.undoStudentSessionMembership(undoId).then(async () => {
        await sessionData.refresh();
        toast({ title: "Session change undone" });
      }).catch(handleMutationError);
    },
  });
  const saveParticipant = async (
    save: () => Promise<unknown>,
    kind: NonNullable<typeof addingParticipant>,
    person: { first_name: string | null; last_name: string | null },
  ) => {
    setAddingParticipant(kind);
    try {
      const undoId = await save();
      await sessionData.refresh();
      if (managedMeeting) refreshMeetingInvitations();
      toast({
        title: `${kind} added`,
        action: typeof undoId === "string" ? undoSessionMembership(undoId) : undefined,
        description:
          `${person.first_name ?? ""} ${person.last_name ?? ""}`.trim(),
      });
    } catch (error) {
      toast({
        title: `Failed to add ${kind.toLowerCase()}`,
        description:
          error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
      if (!meetingMode) throw error;
    } finally {
      setAddingParticipant(null);
    }
  };
  const addStudent = (student: Tables<"students">) =>
    saveParticipant(
      () =>
        addStudentMutation.mutateAsync({
          sessionId: id,
          studentId: student.id,
        }),
      "Student",
      student,
    );
  const addStaff = (staff: Tables<"staff">) =>
    saveParticipant(
      () =>
        addStaffMutation.mutateAsync({
          sessionId: id,
          staffId: staff.id,
          type:
            session.type === "CHECK_IN"
              ? defaultCheckInSessionsStaffType(
                  studentsData.length > 0 || parentsData.length > 0,
                )
              : "MAIN_TUTOR",
        }),
      "Staff",
      staff,
    );
  const addParent = (parent: Tables<"parents">) =>
    saveParticipant(
      () =>
        addParentMutation.mutateAsync({ sessionId: id, parentId: parent.id }),
      "Parent",
      parent,
    );

  const refreshMeetingInvitations = () => {
    void updateManualMeeting(id, { action: 'sync' }).then(() => meeting.refetch()).catch(() => {
      toast({ title: 'Could not refresh meeting invitations', variant: 'destructive' });
    });
  };

  return (
    <div className={isEditing ? "flex min-w-0 min-h-0 flex-1 flex-col overflow-hidden [--detail-page-gutter:1rem]" : "min-w-0 flex-1 overflow-y-auto px-4 pb-4 [--detail-page-gutter:1rem]"}>
      <div className={isEditing ? "min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden px-4 pb-4" : "contents"}>
      <div className={insetAdminPageHeaderClass} data-admin-page-header>
        <PrimaryEntityBreadcrumb label={sessionTitle || undefined} />

        <IssuePill entityType="session" entityId={id} enabled />

        <FormResponseCommands record={{ type: "session", id: session.id, title: sessionTitle }} />
        <ActionsMenu
          type="session"
          onEditDetails={meetingClosed || meetingLoading ? undefined : () => openEditSession(id)}
          entityId={session.id}
          copyTagDisplayText={sessionTitle || session.id}
          {...sessionActions}
          sessionType={session.type}
          sessionStudents={studentsData.map(
            (d: {
              student: { id: string; first_name: string; last_name: string };
            }) => ({
              id: d.student.id,
              name: `${d.student.first_name} ${d.student.last_name}`,
            }),
          )}
          onSendBookingConfirmation={managedMeeting || meetingLoading ? undefined : modals.openBookingConfirmationDialog}
        />
      </div>

      {/* Sections */}
      <SegmentedTabPanel
        value={activeTab}
        onValueChange={setActiveTab}
        className={isEditing ? "space-y-6 flex-1" : "space-y-6"}
        options={[{ value: "details", label: "Details" }, { value: "activity", label: "Activity" }]}
      >


        {(activeTab === "details" || isEditing) && (
          <div className={activeTab === "details" ? "space-y-6" : "hidden"}>
        {managedMeeting && <ManualMeetingPanel sessionId={id} details={managedMeeting} onChanged={sessionData.refresh} />}
        {!managedMeeting && historicalMeetingComplete && <p className="text-sm text-muted-foreground">Complete</p>}
        <SessionDetailsTab
            key={`session-details-${id}-${isEditing}`}
            session={session}
            dayNavigation={
              classId || adminShiftId ? (
                <div className="flex flex-wrap items-center gap-1">
                  {previousSiblingSession ? (
                    <Button
                      variant="outline"
                      size="icon"
                      className="h-10 w-14 flex-col gap-0.5 py-1"
                      onClick={() => handleOpenSession(previousSiblingSession.id)}
                      aria-label={`Previous session in ${siblingScope}`}
                      title={`Previous session: ${getSessionNavigationLabel(previousSiblingSession, timezone)}`}
                    >
                      <ChevronLeft className="h-4 w-4" />
                      <span className="text-[10px] font-normal leading-none text-muted-foreground">
                        {formatSessionNavigationDate(
                          previousSiblingSession.start_at, timezone,
                        )}
                      </span>
                    </Button>
                  ) : null}
                  <div className="min-w-0">
                    <SessionSelect<Tables<"sessions">>
                      items={siblingSessions}
                      value={selectedSiblingSession}
                      onValueChange={(selectedSession) => {
                        if (selectedSession)
                          handleOpenSession(selectedSession.id);
                      }}
                      getItemId={(classSession) => classSession.id}
                      getItemLabel={(item) => getSessionNavigationLabel(item, timezone)}
                      timezone={timezone}
                      venueTimezone={venueTimezone}
                      emptyMessage={`No ${siblingScope} sessions found.`}
                      loading={siblingSessionsQuery.isLoading}
                      disabled={
                        siblingSessionsQuery.isLoading ||
                        siblingSessions.length === 0
                      }
                      align="end"
                      trigger={
                        <SearchableSelectFieldTrigger
                          className="h-10 max-w-full px-2 text-sm"
                          aria-label={`Select ${siblingScope} session`}
                        >
                          {session.start_at
                            ? formatSessionLongDate(session.start_at, timezone)
                            : "—"}
                        </SearchableSelectFieldTrigger>
                      }
                    />
                  </div>
                  {nextSiblingSession ? (
                    <Button
                      variant="outline"
                      size="icon"
                      className="h-10 w-14 flex-col gap-0.5 py-1"
                      onClick={() => handleOpenSession(nextSiblingSession.id)}
                      aria-label={`Next session in ${siblingScope}`}
                      title={`Next session: ${getSessionNavigationLabel(nextSiblingSession, timezone)}`}
                    >
                      <ChevronRight className="h-4 w-4" />
                      <span className="text-[10px] font-normal leading-none text-muted-foreground">
                        {formatSessionNavigationDate(nextSiblingSession.start_at, timezone)}
                      </span>
                    </Button>
                  ) : null}
                </div>
              ) : null
            }
            showAbsenceEffects
            studentsData={studentsData}
            staffData={staffData}
            tutorLog={tutorLog}
            allTopics={sessionData.allTopics}
            sessionId={id}
            isSessionInPast={helpers.isSessionInPast}
            currentStaff={currentStaff ?? null}
            onOpenSession={handleOpenSession}
            onOpenStudent={entityModals.openStudent}
            onOpenStaff={handleOpenStaff}
            onOpenParent={entityModals.openParent}
            onOpenClass={handleOpenClass}
            onOpenAdminShift={entityModals.openAdminShift}
            onMessageStudent={handleMessageStudent}
            onMessageStaff={handleMessageStaff}
            onOpenTopic={handleOpenTopic}
            onOpenFile={handleOpenFile}
            onLogAbsenceStudent={
              currentStaff && allowAbsenceLogging
                ? modals.openLogStudentAbsenceDialog
                : undefined
            }
            onLogAbsenceStaff={
              currentStaff && allowAbsenceLogging
                ? modals.openLogStaffAbsenceDialog
                : undefined
            }
            onRemoveParentFromSession={(parentId, parentName) =>
              modals.openRemoveFromSessionDialog({
                entityType: "parent",
                entityId: parentId,
                entityName: parentName,
              })
            }
            onRemoveStudentFromSession={(studentId, studentName) =>
              modals.openRemoveFromSessionDialog({
                entityType: "student",
                entityId: studentId,
                entityName: studentName,
              })
            }
            onRemoveStaffFromSession={(staffId, staffName) =>
              modals.openRemoveFromSessionDialog({
                entityType: "staff",
                entityId: staffId,
                entityName: staffName,
              })
            }
            meetingMode={meetingMode}
            adminMeetingMode={adminMeetingMode}
            parentsData={parentsData}
            isEditing={isEditing}
            onEdit={meetingClosed || meetingLoading ? undefined : managedMeeting ? () => openEditSession(id) : () => setIsEditing(true)}
            onCancelEdit={() => setIsEditing(false)}
            onSubmit={handleSessionFormSubmit}
            isUpdating={updateSessionMutation.isPending || addingParticipant !== null}
            addingParticipant={addingParticipant ?? undefined}
            onUndoLogAbsenceStudent={
              allowAbsenceLogging
                ? (payload) => {
                    type SessionsStudentRowWithId = {
                      sessions_students_id?: string;
                      id?: string;
                      rescheduled_session?: { session?: unknown };
                    };
                    const sourceRow = (
                      sessionsStudents as SessionsStudentRowWithId[]
                    ).find(
                      (row) =>
                        (row.sessions_students_id || row.id) ===
                        payload.sessionsStudentsId,
                    );
                    const rescheduledSession =
                      sourceRow?.rescheduled_session?.session;

                    setUndoTarget({
                      entityType: "student",
                      studentId: payload.studentId,
                      studentName: payload.studentName,
                      sessionsStudentsId: payload.sessionsStudentsId,
                      action: payload.action,
                      rescheduledSessionTitle: rescheduledSession
                        ? getShortSessionName(rescheduledSession)
                        : undefined,
                    });
                  }
                : undefined
            }
            onUndoLogAbsenceStaff={
              allowAbsenceLogging
                ? (payload) => {
                    setUndoTarget({
                      entityType: "staff",
                      staffId: payload.staffId,
                      staffName: payload.staffName,
                      sessionsStaffId: payload.sessionsStaffId,
                      action: payload.action,
                      swappedStaffName: payload.swappedStaffName,
                    });
                  }
                : undefined
            }
            existingStudentIds={existingStudentIds}
            existingStaffIds={existingStaffIds}
            onAddStudentToSession={allowAddParticipants && !adminMeetingMode ? addStudent : undefined}
            onAddStaffToSession={allowAddParticipants ? addStaff : undefined}
            onMeetingAddParent={
              allowAddParticipants && meetingMode && !adminMeetingMode ? addParent : undefined
            }
          />
          {meetingMode && <SessionFiles sessionId={id} />}
          </div>
        )}

        <SegmentedTabPanelContent
          when="activity"
          activeTab={activeTab}
          className="space-y-6"
        >
          <SessionActivityTab sessionId={id} isOpen={true} />
        </SegmentedTabPanelContent>
      </SegmentedTabPanel>
      </div>

      {isEditing && activeTab === "details" && (
        <div className="z-10 flex shrink-0 justify-end gap-2 border-t bg-background px-4 py-4">
          <Button
            variant="outline"
            disabled={updateSessionMutation.isPending}
            onClick={() => setIsEditing(false)}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            form="session-edit-form"
            disabled={updateSessionMutation.isPending}
          >
            Save Changes
          </Button>
        </div>
      )}
      {/* Save confirmation dialog */}
      <AlertDialog
        open={!!pendingSaveData}
        onOpenChange={(open) => !open && setPendingSaveData(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Save session changes?</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to save these changes to the session? This
              will update the session type, date, time, subject, and/or class.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={async (e) => {
                e.preventDefault();
                if (pendingSaveData) {
                  await handleSessionUpdate(pendingSaveData).catch(
                    () => undefined,
                  );
                }
              }}
              disabled={updateSessionMutation.isPending}
            >
              {updateSessionMutation.isPending && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              Save changes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Edit Tutor Log Modal */}
      {tutorLog?.id && modals.isEditTutorLogModalOpen && (
        <EditTutorLogDialog
          tutorLogId={tutorLog.id}
          isOpen={modals.isEditTutorLogModalOpen}
          onClose={async () => {
            modals.closeEditTutorLogModal();
            if (id) {
              await sessionData.refresh();
            }
          }}
          onTutorLogUpdated={async () => {
            if (id) {
              await sessionData.refresh();
            }
          }}
        />
      )}

      {modals.removeFromSessionTarget && (
        <RemoveFromSessionConfirmDialog
          isOpen={modals.isRemoveFromSessionDialogOpen}
          entityType={modals.removeFromSessionTarget.entityType}
          entityName={modals.removeFromSessionTarget.entityName}
          sessionTitle={sessionTitle}
          isPending={
            removeStudentMutation.isPending ||
            removeStaffMutation.isPending ||
            removeParentMutation.isPending
          }
          onCancel={modals.closeRemoveFromSessionDialog}
          onConfirm={async () => {
            if (!id || !modals.removeFromSessionTarget) return;
            const target = modals.removeFromSessionTarget;
            try {
              let undoId: string | void | null = null;
              if (target.entityType === "student") {
                undoId = await removeStudentMutation.mutateAsync({
                  sessionId: id,
                  studentId: target.entityId,
                });
              } else if (target.entityType === "staff") {
                await removeStaffMutation.mutateAsync({
                  sessionId: id,
                  staffId: target.entityId,
                });
              } else {
                await removeParentMutation.mutateAsync({
                  sessionId: id,
                  parentId: target.entityId,
                });
              }
              await sessionData.refresh();
              if (managedMeeting) refreshMeetingInvitations();
              modals.closeRemoveFromSessionDialog();
              toast({
                title: `${target.entityType === "student" ? "Student" : target.entityType === "staff" ? "Staff" : "Parent"} removed`,
                description: `${target.entityName} removed from session.`,
                action: undoId ? undoSessionMembership(undoId) : undefined,
              });
            } catch (error) {
              handleMutationError(error);
            }
          }}
        />
      )}

      {undoTarget && currentStaff && (
        <UndoLogAbsenceConfirmDialog
          isOpen={!!undoTarget}
          title="Undo logged absence?"
          description={
            undoTarget.entityType === "student"
              ? `Mark ${undoTarget.studentName} as attending ${sessionShortName}?`
              : `Mark ${undoTarget.staffName} as attending ${sessionShortName}?`
          }
          secondaryDescription={
            undoTarget.entityType === "student" &&
            undoTarget.action === "reschedule" &&
            undoTarget.rescheduledSessionTitle
              ? `This will remove them from the rescheduled session ${undoTarget.rescheduledSessionTitle}.`
              : undoTarget.entityType === "staff" &&
                  undoTarget.action === "swap" &&
                  undoTarget.swappedStaffName
                ? `This will remove replacement staff ${undoTarget.swappedStaffName} from this session.`
                : undefined
          }
          confirmLabel="Undo Log Absence"
          isPending={
            undoAbsenceMutation.isPending || undoStaffAbsenceMutation.isPending
          }
          onCancel={() => setUndoTarget(null)}
          onConfirm={async () => {
            try {
              if (undoTarget.entityType === "student") {
                const result = await undoAbsenceMutation.mutateAsync({
                  staffId: currentStaff.id,
                  operations: [
                    {
                      student_id: undoTarget.studentId,
                      original_sessions_students_id:
                        undoTarget.sessionsStudentsId,
                      action: undoTarget.action,
                    },
                  ],
                });

                if (!result.success) {
                  toast({
                    title: "Error",
                    description: result.error || "Failed to undo absence",
                    variant: "destructive",
                  });
                  return;
                }
              } else {
                const result = await undoStaffAbsenceMutation.mutateAsync({
                  staffId: currentStaff.id,
                  operations: [
                    {
                      staff_id: undoTarget.staffId,
                      original_sessions_staff_id: undoTarget.sessionsStaffId,
                      action: undoTarget.action,
                    },
                  ],
                });

                if (!result.success) {
                  toast({
                    title: "Error",
                    description: result.error || "Failed to undo staff absence",
                    variant: "destructive",
                  });
                  return;
                }
              }

              await sessionData.refresh();
              if (managedMeeting) refreshMeetingInvitations();
              setUndoTarget(null);
              toast({
                title: "Absence undone",
                description: "Attendance has been restored for this session.",
              });
            } catch (error) {
              const message =
                error instanceof Error
                  ? error.message
                  : "Failed to undo absence";
              toast({
                title: "Error",
                description: message,
                variant: "destructive",
              });
            }
          }}
        />
      )}

      {currentStaff &&
        modals.isLogStudentAbsenceDialogOpen &&
        modals.selectedStudentForAbsence && (
          <LogAbsenceDialog
            key={`${id}-${modals.selectedStudentForAbsence}`}
            isOpen
            onClose={async () => {
              modals.closeLogStudentAbsenceDialog();
              await sessionData.refresh();
              if (managedMeeting) refreshMeetingInvitations();
            }}
            staffId={currentStaff.id}
            initialStudentId={modals.selectedStudentForAbsence}
            initialSessionId={id}
            allowPastSessions
          />
        )}
      {currentStaff &&
        modals.isLogStaffAbsenceDialogOpen &&
        modals.selectedStaffForAbsence && (
          <LogStaffAbsenceDialog
            key={`${id}-${modals.selectedStaffForAbsence}`}
            isOpen
            onClose={async () => {
              modals.closeLogStaffAbsenceDialog();
              await sessionData.refresh();
              if (managedMeeting) refreshMeetingInvitations();
            }}
            staffId={currentStaff.id}
            initialStaffId={modals.selectedStaffForAbsence}
            initialSessionId={id}
            allowPastSessions
          />
        )}

      {/* Log Session Modal */}
      {currentStaff && (
        <LogSessionModal
          isOpen={modals.isLogSessionModalOpen}
          onClose={async () => {
            modals.closeLogSessionModal();
            await sessionData.refresh();
          }}
          currentStaffId={currentStaff.id}
          adminMode={true}
          initialSessionId={id}
          initialStaffId={helpers.getFirstStaffForLogging()}
          initialSessionKind={
            sessionData.data?.session?.type !== "CLASS" ? "meeting" : "class"
          }
        />
      )}

      {/* Booking Confirmation Dialog */}
      {!managedMeeting && modals.selectedStudentForBookingConfirmation && (
        <SendBookingConfirmationDialog
          isOpen={modals.isBookingConfirmationDialogOpen}
          onClose={modals.closeBookingConfirmationDialog}
          sessionId={id}
          studentId={modals.selectedStudentForBookingConfirmation}
        />
      )}
    </div>


  );
}
