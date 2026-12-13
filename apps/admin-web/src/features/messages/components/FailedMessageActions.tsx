'use client';

import { useRef, useState } from 'react';
import {
  Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from '@altitutor/ui';
import { Ellipsis } from 'lucide-react';
import { toast } from 'sonner';
import { AdminDialogShell } from '@/shared/components';
import { retryRouteLabel, useFailedMessagePreview, useHideFailedMessage, useQueueFailedMessageRetry, type MessageRetryRoute } from '../api/failed-message';
import { AMBIGUOUS_SMS_RESEND_CONFIRM } from '../utils/macBridgePresentation';

type Action = { kind: 'retry'; route: MessageRetryRoute } | { kind: 'remove' } | { kind: 'announcement' };

export function FailedMessageActions({ messageId, onRetried }: {
  messageId: string;
  onRetried?: (id: string, statusUnknown: boolean) => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [action, setAction] = useState<Action | null>(null);
  const [error, setError] = useState('');
  const submitting = useRef(false);
  const preview = useFailedMessagePreview(messageId, menuOpen || action !== null);
  const retry = useQueueFailedMessageRetry(messageId);
  const hide = useHideFailedMessage();
  const pending = retry.isPending || hide.isPending;
  const details = preview.data;
  const original = details?.routes.find((route) => route.senderId === details.originalSenderId);
  const alternatives = details?.routes.filter((route) => route.senderId !== details.originalSenderId) ?? [];
  const route = action?.kind === 'retry' ? action.route : original;
  const removing = action?.kind === 'remove';

  function select(next: Action | null) {
    if (submitting.current) return;
    setAction(next);
    setError('');
  }

  async function confirm() {
    if (submitting.current || !action || !details) return;
    submitting.current = true;
    setError('');
    try {
      if (removing) {
        await hide.mutateAsync(messageId);
        toast.success('Failed message removed from the thread');
      } else if (route) {
        const attempt = await retry.mutateAsync({
          route, destination: details.destination, confirmDuplicateRisk: details.requiresDuplicateConfirmation,
        });
        onRetried?.(attempt.messageId, attempt.statusUnknown);
        if (attempt.statusUnknown) toast.info('Retry recorded. Refresh delivery status for the outcome.');
        else toast.success(attempt.created ? 'Retry queued' : 'A retry is already recorded');
      }
      setAction(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to apply this action. Refresh the message and try again.');
    } finally {
      submitting.current = false;
    }
  }

  const unavailable = details?.reason ?? details?.originalRouteProblem;
  const statusText = ({ queued: 'Retry queued', unconfirmed: 'Retry unconfirmed', sent: 'Retry sent', failed: 'Retry failed', dismissed: 'Failed retry removed' } as const)[details?.attemptState ?? 'failed'];

  return (
    <>
      {onRetried ? (
        <Button type="button" variant="outline" size="sm" onClick={() => select({ kind: 'announcement' })}>Retry</Button>
      ) : (
        <>
          {details?.attemptState && <span className="text-xs text-muted-foreground">{statusText}</span>}
          <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen} modal={false}>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" size="icon" className="size-6" aria-label="Failed message actions">
                <Ellipsis aria-hidden="true" className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              {preview.isFetching && <DropdownMenuLabel>Checking delivery routes…</DropdownMenuLabel>}
              {preview.isError && <DropdownMenuItem onSelect={(event) => { event.preventDefault(); void preview.refetch(); }}>Refresh retry options</DropdownMenuItem>}
              {details && !preview.isFetching && !preview.isError && (
                <>
                  {!details.requiresDuplicateConfirmation && (
                    <DropdownMenuItem disabled={!original} onSelect={() => original && select({ kind: 'retry', route: original })}>
                      Retry
                    </DropdownMenuItem>
                  )}
                  {unavailable && <DropdownMenuLabel className="font-normal text-muted-foreground">{unavailable}</DropdownMenuLabel>}
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger disabled={alternatives.length === 0}>Retry from a different number</DropdownMenuSubTrigger>
                    <DropdownMenuSubContent>
                      {alternatives.map((choice) => (
                        <DropdownMenuItem key={choice.senderId} onSelect={() => select({ kind: 'retry', route: choice })}>
                          {retryRouteLabel(choice)}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                  {details.canRemove && <DropdownMenuItem onSelect={() => select({ kind: 'remove' })}>Remove from thread</DropdownMenuItem>}
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
      <AdminDialogShell
        open={action !== null}
        onClose={() => select(null)}
        title={removing ? 'Remove failed message?' : 'Retry failed message?'}
        subtitle={removing ? 'The message will leave the normal conversation. Its content and delivery history will be retained.' : undefined}
        footer={(
          <>
            <Button variant="outline" onClick={() => select(null)} disabled={pending}>Cancel</Button>
            <Button variant={removing ? 'destructive' : 'default'} disabled={pending || preview.isFetching || preview.isError || (removing ? !details?.canRemove : !route)} onClick={() => void confirm()}>
              {removing ? 'Remove from thread' : 'Queue retry'}
            </Button>
          </>
        )}
      >
        {preview.isFetching && <p role="status" className="p-4 text-sm">Checking delivery route…</p>}
        {preview.isError && <p role="alert" className="p-4 text-sm text-destructive">Could not check the delivery route. Close this dialog and try again.</p>}
        {!removing && route && details && (
          <div className="space-y-2 p-4 text-sm">
            <p>From {retryRouteLabel(route)}</p>
            <p>Destination {details.destination}</p>
            {details.requiresDuplicateConfirmation && <p>{AMBIGUOUS_SMS_RESEND_CONFIRM}</p>}
          </div>
        )}
        {!removing && details && !route && <p className="p-4 text-sm">{unavailable ?? 'No eligible sending route.'}</p>}
        {error && <p role="alert" className="p-4 text-sm text-destructive">{error}</p>}
      </AdminDialogShell>
    </>
  );
}
