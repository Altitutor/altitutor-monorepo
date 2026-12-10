import { expect, test } from "@playwright/test";
import { signInSeededStudent } from "./helpers/auth";

test("the notification trigger matches the UCAT toolbar and restores focus", async ({
  page,
}) => {
  await signInSeededStudent(page);

  const notificationButton = page.getByRole("button", {
    name: /^Notifications\b/,
  });
  const themeButton = page.getByRole("button", { name: "Toggle theme" });

  await expect(notificationButton).toHaveCSS("width", "36px");
  await expect(notificationButton).toHaveCSS("height", "36px");
  await expect(notificationButton).toHaveCSS(
    "border-radius",
    await themeButton.evaluate((button) => getComputedStyle(button).borderRadius),
  );

  // Approach the bell from the next control to exercise real keyboard focus.
  const nextButton = page.getByRole("button", { name: "Full screen" })
    .or(themeButton).first();
  await nextButton.focus();
  await page.keyboard.press("Shift+Tab");
  await expect(notificationButton).toBeFocused();
  await page.keyboard.press("Enter");

  const tray = page.getByRole("dialog", { name: "Notifications" });
  await expect(tray).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tray).toBeHidden();
  await expect(notificationButton).toBeFocused();
});
