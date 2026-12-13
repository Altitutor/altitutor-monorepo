import { expect, test } from "@playwright/test";

test("blog direct access, canonical and draft exclusion", async ({
  page,
  request,
}) => {
  await page.goto("/blog/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Our blog.");
  await expect(
    page.locator("header").getByRole("link", { name: "Blog", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.locator("footer").getByRole("link", { name: "Blog", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    "https://altitutor.com/blog/",
  );
  await expect(
    page.locator("main").getByRole("link", { name: "Authoring example" }),
  ).toHaveCount(0);
  expect((await request.get("/blog/authoring-example/")).status()).toBe(404);
  expect((await request.get("/blog/unknown/")).status()).toBe(404);
  const sitemap = await (await request.get("/sitemap.xml")).text();
  expect(sitemap).toContain("https://altitutor.com/blog/");
  expect(sitemap).not.toContain("/blog/authoring-example/");
  const image = await request.get("/blog/opengraph-image/");
  expect(image.status()).toBe(200);
  expect(image.headers()["content-type"]).toContain("image/png");
});

test("blog supports direct mobile access without navigation links or horizontal overflow", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/blog/");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "Open navigation" }).click();
  const menu = page.locator("#mobile-navigation");
  await expect(
    menu.getByRole("link", { name: "Blog", exact: true }),
  ).toHaveCount(0);
  await menu.getByRole("link", { name: "About us", exact: true }).click();
  await expect(page).toHaveURL(/\/about\/$/);
  await expect(
    page.getByRole("button", { name: "Open navigation" }),
  ).toBeVisible();
});

test("blog attribution survives navigation to UCAT", async ({ page }) => {
  await page.goto("/blog/?utm_source=newsletter&utm_campaign=blog-review");
  const firstTouch = async () => {
    const cookies = await page.context().cookies();
    const cookie = cookies.find(
      (item) => item.name === "ucat_acquisition_first_touch",
    );
    return cookie ? JSON.parse(decodeURIComponent(cookie.value)) : null;
  };
  await expect.poll(firstTouch).toMatchObject({
    landingPath: "/blog/",
    utmSource: "newsletter",
    utmCampaign: "blog-review",
  });
  const original = await firstTouch();
  await page.goto("/ucat/?utm_source=later");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  expect(await firstTouch()).toEqual(original);
});

test("published SACE guide is discoverable and links students to help @compat", async ({
  page,
  request,
}) => {
  const path = "/blog/sace-results-and-atar/";
  const title = "How to check your SACE results and ATAR";

  await page.goto("/blog/");
  const card = page.getByRole("link", { name: title, exact: true });
  await expect(
    card.getByText("SATAC’s official aggregate", { exact: false }),
  ).toBeVisible();
  await card.click({ position: { x: 8, y: 8 } });
  await expect(page).toHaveURL(new RegExp(path + "$"));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    "https://altitutor.com" + path,
  );

  // Use a fresh page for the direct load so prefetches from the listing
  // navigation cannot be interrupted by the hydration check.
  const articlePage = await page.context().newPage();
  const errors: Error[] = [];
  articlePage.on("pageerror", (error) => errors.push(error));
  await articlePage.goto(path);

  const guide = articlePage.locator("article");
  const walkthrough = guide.locator("figure");
  await expect(walkthrough.getByRole("listitem")).toHaveCount(3);
  await expect(
    walkthrough.getByRole("link", { name: "Log in", exact: true }),
  ).toHaveAttribute(
    "href",
    "https://apps.sace.sa.edu.au/students-online/login.do",
  );
  await expect(walkthrough).toContainText("SATAC Tertiary Entrance Statement");
  await expect(guide).toContainText("76.30 out of 90");
  await expect(guide).toContainText("90.00");
  await expect(guide).toContainText("93.95");
  await expect(
    guide.getByRole("link", {
      name: /university aggregate to ATAR conversion table/,
    }),
  ).toHaveAttribute(
    "href",
    "https://www.satac.edu.au/assets/files/Statistics/ATAR/SACENTCET_UniversityAggregatetoATAR_2026-1.pdf",
  );
  await expect(
    guide.getByRole("heading", { name: "Frequently asked questions" }),
  ).toBeVisible();
  await expect(
    guide.getByRole("link", { name: "Contact us", exact: true }),
  ).toHaveAttribute("href", "/about/contact/");
  expect(
    await articlePage.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);

  await guide.getByRole("link", { name: "Contact us", exact: true }).click();
  await expect(articlePage).toHaveURL(/\/about\/contact\/$/);
  expect(errors).toEqual([]);

  const sitemap = await (await request.get("/sitemap.xml")).text();
  expect(sitemap).toContain("https://altitutor.com" + path);
});
