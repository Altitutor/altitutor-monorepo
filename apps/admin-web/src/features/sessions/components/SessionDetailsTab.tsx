'use client';
import { SubjectChip } from '@/shared/components/SubjectChip';

import { EntityActionChip as EntityChip } from '@/shared/components/EntityActionChip';


import type { ReactNode } from 'react';
import { AccountClassBadge, Badge, Separator, Button } from '@altitutor/ui';
import { MoreVertical, MessageSquare, AlertTriangle, RotateCcw, Trash2, Pencil } from 'lucide-react';
import { formatSessionTimeRangeForDisplay, type SessionTimeInput } from '@altitutor/shared';
import { AbsenceTreatmentCell } from './AbsenceTreatmentCell';
import { AbsenceInvoiceEffect } from './AbsenceInvoiceEffect';
import type { ProcessedStudentData } from '../utils/sessionDataProcessing';
import { AttendanceCell } from './AttendanceCell';
import { StudentAvatar } from './StudentAvatar';
import { TutorLogAvatar } from './TutorLogAvatar';
import { formatSessionType, getSessionTypeBadgeColor } from '@/shared/utils';
import { getInvoiceStatusBadge } from '@/features/billing/utils/invoiceFormatters';
import { getDayOfWeek, formatTime } from '@/shared/utils/datetime';
import { openAdminInvoiceModal } from '../utils/openAdminInvoiceModal';
import { CalendarEventTimes, useCalendarTimezones, SessionInfoGrid, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@altitutor/ui';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  useToast,
} from '@altitutor/ui';
import type { Tables } from '@altitutor/shared';
import { formatCheckInStaffRole } from '@altitutor/shared/pay-tiers';
import type { SessionDetailsSession, SessionDetailsTutorLog } from '../types';
import { MeetingEntitySearchAdd } from './MeetingEntitySearchAdd';

import { SessionEditForm, type SessionEditFormData } from './SessionEditForm';

function getParentLogAttendanceStatus(
  tutorLog: SessionDetailsTutorLog | null,
  parentId: string,
): 'attended' | 'did-not-attend' | 'not-logged' {
  if (!tutorLog?.parentAttendance?.length) return 'not-logged';
  const row = tutorLog.parentAttendance.find((p) => p.parent_id === parentId);
  if (!row) return 'not-logged';
  return row.attended ? 'attended' : 'did-not-attend';
}

type SessionDetailsTabProps = {
  session: SessionDetailsSession | null;
  tutorLog: SessionDetailsTutorLog | null;
  studentsData: ProcessedStudentData[];
  staffData: Array<{
    staff: Tables<'staff'>;
    sessionsStaffId: string | null;
    swappedSessionsStaffId: string | null;
    plannedStatus: 'attending' | 'attending-trial' | 'absent' | 'swapped';
    actualStatus: 'not-logged' | 'attended' | 'attended-trial' | 'did-not-attend';
    staffType?: string;
    sessionsStaffType?: string | null;
    swappedStaffName: string;
    swappedStaffId: string;
    submittedTutorLog: boolean;
    plannedAbsence: boolean;
  }>;
  allTopics: Tables<'topics'>[];
  sessionId: string | null;
  isSessionInPast: boolean;
  currentStaff: Tables<'staff'> | null;
  onOpenSession: (sessionId: string) => void;
  onOpenStudent: (studentId: string) => void;
  onOpenStaff: (staffId: string) => void;
  onOpenParent: (parentId: string) => void;
  onOpenClass: (classId: string) => void;
  onOpenAdminShift?: (adminShiftId: string) => void;
  onMessageStudent: (studentId: string, openInNewPane?: boolean) => void;
  onMessageStaff: (staffId: string, openInNewPane?: boolean) => void;
  onOpenTopic: (topicId: string) => void;
  onOpenFile: (fileId: string) => void;
  showAbsenceEffects?: boolean;
  onLogAbsenceStudent?: (studentId: string) => void;
  onLogAbsenceStaff?: (staffId: string) => void;
  onUndoLogAbsenceStudent?: (payload: {
    studentId: string;
    studentName: string;
    sessionsStudentsId: string;
    action: 'credit' | 'reschedule';
    rescheduledSessionId?: string;
  }) => void;
  onUndoLogAbsenceStaff?: (payload: {
    staffId: string;
    staffName: string;
    sessionsStaffId: string;
    action: 'log' | 'swap';
    swappedStaffName?: string;
  }) => void;
  onLogSession?: () => void;
  existingStudentIds: string[];
  existingStaffIds: string[];
  onAddStudentToSession?: (student: Tables<'students'>) => Promise<void>;
  onAddStaffToSession?: (staff: Tables<'staff'>) => Promise<void>;
  addingParticipant?: 'Student' | 'Staff' | 'Parent';
  onRemoveStudentFromSession?: (studentId: string, studentName: string) => void;
  onRemoveStaffFromSession?: (staffId: string, staffName: string) => void;
  /** Non-class sessions use the existing Meetings participant search defaults. */
  meetingMode?: boolean;
  /** Admin meetings only manage staff attendance/details. */
  adminMeetingMode?: boolean;
  parentsData?: Array<{
    parent: Tables<'parents'>;
    sessionsParentsId: string;
  }>;
  onMeetingAddParent?: (parent: Tables<'parents'>) => Promise<void>;
  onRemoveParentFromSession?: (parentId: string, parentName: string) => void;
  /** Edit mode: when true, show edit form instead of view */
  dayNavigation?: ReactNode;
  isEditing?: boolean;
  onEdit?: () => void;
  onCancelEdit?: () => void;
  onSubmit?: (data: SessionEditFormData) => Promise<void>;
  isUpdating?: boolean;
};

export function SessionDetailsTab({
  session,
  studentsData,
  staffData,
  tutorLog,
  allTopics,
  sessionId,
  isSessionInPast: _isSessionInPast,
  currentStaff: _currentStaff,
  onOpenSession,
  onOpenStudent,
  onOpenStaff,
  onOpenParent,
  onOpenClass,
  onOpenAdminShift,
  onMessageStudent,
  onMessageStaff,
  onOpenTopic,
  onOpenFile,
  showAbsenceEffects = false,
  onLogAbsenceStudent,
  onLogAbsenceStaff,
  onUndoLogAbsenceStudent,
  onUndoLogAbsenceStaff,
  onLogSession: _onLogSession,
  existingStudentIds,
  existingStaffIds,
  onAddStudentToSession,
  onAddStaffToSession,
  addingParticipant,
  onRemoveStudentFromSession,
  onRemoveStaffFromSession,
  meetingMode = false,
  adminMeetingMode = false,
  parentsData = [],
  onMeetingAddParent,
  onRemoveParentFromSession,
  dayNavigation,
  isEditing = false,
  onEdit,
  onCancelEdit: _onCancelEdit,
  onSubmit,
  isUpdating = false,
}: SessionDetailsTabProps) {
  const timezones = useCalendarTimezones(Boolean(session));
  const { toast } = useToast();
  const classPickerScope = meetingMode ? undefined : 'class-session';

  const allowAbsenceLogging = Boolean(session?.class_id || session?.admin_shift_id);
  const isCheckInSession = session?.type === 'CHECK_IN';
  const hasTutorLog = !!tutorLog;
  const subject = session?.subject ?? session?.class?.subject;
  const classData = session?.class;

  if (!session) return null;

  const futureIndependentSession = meetingMode && !session.class_id && !session.admin_shift_id
    && session.status === 'ACTIVE'
    && session.type !== 'TRIAL_SESSION' && session.type !== 'SUBSIDY_INTERVIEW'
    && Boolean(session.start_at && new Date(session.start_at).getTime() > Date.now());

  return (
    <div className="space-y-6">
      {/* Session Information */}
      <div>
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold">{isEditing ? 'Edit Session' : 'Session Information'}</h3>
          {!isEditing && onEdit && (
            <Button variant="outline" size="sm" onClick={onEdit}>
              <Pencil className="h-4 w-4 mr-2" />
              Edit
            </Button>
          )}
        </div>
        {isEditing ? (
          <SessionEditForm
            session={session}
            formId="session-edit-form"
            onSubmit={onSubmit}
            isUpdating={isUpdating}
          />
        ) : (
          <SessionInfoGrid
            day={dayNavigation ?? (session.start_at ? new Intl.DateTimeFormat("en-AU", { dateStyle: "full", timeZone: timezones.timezone }).format(new Date(session.start_at)) : '—')}
            time={session.start_at && session.end_at ? <CalendarEventTimes start={session.start_at} end={session.end_at} timezones={timezones} /> : formatSessionTimeRangeForDisplay(session as SessionTimeInput, formatTime)}
            timeSubline={
              session.type ? (
                <Badge variant="secondary" className={getSessionTypeBadgeColor(session.type)}>
                  {formatSessionType(session.type)}
                </Badge>
              ) : undefined
            }
            subjectNode={
              session.type === 'CLASS' || session.type === 'DRAFTING'
                ? subject
                  ? <SubjectChip subject={subject as Tables<'subjects'>} label={subject.long_name || subject.name || undefined} />
                  : '—'
                : undefined
            }
            classLabel={session.admin_shift_id && !session.class_id ? 'Admin shift:' : undefined}
            classNode={
              session.type === 'CLASS' && classData && session.class_id ? (
                <EntityChip
                  entityType="class"
                  entityId={session.class_id}
                  label={classData.long_name?.trim() || "Class"}
                  onClick={() => onOpenClass(classData.id)}
                />
              ) : session.admin_shift_id && onOpenAdminShift ? (
                <button
                  type="button"
                  onClick={() => onOpenAdminShift(session.admin_shift_id!)}
                  className="text-accent-foreground hover:text-accent-foreground/80 hover:underline font-medium text-left"
                >
                  {session.admin_shift
                    ? `${getDayOfWeek(session.admin_shift.day_of_week)} ${formatTime(session.admin_shift.start_time)} - ${formatTime(session.admin_shift.end_time)}`
                    : 'View admin shift'}
                </button>
              ) : undefined
            }
          />
        )}
      </div>

      <Separator />

      {!adminMeetingMode && (
        <>
          {/* Students Section */}
          <div>
            <div className="flex items-center justify-between gap-3 mb-4">
              <h3 id="students" className="text-lg font-semibold">Students ({studentsData.length})</h3>
              <div className="flex flex-wrap justify-end gap-2">
                {onAddStudentToSession && (
                  <MeetingEntitySearchAdd
                    kind="student"
                    placeholder="Search students…"
                    existingIds={existingStudentIds}
                    liveUcatSessionId={subject?.name === 'UCAT' ? sessionId ?? undefined : undefined}
                    onPick={onAddStudentToSession}
                    disabled={isUpdating}
                    scope={classPickerScope}
                    saving={!meetingMode && addingParticipant === 'Student'}
                  />
                )}
              </div>
            </div>
            {studentsData.length === 0 ? (
              <div className="text-center py-4 text-sm text-muted-foreground">No students planned</div>
            ) : (
              <div className="border rounded-lg overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Student</TableHead>
                      {allowAbsenceLogging ? (
                        <>
                          <TableHead>Planned Attendance</TableHead>
                          <TableHead>Actual Attendance</TableHead>
                          <TableHead>Absence Treatment</TableHead>
                          <TableHead>Invoice</TableHead>
                        </>
                      ) : (
                        <TableHead>Attendance</TableHead>
                      )}
                      <TableHead className="w-[50px]"></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {studentsData.map((data) => (
                      <TableRow key={data.student.id}>
                        <TableCell>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              data-pane-href={`/students/${encodeURIComponent(data.student.id)}`}
                              onClick={() => onOpenStudent(data.student.id)}
                              className="text-left hover:underline font-medium"
                            >
                              {data.student.first_name} {data.student.last_name}
                            </button>
                            <AccountClassBadge accountClass={data.student.account_class} />
                          </div>
                        </TableCell>
                        {allowAbsenceLogging ? (
                          <>
                            <TableCell>
                              <AttendanceCell status={data.plannedStatus} />
                            </TableCell>
                            <TableCell>
                              <AttendanceCell status={data.actualStatus} />
                            </TableCell>
                            <TableCell>
                              <AbsenceTreatmentCell
                                treatment={data.absenceTreatment}
                                recordedDate={data.absenceTreatmentRecordedDate}
                                replacementSessionId={data.rescheduledSessionId}
                                replacementSessionLabel={data.rescheduledDate}
                                onOpenSession={onOpenSession}
                              />
                            </TableCell>
                            <TableCell>
                              {(() => {
                                const badge = getInvoiceStatusBadge(data.invoiceStatus, {
                                  onOpenInvoice: openAdminInvoiceModal,
                                });
                                if (!badge) return <span className="text-xs text-muted-foreground">-</span>;
                                return badge;
                              })()}
                              {showAbsenceEffects && data.plannedAbsence && data.sessionsStudentsId && (
                                <div className="mt-1">
                                  <AbsenceInvoiceEffect assignmentId={data.sessionsStudentsId}
                                    attended={data.actualStatus === 'attended'} />
                                </div>
                              )}
                            </TableCell>
                          </>
                        ) : (
                          <TableCell>
                            <AttendanceCell status={data.actualStatus} />
                          </TableCell>
                        )}
                        <TableCell>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                variant="outline"
                                size="icon"
                                className="h-8 w-8"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <MoreVertical className="h-4 w-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onMessageStudent(data.student.id, e.shiftKey);
                                }}
                              >
                                <MessageSquare className="h-4 w-4 mr-2" />
                                Message
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              {allowAbsenceLogging && !showAbsenceEffects &&
                              (data.absenceTreatment === 'credit' || data.absenceTreatment === 'replacement') &&
                              data.sessionsStudentsId &&
                              onUndoLogAbsenceStudent ? (
                                <DropdownMenuItem
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    const studentName =
                                      `${data.student.first_name || ''} ${data.student.last_name || ''}`.trim();
                                    onUndoLogAbsenceStudent({
                                      studentId: data.student.id,
                                      studentName: studentName || 'Student',
                                      sessionsStudentsId: data.sessionsStudentsId!,
                                      action: data.absenceTreatment === 'replacement' ? 'reschedule' : 'credit',
                                      rescheduledSessionId: data.rescheduledSessionId,
                                    });
                                  }}
                                >
                                  <RotateCcw className="h-4 w-4 mr-2" />
                                  Undo Log Absence
                                </DropdownMenuItem>
                              ) : null}
                              {allowAbsenceLogging && (!data.plannedAbsence || showAbsenceEffects) && sessionId && onLogAbsenceStudent ? (
                                <DropdownMenuItem
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onLogAbsenceStudent(data.student.id);
                                  }}
                                >
                                  <AlertTriangle className="h-4 w-4 mr-2" />
                                  {data.plannedAbsence ? 'Manage absence' : 'Log Absence'}
                                </DropdownMenuItem>
                              ) : null}
                              <DropdownMenuItem
                                className={
                                  !(
                                    !hasTutorLog &&
                                    !data.hasInvoiceItems &&
                                    (futureIndependentSession || data.plannedStatus === 'attending-extra' ||
                                      data.plannedStatus === 'attending-extra-trial') &&
                                    onRemoveStudentFromSession
                                  )
                                    ? 'opacity-60 text-muted-foreground'
                                    : '!text-destructive focus:!text-destructive focus:bg-destructive/10 hover:!text-destructive hover:bg-destructive/10 dark:!text-destructive dark:focus:!text-destructive dark:hover:!text-destructive dark:focus:bg-destructive/10 dark:hover:bg-destructive/10'
                                }
                                onClick={(e) => {
                                  e.stopPropagation();
                                  const canRemove =
                                    !hasTutorLog &&
                                    !data.hasInvoiceItems &&
                                    (futureIndependentSession || data.plannedStatus === 'attending-extra' ||
                                      data.plannedStatus === 'attending-extra-trial') &&
                                    onRemoveStudentFromSession;
                                  if (canRemove) {
                                    const studentName =
                                      `${data.student.first_name || ''} ${data.student.last_name || ''}`.trim();
                                    onRemoveStudentFromSession(data.student.id, studentName || 'Student');
                                  } else {
                                    toast({
                                      description: hasTutorLog
                                        ? 'Session has a tutor log; cannot remove student.'
                                        : data.hasInvoiceItems
                                          ? 'Student has an invoice item for this session.'
                                          : !futureIndependentSession && data.plannedStatus !== 'attending-extra' &&
                                              data.plannedStatus !== 'attending-extra-trial'
                                            ? 'Only extra or trial students can be removed.'
                                            : 'Remove from session is not available.',
                                      variant: 'destructive',
                                    });
                                  }
                                }}
                              >
                                <Trash2 className="h-4 w-4 mr-2" />
                                Remove from session
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </div>

          <Separator />
        </>
      )}

      {/* Staff Section */}
      <div>
        <div className="flex items-center justify-between gap-3 mb-4">
          <h3 id="staff" className="text-lg font-semibold">Staff ({staffData.length})</h3>
          <div className="flex flex-wrap justify-end gap-2">
            {onAddStaffToSession && (
              <MeetingEntitySearchAdd
                kind="staff"
                placeholder="Search staff…"
                existingIds={existingStaffIds}
                onPick={onAddStaffToSession}
                disabled={isUpdating}
                scope={classPickerScope}
                saving={!meetingMode && addingParticipant === 'Staff'}
              />
            )}
          </div>
        </div>
        {staffData.length === 0 ? (
          <div className="text-center py-4 text-sm text-muted-foreground">No staff planned</div>
        ) : (
          <div className="border rounded-lg overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Staff</TableHead>
                  {isCheckInSession ? <TableHead>Role</TableHead> : null}
                  {allowAbsenceLogging ? (
                    <>
                      <TableHead>Planned Attendance</TableHead>
                      <TableHead>Actual Attendance</TableHead>
                    </>
                  ) : (
                    <TableHead>Attendance</TableHead>
                  )}
                  {allowAbsenceLogging && <TableHead>Tutor Log</TableHead>}
                  <TableHead className="w-[50px]"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {staffData.map((data) => (
                  <TableRow key={data.staff.id}>
                    <TableCell>
                      <button
                        type="button"
                        onClick={() => onOpenStaff(data.staff.id)}
                        className="text-left hover:underline font-medium"
                      >
                        {data.staff.first_name} {data.staff.last_name}
                      </button>
                    </TableCell>
                    {isCheckInSession ? (
                      <TableCell>
                        <Badge variant="outline">{formatCheckInStaffRole(data.sessionsStaffType) ?? '—'}</Badge>
                      </TableCell>
                    ) : null}
                    {allowAbsenceLogging ? (
                      <>
                        <TableCell>
                          <AttendanceCell
                            status={data.plannedStatus}
                            linkTo={
                              data.plannedStatus === 'swapped' && data.swappedStaffId
                                ? {
                                    type: 'staff',
                                    id: data.swappedStaffId,
                                    onClick: () => onOpenStaff(data.swappedStaffId),
                                  }
                                : undefined
                            }
                            linkText={data.swappedStaffName}
                          />
                        </TableCell>
                        <TableCell>
                          <AttendanceCell
                            status={data.actualStatus}
                            staffType={data.staffType}
                            sessionType={session?.type}
                          />
                        </TableCell>
                      </>
                    ) : (
                      <TableCell>
                        <AttendanceCell
                          status={data.actualStatus}
                          staffType={data.staffType}
                          sessionType={session?.type}
                        />
                      </TableCell>
                    )}
                    {allowAbsenceLogging && (
                      <TableCell>
                        {tutorLog &&
                        tutorLog.created_by_staff &&
                        tutorLog.created_by_staff.first_name &&
                        tutorLog.created_by_staff.last_name ? (
                          <TutorLogAvatar
                            firstName={tutorLog.created_by_staff.first_name}
                            lastName={tutorLog.created_by_staff.last_name}
                          />
                        ) : (
                          <span className="text-muted-foreground text-sm">-</span>
                        )}
                      </TableCell>
                    )}
                    <TableCell>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="outline"
                            size="icon"
                            className="h-8 w-8"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <MoreVertical className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem
                            onClick={(e) => {
                              e.stopPropagation();
                              onMessageStaff(data.staff.id, e.shiftKey);
                            }}
                          >
                            <MessageSquare className="h-4 w-4 mr-2" />
                            Message
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          {allowAbsenceLogging &&
                          (data.plannedStatus === 'absent' || data.plannedStatus === 'swapped') &&
                          data.sessionsStaffId &&
                          onUndoLogAbsenceStaff ? (
                            <DropdownMenuItem
                              onClick={(e) => {
                                e.stopPropagation();
                                const staffName = `${data.staff.first_name || ''} ${data.staff.last_name || ''}`.trim();
                                onUndoLogAbsenceStaff({
                                  staffId: data.staff.id,
                                  staffName: staffName || 'Staff',
                                  sessionsStaffId: data.sessionsStaffId!,
                                  action: data.plannedStatus === 'swapped' ? 'swap' : 'log',
                                  swappedStaffName: data.swappedStaffName || undefined,
                                });
                              }}
                            >
                              <RotateCcw className="h-4 w-4 mr-2" />
                              Undo Log Absence
                            </DropdownMenuItem>
                          ) : null}
                          {allowAbsenceLogging && !data.plannedAbsence && sessionId && onLogAbsenceStaff ? (
                            <DropdownMenuItem
                              onClick={(e) => {
                                e.stopPropagation();
                                onLogAbsenceStaff(data.staff.id);
                              }}
                            >
                              <AlertTriangle className="h-4 w-4 mr-2" />
                              Log Absence
                            </DropdownMenuItem>
                          ) : null}
                          <DropdownMenuItem
                            className={
                              !(!hasTutorLog && onRemoveStaffFromSession)
                                ? 'opacity-60 text-muted-foreground'
                                : '!text-destructive focus:!text-destructive focus:bg-destructive/10 hover:!text-destructive hover:bg-destructive/10 dark:!text-destructive dark:focus:!text-destructive dark:hover:!text-destructive dark:focus:bg-destructive/10 dark:hover:bg-destructive/10'
                            }
                            onClick={(e) => {
                              e.stopPropagation();
                              if (!hasTutorLog && onRemoveStaffFromSession) {
                                const staffName = `${data.staff.first_name || ''} ${data.staff.last_name || ''}`.trim();
                                onRemoveStaffFromSession(data.staff.id, staffName || 'Staff');
                              } else {
                                toast({
                                  description: hasTutorLog
                                    ? 'Session has a tutor log; cannot remove staff.'
                                    : 'Remove from session is not available.',
                                  variant: 'destructive',
                                });
                              }
                            }}
                          >
                            <Trash2 className="h-4 w-4 mr-2" />
                            Remove from session
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      {session.type !== 'CLASS' && !adminMeetingMode && (
        <>
          <Separator />
          <div>
            <div className="flex items-center justify-between gap-3 mb-4">
              <h3 className="text-lg font-semibold">Parents ({parentsData.length})</h3>
              {meetingMode && onMeetingAddParent && (
                <MeetingEntitySearchAdd
                  kind="parent"
                  placeholder="Search parents…"
                  existingIds={parentsData.map((d) => d.parent.id)}
                  onPick={onMeetingAddParent}
                  disabled={isUpdating}
                />
              )}
            </div>
            {parentsData.length === 0 ? (
              <div className="text-center py-4 text-sm text-muted-foreground">No parents linked</div>
            ) : (
              <div className="border rounded-lg overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Parent</TableHead>
                      <TableHead>Attendance</TableHead>
                      <TableHead className="w-[50px]" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {parentsData.map((row) => (
                      <TableRow key={row.parent.id}>
                        <TableCell>
                          <button
                            type="button"
                            onClick={() => onOpenParent(row.parent.id)}
                            className="text-left hover:underline font-medium"
                          >
                            {row.parent.first_name} {row.parent.last_name}
                          </button>
                        </TableCell>
                        <TableCell>
                          <AttendanceCell status={getParentLogAttendanceStatus(tutorLog, row.parent.id)} />
                        </TableCell>
                        <TableCell>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                variant="outline"
                                size="icon"
                                className="h-8 w-8"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <MoreVertical className="h-4 w-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem
                                className={
                                  !(!hasTutorLog && onRemoveParentFromSession)
                                    ? 'opacity-60 text-muted-foreground'
                                    : '!text-destructive focus:!text-destructive focus:bg-destructive/10 hover:!text-destructive hover:bg-destructive/10 dark:!text-destructive dark:focus:!text-destructive dark:hover:!text-destructive dark:focus:bg-destructive/10 dark:hover:bg-destructive/10'
                                }
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (!hasTutorLog && onRemoveParentFromSession) {
                                    const name = `${row.parent.first_name || ''} ${row.parent.last_name || ''}`.trim();
                                    onRemoveParentFromSession(row.parent.id, name || 'Parent');
                                  } else {
                                    toast({
                                      description: hasTutorLog
                                        ? 'Session has a tutor log; cannot remove parent.'
                                        : 'Remove parent is not available.',
                                      variant: 'destructive',
                                    });
                                  }
                                }}
                              >
                                <Trash2 className="h-4 w-4 mr-2" />
                                Remove from session
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </div>
        </>
      )}

      {hasTutorLog && session.type !== 'CLASS' && !allowAbsenceLogging && tutorLog?.created_by_staff && (
        <>
          <Separator />
          <div>
            <h3 id="tutor-log" className="text-lg font-semibold mb-3">Tutor log</h3>
            <div className="flex items-center gap-3 text-sm">
              <span className="text-muted-foreground">Logged by</span>
              {tutorLog.created_by_staff.first_name && tutorLog.created_by_staff.last_name ? (
                <>
                  <TutorLogAvatar
                    firstName={tutorLog.created_by_staff.first_name}
                    lastName={tutorLog.created_by_staff.last_name}
                  />
                  <span className="font-medium">
                    {tutorLog.created_by_staff.first_name} {tutorLog.created_by_staff.last_name}
                  </span>
                </>
              ) : (
                <span className="text-muted-foreground">Unknown</span>
              )}
            </div>
          </div>
        </>
      )}

      {/* Topics Section */}
      {hasTutorLog && tutorLog.topics && tutorLog.topics.length > 0 && (
        <>
          <Separator />
          <div>
            <h3 className="text-lg font-semibold mb-4">Topics Covered</h3>
            <div className="space-y-4">
              {tutorLog.topics.map((topicData) => {
                // Find the complete topic record from allTopics to ensure we have parent_id and index
                const topic = allTopics.find((t) => t.id === topicData.topic?.id) || topicData.topic;
                const topicCode = topic?.code || '';
                const students = topicData.students || [];
                const files = topicData.files || [];

                return (
                  <div key={topicData.id} className="border rounded-lg p-4 space-y-3">
                    <div>
                      <button
                        type="button"
                        className="text-accent-foreground hover:text-accent-foreground/80 hover:underline font-medium text-left"
                        onClick={() => topic && onOpenTopic(topic.id)}
                      >
                        {topicCode} {topic?.name}
                      </button>
                    </div>

                    {files.length > 0 && (
                      <div>
                        <div className="text-xs font-medium text-muted-foreground mb-1">Files:</div>
                        <div className="space-y-1">
                          {files.map((fileData) => {
                            const topicFile = fileData.topics_file;
                            if (!topicFile) return null;

                            const fileCode = topicFile.code || '';
                            const fileId = topicFile.file?.id;

                            return (
                              <button
                                key={fileData.id}
                                type="button"
                                className="text-accent-foreground hover:text-accent-foreground/80 hover:underline block text-left text-sm"
                                onClick={() => fileId && onOpenFile(fileId)}
                                disabled={!fileId}
                              >
                                {fileCode}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {students.length > 0 && (
                      <div>
                        <div className="text-xs font-medium text-muted-foreground mb-1">Students:</div>
                        <div className="flex flex-wrap gap-1">
                          {students.slice(0, 5).map((student) => (
                            <button
                              key={student.id}
                              data-pane-href={`/students/${encodeURIComponent(student.id)}`}
                              onClick={() => onOpenStudent(student.id)}
                              className="cursor-pointer hover:opacity-80 transition-opacity focus:outline-none focus:ring-2 focus:ring-blue-500 rounded-full"
                            >
                              <StudentAvatar student={student} size="sm" />
                            </button>
                          ))}
                          {students.length > 5 && (
                            <span className="text-xs text-muted-foreground self-center ml-1">
                              +{students.length - 5} more
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}

      {/* No Tutor Log Message */}
      {!hasTutorLog && (
        <div className="text-center py-4">
          <p className="text-sm text-muted-foreground">This session has not been logged yet.</p>
        </div>
      )}
    </div>
  );
}
