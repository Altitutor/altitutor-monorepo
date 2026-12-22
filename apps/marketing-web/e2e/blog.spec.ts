import { expect, test } from "@playwright/test";

test("blog direct access, canonical and draft exclusion", async ({
  page,
  request,
}) => {
  await page.goto("/blog/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Our blog.");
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

test("desktop navigation and footer link to the blog", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto("/about/");
  const primary = page.getByRole("navigation", { name: "Primary navigation" });
  const blog = primary.getByRole("link", { name: "Blog", exact: true });
  await expect(blog).toBeVisible();
  await blog.click();
  await expect(page).toHaveURL(/\/blog\/$/);
  await page.setViewportSize({ width: 801, height: 900 });
  await page.goto("/about/");
  await expect(blog).toBeHidden();
  await page
    .locator("footer")
    .getByRole("link", { name: "Blog", exact: true })
    .click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Our blog.");
});

test("the mobile menu links to the blog without horizontal overflow", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/about/");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "Open navigation" }).click();
  const menu = page.locator("#mobile-navigation");
  await menu.getByRole("link", { name: "Blog", exact: true }).click();
  await expect(page).toHaveURL(/\/blog\/$/);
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
    "/resources/sace-aggregate-to-atar/2026-sace-aggregate-to-atar.pdf",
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

test("SACE conversion pages link to the original PDFs hosted on Altitutor @compat", async ({
  page,
  request,
}, testInfo) => {
  await page.goto("/blog/");
  const heading = page.getByRole("heading", {
    name: "Conversion tables",
    exact: true,
  });
  await expect(heading).toBeVisible();
  await page
    .getByRole("link", { name: "2023 SACE aggregate to ATAR conversion table" })
    .click();
  await expect(page.locator("article time[datetime='2023-12-18']")).toHaveText(
    "18 December 2023",
  );
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    "https://altitutor.com/blog/2023-sace-aggregate-to-atar-table/",
  );
  const pdf = await page
    .getByRole("link", { name: /Open the 2023 conversion table/ })
    .getAttribute("href");
  expect(pdf).toBe(
    "/resources/sace-aggregate-to-atar/2023-sace-aggregate-to-atar.pdf",
  );
  const download = await request.get(pdf!);
  expect(download.ok()).toBe(true);
  expect(download.headers()["content-type"]).toContain("application/pdf");
  expect((await download.body()).subarray(0, 5).toString()).toBe("%PDF-");
  await expect(
    page.getByRole("link", {
      name: "how to check your SACE results and ATAR",
      exact: true,
    }),
  ).toHaveAttribute("href", "/blog/sace-results-and-atar/");
  const previousTable = page.getByRole("link", { name: "2012", exact: true });
  await previousTable.evaluate((link) =>
    link.scrollIntoView({ behavior: "instant", block: "center" }),
  );
  if (testInfo.project.use.hasTouch) await previousTable.tap();
  else await previousTable.click();
  await expect(page).toHaveURL(/\/blog\/2012-sace-aggregate-to-atar-table\/$/);
  await expect(page.locator("article")).toContainText("75.00 out of 80");
  expect(
    (await request.get("/blog/2024-sace-aggregate-to-atar-table/")).status(),
  ).toBe(404);
});
