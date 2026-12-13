'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import dynamic from 'next/dynamic';
import { format, parseISO, differenceInMinutes } from 'date-fns';
import { Check, Calendar, Phone, Mail, CalendarClock, XCircle } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, Button } from '@altitutor/ui';
import { Badge } from '@altitutor/ui';
import { formatSubjectDisplay, getSubjectColorStyle, formatSessionType, cn } from '@/shared/utils';
import { VENUE_ADDRESS, CONTACT_PHONE, CONTACT_EMAIL } from '@/shared/constants';
import { downloadCalendarEvent } from '@/shared/utils/calendar';
import type { Tables } from '@altitutor/shared';
import { wallTimeOf } from '@altitutor/shared/scheduling-instants';
import { BookingTimeSummary } from '@/features/bookings/components/BookingTimeSummary';
import { useBookingVenueTimezone } from '@/features/bookings/hooks/useBookingVenueTimezone';
import { studentBtnOutline, studentBtnPrimary } from '@/shared/lib/student-visual';
import { ChangeSessionDialog } from '@/features/bookings/components/ChangeSessionDialog';
import { CancelBookingDialog } from '@/features/bookings/components/CancelBookingDialog';
import { useMinAdvanceBookingDays } from '@/features/bookings/hooks/useBookingSettings';
import { isWithinMinAdvanceThreshold } from '@/features/bookings/lib/public-booking-threshold';

// Dynamically import VenueMap to avoid SSR issues with Leaflet
const VenueMap = dynamic(() => import('@/shared/components/VenueMap').then(mod => ({ default: mod.VenueMap })), {
  ssr: false,
  loading: () => <div className="h-[300px] bg-muted animate-pulse rounded-lg" />
});

interface BookingData {
  session_id: string;
  booking_token?: string | null;
  is_terminal?: boolean;
  session_type?: string;
  status?: string;
  start_at: string;
  end_at: string;
  students?: { first_name: string; last_name: string }[];
  student_first_name: string;
  student_last_name: string;
  student_email: string;
  student_phone?: string;
  curriculum: string;
  year_level?: string | number;
  subject_ids?: string[];
  subjects?: Tables<'subjects'>[];
}

function isPublicBookingType(
  sessionType: string | undefined
): sessionType is 'TRIAL_SESSION' | 'SUBSIDY_INTERVIEW' {
  return sessionType === 'TRIAL_SESSION' || sessionType === 'SUBSIDY_INTERVIEW';
}

export default function BookingSuccessPage() {
  const searchParams = useSearchParams();
  const publicBookingIdentifier = searchParams.get('sessionId');
  const [bookingData, setBookingData] = useState<BookingData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [changeOpen, setChangeOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const { data: minAdvanceDays = 1 } = useMinAdvanceBookingDays();
  const { data: venueTimezone, isPending: isVenuePending } = useBookingVenueTimezone();

  useEffect(() => {
    const sessionId = searchParams.get('sessionId');
    
    // Try to get booking data from sessionStorage first
    const storedData = sessionStorage.getItem('trial_booking_data');
    
    if (storedData) {
      try {
        const parsed = JSON.parse(storedData) as BookingData;
        // Verify sessionId matches if provided
        if (!sessionId || parsed.session_id === sessionId || parsed.booking_token === sessionId) {
          setBookingData({ ...parsed, status: parsed.status ?? 'ACTIVE' });
          setIsLoading(false);
          // Clear the stored data after reading
          sessionStorage.removeItem('trial_booking_data');
          return;
        }
      } catch (e) {
        console.error('Failed to parse stored booking data:', e);
      }
    }

    // If no stored data but we have a sessionId, fetch from API
    if (sessionId) {
      fetch(`/api/bookings/trial/${sessionId}`)
        .then(async (response) => {
          if (!response.ok) {
            const payload = await response.json().catch(() => null) as { error?: string } | null;
            if (response.status === 404) {
              throw new Error('Session not found');
            }
            throw new Error(payload?.error || 'Failed to fetch booking data');
          }
          const data = await response.json();
          setBookingData(data);
        })
        .catch((error) => {
          console.error('Failed to fetch booking data:', error);
          setLoadError(error instanceof Error ? error.message : 'Unable to load booking details.');
        })
        .finally(() => {
          setIsLoading(false);
        });
    } else {
      // No sessionId and no stored data
      setIsLoading(false);
    }
  }, [searchParams]);

  const students = bookingData?.students ?? (bookingData ? [{
    first_name: bookingData.student_first_name,
    last_name: bookingData.student_last_name,
  }] : []);

  const isCancelled = bookingData?.status === 'INACTIVE';
  const canManage =
    !!bookingData &&
    !!venueTimezone &&
    !isCancelled &&
    !bookingData.is_terminal &&
    isPublicBookingType(bookingData.session_type) &&
    !isWithinMinAdvanceThreshold(bookingData.start_at, minAdvanceDays, undefined, venueTimezone);
  const thresholdBlocksManage =
    !!bookingData &&
    !!venueTimezone &&
    !isCancelled &&
    !bookingData.is_terminal &&
    isPublicBookingType(bookingData.session_type) &&
    isWithinMinAdvanceThreshold(bookingData.start_at, minAdvanceDays, undefined, venueTimezone);

  if (isLoading || (bookingData && isVenuePending)) {
    return (
      <div className="container max-w-6xl py-8">
        <div className="flex items-center justify-center py-12">
          <div className="text-center">
            <p className="text-muted-foreground">Loading booking details...</p>
          </div>
        </div>
      </div>
    );
  }

  if (!bookingData || !venueTimezone) {
    return (
      <div className="container max-w-6xl py-8">
        <div className="flex items-center justify-center py-12">
          <div className="text-center">
            <p className="text-muted-foreground">{loadError || (bookingData ? 'Unable to load the venue timezone.' : 'Unable to load booking details.')}</p>
            <p className="text-sm text-muted-foreground mt-2">
              If you just completed a booking, please check your email for confirmation.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const sessionStart = parseISO(bookingData.start_at);
  const sessionEnd = parseISO(bookingData.end_at);
  const venueStart = wallTimeOf(bookingData.start_at, venueTimezone);
  const venueEnd = wallTimeOf(bookingData.end_at, venueTimezone);
  const sessionDate = parseISO(venueStart.date);
  const [sessionStartHour, sessionStartMinute] = venueStart.time.split(':').map(Number);
  const sessionEndHour = venueEnd.date === venueStart.date ? Number(venueEnd.time.slice(0, 2)) : 23;
  const isCompleted = bookingData.is_terminal && !isCancelled;

  const durationMinutes = differenceInMinutes(sessionEnd, sessionStart);
  const durationHours = Math.floor(durationMinutes / 60);
  const durationMins = durationMinutes % 60;
  const durationDisplay = durationHours > 0 
    ? `${durationHours} hour${durationHours !== 1 ? 's' : ''}${durationMins > 0 ? ` ${durationMins} minute${durationMins !== 1 ? 's' : ''}` : ''}`
    : `${durationMinutes} minutes`;

  // Calculate time range: 2 hours before and 2 hours after session
  
  // Calculate start time (2 hours before session start)
  const minHour = Math.max(0, sessionStartHour - 2);
  
  // Calculate end time (2 hours after session end)
  const maxHour = Math.min(23, sessionEndHour + 2);
  
  // Create slots array (every hour)
  const slots: number[] = [];
  for (let hour = minHour; hour <= maxHour; hour++) {
    slots.push(hour);
  }
  
  const slotHeight = 75; // px per hour
  const top = ((sessionStartHour - minHour) * 60 + sessionStartMinute) / 60 * slotHeight;
  const height = Math.max(45, (durationMinutes / 60) * slotHeight);

  const sessionTypeLabel = bookingData.session_type
    ? formatSessionType(bookingData.session_type).toLowerCase()
    : 'session';

  return (
    <div className="container max-w-6xl py-8">
      <div className="mb-6 text-center">
        <div
          className={cn(
            'inline-flex items-center justify-center w-16 h-16 rounded-full mb-4',
            isCancelled
              ? 'bg-muted'
              : 'bg-green-100 dark:bg-green-900/20'
          )}
        >
          {isCancelled || isCompleted ? (
            <XCircle className="h-8 w-8 text-muted-foreground" />
          ) : (
            <Check className="h-8 w-8 text-green-600 dark:text-green-400" />
          )}
        </div>
        <h1 className="text-3xl font-bold mb-2">
          {isCancelled ? 'Booking Cancelled' : isCompleted ? 'Session Completed' : 'Booking Confirmed!'}
        </h1>
        <p className="text-muted-foreground">
          {isCancelled
            ? `Your ${sessionTypeLabel} has been cancelled`
            : isCompleted
              ? `Your ${sessionTypeLabel} has been completed`
            : bookingData.session_type
              ? `Your ${sessionTypeLabel} has been successfully booked`
              : 'Your session has been successfully booked'}
        </p>
      </div>

      {isPublicBookingType(bookingData.session_type) && !isCancelled && (
        <div className="mb-6 flex flex-col items-center gap-3 sm:flex-row sm:justify-center">
          <Button
            type="button"
            className={studentBtnPrimary}
            disabled={!canManage}
            onClick={() => setChangeOpen(true)}
          >
            <CalendarClock className="h-4 w-4 mr-2" />
            Change session
          </Button>
          <Button
            type="button"
            variant="outline"
            className={studentBtnOutline}
            disabled={!canManage}
            onClick={() => setCancelOpen(true)}
          >
            <XCircle className="h-4 w-4 mr-2" />
            Cancel booking
          </Button>
        </div>
      )}

      {students.length > 1 && canManage && (
        <p className="mb-6 text-center text-sm text-muted-foreground">
          Changes and cancellations apply to everyone in this booking.
        </p>
      )}

      {thresholdBlocksManage && (
        <p className="mb-6 text-center text-sm text-muted-foreground">
          Changes and cancellations must be made at least{' '}
          {minAdvanceDays} day{minAdvanceDays === 1 ? '' : 's'} before the session.
          Please contact Altitutor if you need help.
        </p>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Left Column: Booking Details */}
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Booking Details</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-x-4 gap-y-3">
                  <div className="text-sm font-medium text-muted-foreground">{students.length > 1 ? 'Students:' : 'Student:'}</div>
                  <div className="text-sm">
                    {students.map((student) => [student.first_name, student.last_name].filter(Boolean).join(' ')).join(', ')}
                  </div>

                  {!bookingData.is_terminal && (
                    <>
                      <div className="text-sm font-medium text-muted-foreground">Email:</div>
                      <div className="text-sm">{bookingData.student_email}</div>
                    </>
                  )}

                  {!bookingData.is_terminal && bookingData.student_phone && (
                    <>
                      <div className="text-sm font-medium text-muted-foreground">Phone:</div>
                      <div className="text-sm">{bookingData.student_phone}</div>
                    </>
                  )}

                  {!bookingData.is_terminal && (
                    <>
                      <div className="text-sm font-medium text-muted-foreground">Curriculum:</div>
                      <div className="text-sm">
                        {bookingData.curriculum}
                        {bookingData.year_level && ` - Year ${bookingData.year_level === 'Reception' || bookingData.year_level === 0 ? 'Reception' : bookingData.year_level}`}
                      </div>
                    </>
                  )}
                  
                  {bookingData.subjects && bookingData.subjects.length > 0 && (
                    <>
                      <div className="text-sm font-medium text-muted-foreground">Subjects:</div>
                      <div className="text-sm">
                        <div className="flex flex-wrap gap-2 mb-2">
                          {bookingData.subjects.map((subject) => {
                            const { style, textColorClass } = getSubjectColorStyle(subject);
                            const defaultClass = !subject.color ? 'bg-gray-100 text-gray-800' : '';
                            return (
                              <Badge
                                key={subject.id}
                                className={cn(
                                  defaultClass || `${textColorClass} border-0`,
                                  !defaultClass && 'border-0'
                                )}
                                style={style.backgroundColor ? style : undefined}
                              >
                                {formatSubjectDisplay(subject)}
                              </Badge>
                            );
                          })}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {bookingData.subjects.map(s => formatSubjectDisplay(s)).join(', ')}
                        </div>
                      </div>
                    </>
                  )}
                  
                  <div className="text-sm font-medium text-muted-foreground">When</div>
                  <div className="text-sm">
                    <BookingTimeSummary startAt={bookingData.start_at} endAt={bookingData.end_at} />
                  </div>

                  <div className="text-sm font-medium text-muted-foreground">Duration:</div>
                  <div className="text-sm">{durationDisplay}</div>

                  {isCancelled && (
                    <>
                      <div className="text-sm font-medium text-muted-foreground">Status:</div>
                      <div className="text-sm text-muted-foreground">Cancelled</div>
                    </>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Location Card */}
          <Card>
            <CardHeader>
              <CardTitle>Location</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                <div>
                  <p className="text-sm font-medium mb-2">Office Address:</p>
                  <p className="text-sm text-muted-foreground">{VENUE_ADDRESS}</p>
                </div>
                <div className="rounded-lg overflow-hidden">
                  <VenueMap height="300px" />
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Right Column: Calendar & Contact */}
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle>Calendar</CardTitle>
                {!isCancelled && (
                  <Button
                    onClick={() => downloadCalendarEvent(bookingData)}
                    variant="outline"
                    size="sm"
                    className={studentBtnOutline}
                  >
                    <Calendar className="h-4 w-4 mr-2" />
                    Add to Calendar
                  </Button>
                )}
              </div>
            </CardHeader>
            <CardContent>
              <div className="flex-1 overflow-auto relative border rounded-lg">
                <div
                  className="grid gap-0 min-h-full relative bg-background"
                  style={{ gridTemplateColumns: `minmax(80px, 100px) minmax(150px, 1fr)` }}
                >
                  {/* Headers */}
                  <div className="sticky top-0 z-20 p-2 text-center font-medium bg-background border-b border-r text-xs">
                    Time
                  </div>
                  <div className="sticky top-0 z-20 p-2 text-center font-medium bg-background border-b border-r text-sm">
                    {format(sessionDate, 'EEE dd MMM')}
                  </div>

                  {/* Rows */}
                  {slots.map((hour, idx) => (
                    <div key={hour} className="contents">
                      <div className="sticky left-0 z-10 p-2 text-sm bg-muted/30 border-b border-r text-center font-medium h-[75px] flex items-center justify-center">
                        {format(new Date(2000, 0, 1, hour, 0), 'h a')}
                      </div>
                      <div className="relative border-b border-r h-[75px] bg-background">
                        {idx === 0 && (
                          <div className="absolute inset-0" style={{ height: `${slots.length * slotHeight}px` }}>
                            <div
                              className={cn(
                                'absolute p-2 rounded shadow-md border-2',
                                isCancelled
                                  ? 'bg-muted text-muted-foreground border-border'
                                  : 'bg-green-100 dark:bg-green-900/30 text-green-800 dark:text-green-200 border-green-300 dark:border-green-700'
                              )}
                              style={{
                                top: `${top}px`,
                                height: `${height}px`,
                                left: '2.5%',
                                width: '95%',
                                zIndex: 20,
                                minHeight: '45px',
                              }}
                            >
                              <div className="text-xs font-semibold mb-1">
                                {bookingData.session_type
                                  ? formatSessionType(bookingData.session_type)
                                  : 'Session'}
                                {isCancelled ? ' (Cancelled)' : ''}
                              </div>
                              <div className="text-xs">
                                {venueStart.time}–{venueEnd.time} ({venueTimezone.replaceAll('_', ' ')})
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Contact Altitutor Card */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Phone className="h-5 w-5" />
                Contact Altitutor
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="flex items-center gap-3">
                  <Phone className="h-5 w-5 text-muted-foreground" />
                  <div>
                    <p className="text-sm font-medium">Phone</p>
                    <a href={`tel:${CONTACT_PHONE}`} className="text-sm text-muted-foreground hover:underline">
                      {CONTACT_PHONE}
                    </a>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <Mail className="h-5 w-5 text-muted-foreground" />
                  <div>
                    <p className="text-sm font-medium">Email</p>
                    <a href={`mailto:${CONTACT_EMAIL}`} className="text-sm text-muted-foreground hover:underline">
                      {CONTACT_EMAIL}
                    </a>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      {isPublicBookingType(bookingData.session_type) && (
        <>
          <ChangeSessionDialog
            open={changeOpen}
            onOpenChange={setChangeOpen}
            sessionId={publicBookingIdentifier ?? bookingData.session_id}
            sessionType={bookingData.session_type}
            currentStartAt={bookingData.start_at}
            currentEndAt={bookingData.end_at}
            onChanged={({ start_at, end_at }) => {
              setBookingData((prev) =>
                prev
                  ? {
                      ...prev,
                      start_at,
                      end_at,
                      status: 'ACTIVE',
                    }
                  : prev
              );
            }}
          />
          <CancelBookingDialog
            open={cancelOpen}
            onOpenChange={setCancelOpen}
            sessionId={publicBookingIdentifier ?? bookingData.session_id}
            sessionLabel={sessionTypeLabel}
            onCancelled={() => {
              setBookingData((prev) =>
                prev ? { ...prev, status: 'INACTIVE' } : prev
              );
            }}
          />
        </>
      )}
    </div>
  );
}
