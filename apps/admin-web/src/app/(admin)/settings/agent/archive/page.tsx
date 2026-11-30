import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArchivedChatList } from '@/features/admin-ai/components/ArchivedChatList';
import { getAdminAiClient } from '@/features/admin-ai/server/settings';
import { listArchivedChats } from '@/features/admin-ai/server/threads';
import { SettingsPageHeader } from '@/shared/components';

export default async function ArchivedChatsPage({ searchParams }: {
  searchParams: Promise<{ page?: string }>;
}) {
  const client = await getAdminAiClient();
  if (!client) notFound();
  const page = Number((await searchParams).page ?? 1);
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000) notFound();
  const { chats, hasMore } = await listArchivedChats(client, page);
  return (
    <div className="p-6">
      <SettingsPageHeader title="Archived chats" />
      <p className="mb-4 text-sm text-muted-foreground">Chats are permanently deleted after 30 days in the archive.</p>
      <ArchivedChatList chats={chats} />
      {(page > 1 || hasMore) && (
        <nav aria-label="Archive pages" className="mt-4 flex gap-4 text-sm">
          {page > 1 && <Link className="underline" href={`/settings/agent/archive?page=${page - 1}`}>Previous</Link>}
          {hasMore && <Link className="underline" href={`/settings/agent/archive?page=${page + 1}`}>Next</Link>}
        </nav>
      )}
    </div>
  );
}
