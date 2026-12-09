'use client';

import { useEffect, useState } from 'react';
import { useBookingVenueTimezone } from '../hooks/useBookingVenueTimezone';

interface BookingTimeSummaryProps {
  startAt: string;
  endAt: string;
  showDeviceTime?: boolean;
}

function formatRange(startAt: string, endAt: string, timezone: string) {
  const formatter = new Intl.DateTimeFormat('en-AU', {
    timeZone: timezone,
    dateStyle: 'full',
    timeStyle: 'short',
  });
  return formatter.formatRange(new Date(startAt), new Date(endAt));
}

export function BookingTimeSummary({ startAt, endAt, showDeviceTime = false }: BookingTimeSummaryProps) {
  const { data: venueTimezone, isError } = useBookingVenueTimezone();
  const [deviceTimezone, setDeviceTimezone] = useState<string>();
  useEffect(() => {
    if (showDeviceTime) setDeviceTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone);
  }, [showDeviceTime]);

  if (!venueTimezone) {
    return <span role={isError ? 'alert' : 'status'}>
      {isError ? 'Venue time is unavailable. Refresh to try again.' : 'Loading venue time…'}
    </span>;
  }

  return (
    <span className="block space-y-1">
      <span className="block">{formatRange(startAt, endAt, venueTimezone)} <span>({venueTimezone.replaceAll('_', ' ')})</span></span>
      {showDeviceTime && deviceTimezone && deviceTimezone !== venueTimezone && (
        <span className="block text-muted-foreground">
          Your time {formatRange(startAt, endAt, deviceTimezone)} ({deviceTimezone.replaceAll('_', ' ')})
        </span>
      )}
    </span>
  );
}
