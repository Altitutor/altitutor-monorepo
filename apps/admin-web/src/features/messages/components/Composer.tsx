'use client';

import {
  usePersistedConversationDraft,
  type DraftRouting,
  type DraftSendAttempt,
  type DraftSendPayload,
} from '../state/messagingUiStore';
import { useState, useRef, useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { AdminDialogShell } from '@/shared/components';
import { formatScheduledTextTime, quietHoursSendTime } from '../utils/textSchedule';
import { outboundMessageDestination } from '../utils/messagingHandle';
import { useContactMessagingAddresses } from '../api/queries';
import { useSendMessage, useStopAgentDraftRetry, type SendMessageInput } from '../api/mutations';
import { MessageTemplatesPicker } from './MessageTemplatesPicker';
import { replaceVariables } from '../utils/variableReplacer';
import { replaceVariablesForParent } from '../utils/variableReplacerParent';
import { replaceVariablesForStaff } from '../utils/variableReplacerStaff';
import { getStudentClasses, getStaffClasses } from '../api/bulk';
import { useCurrentStaff } from '@/shared/hooks';
import { useAvailableSenders, useContactForTemplate, useLastInboundOwnedNumberId } from '../api/queries';
import { resolveComposerSenderId } from '../utils/resolveComposerSenderId';
import {
  Button,
  DropdownMenu,
  DateTimePickerPopover,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  useToast,
} from '@altitutor/ui';
import type { Tables } from '@altitutor/shared';
import { generateLinkTokensForStudent, generateLinkTokensForStaff, templateContainsLinkVariables } from '../utils/generateLinkTokens';
import { Loader2, Paperclip, SlidersHorizontal } from 'lucide-react';
import { useMessageAttachments } from '../hooks/useMessageAttachments';
import { AttachmentPreviewList } from './AttachmentPreview';
import { calculateSMSSegments } from '../utils/smsSegments';
import { useComposerControlsLayout } from '../hooks/useComposerControlsLayout';
import { useVariableReplacement } from '../hooks/useVariableReplacement';
import { ComposerVariablesDropdown } from './ComposerVariablesDropdown';
import { ComposerSenderSelector } from './ComposerSenderSelector';
import { ComposerRecipientSelector, type ComposerRecipientSelection } from './ComposerRecipientSelector';
import { ComposerControlTooltip } from './ComposerControlTooltip';
import { isMessageComposerSendShortcut } from '../utils/composerShortcut';
import { getLinkCopyBody } from '../utils/getLinkCopyBody';
import { useQuickReplyDraft, type QuickReplyThread } from "@/features/quick-replies/hooks";
import { QuickReplyAction, UseQuickReply, acceptQuickReplyOnTab } from "@/features/quick-replies/components/QuickReplyControls";
import type { QuickSuggestions } from "@/features/quick-replies/suggestions";

const quietHoursChange = 'altitutor-text-quiet-hours';

function subscribeToQuietHours(update: () => void) {
  window.addEventListener('storage', update);
  window.addEventListener(quietHoursChange, update);
  return () => {
    window.removeEventListener('storage', update);
    window.removeEventListener(quietHoursChange, update);
  };
}

const doNotSubscribe = () => () => {};

function subscribeToScheduleClock(update: () => void) {
  let next: ReturnType<typeof setTimeout>;
  function start() {
    next = setTimeout(() => {
      update();
      start();
    }, 60_000 - Date.now() % 60_000);
  }
  start();
  document.addEventListener('visibilitychange', update);
  return () => {
    clearTimeout(next);
    document.removeEventListener('visibilitychange', update);
  };
}

interface Props {
  onboarding?: { journeyId: string; purpose: 'registration_link' | 'ucat_link' | 'followup' };
  onQueued?: () => void;
  contactId: string | null;
  conversationId?: string | null;
  groupChatId?: string | null;
  initialSenderId?: string | null;
  initialDestinationAddress?: string | null;
  preferredSenderId?: string | null;
  onTyping?: () => void;
  quickReplyThread?: QuickReplyThread | null;
  quickSuggestions?: QuickSuggestions;
  onBeforeSend?: (messageBody: string, selectedSenderId: string) => Promise<string | null>;
  draft?: string;
  onDraftChange?: (draft: string, routing?: DraftRouting) => void;
  onDraftClear?: () => void;
  savedDraftRouting?: DraftRouting;
  pendingAttempt?: DraftSendAttempt;
  prepareSendRequest?: (fingerprint: string, payload: DraftSendPayload) => DraftSendAttempt['ids'] | undefined;
  resolveStoppedRetry?: (requestId: string, hasSavedText: boolean) => boolean;
  /** Sits immediately before the template button in the bottom toolbar. */
  toolbarBeforeTemplate?: ReactNode;
  recipients?: ComposerRecipientSelection;
}

/**
 * Keep the persisted draft subscription next to the input. Typing should
 * update the composer without rendering its conversation list and thread.
 */
export function PersistedComposer({ draftKey, ...props }: Omit<Props,
  'draft' | 'onDraftChange' | 'onDraftClear' | 'savedDraftRouting' | 'pendingAttempt' | 'prepareSendRequest' | 'resolveStoppedRetry'
> & {
  draftKey: string | null;
}) {
  const { routing, ...persistedDraft } = usePersistedConversationDraft(draftKey);
  return <Composer {...props} {...persistedDraft} savedDraftRouting={routing} />;
}

export function Composer({
  onboarding,
  onQueued,
  contactId,
  conversationId,
  groupChatId,
  initialSenderId,
  initialDestinationAddress,
  preferredSenderId,
  onTyping,
  quickReplyThread,
  quickSuggestions,
  onBeforeSend,
  draft,
  onDraftChange,
  onDraftClear,
  savedDraftRouting,
  pendingAttempt,
  prepareSendRequest,
  resolveStoppedRetry,
  toolbarBeforeTemplate,
  recipients,
}: Props) {
  // Use controlled draft if provided, otherwise fall back to internal state
  const [internalText, setInternalText] = useState('');
  const text = draft !== undefined ? draft : internalText;
  const [selectedSenderId, setSelectedSenderId] = useState<string | null>(savedDraftRouting?.senderId ?? initialSenderId ?? null);
  const [destinationAddress, setDestinationAddress] = useState(savedDraftRouting
    ? savedDraftRouting.destinationAddress ?? ''
    : initialDestinationAddress ?? '');
  const setText = (next: string) => {
    if (draft === undefined || !onDraftChange) {
      setInternalText(next);
      return;
    }
    onDraftChange(next, selectedSenderId ? { senderId: selectedSenderId, destinationAddress: destinationAddress || null } : undefined);
  };
  const { data: messagingAddresses } = useContactMessagingAddresses(groupChatId ? null : contactId);
  const [isGeneratingTokens, setIsGeneratingTokens] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [variablesMenuOpen, setVariablesMenuOpen] = useState(false);
  const [sendLinkCopy, setSendLinkCopy] = useState(false);
  const scheduleRecipient = groupChatId ?? contactId ?? conversationId ?? null;
  const [schedule, setSchedule] = useState<{ recipient: string | null; at: string | null } | null>(null);
  const scheduledAt = schedule?.recipient === scheduleRecipient ? schedule.at : null;
  const setScheduledAt = (at: string | null) => setSchedule(at ? { recipient: scheduleRecipient, at } : null);
  const [scheduleDialogOpen, setScheduleDialogOpen] = useState(false);
  const [draftSchedule, setDraftSchedule] = useState<string | null>(null);
  const { toast } = useToast();
  const send = useSendMessage();
  const stopRetry = useStopAgentDraftRetry();
  const sendingRef = useRef(false);
  const sendRequest = useRef<{ fingerprint: string; ids: { message: string; linkCopy: string } } | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRowRef = useRef<HTMLDivElement>(null);
  const { data: currentStaff } = useCurrentStaff();
  const quietHoursKey = currentStaff?.id ? `${quietHoursChange}:${currentStaff.id}` : null;
  const autoSchedule = useSyncExternalStore(subscribeToQuietHours, () => {
    try {
      return quietHoursKey !== null && window.localStorage.getItem(quietHoursKey) === 'on';
    } catch {
      return false;
    }
  }, () => false);
  const quietHoursTime = useSyncExternalStore(
    autoSchedule ? subscribeToScheduleClock : doNotSubscribe,
    () => autoSchedule ? quietHoursSendTime(new Date()) : undefined,
    () => undefined,
  );
  const scheduleTime = scheduledAt ?? quietHoursTime;

  function setAutoSchedule(enabled: boolean) {
    if (!quietHoursKey) return;
    try {
      window.localStorage.setItem(quietHoursKey, enabled ? 'on' : 'off');
      window.dispatchEvent(new Event(quietHoursChange));
    } catch {
      toast({ title: 'Could not save the auto-schedule setting', variant: 'destructive' });
    }
  }
  const { data: availableSenders } = useAvailableSenders();
  const { data: lastInboundOwnedNumberId, isFetched: lastInboundFetched } =
    useLastInboundOwnedNumberId(groupChatId ? null : contactId);
  const canExpand = useComposerControlsLayout(buttonRowRef);
  const {
    attachments,
    addFiles,
    removeAttachment,
    clearAll,
    getSuccessfulAttachments,
    hasAttachments,
    canAddMore,
  } = useMessageAttachments();

  useEffect(() => {
    setSelectedSenderId(savedDraftRouting?.senderId ?? initialSenderId ?? preferredSenderId ?? null);
    setDestinationAddress(savedDraftRouting ? savedDraftRouting.destinationAddress ?? '' : initialDestinationAddress ?? '');
  }, [contactId, groupChatId, initialDestinationAddress, initialSenderId, preferredSenderId, savedDraftRouting]);

  useEffect(() => {
    setSendLinkCopy(false);
  }, [contactId, conversationId, groupChatId]);

  useEffect(() => {
    if (selectedSenderId || savedDraftRouting || !availableSenders || availableSenders.length === 0) return;
    if (!groupChatId && contactId && !lastInboundFetched) return;

    const nextSenderId = resolveComposerSenderId({
      availableSenders,
      lastInboundOwnedNumberId: groupChatId ? null : lastInboundOwnedNumberId,
      groupChatId,
    });
    if (nextSenderId) setSelectedSenderId(nextSenderId);
  }, [
    availableSenders,
    contactId,
    groupChatId,
    lastInboundFetched,
    lastInboundOwnedNumberId,
    savedDraftRouting,
    selectedSenderId,
  ]);

  // Check if selected sender is iMessage
  const selectedSender = availableSenders?.find(s => s.id === selectedSenderId);
  const reviewedSenderId = savedDraftRouting?.agentActor ? savedDraftRouting.senderId : undefined;
  const isIMessageSender = selectedSender?.provider === 'IMESSAGE';
  const isSMSSender = selectedSender?.provider === 'TWILIO';

  // Calculate SMS segments for SMS senders
  const smsSegments = isSMSSender ? calculateSMSSegments(text) : null;

  // Handle file selection
  const handleFileSelect = async (files: FileList | null) => {
    if (!files || files.length === 0 || !isIMessageSender) return;

    try {
      await addFiles(files);
    } catch (error: unknown) {
      alert(error instanceof Error ? error.message : 'Failed to add files');
    }
  };

  // Handle drag and drop
  const handleDragOver = (e: React.DragEvent) => {
    if (!isIMessageSender) return;
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (!isIMessageSender) return;
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = async (e: React.DragEvent) => {
    if (!isIMessageSender) return;
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);

    const files = e.dataTransfer.files;
    if (files.length > 0) {
      try {
        await addFiles(files);
      } catch (error: unknown) {
        alert(error instanceof Error ? error.message : 'Failed to add files');
      }
    }
  };

  // Fetch contact data to get student/parent info for variable replacement
  const { data: contactData } = useContactForTemplate(contactId);
  const recipient = contactData?.students ?? contactData?.parents ?? contactData?.staff;
  const recipientName = recipient ? [recipient.first_name, recipient.last_name].filter(Boolean).join(' ') : undefined;
  const addresses = isIMessageSender && messagingAddresses?.phone && messagingAddresses.email ? {
    value: destinationAddress,
    onChange: (nextAddress: string) => {
      setDestinationAddress(nextAddress);
      if (draft?.trim() && selectedSenderId) {
        onDraftChange?.(draft, { senderId: selectedSenderId, destinationAddress: nextAddress || null });
      }
    },
    options: [
      { value: '', label: `Automatic: ${outboundMessageDestination({ ...messagingAddresses, provider: 'IMESSAGE' })}` },
      { value: messagingAddresses.phone, label: `Phone: ${messagingAddresses.phone}` },
      { value: messagingAddresses.email, label: `Apple ID: ${messagingAddresses.email}` },
    ],
  } : undefined;



  // Variable replacement logic (extracted to hook)
  const { getVariableValue, getAvailableVariables, getParentStudents } = useVariableReplacement(
    contactData ?? null,
    currentStaff ?? undefined,
    setIsGeneratingTokens
  );

  const baseReply = quickSuggestions?.reply ?? quickSuggestions?.followThrough.find((item) => item.reply)?.reply;
  const draftChanged = Boolean(text.trim()) && text.trim() !== baseReply;
  const editedSuggestions = useQuickReplyDraft(quickReplyThread, draftChanged ? text : "");
  const editorEnabled = Boolean((contactId || conversationId) && selectedSenderId);
  const reply = editorEnabled && !text.trim() ? baseReply : null;
  const suggestedAction = draftChanged ? editedSuggestions?.action : quickSuggestions?.action;

  // Auto-expand textarea as user types
  useEffect(() => {
    if (textareaRef.current) {
      // Reset height to auto to get accurate scrollHeight
      textareaRef.current.style.height = 'auto';
      // Get scrollHeight (includes padding)
      const scrollHeight = textareaRef.current.scrollHeight;
      const maxHeight = 200; // max-h-[200px]
      const newHeight = Math.min(scrollHeight, maxHeight);
      // Set height
      textareaRef.current.style.height = `${newHeight}px`;
      // Hide overflow when content fits, show scrollbar only when it exceeds max height
      textareaRef.current.style.overflowY = scrollHeight > maxHeight ? 'auto' : 'hidden';
    }
  }, [text, reply]);

  const handleTextChange = (newText: string) => {
    setText(newText);
    if (onTyping) onTyping();
  };

  const submitMessage = async (request: SendMessageInput) => {
    if (sendingRef.current) return;
    const { body, draftActor, scheduledAt: sendAt, selectedSenderId: senderId } = request;
    sendingRef.current = true;
    if (!draftActor) {
      if (onDraftClear) onDraftClear();
      else setText('');
    }

    try {
      await onBeforeSend?.(body, senderId);
      const result = await send.mutateAsync(request);

      if ('linkCopyRetryable' in result && result.linkCopyRetryable) {
        toast({
          title: 'The original text was saved',
          description: 'The link copy could not be confirmed. Retry to recover or queue only the copy.',
          variant: 'destructive',
        });
        return;
      }

      if (draftActor) onDraftClear?.();
      sendRequest.current = null;
      clearAll();
      setSendLinkCopy(false);
      setScheduledAt(null);
      if ('messageStatus' in result && typeof result.messageStatus === 'string' && result.messageStatus !== 'SCHEDULED') {
        toast({ title: 'Saved text recovered', description: 'Status: ' + result.messageStatus.toLowerCase() });
      } else if (sendAt) {
        toast({ title: 'Text scheduled', description: formatScheduledTextTime(sendAt) + ' Adelaide time' });
      }
      if ('linkCopyFailed' in result) {
        toast({
          title: 'Link copy could not be queued',
          description: 'The original message was queued. Review the conversation before sending the links separately.',
          variant: 'destructive',
        });
      }
      onQueued?.();
    } catch (e) {
      console.error(e);
      if (!draftActor) setText(body);
      const recipientChanged = e instanceof Error && e.message === 'The recipient changed. Ask Alti Agent to prepare a fresh draft.';
      const destinationChanged = e instanceof Error && e.message === 'Selected destination is not available for this contact and sender';
      toast({
        title: recipientChanged ? 'The recipient changed. Ask Alti Agent to prepare a fresh draft.'
          : destinationChanged ? 'The recipient address changed. Review it before sending.'
          : sendAt ? 'Could not schedule text' : 'Could not send text',
        variant: 'destructive',
      });
    } finally {
      sendingRef.current = false;
    }
  };

  const onStopRetry = async ({ payload, ids }: DraftSendAttempt) => {
    if (sendingRef.current || !payload?.draftActor || !payload.conversationId) return;
    sendingRef.current = true;
    try {
      const saved = await stopRetry.mutateAsync({
        actor: payload.draftActor,
        conversationId: payload.conversationId,
        contactId: payload.contactId,
        requestIds: payload.linkCopyBody ? [ids.message, ids.linkCopy] : [ids.message],
      });
      if (!resolveStoppedRetry?.(ids.message, saved.length > 0)) return;
      if (!saved.length) {
        toast({ title: 'Send retry stopped', description: 'You can edit the unsent text.' });
        return;
      }
      clearAll();
      setSendLinkCopy(false);
      setScheduledAt(null);
      toast({
        title: saved.includes(ids.message) ? 'The original text was saved' : 'The link copy was saved',
        ...(payload.linkCopyBody && saved.includes(ids.message) && {
          description: saved.includes(ids.linkCopy) ? 'The link copy was saved too.' : 'The unsent link copy was stopped.',
        }),
      });
      onQueued?.();
    } catch {
      toast({ title: 'Could not confirm the send request', description: 'The original retry is still available.', variant: 'destructive' });
    } finally {
      sendingRef.current = false;
    }
  };

  const onSend = async () => {
    const body = text.trim();
    const sendAt = scheduledAt ?? (autoSchedule ? quietHoursSendTime(new Date()) : undefined);
    if (sendAt && !(Date.parse(sendAt) > Date.now())) {
      toast({ title: 'Choose a future time to schedule this text', variant: 'destructive' });
      return;
    }
    const hasContent = body || (isIMessageSender && hasAttachments);
    if (sendingRef.current || !hasContent || (!contactId && !conversationId) || !selectedSenderId) return;

    if (attachments.some(att => att.status === 'error')) {
      alert('Please remove failed uploads before sending');
      return;
    }
    if (attachments.some(att => att.status === 'uploading')) {
      alert('Please wait for all files to finish uploading');
      return;
    }

    const draftActor = savedDraftRouting?.agentActor;
    const reviewedConversation = savedDraftRouting?.conversationId;
    const reviewedGroup = savedDraftRouting?.groupChatId;
    if (draftActor && groupChatId && !reviewedGroup) {
      toast({ title: 'Ask Alti Agent to prepare a fresh group draft', variant: 'destructive' });
      return;
    }
    const address = groupChatId ? undefined : draftActor
      ? destinationAddress || outboundMessageDestination({
          ...messagingAddresses, provider: isIMessageSender ? 'IMESSAGE' : 'TWILIO',
        }) || undefined
      : (isIMessageSender || savedDraftRouting) && destinationAddress || undefined;
    if (draftActor && !groupChatId && !address) {
      toast({ title: 'Choose a current message destination', variant: 'destructive' });
      return;
    }
    const linkCopyBody = sendLinkCopy ? getLinkCopyBody(body) : undefined;
    const uploaded = getSuccessfulAttachments().map((att) => ({
      storageUrl: att.storageUrl!,
      filename: att.file.name,
      mimeType: att.file.type,
      sizeBytes: att.file.size,
    }));
    const request: DraftSendPayload = {
      contactId, onboarding, conversationId: draftActor ? reviewedConversation : conversationId,
      groupChatId: draftActor ? reviewedGroup : groupChatId, body, scheduledAt: sendAt, linkCopyBody,
      selectedSenderId, destinationAddress: address, draftRecipient: savedDraftRouting?.recipient,
      draftActor, draftSenderRoute: savedDraftRouting?.senderRoute, attachments: uploaded,
    };
    let requestIds: DraftSendAttempt['ids'] | undefined;
    if (sendAt || draftActor) {
      const fingerprint = JSON.stringify([scheduleRecipient, sendAt, selectedSenderId, address, body, linkCopyBody,
        uploaded, onboarding, draftActor, savedDraftRouting?.recipient, reviewedConversation, reviewedGroup, request.draftSenderRoute]);
      if (draftActor) {
        try {
          requestIds = prepareSendRequest?.(fingerprint, request);
          if (!requestIds) throw new Error('The draft operator is unavailable.');
        } catch {
          toast({ title: 'Could not preserve this draft for a safe retry', variant: 'destructive' });
          return;
        }
      } else {
        if (sendRequest.current?.fingerprint !== fingerprint) {
          sendRequest.current = { fingerprint, ids: { message: crypto.randomUUID(), linkCopy: crypto.randomUUID() } };
        }
        requestIds = sendRequest.current.ids;
      }
    } else sendRequest.current = null;

    await submitMessage({ ...request, sendRequestIds: requestIds });
  };
  const handleTemplateSelect = async (template: Tables<'message_templates'>) => {
    let content = template.content;

    // Get sender name from current staff
    const senderName = currentStaff
      ? `${currentStaff.first_name || ''} ${currentStaff.last_name || ''}`.trim()
      : null;

    // Check if template contains link variables
    const needsLinks = templateContainsLinkVariables(template.content);

    // Try to replace variables if we have contact data
    if (contactData) {
      const contact = contactData;

      // Check if it's a student contact
      if (contact.contact_type === 'STUDENT' && contact.students) {
        const student = contact.students as Tables<'students'>;
        try {
          setIsGeneratingTokens(needsLinks);

          // Fetch student classes
          const classes = await getStudentClasses(student.id);

          // Generate link tokens if template contains link variables
          let linkTokens = null;
          if (needsLinks) {
            try {
              linkTokens = await generateLinkTokensForStudent(student.id, {
                includeRegistration: template.content.includes('{registration_link}'),
                includeInvite: template.content.includes('{invite_link}'),
                includePasswordReset: template.content.includes('{forgot_password_link}'),
              });
            } catch (error) {
              console.error('Error generating link tokens:', error);
              // Continue without tokens - variables will be replaced with empty strings
            }
          }

          // Replace variables with actual data
          content = await replaceVariables(template.content, student, classes, senderName, linkTokens || undefined);
        } catch (error) {
          console.error('Error fetching student classes for template:', error);
          // Fall back to template with placeholders if we can't fetch classes
        } finally {
          setIsGeneratingTokens(false);
        }
      }
      // Check if it's a parent contact - use all their students
      else if (contact.contact_type === 'PARENT' && contact.parents) {
        const parentData = contact.parents as Tables<'parents'> & { parents_students?: Array<{ students: Tables<'students'> }> };
        const parent: Tables<'parents'> = {
    deleted_at: null, deleted_by: null,
          id: parentData.id,
          first_name: parentData.first_name || '',
          last_name: parentData.last_name || '',
          email: parentData.email || null,
          phone: parentData.phone || null,
          user_id: parentData.user_id || null,
          invite_token: parentData.invite_token || null,
          created_by: parentData.created_by || null,
          created_at: parentData.created_at || null,
          updated_at: parentData.updated_at || null,
        };
        const parentStudents = parentData.parents_students || [];

        if (parentStudents.length > 0) {
          try {
            setIsGeneratingTokens(needsLinks);

            // Build students array with classes and link tokens
            const rawStudentsWithClasses = await Promise.all(
              parentStudents.map(async (ps: { students: Tables<'students'> }) => {
                const student = ps.students as Tables<'students'>;
                if (!student) return null;

                const classes = await getStudentClasses(student.id);

                let linkTokens = null;
                if (needsLinks) {
                  try {
                    const tokens = await generateLinkTokensForStudent(student.id, {
                      includeRegistration: template.content.includes('{registration_link}'),
                      includeInvite: template.content.includes('{invite_link}'),
                      includePasswordReset: template.content.includes('{forgot_password_link}'),
                    });
                    linkTokens = tokens ? {
                      registrationToken: tokens.registrationToken || null,
                      inviteToken: tokens.inviteToken || null,
                      forgotPasswordLink: tokens.forgotPasswordLink || null,
                    } : null;
                  } catch (error) {
                    console.error('Error generating link tokens:', error);
                    // Continue without tokens
                  }
                }

                return {
                  student,
                  classes,
                  linkTokens: linkTokens ?? undefined,
                };
              })
            );

            // Filter out nulls and sort alphabetically by name (consistent with UI)
            const validStudents = rawStudentsWithClasses
              .filter((s): s is NonNullable<typeof s> => s !== null)
              .sort((a, b) => {
                const nameA = `${a.student.first_name || ''} ${a.student.last_name || ''}`.trim().toLowerCase();
                const nameB = `${b.student.first_name || ''} ${b.student.last_name || ''}`.trim().toLowerCase();
                return nameA.localeCompare(nameB);
              });

            // Replace variables with actual data (using parent replacer)
            content = await replaceVariablesForParent(template.content, parent, validStudents, senderName);
          } catch (error) {
            console.error('Error fetching student classes for template:', error);
            // Fall back to template with placeholders if we can't fetch classes
          } finally {
            setIsGeneratingTokens(false);
          }
        }
      }
      // Check if it's a staff contact
      else if (contact.contact_type === 'STAFF' && contact.staff) {
        const staff = contact.staff as Tables<'staff'>;
        try {
          setIsGeneratingTokens(needsLinks);

          // Fetch staff classes
          const classes = await getStaffClasses(staff.id);

          // Generate link tokens if template contains link variables
          let linkTokens = null;
          if (needsLinks) {
            try {
              linkTokens = await generateLinkTokensForStaff(staff.id, staff.role, {
                includeInvite: template.content.includes('{invite_link}'),
                includePasswordReset: template.content.includes('{forgot_password_link}'),
              });
            } catch (error) {
              console.error('Error generating link tokens for staff:', error);
              // Continue without tokens - variables will be replaced with empty strings
            }
          }

          // Replace variables with actual data
          content = await replaceVariablesForStaff(template.content, staff, classes, senderName, linkTokens || undefined);
        } catch (error) {
          console.error('Error processing staff template:', error);
        } finally {
          setIsGeneratingTokens(false);
        }
      }
    }

    setText(content);
    if (textareaRef.current) {
      textareaRef.current.focus();
    }
  };

  // Insert variable at cursor position and replace with actual value
  const handleInsertVariable = async (variable: string) => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    const start = textarea.selectionStart || 0;
    const end = textarea.selectionEnd || 0;
    const textBefore = text.substring(0, start);
    const textAfter = text.substring(end);

    // Get the replacement value
    const replacementValue = await getVariableValue(variable);
    const newText = textBefore + replacementValue + textAfter;

    setText(newText);

    // Dismiss the dropdown
    setVariablesMenuOpen(false);

    // Restore cursor position after variable insertion
    setTimeout(() => {
      const newPosition = start + replacementValue.length;
      textarea.focus();
      textarea.setSelectionRange(newPosition, newPosition);
    }, 0);
  };

  const availableVariables = getAvailableVariables();
  const parentStudents = getParentStudents();
  function insertQuickReply() {
    if (!reply || text.trim()) return;
    handleTextChange(reply);
    textareaRef.current?.focus();
  }

  if (pendingAttempt?.payload) {
    const { payload, ids } = pendingAttempt;
    return (
      <div className="flex flex-shrink-0 flex-col gap-2 border-t p-3">
        <div role="status" className="text-sm">
          {stopRetry.isPending ? 'Checking saved texts…' : send.isPending ? 'Submitting text…' : 'Send confirmation is pending.'}
          {payload.scheduledAt && ` Scheduled for ${formatScheduledTextTime(payload.scheduledAt)} Adelaide time.`}
        </div>
        <p className="max-h-32 overflow-auto whitespace-pre-wrap text-sm">{payload.body}</p>
        {!send.isPending && !stopRetry.isPending && (
          <>
            <p className="text-xs text-muted-foreground">Retry keeps the original text, attachments and schedule. Stop retry checks for saved texts and stops any remaining unsaved send.</p>
            <div className="flex gap-2">
              <Button type="button" size="sm" onClick={() => void submitMessage({ ...payload, sendRequestIds: ids })}>Retry send</Button>
              <Button type="button" size="sm" variant="outline" onClick={() => void onStopRetry(pendingAttempt)}>Stop retry</Button>
            </div>
          </>
        )}
      </div>
    );
  }

  return (
    <div ref={containerRef} className="border-t dark:border-brand-dark-border flex-shrink-0">
      {/* Attachment previews */}
      {hasAttachments && (
        <AttachmentPreviewList attachments={attachments} onRemove={removeAttachment} />
      )}

      {/* Hidden file input */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => handleFileSelect(e.target.files)}
        accept="*/*"
      />

      <div
        className={`flex flex-col gap-2 p-2 ${isDragging && isIMessageSender ? 'bg-muted/50' : ''}`}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {suggestedAction && editorEnabled && (
          <QuickReplyAction action={suggestedAction} onInsert={reply ? insertQuickReply : undefined} />
        )}
        {/* Textarea row */}
        <div className="relative">
          <textarea
            ref={textareaRef}
            className={`w-full text-base md:text-sm px-3 py-2 border rounded-md bg-background resize-none min-h-[44px] max-h-[200px] ${
              isDragging && isIMessageSender ? 'border-primary border-2' : ''
            }`}
            placeholder={reply ?? (isIMessageSender ? "Message (or drag files here)" : "Message")}
            aria-label={quickReplyThread ? "Message" : undefined}
            aria-keyshortcuts={reply ? "Tab" : undefined}
            title="Enter for a new line. Command+Enter or Ctrl+Enter to send."
            value={text}
            onChange={(e) => handleTextChange(e.target.value)}
            onKeyDown={(e) => {
              acceptQuickReplyOnTab(e, reply, insertQuickReply);
              if (isMessageComposerSendShortcut(e)) {
                e.preventDefault();
                void onSend();
              }
            }}
            rows={1}
            disabled={!editorEnabled}
          />
          {/* SMS segment counter (bottom right of textarea) */}
          {isSMSSender && smsSegments && (
            <div className="absolute bottom-2 right-2 flex items-center gap-2 text-xs text-muted-foreground">
              <span>{smsSegments.characters} chars</span>
              <span>•</span>
              <span>{smsSegments.segments} {smsSegments.segments === 1 ? 'segment' : 'segments'}</span>
            </div>
          )}
        </div>

        {reply && <UseQuickReply onInsert={insertQuickReply} />}
        {/* Button row: template/attachments/phone on left, send on right */}
        <div ref={buttonRowRef} className="flex items-end justify-between gap-2 min-w-0" data-message-composer-controls>
          {/* Left side: Template, Attachments, Phone buttons */}
          <div className="flex flex-1 flex-wrap items-center gap-2 min-w-0">
            {toolbarBeforeTemplate}
            {/* Template button */}
            <ComposerControlTooltip label="Template" compact={!canExpand}><div className="relative flex-shrink-0">
              <MessageTemplatesPicker
                onSelect={handleTemplateSelect}
                disabled={send.isPending || (!contactId && !conversationId) || !selectedSenderId || isGeneratingTokens}
                expanded={canExpand}
              />
              {isGeneratingTokens && (
                <div className="absolute inset-0 flex items-center justify-center bg-background/80 rounded-md pointer-events-none">
                  <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                </div>
              )}
            </div></ComposerControlTooltip>

            <ComposerControlTooltip label="Options" compact={!canExpand}>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    aria-label="Options"
                    data-composer-label="Options"
                    variant={sendLinkCopy ? 'secondary' : 'outline'}
                    size={canExpand ? 'sm' : 'icon'}
                    disabled={send.isPending || (!contactId && !conversationId) || !selectedSenderId}
                    className="h-10 shrink-0"
                  >
                    <SlidersHorizontal className="h-4 w-4" />
                    {canExpand && 'Options'}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  <DropdownMenuItem onSelect={() => {
                    setDraftSchedule(scheduledAt);
                    setScheduleDialogOpen(true);
                  }}>
                    {scheduledAt ? 'Change scheduled time' : 'Schedule send'}
                  </DropdownMenuItem>
                  {scheduledAt && (
                    <DropdownMenuItem onSelect={() => setScheduledAt(null)}>Clear scheduled time</DropdownMenuItem>
                  )}
                  <DropdownMenuCheckboxItem
                    checked={autoSchedule}
                    onCheckedChange={setAutoSchedule}
                    disabled={!quietHoursKey}
                  >
                    Auto-schedule between 10 pm and 8 am (Adelaide)
                  </DropdownMenuCheckboxItem>
                  <DropdownMenuCheckboxItem checked={sendLinkCopy} onCheckedChange={setSendLinkCopy}>
                    Also send links separately
                  </DropdownMenuCheckboxItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </ComposerControlTooltip>

            <ComposerControlTooltip label="Insert variable" compact={!canExpand}><ComposerVariablesDropdown
              availableVariables={availableVariables}
              parentStudents={parentStudents}
              contactType={contactData?.contact_type}
              open={variablesMenuOpen}
              onOpenChange={setVariablesMenuOpen}
              onInsertVariable={handleInsertVariable}
              canExpand={canExpand}
              disabled={send.isPending || (!contactId && !conversationId) || !selectedSenderId}
            /></ComposerControlTooltip>

            {/* Upload button - only show for iMessage senders */}
            {isIMessageSender && canAddMore && (
              <ComposerControlTooltip label="Attach files" compact={!canExpand}><div className="flex-shrink-0">
                {canExpand ? (
                  <Button
                    type="button"
                    data-composer-label="Attach"
                    variant="outline"
                    size="sm"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={send.isPending || (!contactId && !conversationId) || !selectedSenderId}
                    className="h-10"
                  >
                    <Paperclip className="h-4 w-4 mr-2" />
                    Attach
                  </Button>
                ) : (
                  <Button
                    type="button"
                    data-composer-label="Attach"
                    variant="outline"
                    size="icon"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={send.isPending || (!contactId && !conversationId) || !selectedSenderId}
                    className="h-10"
                    aria-label="Attach files"
                  >
                    <Paperclip className="h-4 w-4" />
                  </Button>
                )}
              </div></ComposerControlTooltip>
            )}

            {(contactId || conversationId) && availableSenders && availableSenders.length > 0 && (
              <ComposerControlTooltip label={reviewedSenderId ? 'Reviewed sender' : 'Select sender'} compact={!canExpand}><ComposerSenderSelector
                availableSenders={availableSenders.filter((sender) => reviewedSenderId ? sender.id === reviewedSenderId
                  : !groupChatId || sender.provider === 'IMESSAGE')}
                selectedSenderId={selectedSenderId}
                onSelectSender={(senderId) => {
                  if (reviewedSenderId) return;
                  const selected = availableSenders.find(({ id }) => id === senderId);
                  const destination = selected?.provider === 'TWILIO' && destinationAddress.includes('@')
                    ? messagingAddresses?.phone ?? '' : destinationAddress;
                  setSelectedSenderId(senderId);
                  setDestinationAddress(destination);
                  if (draft?.trim()) {
                    onDraftChange?.(draft, { senderId, destinationAddress: destination || null });
                  }
                }}
                canExpand={canExpand}
                disabled={Boolean(reviewedSenderId) || send.isPending || (!contactId && !conversationId)}
                description={reviewedSenderId ? 'The sender was verified with this Agent draft. Prepare a new draft to change it.' : undefined}
              /></ComposerControlTooltip>
            )}
            <ComposerRecipientSelector
              name={recipientName}
              recipients={recipients}
              addresses={addresses}
              disabled={send.isPending}
            />
          </div>

          <div className="ml-auto flex min-w-0 items-center justify-end gap-2">
            <button
              className={`px-4 py-2 text-sm rounded-md text-white hover:opacity-90 shrink-0 disabled:opacity-50 disabled:cursor-not-allowed h-10 ${
                isIMessageSender
                  ? 'bg-[#007AFF] dark:bg-[#0A84FF]'
                  : isSMSSender
                  ? 'bg-[#30D158] dark:bg-[#1E8E3E]'
                  : 'bg-brand-lightBlue text-brand-dark-bg'
              }`}
              onClick={onSend}
              disabled={
                send.isPending ||
                (!contactId && !conversationId) ||
                !selectedSenderId ||
                (!text.trim() && !(isIMessageSender && hasAttachments))
              }
            >
              {send.isPending ? (scheduleTime ? 'Scheduling…' : 'Sending…') : scheduleTime ? 'Schedule' : 'Send'}
            </button>
          </div>
        </div>
        {scheduleTime && (
          <p className="mt-1 text-right text-xs text-muted-foreground">
            Sends {formatScheduledTextTime(scheduleTime)} Adelaide time
          </p>
        )}
      </div>
      <AdminDialogShell
        open={scheduleDialogOpen}
        onClose={() => setScheduleDialogOpen(false)}
        title="Schedule text"
        footer={
          <Button type="button" disabled={!draftSchedule || Date.parse(draftSchedule) <= Date.now()} onClick={() => {
            setScheduledAt(draftSchedule);
            setScheduleDialogOpen(false);
          }}>
            Set scheduled time
          </Button>
        }
      >
        <DateTimePickerPopover
          value={draftSchedule}
          onChange={setDraftSchedule}
          label="Schedule text"
          minDate={new Date().toLocaleDateString('en-CA')}
        >
          <Button type="button" variant="outline">
            {draftSchedule ? `${formatScheduledTextTime(draftSchedule)} Adelaide time` : 'Choose date and time'}
          </Button>
        </DateTimePickerPopover>
      </AdminDialogShell>
    </div>
  );
}
