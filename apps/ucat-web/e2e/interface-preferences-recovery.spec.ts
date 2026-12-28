import { expect, test } from "@playwright/test";
import { signInSeededStudent } from "./helpers/auth";

const preferencesPath = "/api/ucat/interface-preferences";
const accountHeader = "x-ucat-preferences-account";

test("Settings retains an unrelated pending edit after a failed save", async ({ page }) => {
  await signInSeededStudent(page, "/settings/app");
  const original = await (await page.request.get(preferencesPath)).json();
  const lag = page.getByRole("switch", { name: "Enable lag mode" });
  const suggestions = page.getByRole("switch", { name: "Show study suggestions" });
  const initialLag = String(original.preferences.lagModeEnabled);
  const initialSuggestions = String(original.preferences.studySuggestionsVisible);
  await expect(lag).toHaveAttribute("aria-checked", initialLag);
  await expect(suggestions).toHaveAttribute("aria-checked", initialSuggestions);

  let account = "";
  let rejectLag = true;
  let releaseLag!: () => void;
  const lagResponse = new Promise<void>((resolve) => { releaseLag = resolve; });
  await page.route(`**${preferencesPath}`, async (route) => {
    const request = route.request();
    const patch = request.method() === "PATCH" ? request.postDataJSON().preferences : null;
    if (rejectLag && patch && "lagModeEnabled" in patch) {
      account = request.headers()[accountHeader] ?? "";
      rejectLag = false;
      await lagResponse;
      await route.fulfill({ status: 500, json: { error: "Synthetic failure" } });
      return;
    }
    await route.continue();
  });

  try {
    await lag.click();
    await suggestions.click();
    await expect(lag).not.toHaveAttribute("aria-checked", initialLag);
    await expect(suggestions).not.toHaveAttribute("aria-checked", initialSuggestions);
    releaseLag();
    await expect(page.getByText("Couldn’t confirm the setting", { exact: true })).toBeVisible();
    await expect(lag).toHaveAttribute("aria-checked", initialLag);
    await expect(suggestions).not.toHaveAttribute("aria-checked", initialSuggestions);
    await expect.poll(async () => {
      const { preferences } = await (await page.request.get(preferencesPath)).json();
      return String(preferences.studySuggestionsVisible);
    }).not.toBe(initialSuggestions);

    await page.reload();
    await expect(lag).toHaveAttribute("aria-checked", initialLag);
    await expect(suggestions).not.toHaveAttribute("aria-checked", initialSuggestions);
  } finally {
    releaseLag();
    await page.request.patch(preferencesPath, { data: original, headers: { [accountHeader]: account } });
  }
});

test("Settings confirms a preference when the successful PATCH response is lost", async ({ page }) => {
  await signInSeededStudent(page, "/settings/app");
  const original = await (await page.request.get(preferencesPath)).json();
  const lag = page.getByRole("switch", { name: "Enable lag mode" });
  const previous = String(original.preferences.lagModeEnabled);
  await expect(lag).toHaveAttribute("aria-checked", previous);

  let committed = false;
  let readback = false;
  let account = "";
  await page.route(`**${preferencesPath}`, async (route) => {
    const request = route.request();
    if (request.method() === "GET" && committed) readback = true;
    if (request.method() !== "PATCH" || committed) return route.continue();

    account = request.headers()[accountHeader] ?? "";
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    committed = true;
    await route.abort("connectionreset");
  });

  try {
    await lag.click();
    await expect.poll(() => committed).toBe(true);
    await expect.poll(() => readback, { timeout: 4_000 }).toBe(true);
    await expect(lag).not.toHaveAttribute("aria-checked", previous);
    await expect(page.getByText(/Setting not saved|Couldn.t confirm/)).toHaveCount(0);
    await page.reload();
    await expect(lag).not.toHaveAttribute("aria-checked", previous);
  } finally {
    await page.request.patch(preferencesPath, {
      data: original,
      headers: { [accountHeader]: account },
    });
  }
});

test("a Settings write cannot cross the authenticated cookie boundary", async ({ page, browser, baseURL }) => {
  const next = await browser.newContext({ baseURL });
  const nextPage = await next.newPage();
  const redirect = "/settings/app";
  const firstRead = page.waitForRequest((request) =>
    request.url().endsWith(preferencesPath) && request.method() === "GET");
  const nextRead = nextPage.waitForRequest((request) =>
    request.url().endsWith(preferencesPath) && request.method() === "GET");
  await Promise.all([
    signInSeededStudent(page, redirect),
    signInSeededStudent(nextPage, redirect, "bob.taylor@student.test"),
  ]);
  const nextAccount = (await nextRead).headers()[accountHeader] ?? "";
  const firstAccount = (await firstRead).headers()[accountHeader] ?? "prior-account";
  const original = await (await nextPage.request.get(preferencesPath)).json();
  const lag = page.getByRole("switch", { name: "Enable lag mode" });
  const previous = String((await (await page.request.get(preferencesPath)).json()).preferences.lagModeEnabled);
  await expect(lag).toHaveAttribute("aria-checked", previous);

  let boundaryStatus: number | undefined;
  await page.route(`**${preferencesPath}`, async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    // Deliver the dispatched edit using the other successful sign-in's cookies.
    const attempted = route.request().postDataJSON();
    expect(attempted.preferences.lagModeEnabled).not.toBe(original.preferences.lagModeEnabled);
    const response = await nextPage.request.patch(preferencesPath, {
      headers: { [accountHeader]: route.request().headers()[accountHeader] ?? firstAccount },
      data: attempted,
    });
    boundaryStatus = response.status();
    await route.fulfill({ response });
  });

  try {
    await lag.click();
    await expect.poll(() => boundaryStatus).toBe(409);
    const current = await (await nextPage.request.get(preferencesPath)).json();
    expect(current).toEqual(original);
  } finally {
    await nextPage.request.patch(preferencesPath, { headers: { [accountHeader]: nextAccount }, data: original });
    await next.close();
  }
});

test("an authenticated old tab can still save without an account header", async ({ page }) => {
  await signInSeededStudent(page, "/settings/app");
  const original = await (await page.request.get(preferencesPath)).json();
  const desired = !original.preferences.studySuggestionsVisible;
  try {
    const saved = await page.request.patch(preferencesPath, {
      data: { preferences: { studySuggestionsVisible: desired } },
    });
    expect(saved.status()).toBe(200);
    const readback = await page.request.get(preferencesPath);
    expect(await readback.json()).toEqual({
      preferences: { ...original.preferences, studySuggestionsVisible: desired },
    });
  } finally {
    await page.request.patch(preferencesPath, { data: original });
  }
});
