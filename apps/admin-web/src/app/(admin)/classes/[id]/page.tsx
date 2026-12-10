'use client';
import { RetainedDeletionMessage } from "@/shared/components/RetainedDeletionMessage";

import { EntityPropertiesLayout, EntityPropertiesToggle } from '@/shared/components/EntityPropertiesLayout';
import { EntitySidebarSection } from '@/shared/components/EntitySidebarCard';
import { IssuePill } from '@/features/issues';
import { PrimaryEntityBreadcrumb } from '@/shared/components/PrimaryEntityBreadcrumb';
import { insetAdminPageHeaderClass } from "@/shared/components/adminPageHeaderStyle";

import { useState, use } from 'react';
import { useRouter } from 'next/navigation';
import { SegmentedTabPanel, SegmentedTabPanelContent } from "@altitutor/ui";
import { useToast } from "@altitutor/ui";
import { Button } from "@altitutor/ui";
import { Input } from "@altitutor/ui";
import { Label } from "@altitutor/ui";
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
import { Loader2, ArrowLeft } from "lucide-react";
import { useQueryClient } from '@tanstack/react-query';
import { FormResponseCommands } from '@/features/forms/components/FormResponseCommands';
import { ActionsMenu } from '@/shared/components/ActionsMenu';
import { useClassActions } from '@/features/classes/hooks/useClassActions';
import { classesApi } from "@/features/classes/api";
import { useClassDeleteImpact, useClassDetails, useDeleteClass } from '@/features/classes/hooks/useClassesQuery';
import { useSubjects } from '@/features/subjects';
import { useStudents } from '@/features/students/hooks/useStudentsQuery';
import { useStaff } from '@/features/staff/hooks/useStaffQuery';
import { ClassInfoTab } from '@/features/classes/components/modal/tabs/ClassInfoTab';
import { ClassPeopleTab } from '@/features/classes/components/modal/tabs/ClassPeopleTab';
import { ClassSessionsTab } from '@/features/classes/components/modal/tabs/ClassSessionsTab';
import { ClassActivityTab } from '@/features/activity/components/tabs/ClassActivityTab';
import { AdminLoadingSkeleton } from '@/shared/components';
import {
  invalidateClassDetail,
  invalidateClassSurfaces,
} from '@/shared/lib/query-invalidation';

export default function ClassDetailPage(props: { params: Promise<{ id: string }> }) {
  const params = use(props.params);
  const { id } = params;
  const router = useRouter();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data: classDetails, isLoading } = useClassDetails(id, !!id);
  const { data: allSubjects = [] } = useSubjects();
  const { data: allStudentsData = [] } = useStudents();
  const { data: allStaffData = [] } = useStaff();
  const deleteClassMutation = useDeleteClass();

  const classData = classDetails?.class || null;
  const subject = classDetails?.subject || null;
  const classStudents = classDetails?.students || [];
  const classStaff = classDetails?.staff || [];

  const [isEditing, setIsEditing] = useState(false);
  const [activeTab, setActiveTab] = useState('details');
  const [isDeleting, setIsDeleting] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');

  const { data: deleteImpact, isLoading: isDeleteImpactLoading, isError: isDeleteImpactError } = useClassDeleteImpact(id, isDeleteDialogOpen);

  const handleAssignStaff = async (staffId: string, assignedAt: Date) => {
    if (!classData) return;

    try {
      await classesApi.assignStaff(classData.id, staffId, undefined, assignedAt);
      await invalidateClassSurfaces(queryClient, classData.id);
      toast({
        title: 'Success',
        description: 'Staff assigned successfully.',
      });
    } catch (err) {
      console.error('Failed to assign staff:', err);
      toast({
        title: 'Assignment failed',
        description: 'There was an error assigning the staff. Please try again.',
        variant: 'destructive',
      });
    }
  };

  const handleRemoveStaff = async (staffId: string, assignmentId?: string) => {
    if (!classData) return;

    try {
      await classesApi.unassignStaff(classData.id, staffId, undefined, assignmentId);
      await invalidateClassSurfaces(queryClient, classData.id);
      toast({
        title: 'Success',
        description: 'Staff removed successfully.',
      });
    } catch (err) {
      console.error('Failed to remove staff:', err);
      toast({
        title: 'Removal failed',
        description: 'There was an error removing the staff. Please try again.',
        variant: 'destructive',
      });
    }
  };

  const handleDeleteClass = async () => {
    if (!classData || !deleteImpact?.canDelete || isDeleteImpactLoading || isDeleteImpactError) return;

    try {
      setIsDeleting(true);
      await deleteClassMutation.mutateAsync(classData.id);
      router.push('/classes');

      toast({
        title: 'Class deleted',
        description: 'Class has been deleted successfully.',
      });
    } catch (err) {
      console.error('Failed to delete class:', err);
      toast({
        title: 'Delete failed',
        description: 'There was an error deleting the class. Please try again.',
        variant: 'destructive',
      });
    } finally {
      setIsDeleting(false);
    }
  };

  const handleClassUpdated = () => {
    void invalidateClassDetail(queryClient, id);
  };

  // Centralized action handlers
  const classActions = useClassActions({
    classId: id,
    onDelete: () => {
      setDeleteConfirmText('');
      setIsDeleteDialogOpen(true);
    },
  });

  if (isLoading) {
    return <AdminLoadingSkeleton />;
  }

  if (!classData) {
    return (
      <div className="p-4">
        <div className="flex items-center gap-2 mb-3">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => router.push('/classes')}
            className="border"
          >
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <h1 className="text-3xl font-bold tracking-tight">Class Not Found</h1>
        </div>
      </div>
    );
  }

  return (
    <EntityPropertiesLayout id={`class-${id}-properties`} editing={isEditing} sidebar={
      <EntitySidebarSection title="Class details">
        <ClassInfoTab
          classData={classData}
          subject={subject || undefined}
          subjects={allSubjects}
          isEditing={isEditing}
          isLoading={isLoading}
          onEdit={() => setIsEditing(true)}
          onCancelEdit={() => setIsEditing(false)}
          onSaved={() => {
            setIsEditing(false);
            void invalidateClassSurfaces(queryClient, classData.id);
            toast({ title: 'Class updated', description: 'Class details and future Sessions were updated.' });
          }}
        />
      </EntitySidebarSection>
    }>
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto px-4 [--detail-page-gutter:1rem]">
      <div className={insetAdminPageHeaderClass} data-admin-page-header>
        <PrimaryEntityBreadcrumb />
        <IssuePill entityType="class" entityId={id} enabled />


        <FormResponseCommands
          record={{ type: "class", id: classData.id, title: classData.short_name ?? "" }}
          classMembers={[
            ...classStudents.map((student) => ({ ...student, type: "student" as const })),
            ...classStaff.map((staff) => ({ ...staff, type: "staff" as const })),
          ]}
        />
        <ActionsMenu
          type="class"
          onEditDetails={() => setIsEditing(true)}
          entityId={classData.id}
          copyTagDisplayText={classData.short_name?.trim() ?? ''}
          {...classActions}
        />
        <EntityPropertiesToggle />
      </div>

      {/* Sections */}
      <SegmentedTabPanel
        value={activeTab}
        onValueChange={setActiveTab}
        className={activeTab === "details" ? "shrink-0 gap-6" : "flex-1 gap-6"}
        options={[
          { value: 'details', label: 'Details' },
          { value: 'sessions', label: 'Sessions' },
          { value: 'activity', label: 'Activity' },
        ]}
      >
        {activeTab === "details" && (
          <div className="flex flex-col gap-6">
        {!isEditing && <div>
          <ClassPeopleTab
            classData={classData}
            classSubject={subject || undefined}
            classStaff={classStaff}
            classStudents={classStudents}
            allStudents={allStudentsData}
            allStaff={allStaffData}
            onStudentsUpdated={handleClassUpdated}
            onAssignStaff={handleAssignStaff}
            onRemoveStaff={handleRemoveStaff}
            allowStudentEnrollment={classData.session_type === 'CLASS'}
          />
        </div>}
          </div>
        )}

        <SegmentedTabPanelContent when="sessions" activeTab={activeTab} className="min-h-0 min-w-0 flex-1">
          {classData && (
            <ClassSessionsTab
              classData={classData}
            />
          )}
        </SegmentedTabPanelContent>

        <SegmentedTabPanelContent when="activity" activeTab={activeTab} className="space-y-6">
          <ClassActivityTab classId={id} isOpen={true} />
        </SegmentedTabPanelContent>
      </SegmentedTabPanel>

      {/* Delete confirmation dialog */}
      <AlertDialog open={isDeleteDialogOpen} onOpenChange={(open) => {
        if (!open) setDeleteConfirmText('');
        setIsDeleteDialogOpen(open);
      }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Are you absolutely sure?</AlertDialogTitle>
            <AlertDialogDescription>
              <RetainedDeletionMessage kind="Class" name={classData?.long_name} />
              {deleteImpact && !deleteImpact.canDelete && ' Make the Class inactive and resolve enrolments and future bookings before deletion.'}
              {isDeleteImpactLoading && ' Checking deletion impact…'}
              {isDeleteImpactError && ' Unable to check deletion impact. Close this dialog and try again.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="py-4">
            <div className="space-y-2">
              <Label>
                {classData?.level ? (
                  <>Type <strong>{classData.level}</strong> to confirm deletion</>
                ) : (
                  <>Type <strong>DELETE</strong> to confirm deletion</>
                )}
              </Label>
              <Input
                type="text"
                placeholder={classData?.level || 'DELETE'}
                value={deleteConfirmText}
                onChange={(e) => setDeleteConfirmText(e.target.value)}
                className="mt-2"
              />
            </div>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                handleDeleteClass();
                setIsDeleteDialogOpen(false);
                setDeleteConfirmText('');
              }}
              disabled={isDeleting || isDeleteImpactLoading || isDeleteImpactError || !deleteImpact?.canDelete || (classData?.level ? deleteConfirmText !== classData.level : deleteConfirmText !== 'DELETE')}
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
    </div>
    </EntityPropertiesLayout>


  );
}
