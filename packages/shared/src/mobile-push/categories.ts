export const studentPushCategories = ['session_reminders', 'session_changes', 'sessions', 'classes', 'payments'] as const;
export const ucatPushCategories = [
  'payments',
  'referrals',
  'quota_grants',
  'quota_limits',
  'new_content',
] as const;

export type StudentPushCategory = (typeof studentPushCategories)[number];
export type UcatPushCategory = (typeof ucatPushCategories)[number];
export const tutorPushCategory = 'tutor_updates';
export type TutorPushCategory = typeof tutorPushCategory;
export type PushCategory = StudentPushCategory | UcatPushCategory | TutorPushCategory;
export type PushAppScope = 'student_web' | 'ucat_web' | 'staff_web';

export const pushCategoryLabels: Record<PushCategory, string> = {
  session_reminders: 'Session reminders',
  session_changes: 'Session changes',
  sessions: 'Absences',
  classes: 'Class changes',
  payments: 'Payments',
  referrals: 'Referrals',
  quota_grants: 'Quota grants',
  quota_limits: 'Quota-limit alerts',
  new_content: 'New content',
  tutor_updates: 'Tutor updates',
};

export function pushCategoriesFor(scope: PushAppScope): readonly PushCategory[] {
  switch (scope) {
    case 'student_web': return studentPushCategories;
    case 'ucat_web': return ucatPushCategories;
    case 'staff_web': return [tutorPushCategory];
  }
}

export function isPushCategory(scope: PushAppScope, value: unknown): value is PushCategory {
  return typeof value === 'string' && pushCategoriesFor(scope).includes(value as PushCategory);
}

export function defaultPushCategoryEnabled(category: PushCategory): boolean {
  return category !== 'quota_limits' && category !== 'new_content';
}

export function isExpoPushToken(value: unknown): value is string {
  return typeof value === 'string'
    && /^(Expo|Exponent)PushToken\[[A-Za-z0-9_-]+\]$/u.test(value)
    && value.length <= 255;
}
