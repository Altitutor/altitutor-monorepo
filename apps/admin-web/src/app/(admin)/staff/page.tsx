'use client';
import { AdminPageActions } from '@/shared/components/AdminPageActions';
import { ListSettingsMenu } from '@/shared/components/ListSettingsMenu';

import { Suspense, useState, useEffect } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { StaffTable, AddStaffModal, ViewStaffModal } from '@/features/staff';
import { AdminPageActionButton } from '@/shared/components';
import { Plus } from 'lucide-react';

export default function StaffPage() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const openingStaffCreation = searchParams.get('create') === '1';
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [refreshCounter, setRefreshCounter] = useState(0);
  const [selectedStaffId, setSelectedStaffId] = useState<string | null>(null);
  const [isViewModalOpen, setIsViewModalOpen] = useState(false);

  useEffect(() => {
    const viewStaffId = searchParams.get('view');
    if (viewStaffId) {
      setSelectedStaffId(viewStaffId);
      setIsViewModalOpen(true);
    }
  }, [searchParams]);

  const handleStaffAdded = () => {
    setRefreshCounter(prev => prev + 1);
  };

  const handleCloseViewModal = () => {
    setIsViewModalOpen(false);
    setSelectedStaffId(null);
    router.push('/staff');
  };

  const handleStaffUpdated = () => {
    setRefreshCounter(prev => prev + 1);
  };

  return (
    <div className="p-6">
      <ListSettingsMenu list="staff" />
      <AdminPageActions>

        <AdminPageActionButton
          icon={<Plus className="h-4 w-4" />}
          createShortcut
          label="Create staff"
          onClick={() => setIsAddModalOpen(true)}
        />
      </AdminPageActions>

      <Suspense fallback={null}>
        <StaffTable onRefresh={refreshCounter} />
      </Suspense>

      <AddStaffModal
        isOpen={openingStaffCreation || isAddModalOpen}
        onClose={() => {
          setIsAddModalOpen(false);
          if (openingStaffCreation) {
            const remaining = new URLSearchParams(searchParams.toString());
            remaining.delete('create');
            router.replace(remaining.size ? '/staff?' + remaining.toString() : '/staff');
          }
        }}
        onStaffAdded={handleStaffAdded}
      />

      <ViewStaffModal
        isOpen={isViewModalOpen}
        onClose={handleCloseViewModal}
        staffId={selectedStaffId}
        onStaffUpdated={handleStaffUpdated}
      />
    </div>
  );
}

