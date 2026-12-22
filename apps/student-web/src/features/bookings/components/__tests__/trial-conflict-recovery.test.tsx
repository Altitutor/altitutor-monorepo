import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NextResponse, type NextRequest } from "next/server";
import BookTrialPage from "@/app/booking/trial-session/page";
import { POST } from "@/app/api/bookings/trial/public/route";
import { getServerSupabaseAdmin } from "@/shared/lib/supabase/server";
import { captureApiError } from "@/lib/sentry/capture-api-error";
import { capturePublicBookingOutcome } from "@/features/bookings/lib/capture-public-booking-outcome";
import type { TrialContactFormValues } from "../TrialContactForm";

Object.assign(globalThis, { React });

const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockToast = jest.fn();
const mockRouter = { push: mockPush, replace: mockReplace };
const mockSearchParams = new URLSearchParams({
  step: "2",
  time: "2099-01-01T00:00:00.000Z/2099-01-01T00:45:00.000Z",
});
const replacementStartAt = "2099-01-01T02:00:00.000Z";
const replacementEndAt = "2099-01-01T02:45:00.000Z";

jest.mock("@/features/bookings/hooks/useBookingVenueTimezone", () => ({
  useBookingVenueTimezone: () => ({ data: "Australia/Adelaide" }),
}));

jest.mock("next/navigation", () => ({
  useRouter: () => mockRouter,
  useSearchParams: () => mockSearchParams,
}));

jest.mock("next/server", () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({
      status: init?.status ?? 200,
      ok: (init?.status ?? 200) < 400,
      json: async () => body,
    }),
  },
}));

jest.mock("@altitutor/ui", () => ({
  ...jest.requireActual("@altitutor/ui/components/button"),
  ...jest.requireActual("@altitutor/ui/components/card"),
  ...jest.requireActual("@altitutor/ui/components/badge"),
  ...jest.requireActual("@altitutor/ui/components/label"),
  ...jest.requireActual("@altitutor/ui/components/radio-group"),
  ...jest.requireActual("@altitutor/ui/lib/clickable-card-styles"),
  useToast: () => ({ toast: mockToast }),
}));

jest.mock("@/shared/lib/supabase/server", () => ({
  getServerSupabaseAdmin: jest.fn(),
}));
jest.mock("@/lib/sentry/capture-api-error", () => ({
  captureApiError: jest.fn(),
}));
jest.mock("@/features/bookings/lib/capture-public-booking-outcome", () => ({
  capturePublicBookingOutcome: jest.fn(),
}));
jest.mock("@/shared/lib/analytics/posthog", () => ({
  captureStudentEvent: jest.fn(),
  captureStudentEventWhenReady: jest.fn(),
  posthogIdentityHeaders: () => ({}),
}));
jest.mock("@/features/bookings/hooks/useBookingSettings", () => ({
  useSessionDurationMinutes: () => ({ data: 45 }),
  useMinAdvanceBookingDays: () => ({ data: 1 }),
}));
jest.mock("../TimeSlotPicker", () => ({
  TimeSlotPicker: ({ onSlotSelect }: {
    onSlotSelect: (startAt: string, endAt: string, staffIds: string[]) => void;
  }) => (
    <button onClick={() => onSlotSelect(replacementStartAt, replacementEndAt, [])}>
      Choose replacement time
    </button>
  ),
}));
jest.mock("../TrialContactForm", () => ({
  TrialContactForm: ({
    onSubmit,
  }: {
    onSubmit: (data: TrialContactFormValues) => void;
  }) => (
    <form onSubmit={(event) => {
      event.preventDefault();
      const email = new FormData(event.currentTarget).get("email");
      onSubmit({
          student_first_name: "Existing",
          student_email: String(email),
          curriculum: "SACE",
          year_level: "12",
          subject_ids: [],
          skip_parent_details: true,
        });
      }}>
      <input aria-label="Student email" name="email" defaultValue="existing@student.test" />
      <button type="submit">Submit contact details</button>
    </form>
  ),
}));

// Exercise the actual route response, booking submission handler, wizard, and
// recovery actions together. Only upstream data entry and external services are
// replaced; this test does not create a booking or send a notification.
describe("public trial booking conflict recovery", () => {
  const originalFetch = global.fetch;

  function renderBooking(client = new QueryClient()) {
    return render(
      <QueryClientProvider client={client}>
        <BookTrialPage />
      </QueryClientProvider>,
    );
  }

  beforeEach(() => {
    jest.clearAllMocks();
    sessionStorage.clear();
    jest.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it.each([
    { code: "P0001", message: "STUDENT_EXISTS" },
    {
      code: "23505",
      message: "duplicate key violates unique constraint students_email_key",
    },
  ])(
    "provides login/contact recovery for $code without confirming a booking",
    async (error) => {
      const rpc = jest.fn().mockResolvedValue({ data: null, error });
      jest
        .mocked(getServerSupabaseAdmin)
        .mockReturnValue({ rpc } as unknown as ReturnType<
          typeof getServerSupabaseAdmin
        >);
      const responses: number[] = [];
      global.fetch = jest.fn(
        async (_input: RequestInfo | URL, init?: RequestInit) => {
          const body: unknown = JSON.parse(String(init?.body));
          const response = await POST({
            json: async () => body,
            headers: new Headers({ "x-forwarded-for": "127.0.0.1" }),
          } as NextRequest);
          responses.push(response.status);
          return response;
        },
      );

      renderBooking();
      fireEvent.click(
        screen.getByRole("button", { name: "Submit contact details" }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Next" }));
      fireEvent.click(screen.getByRole("button", { name: "Confirm Booking" }));

      await screen.findByRole("heading", { name: "Already a Student?" });
      expect(responses).toEqual([409]);
      expect(rpc).toHaveBeenCalledTimes(1);
      expect(rpc).toHaveBeenCalledWith(
        "create_public_trial_booking",
        expect.objectContaining({
          p_student_email: "existing@student.test",
          p_session_type: "TRIAL_SESSION",
        }),
      );
      expect(screen.getByRole("link", { name: "Contact Us" })).toHaveAttribute(
        "href",
        "https://altitutor.com/contact-us",
      );

      fireEvent.click(screen.getByRole("button", { name: "Log In" }));
      await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/login"));
      expect(mockPush).toHaveBeenCalledTimes(1);
      expect(sessionStorage.getItem("trial_booking_data")).toBeNull();
      expect(mockToast).not.toHaveBeenCalled();
      expect(capturePublicBookingOutcome).not.toHaveBeenCalled();
      expect(captureApiError).not.toHaveBeenCalled();
    },
  );

  it("revisits confirmation with the edited email after an existing student conflict", async () => {
    const rpc = jest.fn()
      .mockResolvedValueOnce({ data: null, error: { code: "P0001", message: "STUDENT_EXISTS" } })
      .mockResolvedValueOnce({ data: { session_id: "session", student_id: "student" }, error: null })
      .mockResolvedValueOnce({ data: "booking-token", error: null });
    jest.mocked(getServerSupabaseAdmin).mockReturnValue(
      { rpc } as unknown as ReturnType<typeof getServerSupabaseAdmin>,
    );
    global.fetch = jest.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (!init?.body) return NextResponse.json({ form: null });
      const body: unknown = JSON.parse(String(init.body));
      return POST({
        json: async () => body,
        headers: new Headers({ "x-forwarded-for": "127.0.0.3" }),
      } as NextRequest);
    });

    renderBooking();
    fireEvent.click(screen.getByRole("button", { name: "Submit contact details" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm Booking" }));
    await screen.findByRole("heading", { name: "Already a Student?" });

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Student email" }), {
      target: { value: "new@student.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Submit contact details" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));

    expect(screen.queryByRole("heading", { name: "Already a Student?" })).not.toBeInTheDocument();
    expect(screen.getByText("new@student.test")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Confirm Booking" }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/b/booking-token"));
    expect(rpc).toHaveBeenNthCalledWith(2, "create_public_trial_booking", expect.objectContaining({
      p_student_email: "new@student.test",
    }));
  });

  it("refreshes trial availability and retries with the same details after a slot is lost", async () => {
    const rpc = jest.fn()
      .mockResolvedValueOnce({ data: null, error: { code: "P0001", message: "No staff available for this slot" } })
      .mockResolvedValueOnce({ data: { session_id: "session", student_id: "student" }, error: null })
      .mockResolvedValueOnce({ data: "booking-token", error: null });
    jest.mocked(getServerSupabaseAdmin).mockReturnValue(
      { rpc } as unknown as ReturnType<typeof getServerSupabaseAdmin>,
    );
    global.fetch = jest.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (!init?.body) return NextResponse.json({ form: null });
      const body: unknown = JSON.parse(String(init.body));
      return POST({
        json: async () => body,
        headers: new Headers({ "x-forwarded-for": "127.0.0.2" }),
      } as NextRequest);
    });
    const client = new QueryClient();
    const trialKey = ["available-slots", "TRIAL_SESSION", "Australia/Adelaide"];
    const draftingKey = ["available-slots", "DRAFTING", "Australia/Adelaide"];
    client.setQueryData(trialKey, ["stale trial time"]);
    client.setQueryData(draftingKey, ["drafting time"]);
    renderBooking(client);
    fireEvent.click(screen.getByRole("button", { name: "Submit contact details" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm Booking" }));

    await screen.findByRole("alert");
    expect(screen.getByRole("alert")).toHaveTextContent("That time is no longer available");
    expect(client.getQueryData(trialKey)).toBeUndefined();
    expect(client.getQueryData(draftingKey)).toEqual(["drafting time"]);
    expect(mockPush).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Choose replacement time" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("existing@student.test")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Confirm Booking" }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/b/booking-token"));
    const [first, second] = rpc.mock.calls;
    expect(second).toEqual([first[0], {
      ...first[1],
      p_start_at: replacementStartAt,
      p_end_at: replacementEndAt,
    }]);
  });

  it("returns a safe public message for a phone already linked to a parent", async () => {
    const rpc = jest.fn().mockResolvedValue({
      data: null,
      error: {
        code: "P0001",
        message:
          "Phone number +61420000001 is already associated with a parent (ID: 12345678-abcd-4321-abcd-123456789abc)",
      },
    });
    jest
      .mocked(getServerSupabaseAdmin)
      .mockReturnValue({ rpc } as unknown as ReturnType<
        typeof getServerSupabaseAdmin
      >);

    const response = await POST({
      json: async () => ({
        student_first_name: "New Student",
        student_email: "new@student.test",
        student_phone: "+61420000001",
        curriculum: "SACE",
        start_at: "2099-01-01T00:00:00.000Z",
        end_at: "2099-01-01T00:45:00.000Z",
        skip_parent_details: true,
      }),
      headers: new Headers({ "x-forwarded-for": "127.0.0.1" }),
    } as NextRequest);

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      error: "PHONE_CONFLICT",
      message: "This phone number is already associated with another account",
    });
    expect(captureApiError).not.toHaveBeenCalled();
  });
});
