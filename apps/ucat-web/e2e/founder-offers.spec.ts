import { expect, test, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { signInSeededStudent } from "./helpers/auth";

const studentId = "10000000-0000-0000-0000-000000000001";

async function prepareCheckout(page: Page) {
  const response = await page.request.get("/api/ucat/subscription-config");
  const config = await response.json();
  await page.route("**/api/ucat/subscription-config", (route) =>
    route.fulfill({
      json: {
        ...config,
        unlimitedProductConfigured: true,
        planPrices: config.planPrices.map((price: Record<string, unknown>) => ({
          ...price,
          configured: true,
          checkoutEnabled: true,
        })),
      },
    }),
  );
  await page.route("**/api/ucat/subscription/billing", (route) =>
    route.fulfill({
      json: { subscriptions: [], subscription: null, invoices: [] },
    }),
  );
  await page.route("**/api/ucat/checkout", (route) => {
    const selection = route.request().postDataJSON() as {
      founderCode?: string;
    };
    return route.fulfill({
      json: {
        clientSecret: "cs_test_e2e_secret_demo",
        checkoutSessionId: "cs_e2e",
        referralGiftApplied: false,
        founderPercentOff: null,
        trialEligible: false,
        trialDays: 0,
        offerTrialDays: selection.founderCode ? 14 : 0,
      },
    });
  });
}

test("checkout applies a free-time code with Check code and updates due today @critical", async ({
  page,
}) => {
  await prepareCheckout(page);
  await page.route("**/api/ucat/invitations?code=*", (route) =>
    route.fulfill({
      json: {
        code: "WELCOME",
        kind: "access_pass",
        name: "Founder gift",
        description: "2 free weeks",
        terms: "Card required. Renews automatically.",
      },
    }),
  );
  await page.route("**/api/ucat/invitations", (route) =>
    route.fulfill({ json: { cancelled: true } }),
  );
  await signInSeededStudent(page);
  await page.goto("/checkout?tier=unlimited&interval=month&context=subscribe");
  await page
    .getByRole("button", { name: "Have an invitation or referral code?" })
    .click();
  await page
    .getByRole("textbox", { name: "Invitation or referral code" })
    .fill("WELCOME");
  await page.getByRole("button", { name: "Check code", exact: true }).click();
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("offer") === "WELCOME",
  );
  await expect(
    page.getByText("14 free days applied", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Due today", { exact: true }).locator(".."),
  ).toContainText("$0");
  await expect(
    page.getByText("Due today", { exact: true }).locator("..").locator("s"),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Start free access", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByText(/No card required/)).toHaveCount(0);
  await expect(page.getByText("First bill", { exact: true })).toBeVisible();
});

test("billing interval switches preserve the founder gift and default to monthly", async ({
  page,
}) => {
  await prepareCheckout(page);
  let cancellations = 0;
  await page.route("**/api/ucat/invitations", (route) => {
    cancellations++;
    return route.fulfill({ json: { cancelled: true } });
  });
  await signInSeededStudent(page);
  await page.goto(
    "/checkout?tier=unlimited&context=signup_onboarding&offer=WELCOME&redirect=%2Fsubscribe",
  );
  const weekly = page.getByRole("tab", { name: "Weekly", exact: true });
  const monthly = page.getByRole("tab", { name: "Monthly", exact: true });
  await expect(monthly).toHaveAttribute("aria-selected", "true");
  await expect(weekly).toBeEnabled();
  await weekly.click();
  await expect(page).toHaveURL(
    (url) =>
      url.searchParams.get("interval") === "week" &&
      url.searchParams.get("offer") === "WELCOME" &&
      url.searchParams.get("context") === "signup_onboarding" &&
      url.searchParams.get("redirect") === "/subscribe",
  );
  await expect(weekly).toHaveAttribute("aria-selected", "true");
  await expect(
    page.getByText("14 free days applied", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Due today", { exact: true }).locator(".."),
  ).toContainText("$0");
  await monthly.click();
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("interval") === "month",
  );
  await expect(monthly).toHaveAttribute("aria-selected", "true");
  expect(cancellations).toBe(2);
});

test("outdated checkout setup does not offer a misleading cancellation loop", async ({
  page,
}) => {
  await prepareCheckout(page);
  await page.route("**/api/ucat/checkout", (route) =>
    route.fulfill({
      status: 503,
      json: {
        code: "CHECKOUT_SETUP_REQUIRED",
        error:
          "Invitation checkout is temporarily unavailable. Please try again later.",
      },
    }),
  );
  await signInSeededStudent(page);
  await page.goto("/checkout?tier=unlimited&interval=month&offer=WELCOME");
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "Invitation checkout is temporarily unavailable" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Cancel open checkout and restart" }),
  ).toHaveCount(0);
});

const checkoutConflict =
  "Cancel your open checkout before changing your selection.";
const checkoutPath =
  "/checkout?tier=unlimited&interval=month&context=subscribe";

test("an Apple checkout conflict points to iOS recovery without cancelling on web @critical", async ({
  page,
}) => {
  await prepareCheckout(page);
  await page.route("https://*.stripe.com/**", (route) => route.abort());
  let cancellations = 0;
  await page.route("**/api/ucat/invitations", (route) => {
    cancellations++;
    return route.fulfill({ json: { cancelled: true } });
  });
  let appleHoldPending = true;
  await page.route("**/api/ucat/checkout", (route) =>
    appleHoldPending
      ? route.fulfill({
          status: 409,
          json: { code: "APPLE_CHECKOUT_PENDING", error: checkoutConflict },
        })
      : route.fallback(),
  );

  await signInSeededStudent(page);
  await page.goto("/subscribe");
  await page.goto(checkoutPath);

  const guidance = page
    .getByRole("alert")
    .filter({ hasText: "Unfinished Apple checkout" });
  await expect(
    page.getByRole("heading", { name: "Checkout recovery" }),
  ).toBeVisible();
  await expect(
    page.getByText("Your payment details are collected and processed by Stripe."),
  ).toHaveCount(0);
  await expect(guidance).toContainText("Altitutor UCAT iOS app");
  await expect(guidance).toContainText("Settings → Plan");
  await expect(guidance).toContainText(
    "If you completed payment, choose Restore purchases first.",
  );
  await expect(guidance).toContainText(
    "A pending purchase or approval can still complete through Apple.",
  );
  await expect(guidance).toContainText(
    "Clear cancelled checkout only if you cancelled with Apple and have no pending approval.",
  );
  await expect(
    page.getByRole("button", { name: "Cancel open checkout and restart" }),
  ).toHaveCount(0);
  const weekly = page.getByRole("tab", { name: "Weekly", exact: true });
  await expect(weekly).toBeDisabled();

  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page).toHaveURL((url) => url.pathname === "/subscribe");
  expect(cancellations).toBe(0);

  await page.goto(checkoutPath);
  await expect(guidance).toBeVisible();
  appleHoldPending = false;
  await page.getByRole("button", { name: "Retry checkout" }).click();
  await expect(
    page.getByRole("tab", { name: "Weekly", exact: true }),
  ).toBeEnabled();
  await expect(guidance).toHaveCount(0);
  expect(cancellations).toBe(0);
});

for (const fixture of [
  { provider: "Stripe", error: checkoutConflict },
  { provider: "unknown", error: "Could not prepare checkout." },
]) {
  test(`${fixture.provider} conflict keeps the existing retry and cancellation path @critical`, async ({
    page,
  }) => {
    await prepareCheckout(page);
    await page.route("https://*.stripe.com/**", (route) => route.abort());
    let cancellationBody: unknown;
    await page.route("**/api/ucat/invitations", (route) => {
      cancellationBody = route.request().postDataJSON();
      return route.fulfill({ json: { cancelled: true } });
    });
    await page.route("**/api/ucat/checkout", (route) =>
      cancellationBody
        ? route.fallback()
        : route.fulfill({ status: 409, json: { error: fixture.error } }),
    );

    await signInSeededStudent(page);
    await page.goto(checkoutPath);
    await expect(
      page.getByRole("alert").filter({ hasText: fixture.error }),
    ).toBeVisible();
    await expect(page.getByText("Unfinished Apple checkout")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Retry checkout" }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Cancel open checkout and restart" })
      .click();
    await expect(
      page.getByRole("tab", { name: "Weekly", exact: true }),
    ).toBeEnabled();
    expect(cancellationBody).toEqual({
      action: "cancel_checkout",
      checkoutSessionId: null,
    });
  });
}

test("checking a plans-page code opens the gift before checkout", async ({
  page,
}) => {
  await prepareCheckout(page);
  await page.route("**/api/ucat/invitations?code=*", (route) =>
    route.fulfill({
      json: {
        code: "WELCOME",
        kind: "access_pass",
        name: "Founder gift",
        description: "2 free weeks",
        terms: "Renews automatically.",
      },
    }),
  );
  await signInSeededStudent(page);
  await page.goto("/subscribe");
  await page
    .getByRole("button", { name: "Have an invitation or referral code?" })
    .click();
  await page
    .getByRole("textbox", { name: "Invitation or referral code" })
    .fill("WELCOME");
  await page.getByRole("button", { name: "Check code", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Your gift is ready" }),
  ).toBeVisible();
  await expect(page).toHaveURL((url) => url.pathname === "/subscribe");
  await page.getByRole("button", { name: "Accept gift", exact: true }).click();
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === "/checkout" &&
      url.searchParams.get("offer") === "WELCOME",
  );
});

for (const acceptGift of [false, true]) {
  test(`onboarding and sampler precede ${acceptGift ? "accepting" : "declining"} a founder gift`, async ({
    page,
  }) => {
    const url = process.env.UCAT_E2E_SUPABASE_URL;
    const key = process.env.UCAT_E2E_SERVICE_ROLE_KEY;
    if (
      !url ||
      !key ||
      !["localhost", "127.0.0.1"].includes(new URL(url).hostname)
    )
      throw new Error("This test requires local Supabase.");
    const admin = createClient(url, key, { auth: { persistSession: false } });
    const { data: original, error } = await admin
      .from("students")
      .select(
        "ucat_signup_step, ucat_signup_completed_at, ucat_onboarding_completed_at, ucat_online_tier_override, ucat_unlimited_trial_consumed_at",
      )
      .eq("id", studentId)
      .single();
    if (error) throw error;
    const { data: attribution } = await admin
      .from("student_product_acquisition_attributions")
      .select("*")
      .eq("student_id", studentId)
      .eq("product", "UCAT_WEB")
      .maybeSingle();
    const code = `F-SAMPLER-${Date.now()}`;
    const { data: offer, error: offerError } = await admin
      .from("ucat_founder_offers")
      .insert({
        code,
        name: "Founder welcome gift",
        campaign: "local-browser-test",
        kind: "access_pass",
        duration_unit: "week",
        duration_count: 2,
      })
      .select("id")
      .single();
    if (offerError) throw offerError;
    try {
      await prepareCheckout(page);
      await signInSeededStudent(page);
      const { error: resetError } = await admin
        .from("students")
        .update({
          ucat_online_tier_override: "default",
          ucat_unlimited_trial_consumed_at: null,
          ucat_signup_step: 3,
          ucat_signup_completed_at: null,
          ucat_onboarding_completed_at: null,
        })
        .eq("id", studentId);
      if (resetError) throw resetError;
      await page.goto(`/signup?offer=${code}`);
      await page
        .getByRole("group", { name: "How you heard about Altitutor UCAT" })
        .getByText("Reddit", { exact: true })
        .click();
      await page.getByRole("button", { name: "Next", exact: true }).click();
      await page
        .getByRole("button", { name: /I’m already practicing/ })
        .click();
      await page
        .getByRole("button", { name: "Start sample questions" })
        .click();
      await expect(page).toHaveURL(
        (url) =>
          url.pathname === "/signup/complete/sampler" &&
          url.searchParams.get("redirect") === `/subscribe?offer=${code}`,
      );
      await page.getByRole("button", { name: "Start 2 VR questions" }).click();
      await page.getByRole("button", { name: "Skip sample questions" }).click();
      await expect(
        page.getByRole("heading", { name: "Your gift is ready" }),
      ).toBeVisible();
      await page.evaluate(() => sessionStorage.clear());
      await page.goto("/signup/complete");
      await expect(
        page.getByRole("heading", { name: "Your gift is ready" }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", {
          name: "Accept gift",
          exact: true,
        }),
      ).toBeVisible();
      await page
        .getByRole("button", {
          name: acceptGift ? "Accept gift" : "Continue with Free",
          exact: true,
        })
        .click();
      if (acceptGift) {
        await expect(page).toHaveURL(
          (url) =>
            url.pathname === "/checkout" &&
            url.searchParams.get("tier") === "unlimited" &&
            url.searchParams.get("interval") === "month" &&
            url.searchParams.get("offer") === code,
        );
        await expect(
          page.getByText("14 free days applied", { exact: true }),
        ).toBeVisible();
      } else {
        await expect(page).toHaveURL((url) => url.pathname === "/dashboard", {
          timeout: 20000,
        });
      }
      const { count } = await admin
        .from("ucat_founder_redemptions")
        .select("id", { count: "exact", head: true })
        .eq("offer_id", offer.id);
      expect(count).toBe(0); // Entering checkout alone never redeems a gift.
    } finally {
      await admin
        .from("ucat_founder_redemptions")
        .delete()
        .eq("offer_id", offer.id);
      await admin.from("ucat_founder_offers").delete().eq("id", offer.id);
      await admin.from("students").update(original).eq("id", studentId);
      if (attribution)
        await admin
          .from("student_product_acquisition_attributions")
          .upsert(attribution);
      else
        await admin
          .from("student_product_acquisition_attributions")
          .delete()
          .eq("student_id", studentId)
          .eq("product", "UCAT_WEB");
    }
  });
}
