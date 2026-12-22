'use client';

import { useState, useMemo, useEffect } from 'react';
import { format, addDays, startOfWeek, eachDayOfInterval, isSameDay, parseISO, isBefore, isPast } from 'date-fns';
import { Button, SmartDatePickerField } from '@altitutor/ui';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { SkeletonTimeSlotGrid } from '@altitutor/ui';
import { useAvailableSlots } from '../hooks/useAvailableSlots';
import type { GetAvailableSlotsParams, AvailableSlot } from '../api/availability';
import { studentBtnOutline, studentBtnPrimary } from '@/shared/lib/student-visual';
import { cn, navActiveStyles, navHoverStyles, navItemTransitionStyles } from '@/shared/utils';
import { ContactUsDialog } from './ContactUsDialog';
import { schedulingDateKey } from '@altitutor/shared';
import { useBookingVenueTimezone } from '../hooks/useBookingVenueTimezone';

const DATE_JUMP_HIGHLIGHT_MS = 1600;

interface TimeSlotPickerProps {
  sessionType: 'DRAFTING' | 'TRIAL_SESSION' | 'SUBSIDY_INTERVIEW';
  subjectId?: string;
  durationMinutes?: number;
  /** Minimum advance booking days; should match booking_settings.min_advance_booking_days */
  minAdvanceDays?: number;
  onSlotSelect: (startAt: string, endAt: string, availableStaffIds: string[]) => void;
  selectedSlot?: { startAt: string; endAt: string } | null;
  className?: string;
  allowAnonymous?: boolean; // Skip reservations for anonymous users
  originalSessionId?: string | null;
  bookingIdentifier?: string;
  reservationId?: string;
}

export function TimeSlotPicker(props: TimeSlotPickerProps) {
  const { data: venueTimezone, isError } = useBookingVenueTimezone();
  if (!venueTimezone) return isError
    ? <p role="alert">Unable to load the venue timezone. Refresh to try again.</p>
    : <SkeletonTimeSlotGrid />;
  return <VenueTimeSlotPicker key={venueTimezone} {...props} venueTimezone={venueTimezone} />;
}

function VenueTimeSlotPicker({
  sessionType,
  subjectId,
  durationMinutes = 60,
  minAdvanceDays = 1,
  onSlotSelect,
  selectedSlot,
  className,
  allowAnonymous: _allowAnonymous = false,
  originalSessionId,
  bookingIdentifier,
  reservationId,
  venueTimezone,
}: TimeSlotPickerProps & { venueTimezone: string }) {
  // Minimum booking date matches get_available_slots / booking_settings.min_advance_booking_days
  const todayKey = schedulingDateKey(new Date(), venueTimezone);
  const today = parseISO(todayKey);
  const minBookingDate = addDays(today, minAdvanceDays);
  const minBookingWeekStart = startOfWeek(minBookingDate, { weekStartsOn: 1 });
  
  const [currentWeekStart, setCurrentWeekStart] = useState(() => {
    // Start from minimum booking week, not current week
    const todayWeekStart = startOfWeek(today, { weekStartsOn: 1 });
    return isBefore(minBookingWeekStart, todayWeekStart) ? todayWeekStart : minBookingWeekStart;
  });
  // Keep the date picker on the date the user jumped to (not always the Monday).
  const [pickerDate, setPickerDate] = useState(() => format(currentWeekStart, 'yyyy-MM-dd'));
  const [highlightedDateKey, setHighlightedDateKey] = useState<string | null>(null);
  
  const weekDays = useMemo(() => {
    // Show all days of the week, don't filter out past dates
    return eachDayOfInterval({
      start: currentWeekStart,
      end: addDays(currentWeekStart, 6),
    });
  }, [currentWeekStart]);

  // Calculate date range for API call - ensure we don't request past dates
  const effectiveStartDate = useMemo(() => {
    const weekStartDate = currentWeekStart < minBookingDate ? minBookingDate : currentWeekStart;
    return format(weekStartDate, 'yyyy-MM-dd');
  }, [currentWeekStart, minBookingDate]);
  
  const startDate = effectiveStartDate;
  const endDate = format(addDays(currentWeekStart, 6), 'yyyy-MM-dd');

  const params: GetAvailableSlotsParams = {
    start_date: startDate,
    end_date: endDate,
    session_type: sessionType,
    subject_id: subjectId,
    duration_minutes: durationMinutes,
    original_session_id: originalSessionId ?? undefined,
    booking_identifier: bookingIdentifier,
    reservation_id: reservationId,
  };

  const { data: slots, isLoading } = useAvailableSlots(params, true, venueTimezone);

  // Check for slots in a wider range (next 12 weeks) to determine if any slots exist.
  // The availability client splits this into <=31-day windows to match the API cap.
  const wideRangeParams: GetAvailableSlotsParams = {
    start_date: format(minBookingDate, 'yyyy-MM-dd'),
    end_date: format(addDays(minBookingDate, 84), 'yyyy-MM-dd'), // 12 weeks
    session_type: sessionType,
    subject_id: subjectId,
    duration_minutes: durationMinutes,
    original_session_id: originalSessionId ?? undefined,
    booking_identifier: bookingIdentifier,
    reservation_id: reservationId,
  };
  const { data: allSlots } = useAvailableSlots(wideRangeParams, true, venueTimezone);

  // Auto-jump to first week with slots
  useEffect(() => {
    if (!isLoading && allSlots && currentWeekStart.getTime() === minBookingWeekStart.getTime()) {
      // Find the first week with available slots
      const allAvailableSlots = allSlots.filter(slot => {
        const slotDate = parseISO(slot.start_at);
        return slot.is_available && slot.available_staff_ids.length > 0 && !isPast(slotDate);
      });

      if (allAvailableSlots.length > 0) {
        // Find the earliest slot
        const earliestSlot = allAvailableSlots.reduce((earliest, current) => {
          return parseISO(current.start_at) < parseISO(earliest.start_at) ? current : earliest;
        });

        const earliestSlotDate = parseISO(schedulingDateKey(new Date(earliestSlot.start_at), venueTimezone));
        const earliestWeekStart = startOfWeek(earliestSlotDate, { weekStartsOn: 1 });
        
        // Only jump if it's different from current week
        if (earliestWeekStart.getTime() !== currentWeekStart.getTime()) {
          setCurrentWeekStart(earliestWeekStart);
          setPickerDate(format(earliestWeekStart, 'yyyy-MM-dd'));
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoading, allSlots]);

  useEffect(() => {
    if (!highlightedDateKey) return;
    const timeoutId = window.setTimeout(() => {
      setHighlightedDateKey(null);
    }, DATE_JUMP_HIGHLIGHT_MS);
    return () => window.clearTimeout(timeoutId);
  }, [highlightedDateKey]);

  // Group slots by date and filter out past slots
  const slotsByDate = useMemo(() => {
    const grouped: Record<string, AvailableSlot[]> = {};
    slots?.forEach((slot) => {
      const slotDate = parseISO(slot.start_at);
      if (isPast(slotDate)) {
        return;
      }
      
      const dateKey = schedulingDateKey(slotDate, venueTimezone);
      if (!grouped[dateKey]) {
        grouped[dateKey] = [];
      }
      grouped[dateKey].push(slot);
    });
    return grouped;
  }, [slots, venueTimezone]);

  // Check if there are any slots ever available
  const hasAnySlots = useMemo(() => {
    if (!allSlots) return true; // Assume slots exist while loading
    return allSlots.some(slot => {
      const slotDate = parseISO(slot.start_at);
      return slot.is_available && slot.available_staff_ids.length > 0 && !isPast(slotDate);
    });
  }, [allSlots]);

  // Check if current week has any available slots
  const hasSlotsInCurrentWeek = useMemo(() => {
    return weekDays.some((day) => {
      const isPastDate = format(day, 'yyyy-MM-dd') < todayKey;
      if (isPastDate) return false;
      const dateKey = format(day, 'yyyy-MM-dd');
      const daySlots = slotsByDate[dateKey] || [];
      return daySlots.some(
        (s) => s.is_available && s.available_staff_ids.length > 0
      );
    });
  }, [weekDays, slotsByDate, todayKey]);

  const [isContactDialogOpen, setIsContactDialogOpen] = useState(false);

  const handleSlotClick = (slot: AvailableSlot) => {
    if (!slot.is_available || slot.available_staff_ids.length === 0) {
      return;
    }

    // Just select the slot, don't auto-proceed
    // The parent component will handle proceeding when "Next" is clicked
    onSlotSelect(slot.start_at, slot.end_at, slot.available_staff_ids);
  };

  const formatTime = (isoString: string) => {
    const date = parseISO(isoString);
    return date.toLocaleTimeString('en-AU', { timeZone: venueTimezone, hour: 'numeric', minute: '2-digit' });
  };

  const isSlotSelected = (slot: AvailableSlot) => {
    return selectedSlot?.startAt === slot.start_at && selectedSlot?.endAt === slot.end_at;
  };

  const navigateToWeek = (nextWeekStart: Date, displayDate: Date) => {
    const clampedWeekStart = isBefore(nextWeekStart, minBookingWeekStart)
      ? minBookingWeekStart
      : nextWeekStart;
    setCurrentWeekStart(clampedWeekStart);
    setPickerDate(format(displayDate, 'yyyy-MM-dd'));
  };

  const handleDateJump = (value: string | null) => {
    if (!value) return;
    const selectedDate = parseISO(value);
    const selectedWeekStart = startOfWeek(selectedDate, { weekStartsOn: 1 });
    navigateToWeek(selectedWeekStart, selectedDate);
    setHighlightedDateKey(format(selectedDate, 'yyyy-MM-dd'));
  };

  const handlePreviousWeek = () => {
    const nextWeekStart = addDays(currentWeekStart, -7);
    navigateToWeek(nextWeekStart, nextWeekStart);
  };

  const handleNextWeek = () => {
    const nextWeekStart = addDays(currentWeekStart, 7);
    navigateToWeek(nextWeekStart, nextWeekStart);
  };

  return (
    <div className={cn('space-y-4', className)}>
      <p className="text-xs text-muted-foreground">Venue time ({venueTimezone.replaceAll('_', ' ')})</p>
      {/* Week Navigation */}
      <div className="flex items-center justify-between gap-2">
        <Button
          variant="outline"
          size="sm"
          className={cn(studentBtnOutline, 'shrink-0 max-md:size-11 max-md:p-0')}
          aria-label="Previous Week"
          onClick={handlePreviousWeek}
          disabled={isBefore(currentWeekStart, minBookingWeekStart) || isSameDay(currentWeekStart, minBookingWeekStart)}
        >
          <ChevronLeft className="h-4 w-4" />
          <span className="hidden md:inline">Previous Week</span>
        </Button>
        
        <SmartDatePickerField
          value={pickerDate}
          onChange={handleDateJump}
          minDate={format(minBookingDate, 'yyyy-MM-dd')}
          placeholder="Type a date"
          compactOnMobile
          className="h-11 w-auto min-w-0 gap-2 text-center md:h-9 md:w-[13rem]"
        />
        
        <Button
          variant="outline"
          size="sm"
          className={cn(studentBtnOutline, 'shrink-0 max-md:size-11 max-md:p-0')}
          aria-label="Next Week"
          onClick={handleNextWeek}
        >
          <span className="hidden md:inline">Next Week</span>
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>

      {/* Calendar Grid */}
      {isLoading ? (
        <SkeletonTimeSlotGrid showNavigation={false} />
      ) : !hasAnySlots ? (
        <div className="text-center py-12 space-y-4">
          <p className="text-muted-foreground">
            No slots available at the moment.
          </p>
          <Button className={studentBtnPrimary} onClick={() => setIsContactDialogOpen(true)}>
            Contact us
          </Button>
        </div>
      ) : !hasSlotsInCurrentWeek ? (
        <div className="text-center py-12 space-y-4">
          <p className="text-muted-foreground">No slots this week.</p>
          <Button className={studentBtnPrimary} onClick={() => setIsContactDialogOpen(true)}>
            Contact us
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-7 gap-1 sm:gap-2">
          {weekDays.map((day) => {
            const dateKey = format(day, 'yyyy-MM-dd');
            const daySlots = slotsByDate[dateKey] || [];
            const isToday = dateKey === todayKey;
            const isPastDate = dateKey < todayKey;
            const isJumpHighlighted = highlightedDateKey === dateKey;

            return (
              <div key={dateKey} className="space-y-2">
                {/* Day Header */}
                <div className={cn(
                  'text-center text-sm font-medium py-2 rounded border border-transparent',
                  navItemTransitionStyles,
                  'transition-colors duration-500',
                  (isToday || isJumpHighlighted) && navActiveStyles,
                  isJumpHighlighted && 'ring-2 ring-border',
                  isPastDate && 'text-muted-foreground'
                )}>
                  <div>{format(day, 'EEE')}</div>
                  <div className="whitespace-nowrap text-[10px] sm:text-xs">
                    {format(day, 'd MMM')}
                  </div>
                </div>

                {/* Time Slots */}
                <div className="space-y-1 min-h-[200px]">
                  {isPastDate ? (
                    <div className="text-xs text-muted-foreground text-center py-4">
                      Past date
                    </div>
                  ) : daySlots.length === 0 ? (
                    <div className="text-xs text-muted-foreground text-center py-4">
                      No slots
                    </div>
                  ) : (
                    daySlots.map((slot) => {
                      const isAvailable = slot.is_available && slot.available_staff_ids.length > 0;
                      const isSelected = isSlotSelected(slot);

                      return (
                        <button
                          key={`${slot.start_at}-${slot.end_at}`}
                          onClick={() => handleSlotClick(slot)}
                          disabled={!isAvailable}
                          className={cn(
                            'w-full rounded border border-border px-0.5 py-2 text-[11px] sm:px-2 sm:text-xs',
                            navItemTransitionStyles,
                            isSelected
                              ? navActiveStyles
                              : isAvailable
                              ? cn('bg-background', navHoverStyles)
                              : 'bg-muted text-muted-foreground cursor-not-allowed opacity-50'
                          )}
                        >
                          {formatTime(slot.start_at)}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ContactUsDialog
        isOpen={isContactDialogOpen}
        onOpenChange={setIsContactDialogOpen}
      />
    </div>
  );
}
