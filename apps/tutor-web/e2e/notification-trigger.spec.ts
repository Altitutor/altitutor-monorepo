import { expect, test } from "@playwright/test";

test("the notification bell matches the TutorWeb header and restores keyboard focus", async ({
  page,
}) => {
  await page.goto("/login?next=/classes");
  await page.getByLabel("Email").fill("john.doe@altitutor.test");
  await page.getByPlaceholder("Enter your password").fill("test-password");
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).toHaveURL((url) => url.pathname === "/classes", {
    timeout: 20_000,
  });

  const bell = page.getByRole("button", { name: /^Notifications\b/ });
  const theme = page.getByRole("button", { name: "Toggle theme" });
  await expect(bell).toHaveCSS("width", "36px");
  await expect(bell).toHaveCSS("height", "36px");
  await expect(bell).toHaveCSS(
    "border-radius",
    await theme.evaluate((button) => getComputedStyle(button).borderRadius),
  );

  await theme.focus();
  await page.keyboard.press("Shift+Tab");
  await expect(bell).toBeFocused();
  await page.keyboard.press("Enter");
  const tray = page.getByRole("dialog", { name: "Notifications" });
  await expect(tray).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(tray).toBeHidden();
  await expect(bell).toBeFocused();
});
