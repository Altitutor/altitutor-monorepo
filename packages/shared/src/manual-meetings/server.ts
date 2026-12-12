import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../supabase/generated';
import { DailyInterviewProvider } from '../interviews/server/daily';

interface ManualMeetingRoom {
  id: string;
  expiresAt: string;
  url: string | null;
}

export interface ManualMeetingHostState {
  present: boolean;
  retiring?: boolean;
  room: (ManualMeetingRoom & { reserved: boolean }) | null;
  visits: { id: string; admitted: boolean }[];
}

export const manualMeetingRoomName = (id: string) => `meeting-${id}`;

export function createManualMeetingProvider(apiKey: string | undefined) {
  if (!apiKey) throw new Error('Online meeting service is unavailable.');
  return new DailyInterviewProvider(apiKey);
}

export function manualMeetingTicket(
  provider: Pick<DailyInterviewProvider, 'token'>,
  room: ManualMeetingRoom & { url: string },
  participantId: string,
  name: 'Host' | 'Guest',
) {
  return provider.token(manualMeetingRoomName(room.id), participantId, name,
    Math.floor(Date.parse(room.expiresAt) / 1000), { canSend: true, canReceive: true })
    .then((token) => ({ roomId: room.id, url: room.url, token }));
}

export async function retireManualMeetingRooms(
  db: SupabaseClient<Database>,
  provider: Pick<DailyInterviewProvider, 'closeRoom'>,
  sessionId?: string,
) {
  // A create request may still be in flight. Wait out its deadline before
  // treating deletion of an unpublished room as definitive.
  let query = db.from('manual_meeting_rooms').select('id')
    .not('retired_at', 'is', null)
    .or(`url.not.is.null,created_at.lt.${new Date(Date.now() - 45_000).toISOString()}`)
    .order('retired_at').limit(12);
  if (sessionId) query = query.eq('session_id', sessionId);
  const { data, error } = await query;
  if (error) throw new Error('Could not load retired meeting rooms.');
  const results = await Promise.allSettled(data.map(async ({ id }) => {
    await provider.closeRoom(manualMeetingRoomName(id));
    const { error: deleteError } = await db.from('manual_meeting_rooms').delete().eq('id', id).not('retired_at', 'is', null);
    if (deleteError) throw new Error('Could not record meeting room retirement.');
  }));
  return { retired: results.filter((result) => result.status === 'fulfilled').length, failed: results.filter((result) => result.status === 'rejected').length };
}
