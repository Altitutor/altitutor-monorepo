'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { StripeSyncTable } from './StripeSyncTable';
import { stripeSyncApi } from '@/features/stripe-sync/api/stripe-sync';

export function StripeSyncStudents() {
  const searchParams = useSearchParams();
  const [refreshKey, setRefreshKey] = useState(0);
  const initialStudentId = searchParams.get('studentId');

  // Fetch students with Stripe info
  const {
    data: students,
    isLoading: loadingStudents,
    isFetching: fetchingStudents,
    refetch: refetchStudents,
  } = useQuery({
    queryKey: ['stripe-sync-students', refreshKey],
    queryFn: stripeSyncApi.getStudentsWithStripe,
    staleTime: 30000, // Cache for 30 seconds
  });

  const handleRefresh = () => {
    setRefreshKey((prev) => prev + 1);
    refetchStudents();
  };

  const isLoading = loadingStudents;
  const isFetching = fetchingStudents;

  return (
    <StripeSyncTable
      students={students || []}
      isLoading={isLoading}
      isFetching={isFetching}
      onRefresh={handleRefresh}
      initialStudentId={initialStudentId}
    />
  );
}
