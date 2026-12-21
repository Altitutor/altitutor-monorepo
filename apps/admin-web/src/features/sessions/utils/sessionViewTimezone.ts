/** Table dates use the device clock. Calendar dates use the calendar preference. */
export function sessionViewTimezone(layout: string | undefined, calendarTimezone: string) {
  return layout === "calendar"
    ? calendarTimezone
    : Intl.DateTimeFormat().resolvedOptions().timeZone;
}
