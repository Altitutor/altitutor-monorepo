"use client";

import { InvitationCodeEntry } from "@/features/founder-offers/components/invitation-code-entry";
import { rememberInvitation } from "@/features/founder-offers/lib/pending-invitation";
import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  CalendarCheck,
  Check,
  Info,
  LockKeyhole,
  Loader2,
  Mail,
  Sparkles,
} from "lucide-react";
import { addDays, addMonths, addWeeks, subDays } from "date-fns";
import { loadStripe } from "@stripe/stripe-js";
import { CheckoutProvider } from "@stripe/react-stripe-js/checkout";
import { useTheme } from "next-themes";
import {
  SegmentedControl,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@altitutor/ui";
import { Button } from "@/components/ui/button";
import {
  AppleCheckoutPendingError,
  createUcatCheckoutSession,
  CheckoutSetupRequiredError,
} from "@/features/subscription/api/create-checkout";
import { usePublicSubscriptionConfig } from "@/features/subscription/hooks/use-public-subscription-config";
import { useUcatSubscriptionBilling } from "@/features/subscription/hooks/use-ucat-subscription-billing";
import { trackSubscriptionJourneyEvent } from "@/features/subscription/api/track-subscription-journey";
import { formatMoneyFromMinorUnits } from "@/features/subscription/lib/format-subscription-copy";
import { computeMarketingPlanPricing } from "@/features/subscription/lib/marketing-plan-pricing";
import {
  defaultPublicSubscriptionConfig,
  getPublicPlanPrice,
  getPublicPracticeDayDiscount,
  isPlanCheckoutAvailable,
} from "@/features/subscription/types/public-subscription-config";
import { CheckoutPaymentForm } from "@/features/subscription/components/checkout/checkout-payment-form";
import { getCheckoutSubmitPresentation } from "@/features/subscription/components/checkout/checkout-submit-presentation";
import {
  isUcatBillingInterval,
  isUcatPaidPlanTier,
  type UcatBillingInterval,
} from "@altitutor/shared";
import { captureUcatEvent } from "@/lib/analytics/posthog";
import { resolveExistingSubscriberDestination } from "@/features/subscription/lib/resolve-checkout-entry";
import {
  pathWithReturnIntent,
  safePostAuthReturnPath,
} from "@/features/auth/lib/return-intent";

const stripeKey = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? "";
const stripePromise = stripeKey ? loadStripe(stripeKey) : Promise.resolve(null);

const UNLIMITED_FEATURES = [
  "Unlimited practice across every UCAT section",
  "Full-length mock exams and percentile tracking",
  "Earn a discount on your next bill for every day you practice",
] as const;

type JourneyContext =
  | "signup_onboarding"
  | "subscribe"
  | "practice_session"
  | "referral_gift";

function isJourneyContext(value: string | null): value is JourneyContext {
  return (
    value === "signup_onboarding" ||
    value === "subscribe" ||
    value === "practice_session" ||
    value === "referral_gift"
  );
}

function intervalNoun(interval: UcatBillingInterval) {
  return interval === "week" ? "week" : interval === "month" ? "month" : "year";
}

function addBillingInterval(date: Date, interval: UcatBillingInterval) {
  return interval === "week"
    ? addWeeks(date, 1)
    : interval === "month"
      ? addMonths(date, 1)
      : addMonths(date, 12);
}

function formatTimelineDate(date: Date) {
  return date.toLocaleDateString("en-AU", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function PracticeDiscountInfo({
  label,
  children,
}: {
  label: string;
  children: string;
}) {
  return (
    <TooltipProvider delayDuration={200}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className="inline-flex shrink-0 rounded-full p-0.5 text-muted-foreground transition hover:text-foreground"
            aria-label={label}
          >
            <Info className="h-3.5 w-3.5" aria-hidden />
          </button>
        </TooltipTrigger>
        <TooltipContent side="top" className="max-w-xs text-sm">
          {children}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

function CheckoutFieldsSkeleton() {
  return (
    <div
      className="animate-pulse space-y-5"
      aria-label="Loading payment fields"
    >
      <div className="h-4 w-20 rounded bg-muted" />
      <div className="space-y-2">
        <div className="h-3 w-24 rounded bg-muted" />
        <div className="h-12 rounded-xl bg-muted" />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="h-12 rounded-xl bg-muted" />
        <div className="h-12 rounded-xl bg-muted" />
      </div>
      <div className="h-12 rounded-xl bg-muted" />
      <div className="h-10 w-4/5 rounded bg-muted/70" />
    </div>
  );
}

export function CheckoutPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { resolvedTheme } = useTheme();
  const tierParam = searchParams.get("tier");
  const intervalParam = searchParams.get("interval") ?? "month";
  const contextParam = searchParams.get("context");
  const founderCode = searchParams.get("offer") ?? undefined;
  const [founderPercentOff, setFounderPercentOff] = useState<number | null>(
    null,
  );
  const referralGiftId = searchParams.get("gift") ?? undefined;
  const returnTo = safePostAuthReturnPath(searchParams.get("redirect"));
  const tier = isUcatPaidPlanTier(tierParam) ? tierParam : null;
  const interval = isUcatBillingInterval(intervalParam) ? intervalParam : null;
  const context = isJourneyContext(contextParam) ? contextParam : "subscribe";
  const {
    data: config = defaultPublicSubscriptionConfig,
    isPending: configLoading,
  } = usePublicSubscriptionConfig();
  const { data: billingData, isPending: billingLoading } =
    useUcatSubscriptionBilling();
  const [checkoutSessionId, setCheckoutSessionId] = useState<string | null>(
    null,
  );
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [paymentReady, setPaymentReady] = useState(false);
  const [checkoutSubmitting, setCheckoutSubmitting] = useState(false);
  const [changingInterval, setChangingInterval] = useState(false);
  const [checkoutRecovery, setCheckoutRecovery] = useState<
    "setup-required" | "apple-pending" | null
  >(null);
  const checkoutSetupRequired = checkoutRecovery === "setup-required";
  const appleCheckoutPending = checkoutRecovery === "apple-pending";
  const [referralGiftApplied, setReferralGiftApplied] = useState(false);
  const [offerTrialDays, setOfferTrialDays] = useState(0);
  const [standardTrialDays, setStandardTrialDays] = useState<number | null>(
    null,
  );
  const sessionStartedRef = useRef(false);
  const checkoutStartedAtRef = useRef(new Date());

  useEffect(() => {
    if (!tier || !interval) {
      router.replace("/subscribe");
      return;
    }
    if (billingLoading) return;

    const existingSubscriberDestination = resolveExistingSubscriberDestination(
      billingData?.subscriptions ?? [],
      tier,
    );
    if (existingSubscriberDestination) {
      router.replace(existingSubscriberDestination);
      return;
    }

    if (sessionStartedRef.current) return;
    sessionStartedRef.current = true;
    void createUcatCheckoutSession({
      tier,
      interval,
      returnContext: context,
      referralGiftId,
      founderCode,
      returnTo: returnTo !== "/dashboard" ? returnTo : undefined,
    })
      .then((session) => {
        captureUcatEvent("checkout_started", {
          plan_tier: tier,
          billing_interval: interval,
          journey_context: context,
          referral_gift_present: Boolean(referralGiftId),
        });
        setCheckoutSessionId(session.checkoutSessionId);
        setClientSecret(session.clientSecret);
        setReferralGiftApplied(session.referralGiftApplied);
        setOfferTrialDays(session.offerTrialDays);
        setFounderPercentOff(session.founderPercentOff);
        setStandardTrialDays(session.trialEligible ? session.trialDays : 0);
      })
      .catch((error: unknown) => {
        if (error instanceof CheckoutSetupRequiredError) {
          setCheckoutRecovery("setup-required");
        } else if (error instanceof AppleCheckoutPendingError) {
          setCheckoutRecovery("apple-pending");
        }
        setCheckoutError(
          error instanceof Error
            ? error.message
            : "Checkout could not be loaded",
        );
      });
  }, [
    billingData?.subscriptions,
    billingLoading,
    context,
    interval,
    referralGiftId,
    founderCode,
    returnTo,
    router,
    tier,
  ]);

  if (!tier || !interval) {
    return null;
  }

  const price = getPublicPlanPrice(config, tier, interval);
  const discount = getPublicPracticeDayDiscount(config, interval);
  const checkoutAvailable = isPlanCheckoutAvailable(config, tier, interval);
  const pricing =
    price && discount
      ? computeMarketingPlanPricing(
          price.basePriceCents -
            Math.round((price.basePriceCents * (founderPercentOff ?? 0)) / 100),
          interval,
          discount.discountPerDayCents,
          discount.maxDiscountsPerPeriod,
        )
      : null;
  const features = UNLIMITED_FEATURES;
  const hasStandardTrial = (standardTrialDays ?? 0) > 0;
  const hasFreePeriod =
    offerTrialDays > 0 || referralGiftApplied || hasStandardTrial;
  const freePeriodEndsAt =
    offerTrialDays > 0
      ? addDays(checkoutStartedAtRef.current, offerTrialDays)
      : referralGiftApplied
        ? addBillingInterval(checkoutStartedAtRef.current, interval)
        : hasStandardTrial
          ? addDays(checkoutStartedAtRef.current, standardTrialDays ?? 0)
          : null;
  const firstChargeAt =
    freePeriodEndsAt ??
    addBillingInterval(checkoutStartedAtRef.current, interval);
  const standardTrialReminderAt = hasStandardTrial
    ? (standardTrialDays ?? 0) <= 3
      ? checkoutStartedAtRef.current
      : subDays(firstChargeAt, 3)
    : null;
  const paymentLoading = configLoading || !clientSecret || !paymentReady;
  const checkoutSubmitPresentation = getCheckoutSubmitPresentation({
    checkoutSubmitting,
    checkoutError,
    paymentLoading,
    offerTrialDays,
    referralGiftApplied,
    hasStandardTrial,
    standardTrialDays,
    interval,
  });

  const cancelCurrentCheckout = async () => {
    const response = await fetch("/api/ucat/invitations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "cancel_checkout", checkoutSessionId }),
    });
    if (!response.ok) {
      const body = await response.json();
      throw new Error(body.error ?? "Could not change this checkout.");
    }
    setClientSecret(null);
  };
  const replaceOffer = (code: string | null) => {
    rememberInvitation(code);
    const params = new URLSearchParams(searchParams.toString());
    if (code) params.set("offer", code);
    else params.delete("offer");
    params.delete("gift");
    window.location.assign(new URL(`/checkout?${params.toString()}`, window.location.origin));
  };
  const changeInterval = async (nextInterval: "week" | "month") => {
    if (nextInterval === interval || changingInterval || checkoutSubmitting)
      return;
    setChangingInterval(true);
    setClientSecret(null);
    try {
      await cancelCurrentCheckout();
      const params = new URLSearchParams(searchParams.toString());
      params.set("interval", nextInterval);
      window.location.assign(new URL(`/checkout?${params.toString()}`, window.location.origin));
    } catch (error) {
      setCheckoutError(
        error instanceof Error
          ? error.message
          : "Could not change billing interval.",
      );
      setChangingInterval(false);
    }
  };

  return (
    <div className="relative min-h-dvh bg-background text-foreground">
      <main className="relative z-10 mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:py-12">
        <button
          type="button"
          onClick={async () => {
            if (!appleCheckoutPending) {
              try {
                await cancelCurrentCheckout();
              } catch (error) {
                setCheckoutError(
                  error instanceof Error
                    ? error.message
                    : "Could not close checkout.",
                );
                return;
              }
              trackSubscriptionJourneyEvent({
                eventType: "change_plan_clicked",
                journeyContext: context,
                planTier: tier,
                billingInterval: interval,
                checkoutSessionId: checkoutSessionId ?? undefined,
              });
            }
            if (context === "signup_onboarding") {
              // Bust the App Router client cache for /signup/complete (plan step
              // is client-only until remount) and land on plan via existing handler.
              router.push(
                pathWithReturnIntent(
                  "/signup/complete",
                  returnTo,
                  appleCheckoutPending ? undefined : { checkout: "canceled" },
                ),
              );
            } else if (window.history.length > 1) {
              router.back();
            } else {
              router.push("/subscribe");
            }
          }}
          className="inline-flex items-center gap-2 text-sm text-muted-foreground transition hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" /> Back
        </button>

        <div className="mt-8 grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(360px,0.86fr)] lg:items-start">
          <section>
            {!appleCheckoutPending && (
              <span className="text-xs font-bold uppercase tracking-[0.22em] text-primary">
                Complete your subscription
              </span>
            )}
            <h1 className="mt-3 text-3xl font-bold sm:text-4xl">
              {appleCheckoutPending ? "Checkout recovery" : "Pay securely"}
            </h1>
            {!appleCheckoutPending && (
              <p className="mt-2 text-muted-foreground">
                Your payment details are collected and processed by Stripe.
              </p>
            )}
            <div className="mt-7">
              {!stripeKey ? (
                <p className="rounded-xl bg-amber-500/10 p-4 text-sm text-amber-200">
                  Stripe checkout is not configured in this environment.
                </p>
              ) : billingLoading ? (
                <CheckoutFieldsSkeleton />
              ) : checkoutError ? (
                <div className="space-y-3 rounded-xl bg-destructive/10 p-4 text-sm">
                  {appleCheckoutPending ? (
                    <div role="alert" className="space-y-2">
                      <p className="font-semibold text-destructive">
                        Unfinished Apple checkout
                      </p>
                      <p>
                        Open the Altitutor UCAT iOS app, sign in to the same
                        account, and go to <strong>Settings → Plan</strong>.
                      </p>
                      <p>
                        If you completed payment, choose{" "}
                        <strong>Restore purchases</strong> first. A pending
                        purchase or approval can still complete through Apple.
                        Choose <strong>Clear cancelled checkout</strong> only if
                        you cancelled with Apple and have no pending approval.
                      </p>
                    </div>
                  ) : (
                    <p role="alert" className="text-destructive">
                      {checkoutError}
                    </p>
                  )}
                  <Button
                    variant="outline"
                    onClick={() => window.location.reload()}
                  >
                    Retry checkout
                  </Button>
                  {!checkoutSetupRequired && !appleCheckoutPending && (
                    <Button
                      variant="outline"
                      onClick={() => {
                        void cancelCurrentCheckout()
                          .then(() => window.location.reload())
                          .catch((error: unknown) =>
                            setCheckoutError(
                              error instanceof Error
                                ? error.message
                                : "Could not close checkout.",
                            ),
                          );
                      }}
                    >
                      Cancel open checkout and restart
                    </Button>
                  )}
                </div>
              ) : clientSecret ? (
                <CheckoutProvider
                  stripe={stripePromise}
                  options={{
                    clientSecret,
                    elementsOptions: {
                      appearance: {
                        theme: resolvedTheme === "light" ? "stripe" : "night",
                        variables: {
                          colorPrimary: "#91b4c5",
                          colorBackground:
                            resolvedTheme === "light" ? "#ffffff" : "#262626",
                          colorText:
                            resolvedTheme === "light" ? "#072348" : "#ffffff",
                          colorDanger: "#dc2626",
                          colorTextSecondary:
                            resolvedTheme === "light" ? "#36516f" : "#b3b3b3",
                          borderRadius: "16px",
                          fontFamily:
                            "Inter, ui-sans-serif, system-ui, sans-serif",
                        },
                        rules: {
                          ".AccordionItem": {
                            backgroundColor: "transparent",
                            border: "1px solid transparent",
                            boxShadow: "none",
                            padding: "0",
                          },
                          ".Input": {
                            backgroundColor:
                              resolvedTheme === "light" ? "#ffffff" : "#262626",
                            borderColor:
                              resolvedTheme === "light" ? "#dfe1e5" : "#3d3d3d",
                            boxShadow: "none",
                            padding: "14px",
                          },
                          ".Input:focus": {
                            borderColor: "#91b4c5",
                            boxShadow: "0 0 0 2px rgba(145, 180, 197, 0.18)",
                          },
                          ".Label": { fontWeight: "500" },
                        },
                      },
                    },
                  }}
                >
                  <CheckoutPaymentForm
                    tier={tier}
                    interval={interval}
                    context={context}
                    checkoutSessionId={checkoutSessionId}
                    onSubmittingChange={setCheckoutSubmitting}
                    onReadyChange={setPaymentReady}
                  />
                </CheckoutProvider>
              ) : (
                <CheckoutFieldsSkeleton />
              )}
            </div>
            <div className="mt-5">
              <InvitationCodeEntry
                appearance="plain"
                initialCode={founderCode}
                disabled={
                  checkoutSubmitting || changingInterval || !checkoutSessionId
                }
                onCodeApplied={async (code) => {
                  await cancelCurrentCheckout();
                  replaceOffer(code);
                }}
              />
            </div>
          </section>

          <aside className="rounded-3xl border border-border bg-card p-6 text-card-foreground shadow-2xl sm:p-8 lg:sticky lg:top-8">
            <div>
              <p className="text-sm font-medium text-muted-foreground">
                Selected plan
              </p>
              <div className="mt-1 flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-xl font-bold">UCAT Unlimited</h2>
                <fieldset
                  className="min-w-0 disabled:opacity-50"
                  disabled={
                    checkoutSubmitting ||
                    changingInterval ||
                    checkoutSetupRequired ||
                    !checkoutSessionId
                  }
                >
                  <SegmentedControl<UcatBillingInterval>
                    aria-label="Billing interval"
                    size="sm"
                    value={interval}
                    onValueChange={(value) => {
                      if (value === "week" || value === "month")
                        void changeInterval(value);
                    }}
                    options={[
                      { value: "week" as const, label: "Weekly" },
                      { value: "month" as const, label: "Monthly" },
                    ].filter((option) =>
                      isPlanCheckoutAvailable(config, tier, option.value),
                    )}
                  />
                </fieldset>
              </div>
              {changingInterval && (
                <p role="status" className="mt-2 text-xs text-muted-foreground">
                  Updating billing interval…
                </p>
              )}
            </div>
            <ul className="mt-6 space-y-3 text-sm">
              {features.map((feature) => (
                <li key={feature} className="flex items-start gap-2.5">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                  <span>{feature}</span>
                </li>
              ))}
            </ul>

            <div className="my-6 h-px bg-border" />

            {(founderCode || referralGiftApplied) &&
            (founderPercentOff || offerTrialDays || referralGiftApplied) ? (
              <div className="mb-4 space-y-2 text-sm" role="status">
                <p className="font-semibold">
                  {founderPercentOff
                    ? `${founderPercentOff}% founder discount applied`
                    : `${offerTrialDays || "Your"} ${offerTrialDays ? "free days" : "free period"} applied`}
                </p>
                {founderCode && (
                  <p className="text-muted-foreground">Code: {founderCode}</p>
                )}
                {founderPercentOff ? (
                  <p className="text-muted-foreground">
                    Applies while this subscription stays active.
                  </p>
                ) : null}
                {!referralGiftApplied ? (
                  <button
                    type="button"
                    className="underline"
                    disabled={checkoutSubmitting}
                    onClick={() => {
                      void cancelCurrentCheckout()
                        .then(() => replaceOffer(null))
                        .catch((error: unknown) =>
                          setCheckoutError(
                            error instanceof Error
                              ? error.message
                              : "Could not remove offer.",
                          ),
                        );
                    }}
                  >
                    Remove code
                  </button>
                ) : null}
              </div>
            ) : null}

            {pricing ? (
              <div className="space-y-3 text-sm">
                <div className="flex justify-between gap-4">
                  <span className="text-muted-foreground">
                    {founderPercentOff ? "Founder" : "Standard"}{" "}
                    {intervalNoun(interval)}ly price
                  </span>
                  <span className="flex items-center gap-2 font-semibold">
                    {founderPercentOff && price ? (
                      <s className="font-normal text-muted-foreground">
                        {formatMoneyFromMinorUnits(
                          price.basePriceCents,
                          config.currency,
                        )}
                      </s>
                    ) : null}
                    {formatMoneyFromMinorUnits(
                      pricing.standardPeriodCents,
                      config.currency,
                    )}
                  </span>
                </div>
                <div className="flex justify-between gap-4">
                  <span className="text-muted-foreground">
                    Maximum practice discount
                  </span>
                  <span className="font-semibold text-primary">
                    −
                    {formatMoneyFromMinorUnits(
                      pricing.standardPeriodCents - pricing.idealPeriodCents,
                      config.currency,
                    )}
                  </span>
                </div>
                <p className="flex items-start gap-1.5 text-xs leading-relaxed text-muted-foreground">
                  <span>
                    Earn{" "}
                    {formatMoneyFromMinorUnits(
                      discount?.discountPerDayCents ?? 0,
                      config.currency,
                    )}{" "}
                    discount on your next bill for every day you practice.
                    Maximum {intervalNoun(interval)}ly discount{" "}
                    {formatMoneyFromMinorUnits(
                      pricing.standardPeriodCents - pricing.idealPeriodCents,
                      config.currency,
                    )}
                    .
                  </span>
                  <PracticeDiscountInfo label="How practice day discounts work">
                    {`Log on and complete ${config.minQuestionsPerDay} questions to earn a practice day discount.`}
                  </PracticeDiscountInfo>
                </p>
                <div className="flex justify-between gap-4 border-t border-border pt-3">
                  <span className="font-medium">
                    Discounted {intervalNoun(interval)}ly price
                  </span>
                  <span className="font-semibold">
                    {formatMoneyFromMinorUnits(
                      pricing.idealPeriodCents,
                      config.currency,
                    )}
                  </span>
                </div>
                <div className="flex justify-between gap-4">
                  <span className="text-muted-foreground">Due today</span>
                  <span className="flex items-center gap-2 font-semibold">
                    {standardTrialDays !== null &&
                    price &&
                    (founderPercentOff || hasFreePeriod) ? (
                      <s className="font-normal text-muted-foreground">
                        {formatMoneyFromMinorUnits(
                          price.basePriceCents,
                          config.currency,
                        )}
                      </s>
                    ) : null}
                    {standardTrialDays === null
                      ? "—"
                      : hasFreePeriod
                        ? formatMoneyFromMinorUnits(0, config.currency)
                        : formatMoneyFromMinorUnits(
                            pricing.standardPeriodCents,
                            config.currency,
                          )}
                  </span>
                </div>
              </div>
            ) : null}

            {pricing && standardTrialDays !== null && !checkoutError ? (
              <div className="mt-6">
                <p className="text-lg font-semibold">
                  {offerTrialDays > 0
                    ? `Your ${offerTrialDays}-day free period`
                    : referralGiftApplied
                      ? `Your free ${intervalNoun(interval)}`
                      : hasStandardTrial
                        ? `Your ${standardTrialDays}-day free trial`
                        : "What happens next"}
                </p>
                <ol className="mt-4 space-y-3 text-sm">
                  <li className="rounded-2xl border border-primary/40 bg-primary/[0.08] p-4 shadow-sm">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
                          <Sparkles className="h-4 w-4" aria-hidden="true" />
                        </span>
                        <p className="font-semibold">Full access unlocks</p>
                      </div>
                      <span className="shrink-0 pt-0.5 text-xs font-bold uppercase tracking-wide text-primary">
                        Today
                      </span>
                    </div>
                    <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
                      {hasFreePeriod
                        ? "You pay nothing today and unlock full Altitutor UCAT access. Start earning practice discounts towards your first bill straight away."
                        : `You’re charged ${formatMoneyFromMinorUnits(pricing.standardPeriodCents, config.currency)} today and unlock full Altitutor UCAT access. Start earning practice discounts towards your next bill straight away.`}
                    </p>
                  </li>

                  {standardTrialReminderAt ? (
                    <li className="rounded-2xl border border-border bg-muted/20 p-4 shadow-sm">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border bg-background text-muted-foreground">
                            <Mail className="h-4 w-4" aria-hidden="true" />
                          </span>
                          <p className="font-semibold">Reminder email</p>
                        </div>
                        <time
                          dateTime={standardTrialReminderAt.toISOString()}
                          className="shrink-0 pt-0.5 text-xs font-bold uppercase tracking-wide text-muted-foreground"
                        >
                          {formatTimelineDate(standardTrialReminderAt)}
                        </time>
                      </div>
                      <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
                        We’ll email you before the trial ends with your current
                        estimated first bill and the practice discount you’ve
                        earned so far.
                      </p>
                    </li>
                  ) : null}

                  <li className="rounded-2xl border border-border bg-muted/30 p-4 shadow-sm">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border bg-background text-muted-foreground">
                          <CalendarCheck
                            className="h-4 w-4"
                            aria-hidden="true"
                          />
                        </span>
                        <p className="font-semibold">
                          {freePeriodEndsAt ? "First bill" : "Next bill"}
                        </p>
                      </div>
                      <time
                        dateTime={firstChargeAt.toISOString()}
                        className="shrink-0 pt-0.5 text-xs font-bold uppercase tracking-wide text-muted-foreground"
                      >
                        {formatTimelineDate(firstChargeAt)}
                      </time>
                    </div>
                    <p className="mt-3 flex items-start gap-1.5 text-xs leading-relaxed text-muted-foreground">
                      <span>
                        You’ll be charged{" "}
                        {formatMoneyFromMinorUnits(
                          pricing.standardPeriodCents,
                          config.currency,
                        )}{" "}
                        minus any practice discount you earn before this bill.
                        Practice consistently and your bill will only be{" "}
                        {formatMoneyFromMinorUnits(
                          pricing.idealPeriodCents,
                          config.currency,
                        )}
                        .
                      </span>
                      <PracticeDiscountInfo label="How to lower this bill">
                        {`Log on and complete ${config.minQuestionsPerDay} questions to earn a practice day discount.`}
                      </PracticeDiscountInfo>
                    </p>
                  </li>
                </ol>
              </div>
            ) : null}

            {!checkoutAvailable && price ? (
              <p className="mt-5 text-sm text-red-700">
                This plan is currently unavailable for new checkout.
              </p>
            ) : null}

            <Button
              type="submit"
              form="ucat-checkout-payment-form"
              disabled={
                paymentLoading ||
                Boolean(checkoutError) ||
                changingInterval ||
                checkoutSubmitting
              }
              className="mt-6 h-14 w-full rounded-full bg-primary text-base font-semibold text-primary-foreground hover:bg-primary/90"
            >
              {checkoutSubmitPresentation.label}
              {paymentLoading && !checkoutError ? (
                <Loader2 className="ml-2 h-4 w-4 animate-spin" aria-hidden />
              ) : !checkoutSubmitting && !checkoutError ? (
                <ArrowRight className="ml-2 h-4 w-4" />
              ) : null}
            </Button>
            {checkoutSubmitPresentation.status ? (
              <p
                role="status"
                aria-live="polite"
                className="mt-3 text-center text-sm text-muted-foreground"
              >
                {checkoutSubmitPresentation.status}
              </p>
            ) : null}
            <p className="mt-3 flex items-center justify-center gap-1.5 text-center text-xs text-muted-foreground">
              <LockKeyhole className="h-3.5 w-3.5 shrink-0" /> Cancel anytime.
              Payment details are securely processed by Stripe.
            </p>
          </aside>
        </div>
      </main>
    </div>
  );
}
