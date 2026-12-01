"use client";

import { useState, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@altitutor/ui";
import { useCurrentStaff } from "@/shared/hooks";
import { useQuickActions } from "@/shared/contexts/QuickActionsContext";
import { useBookConversationMeeting } from "@/features/messages/components/BookMeetingMenu";
import { EmailContextLinkPicker } from "@/features/email/components/EmailContextLinks";
import { EnquiryAction } from "@/features/onboarding/components/EnquiryAction";
import { useRefreshQuickReplies } from "../hooks";
import type { FollowThrough, SuggestedAction } from "../suggestions";

const LogAbsenceDialog = dynamic(() => import("@/features/sessions/components/absences/LogAbsenceDialog")
  .then((module) => module.LogAbsenceDialog));

export function acceptQuickReplyOnTab(event: KeyboardEvent, reply: string | null | undefined, insert: () => void) {
  if (event.key !== "Tab" || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey || !reply || event.defaultPrevented) return;
  event.preventDefault();
  insert();
}

export function UseQuickReply({ onInsert }: { onInsert: () => void }) {
  return (
    <button
      type="button"
      className="inline-flex w-fit items-center gap-1 rounded px-1 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      aria-label="Use suggested reply"
      onClick={onInsert}
    >
      Use suggested reply <kbd className="rounded border px-1 text-[10px]">Tab</kbd>
    </button>
  );
}

export function QuickReplyAction({ action, onInsert, followThrough }: {
  action: SuggestedAction | null;
  onInsert?: () => void;
  followThrough?: boolean;
}) {
  const { data: staff } = useCurrentStaff();
  const router = useRouter();
  const bookMeeting = useBookConversationMeeting(action?.kind === "meeting" ? action.contact : null);
  const { openCreateTaskDialog } = useQuickActions();
  const refresh = useRefreshQuickReplies();
  const [absenceOpen, setAbsenceOpen] = useState(false);
  if (!action) return null;
  if (action.kind === "link-student") return <EmailContextLinkPicker threadId={action.threadId} studentOnly onLinked={() => { void refresh(); }} />;
  if (action.kind === "enquiry") return <EnquiryAction source={action.source} active suggested onClosed={() => { void refresh(); }} />;
  const linkTask = (source: { kind: "email" | "message"; id: string }, requireAssignee = false) => openCreateTaskDialog({
    type: source.kind, id: source.id, label: source.kind === "email" ? "Email" : "Message",
  }, { requireAssignee });
  if (action.kind === "placement") return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="h-7 rounded-full px-2.5 text-xs">
          Review subject request
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuItem onSelect={() => linkTask(action.source, true)}>Assign task to communications lead</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => router.push(`/students/${action.studentId}?enrol=open`)}>
          Open class enrolment for lead review
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const launch = () => {
    switch (action.kind) {
      case "absence": return setAbsenceOpen(true);
      case "existing-enquiry": return router.push(`/students?relationship=trial&journey=${encodeURIComponent(action.journeyId)}`);
      case "clarify": return onInsert?.();
      case "follow-up": return linkTask(action.source);
      case "meeting": return bookMeeting(action.meeting);
    }
  };
  const label = action.kind === "absence" ? followThrough ? "Review absence" : "Log absence"
    : action.kind === "existing-enquiry" ? "Review existing enquiry"
    : action.kind === "clarify" ? "Ask for clarification"
    : action.kind === "follow-up" ? "Set follow-up"
    : action.kind === "meeting" ? meetingLabels[action.meeting] : null;
  if (!label || (action.kind === "clarify" && !onInsert)) return null;
  return (
    <>
      <Button type="button" variant="outline" size="sm" className="h-7 rounded-full px-2.5 text-xs" onClick={launch}>
        {label}
      </Button>
      {action.kind === "absence" && absenceOpen && staff?.id && (
        <LogAbsenceDialog
          isOpen initialStudentId={action.studentId} initialSessionId={action.sessionId} staffId={staff.id}
          onClose={() => { setAbsenceOpen(false); void refresh(); }}
        />
      )}
    </>
  );
}

const meetingLabels = {
  "trial": "Book trial",
  "check-in": "Book check-in",
  "subsidy": "Book subsidy interview",
  "drafting": "Book drafting session",
  "staff-interview": "Book staff interview",
  "admin-meeting": "Book admin meeting",
};

export function QuickReplyFollowThrough({ followThrough, earlier = false }: { followThrough: FollowThrough; earlier?: boolean }) {
  const router = useRouter();
  const label = followThrough.state === "confirm" ? "Replacement booked. Confirmation is still due."
    : followThrough.state === "mismatch" ? "The recorded absence doesn’t match this promise."
    : "The promised absence action is still open.";
  return (
    <aside className="mt-2 flex flex-wrap items-center justify-end gap-2 rounded-md border bg-muted/30 px-2 py-1.5 text-left text-xs">
      <span>{earlier ? `Earlier message · ${label}` : label}</span>
      {followThrough.state === "open" && <QuickReplyAction action={followThrough.action} followThrough />}
      {followThrough.state === "mismatch" && (
        <Button variant="outline" size="sm" onClick={() => router.push(`/sessions/${followThrough.action.sessionId}`)}>
          Review recorded absence
        </Button>
      )}
    </aside>
  );
}
