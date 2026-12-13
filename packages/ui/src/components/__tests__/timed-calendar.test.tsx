/** @jest-environment jsdom */
import React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { TimedCalendar } from "../timed-calendar";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it("stacks back-to-back trials beside a long shift in the same column", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const date = new Date(2026, 10, 5);
  const at = (hour: number) => new Date(2026, 10, 5, hour).toISOString();
  try {
    await act(async () =>
      root.render(
        <TimedCalendar
          dates={[date]}
          events={[
            { id: "shift", startAt: at(16), endAt: at(19), value: "Shift" },
            { id: "trial-1", startAt: at(16), endAt: at(17), value: "Trial 1" },
            { id: "trial-2", startAt: at(17), endAt: at(18), value: "Trial 2" },
          ]}
          renderEvent={(value) => <button>{value}</button>}
        />,
      ),
    );
    const event = (id: string) => {
      const element = container.querySelector<HTMLElement>(
        `[data-calendar-event="${id}"]`,
      );
      if (!element) throw new Error(`Missing calendar event ${id}`);
      return element;
    };
    expect(event("trial-1").style.left).toBe(event("trial-2").style.left);
    expect(event("trial-1").style.width).toBe("47.5%");
    expect(event("shift").style.left).not.toBe(event("trial-1").style.left);
    expect(event("trial-1").style.top).not.toBe(event("trial-2").style.top);
  } finally {
    await act(async () => root.unmount());
  }
});

it("places an event on its account date and shows the different venue date", async () => {
  const { CalendarEventTimes } = await import("../calendar-event-times");
  const container = document.createElement("div");
  const root = createRoot(container);
  const start = "2026-12-07T16:30:00.000Z";
  const end = "2026-12-07T17:30:00.000Z";
  const timezones = { timezone: "America/Los_Angeles", venueTimezone: "Australia/Adelaide" };
  try {
    await act(async () => {
      root.render(
        <TimedCalendar
          timezone={timezones.timezone}
          dates={[new Date(2026, 11, 7), new Date(2026, 11, 8)]}
          events={[{ id: "session", startAt: start, endAt: end, value: "session" }]}
          renderEvent={() => <CalendarEventTimes start={start} end={end} timezones={timezones} />}
        />,
      );
    });
    const event = container.querySelector<HTMLElement>('[data-calendar-event="session"]');
    expect(event?.closest("[data-calendar-date]")?.getAttribute("data-calendar-date")).toBe("2026-12-07");
    expect(event?.style.top).toBe("112.5px");
    expect(event?.textContent).toMatch(/8:30.*9:30/);
    expect(event?.textContent).toMatch(/Venue.*Tue.*8 Dec.*3.*4/);
    expect(container.querySelectorAll('[data-calendar-event="session"]')).toHaveLength(1);
  } finally {
    await act(async () => root.unmount());
  }
});
