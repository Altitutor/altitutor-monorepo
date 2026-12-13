export function sessionIsCancelled(session: {
  planned_absence?: boolean | null;
  tutor_log_marked_absent?: boolean | null;
}): boolean {
  return session.planned_absence === true || session.tutor_log_marked_absent === true;
}
