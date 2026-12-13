/** @jest-environment jsdom */
import React, { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { ScheduleClockFields, useScheduleClock } from "../schedule-clock-fields";
import { waitFor } from "@testing-library/dom";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it("waits for the timezone preference and preserves the occurrence while switching clocks", async () => {
  const initial = "2026-12-08T16:30:00.000Z";
  const rootElement = document.createElement("div");
  const root = createRoot(rootElement);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const originalFetch = globalThis.fetch;
  let resolveFetch: (response: Response) => void = () => {};
  const pendingResponse = new Promise<Response>((resolve) => { resolveFetch = resolve; });
  globalThis.fetch = jest.fn(() => pendingResponse);
  function TestEditor() {
    const clock = useScheduleClock(initial);
    return (
      <>
        <ScheduleClockFields clock={clock} />
        <output>{clock.instant ?? "No resolved time"}</output>
      </>
    );
  }
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><TestEditor /></QueryClientProvider>));
    expect(rootElement.textContent).toContain("Loading scheduling timezone");
    expect(rootElement.querySelector("output")?.textContent).toBe("No resolved time");
    await act(async () => {
      resolveFetch({
        ok: true,
        json: async () => ({ calendarTimezone: "America/Los_Angeles", venueTimezone: "Australia/Adelaide" }),
      } as Response);
    });
    await waitFor(() => expect(rootElement.textContent).toContain("Venue (Australia/Adelaide)"));
    const buttons = Array.from(rootElement.querySelectorAll("button"));
    const venue = buttons.find((button) => button.textContent?.includes("Venue (Australia/Adelaide)"));
    expect(venue).toBeDefined();
    expect(rootElement.textContent).toMatch(/8:30/);
    await act(async () => venue?.click());
    expect(rootElement.textContent).toMatch(/3:00/);
    expect(rootElement.querySelector("output")?.textContent).toBe(initial);
  } finally {
    await act(async () => root.unmount());
    client.clear();
    globalThis.fetch = originalFetch;
  }
});
