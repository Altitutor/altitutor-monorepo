import { expect, test } from "@playwright/test";
import { registrationConfirmationFixtures } from "./fixtures/registration-confirmation";

test("registration confirmation keeps long contact details inside their cards", async ({ page }) => {
  const { student, parents } = registrationConfirmationFixtures.worst;
  await page.setViewportSize({ width: 320, height: 900 });
  await page.route("**/api/register/validate?**", (route) =>
    route.fulfill({
      json: {
        valid: true,
        student: { ...student, id: "10000000-0000-4000-8000-000000000615" },
        parents,
        subjects: [],
      },
    }),
  );

  await page.goto("/register/confirmation-layout-fixture?step=5");
  await expect(page.getByRole("heading", { name: "Confirm Your Details" })).toBeVisible();

  // Exclude the development overlay when this test runs against Next dev.
  await page.addStyleTag({ content: ".tsqd-open-btn-container, nextjs-portal { display: none !important }" });
  const checks = [
    { region: "Student Details", email: student.email },
    { region: "Parents (3)", email: parents[0].email },
  ];
  for (const { region, email } of checks) {
    const card = page.getByRole("region", { name: region, exact: true });
    const value = card.getByText(email, { exact: true });
    await expect(value).toBeVisible();
    const fitsCard = await value.evaluate((element) => {
      const card = element.closest("section");
      if (!card) return false;
      const range = new Range();
      range.selectNodeContents(element);
      const bounds = card.getBoundingClientRect();
      return [...range.getClientRects()].every((rect) =>
        rect.left >= bounds.left && rect.right <= bounds.right,
      );
    });
    expect(fitsCard).toBe(true);
  }
  expect(await page.evaluate(() =>
    document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  )).toBe(true);
});
