---
status: accepted
---

# Anchor recurring schedules in a named timezone

A dated Session, interview or booking stores an absolute start and end instant. The editor uses the chosen timezone to interpret the entered date and clock time. Views derive the portal and venue times from those same instants. An elapsed duration is measured between instants.

A recurring schedule stores a named timezone with its weekday and wall-clock rule because its occurrences may use different UTC offsets over the year. New schedules default to the configured Venue timezone, initially Australia/Adelaide. Changing the Venue timezone changes the default for new schedules and how the venue time is displayed. Stored occurrences and existing recurrence rules keep their original timing. A schedule revision is the intentional way to change an existing recurrence.

The Calendar timezone is a presentation preference for a signed-in portal. Matching web and mobile apps share it, and an unset preference follows the Venue timezone. This is the presentation-only timezone covered by ADR 0021. UCAT usage and Flashcard study days use their separate domain settings.

Booking availability and exact slot revalidation use the same venue calendar. Dated previews show both times when the timezones differ and show both dates when an occurrence crosses midnight between zones.

Trial, Subsidy and Drafting bookings require a staffed Admin Shift covering the full appointment and the configured buffer at both shift edges. The edge buffer defaults to 15 minutes and the gap between bookings has its own setting. Drafting keeps its staff capability, Subject assignment and blockout requirements. Guests select slots in venue time and see their device time on review when it differs. Booking confirmations identify the venue timezone.

The Business Hours call-forwarding rule uses the full interval of an active, staffed Admin Shift. On Call routing applies outside those intervals. The voice handler switches to shift coverage before the deploy retires the Opening Hours settings and reporting view. Historical Opening Hours values move to a private rollback archive.
