"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Button,
  SmartDatePickerField,
  TimePicker,
  DurationPicker,
  useToast,
} from "@altitutor/ui";
import { Loader2, AlertTriangle } from "lucide-react";
import { AdminDialogShell } from "@/shared/components/dialog-shell";
import {
  PropertyForm,
  PropertyFormRow,
} from "@/shared/components/PropertyForm";
import { MeetingEntitySearchAdd } from "@/features/sessions/components/MeetingEntitySearchAdd";
import { SessionsCalendarView } from "@/features/sessions/components/SessionsCalendarView";
import { SubjectSelectPopover } from "@/features/subjects/components/SubjectSelectPopover";
import { AddStudentModal } from "@/features/students/components/AddStudentModal";
import { AddStaffModal } from "@/features/staff/components/AddStaffModal";
import { useSessionWithTutorLog } from "@/features/sessions/hooks/useSessionsQuery";
import { BookSessionNotifyStep } from "./BookSessionNotifyStep";
import { StaffInterviewMessageStep } from "./staff-interview/StaffInterviewMessageStep";
import { studentsApi } from "@/features/students/api/students";
import { staffApi } from "@/features/staff/api/staff";
import { DEFAULT_VENUE_TIMEZONE, schedulingDateKey, type ManualMeetingFormat, type Tables } from "@altitutor/shared";
import { possibleSchedulingInstants, schedulingUtcOffset, wallTimeOf } from "@altitutor/shared/scheduling-instants";
import { useCalendarTimezone } from "@/features/scheduling/hooks/useCalendarTimezone";
import { useVenueTimezone } from "@/features/scheduling/hooks/useVenueTimezone";
import type { CheckInModalPrefill } from "@/shared/contexts/QuickActionsContext";
import { formatSessionType } from "@/shared/utils";
import {
  createManualMeeting,
  getManualMeetingWarnings,
  type ManualMeetingType,
  type ManualMeetingInput,
} from "../api/admin-meetings";
import { getMeetingFamilySuggestions } from "../api/meeting-family";
import { MeetingPeopleList, type MeetingPerson } from "./MeetingPeopleList";
import {
  BookingNotifyMessageScreen,
  type NotifyRecipient,
} from "./BookingNotifyMessageScreen";
import { useSessionDurationMinutes } from "../hooks/useBookingSettings";
import { manualMeetingQueryKey, updateManualMeeting, useManualMeetingDetails } from '../api/manual-meeting-details';
import { ManualMeetingInvitations } from './ManualMeetingInvitations';

export type PlannedTrial = {
  input: ManualMeetingInput;
  parents: MeetingPerson[];
  staff: MeetingPerson[];
};

export type ManualMeetingModalProps = {
  isOpen: boolean;
  onClose: () => void;
  sessionType: ManualMeetingType;
  onBookingCreated?: (id: string, staffIds: string[]) => void;
  initialStudentId?: string;
  initialPrefill?: CheckInModalPrefill | null;
  initialCreateStudent?: {
    phone: string;
    phoneOwner: "student" | "parent";
  } | null;
  initialStaffPhone?: string;
  originalSessionId?: string | null;
  originalSubjectId?: string | null;
  originalMeetingFormat?: ManualMeetingFormat;
  trialPlan?: {
    students: MeetingPerson[];
    parent?: MeetingPerson;
    initial?: PlannedTrial;
    onConfirm: (trial: PlannedTrial) => void;
  };
};
const personName = (person: {
  first_name?: string | null;
  last_name?: string | null;
}) =>
  `${person.first_name ?? ""} ${person.last_name ?? ""}`.trim() ||
  "Unnamed person";
const pick = (person: {
  id: string;
  first_name?: string | null;
  last_name?: string | null;
}): MeetingPerson => ({ id: person.id, label: personName(person) });
const append = (people: MeetingPerson[], person: MeetingPerson) =>
  people.some((row) => row.id === person.id) ? people : [...people, person];
export const formatMeetingStart = (value: string, timezone = DEFAULT_VENUE_TIMEZONE) => {
  const date = new Date(value);
  const time = new Intl.DateTimeFormat("en-AU", {
    timeZone: timezone,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  })
    .format(date)
    .replace(/\s/g, "")
    .toLowerCase();
  const day = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    weekday: "short",
    day: "numeric",
    month: "short",
  })
    .format(date)
    .replace(",", "");
  return `${time}, ${day}`;
};

export function ManualMeetingModal(props: ManualMeetingModalProps) {
  const {
    isOpen,
    onClose,
    sessionType,
    initialPrefill,
    initialStudentId,
    originalSessionId,
    originalSubjectId,
    trialPlan,
  } = props;
  const includesFamily = sessionType !== "STAFF_INTERVIEW";
  const managedMeeting = !trialPlan && (!originalSessionId || props.originalMeetingFormat !== undefined);
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [step, setStep] = useState(0);
  const [students, setStudents] = useState<MeetingPerson[]>([]);
  const [parents, setParents] = useState<MeetingPerson[]>([]);
  const [staff, setStaff] = useState<MeetingPerson[]>([]);
  const venue = useVenueTimezone(isOpen);
  const { data: preferredTimezone } = useCalendarTimezone(isOpen);
  const venueTimezone = venue.data ?? DEFAULT_VENUE_TIMEZONE;
  const calendarTimezone = preferredTimezone ?? venueTimezone;
  const [inputClock, setInputClock] = useState<"venue" | "calendar">("venue");
  const timezone = inputClock === "venue" ? venueTimezone : calendarTimezone;
  const [retainedStart, setRetainedStart] = useState<string | null>(null);
  const [date, setDate] = useState("");
  const [time, setTime] = useState("09:00");
  const [duration, setDuration] = useState(60);
  const [format, setFormat] = useState<ManualMeetingFormat>(props.originalMeetingFormat ?? 'in_person');
  const [subject, setSubject] = useState<Tables<"subjects"> | null>(null);
  const [addStudentOpen, setAddStudentOpen] = useState(false);
  const [addStaffOpen, setAddStaffOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const messageInvitations = useManualMeetingDetails(createdId ?? '', Boolean(createdId && managedMeeting && format === 'in_person'));
  const opened = useRef(false);
  const durationEdited = useRef(false);
  const [hydratedOriginal, setHydratedOriginal] = useState<string | null>(null);
  const original = useSessionWithTutorLog(
    originalSessionId ?? null,
    isOpen && !!originalSessionId,
  );
  const durationType =
    sessionType === "DRAFTING" ||
    sessionType === "TRIAL_SESSION" ||
    sessionType === "SUBSIDY_INTERVIEW"
      ? sessionType
      : "DRAFTING";
  const { data: configuredDuration } = useSessionDurationMinutes(durationType);
  const defaultDuration =
    sessionType === "STAFF_INTERVIEW"
      ? 45
      : sessionType === "CHECK_IN" || sessionType === "ADMIN_MEETING"
        ? 60
        : (configuredDuration ?? (sessionType === "DRAFTING" ? 60 : 45));
  useEffect(() => {
    if (!isOpen) {
      opened.current = false;
      setHydratedOriginal(null);
      return;
    }
    if (opened.current || !venue.data) return;
    opened.current = true;
    const initialTrial = trialPlan?.initial;
    durationEdited.current = Boolean(initialTrial);
    setStep(0);
    setCreatedId(null);
    setSubject(null);
    setFormat(props.originalMeetingFormat ?? 'in_person');
    const start = initialTrial?.input.startAt;
    const wall = start ? wallTimeOf(start, venueTimezone) : {
      date: schedulingDateKey(new Date(), venueTimezone),
      time: "09:00",
    };
    setInputClock("venue");
    setRetainedStart(start ?? null);
    setDate(wall.date);
    setTime(wall.time);
    setDuration(initialTrial
      ? (Date.parse(initialTrial.input.endAt) - Date.parse(initialTrial.input.startAt)) / 60_000
      : defaultDuration);
    setStudents(trialPlan
      ? trialPlan.students.filter((person) =>
          initialTrial ? initialTrial.input.studentIds.includes(person.id) : trialPlan.students.length === 1,
        )
      : (initialPrefill?.students ?? []).map(pick));
    setParents(initialTrial?.parents ?? (initialPrefill?.parents ?? []).map(pick));
    setStaff(initialTrial?.staff ?? (initialPrefill?.staff ?? []).map(pick));
    setAddStudentOpen(includesFamily && Boolean(props.initialCreateStudent));
    setAddStaffOpen(Boolean(props.initialStaffPhone));
  }, [
    isOpen,
    initialPrefill,
    defaultDuration,
    props.initialCreateStudent,
    props.initialStaffPhone,
    props.originalMeetingFormat,
    includesFamily,
    trialPlan,
    venue.data,
    venueTimezone,
  ]);
  useEffect(() => {
    if (
      !isOpen ||
      !originalSessionId ||
      !venue.data ||
      !original.data ||
      hydratedOriginal === originalSessionId
    )
      return;
    const data = original.data;
    setHydratedOriginal(originalSessionId);
    setStudents(
      data.sessionsStudents.flatMap((row) =>
        row.student && !row.planned_absence
          ? [{ ...pick(row.student), locked: true }]
          : [],
      ),
    );
    setParents(
      data.sessionsParents.flatMap((row) =>
        row.parent ? [pick(row.parent)] : [],
      ),
    );
    setStaff(
      data.sessionsStaff.flatMap((row) =>
        row.staff && !row.planned_absence
          ? [
              {
                ...pick(row.staff),
                receiver:
                  row.type === "CHECK_IN_RECEIVER" ||
                  (sessionType === "STAFF_INTERVIEW" &&
                    row.type === "TRIAL_TUTOR"),
              },
            ]
          : [],
      ),
    );
    setSubject(data.session.subject ?? null);
    if (data.session.start_at && data.session.end_at) {
      const wall = wallTimeOf(data.session.start_at, venueTimezone);
      setDate(wall.date);
      setTime(wall.time);
      setInputClock("venue");
      setRetainedStart(data.session.start_at);
      setDuration(
        (new Date(data.session.end_at).getTime() -
          new Date(data.session.start_at).getTime()) /
          60000,
      );
    }
  }, [isOpen, originalSessionId, original.data, sessionType, hydratedOriginal, venue.data, venueTimezone]);
  useEffect(() => {
    if (isOpen && !originalSessionId && !durationEdited.current)
      setDuration(defaultDuration);
  }, [isOpen, originalSessionId, defaultDuration]);
  const initialStudent = useQuery({
    queryKey: ["students", initialStudentId],
    queryFn: () => studentsApi.getStudent(initialStudentId!),
    enabled: isOpen && includesFamily && !!initialStudentId,
  });
  useEffect(() => {
    if (isOpen && includesFamily && initialStudent.data)
      setStudents((rows) => append(rows, pick(initialStudent.data!)));
  }, [isOpen, includesFamily, initialStudent.data]);
  const studentIds = includesFamily ? students.map((row) => row.id) : [];
  const parentIds = includesFamily ? parents.map((row) => row.id) : [];
  const staffIds = staff.map((row) => row.id);
  const family = useQuery({
    queryKey: ["meeting-family", studentIds, parentIds],
    queryFn: () => getMeetingFamilySuggestions(studentIds, parentIds),
    enabled: isOpen && includesFamily && !createdId,
  });
  const candidateStarts = useMemo(
    () => possibleSchedulingInstants({ date, time }, timezone),
    [date, time, timezone],
  );
  const retainedWall = retainedStart ? wallTimeOf(retainedStart, timezone) : null;
  const startAt = retainedWall?.date === date && retainedWall.time === time
    ? retainedStart
    : candidateStarts.length === 1 ? candidateStarts[0] : null;

  const changeInputClock = (clock: "venue" | "calendar") => {
    if (clock === inputClock) return;
    if (startAt) {
      const next = wallTimeOf(startAt, clock === "venue" ? venueTimezone : calendarTimezone);
      setDate(next.date);
      setTime(next.time);
      setRetainedStart(startAt);
    }
    setInputClock(clock);
  };

  const input: ManualMeetingInput | null = venue.data && startAt && Number.isFinite(duration) && duration > 0 ? {
    type: sessionType,
    startAt,
    endAt: new Date(Date.parse(startAt) + duration * 60_000).toISOString(),
    studentIds,
    parentIds,
    staffIds,
    receiverStaffIds: staff.filter((row) => row.receiver).map((row) => row.id),
    subjectId: subject?.id ?? originalSubjectId ?? null,
    originalSessionId,
    ...(managedMeeting ? { format } : {}),
  } : null;
  const warnings = useQuery({
    queryKey: ["manual-meeting-warnings", input],
    queryFn: () => getManualMeetingWarnings(input!),
    enabled: isOpen && step > 0 && !!input && !createdId,
  });
  const title = formatSessionType(sessionType);
  const recipients: NotifyRecipient[] = useMemo(
    () => [
      ...(includesFamily ? students : []).map((row) => ({
        ...row,
        type: "student" as const,
      })),
      ...(includesFamily ? (family.data?.parents ?? []) : []).map((row) => ({
        ...pick(row),
        type: "parent" as const,
      })),
      ...(includesFamily ? parents : []).map((row) => ({
        ...row,
        type: "parent" as const,
      })),
      ...staff.map((row) => ({ ...row, type: "staff" as const })),
    ],
    [students, parents, staff, family.data?.parents, includesFamily],
  );
  const originalReady =
    !originalSessionId ||
    (hydratedOriginal === originalSessionId && !original.isError);
  const messageStart = input?.startAt;
  const invitations = messageInvitations.data?.invitations;
  const draftForRecipient = useCallback((recipient: NotifyRecipient) => {
    const invitation = invitations?.find((row) => row.recipientId === recipient.id && row.recipientKind === recipient.type);
    const when = messageStart ? ` for ${formatMeetingStart(messageStart, venueTimezone)} (${venueTimezone.replaceAll('_', ' ')})` : '';
    return `Hi, your ${title.toLowerCase()} is booked${when}.${invitation ? `\n\nView your booking: ${invitation.url}` : ''}`;
  }, [invitations, messageStart, title, venueTimezone]);
  const submit = async () => {
    if (!input || busy || !originalReady) return;
    if (trialPlan) {
      if (input.studentIds.length) trialPlan.onConfirm({ input, parents, staff });
      return;
    }
    setBusy(true);
    try {
      const id = await createManualMeeting(input);
      setCreatedId(id);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["sessions"] }),
        queryClient.invalidateQueries({ queryKey: manualMeetingQueryKey(id) }),
      ]);
    } catch (error) {
      toast({
        title: "Could not book meeting",
        description: error instanceof Error ? error.message : "Try again",
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  };
  const finish = () => {
    if (createdId) props.onBookingCreated?.(createdId, staffIds);
    onClose();
  };
  const staffControl = (
    <MeetingEntitySearchAdd
      includeInactive
      kind="staff"
      placeholder="Search staff…"
      existingIds={staffIds}
      onPick={async (row) =>
        setStaff((rows) =>
          append(rows, {
            ...pick(row),
            receiver: step === 0 && sessionType === "STAFF_INTERVIEW",
          }),
        )
      }
      onCreate={
        step === 0 && sessionType === "STAFF_INTERVIEW"
          ? () => setAddStaffOpen(true)
          : undefined
      }
    />
  );
  const availabilityNotice = warnings.isError ? (
    <p role="status" className="rounded-md border border-amber-300 p-3 text-sm">
      Availability could not be checked. You can still proceed.
    </p>
  ) : warnings.isPending ? (
    <p role="status" className="text-sm text-muted-foreground">
      Checking staff availability…
    </p>
  ) : warnings.data?.length ? (
    <div
      role="status"
      className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
    >
      <p className="flex items-center gap-2 font-medium">
        <AlertTriangle className="h-4 w-4" />
        Staff may be unavailable. You can still proceed.
      </p>
      <ul className="mt-2 list-disc pl-5">
        {warnings.data.map((warning, index) => (
          <li key={index}>
            {staff.find((row) => row.id === warning.staff_id)?.label ??
              "Staff member"}
            : {warning.reason}
          </li>
        ))}
      </ul>
    </div>
  ) : null;
  return (
    <>
      <AdminDialogShell
        open={isOpen}
        onClose={createdId ? finish : onClose}
        title={trialPlan ? "Plan trial session" : `${originalSessionId ? 'Edit' : 'Book'} ${title}`}
        subtitle={
          createdId
            ? managedMeeting ? originalSessionId ? 'Meeting updated' : 'Booked' : "Meeting booked — send an optional message"
            : `${step + 1} of 3 · ${["People", "Schedule", "Preview and confirm"][step]}`
        }
        fillHeight
        closeDisabled={busy}
        contentClassName={step === 1 ? "md:max-w-6xl" : undefined}
        footer={
          createdId ? (
            <Button onClick={finish}>Done</Button>
          ) : (
            <>
              <Button
                variant="outline"
                onClick={() => (step ? setStep(step - 1) : onClose())}
                disabled={busy}
              >
                {step ? "Back" : "Cancel"}
              </Button>
              <Button
                onClick={() => (step === 2 ? void submit() : setStep(step + 1))}
                disabled={
                  busy ||
                  !originalReady ||
                  (Boolean(trialPlan) && studentIds.length === 0) ||
                  (step > 0 &&
                    (!input ||
                      (sessionType === "DRAFTING" && !input.subjectId)))
                }
              >
                {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {step === 2 ? (trialPlan ? "Save trial time" : originalSessionId ? 'Save changes' : "Confirm booking") : "Next"}
              </Button>
            </>
          )
        }
      >
        {createdId ? (
          managedMeeting ? (
            <div className="space-y-4">
              <ManualMeetingInvitations sessionId={createdId} />
              {format === 'in_person' && !originalSessionId && (
                <BookingNotifyMessageScreen
                  successMessage={`${title} booked successfully`}
                  recipients={recipients.filter((person) => invitations?.some((invitation) => invitation.recipientId === person.id && invitation.recipientKind === person.type))}
                  draftForRecipient={draftForRecipient}
                  onBeforeSend={async (recipient, body) => {
                    const invitation = invitations?.find((row) => row.recipientId === recipient.id && row.recipientKind === recipient.type);
                    if (invitation && body.includes(invitation.url)) {
                      await updateManualMeeting(createdId, { action: 'select', invitationId: invitation.id });
                    }
                  }}
                />
              )}
            </div>
          ) : sessionType === "DRAFTING" ||
          sessionType === "TRIAL_SESSION" ||
          sessionType === "SUBSIDY_INTERVIEW" ? (
            <BookSessionNotifyStep
              sessionId={createdId}
              sessionType={sessionType}
              successMessage={`${title} booked successfully`}
              additionalRecipients={recipients}
            />
          ) : sessionType === "STAFF_INTERVIEW" ? (
            <StaffInterviewMessageStep
              sessionId={createdId}
              additionalRecipients={recipients}
            />
          ) : (
            <BookingNotifyMessageScreen
              successMessage={`${title} booked successfully`}
              recipients={recipients}
              defaultDraft={input ? `Hi, your ${title.toLowerCase()} is booked for ${formatMeetingStart(input.startAt, venueTimezone)} (${venueTimezone.replaceAll("_", " ")}).` : ""}
            />
          )
        ) : step === 0 ? (
          <div className="space-y-6">
            {!originalReady && (
              <p role="status">
                {original.isError ? (
                  <>
                    Could not load the existing meeting.{" "}
                    <Button
                      variant="outline"
                      onClick={() => void original.refetch()}
                    >
                      Retry
                    </Button>
                  </>
                ) : (
                  "Loading existing meeting…"
                )}
              </p>
            )}
            {originalSessionId && includesFamily && (
              <p className="text-sm text-muted-foreground">
                Remove existing students through Log absence on the session,
                where you can choose their billing treatment.
              </p>
            )}
            {includesFamily && (
              <>
                <MeetingPeopleList
                  title="Students"
                  people={students}
                  onRemove={(id) =>
                    setStudents((rows) => rows.filter((row) => row.id !== id))
                  }
                  addControl={trialPlan ? undefined : (
                    <MeetingEntitySearchAdd
                      includeInactive
                      kind="student"
                      placeholder="Search students…"
                      existingIds={studentIds}
                      onPick={async (row) =>
                        setStudents((rows) => append(rows, pick(row)))
                      }
                      onCreate={
                        sessionType === "TRIAL_SESSION"
                          ? () => setAddStudentOpen(true)
                          : undefined
                      }
                    />
                  )}
                />
                {trialPlan && (
                  <div className="flex flex-wrap gap-2">
                    {trialPlan.students.filter((person) => !studentIds.includes(person.id)).map((person) => (
                      <Button key={person.id} variant="outline" onClick={() => setStudents((rows) => append(rows, person))}>
                        Add student {person.label}
                      </Button>
                    ))}
                  </div>
                )}
                <MeetingPeopleList
                  title="Parents"
                  people={parents}
                  onRemove={(id) =>
                    setParents((rows) => rows.filter((row) => row.id !== id))
                  }
                  addControl={
                    <MeetingEntitySearchAdd
                      includeInactive
                      kind="parent"
                      placeholder="Search parents…"
                      existingIds={parentIds}
                      onPick={async (row) =>
                        setParents((rows) => append(rows, pick(row)))
                      }
                    />
                  }
                />
              </>
            )}
            <MeetingPeopleList
              title="Staff"
              people={staff}
              onRemove={(id) =>
                setStaff((rows) => rows.filter((row) => row.id !== id))
              }
              addControl={staffControl}
              onRoleChange={
                sessionType === "CHECK_IN" || sessionType === "STAFF_INTERVIEW"
                  ? (id, receiver) =>
                      setStaff((rows) =>
                        rows.map((row) =>
                          row.id === id ? { ...row, receiver } : row,
                        ),
                      )
                  : undefined
              }
              receiverLabel={
                sessionType === "STAFF_INTERVIEW"
                  ? "Interview candidate"
                  : "Receiving"
              }
            />
            {trialPlan?.parent && !parentIds.includes(trialPlan.parent.id) && (
              <Button variant="outline" onClick={() => {
                const parent = trialPlan.parent;
                if (parent) setParents((rows) => append(rows, parent));
              }}>
                Add parent {trialPlan.parent.label}
              </Button>
            )}
            {includesFamily && family.isError && (
              <p role="status" className="text-sm text-muted-foreground">
                Family suggestions could not be loaded. You can still add people
                manually.
              </p>
            )}
            {includesFamily &&
              !!(
                family.data?.parents.some((row) => row.id !== trialPlan?.parent?.id) ||
                (!trialPlan && family.data?.students.length)
              ) && (
                <section className="space-y-2">
                  <h3 className="font-semibold">Suggested family members</h3>
                  <div className="flex flex-wrap gap-2">
                    {family.data?.parents.filter((row) => row.id !== trialPlan?.parent?.id).map((row) => (
                      <Button
                        key={`parent-${row.id}`}
                        variant="outline"
                        onClick={() =>
                          setParents((rows) => append(rows, pick(row)))
                        }
                      >
                        Add parent {personName(row)}
                      </Button>
                    ))}
                    {!trialPlan && family.data?.students.map((row) => (
                      <Button
                        key={`student-${row.id}`}
                        variant="outline"
                        onClick={() =>
                          setStudents((rows) => append(rows, pick(row)))
                        }
                      >
                        Add student {personName(row)}
                      </Button>
                    ))}
                  </div>
                </section>
              )}
          </div>
        ) : step === 1 ? (
          <div className="space-y-5">
            <PropertyForm>
              {calendarTimezone !== venueTimezone && (
                <PropertyFormRow label="Enter time in">
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" variant={inputClock === "venue" ? "default" : "outline"}
                      aria-pressed={inputClock === "venue"} onClick={() => changeInputClock("venue")}>
                      {venueTimezone.replaceAll("_", " ")}
                    </Button>
                    <Button type="button" variant={inputClock === "calendar" ? "default" : "outline"}
                      aria-pressed={inputClock === "calendar"} onClick={() => changeInputClock("calendar")}>
                      {calendarTimezone.replaceAll("_", " ")}
                    </Button>
                  </div>
                </PropertyFormRow>
              )}
              <PropertyFormRow label="Date">
                <SmartDatePickerField
                  value={date}
                  onChange={(value) => setDate(value ?? "")}
                />
              </PropertyFormRow>
              <PropertyFormRow label={`Start time (${timezone.replaceAll("_", " ")})`}>
                <TimePicker
                  aria-label="Start time"
                  value={time}
                  onChange={setTime}
                />
              </PropertyFormRow>
              {!venue.data && <p role={venue.isError ? "alert" : "status"} className="text-sm">
                {venue.isError ? "Unable to load the venue timezone." : "Loading venue timezone…"}
              </p>}
              {date && time && !startAt && (candidateStarts.length === 2 ? (
                <PropertyFormRow label="This time occurs twice">
                  <div className="flex flex-wrap gap-2">
                    {candidateStarts.map((instant) => (
                      <Button key={instant} type="button" variant="outline" onClick={() => setRetainedStart(instant)}>
                        UTC{schedulingUtcOffset(instant, timezone)}
                      </Button>
                    ))}
                  </div>
                </PropertyFormRow>
              ) : <p role="alert" className="text-sm text-destructive">Choose a date and time that exists in this timezone.</p>)}
              <PropertyFormRow label="Duration">
                <DurationPicker
                  aria-label="Duration"
                  value={duration}
                  onChange={(value) => {
                    durationEdited.current = true;
                    setDuration(value);
                  }}
                />
              </PropertyFormRow>
              {managedMeeting && (
                <PropertyFormRow label="Format">
                  <div role="radiogroup" aria-label="Meeting format" className="flex flex-wrap gap-4 text-sm">
                    {(['in_person', 'online'] as const).map((option) => (
                      <label key={option} className="inline-flex items-center gap-2">
                        <input type="radio" name="manual-meeting-format" checked={format === option} onChange={() => setFormat(option)} />
                        {option === 'in_person' ? 'In person' : 'Online'}
                      </label>
                    ))}
                  </div>
                </PropertyFormRow>
              )}
              {sessionType === "DRAFTING" && (
                <PropertyFormRow label="Subject">
                  <SubjectSelectPopover
                    selectedSubject={subject}
                    onSelectSubject={setSubject}
                  />
                </PropertyFormRow>
              )}
            </PropertyForm>
            <p className="text-sm text-muted-foreground">
              Selected staff:{" "}
              {staff.map((row) => row.label).join(", ") || "None"}
            </p>
            {availabilityNotice}
            <SessionsCalendarView
              initialDate={date}
              initialViewMode="week"
              expandToSessions
              preview={
                input
                  ? {
                      startAt: input.startAt,
                      endAt: input.endAt,
                      title,
                      description: staff.map((row) => row.label).join(", "),
                    }
                  : undefined
              }
            />
          </div>
        ) : (
          <div className="space-y-4">
            <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-x-4 gap-y-3 text-sm [&>dt]:font-medium [&>dt]:text-muted-foreground [&>dd]:min-w-0 [&>dd]:break-words">
              <dt>Type</dt>
              <dd>{title}</dd>
              {managedMeeting && <><dt>Format</dt><dd>{format === 'online' ? 'Online' : 'In person'}</dd></>}
              <dt>Time ({calendarTimezone.replaceAll("_", " ")})</dt>
              <dd>{input ? formatMeetingStart(input.startAt, calendarTimezone) : "—"}</dd>
              {venueTimezone !== calendarTimezone && <>
                <dt>Venue time ({venueTimezone.replaceAll("_", " ")})</dt>
                <dd>{input ? formatMeetingStart(input.startAt, venueTimezone) : "—"}</dd>
              </>}
              <dt>Duration</dt>
              <dd>{duration} minutes</dd>
              {subject && (
                <>
                  <dt>Subject</dt>
                  <dd>{subject.long_name}</dd>
                </>
              )}
              {includesFamily && (
                <>
                  <dt>Students</dt>
                  <dd>
                    {students.map((row) => row.label).join(", ") || "None"}
                  </dd>
                  <dt>Parents</dt>
                  <dd>
                    {parents.map((row) => row.label).join(", ") || "None"}
                  </dd>
                </>
              )}
              <dt>Staff</dt>
              <dd>
                {staff
                  .map(
                    (row) =>
                      `${row.label}${row.receiver ? (sessionType === "STAFF_INTERVIEW" ? " (candidate)" : " (receiving)") : ""}`,
                  )
                  .join(", ") || "None"}
              </dd>
            </dl>
            {availabilityNotice}
          </div>
        )}
      </AdminDialogShell>
      {addStudentOpen && (
        <AddStudentModal
          bookingIntake
          isOpen={isOpen && addStudentOpen}
          onClose={() => setAddStudentOpen(false)}
          initialPhone={
            props.initialCreateStudent?.phoneOwner === "student"
              ? props.initialCreateStudent.phone
              : undefined
          }
          initialParentPhone={
            props.initialCreateStudent?.phoneOwner === "parent"
              ? props.initialCreateStudent.phone
              : undefined
          }
          onStudentAdded={(person) => {
            setAddStudentOpen(false);
            if (person)
              void studentsApi
                .getStudent(person.id)
                .then((row) => {
                  if (row) setStudents((rows) => append(rows, pick(row)));
                })
                .catch(() =>
                  toast({
                    title: "Student created",
                    description: "Select the new student using Add student.",
                  }),
                );
          }}
        />
      )}
      {addStaffOpen && (
        <AddStaffModal
          isOpen={isOpen && addStaffOpen}
          onClose={() => setAddStaffOpen(false)}
          initialPhone={props.initialStaffPhone}
          initialStatus="TRIAL"
          onStaffAdded={(person) => {
            setAddStaffOpen(false);
            if (person)
              void staffApi
                .getStaff(person.id)
                .then((row) => {
                  if (row)
                    setStaff((rows) =>
                      append(rows, { ...pick(row), receiver: true }),
                    );
                })
                .catch(() =>
                  toast({
                    title: "Staff created",
                    description: "Select the new staff member using Add staff.",
                  }),
                );
          }}
        />
      )}
    </>
  );
}
