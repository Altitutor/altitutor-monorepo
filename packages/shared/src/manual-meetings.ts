import type { Enums } from './supabase/generated';

export const MANUAL_MEETING_TOKEN = /^m_[A-Za-z0-9_-]{43}$/;
export type ManualMeetingFormat = 'in_person' | 'online';
export type ManualMeetingStatus = 'booked' | 'confirmed' | 'cancelled' | 'complete';

export const manualMeetingStatusLabels: Record<ManualMeetingStatus, string> = {
  booked: 'Booked',
  confirmed: 'Confirmed',
  cancelled: 'Cancelled',
  complete: 'Complete',
};

export interface ManualMeetingGuestDetails {
  status: 'booked' | 'confirmed';
  format: ManualMeetingFormat;
  type: Enums<'session_type'>;
  startAt: string;
  endAt: string;
  hostPresent?: boolean;
  admission?: 'waiting' | 'admitted' | 'busy';
  visitCode?: string;
  admittedRoom?: string;
}

export interface ManualMeetingCallTicket {
  roomId: string;
  url: string;
  token: string;
}

export interface ManualMeetingGuestResponse extends ManualMeetingGuestDetails {
  timezone: string;
  ticket?: ManualMeetingCallTicket;
}
