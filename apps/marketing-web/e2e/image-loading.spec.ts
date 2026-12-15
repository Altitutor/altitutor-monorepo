import { expect, test } from "@playwright/test";

const imagePages = [
  {
    path: "/",
    source: "/images/landing/background-alt-scaled.jpg",
    heading: /Want better results/,
  },
  {
    path: "/about/contact/",
    source: "/images/marketing/contact-us.webp",
    heading: /Got a question/,
  },
];

for (const { path, source, heading } of imagePages) {
  test(`content is usable while the image waits on ${path}`, async ({ page }) => {
    let releaseImage!: () => void;
    const responseGate = new Promise<void>((resolve) => {
      releaseImage = resolve;
    });
    await page.route(
      (url) => url.searchParams.get("url") === source,
      async (route) => {
        await responseGate;
        await route.continue();
      },
    );
    const image = page.locator(`img[src*="${encodeURIComponent(source)}"]`);
    try {
      await page.goto(path, { waitUntil: "domcontentloaded" });
      await expect(
        page.getByRole("heading", { level: 1, name: heading }),
      ).toBeVisible();
      await expect(image).toHaveCSS("opacity", "0");
      await expect(image).toHaveCSS("transition-property", "opacity");
    } finally {
      releaseImage();
    }
    await expect
      .poll(() =>
        image.evaluate((element: HTMLImageElement) => element.naturalWidth),
      )
      .toBeGreaterThan(0);
    await expect(image).toHaveCSS("opacity", "1");
  });
}

test("a failed hero image leaves the page usable with reduced motion", async ({ page }) => {
  const { source, heading } = imagePages[0];
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route(
    (url) => url.searchParams.get("url") === source,
    (route) => route.abort(),
  );
  await page.goto("/");
  const image = page.locator(`img[src*="${encodeURIComponent(source)}"]`);
  await expect(image).toHaveCSS("transition-duration", "0s");
  await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
  await page.getByRole("link", { name: "Meet Altitutor UCAT online" }).click();
  await expect(page).toHaveURL(/\/ucat\/$/);
});
