'use client';

import type { EntityReference } from "@/shared/utils/entityReference";
import React, { createContext, useContext, useState, useCallback } from 'react';

/** Minimal person fields for pre-filling the check-in booking modal */
export type CheckInModalPrefill = {
  staff?: Array<{ id: string; first_name?: string | null; last_name?: string | null }>;
  students?: Array<{ id: string; first_name?: string | null; last_name?: string | null }>;
  parents?: Array<{ id: string; first_name?: string | null; last_name?: string | null }>;
};

export type CheckInSessionType = 'CHECK_IN' | 'ADMIN_MEETING';

export type BookingSessionType =
  | 'DRAFTING' | 'TRIAL_SESSION' | 'SUBSIDY_INTERVIEW' | 'STAFF_INTERVIEW';

export type BookingModalPrefill = {
  initialStudentId?: string;
  initialParent?: NonNullable<CheckInModalPrefill['parents']>[number];
  createNewStudent?: {
    phone: string;
    phoneOwner: 'student' | 'parent';
  };
  initialStaffPhone?: string;
};

interface QuickActionsContextType {
  editSessionId: string | null;
  openEditSession: (id: string) => void;
  closeEditSession: () => void;
  emailRecipient: string | null;
  openPersonEmail: (recipient: string) => void;
  closePersonEmail: () => void;
  isTutorLogModalOpen: boolean;
  isLogAbsenceDialogOpen: boolean;
  isLogStaffAbsenceDialogOpen: boolean;
  isAnnouncementsModalOpen: boolean;
  announcementStudentIds: string[];
  announcementStaffIds: string[];
  isCreateTaskDialogOpen: boolean;
  isCreateIssueDialogOpen: boolean;
  isCreateProjectDialogOpen: boolean;
  bookingSessionType: BookingSessionType | null;
  isBookingModalOpen: boolean;
  bookingPrefill: BookingModalPrefill | null;
  isCheckInModalOpen: boolean;
  checkInSessionType: CheckInSessionType;
  checkInPrefill: CheckInModalPrefill | null;
  openTutorLogModal: () => void;
  closeTutorLogModal: () => void;
  openLogAbsenceDialog: () => void;
  closeLogAbsenceDialog: () => void;
  openLogStaffAbsenceDialog: () => void;
  closeLogStaffAbsenceDialog: () => void;
  openAnnouncementsModal: (studentIds?: string[], staffIds?: string[]) => void;
  closeAnnouncementsModal: () => void;
  taskReference: EntityReference | null;
  taskRequiresAssignee: boolean;
  issueReference: EntityReference | null;
  openCreateTaskDialog: (reference?: EntityReference, options?: { requireAssignee?: boolean }) => void;
  closeCreateTaskDialog: () => void;
  openCreateIssueDialog: (reference?: EntityReference) => void;
  closeCreateIssueDialog: () => void;
  openCreateProjectDialog: () => void;
  closeCreateProjectDialog: () => void;
  openBookingModal: (sessionType: BookingSessionType, prefill?: BookingModalPrefill | null) => void;
  closeBookingModal: () => void;
  /** Open global check-in/admin-meeting modal; optional prefill for staff/students/parents */
  openCheckInModal: (prefill?: CheckInModalPrefill | null, sessionType?: CheckInSessionType) => void;
  closeCheckInModal: () => void;
}

export const QuickActionsContext = createContext<QuickActionsContextType | undefined>(undefined);

export function QuickActionsProvider({ children }: { children: React.ReactNode }) {
  const [editSessionId, setEditSessionId] = useState<string | null>(null);
  const [emailRecipient, setEmailRecipient] = useState<string | null>(null);
  const closeEditSession = useCallback(() => setEditSessionId(null), []);
  const closePersonEmail = useCallback(() => setEmailRecipient(null), []);
  const [taskRequiresAssignee, setTaskRequiresAssignee] = useState(false);
  const [taskReference, setTaskReference] = useState<EntityReference | null>(
    null,
  );
  const [issueReference, setIssueReference] = useState<EntityReference | null>(
    null,
  );
  const [isTutorLogModalOpen, setIsTutorLogModalOpen] = useState(false);
  const [isLogAbsenceDialogOpen, setIsLogAbsenceDialogOpen] = useState(false);
  const [isLogStaffAbsenceDialogOpen, setIsLogStaffAbsenceDialogOpen] = useState(false);
  const [announcementStudentIds, setAnnouncementStudentIds] = useState<string[]>([]);
  const [announcementStaffIds, setAnnouncementStaffIds] = useState<string[]>([]);
  const [isAnnouncementsModalOpen, setIsAnnouncementsModalOpen] = useState(false);
  const [isCreateTaskDialogOpen, setIsCreateTaskDialogOpen] = useState(false);
  const [isCreateIssueDialogOpen, setIsCreateIssueDialogOpen] = useState(false);
  const [isCreateProjectDialogOpen, setIsCreateProjectDialogOpen] = useState(false);
  const [bookingSessionType, setBookingSessionType] = useState<BookingSessionType | null>(null);
  const [isBookingModalOpen, setIsBookingModalOpen] = useState(false);
  const [bookingPrefill, setBookingPrefill] = useState<BookingModalPrefill | null>(null);
  const [isCheckInModalOpen, setIsCheckInModalOpen] = useState(false);
  const [checkInSessionType, setCheckInSessionType] = useState<CheckInSessionType>('CHECK_IN');
  const [checkInPrefill, setCheckInPrefill] = useState<CheckInModalPrefill | null>(null);

  const openTutorLogModal = useCallback(() => {
    setIsTutorLogModalOpen(true);
  }, []);

  const closeTutorLogModal = useCallback(() => {
    setIsTutorLogModalOpen(false);
  }, []);

  const openLogAbsenceDialog = useCallback(() => {
    setIsLogAbsenceDialogOpen(true);
  }, []);

  const closeLogAbsenceDialog = useCallback(() => {
    setIsLogAbsenceDialogOpen(false);
  }, []);

  const openLogStaffAbsenceDialog = useCallback(() => {
    setIsLogStaffAbsenceDialogOpen(true);
  }, []);

  const closeLogStaffAbsenceDialog = useCallback(() => {
    setIsLogStaffAbsenceDialogOpen(false);
  }, []);

  const openAnnouncementsModal = useCallback((studentIds: string[] = [], staffIds: string[] = []) => {
    setAnnouncementStudentIds(studentIds);
    setAnnouncementStaffIds(staffIds);
    setIsAnnouncementsModalOpen(true);
  }, []);

  const closeAnnouncementsModal = useCallback(() => {
    setIsAnnouncementsModalOpen(false);
    setAnnouncementStudentIds([]);
    setAnnouncementStaffIds([]);
  }, []);

  const openCreateTaskDialog = useCallback((reference?: EntityReference, options?: { requireAssignee?: boolean }) => {
    setTaskRequiresAssignee(Boolean(options?.requireAssignee));
    setTaskReference(reference ?? null);
    setIsCreateTaskDialogOpen(true);
  }, []);

  const closeCreateTaskDialog = useCallback(() => {
    setIsCreateTaskDialogOpen(false);
  }, []);

  const openCreateIssueDialog = useCallback((reference?: EntityReference) => {
    setIssueReference(reference ?? null);
    setIsCreateIssueDialogOpen(true);
  }, []);

  const closeCreateIssueDialog = useCallback(() => {
    setIsCreateIssueDialogOpen(false);
  }, []);

  const openCreateProjectDialog = useCallback(() => {
    setIsCreateProjectDialogOpen(true);
  }, []);

  const closeCreateProjectDialog = useCallback(() => {
    setIsCreateProjectDialogOpen(false);
  }, []);

  const openBookingModal = useCallback((
    sessionType: BookingSessionType,
    prefill?: BookingModalPrefill | null
  ) => {
    setBookingPrefill(prefill ?? null);
    setBookingSessionType(sessionType);
    setIsBookingModalOpen(true);
  }, []);

  const closeBookingModal = useCallback(() => {
    setIsBookingModalOpen(false);
    setBookingSessionType(null);
    setBookingPrefill(null);
  }, []);

  const openCheckInModal = useCallback(
    (prefill?: CheckInModalPrefill | null, sessionType: CheckInSessionType = 'CHECK_IN') => {
    setCheckInPrefill(prefill ?? null);
    setCheckInSessionType(sessionType);
    setIsCheckInModalOpen(true);
    },
    []
  );

  const closeCheckInModal = useCallback(() => {
    setIsCheckInModalOpen(false);
    setCheckInSessionType('CHECK_IN');
    setCheckInPrefill(null);
  }, []);

  return (
    <QuickActionsContext.Provider
      value={{
        editSessionId,
        openEditSession: setEditSessionId,
        closeEditSession,
        emailRecipient,
        openPersonEmail: setEmailRecipient,
        closePersonEmail,
        taskReference,
        taskRequiresAssignee,
        issueReference,
        isTutorLogModalOpen,
        isLogAbsenceDialogOpen,
        isLogStaffAbsenceDialogOpen,
        isAnnouncementsModalOpen,
        announcementStudentIds,
        announcementStaffIds,
        isCreateTaskDialogOpen,
        isCreateIssueDialogOpen,
        isCreateProjectDialogOpen,
        bookingSessionType,
        isBookingModalOpen,
        bookingPrefill,
        isCheckInModalOpen,
        checkInSessionType,
        checkInPrefill,
        openTutorLogModal,
        closeTutorLogModal,
        openLogAbsenceDialog,
        closeLogAbsenceDialog,
        openLogStaffAbsenceDialog,
        closeLogStaffAbsenceDialog,
        openAnnouncementsModal,
        closeAnnouncementsModal,
        openCreateTaskDialog,
        closeCreateTaskDialog,
        openCreateIssueDialog,
        closeCreateIssueDialog,
        openCreateProjectDialog,
        closeCreateProjectDialog,
        openBookingModal,
        closeBookingModal,
        openCheckInModal,
        closeCheckInModal,
      }}
    >
      {children}
    </QuickActionsContext.Provider>
  );
}

export function useQuickActions() {
  const context = useContext(QuickActionsContext);
  if (context === undefined) {
    throw new Error('useQuickActions must be used within a QuickActionsProvider');
  }
  return context;
}
