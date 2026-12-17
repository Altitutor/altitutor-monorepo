import { redirect } from 'next/navigation';
import { GuestMeetingBooking } from '@/features/bookings/components/GuestMeetingBooking';

interface BookingLinkPageProps {
  params: Promise<{ token: string }>;
}

export default async function BookingLinkPage({ params }: BookingLinkPageProps) {
  const { token } = await params;
  if (token.startsWith('m_') && token.length !== 22) return <GuestMeetingBooking token={token} />;
  redirect(`/booking-success?sessionId=${encodeURIComponent(token)}`);
}
