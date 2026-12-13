import { expect, test } from "@playwright/test";
import { signInSeededStudent } from "./helpers/auth";

for (const view of [
  "vstudent_ucat_sections",
  "vstudent_ucat_question_stem_categories",
]) {
  test(`Practice can retry when ${view} is denied @critical`, async ({ page }) => {
    let denyRead = true;
    await page.route(`**/rest/v1/${view}?*`, async (route) => {
      if (!denyRead) {
        await route.continue();
        return;
      }

      await route.fulfill({
        status: 401,
        headers: { "access-control-allow-origin": "*" },
        json: { code: "42501", message: `permission denied for view ${view}` },
      });
    });

    await signInSeededStudent(page, "/practice");

    const error = page.getByRole("alert").filter({
      hasText: "We couldn’t load the practice filters.",
    });
    const next = page.getByRole("button", { name: "Next", exact: true });
    await expect(error).toBeVisible({ timeout: 15_000 });
    await expect(next).toHaveCount(0);

    denyRead = false;
    await page.getByRole("button", { name: "Try again" }).click();

    await expect(next).toBeEnabled();
    await expect(error).toHaveCount(0);
  });
}
