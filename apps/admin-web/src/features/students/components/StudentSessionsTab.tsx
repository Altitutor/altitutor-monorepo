'use client';

import { useState, useCallback } from 'react';
import type { Tables } from '@altitutor/shared';
import { useToast } from '@altitutor/ui';
import { SessionsTable, UndoLogAbsenceConfirmDialog, RemoveFromSessionConfirmDialog } from '@/features/sessions/components';
import { useCurrentStaff } from '@/shared/hooks';
import { useUndoAbsences } from '@/features/sessions/hooks/useAbsences';
import { useRemoveStudentFromSession } from '@/features/sessions/hooks/useSessionsQuery';
import { useQueryClient } from '@tanstack/react-query';
import { sessionsApi } from '@/features/sessions/api/sessions';
import { sessionsKeys } from '@/features/sessions/hooks/useSessionsQuery';
import { useEntityNavigation } from '@/shared/contexts/EntityNavigation';

type StudentUndoTarget = {
  entityType: 'student';
  studentId: string;
  studentName: string;
  sessionsStudentsId: string;
  action: 'credit' | 'reschedule';
  rescheduledSessionTitle?: string;
  sessionShortName: string;
};

type RemoveFromSessionTarget = {
  sessionId: string;
  entityType: 'student';
  entityId: string;
  entityName: string;
  sessionTitle: string;
};

interface StudentSessionsTabProps {
  student: Tables<'students'>;
  onOpenSession?: (sessionId: string) => void;
}

export function StudentSessionsTab({ student, onOpenSession }: StudentSessionsTabProps) {
  const [viewMode, setViewMode] = useState<'table' | 'calendar'>('calendar');
  const [undoTarget, setUndoTarget] = useState<StudentUndoTarget | null>(null);
  const [removeFromSessionTarget, setRemoveFromSessionTarget] = useState<RemoveFromSessionTarget | null>(null);
  const { toast } = useToast();
  const { data: currentStaff } = useCurrentStaff();
  const undoAbsenceMutation = useUndoAbsences();
  const removeStudentMutation = useRemoveStudentFromSession(true);
  const queryClient = useQueryClient();
  const entityModals = useEntityNavigation();

  const handleOpenSession = useCallback((sessionId: string) => {
    if (onOpenSession) {
      onOpenSession(sessionId);
    } else {
      entityModals.openSession(sessionId);
    }
  }, [entityModals, onOpenSession]);

  const handleOpenStaff = useCallback((staffId: string) => {
    entityModals.openStaff(staffId);
  }, [entityModals]);

  const handleUndoLogAbsenceStudent = useCallback((payload: {
    studentId: string;
    studentName: string;
    sessionsStudentsId: string;
    action: 'credit' | 'reschedule';
    rescheduledSessionTitle?: string;
    sessionShortName: string;
  }) => {
    setUndoTarget({
      entityType: 'student',
      studentId: payload.studentId,
      studentName: payload.studentName,
      sessionsStudentsId: payload.sessionsStudentsId,
      action: payload.action,
      rescheduledSessionTitle: payload.rescheduledSessionTitle,
      sessionShortName: payload.sessionShortName,
    });
  }, []);

  const handleRemoveStudentFromSession = useCallback((sessionId: string, studentId: string, studentName: string, sessionShortName?: string) => {
    setRemoveFromSessionTarget({
      sessionId,
      entityType: 'student',
      entityId: studentId,
      entityName: studentName,
      sessionTitle: sessionShortName ?? 'session',
    });
  }, []);

  return (
    <div className="h-full min-h-0 flex flex-col space-y-4">
      <div className="flex-1 min-h-0 overflow-hidden">
        <SessionsTable
          renderMode={viewMode}
          toolbarView={{
            value: viewMode,
            options: [
            { value: 'table', label: 'Table' },
            { value: 'calendar', label: 'Calendar' },
          ],
            onChange: (next) => {
              if (next === "table" || next === 'calendar') setViewMode(next)},
            onPresetApply: (settings) => {
              if (settings.layout === 'table' || settings.layout === "calendar")
                setViewMode(settings.layout);
            },
          }}
          studentId={student.id}
            onOpenSession={handleOpenSession}
            onOpenStaff={handleOpenStaff}
            hideStudentFilter={true}
            skipUrlSync={true}
            fillHeight={true}
            attendanceView="student"
            onUndoLogAbsenceStudent={handleUndoLogAbsenceStudent}
            onRemoveStudentFromSession={handleRemoveStudentFromSession}
          />
        </div>

      {undoTarget && currentStaff && (
        <UndoLogAbsenceConfirmDialog
          isOpen={!!undoTarget}
          title="Undo logged absence?"
          description={`Mark ${undoTarget.studentName} as attending ${undoTarget.sessionShortName}?`}
          secondaryDescription={
            undoTarget.action === "reschedule" &&
            undoTarget.rescheduledSessionTitle
              ? `This will remove them from the rescheduled session ${undoTarget.rescheduledSessionTitle}.`
              : undefined
          }
          confirmLabel="Undo Log Absence"
          isPending={undoAbsenceMutation.isPending}
          onCancel={() => setUndoTarget(null)}
          onConfirm={async () => {
            try {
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
              await queryClient.invalidateQueries({
                queryKey: sessionsKeys.all,
              });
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

      {removeFromSessionTarget && (
        <RemoveFromSessionConfirmDialog
          isOpen={!!removeFromSessionTarget}
          entityType={removeFromSessionTarget.entityType}
          entityName={removeFromSessionTarget.entityName}
          sessionTitle={removeFromSessionTarget.sessionTitle}
          isPending={removeStudentMutation.isPending}
          onCancel={() => setRemoveFromSessionTarget(null)}
          onConfirm={async () => {
            if (!removeFromSessionTarget) return;
            const target = removeFromSessionTarget;
            try {
              const undoId = await removeStudentMutation.mutateAsync({
                sessionId: target.sessionId,
                studentId: target.entityId,
              });
              setRemoveFromSessionTarget(null);
              toast({
                title: "Student removed",
                description: `${target.entityName} removed from session.`,
                action: undoId ? {
                  label: "Undo",
                  onClick: () => {
                    void sessionsApi.undoStudentSessionMembership(undoId).then(async () => {
                      await queryClient.invalidateQueries({ queryKey: sessionsKeys.all });
                      toast({ title: "Session change undone" });
                    }).catch((error: unknown) => {
                      toast({ title: "Could not undo session change", description: error instanceof Error ? error.message : undefined, variant: "destructive" });
                    });
                  },
                } : undefined,
              });
            } catch (error) {
              const message =
                error instanceof Error
                  ? error.message
                  : "Failed to remove student";
              toast({
                title: "Error",
                description: message,
                variant: "destructive",
              });
            }
          }}
        />
      )}
    </div>
  );
}
