import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SignupCompleteDetailsStep } from "@/features/signup-onboarding/components/steps/details-step";
import { subscribeToUcatNewsletter } from "@/features/auth/api/newsletter";
import { navigateAfterAuth } from "@/features/auth/lib/navigate-after-auth";

const signOutMock = jest.fn();

jest.mock("@/lib/supabase/client", () => ({
  getSupabaseBrowserClient: () => ({ auth: { signOut: signOutMock } }),
}));

jest.mock("@/features/auth/lib/navigate-after-auth", () => ({
  navigateAfterAuth: jest.fn(),
}));

jest.mock("@altitutor/ui", () => ({
  PhoneInput: ({
    id,
    value,
    onChange,
    disabled,
  }: {
    id?: string;
    value: string;
    onChange: (value: string) => void;
    disabled?: boolean;
  }) => (
    <input
      id={id}
      aria-label="Phone"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      disabled={disabled}
    />
  ),
  isPhoneCountryCodeOnly: () => false,
  validateOptionalPhoneE164: () => ({ phone: null, error: null }),
}));

jest.mock("@/features/auth/api/newsletter", () => ({
  subscribeToUcatNewsletter: jest.fn().mockResolvedValue(undefined),
}));

const fetchMock = jest.fn();

function renderStep({
  onComplete = jest.fn(),
  setError = jest.fn(),
  returnTo,
}: {
  onComplete?: jest.Mock;
  setError?: jest.Mock;
  returnTo?: string;
} = {}) {
  render(
    <SignupCompleteDetailsStep
      confirmedEmail="provider@example.com"
      initialFirstName="Taylor"
      initialLastName="Student"
      initialPhone=""
      returnTo={returnTo}
      onComplete={onComplete}
      error={null}
      setError={setError}
    />,
  );
  return { onComplete, setError };
}

describe("SignupCompleteDetailsStep", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ success: true }),
    });
    global.fetch = fetchMock;
    signOutMock.mockResolvedValue({ error: null });
  });

  it("offers local sign-out after a phone conflict and keeps the form available on failure", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      json: async () => ({
        code: "PHONE_NOT_SAVED",
        error: "We couldn’t save this phone number. Try another number or leave it blank.",
      }),
    });
    signOutMock.mockResolvedValueOnce({ error: new Error("Unavailable") });
    renderStep({ returnTo: "/dashboard?tab=practice" });

    fireEvent.change(screen.getByRole("textbox", { name: "Phone" }), {
      target: { value: "0491570156" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    const signIn = await screen.findByRole("button", { name: "Sign in" });
    fireEvent.click(signIn);

    expect(
      await screen.findByText("Couldn’t open sign-in. Please try again."),
    ).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Phone" })).toHaveValue("0491570156");
    expect(screen.getByRole("button", { name: "Next" })).toBeEnabled();
    expect(navigateAfterAuth).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Edit phone number" }));
    expect(screen.getByRole("textbox", { name: "Phone" })).toHaveFocus();

    fireEvent.click(signIn);
    await waitFor(() =>
      expect(navigateAfterAuth).toHaveBeenCalledWith(
        "/login?redirect=%2Fdashboard%3Ftab%3Dpractice",
      ),
    );
    expect(signOutMock).toHaveBeenCalledWith({ scope: "local" });
  });

  it("renders the primary action as a filled animated pill", () => {
    renderStep();

    expect(screen.getByRole("button", { name: "Next" })).toHaveClass(
      "ucat-btn-accent-fill-rise",
      "rounded-full",
      "bg-primary",
      "py-3.5",
      "text-primary-foreground",
    );
  });

  it("keeps the verified provider email without another verification request", async () => {
    const { onComplete } = renderStep();

    fireEvent.click(screen.getByRole("button", { name: "Next" }));

    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/ucat/signup/complete",
      expect.objectContaining({ method: "POST" }),
    );
    expect(subscribeToUcatNewsletter).toHaveBeenCalledWith(
      "ucat_social_signup",
    );
    expect(onComplete).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "provider@example.com",
        pendingEmail: "",
      }),
    );
  });

  it("keeps the authenticated email read-only and never starts an email change", async () => {
    const { onComplete } = renderStep();
    const email = screen.getByLabelText("Email address");

    expect(email).toHaveValue("provider@example.com");
    expect(email).toHaveAttribute("readonly");

    fireEvent.click(screen.getByRole("button", { name: "Next" }));

    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    expect(onComplete).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "provider@example.com",
        pendingEmail: "",
      }),
    );
  });
});
