'use client';
import { EntityActionChip } from '@/shared/components/EntityActionChip';
import { getSubjectColorStyle } from '@/shared/utils';
import { SubjectChip } from '@/shared/components/SubjectChip';

import { CheckInTableCells } from '@/shared/components/CheckInTableCells';
import { RetainedDeletionMessage } from "@/shared/components/RetainedDeletionMessage";


import { memo, useCallback, useState } from 'react';
import { entityReferenceDragProps, TableCell, TableRow, Label, Input } from "@altitutor/ui";
import type { Tables } from '@altitutor/shared';
import { StaffRoleBadge, StaffStatusBadge } from '@altitutor/ui';
import { ActionsMenu } from '@/shared/components/ActionsMenu';
import { useRouter } from 'next/navigation';
import { useCurrentStaff } from '../hooks/useStaffQuery';
import { useQuickActions } from '@/shared/contexts/QuickActionsContext';
import { LogStaffAbsenceDialog } from '@/features/sessions/components';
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
import { Loader2 } from "lucide-react";
import { SendInviteDialog } from './modal/SendInviteDialog';
import { staffApi } from '../api';
import { useToast } from '@altitutor/ui';

interface StaffTableRowProps {
  staff: Tables<'staff'> & { subjects?: Tables<'subjects'>[] };
  classes: (Tables<'classes'> & { subject?: Tables<'subjects'> })[];
  onStaffClick: (id: string) => void;
  onClassClick: (id: string) => void;
  onStaffUpdated?: () => void;
  visibleColumns: string[];
  checkInDate?: string;
  checkInError?: boolean;
  tier?: { currentTierNumber: number; nextTierNumber: number | null; isEligibleForReview: boolean };
  tierError?: boolean;
}

export const StaffTableRow = memo(function StaffTableRow({
  staff,
  classes,
  onStaffClick,
  onClassClick,
  onStaffUpdated,
  visibleColumns,
  checkInDate,
  checkInError,
  tier,
  tierError,
}: StaffTableRowProps) {
  const router = useRouter();
  const { data: currentStaff } = useCurrentStaff();
  const { toast } = useToast();
  const { openCheckInModal } = useQuickActions();
  const [isLogAbsenceDialogOpen, setIsLogAbsenceDialogOpen] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [inviteDialogOpen, setInviteDialogOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');

  const staffFullName = `${staff.first_name} ${staff.last_name}`;

  const handleClick = useCallback(() => {
    onStaffClick(staff.id);
  }, [staff.id, onStaffClick]);

  const handlePasswordResetRequest = useCallback(async () => {
    if (!staff.email) {
      toast({
        title: "Error",
        description: "No email address found for this staff member.",
        variant: "destructive",
      });
      return;
    }

    try {
      const response = await fetch('/api/password-reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'send-email',
          userId: staff.user_id,
          email: staff.email,
          userType: staff.role === 'TUTOR' ? 'tutor' : 'admin',
        }),
      });

      if (!response.ok) {
        const payload = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(payload.error || 'Failed to send password reset link');
      }

      toast({
        title: "Success",
        description: "Password reset link sent successfully.",
      });
    } catch (error) {

      console.error('Failed to send password reset:', error);
      toast({
        title: "Error",
        description: "Failed to send password reset link. Please try again.",
        variant: "destructive",
      });
    }
  }, [staff.email, staff.role, staff.user_id, toast]);

  const handlePasswordResetOrRegistration = useCallback(() => {
    if (!staff.user_id) {
      setInviteDialogOpen(true);
    } else {
      handlePasswordResetRequest();
    }
  }, [staff.user_id, handlePasswordResetRequest]);

  const getPasswordResetLabel = useCallback(() => {
    if (!staff.user_id) {
      return 'Send invite';
    } else {
      return 'Send password reset';
    }
  }, [staff.user_id]);

  const handleDelete = useCallback(async () => {
    try {
      setIsDeleting(true);
      await staffApi.deleteStaff(staff.id);
      setIsDeleteDialogOpen(false);
      setDeleteConfirmText('');
      onStaffUpdated?.();
      toast({
        title: 'Staff deleted',
        description: 'Staff member has been deleted successfully.',
      });
    } catch (err) {
      console.error('Failed to delete staff:', err);
      toast({
        title: 'Delete failed',
        description: 'There was an error deleting the staff member. Please try again.',
        variant: 'destructive',
      });
    } finally {
      setIsDeleting(false);
    }
  }, [staff.id, onStaffUpdated, toast]);

  return (
    <>
      <TableRow
        data-shortcut-list-item
        tabIndex={-1}
        data-record-type="staff"
        data-record-id={staff.id}
            {...entityReferenceDragProps({ type: "staff", id: staff.id, label: [staff.first_name, staff.last_name].filter(Boolean).join(' ') || 'Staff' })}
        className="cursor-pointer hover:bg-muted/50 transition-colors"
        onClick={handleClick}
      >
      {visibleColumns.includes('status') && (
        <TableCell>
          <StaffStatusBadge value={(staff.status === 'ACTIVE' || staff.status === 'INACTIVE' || staff.status === 'TRIAL') ? staff.status : null} />
        </TableCell>
      )}
      {visibleColumns.includes('role') && (
        <TableCell>
          <StaffRoleBadge value={(staff.role === 'ADMIN' || staff.role === 'TUTOR' || staff.role === 'ADMINSTAFF') ? staff.role : null} />
        </TableCell>
      )}
      {visibleColumns.includes('staff') && (
        <TableCell>
          <EntityActionChip entityType="staff" entityId={staff.id} label={staffFullName} onClick={handleClick} />
          {(staff.email || staff.phone_number) ? (
            <div className="text-xs text-muted-foreground">
              {[staff.email, staff.phone_number].filter(Boolean).join(' · ')}
            </div>
          ) : null}
        </TableCell>
      )}
      {visibleColumns.includes('first_name') && (
        <TableCell className="font-medium">
          {staff.first_name || '-'}
        </TableCell>
      )}
      {visibleColumns.includes('last_name') && (
        <TableCell className="font-medium">
          {staff.last_name || '-'}
        </TableCell>
      )}
      {visibleColumns.includes('email') && (
        <TableCell className="whitespace-nowrap text-sm">
          {staff.email || '-'}
        </TableCell>
      )}
      {visibleColumns.includes('phone') && (
        <TableCell className="whitespace-nowrap text-sm">
          {staff.phone_number || '-'}
        </TableCell>
      )}
      {visibleColumns.includes('office_keys') && (
        <TableCell className="whitespace-nowrap text-sm">
          <div className="flex flex-col gap-1">
            <span>Key: {staff.office_key_number ?? '-'}</span>
            <span>Parking: {staff.has_parking_remote || 'NONE'}</span>
          </div>
        </TableCell>
      )}
      {visibleColumns.includes('subjects') && (
        <TableCell className="min-w-48">
          {staff.subjects && staff.subjects.length > 0 ? (
            <div className="flex flex-col gap-1 text-xs">
              {staff.subjects.map((subject) => (
                <SubjectChip key={subject.id} subject={subject} />
              ))}
            </div>
          ) : (
            <span className="text-muted-foreground text-sm">No subjects</span>
          )}
        </TableCell>
      )}
      {visibleColumns.includes('classes') && (
        <TableCell>
          {classes.length > 0 ? (
            <div className="flex flex-col items-start gap-1">
              {classes
                .sort((a, b) => a.day_of_week - b.day_of_week || a.start_time.localeCompare(b.start_time))
                .map((cls) => (
                  <EntityActionChip key={cls.id} entityType="class" entityId={cls.id} label={cls.short_name?.trim() || cls.long_name || 'Class'}
                    style={cls.subject ? getSubjectColorStyle(cls.subject).style : undefined} className={cls.subject?.color ? getSubjectColorStyle(cls.subject).textColorClass : undefined}
                    onClick={event => { event.stopPropagation(); onClassClick(cls.id); }} />
                ))}
            </div>
          ) : (
            <span className="text-muted-foreground text-sm">No classes</span>
          )}
        </TableCell>
      )}
      {visibleColumns.includes('tier') && <TableCell>{tierError ? 'Unavailable' : tier ? `Tier ${tier.currentTierNumber}` : '—'}</TableCell>}
      {visibleColumns.includes('tier_status') && <TableCell>{tierError ? 'Unavailable' : tier
        ? tier.isEligibleForReview ? 'Eligible for review' : tier.nextTierNumber ? 'In progress' : 'Top tier'
        : '—'}</TableCell>}
      <CheckInTableCells columns={visibleColumns} date={checkInDate} error={checkInError} />
      <TableCell onClick={(e) => e.stopPropagation()}>
        <ActionsMenu
          menuOnly
          type="staff"
          emailRecipient={staff.email}
          entityId={staff.id}
          copyTagDisplayText={`${staff.first_name || ''} ${staff.last_name || ''}`.trim()}
          onOpenInPage={() => {
            router.push(`/staff/${staff.id}`);
          }}
          onEditDetails={() => {
            onStaffClick(staff.id);
          }}
          onPasswordResetOrRegistration={handlePasswordResetOrRegistration}
          passwordResetLabel={getPasswordResetLabel()}
          onLogAbsence={() => {
            setIsLogAbsenceDialogOpen(true);
          }}
          onBookCheckIn={() =>
            openCheckInModal({
              staff: [
                {
                  id: staff.id,
                  first_name: staff.first_name,
                  last_name: staff.last_name,
                },
              ],
            })
          }
          onDelete={() => {
            setIsDeleteDialogOpen(true);
          }}
        />
      </TableCell>
    </TableRow>

    {/* Log Staff Absence Dialog */}
    {currentStaff && (
      <LogStaffAbsenceDialog
        isOpen={isLogAbsenceDialogOpen}
        onClose={() => setIsLogAbsenceDialogOpen(false)}
        staffId={currentStaff.id}
        initialStaffId={staff.id}
        allowPastSessions={true}
      />
    )}

    {/* Send Invite Dialog */}
    <SendInviteDialog
      isOpen={inviteDialogOpen}
      onClose={() => setInviteDialogOpen(false)}
      staffMember={staff}
    />

    {/* Delete Confirmation Dialog */}
    <AlertDialog
      open={isDeleteDialogOpen}
      onOpenChange={(open) => {
        setIsDeleteDialogOpen(open);
        if (!open) {
          setDeleteConfirmText('');
        }
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Are you absolutely sure?</AlertDialogTitle>
          <AlertDialogDescription>
              <RetainedDeletionMessage name={`${staff.first_name} ${staff.last_name}`} />
            </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="py-4">
          <div className="space-y-2">
            <Label>
              Type <strong>{staffFullName}</strong> to confirm deletion
            </Label>
            <Input
              type="text"
              placeholder={staffFullName}
              value={deleteConfirmText}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
              className="mt-2"
            />
          </div>
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={handleDelete}
            disabled={isDeleting || deleteConfirmText !== staffFullName}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isDeleting ? (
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
    </>
  );
});
