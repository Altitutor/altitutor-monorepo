"use client";
import { useRef, useState, type KeyboardEvent } from "react";
import { EmailAttachments } from "./EmailAttachments";
import {
  Button,
  Input,
  SearchableSelect,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  TooltipProvider,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DateTimePickerPopover,
  Badge,
} from "@altitutor/ui";
import {
  FileText,
  Paperclip,
  Clock,
  ArrowUp,
  X,
  Ellipsis,
  LogOut,
  Trash2,
  LoaderCircle,
  CloudCheck,
  CircleAlert,
} from "lucide-react";
import { AdminDialogShell } from "@/shared/components/dialog-shell";
import Link from "next/link";
import { EmailActionGroup } from "./EmailActions";
import type { Editor } from "@tiptap/core";
import {
  EmailBodyEditor,
  EmailFormatting,
  textHtml,
  signatureHtml,
} from "./EmailBodyEditor";
import { EmailIconButton } from "./EmailIconButton";
import { EmailQuotedHistory } from "./EmailMessageBody";
import { EmailRecipients } from "./EmailRecipients";
import { type EmailMessage, type MailboxData } from "../types";
import {
  useEmailDraftEditor,
  type RegisterDraftClose,
  type EmailDraftCloseOutcome,
} from "../hooks/useEmailDraftEditor";
export type {
  RegisterDraftClose,
  EmailDraftCloseOutcome,
} from "../hooks/useEmailDraftEditor";
const addresses = (value: string) =>
  value
    .split(/[,;\n]/)
    .map((part) => part.trim())
    .filter(Boolean);

import {
  useQuickReplyDraft,
  type QuickReplyThread,
} from "@/features/quick-replies/hooks";
import {
  QuickReplyAction,
  UseQuickReply,
  acceptQuickReplyOnTab,
} from "@/features/quick-replies/components/QuickReplyControls";
import type { QuickSuggestions } from "@/features/quick-replies/suggestions";

export function EmailComposer({
  draft,
  mailbox,
  signature,
  initialContent,
  acceptedReply,
  quickReplyThread,
  quickSuggestions,
  onClose,
  draftReady: suppliedDraftReady,
  preparation,
  prepareDraft,
  createOnEdit,
  onSubjectChange,
  disabledReason,
  registerForClose,
  dialogTitle,
}: {
  registerForClose?: RegisterDraftClose;
  disabledReason?: string;
  draft: EmailMessage;
  mailbox: MailboxData;
  dialogTitle?: string;
  signature?: string;
  acceptedReply?: string;
  quickReplyThread?: QuickReplyThread | null;
  quickSuggestions?: QuickSuggestions;
  initialContent?: { subject: string; bodyText: string; to: string[] };
  onClose: (outcome: EmailDraftCloseOutcome) => void;
  onSubjectChange?: (subject: string) => void;
  draftReady?: Promise<{ message?: EmailMessage }>;
  preparation?: Parameters<typeof useEmailDraftEditor>[0]["preparation"];
  prepareDraft?: () => Promise<{ message?: EmailMessage }>;
  createOnEdit?: boolean;
}) {
  const [richEditor, setRichEditor] = useState<Editor | null>(null);
  const [scheduledAt, setScheduledAt] = useState<string | null>(null);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const upload = useRef<HTMLInputElement>(null);
  const bodyEdited = useRef(false);
  const editorState = useEmailDraftEditor({
    draft,
    mailbox,
    signature,
    initialContent,
    acceptedReply,
    onClose,
    draftReady: suppliedDraftReady,
    preparation,
    prepareDraft,
    createOnEdit,
    onSubjectChange,
    disabledReason,
    registerForClose,
  });
  const {
    authored,
    blankParagraph,
    providerHistory,
    content,
    patch,
    message,
    status,
    preparing,
    creationError,
    blocked,
    conflict,
    sending,
    dirty,
    recovery,
    recoverText,
    dismissRecovery,
    chooseVersion,
    pendingRecipients,
    setPendingRecipients,
    showCc,
    setShowCc,
    showBcc,
    setShowBcc,
    queuedFiles,
    uploadFiles,
    dismissUpload,
    attachFiles,
    removeAttachment: undoAttachment,
    save,
    unavailable,
    pendingClose,
    setPendingClose,
    close,
    saveAndClose,
    discardAndClose,
    commandPending,
    closesWithoutSaving,
    beforeLink,
    threadId,
  } = editorState;
  const send = () => editorState.send(scheduledAt ?? undefined);
  const [editedReply, setEditedReply] = useState(
    acceptedReply ?? (draft.bodyText || ""),
  );
  const baseReply =
    quickSuggestions?.reply ??
    quickSuggestions?.followThrough.find((item) => item.reply)?.reply;
  const draftChanged =
    Boolean(editedReply.trim()) && editedReply.trim() !== baseReply;
  const editedSuggestions = useQuickReplyDraft(
    quickReplyThread,
    draftChanged ? editedReply : "",
  );
  const suggestedAction = draftChanged
    ? editedSuggestions?.action
    : quickSuggestions?.action;
  const suggestedReply =
    quickReplyThread && !editedReply.trim() ? baseReply : null;
  function insertQuickReply() {
    if (!suggestedReply || blocked || editedReply.trim()) return;
    const existingHtml =
      content.bodyHtml ?? textHtml(content.bodyText, blankParagraph);
    const signatureOnlyHtml = signature
      ? blankParagraph.repeat(2) + signatureHtml(signature, blankParagraph)
      : "";
    const afterSuggestion =
      authored &&
      signature &&
      !bodyEdited.current &&
      existingHtml === signatureOnlyHtml
        ? existingHtml.slice(blankParagraph.length)
        : existingHtml;
    setEditedReply(suggestedReply);
    patch({
      bodyText: `${suggestedReply}\n\n${content.bodyText}`,
      bodyHtml: textHtml(suggestedReply, blankParagraph) + afterSuggestion,
    });
    richEditor?.commands.focus("start");
  }
  const footer = (
    <div className="flex w-full min-w-0 items-center justify-between gap-2">
      <div className="min-w-0 flex-1 overflow-x-auto overscroll-x-contain">
        <EmailFormatting editor={richEditor} disabled={blocked || sending} />
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-1">
        <EmailActionGroup label="Draft actions">
          <TooltipProvider delayDuration={200}>
            <Tooltip>
              <TooltipTrigger asChild>
                <span>
                  <SearchableSelect
                    items={mailbox.templates}
                    value={null}
                    onValueChange={(template) => {
                      if (template)
                        patch({
                          bodyText: template.body_text,
                          bodyHtml: `${signatureHtml(template.body_text, blankParagraph)}${signature ? blankParagraph + signatureHtml(signature, blankParagraph) : ""}`,
                          ...(template.subject &&
                          (message.draftMode === "new" ||
                            !content.subject.trim())
                            ? { subject: template.subject }
                            : {}),
                        });
                    }}
                    getItemId={(template) => template.id}
                    getItemLabel={(template) => template.name}
                    searchPlaceholder="Search email templates…"
                    footer={
                      <Link
                        href="/settings/email"
                        className="block rounded-md px-3 py-2 text-sm hover:bg-muted"
                      >
                        Manage templates and signature
                      </Link>
                    }
                    trigger={
                      <Button
                        variant="outline"
                        size="icon"
                        className="h-8 w-8 rounded-full"
                        aria-label="Insert email template"
                        disabled={blocked}
                      >
                        <FileText className="h-4 w-4" />
                      </Button>
                    }
                  />
                </span>
              </TooltipTrigger>
              <TooltipContent>Insert email template</TooltipContent>
            </Tooltip>
          </TooltipProvider>
          <EmailIconButton
            label="Attach email file"
            disabled={unavailable}
            onClick={async () => {
              if (dirty && !(await save())) return;
              upload.current?.click();
            }}
          >
            <Paperclip className="h-4 w-4" />
          </EmailIconButton>
        </EmailActionGroup>
        <DateTimePickerPopover
          value={scheduledAt}
          onChange={setScheduledAt}
          label="Schedule email"
          minDate={new Date().toLocaleDateString("en-CA")}
        >
          <EmailIconButton
            className={`h-9 shrink-0 rounded-full ${scheduledAt ? "w-auto px-2.5" : "w-9"}`}
            label={
              scheduledAt
                ? `Scheduled time: ${new Date(scheduledAt).toLocaleString("en-AU")}`
                : "Schedule send"
            }
            disabled={blocked || sending}
          >
            <Clock className="h-4 w-4" />
            {scheduledAt && (
              <span className="ml-1.5 text-xs">
                {new Date(scheduledAt).toLocaleString("en-AU", {
                  day: "numeric",
                  month: "short",
                  hour: "numeric",
                  minute: "2-digit",
                })}
              </span>
            )}
          </EmailIconButton>
        </DateTimePickerPopover>
        <EmailIconButton
          label={scheduledAt ? "Schedule email" : "Send"}
          shortcut={["Meta", "Enter"]}
          variant="default"
          className="h-9 w-9 rounded-full"
          disabled={
            unavailable ||
            !content.bodyText.trim() ||
            !addresses(content.to).length ||
            Object.values(pendingRecipients).some(Boolean) ||
            (scheduledAt !== null &&
              new Date(scheduledAt).getTime() <= Date.now())
          }
          onClick={() => void send()}
        >
          <ArrowUp className="h-4 w-4" />
        </EmailIconButton>
      </div>
    </div>
  );
  const editor = (
    <div className="space-y-3">
      {recovery && (
        <div className="rounded-md bg-muted p-3 text-xs">
          Unsaved text is available from this browser.{" "}
          <Button size="sm" variant="link" onClick={recoverText}>
            Recover text
          </Button>
          <Button size="sm" variant="link" onClick={dismissRecovery}>
            Dismiss
          </Button>
        </div>
      )}
      <div className="space-y-2">
        <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-2 text-sm">
          <span className="text-muted-foreground">From</span>
          <span className="w-fit rounded-md bg-muted px-2 py-1 text-xs">
            Altitutor Admin · {mailbox.mailboxAddress}
          </span>
        </div>
        <div className="grid grid-cols-[4.5rem_minmax(0,1fr)_auto] items-start gap-2 text-sm">
          <span className="pt-2 text-muted-foreground">To</span>
          <EmailRecipients
            label="Email recipients"
            value={addresses(content.to)}
            onChange={(value) => patch({ to: value.join(", ") })}
            onPendingChange={(pending) =>
              setPendingRecipients((all) =>
                all.to === pending ? all : { ...all, to: pending },
              )
            }
            disabled={blocked}
            threadId={threadId}
            mailboxAddress={mailbox.mailboxAddress}
            beforeLink={beforeLink}
          />
          <div className="flex pt-1">
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                setShowCc((value) => !value || pendingRecipients.cc)
              }
            >
              Cc
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                setShowBcc((value) => !value || pendingRecipients.bcc)
              }
            >
              Bcc
            </Button>
          </div>
        </div>
        {showCc && (
          <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-start gap-2 text-sm">
            <span className="pt-2 text-muted-foreground">Cc</span>
            <EmailRecipients
              label="Cc recipients"
              value={addresses(content.cc)}
              onChange={(value) => patch({ cc: value.join(", ") })}
              onPendingChange={(pending) =>
                setPendingRecipients((all) =>
                  all.cc === pending ? all : { ...all, cc: pending },
                )
              }
              disabled={blocked}
              threadId={threadId}
              mailboxAddress={mailbox.mailboxAddress}
              beforeLink={beforeLink}
            />
          </div>
        )}
        {showBcc && (
          <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-start gap-2 text-sm">
            <span className="pt-2 text-muted-foreground">Bcc</span>
            <EmailRecipients
              label="Bcc recipients"
              value={addresses(content.bcc)}
              onChange={(value) => patch({ bcc: value.join(", ") })}
              onPendingChange={(pending) =>
                setPendingRecipients((all) =>
                  all.bcc === pending ? all : { ...all, bcc: pending },
                )
              }
              disabled={blocked}
              threadId={threadId}
              mailboxAddress={mailbox.mailboxAddress}
              beforeLink={beforeLink}
            />
          </div>
        )}
        <label className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-2 text-sm">
          <span className="text-muted-foreground">Subject</span>
          <Input
            aria-label="Email subject"
            value={content.subject}
            disabled={blocked}
            className="border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
            onChange={(event) => patch({ subject: event.target.value })}
          />
        </label>
      </div>
      {quickReplyThread && suggestedAction && !blocked && (
        <QuickReplyAction
          action={suggestedAction}
          onInsert={suggestedReply ? insertQuickReply : undefined}
        />
      )}
      <div className="border-t pt-3">
        {suggestedReply && !blocked && (
          <div className="grid gap-1">
            <p className="whitespace-pre-wrap text-sm text-muted-foreground">
              {suggestedReply}
            </p>
            <UseQuickReply onInsert={insertQuickReply} />
          </div>
        )}
        <div
          onKeyDownCapture={(event) => {
            if (!blocked)
              acceptQuickReplyOnTab(event, suggestedReply, insertQuickReply);
          }}
        >
          <EmailBodyEditor
            authored={authored}
            html={content.bodyHtml ?? textHtml(content.bodyText, blankParagraph)}
            disabled={blocked}
            onChange={(body) => {
              bodyEdited.current = true;
              if (quickReplyThread) {
                const text = body.bodyText;
                const boundary = signature ? text.indexOf(signature) : -1;
                setEditedReply(
                  boundary >= 0 ? text.slice(0, boundary).trim() : text,
                );
              }
              patch(body);
            }}
            onEditorReady={setRichEditor}
          />
        </div>
        {providerHistory && (
          <EmailQuotedHistory key={providerHistory} history={providerHistory} html />
        )}
      </div>
      {creationError && (
        <p role="alert" className="text-xs text-destructive">
          {creationError}
        </p>
      )}
      <input
        type="file"
        ref={upload}
        className="hidden"
        multiple
        onChange={(event) => {
          attachFiles(Array.from(event.target.files ?? []));
          event.target.value = "";
        }}
      />
      <div className="flex items-center justify-end gap-2 text-xs text-muted-foreground">
        {/(?:failed|could not|changed|rejected|unresolved|invalid|require|restricted|choose|enter|resolve)/i.test(
          status,
        ) && <p role="alert">{status}</p>}
      </div>
      {conflict && (
        <div className="rounded-md border p-3 text-xs">
          <p className="font-medium">Latest Microsoft draft</p>
          <p className="mt-2 whitespace-pre-wrap">{conflict.bodyText}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={!conflict.draft}
              onClick={() => chooseVersion(true)}
            >
              Keep my text and save against this version
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => chooseVersion(false)}
            >
              Use Microsoft version
            </Button>
          </div>
        </div>
      )}
    </div>
  );
  function handleSendShortcut(event: KeyboardEvent<HTMLElement>) {
    if (
      event.currentTarget.contains(event.target as Node) &&
      !event.repeat &&
      (event.metaKey || event.ctrlKey) &&
      event.key === "Enter" &&
      !event.altKey &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      event.stopPropagation();
      void send();
    }
  }

  const draftControls = (
    <div className="flex shrink-0 items-center gap-2">
      <DropdownMenu
        open={Boolean(pendingClose)}
        onOpenChange={(open) => {
          if (open) close();
          else setPendingClose(null);
        }}
      >
        <DropdownMenuTrigger asChild>
          <EmailIconButton
            label={dialogTitle ? "Draft options" : "Close editor"}
            destructive={!dialogTitle}
            variant="ghost"
            onClick={close}
          >
            {dialogTitle ? (
              <Ellipsis className="h-4 w-4" />
            ) : (
              <X className="h-4 w-4" />
            )}
          </EmailIconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="w-52"
          aria-label="Draft options"
        >
          <DropdownMenuItem
            className="justify-start"
            disabled={
              sending ||
              queuedFiles > 0 ||
              preparing ||
              commandPending ||
              Boolean(creationError) ||
              Object.values(pendingRecipients).some(Boolean)
            }
            onClick={() => void saveAndClose()}
          >
            <LogOut className="mr-2 h-4 w-4" />
            Close draft
          </DropdownMenuItem>
          <DropdownMenuItem
            className="justify-start text-destructive focus:bg-destructive/10 focus:text-destructive"
            disabled={
              sending ||
              queuedFiles > 0 ||
              preparing ||
              commandPending ||
              blocked
            }
            onClick={() => void discardAndClose()}
          >
            <Trash2 className="mr-2 h-4 w-4" />
            {closesWithoutSaving ? "Close without saving" : "Delete draft"}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <TooltipProvider delayDuration={200}>
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              role="status"
              aria-label={disabledReason ?? status}
              tabIndex={0}
              className="inline-flex h-7 w-7 items-center justify-center text-muted-foreground"
            >
              {preparing || queuedFiles || sending || commandPending ? (
                <LoaderCircle className="h-4 w-4 animate-spin" />
              ) : /(?:failed|could not|changed|rejected|unresolved|invalid|restricted)/i.test(
                  status,
                ) ? (
                <CircleAlert className="h-4 w-4 text-destructive" />
              ) : (
                <CloudCheck className="h-4 w-4" />
              )}
            </span>
          </TooltipTrigger>
          <TooltipContent>{disabledReason ?? status}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
    </div>
  );
  const composer = (
    <section
      className={
        dialogTitle
          ? `relative space-y-4 ${draggingFiles ? "bg-primary/10" : "bg-background"}`
          : `relative m-4 space-y-4 rounded-2xl p-4 ring-1 ring-inset ${draggingFiles ? "bg-primary/10 ring-primary/50" : "bg-muted/60 ring-border/40"}`
      }
      onDragOverCapture={(event) => {
        if (event.dataTransfer.types.includes("Files")) {
          event.preventDefault();
          event.stopPropagation();
          event.dataTransfer.dropEffect = "copy";
          setDraggingFiles(true);
        }
      }}
      onDragLeaveCapture={(event) => {
        if (
          !(event.relatedTarget instanceof Node) ||
          !event.currentTarget.contains(event.relatedTarget)
        )
          setDraggingFiles(false);
      }}
      onDropCapture={(event) => {
        if (!event.dataTransfer.files.length) return;
        event.preventDefault();
        event.stopPropagation();
        setDraggingFiles(false);
        attachFiles(Array.from(event.dataTransfer.files));
      }}
      onKeyDownCapture={dialogTitle ? undefined : handleSendShortcut}
      aria-label="Shared email draft"
      data-email-shortcut-scope="typing"
    >
      {!dialogTitle && (
        <header className="flex items-center justify-between gap-2">
          {draftControls}
          <Badge variant="secondary" className="rounded-full">
            Draft
          </Badge>
        </header>
      )}
      {draggingFiles && (
        <p className="pointer-events-none absolute inset-x-4 top-12 z-10 rounded-lg bg-primary p-3 text-center text-sm text-primary-foreground">
          Drop files to attach
        </p>
      )}
      {editor}
      {uploadFiles.length > 0 && (
        <ul aria-label="File uploads" className="space-y-2">
          {uploadFiles.map((file) => (
            <li
              key={file.id}
              className="rounded-lg border bg-background/30 px-3 py-2 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate">{file.name}</span>
                {file.state === "error" ? (
                  <EmailIconButton
                    label={`Dismiss failed upload ${file.name}`}
                    destructive
                    variant="ghost"
                    className="h-6 w-6 border-0"
                    onClick={() => dismissUpload(file.id)}
                  >
                    <Trash2 className="h-3 w-3" />
                  </EmailIconButton>
                ) : (
                  <span className="shrink-0 text-muted-foreground">
                    {file.state === "queued"
                      ? "Waiting…"
                      : file.percent >= 100
                        ? "Finishing attachment…"
                        : `${file.percent}%`}
                  </span>
                )}
              </div>
              {file.state === "error" ? (
                <p role="alert" className="mt-1 text-destructive">
                  {file.error}
                </p>
              ) : (
                <progress
                  aria-label={`Uploading ${file.name}`}
                  value={file.percent}
                  max={100}
                  className="mt-2 h-1 w-full accent-primary"
                />
              )}
            </li>
          ))}
        </ul>
      )}
      <EmailAttachments
        id={message.id}
        enabled={Boolean(message.hasAttachments)}
        disabled={unavailable}
        onRemove={(file) => undoAttachment(file.id, file.name)}
      />
      {scheduledAt && new Date(scheduledAt).getTime() <= Date.now() && (
        <p role="alert" className="text-xs text-destructive">
          Choose a future send time or clear the schedule.
        </p>
      )}
      {!dialogTitle && <div className="min-w-0 border-t pt-3">{footer}</div>}
    </section>
  );

  if (!dialogTitle) return composer;
  return (
    <AdminDialogShell
      open
      fillHeight
      title={dialogTitle}
      headerActions={
        <Badge variant="secondary" className="rounded-full">
          Draft
        </Badge>
      }
      footer={
        <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:flex-nowrap">
          {draftControls}
          <div className="min-w-0 flex-1">{footer}</div>
        </div>
      }
      onClose={close}
      contentClassName="md:max-w-4xl"
      dialogContentProps={{
        hideCloseButton: true,
        primaryShortcut: false,
        dismissOnOverlay: false,
        "aria-describedby": undefined,
        onKeyDownCapture: handleSendShortcut,
      }}
    >
      {composer}
    </AdminDialogShell>
  );
}
