'use client';

import { CalendarEventTimes, useCalendarTimezones } from '@altitutor/ui';

import { SessionLessonPlanEditor } from './SessionLessonPlanEditor';
import { useEffect, useRef } from 'react';
import { useSharedLessonDocuments } from '../hooks/useSharedLessonDocuments';
import {
  Sheet,
  SharedLessonDocumentLinks,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  AccountClassBadge,
  Button,
  SessionInfoGrid,
  Badge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@altitutor/ui';
import { getSessionTitle } from '../utils/session-helpers';
import { formatSessionTimeRangeForDisplay, hasSessionStarted } from '@altitutor/shared';
import { AttendanceCell } from './AttendanceCell';
import { formatSubjectDisplay, getSubjectColorStyle } from '@/shared/utils';
import { formatTime } from '@/shared/utils/datetime';
import { useSessionNotes } from '../hooks/useSessionNotes';
import { SessionNotes } from './SessionNotes';
import { useSessionModalData, type ProcessedStudent, type ProcessedStaff } from '../hooks/useSessionModalData';
import { sessionShowsParents } from '../utils/sessionParents';
import { SessionParentsSection } from './SessionParentsSection';
import {
  tutorBtnOutline,
  tutorCardCn,
  tutorModalHairline,
  tutorSheetContentClass,
  tutorTableBodyRow,
  tutorTableHeaderRow,
  tutorTableShell,
} from '@/shared/lib/tutor-visual';
import { cn } from '@/shared/utils';
import { formatCheckInStaffRole } from '@altitutor/shared/pay-tiers';

type SessionModalProps = {
  isOpen: boolean;
  sessionId: string | null;
  onClose: () => void;
  /** Called when user clicks "Add Tutor Log" - parent should open LogSessionModal with preselectedSessionId */
  onLogSessionClick?: () => void;
  /** Current staff ID - when provided, shows "Add Tutor Log" button when session has no log yet */
  currentStaffId?: string | null;
  /** Passed to SessionNotes for filtering/authorization */
  currentStaffIdForNotes?: string | null;
  /** When this value changes, session data is refreshed (e.g. after LogSessionModal completes) */
  refreshTrigger?: number;
};

function TutorLogSubmitterBadge({ firstName, lastName }: { firstName: string; lastName: string }) {
  const initials = `${firstName.charAt(0)}${lastName.charAt(0)}`.toUpperCase();
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <div
            className="w-6 h-6 rounded-full bg-muted flex items-center justify-center text-muted-foreground text-xs font-medium flex-shrink-0 cursor-help"
            title={`Tutor log submitted by ${firstName} ${lastName}`}
          >
            {initials}
          </div>
        </TooltipTrigger>
        <TooltipContent>
          <p>
            Tutor log submitted by {firstName} {lastName}
          </p>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

export function SessionModal({
  isOpen,
  sessionId,
  onClose,
  onLogSessionClick,
  currentStaffId,
  currentStaffIdForNotes,
  refreshTrigger,
}: SessionModalProps) {
  const timezones = useCalendarTimezones(isOpen);
  const sharedDocuments = useSharedLessonDocuments(sessionId, isOpen);
  const { data: notesData } = useSessionNotes(sessionId || '');

  const {
    session, tutorLog, allTopics, studentsData, staffData, parentsData, subject,
    isLoading, hasDetailLoadError, retryLoad, refresh,
  } = useSessionModalData({ isOpen, sessionId });
  const previousRefreshTrigger = useRef(refreshTrigger);

  useEffect(() => {
    const changed = previousRefreshTrigger.current !== refreshTrigger;
    previousRefreshTrigger.current = refreshTrigger;
    if (changed && refreshTrigger != null && refreshTrigger > 0 && isOpen && sessionId) {
      void refresh();
    }
  }, [isOpen, refreshTrigger, sessionId, refresh]);

  if (isLoading || !session) {
    const showDetailLoadError = !isLoading && hasDetailLoadError;
    return (
      <Sheet open={isOpen} onOpenChange={onClose}>
        <SheetContent
          className={cn(
            'flex h-full max-h-[100dvh] w-full flex-col p-0 md:w-[600px] md:max-w-none',
            tutorSheetContentClass
          )}
        >
          <div className="flex-1 overflow-y-auto p-6">
            <SheetHeader className="mb-6">
              <SheetTitle>{isLoading ? 'Loading...' : showDetailLoadError && 'Session Details'}</SheetTitle>
              {showDetailLoadError && (
                <SheetDescription role="alert">Could not load session details.</SheetDescription>
              )}
            </SheetHeader>
            {isLoading && <div className="py-6 text-center text-muted-foreground">Loading session details...</div>}
            {showDetailLoadError && (
              <Button type="button" variant="outline" size="sm" className={tutorBtnOutline} onClick={() => void retryLoad()}>
                Try again
              </Button>
            )}
          </div>
        </SheetContent>
      </Sheet>
    );
  }

  const sessionTitle = getSessionTitle(session);
  const isCheckIn = session.session_type === 'CHECK_IN';
  const showParents = sessionShowsParents(session.session_type);
  const hasTutorLog = !!tutorLog;
  const canAddTutorLog = hasSessionStarted(session.start_at);

  // Find the tutor log submitter name from staff data
  const tutorLogSubmitter = tutorLog?.created_by
    ? {
        first_name:
          tutorLog.created_by_first_name ??
          staffData.find((d) => d.staff.id === tutorLog.created_by)?.staff.first_name ??
          '',
        last_name:
          tutorLog.created_by_last_name ??
          staffData.find((d) => d.staff.id === tutorLog.created_by)?.staff.last_name ??
          '',
      }
    : null;

  return (
    <Sheet open={isOpen} onOpenChange={onClose}>
      <SheetContent
        className={cn(
          'flex h-full max-h-[100dvh] w-full flex-col p-0 md:w-[600px] md:max-w-none',
          tutorSheetContentClass
        )}
      >
        <div className="flex-1 overflow-y-auto p-6">
          <SheetHeader className="mb-6">
            <div className="flex items-start justify-between gap-4">
              <div className="flex-1">
                <SheetTitle>Session Details</SheetTitle>
                <SheetDescription className="text-lg font-medium">{sessionTitle}</SheetDescription>
              </div>
            </div>
          </SheetHeader>

          <div className="space-y-6">
            {/* Session Information */}
            <div>
              <h3 className="text-lg font-semibold mb-4">Session Information</h3>
              <SessionInfoGrid
                day={session.start_at ? new Intl.DateTimeFormat("en-AU", { dateStyle: "full", timeZone: timezones.timezone }).format(new Date(session.start_at)) : "—"}
                time={session.start_at && session.end_at ? <CalendarEventTimes start={session.start_at} end={session.end_at} timezones={timezones} /> : formatSessionTimeRangeForDisplay(session, formatTime)}
                {...(isCheckIn
                  ? {}
                  : {
                      subjectNode: subject
                        ? (() => {
                            const { style, textColorClass } = getSubjectColorStyle(subject);
                            const defaultClass = !subject.color ? 'bg-gray-100 text-gray-800' : '';
                            return (
                              <Badge
                                className={defaultClass || textColorClass}
                                style={style.backgroundColor ? style : undefined}
                              >
                                {formatSubjectDisplay(subject)}
                              </Badge>
                            );
                          })()
                        : '—',
                    })}
              />
            </div>

            {['CLASS', 'DRAFTING', 'EXAM_COURSE', 'TRIAL_SESSION'].includes(session.session_type ?? '') && (
              <SessionLessonPlanEditor key={session.session_id} sessionID={session.session_id!} subjectID={session.subject_id ?? null} editable={!canAddTutorLog} />
            )}

            <div className={cn(tutorModalHairline, 'my-2')} role="presentation" />

            {!isCheckIn && (
              <>
                {/* Students Section */}
                <div>
                  <div className="flex items-center justify-between mb-4">
                    <h3 className="text-lg font-semibold">Students ({studentsData.length})</h3>
                  </div>
                  {studentsData.length === 0 ? (
                    <div className="text-center py-4 text-sm text-muted-foreground">No students planned</div>
                  ) : (
                    <div className={tutorTableShell}>
                      <Table>
                        <TableHeader className="[&_tr]:border-b-0">
                          <TableRow className={tutorTableHeaderRow}>
                            <TableHead>Student</TableHead>
                            <TableHead>Planned</TableHead>
                            <TableHead>Actual</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {studentsData.map((data: ProcessedStudent) => (
                            <TableRow key={data.student.id} className={tutorTableBodyRow}>
                              <TableCell>
                                <div className="flex flex-wrap items-center gap-2 font-medium">
                                  <span>
                                    {data.student.first_name} {data.student.last_name}
                                  </span>
                                  <AccountClassBadge accountClass={data.student.account_class} />
                                </div>
                              </TableCell>
                              <TableCell>
                                <AttendanceCell status={data.plannedStatus} />
                              </TableCell>
                              <TableCell>
                                <AttendanceCell status={data.actualStatus} />
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </div>

                <div className={cn(tutorModalHairline, 'my-2')} role="presentation" />
              </>
            )}

            {/* Staff Section */}
            <div>
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-lg font-semibold">Staff ({staffData.length})</h3>
              </div>
              {staffData.length === 0 ? (
                <div className="text-center py-4 text-sm text-muted-foreground">No staff planned</div>
              ) : (
                <div className={tutorTableShell}>
                  <Table>
                    <TableHeader className="[&_tr]:border-b-0">
                      <TableRow className={tutorTableHeaderRow}>
                        <TableHead>Staff</TableHead>
                        {isCheckIn ? <TableHead>Role</TableHead> : null}
                        <TableHead>Planned</TableHead>
                        <TableHead>Actual</TableHead>
                        {!isCheckIn && <TableHead>Tutor Log</TableHead>}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {staffData.map((data: ProcessedStaff) => (
                        <TableRow key={data.staff.id} className={tutorTableBodyRow}>
                          <TableCell className="font-medium">
                            {data.staff.first_name} {data.staff.last_name}
                          </TableCell>
                          {isCheckIn ? (
                            <TableCell>
                              <Badge variant="outline">{formatCheckInStaffRole(data.sessionsStaffType) ?? '—'}</Badge>
                            </TableCell>
                          ) : null}
                          <TableCell>
                            <AttendanceCell status={data.plannedStatus} />
                          </TableCell>
                          <TableCell>
                            <AttendanceCell
                              status={data.actualStatus}
                              staffType={
                                isCheckIn
                                  ? undefined
                                  : (data.staffType as 'MAIN_TUTOR' | 'SECONDARY_TUTOR' | 'TRIAL_TUTOR' | undefined)
                              }
                            />
                          </TableCell>
                          {!isCheckIn && (
                            <TableCell>
                              {hasTutorLog && tutorLogSubmitter ? (
                                <TutorLogSubmitterBadge
                                  firstName={tutorLogSubmitter.first_name ?? ''}
                                  lastName={tutorLogSubmitter.last_name ?? ''}
                                />
                              ) : (
                                <span className="text-muted-foreground text-sm">—</span>
                              )}
                            </TableCell>
                          )}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </div>

            {showParents && (
              <>
                <div className={cn(tutorModalHairline, 'my-2')} role="presentation" />
                <SessionParentsSection parentsData={parentsData} />
              </>
            )}

            {!isCheckIn && (
              <>
                <div className={cn(tutorModalHairline, 'my-2')} role="presentation" />

                {/* Tutor Log Section */}
                <div>
                  <div className="flex items-center justify-between mb-4">
                    <h3 className="text-lg font-semibold">Tutor Log</h3>
                    {!hasTutorLog && canAddTutorLog && sessionId && currentStaffId && onLogSessionClick && (
                      <Button variant="outline" size="sm" className={tutorBtnOutline} onClick={onLogSessionClick}>
                        Add Tutor Log
                      </Button>
                    )}
                  </div>

                  {hasTutorLog && tutorLog.topics && tutorLog.topics.length > 0 && (
                    <div className="space-y-4 mb-4">
                      {tutorLog.topics.map((topicData) => {
                        const topic = allTopics.find((t) => t.id === topicData.id);
                        const topicName = topicData.name || topic?.name || 'Unknown Topic';
                        const topicCode = topic?.code || '';
                        const topicFiles = (tutorLog.files || []).filter((f) => f.topic_id === topicData.id);

                        return (
                          <div key={topicData.id} className={tutorCardCn('space-y-3 p-4')}>
                            <div className="font-medium">
                              {topicCode ? `${topicCode} ` : ''}
                              {topicName}
                            </div>
                            {topicFiles.length > 0 && (
                              <div>
                                <div className="text-xs font-medium text-muted-foreground mb-1">Files:</div>
                                <div className="space-y-1">
                                  {topicFiles.map((fileData) => (
                                    <div key={fileData.id} className="text-sm text-muted-foreground">
                                      {fileData.code || fileData.filename || ''}
                                      <SharedLessonDocumentLinks documents={(sharedDocuments.data ?? []).filter(document => document.canonicalResourceID === fileData.canonicalResourceID)} />
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {hasTutorLog && sharedDocuments.isError ? <p role="alert" className="text-sm text-destructive">{sharedDocuments.error.message}</p> : null}
                  {hasTutorLog ? <SharedLessonDocumentLinks documents={(sharedDocuments.data ?? []).filter(document =>
                    !document.canonicalResourceID || !(tutorLog.files ?? []).some(file => file.canonicalResourceID === document.canonicalResourceID && tutorLog.topics?.some(topic => topic.id === file.topic_id)))} /> : null}
                  {!hasTutorLog && (
                    <div className="text-center py-4 text-sm text-muted-foreground">
                      {canAddTutorLog
                        ? 'This session has not been logged yet.'
                        : 'Tutor log will be available once this session has started.'}
                    </div>
                  )}
                </div>

                <div className={cn(tutorModalHairline, 'my-2')} role="presentation" />
              </>
            )}

            {/* Session Notes Section */}
            {sessionId && (
              <SessionNotes
                sessionId={sessionId}
                notes={notesData ?? []}
                onNoteAdded={refresh}
                currentStaffId={currentStaffIdForNotes ?? currentStaffId}
              />
            )}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
