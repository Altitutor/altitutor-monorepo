'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { BUSINESS_TIMEZONE } from '@altitutor/shared';
import { Button } from '@altitutor/ui';
import { changeAgentChat } from '../server/actions';

const archiveDate = new Intl.DateTimeFormat('en-AU', { dateStyle: 'medium', timeZone: BUSINESS_TIMEZONE });

export function ArchivedChatList({ chats }: {
  chats: { id: string; title: string; archived_at: string | null }[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState('');
  function update(id: string, action: 'restore' | 'delete') {
    if (action === 'delete' && !window.confirm('Permanently delete this chat?')) return;
    setError('');
    startTransition(async () => {
      const failure = await changeAgentChat(id, action);
      if (failure) setError(failure);
      else router.refresh();
    });
  }
  return (
    <>
      {error && <p role="alert" className="mb-3 text-sm text-destructive">{error}</p>}
      {chats.length === 0 ? <p className="text-sm text-muted-foreground">No archived chats.</p> : (
        <ul className="divide-y rounded-lg border">
          {chats.map(({ id, title, archived_at }) => (
            <li key={id} className="flex flex-wrap items-center justify-between gap-3 p-3">
              <div className="min-w-0 flex-1">
                <Link href={`/ai-chat?thread=${id}`} className="break-words text-sm font-medium hover:underline">{title}</Link>
                {archived_at && <p className="text-xs text-muted-foreground">Archived {archiveDate.format(new Date(archived_at))}</p>}
              </div>
              <div className="flex items-center gap-1">
                <Button size="sm" variant="outline" disabled={pending} onClick={() => update(id, 'restore')}>Restore</Button>
                <Button size="sm" variant="ghost" className="text-destructive" disabled={pending} onClick={() => update(id, 'delete')}>Delete</Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
