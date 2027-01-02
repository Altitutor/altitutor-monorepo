import React, { type PropsWithChildren } from "react";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  fetchUcatInterfacePreferences,
  patchUcatInterfacePreferences,
} from "@/features/interface-preferences/api/interface-preferences-api";
import {
  ucatInterfacePreferencesQueryKey,
  useUcatInterfacePreferences,
} from "@/features/interface-preferences/hooks/use-ucat-interface-preferences";
import {
  DEFAULT_UCAT_INTERFACE_PREFERENCES as defaults,
  type UcatInterfacePreferences,
} from "@/features/interface-preferences/model/types";
import { FloatingAppActions } from "@/features/layout/components/floating-app-actions";
import { SettingsAppPage } from "@/features/settings/components/settings-app-page";
import { SessionQuestionStemActivity } from "@/features/sessions/components/session-question-stem-activity";
import { fetchStemForPracticeSession } from "@/features/practice/lib/fetch-stem-for-practice";

jest.mock("@altitutor/ui", () => ({
  Skeleton: () => null,
  AnimatedHamburgerIcon: () => null,
  Button: ({ disabled, onClick, children, "aria-label": label }: {
    disabled?: boolean; onClick?: () => void; children?: React.ReactNode; "aria-label"?: string;
  }) => <button disabled={disabled} onClick={onClick} aria-label={label}>{children}</button>,
  useToast: () => ({ toast: jest.fn() }),
  Switch: ({ disabled, checked, onCheckedChange, "aria-label": label }: {
    disabled?: boolean; checked: boolean; onCheckedChange: (checked: boolean) => void; "aria-label": string;
  }) => <button role="switch" disabled={disabled} aria-label={label} aria-checked={checked}
    onClick={() => onCheckedChange(!checked)} />,
  SearchableSelect: ({ disabled, items, onValueChange, placeholder }: {
    disabled?: boolean; items: unknown[]; onValueChange: (item: unknown) => void; placeholder: string;
  }) => <button disabled={disabled} onClick={() => onValueChange(items[1])}>{placeholder}</button>,
}));
jest.mock("next-themes", () => ({ useTheme: () => ({ setTheme: applyTheme, resolvedTheme: "light" }) }));
jest.mock("@/features/layout", () => ({ UcatPageHeader: () => null, AppShellBottomFloatingDock: () => null }));
jest.mock("@/features/layout/components/fullscreen-toggle-button", () => ({ FullscreenToggleButton: () => null }));
jest.mock("@/features/layout/components/header-notification-pills", () => ({ HeaderNotificationPills: () => null }));
jest.mock("@/features/layout/components/profile-dropdown", () => ({ ProfileDropdown: () => null }));
jest.mock("@/features/notifications", () => ({ NotificationTray: () => null }));
jest.mock("@/features/layout/components/app-page-skeleton", () => ({ AppPageSkeleton: () => null }));
jest.mock("@/features/onboarding", () => ({ UCAT_TOUR_REPLAY_OPTIONS: [], useOnboardingTour: () => ({}) }));
jest.mock("@/shared/hooks/use-leave-guard", () => ({ useLeaveGuard: jest.fn() }));
jest.mock("@/shared/hooks/use-media-query", () => ({ useMediaQuery: () => false }));
jest.mock("@sentry/nextjs", () => ({ captureException: jest.fn() }));
jest.mock("@/features/interface-preferences/api/interface-preferences-api", () => ({
  ...jest.requireActual("@/features/interface-preferences/api/interface-preferences-api"),
  fetchUcatInterfacePreferences: jest.fn(),
  patchUcatInterfacePreferences: jest.fn(),
}));
jest.mock("@/features/auth/hooks/use-auth", () => ({
  useAuth: () => ({ user: activeAccount ? { id: activeAccount } : null, isLoading: authLoading }),
}));
jest.mock("@/lib/supabase/client", () => ({
  getSupabaseBrowserClient: () => ({
    auth: { getSession: async () => ({ data: { session: { user: { id: activeAccount } } } }) },
  }),
}));
jest.mock("@/features/practice/lib/fetch-stem-for-practice");
jest.mock("@/features/question-engine/components/question-engine-page", () => ({
  QuestionEnginePage: function LagControl() {
    const { useUcatLag } = jest.requireActual<typeof import("@/features/question-engine/context/ucat-lag-context")>(
      "@/features/question-engine/context/ucat-lag-context",
    );
    const { enabled, setEnabled } = useUcatLag();
    return <button aria-pressed={enabled} onClick={() => setEnabled(!enabled)}>Lag mode</button>;
  },
}));

let activeAccount: string | null = "first-account";
let authLoading = false;
const applyTheme = jest.fn();
const firstAccountKey = ucatInterfacePreferencesQueryKey("first-account");
const load = jest.mocked(fetchUcatInterfacePreferences);
const save = jest.mocked(patchUcatInterfacePreferences);

function response() {
  let resolve!: (preferences: UcatInterfacePreferences) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<UcatInterfacePreferences>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function renderPreferences(initial?: UcatInterfacePreferences) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (initial) client.setQueryData(firstAccountKey, initial);
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, ...renderHook(() => ({
    toolbar: useUcatInterfacePreferences(),
    settings: useUcatInterfacePreferences(),
  }), { wrapper }) };
}

beforeEach(() => {
  jest.resetAllMocks();
  activeAccount = "first-account";
  authLoading = false;
});

it("keeps the initial read alive when an early write has no cached value", async () => {
  const initial = response();
  const write = response();
  load.mockReturnValue(initial.promise);
  save.mockReturnValue(write.promise);
  const { result } = renderPreferences();

  act(() => result.current.toolbar.updatePreferences({ lagModeEnabled: true }));
  await waitFor(() => expect(result.current.settings.preferences.lagModeEnabled).toBe(true));
  await act(async () => write.reject(new Error("write failed")));
  await waitFor(() => expect(result.current.settings.preferences.lagModeEnabled).toBe(false));
  await act(async () => initial.resolve({ ...defaults, examToolbarVisible: false }));
  await waitFor(() => expect(result.current.settings.preferences.examToolbarVisible).toBe(false));
});

it.each(["reject", "resolve"] as const)(
  "keeps independent optimistic and saved fields when an older write can %s last",
  async (outcome) => {
    const older = response();
    const newer = response();
    const latest = { ...defaults, examToolbarVisible: false };
    save.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
    const { result } = renderPreferences(defaults);

    act(() => result.current.toolbar.updatePreferences({ lagModeEnabled: true }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    act(() => result.current.settings.updatePreferences({ examToolbarVisible: false }));
    await waitFor(() => expect(result.current.toolbar.preferences).toMatchObject({
      lagModeEnabled: true,
      examToolbarVisible: false,
    }));

    const olderResult = { ...defaults, lagModeEnabled: true };
    if (save.mock.calls.length > 1) {
      await act(async () => newer.resolve(latest));
      await waitFor(() => expect(result.current.settings.isSaving).toBe(false));
    }
    await act(async () => {
      if (outcome === "reject") older.reject(new Error("write failed"));
      else older.resolve(olderResult);
    });
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(result.current.toolbar.preferences.examToolbarVisible).toBe(false);
    await act(async () => newer.resolve(outcome === "resolve"
      ? { ...olderResult, examToolbarVisible: false }
      : latest));
    await waitFor(() => expect(result.current.settings.isSaving).toBe(false));
    expect(result.current.settings.preferences).toEqual({
      ...latest,
      lagModeEnabled: outcome === "resolve",
    });
  },
);

it("restores and retries Lag mode from an embedded session question stem", async () => {
  jest.mocked(fetchStemForPracticeSession).mockResolvedValue({
    id: "stem", questionSetId: "set", sectionName: "Verbal Reasoning",
    sectionDisplayColumns: 1, stemText: "Seeded stem", questions: [],
  });
  const failed = response();
  save.mockReturnValueOnce(failed.promise).mockResolvedValueOnce({ ...defaults, lagModeEnabled: true });
  const client = new QueryClient();
  client.setQueryData(firstAccountKey, defaults);
  render(
    <QueryClientProvider client={client}>
      <SessionQuestionStemActivity resourceId="resource" stemId="stem" started active completed={false}
        onActivate={jest.fn()} onComplete={jest.fn()} />
    </QueryClientProvider>,
  );

  const lag = await screen.findByRole("button", { name: "Lag mode" });
  fireEvent.click(lag);
  await waitFor(() => expect(lag).toHaveAttribute("aria-pressed", "true"));
  await act(async () => failed.reject(new Error("write failed")));
  await waitFor(() => expect(lag).toHaveAttribute("aria-pressed", "false"));
  fireEvent.click(lag);
  await waitFor(() => expect(client.getQueryData(firstAccountKey))
    .toMatchObject({ lagModeEnabled: true }));
});

it("drops queued edits after the account changes and scopes an in-flight result to its owner", async () => {
  const inFlight = response();
  const secondAccount = "second-account";
  const secondKey = ucatInterfacePreferencesQueryKey(secondAccount);
  const secondPreferences = { ...defaults, nextQuestionPopupEnabled: false };
  save.mockReturnValueOnce(inFlight.promise);
  load.mockResolvedValue(secondPreferences);
  const { result, rerender, client } = renderPreferences(defaults);

  act(() => result.current.toolbar.updatePreferences({ lagModeEnabled: true }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  act(() => result.current.settings.updatePreferences({ examToolbarVisible: false }));
  await waitFor(() => expect(result.current.toolbar.preferences.examToolbarVisible).toBe(false));

  activeAccount = secondAccount;
  rerender();
  await waitFor(() => expect(result.current.settings.preferences).toEqual(secondPreferences));
  await act(async () => inFlight.resolve({ ...defaults, lagModeEnabled: true }));
  await waitFor(() => expect(client.isMutating()).toBe(0));
  expect(save).toHaveBeenCalledTimes(1);
  expect(client.getQueryData(firstAccountKey)).toEqual({ ...defaults, lagModeEnabled: true });
  expect(client.getQueryData(secondKey)).toEqual(secondPreferences);
});

it("disables Settings edits and leaves Theme untouched until Auth identifies an account", async () => {
  activeAccount = null;
  authLoading = true;
  load.mockResolvedValue(defaults);
  save.mockResolvedValue({ ...defaults, theme: "dark" });
  const originalFetch = global.fetch;
  global.fetch = jest.fn().mockResolvedValue({
    ok: true, json: async () => ({ timezone: "Australia/Adelaide" }),
  });
  const client = new QueryClient();
  const settings = () => (
    <QueryClientProvider client={client}><SettingsAppPage /></QueryClientProvider>
  );
  try {
    const view = render(settings());
    const theme = await screen.findByRole("button", { name: "Select theme" });
    const lag = screen.getByRole("switch", { name: "Enable lag mode" });
    expect(theme).toBeDisabled();
    expect(lag).toBeDisabled();
    fireEvent.click(theme);
    expect(save).not.toHaveBeenCalled();
    expect(applyTheme).not.toHaveBeenCalled();

    activeAccount = "first-account";
    authLoading = false;
    view.rerender(settings());
    await waitFor(() => expect(theme).toBeEnabled());
    fireEvent.click(theme);
    await waitFor(() => expect(save).toHaveBeenCalledWith("first-account", { theme: "dark" }));
    expect(applyTheme).not.toHaveBeenCalled();
  } finally {
    global.fetch = originalFetch;
  }
});

it("the actual floating Theme action waits for Auth and then uses the account save", async () => {
  activeAccount = null;
  authLoading = true;
  load.mockResolvedValue(defaults);
  save.mockResolvedValue({ ...defaults, theme: "dark" });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const shellActions = () => (
    <QueryClientProvider client={client}>
      <FloatingAppActions isMenuOpen={false} isMobile={false} onToggleNav={jest.fn()} />
    </QueryClientProvider>
  );
  const view = render(shellActions());
  const theme = screen.getByRole("button", { name: "Toggle theme" });
  expect(theme).toBeDisabled();
  fireEvent.click(theme);
  expect(applyTheme).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();

  activeAccount = "first-account";
  authLoading = false;
  view.rerender(shellActions());
  await waitFor(() => expect(theme).toBeEnabled());
  fireEvent.click(theme);
  await waitFor(() => expect(save).toHaveBeenCalledWith("first-account", { theme: "dark" }));
  expect(applyTheme).not.toHaveBeenCalled();
});

it("the floating Theme action retains device-local behavior after anonymous Auth resolves", async () => {
  activeAccount = null;
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <FloatingAppActions isMenuOpen={false} isMobile={false} onToggleNav={jest.fn()} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Toggle theme" }));
  expect(applyTheme).toHaveBeenCalledWith("dark");
  expect(save).not.toHaveBeenCalled();
});
