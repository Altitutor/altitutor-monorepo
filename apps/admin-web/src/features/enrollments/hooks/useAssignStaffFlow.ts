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
  selectIncompleteClasses: (classIds: string[]) => void;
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
  selectIncompleteClasses,
  onClose,
}: UseAssignStaffFlowProps) {
  const { toast } = useToast();
  const [isAssigning, setIsAssigning] = useState(false);

  const handleConfirm = useCallback(async () => {
    const assignedAt = upcomingStaffAssignmentStart(assignmentDate);
    if (!assignedAt) return;

    if (context === 'staff' && staff) {
      if (selectedClassIds.length === 0) return;

      setIsAssigning(true);
      try {
        const incompleteClassIds: string[] = [];
        // Each request takes the same Staff coverage lock.
        for (const classId of selectedClassIds) {
          try {
            await onAssign({ staffId: staff.id, classId, assignedAt, currentStaffId });
          } catch {
            // The caller reports the error from this Class's native operation.
            incompleteClassIds.push(classId);
          }
        }
        if (incompleteClassIds.length === 0) {
          onClose();
        } else if (incompleteClassIds.length < selectedClassIds.length) {
          selectIncompleteClasses(incompleteClassIds);
          toast({
            title: 'Some Class assignments saved',
            description: `${selectedClassIds.length - incompleteClassIds.length} of ${selectedClassIds.length} Class assignments saved. Review the remaining selections and retry.`,
          });
        }
      } finally {
        setIsAssigning(false);
      }
    } else if (context === 'class' && classData) {
      // Assign all selected staff to class
      if (selectedStaffIds.length === 0) return;
      
      setIsAssigning(true);
      try {
        await Promise.all(
          selectedStaffIds.map(staffId =>
            onAssign({
              staffId,
              classId: classData.id,
              assignedAt,
              currentStaffId,
            })
          )
        );
        onClose();
      } catch (error) {
        console.error('Error assigning staff:', error);
      } finally {
        setIsAssigning(false);
      }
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
    selectIncompleteClasses,
    toast,
    onClose,
  ]);

  return {
    isAssigning,
    handleConfirm,
  };
}

