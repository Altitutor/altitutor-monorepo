import { useState, useCallback } from 'react';
import type { Tables } from '@altitutor/shared';
import { useToast } from '@altitutor/ui';
import { upcomingStaffAssignmentStart } from '../utils/enrollmentStartDates';
import type { AssignStaffContext } from '../types/enrollment';

interface UseAssignStaffFlowProps {
  isOpen: boolean;
  context: AssignStaffContext;
  onAssign: (params: {
    staffId: string;
    classId: string;
    assignedAt: Date;
    currentStaffId: string;
  }) => Promise<void>;
  currentStaffId: string;
  staff?: Tables<'staff'>;
  classData?: Tables<'classes'>;
  selectedStaffIds: string[];
  selectedClassIds: string[];
  assignmentDate: string;
  selectIncompleteTargets: (targetIds: string[]) => void;
  onClose: () => void;
}

export function useAssignStaffFlow({
  isOpen: _isOpen,
  context,
  onAssign,
  currentStaffId,
  staff,
  classData,
  selectedStaffIds,
  selectedClassIds,
  assignmentDate,
  selectIncompleteTargets,
  onClose,
}: UseAssignStaffFlowProps) {
  const { toast } = useToast();
  const [isAssigning, setIsAssigning] = useState(false);

  const handleConfirm = useCallback(async () => {
    const assignedAt = upcomingStaffAssignmentStart(assignmentDate);
    if (!assignedAt) return;

    const assignments = context === 'staff'
      ? (staff ? selectedClassIds.map(classId => ({ staffId: staff.id, classId, targetId: classId })) : [])
      : (classData ? selectedStaffIds.map(staffId => ({ staffId, classId: classData.id, targetId: staffId })) : []);
    if (assignments.length === 0) return;

    setIsAssigning(true);
    try {
      const incompleteTargets: string[] = [];
      // Each request shares a coverage or Class lock with the other selections.
      for (const { targetId, ...assignment } of assignments) {
        try {
          await onAssign({ ...assignment, assignedAt, currentStaffId });
        } catch {
          // The caller reports the error for the native operation.
          incompleteTargets.push(targetId);
        }
      }
      if (incompleteTargets.length === 0) {
        onClose();
      } else if (incompleteTargets.length < assignments.length) {
        selectIncompleteTargets(incompleteTargets);
        const label = context === 'staff' ? 'Class' : 'Staff';
        toast({
          title: `Some ${label} assignments saved`,
          description: `${assignments.length - incompleteTargets.length} of ${assignments.length} ${label} assignments saved. Review the remaining selections and retry.`,
        });
      }
    } finally {
      setIsAssigning(false);
    }
  }, [
    context,
    staff,
    classData,
    selectedStaffIds,
    selectedClassIds,
    assignmentDate,
    onAssign,
    currentStaffId,
    selectIncompleteTargets,
    toast,
    onClose,
  ]);

  return {
    isAssigning,
    handleConfirm,
  };
}

