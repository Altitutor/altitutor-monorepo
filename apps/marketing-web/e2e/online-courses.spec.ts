import { expect, test, type Locator } from "@playwright/test";

async function expectContained(screen: Locator) {
  const canvasSelector = ":scope > div > div";
  await expect(screen.locator(canvasSelector)).toBeVisible();

  await expect.poll(
    () => screen.evaluate((frame, selector) => {
      const canvas = frame.querySelector(selector);
      if (!canvas) return Number.POSITIVE_INFINITY;

      const outer = frame.getBoundingClientRect();
      const inner = canvas.getBoundingClientRect();
      return Math.max(
        outer.left - inner.left,
        outer.top - inner.top,
        inner.right - outer.right,
        inner.bottom - outer.bottom,
      );
    }, canvasSelector),
    { message: "The demo canvas fits within its frame" },
  ).toBeLessThanOrEqual(1);
}

test("the Online Courses and Resources demos fit a phone viewport", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto("/online-courses/");
  await expectContained(page.locator('[data-walkthrough-screen="student"]'));
  await expectContained(page.locator('[data-walkthrough-screen="ucat"]'));

  await page.getByRole("button", { name: "Pause Student Online walkthrough" }).click();
  await expect(page.getByRole("button", { name: "Play Student Online walkthrough" })).toBeVisible();
  await page.getByRole("link", { name: "Explore SACE & IB resources" }).click();
  await expect(page).toHaveURL(/\/online-courses\/sace-ib-resources\/$/);
  await expectContained(page.locator('[data-walkthrough-screen="student"]'));
  await expect(page.getByRole("link", { name: "Open sample: Study notes" })).toBeVisible();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.getByRole("button", { name: "Pause Student Online walkthrough" })).toBeHidden();
});

test("UCAT stops running when reduced motion is enabled", async ({ page }) => {
  await page.goto("/online-courses/");
  const screen = page.locator('[data-walkthrough-screen="ucat"]');
  await screen.scrollIntoViewIfNeeded();
  const timer = screen.getByText(/Time Remaining/);
  const initial = "Time Remaining 18:42";
  await expect(timer).not.toHaveText(initial);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.getByRole("button", { name: "Stop UCAT simulator walkthrough" })).toBeHidden();
  await expect(timer).toHaveText(initial);
  await expect.poll(async () => {
    await page.waitForTimeout(1100);
    return timer.innerText();
  }).toBe(initial);
});
