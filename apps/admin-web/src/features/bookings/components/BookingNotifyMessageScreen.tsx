'use client';

import { useState } from 'react';
import { MessageThread } from '@/features/messages/components/MessageThread';
import { Composer } from '@/features/messages/components/Composer';
import { Button, SearchableSelect } from '@altitutor/ui';
import { MessageSquare, ChevronDown, CheckCircle2 } from 'lucide-react';
import { useContactIdForRelated } from '@/features/messages/hooks/useContactIdForRelated';

export type NotifyRecipient = {
  type: 'student' | 'parent' | 'staff';
  id: string;
  label: string;
  value?: string;
};

export interface BookingNotifyMessageScreenProps {
  successMessage: string;
  recipients: NotifyRecipient[];
  defaultDraft?: string;
  draftForRecipient?: (recipient: NotifyRecipient) => string;
  onBeforeSend?: (recipient: NotifyRecipient, body: string) => Promise<void>;
}

export function BookingNotifyMessageScreen({
  successMessage,
  recipients,
  defaultDraft = '',
  draftForRecipient,
  onBeforeSend,
}: BookingNotifyMessageScreenProps) {
  const [selectedRecipientKey, setSelectedRecipientKey] = useState<string | null>(null);
  const [draftOverride, setDraftOverride] = useState<{ recipientKey: string; source: string; value: string }>();
  const keyFor = (recipient: NotifyRecipient) => `${recipient.type}-${recipient.id}`;
  const selectedRecipient = recipients.find((recipient) => keyFor(recipient) === selectedRecipientKey) ?? recipients[0];
  const recipientKey = selectedRecipient ? keyFor(selectedRecipient) : '';
  const sourceDraft = (selectedRecipient && draftForRecipient?.(selectedRecipient)) ?? defaultDraft;
  const composerDraft = draftOverride?.recipientKey === recipientKey && draftOverride.source === sourceDraft
    ? draftOverride.value : sourceDraft;
  const setComposerDraft = (value: string) => setDraftOverride({ recipientKey, source: sourceDraft, value });

  const contactRelatedId =
    selectedRecipient?.type === 'parent' ? selectedRecipient.id : selectedRecipient?.id;
  const contactType = selectedRecipient?.type ?? 'student';
  const { data: contactId, isLoading: contactLoading } = useContactIdForRelated(
    contactRelatedId,
    contactType,
    !!selectedRecipient
  );

  return (
    <div className="flex flex-col flex-1 min-h-0">
      {/* Success Indicator */}
      <div className="mb-4 p-3 bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800 rounded-lg flex items-center gap-2 flex-shrink-0">
        <CheckCircle2 className="h-5 w-5 text-green-600 dark:text-green-400 shrink-0" />
        <p className="text-sm text-green-800 dark:text-green-200">{successMessage}</p>
      </div>

      {/* Message Section */}
      {selectedRecipient && recipients.length > 0 ? (
        <div className="flex-1 flex flex-col min-h-0 border rounded-md overflow-hidden" data-sentry-block={draftForRecipient ? true : undefined}>
          <div className="px-3 py-2 border-b flex items-center justify-between flex-shrink-0 bg-background">
            <div className="flex items-center gap-2">
              <span className="font-medium text-sm">Message</span>
              <SearchableSelect<NotifyRecipient>
                items={recipients}
                value={selectedRecipient}
                onValueChange={(recipient) => {
                  setSelectedRecipientKey(recipient ? keyFor(recipient) : null);
                  setDraftOverride(undefined);
                }}
                getItemId={keyFor}
                getItemLabel={(opt) => opt.label}
                getItemValue={(opt) => `${opt.label} ${opt.value ?? ''}`}
                placeholder="Select recipient"
                searchPlaceholder="Search recipients..."
                emptyMessage="No recipients found"
                trigger={
                  <Button variant="outline" size="sm" className="h-7">
                    <MessageSquare className="h-3 w-3 mr-1" />
                    <span className="text-xs">{selectedRecipient.label}</span>
                    {selectedRecipient.value && (
                      <span className="text-xs text-muted-foreground ml-1">
                        • {selectedRecipient.value}
                      </span>
                    )}
                    <ChevronDown className="h-3 w-3 ml-1" />
                  </Button>
                }
                contentWidth="320px"
                align="start"
                renderItem={(opt) => (
                  <div className="flex flex-col min-w-0">
                    <span className="font-medium truncate">{opt.label}</span>
                    {opt.value && (
                      <span className="text-xs text-muted-foreground truncate">{opt.value}</span>
                    )}
                  </div>
                )}
              />
            </div>
          </div>

          {contactLoading ? (
            <div className="flex-1 flex items-center justify-center">
              <div className="text-sm text-muted-foreground">Loading contact...</div>
            </div>
          ) : contactId ? (
            <>
              <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
                <MessageThread contactId={contactId} />
              </div>
              <div className="flex-shrink-0 border-t">
                <Composer
                  contactId={contactId}
                  draft={composerDraft}
                  onDraftChange={setComposerDraft}
                  onDraftClear={() => setComposerDraft('')}
                  onBeforeSend={async (body) => {
                    await onBeforeSend?.(selectedRecipient, body);
                    return null;
                  }}
                />
              </div>
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center p-4">
              <div className="bg-orange-50 dark:bg-orange-900/20 border border-orange-200 dark:border-orange-800 rounded-lg p-4">
                <p className="text-sm text-orange-800 dark:text-orange-200">
                  No contact found for {selectedRecipient.label}. Please add contact information
                  before sending.
                </p>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="bg-orange-50 dark:bg-orange-900/20 border border-orange-200 dark:border-orange-800 rounded-lg p-4">
          <p className="text-sm text-orange-800 dark:text-orange-200">
            No recipients available to message.
          </p>
        </div>
      )}
    </div>
  );
}
