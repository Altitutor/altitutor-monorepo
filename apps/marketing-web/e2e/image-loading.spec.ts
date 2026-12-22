import { expect, test, type Page, type Route } from "@playwright/test";

const imagePages = [
  { path: "/", filename: "background-alt-scaled", heading: /Want better results/ },
  { path: "/about/", filename: "about-us", heading: /Better tuition/ },
  { path: "/about/contact/", filename: "contact-us", heading: /Got a question/ },
];

async function interceptImage(
  page: Page,
  filename: string,
  finish: (route: Route) => Promise<void>,
) {
  let releaseImage!: () => void;
  const responseGate = new Promise<void>((resolve) => {
    releaseImage = resolve;
  });
  await page.route(
    (url) => (url.searchParams.get("url") ?? "").includes(`/${filename}.`),
    async (route) => {
      await responseGate;
      await finish(route);
    },
  );
  return {
    image: page.locator(`img[src*="${filename}"]`),
    releaseImage,
  };
}

async function holdReactScripts(page: Page) {
  let releaseScripts!: () => void;
  const scriptsGate = new Promise<void>((resolve) => {
    releaseScripts = resolve;
  });
  await page.route(
    (url) => url.pathname.includes("/_next/static/") && url.pathname.endsWith(".js"),
    async (route) => {
      await scriptsGate;
      await route.continue();
    },
  );
  return releaseScripts;
}

for (const { path, filename, heading } of imagePages) {
  test(`content is usable while the image waits on ${path}`, async ({ page }) => {
    const { image, releaseImage } = await interceptImage(page, filename, (route) =>
      route.continue(),
    );
    try {
      await page.goto(path, { waitUntil: "domcontentloaded" });
      await expect(
        page.getByRole("heading", { level: 1, name: heading }),
      ).toBeVisible();
      await expect(
        page.getByRole("banner").getByRole("link", { name: "Free trial" }),
      ).toBeVisible();
      await expect(image).toHaveCSS("opacity", "0");
      await expect(image).toHaveCSS("transition-property", /\bopacity\b/);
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

test("an informative photo leaves its fallback visible if it fails before hydration", async ({ page }) => {
  const releaseScripts = await holdReactScripts(page);
  const { image, releaseImage } = await interceptImage(page, "contact-us", (route) =>
    route.abort(),
  );
  try {
    await page.goto("/about/contact/", { waitUntil: "commit" });
    await expect(image).toHaveCSS("opacity", "0");
    releaseImage();
    await expect(image).toHaveCSS("opacity", "1");
    await expect(image).not.toHaveCSS("color", "rgba(0, 0, 0, 0)");
    await expect(image).toHaveAttribute("alt", /Altitutor reception desk/);
    await expect(
      page.getByRole("heading", { level: 1, name: /Got a question/ }),
    ).toBeVisible();
  } finally {
    releaseImage();
    releaseScripts();
  }
});

test("the Home photo appears without a transition with reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const image = page.locator('img[src*="background-alt-scaled"]');
  await expect
    .poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth))
    .toBeGreaterThan(0);
  await expect(image).toHaveCSS("transition-duration", "0s");
  await expect(image).toHaveCSS("opacity", "1");
});

test("a delayed hero reveals even before React hydrates", async ({ page }) => {
  const { path, filename } = imagePages[1];
  const releaseScripts = await holdReactScripts(page);
  const { image, releaseImage } = await interceptImage(page, filename, (route) =>
    route.continue(),
  );
  try {
    await page.goto(path, { waitUntil: "commit" });
    await expect(image).toHaveCSS("opacity", "0");
    releaseImage();
    await expect(image).toHaveCSS("opacity", "1");
    await expect
      .poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth))
      .toBeGreaterThan(0);
  } finally {
    releaseImage();
    releaseScripts();
  }
});
