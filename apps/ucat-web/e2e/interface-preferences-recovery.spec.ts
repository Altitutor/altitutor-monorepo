import { expect, test } from "@playwright/test";
import { signInSeededStudent } from "./helpers/auth";

const preferencesPath = "/api/ucat/interface-preferences";

test("Settings retains an unrelated pending edit after a failed save", async ({ page }) => {
  await signInSeededStudent(page, "/settings/app");
  const original = await (await page.request.get(preferencesPath)).json();
  const lag = page.getByRole("switch", { name: "Enable lag mode" });
  const suggestions = page.getByRole("switch", { name: "Show study suggestions" });
  const initialLag = String(original.preferences.lagModeEnabled);
  const initialSuggestions = String(original.preferences.studySuggestionsVisible);
  await expect(lag).toHaveAttribute("aria-checked", initialLag);
  await expect(suggestions).toHaveAttribute("aria-checked", initialSuggestions);

  let rejectLag = true;
  let releaseLag!: () => void;
  const lagResponse = new Promise<void>((resolve) => { releaseLag = resolve; });
  await page.route(`**${preferencesPath}`, async (route) => {
    const request = route.request();
    const patch = request.method() === "PATCH" ? request.postDataJSON().preferences : null;
    if (rejectLag && patch && "lagModeEnabled" in patch) {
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
    await expect(page.getByText("Setting not saved", { exact: true })).toBeVisible();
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
    await page.request.patch(preferencesPath, { data: original });
  }
});
