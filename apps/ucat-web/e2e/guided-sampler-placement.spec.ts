import { expect, test, type Locator, type Page } from "@playwright/test";
import { signInSeededStudent } from "./helpers/auth";

test.use({ viewport: { width: 390, height: 700 }, hasTouch: true });

async function dragTouchToken(
  page: Page,
  token: Locator,
  target: Locator,
  label: "Yes" | "No",
) {
  const from = await token.boundingBox();
  const to = await target.boundingBox();
  if (!from || !to) throw new Error("Expected a visible token and conclusion");

  const pointer = { pointerId: 1, pointerType: "touch", button: 0 };
  const targetCenter = {
    clientX: to.x + to.width / 2,
    clientY: to.y + to.height / 2,
  };
  await token.dispatchEvent("pointerdown", {
    ...pointer,
    buttons: 1,
    clientX: from.x + from.width / 2,
    clientY: from.y + from.height / 2,
  });
  await token.dispatchEvent("pointermove", {
    ...pointer,
    ...targetCenter,
    buttons: 1,
  });
  await expect(page.getByTestId("placement-drag-preview")).toHaveText(label);
  await token.dispatchEvent("pointerup", {
    ...pointer,
    ...targetCenter,
    buttons: 0,
  });
  await expect(target).toHaveText(label);
}

test("narrow Decision Making keeps Yes and No visible while conclusions scroll @compat", async ({
  page,
}) => {
  await signInSeededStudent(page);
  await page.goto("/signup/complete/sampler?familiarity=experienced&replay=1");
  await page.getByRole("button", { name: "Start 2 VR questions" }).click();
  await page.getByText("True", { exact: true }).click();
  await page.getByRole("button", { name: "Submit", exact: true }).click();
  await page
    .getByText(
      "Newly planted banks may erode before vegetation becomes established",
      {
        exact: true,
      },
    )
    .click();
  await page.getByRole("button", { name: "Submit", exact: true }).click();
  await page.getByRole("button", { name: "Start 2 DM questions" }).click();

  const yes = page.getByRole("button", { name: "Yes", exact: true });
  const no = page.getByRole("button", { name: "No", exact: true });
  const conclusions = page.getByRole("button", { name: "Drop Yes or No here" });
  const first = conclusions.first();
  await first.scrollIntoViewIfNeeded();
  await expect(yes).toBeInViewport({ ratio: 1 });
  await expect(no).toBeInViewport({ ratio: 1 });
  await dragTouchToken(page, yes, first, "Yes");

  const last = conclusions.last();
  await last.scrollIntoViewIfNeeded();
  await expect(yes).toBeInViewport({ ratio: 1 });
  await expect(no).toBeInViewport({ ratio: 1 });
  await dragTouchToken(page, no, last, "No");
});
