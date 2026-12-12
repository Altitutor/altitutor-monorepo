import { useQuery } from '@tanstack/react-query';
import type { ManualMeetingCallTicket, ManualMeetingFormat, ManualMeetingStatus } from '@altitutor/shared';

export interface ManualMeetingInvitation {
  id: string;
  recipientId: string;
  recipientKind: 'student' | 'parent' | 'staff';
  name: string;
  selected: boolean;
  status: 'pending' | 'sending' | 'sent' | 'failed' | 'missing_contact' | 'unconfirmed';
  url: string;
}

export interface ManualMeetingDetails {
  format: ManualMeetingFormat;
  status: ManualMeetingStatus;
  confirmation: 'admin' | 'guest_link' | null;
  restorable: boolean;
  roomCleanupPending: boolean;
  invitations: ManualMeetingInvitation[];
}

export const manualMeetingQueryKey = (sessionId: string) => ['manual-meeting', sessionId];
const meetingPath = (sessionId: string) => `/api/sessions/manual-meeting/${sessionId}`;

export function useManualMeetingDetails(sessionId: string, enabled = true) {
  return useQuery({
    queryKey: manualMeetingQueryKey(sessionId), enabled,
    queryFn: async ({ signal }) => {
      const response = await fetch(meetingPath(sessionId), { signal });
      if (!response.ok) throw new Error('Could not load the meeting.');
      return response.json() as Promise<ManualMeetingDetails | null>;
    },
    retry: false,
    refetchInterval: (query) => query.state.data?.status === 'booked' || query.state.data?.status === 'confirmed' || query.state.data?.roomCleanupPending ? 5_000 : false,
  });
}

async function post<T>(url: string, body: object, signal?: AbortSignal) {
  const response = await fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal,
  });
  if (!response.ok) {
    const result: { error?: string } | null = await response.json().catch(() => null);
    throw new Error(result?.error ?? 'Could not update the meeting.');
  }
  return response.json() as Promise<T>;
}

type MeetingAction = { action: 'confirm' | 'cancel' | 'restore' | 'sync' }
  | { action: 'select'; invitationId: string }
  | { action: 'send'; invitationId: string; channel?: 'text' };
export const updateManualMeeting = (sessionId: string, action: MeetingAction) => post(meetingPath(sessionId), action);

type HostAction = { action: 'start' | 'view' } | { action: 'heartbeat' | 'leave'; roomId: string } | { action: 'admit'; roomId: string; visitId: string };
interface HostState {
  roomId?: string;
  ticket?: ManualMeetingCallTicket;
  present: boolean;
  visits: { id: string; admitted: boolean }[];
}

export const manualMeetingHost = (sessionId: string, action: HostAction, signal?: AbortSignal) =>
  post<HostState>(`${meetingPath(sessionId)}/host`, action, signal);
