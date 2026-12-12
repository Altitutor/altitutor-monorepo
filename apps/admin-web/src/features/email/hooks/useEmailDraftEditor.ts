"use client";
import {
  useEffect,
  useRef,
  useState,
  type MutableRefObject,
} from "react";
import { z } from "zod";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAccessoryTab } from "@/shared/contexts/AccessoryTabContext";
import { useEmailCommand } from "../api/client";
import {
  uploadEmailAttachment,
  EmailAttachmentUploadError,
} from "../api/attachments";
import { emailAttachmentKey, type EmailAttachment } from "../api/attachments";
import {
  formatAuthoredMail,
  preserveRecoveredMail,
  readPreservedMail,
} from "../authored-spacing";
import { joinProviderHtml, splitProviderHtml } from "../provider-history";
import {
  blankMailParagraph,
  hardBreakMailParagraph,
  signatureHtml,
  textHtml,
} from "../draft-content";
import {
  draftResponseSchema,
  draftContentSchema,
  type EmailMessage,
  type MailboxData,
  type EmailCommand,
} from "../types";
const addresses = (value: string) =>
  value
    .split(/[,;\n]/)
    .map((part) => part.trim())
    .filter(Boolean);
type Content = {
  subject: string;
  bodyText: string;
  bodyHtml?: string;
  to: string;
  cc: string;
  bcc: string;
};
type DraftRecovery = Content & { authoredBodyOnly?: boolean };
export type RegisterDraftClose = (
  id: string,
  prepare: () => Promise<boolean>,
) => () => void;
export type EmailDraftCloseOutcome = "kept" | "removed";

type Preparation = {
  ready: Promise<{ message?: EmailMessage }>;
  identity: MutableRefObject<EmailMessage>;
};

export function useEmailDraftEditor({
  draft,
  mailbox,
  signature,
  initialContent,
  acceptedReply,
  onClose,
  draftReady: suppliedDraftReady,
  preparation,
  prepareDraft: suppliedPrepareDraft,
  createOnEdit,
  onSubjectChange,
  disabledReason,
  registerForClose,
}: {
  draft: EmailMessage;
  mailbox: MailboxData;
  signature?: string;
  initialContent?: { subject: string; bodyText: string; to: string[] };
  acceptedReply?: string;
  onClose: (outcome: EmailDraftCloseOutcome) => void;
  draftReady?: Promise<{ message?: EmailMessage }>;
  preparation?: Preparation;
  prepareDraft?: () => Promise<{ message?: EmailMessage }>;
  createOnEdit?: boolean;
  onSubjectChange?: (subject: string) => void;
  disabledReason?: string;
  registerForClose?: RegisterDraftClose;
}) {
  const command = useEmailCommand();
  const queryClient = useQueryClient();
  const prepareDraft =
    suppliedPrepareDraft ??
    (createOnEdit
      ? async () =>
          draftResponseSchema.parse(
            await command.mutateAsync({ action: "draft", mode: "new" }),
          )
      : undefined);
  const [pendingRecipients, setPendingRecipients] = useState({
    to: false,
    cc: false,
    bcc: false,
  });
  const [showCc, setShowCc] = useState(Boolean(draft.cc.length));
  const [showBcc, setShowBcc] = useState(Boolean(draft.bcc.length));
  const existingProvider = useRef(draft);
  const provider = preparation?.identity ?? existingProvider;
  const deferredDraft = useRef<Promise<{ message?: EmailMessage }> | null>(
    null,
  );
  const [startedDraft, setStartedDraft] = useState<Promise<{
    message?: EmailMessage;
  }> | null>(null);
  const draftReady = preparation?.ready ?? suppliedDraftReady ?? startedDraft;
  const [preparing, setPreparing] = useState(Boolean(draftReady));
  const [creationError, setCreationError] = useState("");
  const scope = useAccessoryTab();
  const [pendingClose, setPendingClose] = useState<
    ((outcome: EmailDraftCloseOutcome) => void) | null
  >(null);
  const [saveRevision, setSaveRevision] = useState(0);
  const [message, setMessage] = useState(draft);
  const authored =
    draft.draftMode === "new" ||
    draft.draftMode === "reply" ||
    draft.draftMode === "replyAll";
  function draftBody(bodyHtml?: string | null) {
    const recovered =
      authored && bodyHtml ? readPreservedMail(bodyHtml) : undefined;
    if (recovered !== undefined)
      return {
        main: recovered,
        history: "",
        wrapperDepth: 0,
        originalHtml: bodyHtml,
        preserve: true,
      };
    return authored && bodyHtml
      ? { ...splitProviderHtml(bodyHtml, true), originalHtml: bodyHtml, preserve: false }
      : { main: bodyHtml, history: "", wrapperDepth: 0, originalHtml: bodyHtml, preserve: false };
  }
  // Keep recognized provider history out of TipTap, which can flatten its marker.
  const [sourceBody, setDraftBody] = useState(() => draftBody(draft.bodyHtml));
  const { main: initialHtml, history: providerHistory, originalHtml } = sourceBody;
  const blankParagraph = authored ? blankMailParagraph : hardBreakMailParagraph;
  const lastSavedContent = useRef<Content | null>(null);
  const [content, setContent] = useState<Content>(() => ({
    subject: initialContent?.subject ?? draft.subject,
    bodyText:
      initialContent?.bodyText ??
      (acceptedReply ? `${acceptedReply}\n\n` : "") +
        (signature
          ? `\n\n${signature}${draft.bodyText ? `\n\n${draft.bodyText}` : ""}`
          : draft.bodyText),
    bodyHtml: initialContent
      ? textHtml(initialContent.bodyText, blankParagraph)
      : (acceptedReply ? textHtml(acceptedReply, blankParagraph) : "") +
        (signature
          ? (authored && !acceptedReply ? blankParagraph : "") +
            blankParagraph +
            signatureHtml(signature, blankParagraph) +
            (initialHtml ??
              (authored && !draft.bodyText
                ? ""
                : textHtml(draft.bodyText, blankParagraph)))
          : (initialHtml ?? textHtml(draft.bodyText, blankParagraph))),
    to: (initialContent?.to ?? draft.to).join(", "),
    cc: draft.cc.join(", "),
    bcc: draft.bcc.join(", "),
  }));
  const initialEditorContent = useRef(content);
  const [dirty, setDirty] = useState(
    !prepareDraft && Boolean(signature || acceptedReply || initialContent),
  );
  const [status, setStatus] = useState(
    draftReady
      ? "Preparing Microsoft draft… You can keep typing."
      : prepareDraft
        ? "New email"
        : "Shared draft in Microsoft",
  );
  const [conflict, setConflict] = useState<EmailMessage | null>(null);
  const [blockedByConflict, setBlocked] = useState(false);
  const blocked = blockedByConflict || Boolean(disabledReason);
  const [sending, setSending] = useState(false);
  const [recovery, setRecovery] = useState<DraftRecovery | null>(null);
  const [preserveRecoveredBody, setPreserveRecoveredBody] = useState(
    sourceBody.preserve,
  );
  const editToken = useRef<string | null>(null);
  const busy = useRef(false);
  const idleWaiters = useRef<Array<() => void>>([]);
  const attachmentQueue = useRef(Promise.resolve());
  const [queuedFiles, setQueuedFiles] = useState(0);
  const nextFile = useRef(0);
  const [uploadFiles, setUploadFiles] = useState<
    Array<{
      id: number;
      name: string;
      percent: number;
      state: "queued" | "uploading" | "error";
      error?: string;
    }>
  >([]);

  const current = useRef(content);
  current.current = content;
  const version = useRef(message.changeKey ?? "");
  const recoveryRead = useRef(false);
  const [recoveryKey, setRecoveryKey] = useState(
    `email-draft-recovery:${mailbox.currentStaffId}:${draft.id}`,
  );
  useEffect(() => {
    if (!draftReady) return;
    let alive = true;
    void draftReady
      .then((result) => {
        if (!alive) return;
        if (!result.message)
          throw new Error("Could not create Microsoft draft.");
        provider.current = result.message;
        const prepared = result.message;
        // A new inline draft keeps its local envelope. Existing compose flows
        // adopt the provider's reply defaults in fields the user hasn't edited.
        if (!prepareDraft) {
          setContent((all) => ({
            ...all,
            subject:
              all.subject === initialEditorContent.current.subject
                ? prepared.subject
                : all.subject,
            to:
              all.to === initialEditorContent.current.to
                ? prepared.to.join(", ")
                : all.to,
            cc:
              all.cc === initialEditorContent.current.cc
                ? prepared.cc.join(", ")
                : all.cc,
            bcc:
              all.bcc === initialEditorContent.current.bcc
                ? prepared.bcc.join(", ")
                : all.bcc,
          }));
        }
        if (prepared.cc.length) setShowCc(true);
        if (prepared.bcc.length) setShowBcc(true);
        const providerRecoveryKey = `email-draft-recovery:${mailbox.currentStaffId}:${result.message.id}`;
        try {
          localStorage.setItem(
            providerRecoveryKey,
            JSON.stringify({ ...current.current, authoredBodyOnly: authored }),
          );
          localStorage.removeItem(recoveryKey);
        } catch {
          /* Recovery is optional; text stays in the mounted editor. */
        }
        setRecoveryKey(providerRecoveryKey);
        version.current = result.message.changeKey ?? "";
        setMessage(result.message);
        setPreparing(false);
        setStatus("Shared draft in Microsoft");
      })
      .catch(() => {
        if (alive) {
          setPreparing(false);
          setCreationError(
            "Could not create the Microsoft draft. Your text is kept here; close only after copying it or retry by reopening Compose.",
          );
        }
      });
    return () => {
      alive = false;
    };
    // A preparation belongs to this mounted draft; recovery-key promotion must
    // not re-run its completion and clear the editor's recovery snapshot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftReady]);
  useEffect(() => {
    if (recoveryRead.current) return;
    recoveryRead.current = true;
    editToken.current = crypto.randomUUID();
    try {
      const value: unknown = JSON.parse(
        localStorage.getItem(recoveryKey) ?? "null",
      );
      const parsed = z
        .object({
          subject: z.string(),
          bodyText: z.string(),
          bodyHtml: z.string().optional(),
          authoredBodyOnly: z.boolean().optional(),
          to: z.string(),
          cc: z.string(),
          bcc: z.string(),
        })
        .safeParse(value);
      if (parsed.success) setRecovery(parsed.data);
    } catch {
      /* A blocked store does not prevent shared drafts. */
    }
    // Read recovery once for the draft that was opened. Provider-ID promotion is our own write.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!dirty) return;
    try {
      localStorage.setItem(
        recoveryKey,
        JSON.stringify({
          ...content,
          authoredBodyOnly: authored && !preserveRecoveredBody,
        }),
      );
    } catch {
      /* Text remains available in this editor. */
    }
  }, [authored, content, dirty, preserveRecoveredBody, recoveryKey]);
  function outgoingHtml(snapshot: Content, includeSpacing = true) {
    const keepSource =
      providerHistory && originalHtml && snapshot.bodyHtml === initialHtml;
    const bodyHtml = keepSource ? originalHtml : snapshot.bodyHtml;
    const history = keepSource ? "" : providerHistory;
    const join = (main: string) => joinProviderHtml(main, history, history ? sourceBody.wrapperDepth : 0);
    const unformatted = history ? join(bodyHtml ?? "") : bodyHtml;
    if (!authored || !includeSpacing || (preserveRecoveredBody && !bodyHtml))
      return unformatted;
    const html = bodyHtml ?? textHtml(snapshot.bodyText, blankParagraph);
    const formatted = join(
      preserveRecoveredBody ? preserveRecoveredMail(html) : formatAuthoredMail(html),
    );
    if (draftContentSchema.shape.bodyHtml.safeParse(formatted).success)
      return formatted;
    if (preserveRecoveredBody) return unformatted;
    const withBlankLines = join(formatAuthoredMail(html, false));
    return draftContentSchema.shape.bodyHtml.safeParse(withBlankLines).success
      ? withBlankLines
      : unformatted;
  }
  async function save() {
    if (
      busy.current ||
      blocked ||
      conflict ||
      preparing ||
      creationError ||
      provider.current.id.startsWith("local:")
    )
      return false;
    const snapshot = current.current;
    if (
      ![
        ...addresses(snapshot.to),
        ...addresses(snapshot.cc),
        ...addresses(snapshot.bcc),
      ].every((address) => z.string().email().safeParse(address).success)
    ) {
      setStatus("Enter valid email recipients to save this draft.");
      return false;
    }
    busy.current = true;
    setStatus("Saving shared draft…");
    try {
      const result = draftResponseSchema.parse(
        await command.mutateAsync({
          action: "save",
          id: provider.current.id,
          editToken: (editToken.current ??= crypto.randomUUID()),
          content: {
            expectedChangeKey: version.current,
            subject: snapshot.subject,
            bodyText: snapshot.bodyText,
            bodyHtml: outgoingHtml(snapshot),
            to: addresses(snapshot.to),
            cc: addresses(snapshot.cc),
            bcc: addresses(snapshot.bcc),
          },
        }),
      );
      if (result.state === "conflict") {
        setConflict(result.message ?? null);
        setStatus(
          "This draft changed in another client. Your text is preserved here.",
        );
        return false;
      }
      if (result.state !== "saved" || !result.message) {
        setStatus(
          result.state === "busy"
            ? "Another portal editor is working on this draft. Retry saving shortly."
            : "This draft has an unresolved send. Refresh its conversation.",
        );
        return false;
      }
      version.current = result.message.changeKey ?? "";
      lastSavedContent.current = snapshot;
      setMessage(result.message);
      const unchanged =
        JSON.stringify(snapshot) === JSON.stringify(current.current);
      if (unchanged) {
        setDirty(false);
        try {
          localStorage.removeItem(recoveryKey);
        } catch {
          /* Optional recovery store. */
        }
      }
      setStatus("Saved to Microsoft · shared draft");
      return unchanged;
    } catch (error) {
      setStatus(
        error instanceof Error
          ? error.message
          : "Draft save failed. Your text is preserved here.",
      );
      return false;
    } finally {
      busy.current = false;
      idleWaiters.current.splice(0).forEach((resolve) => resolve());
      // An edit made while the provider was busy must get its own save,
      // including when the earlier request failed (e.g. an incomplete address).
      if (JSON.stringify(snapshot) !== JSON.stringify(current.current))
        setSaveRevision((value) => value + 1);
    }
  }
  useEffect(() => {
    if (!dirty || conflict || blocked || preparing || creationError) return;
    const timer = setTimeout(() => {
      void save();
    }, 1000);
    return () => clearTimeout(timer);
    // Each text revision schedules a save; the live ref serializes writes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    content,
    dirty,
    conflict,
    blocked,
    saveRevision,
    preparing,
    creationError,
  ]);
  function undoAttachment(attachmentId: string, _name: string) {
    if (blocked || sending || preparing) return;
    setQueuedFiles((count) => count + 1);
    attachmentQueue.current = attachmentQueue.current.then(async () => {
      if (busy.current)
        await new Promise<void>((resolve) => idleWaiters.current.push(resolve));
      busy.current = true;
      try {
        const result = draftResponseSchema.parse(
          await command.mutateAsync({
            action: "removeAttachment",
            id: provider.current.id,
            changeKey: version.current,
            editToken: (editToken.current ??= crypto.randomUUID()),
            attachmentId,
          }),
        );
        if (!result.message)
          throw new Error(
            "Attachment removal could not be confirmed. Refresh the draft.",
          );
        version.current = result.message.changeKey ?? "";
        setMessage(result.message);
        queryClient.setQueryData<EmailAttachment[]>(
          emailAttachmentKey(provider.current.id),
          (files) => files?.filter((file) => file.id !== attachmentId),
        );
        setStatus("Attachment removed");
        toast.success("Attachment removed");
      } catch (error) {
        toast.error(
          error instanceof Error
            ? error.message
            : "Attachment removal could not be confirmed.",
        );
      } finally {
        busy.current = false;
        idleWaiters.current.splice(0).forEach((resolve) => resolve());
        setQueuedFiles((count) => count - 1);
        setSaveRevision((value) => value + 1);
      }
    });
  }
  function startDraft() {
    if (!prepareDraft || deferredDraft.current) return deferredDraft.current;
    const pending = prepareDraft().then((result) => {
      if (!result.message) throw new Error("Could not create Microsoft draft.");
      provider.current = result.message;
      version.current = result.message.changeKey ?? "";
      return result;
    });
    deferredDraft.current = pending;
    setPreparing(true);
    setStatus("Preparing Microsoft draft… You can keep typing.");
    setStartedDraft(pending);
    setDirty(true);
    return pending;
  }

  function attachFiles(files: File[]) {
    if (!files.length || blocked || conflict || creationError) return;
    const pendingDraft = draftReady ?? startDraft();
    const pending = files.map((file) => ({ file, id: ++nextFile.current }));
    setUploadFiles((all) => [
      ...all,
      ...pending.map(({ file, id }) => ({
        id,
        name: file.name,
        percent: 0,
        state: "queued" as const,
      })),
    ]);
    setQueuedFiles((count) => count + files.length);
    for (const { file, id: uploadId } of pending) {
      attachmentQueue.current = attachmentQueue.current.then(async () => {
        let ownsBusy = false;
        try {
          if (blocked || conflict || creationError)
            throw new Error("Resolve this draft before attaching files.");
          if (pendingDraft) await pendingDraft;
          if (busy.current)
            await new Promise<void>((resolve) =>
              idleWaiters.current.push(resolve),
            );
          busy.current = true;
          ownsBusy = true;
          setStatus(`Attaching ${file.name}…`);
          setUploadFiles((all) =>
            all.map((item) =>
              item.id === uploadId ? { ...item, state: "uploading" } : item,
            ),
          );
          const value = await uploadEmailAttachment(
            {
              id: provider.current.id,
              changeKey: version.current,
              editToken: (editToken.current ??= crypto.randomUUID()),
              file,
            },
            (percent) =>
              setUploadFiles((all) =>
                all.map((item) =>
                  item.id === uploadId ? { ...item, percent } : item,
                ),
              ),
          );
          const result = draftResponseSchema.parse(value);
          if (!result.message)
            throw new Error(
              "Attachment outcome could not be confirmed. Check the draft before retrying.",
            );
          setMessage({ ...result.message, hasAttachments: true });
          version.current = result.message.changeKey ?? "";
          setStatus(`Attached ${file.name}`);
          const attachment = z
            .object({ attachment: z.object({ id: z.string() }).optional() })
            .parse(value).attachment;
          if (attachment)
            queryClient.setQueryData<EmailAttachment[]>(
              emailAttachmentKey(provider.current.id),
              (files) => [
                ...(files ?? []).filter((item) => item.id !== attachment.id),
                {
                  id: attachment.id,
                  name: file.name,
                  contentType: file.type || "application/octet-stream",
                  size: file.size,
                  type: "#microsoft.graph.fileAttachment",
                },
              ],
            );
          setUploadFiles((all) => all.filter((item) => item.id !== uploadId));
          toast.success(`Attached ${file.name}`, {
            ...(attachment
              ? {
                  action: {
                    label: "Undo",
                    onClick: () => undoAttachment(attachment.id, file.name),
                  },
                }
              : {}),
          });
        } catch (error) {
          const detail =
            error instanceof Error ? error.message : "Attachment failed.";
          if (error instanceof EmailAttachmentUploadError && error.draft) {
            setMessage(error.draft);
            if (error.draft.changeKey !== version.current)
              setConflict(error.draft);
          } else
            setMessage((currentMessage) => ({
              ...currentMessage,
              hasAttachments: true,
            }));
          void queryClient.invalidateQueries({
            queryKey: emailAttachmentKey(provider.current.id),
          });
          setUploadFiles((all) =>
            all.map((item) =>
              item.id === uploadId
                ? { ...item, state: "error", error: detail }
                : item,
            ),
          );
          setStatus(detail);
        } finally {
          if (ownsBusy) {
            busy.current = false;
            idleWaiters.current.splice(0).forEach((resolve) => resolve());
          }
          setQueuedFiles((count) => count - 1);
          setSaveRevision((value) => value + 1);
        }
      });
    }
  }
  async function send(at?: string) {
    if (
      sending ||
      queuedFiles > 0 ||
      preparing ||
      provider.current.id.startsWith("local:") ||
      command.isPending ||
      Boolean(creationError) ||
      Boolean(conflict) ||
      !current.current.bodyText.trim() ||
      blocked ||
      Object.values(pendingRecipients).some(Boolean) ||
      !addresses(current.current.to).length ||
      (at !== undefined &&
        (!Number.isFinite(new Date(at).getTime()) ||
          new Date(at).getTime() <= Date.now()))
    )
      return;
    setSending(true);
    try {
      const snapshot = current.current;
      const needsSpacingSave =
        !dirty &&
        !preserveRecoveredBody &&
        snapshot !== lastSavedContent.current &&
        outgoingHtml(snapshot) !== outgoingHtml(snapshot, false);
      if ((dirty || needsSpacingSave) && !(await save())) return;
      setBlocked(true);
      setStatus("Submitting to Microsoft…");
      const result = draftResponseSchema.parse(
        await command.mutateAsync({
          ...(at
            ? { action: "schedule" as const, scheduledAt: at }
            : { action: "send" as const, undoDelaySeconds: 10 as const }),
          id: provider.current.id,
          changeKey: version.current,
          commandId: crypto.randomUUID(),
        }),
      );
      if (
        result.state === "submitted" ||
        result.state === "scheduled" ||
        result.state === "queued"
      ) {
        try {
          localStorage.removeItem(recoveryKey);
        } catch {
          /* Optional recovery store. */
        }
        setDirty(false);
        onClose("removed");
      } else if (result.state === "failed") {
        setBlocked(false);
        setStatus(
          "Microsoft rejected this submission. The draft is preserved; correct the issue before sending again.",
        );
      } else if (result.state === "conflict" || result.state === "busy") {
        setBlocked(false);
        setConflict(result.message ?? null);
        setStatus(
          "The shared draft changed or is being edited. Review it before sending.",
        );
      } else
        setStatus(
          "Send outcome is unresolved. Refresh the conversation; do not submit another copy.",
        );
    } catch {
      setBlocked(true);
      setStatus(
        "Send outcome could not be confirmed. Refresh the conversation; do not submit another copy.",
      );
    } finally {
      setSending(false);
    }
  }
  function patch(values: Partial<Content>) {
    startDraft();
    if (values.subject !== undefined) onSubjectChange?.(values.subject);
    if (
      values.bodyHtml !== undefined &&
      values.bodyHtml !== current.current.bodyHtml
    )
      setPreserveRecoveredBody(false);
    setContent((all) => ({ ...all, ...values }));
    setDirty(true);
  }
  useEffect(() => {
    if (registerForClose)
      return registerForClose(draft.id, async () => {
        if (
          preparing ||
          creationError ||
          sending ||
          conflict ||
          (blocked && dirty) ||
          Object.values(pendingRecipients).some(Boolean)
        ) {
          setStatus(
            "Could not close yet. Finish recipients, wait for preparation, or resolve this draft first.",
          );
          return false;
        }
        await attachmentQueue.current;
        if (busy.current)
          await new Promise<void>((resolve) =>
            idleWaiters.current.push(resolve),
          );
        if (dirty && !(await save())) return false;
        if (editToken.current && !provider.current.id.startsWith("local:"))
          await command.mutateAsync({
            action: "releaseDraft",
            id: provider.current.id,
            editToken: editToken.current,
          });
        return true;
      });
    if (!scope) return;
    scope.registerClose((next) => {
      setPendingClose(() => next ?? scope.close);
    });
    return () => scope.registerClose(null);
    // The registered snapshot follows state that controls whether this editor may close;
    // content and provider versions are read from their current refs when it runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    scope,
    registerForClose,
    draft.id,
    dirty,
    sending,
    preparing,
    creationError,
    conflict,
    blocked,
    pendingRecipients,
    authored,
    preserveRecoveredBody,
    sourceBody,
  ]);

  function close() {
    setPendingClose(() => onClose);
  }
  async function discardAndClose() {
    if (creationError || (prepareDraft && !deferredDraft.current)) {
      const next = pendingClose;
      setPendingClose(null);
      next?.("removed");
      return;
    }
    try {
      await command.mutateAsync({
        action: "discard",
        editToken: (editToken.current ??= crypto.randomUUID()),
        id: provider.current.id,
        changeKey: version.current,
      });
      try {
        localStorage.removeItem(recoveryKey);
      } catch {
        /* Optional recovery store. */
      }
      const next = pendingClose;
      setPendingClose(null);
      next?.("removed");
    } catch {
      setStatus("Could not delete draft; it remains here.");
    }
  }
  async function saveAndClose() {
    if (!blocked && dirty && !(await save())) return;
    try {
      if (editToken.current && !provider.current.id.startsWith("local:"))
        await command.mutateAsync({
          action: "releaseDraft",
          id: provider.current.id,
          editToken: editToken.current,
        });
      const next = pendingClose;
      setPendingClose(null);
      next?.("kept");
    } catch {
      setStatus("Could not close the shared editor; please retry.");
    }
  }
  const unavailable =
    queuedFiles > 0 ||
    blocked ||
    sending ||
    command.isPending ||
    preparing ||
    Boolean(creationError) ||
    Boolean(conflict);

  function recoverText() {
    if (recovery) {
      const { authoredBodyOnly, ...savedContent } = recovery;
      const recovered = draftBody(savedContent.bodyHtml);
      if (!providerHistory && recovered.history) setDraftBody(recovered);
      const mixedLegacyBody = Boolean(
        providerHistory &&
        recovered.main &&
        !authoredBodyOnly &&
        !recovered.history,
      );
      if (mixedLegacyBody) {
        // The legacy editor did not keep a boundary. Preserve the entire saved body.
        setDraftBody(recovered);
      }
      setPreserveRecoveredBody(
        recovered.preserve || mixedLegacyBody || (!authoredBodyOnly && sourceBody.preserve),
      );
      setContent({ ...savedContent, bodyHtml: recovered.main ?? undefined });
      setRecovery(null);
      setDirty(true);
    }
  }
  function dismissRecovery() {
    setRecovery(null);
    try {
      localStorage.removeItem(recoveryKey);
    } catch {
      /* Optional recovery store. */
    }
  }
  function chooseVersion(keepText: boolean) {
    if (!conflict) return;
    version.current = conflict.changeKey ?? "";
    setMessage(conflict);
    lastSavedContent.current = null;
    const source = draftBody(conflict.bodyHtml);
    if (!keepText || !preserveRecoveredBody) setDraftBody(source);
    if (!keepText) {
      setPreserveRecoveredBody(source.preserve);
      setContent({
        subject: conflict.subject,
        bodyText: conflict.bodyText,
        bodyHtml:
          source.main ?? textHtml(conflict.bodyText, blankParagraph),
        to: conflict.to.join(", "),
        cc: conflict.cc.join(", "),
        bcc: conflict.bcc.join(", "),
      });
      setBlocked(!conflict.draft);
    }
    setConflict(null);
    setDirty(keepText);
  }
  return {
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
    dismissUpload: (id: number) =>
      setUploadFiles((all) => all.filter((item) => item.id !== id)),
    attachFiles,
    removeAttachment: undoAttachment,
    save,
    send,
    unavailable,
    pendingClose,
    setPendingClose,
    close,
    saveAndClose,
    discardAndClose,
    commandPending: command.isPending,
    closesWithoutSaving: Boolean(
      creationError || (prepareDraft && !startedDraft),
    ),
    beforeLink: async () => {
      if (preparing || (dirty && !(await save()))) return undefined;
      return provider.current.threadId;
    },
    threadId: provider.current.threadId,
  };
}

type DraftCommand = Extract<EmailCommand, { action: "draft" }>;
type Session = {
  draft: EmailMessage;
  signature?: string;
  acceptedReply?: string;
  preparation?: Preparation;
};

/** Owns the active editor's local/provider identity; screens render one session. */
export function useEmailDraftSession(
  command: ReturnType<typeof useEmailCommand>,
) {
  const [editor, setEditor] = useState<Session | null>(null);
  const active = useRef<Session | null>(null);

  function open(
    draft: EmailMessage,
    options?: {
      command?: DraftCommand;
      signature?: string;
      acceptedReply?: string;
      onPrepared?: (message: EmailMessage) => void;
    },
  ) {
    const session: Session = {
      draft,
      signature: options?.signature,
      acceptedReply: options?.acceptedReply,
    };
    active.current = session;
    if (options?.command) {
      const identity = { current: draft };
      const ready = command.mutateAsync(options.command).then((value) => {
        const result = draftResponseSchema.parse(value);
        if (active.current === session) {
          if (result.message) identity.current = result.message;
          setEditor({ ...session });
          if (result.message) options.onPrepared?.(result.message);
        }
        return result;
      });
      session.preparation = { ready, identity };
    }
    setEditor(session);
  }

  function finish(outcome: EmailDraftCloseOutcome) {
    const current = active.current;
    const closed = current
      ? {
          id: current.preparation?.identity.current.id ?? current.draft.id,
          mode: current.draft.draftMode,
          outcome,
        }
      : null;
    active.current = null;
    setEditor(null);
    return closed;
  }

  return {
    editor,
    open,
    finish,
    owns: (id: string) =>
      Boolean(
        editor &&
          (id === editor.draft.id ||
            id === editor.preparation?.identity.current.id),
      ),
  };
}
