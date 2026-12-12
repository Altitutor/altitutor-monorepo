'use client';

import { useQuery } from '@tanstack/react-query';
import { classesApi } from '@/features/classes/api';
import { getSupabaseClient } from '@/shared/lib/supabase/client';
import type { Tables } from '@altitutor/shared';

export interface StaffClass {
  class: Tables<'classes'>;
  subject?: Tables<'subjects'>;
  staff: Tables<'staff'>[];
  studentCount: number;
  removableAssignmentId?: string;
}

/**
 * Get classes that a staff member is assigned to
 */
export function useStaffClasses(staffId: string) {
  return useQuery({
    queryKey: ['staff', staffId, 'classes'],
    queryFn: async (): Promise<StaffClass[]> => {
      const now = new Date().toISOString();
      const [{ classes, classSubjects, classStaff, classStudents }, { data: coverage, error }] = await Promise.all([
        classesApi.getAllClassesWithDetails(),
        getSupabaseClient().from('classes_staff').select('id,class_id,assigned_at,unassigned_at').eq('staff_id', staffId)
          .or(`unassigned_at.is.null,unassigned_at.gt.${now}`),
      ]);
      if (error) throw error;
      const classIds = new Set((coverage ?? []).map(({ class_id }) => class_id));
      const removable = new Map((coverage ?? [])
        .filter(({ assigned_at, unassigned_at }) => !unassigned_at && new Date(assigned_at).getTime() < Date.parse(now))
        .map(({ class_id, id }) => [class_id, id]));
      const assignedClasses = classes.filter((cls) => classIds.has(cls.id));

      return assignedClasses.map(cls => ({
        class: cls,
        subject: classSubjects[cls.id],
        staff: classStaff[cls.id] || [],
        studentCount: (classStudents[cls.id] || []).length,
        removableAssignmentId: removable.get(cls.id)
      }));
    },
    staleTime: 1000 * 60 * 2, // 2 minutes
    enabled: !!staffId,
  });
}

